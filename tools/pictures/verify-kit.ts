// Plays the built game in a headless browser and takes stills and clips of it, for checking a
// change by eye (the /verify skill, .claude/skills/verify/SKILL.md, says how and when to use it).
//
// A check is a throwaway script in .verify/ (git-ignored) that imports this file:
//
//   const v = await openKit();
//   await v.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], seed: 5 });
//   await v.play(2); // the rings that point out the ships at the start close in
//   await v.clip('fire', () => v.play(2, ['KeyF']));
//   await v.still('after');
//   await v.close();
//
// Time moves only in play() and press(), in fixed steps, so a clip runs at real speed however slow the
// machine is. Drawing is done by the CPU, at roughly a quarter of a second a frame; only clips and
// stills draw.
//
// Stepped like that, the game never starts by itself, as it does for players. So openKit first plays it once in a page of its
// own, untouched and on its own clock (live/as-a-player.ts), and fails if that goes wrong.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test';
import { build, preview, type PreviewServer } from 'vite';
import { FONTS_ENV } from '../../e2e/support/fonts.ts';
import { openGame } from '../../e2e/support/fixtures.ts';
import { playAsAPlayer } from '../../live/as-a-player.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import type { Game } from '../../src/app/main.ts';
import type { SkyView } from '../../src/render/views/sky.ts';
import { fromDegrees } from '../../src/maths/angles.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** Frames a second, drawn and filmed. */
const FPS = 30;
/** Pixels per CSS pixel in a still. Play and clips are drawn at 1, which is four times quicker. */
const STILL_SCALE = 2;

export interface KitOptions {
  /** A server to use (VERIFY_URL in the environment does the same). Without one, this checkout is built and served. */
  url?: string;
  /** Where stills and clips go (or VERIFY_OUT). */
  out?: string;
  /** Config tweaks, as in the browser tests: file -> the fields to change. */
  tweaks?: TweakFiles;
  /** The address's query, such as '?fps'. */
  query?: string;
  /** Something to do to the page before the game opens in it, such as a stand-in for a part of the browser. */
  setUp?: (page: Page) => Promise<void>;
  /** The browser window: its size, or a phone from Playwright's `devices`. */
  context?: BrowserContextOptions;
  /** Whether to play the game once as a player does before anything else. Not on the game from before a change, which may have what the change mends. */
  asAPlayer?: boolean;
}

export interface StillOptions {
  /** Only this part of the page, with whatever lies over it there. */
  of?: Locator;
  /** Move the camera onto ship 0 or 1, showing this many arena units from top to bottom. */
  closeUp?: { ship: number; height: number };
}

/** A renderer from before the sky had a view of its own (PR 137): it kept the clouds fading in itself. For comparing with an older build. */
type Fading = Pick<SkyView, 'fadeIns'>;

/** Where to put a ship: `x`, `y` from the middle of the arena (y up), in arena units, and the way it faces and flies. */
export interface Placement {
  x: number;
  y: number;
  /** Units a second. At rest if left out. */
  vx?: number;
  vy?: number;
  /** Degrees anticlockwise from facing right. As it was if left out. */
  angle?: number;
}

/** Draws the world as it stands, `scale` pixels to a CSS pixel, without time passing. */
const draw = (page: Page, scale: number, closeUp?: StillOptions['closeUp']) =>
  page.evaluate(
    ([scale, closeUp]) => {
      const k = window.starMelee,
        r = k.renderer;
      // (resize() sets the ratio from maxPixelRatio; builds from before it did need it set by hand.)
      if (r.gl.getPixelRatio() !== scale) {
        r.maxPixelRatio = scale;
        r.gl.setPixelRatio(scale);
        r.resize();
      }
      if (!closeUp) {
        k.tick(0);
        return;
      }
      const { x, y } = k.world!.ships[closeUp.ship],
        was = { ...r.view };
      Object.assign(r.view, { x, y, h: closeUp.height });
      k.tick(0); // no time passes, so the camera stays where it was put
      k.render(); // the pause screen leaves the ships clear, wherever they now are on the screen
      Object.assign(r.view, was);
    },
    [scale, closeUp] as const,
  );

/**
 * One tick of `dt` seconds. Everything but the drawing itself is done when it isn't `drawn`, so sparks, explosions
 * and the camera are where they would be. If it brought a new sky or planet (each match has its own, made in
 * workers), waits for them and has them there at once rather than fading in.
 */
async function step(page: Page, dt: number, drawn = false): Promise<void> {
  const unfinished = await page.evaluate(
    ([dt, drawn]) => {
      const k = window.starMelee,
        r = k.renderer,
        { composer } = r;
      const drawPicture = composer.render;
      if (!drawn) composer.render = () => {};
      try {
        k.tick(dt);
      } finally {
        composer.render = drawPicture;
      }
      return r.texturesPending > 0 || (r.sky!.fadeIns ?? (r as unknown as Fading).fadeIns).length > 0;
    },
    [dt, drawn] as const,
  );
  if (!unfinished) return;
  await page.waitForFunction(() => window.starMelee.renderer.texturesPending === 0, null, { timeout: 60_000 });
  await page.evaluate(() => {
    const r = window.starMelee.renderer;
    for (const f of r.sky!.fadeIns ?? (r as unknown as Fading).fadeIns) f.t = 1;
  });
  await draw(page, 1);
}

export async function openKit({
  out = process.env.VERIFY_OUT ?? path.join(ROOT, '.verify/out'),
  ...options
}: KitOptions = {}) {
  mkdirSync(out, { recursive: true });
  const { page, errors, close } = await openPage(options);
  let film: ((jpg: Buffer) => Promise<void>) | null = null;

  const kit = {
    page,

    /** Start a match with these ships; the same seed gives the same arena and, between computers, the same fight. */
    async startMatch(match: NonNullable<Parameters<Game['startMatch']>[0]>): Promise<void> {
      await page.evaluate((m) => window.starMelee.startMatch(m), match);
      await step(page, 0);
    },

    /** Put the ships somewhere (ship 0 first), with the camera on them. */
    async place(...ships: Placement[]): Promise<void> {
      const at = ships.map(({ x, y, vx = 0, vy = 0, angle }) => ({
        x,
        y,
        vx,
        vy,
        ...(angle === undefined ? {} : { angle: fromDegrees(angle) }),
      }));
      await page.evaluate((at) => {
        const k = window.starMelee;
        at.forEach((p, i) => Object.assign(k.world!.ships[i], p));
        k.renderer.updateCamera(k.world, 'at once');
      }, at);
    },

    /** Let time pass with these keys held (codes, as in config/controls.json). */
    async play(seconds: number, hold: string[] = []): Promise<void> {
      for (const key of hold) await page.keyboard.down(key);
      for (let i = Math.round(seconds * FPS); i > 0; i--) {
        await step(page, 1 / FPS, !!film);
        await film?.(await page.screenshot({ type: 'jpeg', quality: 90, scale: 'css' }));
      }
      for (const key of hold) await page.keyboard.up(key);
    },

    /** Tap a key, such as Escape to pause. */
    press: (key: string): Promise<void> => kit.play(1 / FPS, [key]),

    /** Save a picture of the page as it is now, HUD and menus included. */
    async still(name: string, { of, closeUp }: StillOptions = {}): Promise<void> {
      const file = path.join(out, `${name}.jpg`);
      await step(page, 0); // a click may have started a match
      await draw(page, STILL_SCALE, closeUp);
      await (of ?? page).screenshot({ path: file, type: 'jpeg', quality: 90 });
      await draw(page, 1);
      if (closeUp) await page.evaluate(() => window.starMelee.render());
      console.log(file);
    },

    /** Film everything `action` plays. */
    async clip(name: string, action: () => Promise<void>): Promise<void> {
      const file = path.join(out, `${name}.mp4`);
      const filming = startFilm(file);
      film = filming.add;
      try {
        await action();
      } finally {
        film = null;
        filming.end();
      }
      await filming.done;
      console.log(file);
    },

    /** Close the browser. Fails if the page reported any error on the way. */
    async close(): Promise<void> {
      await close();
      if (errors.length) throw new Error(`the page reported errors:\n${errors.join('\n')}`);
    },
  };
  return kit;
}

/** An mp4 at `file` of the frames that it is given. `done` once it is written, after `end`. */
function startFilm(file: string) {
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
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '20',
      '-movflags',
      '+faststart',
      file,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const done = new Promise<void>((resolve, reject) => {
    ffmpeg.on('error', reject); // not installed
    ffmpeg.on('close', (code) => (code ? reject(new Error(`ffmpeg failed (${code})`)) : resolve()));
  });
  done.catch(() => {}); // thrown by the clip, by whichever await meets it first
  ffmpeg.stdin.on('error', () => {}); // ffmpeg stopped early: `done` says why
  const add = async (jpg: Buffer) => {
    if (!ffmpeg.stdin.write(jpg)) await Promise.race([new Promise((r) => ffmpeg.stdin.once('drain', r)), done]);
  };
  return { add, end: () => ffmpeg.stdin.end(), done };
}

/** The game in a browser, with what shows it: its page, what went wrong on that so far, and the way to close it all. `url`: a server that has it, or else one of our own. */
async function openPage({
  url = process.env.VERIFY_URL,
  tweaks,
  query,
  setUp,
  context,
  asAPlayer = process.env.VERIFY_SIDE !== 'before',
}: KitOptions) {
  let server: PreviewServer | undefined;
  if (!url) {
    server = await serveBuild();
    url = server.resolvedUrls!.local[0];
  }
  // Software WebGL, so it draws the same with or without a GPU.
  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: FONTS_ENV,
  });
  const site = url.replace(/[?#].*$/, '').replace(/\/?$/, '/'); // (without a query of its own)
  if (asAPlayer) await playOnceAsAPlayer(browser, site, server);
  const page = await (
    await browser.newContext({
      viewport: { width: 1280, height: 720 },
      ...context,
      baseURL: url,
      deviceScaleFactor: STILL_SCALE,
    })
  ).newPage();
  const errors = errorsOf(page);
  await setUp?.(page);
  await openGame(page, { tweaks, site, query });
  await showSameDemoFight(page);
  await step(page, 0);
  const close = async () => {
    await browser.close();
    await server?.close();
  };
  return { page, errors, close };
}

/** Builds this checkout and serves it, on a port of its own. */
async function serveBuild() {
  const configFile = path.join(ROOT, 'vite.config.ts');
  await build({ configFile, logLevel: 'warn' });
  return preview({ configFile, preview: { port: 0, host: '127.0.0.1' } });
}

/** Plays the game once in a page of its own. If that fails, so does the check, with nothing left running. */
async function playOnceAsAPlayer(browser: Browser, site: string, server: PreviewServer | undefined): Promise<void> {
  const own = await browser.newContext({ viewport: { width: 640, height: 400 } }); // (small, as it is drawn by the CPU)
  try {
    await playAsAPlayer(await own.newPage(), `${site}?quality=low`);
  } catch (e) {
    await browser.close();
    await server?.close();
    throw e;
  }
  await own.close();
  console.log('Played as a player does, on its own clock: the game starts, with sound, and a fight can be flown.');
}

/** The errors that the page reports from now on, as they come. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** Always the same demo fight on the menu, whatever chance draws in the game before and after a change, so two stills of the menu compare. */
const showSameDemoFight = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.newWorld(
      k.config.ships.slice(0, 2).map((ship) => ({ ship })),
      1,
    );
  });
