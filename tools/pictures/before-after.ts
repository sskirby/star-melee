#!/usr/bin/env node
// Runs a check of the /verify skill (a script in .verify/ that uses tools/pictures/verify-kit.ts) on the game as it was
// before this branch and as it is here, and joins each still and clip of the same name side by side, before on the left:
//
//   node tools/pictures/before-after.ts .verify/flak.ts
//
// For each clip there is also a sheet of twelve of its frames, to look at in one picture. Everything goes in
// .verify/flak/, and what the check says on each side is printed. It needs ffmpeg.
//
// The check has to give its stills and clips no folder of its own (`out`), and to run on both games:
// `process.env.VERIFY_SIDE` is 'before' or 'after', if it has to tell them apart. Run one comparison at a time
// in a checkout, as each builds the game into dist/.

import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** The room for each side of a joined picture, in pixels. */
const WIDTH = 1280,
  HEIGHT = 720;
/** Frames on a clip's sheet. */
const FRAMES = 12;

/** What is running now, to stop if this is stopped. */
const running = new Set<ChildProcess>();
let stopped = false;
function start(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }) {
  if (stopped) throw new Error('Stopped.');
  const child = spawn(process.execPath, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child);
  child.on('close', () => running.delete(child));
  return child;
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const ffmpeg = (...args: string[]) =>
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });

/** Runs the check on the game at this address, or on this checkout's, and prints what it says, but for the names of its pictures. */
export function check(script: string, side: 'before' | 'after', out: string, url?: string): Promise<void> {
  const env = { ...process.env, VERIFY_OUT: path.join(out, side), VERIFY_SIDE: side, VERIFY_URL: url }; // (undefined leaves it out)
  const child = start([script], { env });
  let said = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      said += chunk;
    });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code !== 0)
        return reject(
          new Error(
            `The check failed on the game ${side}${signal ? ` (${signal})` : ''}:\n${said.split('\n').slice(-20).join('\n')}`,
          ),
        );
      for (const line of said.split('\n'))
        if (line.trim() && !line.startsWith(path.join(out, side))) console.log(`${side}: ${line}`);
      resolve();
    });
  });
}

/** Joins the two sides' pictures of the same name, and prints what it made. */
export function join(out: string): void {
  const pictures = (side: string) => (existsSync(path.join(out, side)) ? readdirSync(path.join(out, side)).sort() : []);
  const before = pictures('before'),
    after = pictures('after');
  if (!before.length && !after.length)
    throw new Error('The check saved no picture. If it gives openKit an `out`, take that away.');
  for (const file of after.filter((f) => before.includes(f))) {
    const joined = sideBySide(out, file);
    console.log(joined);
    if (file.endsWith('.mp4')) console.log(frameSheet(joined));
  }
  for (const [side, files, others] of [
    ['before', before, after],
    ['after', after, before],
  ] as const) {
    const alone = files.filter((f) => !others.includes(f));
    if (alone.length) console.log(`Only ${side}: ${alone.map((f) => path.join(out, side, f)).join(', ')}`);
  }
}

/** One picture or clip of the two sides' of this name, the one before on the left. Returns its path. */
function sideBySide(out: string, file: string): string {
  const joined = path.join(out, file),
    film = file.endsWith('.mp4');
  const fit = `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`;
  ffmpeg(
    '-i',
    path.join(out, 'before', file),
    '-i',
    path.join(out, 'after', file),
    '-filter_complex',
    // Each as large as fits its room, at the top left of it.
    `[0]${fit},pad=${WIDTH}:${HEIGHT},pad=${WIDTH + 8}:${HEIGHT}:0:0:white[a];[1]${fit},pad=${WIDTH}:${HEIGHT}[b];[a][b]hstack`,
    ...(film ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart'] : ['-q:v', '3']),
    joined,
  );
  return joined;
}

/** A sheet of stills from a clip, beside it. Returns its path. */
function frameSheet(clip: string): string {
  const sheet = clip.replace(/\.mp4$/, '-frames.jpg');
  const seconds = Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clip], {
      encoding: 'utf8',
    }),
  );
  // Spread over the whole clip, in order from left to right and down.
  ffmpeg('-i', clip, '-vf', `fps=${FRAMES / seconds},scale=800:-2,tile=2x${FRAMES / 2}`, '-frames:v', '1', sheet);
  return sheet;
}

async function main(script: string): Promise<void> {
  const out = path.join(ROOT, '.verify', path.basename(script, '.ts'));
  rmSync(out, { recursive: true, force: true });
  const temporary = mkdtempSync(path.join(tmpdir(), 'star-before-')),
    folder = path.join(temporary, 'game');
  let server: ChildProcess | undefined;
  try {
    checkOutBefore(folder);
    const before = await serve(folder);
    server = before.server;
    // One after the other: both draw with every core.
    await check(script, 'before', out, before.url);
    await check(script, 'after', out);
  } finally {
    server?.kill();
    if (existsSync(folder)) git('worktree', 'remove', '--force', folder);
    rmSync(temporary, { recursive: true, force: true });
  }
  join(out);
}

/** Checks out the commit this branch left main at, in `folder`, ready to run. */
function checkOutBefore(folder: string): void {
  git('fetch', '--quiet', 'origin', 'main');
  git('worktree', 'add', '--quiet', '--detach', folder, git('merge-base', 'HEAD', 'FETCH_HEAD'));
  const lock = (at: string) => readFileSync(path.join(at, 'package-lock.json'), 'utf8');
  if (lock(folder) === lock(ROOT)) symlinkSync(path.join(ROOT, 'node_modules'), path.join(folder, 'node_modules'));
  else execFileSync('npm', ['ci', '--silent'], { cwd: folder });
}

/** Builds and serves the game in a folder. Returns the server and its address. */
async function serve(folder: string): Promise<{ server: ChildProcess; url: string }> {
  // A port of its own: the server would pick one before it builds, and two that start together would pick the same.
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const server = start(['tools/serve.ts', '--built', String(port)], { cwd: folder });
  let said = '';
  return new Promise((resolve, reject) => {
    for (const stream of [server.stdout, server.stderr])
      stream.on('data', (chunk) => {
        said += chunk;
        const url = /at (http:\/\/localhost:\d+\/)/.exec(said)?.[1];
        if (url) resolve({ server, url });
      });
    server.on('error', reject);
    server.on('close', () => reject(new Error(`The game from before didn't start:\n${said}`)));
  });
}

if (import.meta.main) {
  const script = process.argv[2] ?? '';
  // (its pictures go in a folder with the script's name less the .ts, which is emptied first)
  if (!script.endsWith('.ts') || !existsSync(script)) {
    console.error('Usage: node tools/pictures/before-after.ts .verify/<check>.ts');
    process.exit(1);
  }
  // Stopping what runs makes main() fail, and so tidy up.
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => {
      stopped = true;
      for (const child of running) child.kill();
    });
  main(path.resolve(script)).catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
