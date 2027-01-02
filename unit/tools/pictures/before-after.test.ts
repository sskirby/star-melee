import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, join } from '../../../tools/pictures/before-after.ts';

const folder = mkdtempSync(path.join(tmpdir(), 'star-before-after-'));
test.after(() => rmSync(folder, { recursive: true, force: true }));
const script = (name: string, code: string) => {
  const file = path.join(folder, name);
  writeFileSync(file, code);
  return file;
};

test('a check that fails stops the comparison, and says on which game and why', async () => {
  await assert.rejects(
    check(script('fails.ts', 'throw new Error("no ship")'), 'before', folder),
    /failed on the game before.*no ship/s,
  );
});

test('a check that is killed stops the comparison', async () => {
  await assert.rejects(
    check(script('killed.ts', 'process.kill(process.pid, "SIGKILL")'), 'after', folder),
    /failed on the game after \(SIGKILL\)/,
  );
});

test('what a check says is shown, but for the names of its pictures', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  await check(
    script('works.ts', 'console.log("crew", 12); console.log(process.env.VERIFY_OUT + "/a.jpg")'),
    'after',
    folder,
  );
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [['after: crew 12']],
  );
});

test('a comparison without pictures says so', () =>
  assert.throws(() => join(path.join(folder, 'none')), /saved no picture/));

test('a file that is no .ts script is refused, not overwritten', () => {
  const file = script('flak.mjs', '');
  assert.equal(
    spawnSync(process.execPath, ['tools/pictures/before-after.ts', file], {
      cwd: new URL('../../../', import.meta.url),
    }).status,
    1,
  );
  assert.ok(existsSync(file));
});

const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', ...args]);
const picture = (file: string, size: string) =>
  ffmpeg('-f', 'lavfi', '-i', `color=red:s=${size}`, '-frames:v', '1', file);
const film = (file: string, size: string) => ffmpeg('-f', 'lavfi', '-i', `testsrc=s=${size}:d=1.5:r=30`, file);
/** Width and height of a picture or film, as "width,height". */
const sizeOf = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], {
    encoding: 'utf8',
  }).trim();

test('pictures of any shape are joined at one size', {
  skip: !!spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg',
}, (t) => {
  t.mock.method(console, 'log', () => {});
  const out = path.join(folder, 'shapes');
  for (const side of ['before', 'after']) {
    mkdirSync(path.join(out, side), { recursive: true });
    picture(path.join(out, side, 'wide.jpg'), '2560x40');
    picture(path.join(out, side, 'tall.jpg'), '60x900');
    film(path.join(out, side, 'film.mp4'), '641x361');
  }
  join(out);
  const size = (file: string) => sizeOf(path.join(out, file));
  assert.deepEqual(['wide.jpg', 'tall.jpg', 'film.mp4'].map(size), Array(3).fill('2568,720'));
  assert.equal(size('film-frames.jpg').split(',')[0], '1600');
});
