#!/usr/bin/env node
// Records a demo reel of real AI-vs-AI matches running in the actual game page,
// frame by frame at a steady rate, and encodes it with ffmpeg.
//
//   node tools/pictures/record-reel.ts [out.mp4]
//
// Needs Playwright (with a Chromium) and ffmpeg on the PATH. The game is driven
// with fixed time steps, so the video plays at real speed however slow the
// machine is. Seeds make each match repeatable.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const require = createRequire(import.meta.url);
// The Playwright that comes with the machine (with its own Chromium), not a project dependency.
const { chromium }: typeof import('@playwright/test') = require('playwright');

const configFile = fileURLToPath(new URL('../../vite.config.ts', import.meta.url));
const out = path.resolve(process.argv[2] ?? 'star-melee-reel.mp4');
const FPS = 30;
const SIZE = { width: 1280, height: 720 };
const MAX_MATCH_SECONDS = 30;
const AFTER_END_SECONDS = 1.2;

// Matchups picked to show off different abilities. Seeds were chosen with
// headless runs in the style of tools/fights/simulate.ts so the fights are decisive and not too long.
const MATCHES = [
  { ships: ['talon_interceptor', 'kharr_raptor'], seed: 3, caption: 'Seeker torpedoes vs. a cloaking raptor' },
  {
    ships: ['dominion_wedge', 'starwing_brawler'],
    seed: 2,
    caption: 'Tractor beam and broadsides vs. a nimble brawler',
  },
  {
    ships: ['umbral_weaver', 'veiled_crescent'],
    seed: 6,
    caption: 'Sweeping beams and phase shifts vs. a charged neutron lance',
  },
  {
    ships: ['bastion_carrier', 'mire_leech'],
    seed: 2,
    caption: 'Strike fighters and flak vs. crew-stealing tendrils and limpets',
  },
  {
    ships: ['shard_lattice', 'chrome_raider'],
    seed: 5,
    caption: 'Burst crystals and leech drones vs. a jump-drive raider',
  },
  { ships: ['concord_explorer', 'iron_swarm'], seed: 4, caption: 'Deflector pulse vs. afterburners' },
];

// Record the built game, the same files GitHub Pages serves.
await build({ configFile, logLevel: 'warn' });
const server = await preview({ configFile, preview: { port: 0, host: '127.0.0.1' } });
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('the preview server has no local URL');

const ffmpeg = spawn(
  'ffmpeg',
  [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    'mjpeg',
    '-i',
    '-',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '20',
    '-preset',
    'medium',
    '-movflags',
    '+faststart',
    out,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const ffmpegDone = new Promise((r) => ffmpeg.on('close', r));

const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
page.on('pageerror', (e: Error) => console.error('page error:', e.message));
await page.goto(url);
await page.waitForFunction(() => window.starMelee);
await page.evaluate(() => {
  window.starMelee.setManual(true);
  const cap = document.createElement('div');
  cap.id = 'reel-caption';
  cap.style.cssText =
    'position:absolute;left:50%;bottom:28px;transform:translateX(-50%);padding:10px 20px;border-radius:8px;background:rgba(5,10,20,.75);border:1px solid #263050;font-size:20px;text-align:center;transition:opacity .4s;white-space:nowrap';
  document.querySelector('#stage')!.appendChild(cap);
});

let frames = 0;
async function frame(dt = 1 / FPS) {
  await page.evaluate((d) => window.starMelee.tick(d), dt);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 88 });
  if (!ffmpeg.stdin.write(jpg)) await new Promise((r) => ffmpeg.stdin.once('drain', r));
  frames++;
}
const showCaption = (html: string) =>
  page.evaluate((h) => {
    const c = document.querySelector<HTMLElement>('#reel-caption')!;
    c.innerHTML = h;
    c.style.opacity = '1';
  }, html);
const hideCaption = () =>
  page.evaluate(() => {
    document.querySelector<HTMLElement>('#reel-caption')!.style.opacity = '0';
  });

// Title: the menu, with the AI demo fight playing behind it.
await hideCaption();
for (let i = 0; i < FPS * 3; i++) await frame();

for (const [n, m] of MATCHES.entries()) {
  const names = await page.evaluate((ids: string[]) => ids.map((id) => window.starMelee.ship(id).name), m.ships);
  await page.evaluate(
    (mm) => window.starMelee.startMatch({ ships: mm.ships, humans: [false, false], seed: mm.seed }),
    m,
  );
  await showCaption(
    `<b style="color:#4fd1ff">${names[0]}</b> vs <b style="color:#ff7a59">${names[1]}</b><br><span style="font-size:15px;opacity:.75">${m.caption}</span>`,
  );
  let t = 0,
    endAt = null;
  for (;;) {
    await frame();
    t += 1 / FPS;
    if (t > 3.5) await hideCaption();
    const state = await page.evaluate(() => ({
      over: window.starMelee.world!.over,
      alive: window.starMelee.world!.ships.filter((s) => s.alive).length,
    }));
    if (endAt === null && state.alive < 2) endAt = t + 2.2; // let the explosion play out
    if ((endAt !== null && t >= endAt) || state.over || t > MAX_MATCH_SECONDS) {
      if (state.over || endAt !== null) for (let i = 0; i < FPS * AFTER_END_SECONDS; i++) await frame();
      break;
    }
  }
  console.log(`match ${n + 1}/${MATCHES.length}: ${m.ships.join(' vs ')} (${t.toFixed(1)}s)`);
}

ffmpeg.stdin.end();
await ffmpegDone;
await browser.close();
server.close();
console.log(`wrote ${out}: ${frames} frames, ${(frames / FPS).toFixed(1)}s`);
