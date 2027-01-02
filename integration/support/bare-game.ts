// The real game under plain Node (not a test file itself): Game (src/app/main.ts) with its rules, its keys and
// the words on its menus and screens, but no page. That is many times faster than a browser, or than a
// library that imitates one.
//
// - Keys go to the game as from a keyboard: `press`, `down`, `up`.
// - A button's job is a call of the game's own method, as in its onClick (src/ui/menu-ui.tsx and the other screens).
// - `text`, `title`, `facts` and `html` read the screen as the game last drew it: a change that it forgets to draw
//   (Game.render) isn't there. Words that the styles hide are. React's effects don't run.
//
// - `game.renderer` keeps the real scene, with its ships, shots and effects, for the tests that turn it on
//   (`game.setRendering(true)`): integration/render/. Its painted pictures never arrive.
//
// The HUD's numbers aren't there: the game writes those to the page itself (src/ui/hud.ts). They,
// what a button is connected to, focus, layout, styles, sound and touch need a browser: e2e/.
import type { TestContext } from 'node:test';
import { registerHooks } from 'node:module';
import { readdir, readFile } from 'node:fs/promises';
import { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { transformWithOxc } from 'vite';
import { loadConfig } from '../../src/config/config.ts';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { tweakedReadJson } from '../../src/config/tweaks.ts';
import { fakeGpu } from './fakes/gpu.ts';
import { fakeEditor } from './fakes/editor.ts';
import { newPage, type Page } from '../../unit/support/fakes/page.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { htmlOf } from './react.ts';
import type { Game as RealGame } from '../../src/app/main.ts';
import type { Fight } from '../../src/sim/fight.ts';
import type { NetMessage } from '../../src/online/protocol.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { HudUpdates } from '../../src/ui/hud.ts';
import { whatIsMissing } from '../../unit/support/says.ts';
import { HOST } from '../../src/config/players.ts';
import { rulesetOf } from '../../src/match/ruleset.ts';

// Node runs .ts by stripping the types, but doesn't read the JSX of .tsx files.
const SRC = new URL('../../src/', import.meta.url);
const compiled = new Map<string, string>();
for (const name of (await readdir(SRC, { recursive: true })).filter((f) => f.endsWith('.tsx'))) {
  const url = new URL(name, SRC);
  compiled.set(
    url.href,
    (await transformWithOxc(await readFile(url, 'utf8'), name, { jsx: { runtime: 'automatic', development: false } }))
      .code,
  );
}
registerHooks({
  load(url, context, next) {
    const source = compiled.get(url);
    return source === undefined ? next(url, context) : { format: 'module', source, shortCircuit: true };
  },
});

newPage(); // (some of the game's files look at the page as they load)
const { Game } = await import('../../src/app/main.ts');
const { App } = await import('../../src/ui/ui.tsx');
const { rereadSettings } = await import('../../src/settings/settings.ts');

const shipped = loadConfig(readJson);

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };
/** The words in some HTML. */
export const words = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e])
    .replace(/\s+/g, ' ')
    .trim();

/** The HTML of every element with this attribute, such as `id="over"`, with what is in it. */
function elements(html: string, attribute: string): string[] {
  const found: string[] = [];
  for (const open of html.matchAll(/<(\w+)[^>]*>/g)) {
    if (!open[0].includes(` ${attribute}`)) continue;
    if (open[0].endsWith('/>')) {
      found.push(open[0]);
      continue;
    } // (an <input>, say)
    let depth = 0;
    for (const tag of html.slice(open.index).matchAll(new RegExp(`<(/?)${open[1]}\\b[^>]*>`, 'g'))) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) {
        found.push(html.slice(open.index, open.index + tag.index + tag[0].length));
        break;
      }
    }
  }
  return found;
}

/** What a browser remembers of keys of the player's own. */
export const savedKeys = (customKeys: object) => ({
  'starMelee.settings': JSON.stringify({ keyLayout: 'custom', customKeys }),
});

/** These players have no ship to come after the one that they fly. */
export function nothingToCome(w: Fight, ...players: number[]): void {
  for (const i of players) (w.fleets as unknown as unknown[][])[i].length = w.ships[i].nth + 1;
}

/** Goes on with other rules for teams, as after a tweak on the menu, each time from the game as it is now. With no change, back to that. */
export function teamTweaker(game: RealGame) {
  const { config } = game;
  return (change: Partial<typeof config.teams> = {}): void =>
    game.useRuleset(rulesetOf({ ...config, teams: { ...config.teams, ...change } }));
}

/** What the game drew last. */
class Screen {
  html = '';
  game: RealGame | null = null;
  render(): void {
    if (this.game) this.html = htmlOf(App, { g: this.game });
  }
}

/** Every key that does what a button is for stands on that button. */
function assertKeysShown({ acts, touchUi }: RealGame, html: string): void {
  if (touchUi) return;
  const shown = words(html.replace(/<small class="invisible">.*?<\/small>/g, ''));
  for (const { key, act, tap, noButton } of acts.now) {
    const name = acts.nameFor(act);
    if (noButton || !key || !name) continue;
    const label = act.holds ? `(hold ${name})` : `(${name})`;
    assert.ok(shown.includes(label) || (tap && shown.includes(`(${name})`)), `no button says ${label}: ${shown}`);
  }
}

/** The game, and the players at it. */
export class BareGame {
  readonly game: RealGame;
  readonly page: Page;
  private readonly screen: Screen;
  /** The keys held down, by `code`. */
  held = new Set<string>();

  constructor(game: RealGame, page: Page, screen: Screen) {
    this.game = game;
    this.page = page;
    this.screen = screen;
  }

  /** Play this many frames of 1/60 s. */
  tick(frames = 1): void {
    for (let i = 0; i < frames; i++) this.game.tick(1 / 60);
    assertKeysShown(this.game, this.screen.html);
  }

  /** Play frames until `done`, and fail if that takes more than `most`. */
  tickUntil(done: () => boolean, most: number): void {
    for (let i = 0; !done(); i++) {
      assert.ok(i < most, `not after ${most} frames: ${done}`);
      this.tick();
    }
  }

  private key(type: 'keydown' | 'keyup', code: string, repeat = false) {
    const holds = (name: string) => [...this.held].some((c) => c.startsWith(name));
    return this.page.window.send(type, {
      code,
      repeat,
      ctrlKey: holds('Control'),
      metaKey: holds('Meta'),
      shiftKey: holds('Shift'),
      altKey: holds('Alt'),
    });
  }

  /** Hold a key down (by `code`). Again while it is held is the system repeating it. */
  down(code: string) {
    const repeat = this.held.has(code);
    this.held.add(code);
    return this.key('keydown', code, repeat);
  }

  up(code: string): void {
    this.held.delete(code);
    this.key('keyup', code);
  }

  /** Press a key and let it go, and play the frame that sees it. */
  press(code: string): void {
    this.down(code);
    this.up(code);
    this.tick();
  }

  /** Hold a key down for this many frames. */
  holdFor(code: string, frames: number): void {
    this.down(code);
    this.tick(frames);
    this.up(code);
  }

  /** Pause the game, and go on with it. */
  pauseAndGoOn(): void {
    this.press('Escape');
    this.press('Escape');
  }

  /** The HTML of a player's box on the HUD. */
  hudBox(player: number): string {
    return this.all(`class="p${player} `)[0];
  }

  /** A duel of two players at this keyboard begins. */
  startDuelOfTwo(): void {
    this.game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  }

  /**
   * Play online with someone who never says a word: enough to see this side's screens. `me`: HOST, or PLAYER_2 for the guest.
   * `sends`: hears what this side sends.
   */
  goOnline(me = HOST, sends: (m: NetMessage) => void = () => {}): void {
    this.game.connectOnline({ send: sends, close() {}, onMessage() {}, onClose() {} }, me, 'TEST');
  }

  /** Open the game again in the same browser, which remembers what it did. */
  nextVisit(options: Parameters<typeof openGame>[0] = {}): Promise<BareGame> {
    return openGame({ ...options, saved: this.page.localStorage.all() });
  }

  /** The players look at another window. */
  blur(): void {
    this.page.window.send('blur');
  }

  /** The page goes out of sight, or (`hidden` false) comes back. */
  hide(hidden = true): void {
    this.page.document.visibilityState = hidden ? 'hidden' : 'visible';
    this.page.document.send('visibilitychange');
  }

  /** The tab closes, or goes to another page. `kept`: the browser keeps this one, to show again on Back. */
  leave(kept = false): void {
    this.page.window.send('pagehide', { persisted: kept });
  }

  /** The HTML of every element with this attribute, such as `id="over"`. */
  all(attribute: string): string[] {
    return elements(this.screen.html, attribute);
  }

  /** The HTML of the one element with this attribute. */
  html(attribute: string): string {
    const all = this.all(attribute);
    assert.equal(all.length, 1, `elements with ${attribute}`);
    return all[0];
  }

  /** The words in the element with this id. */
  text(id: string): string {
    return words(this.html(`id="${id}"`));
  }

  /** The heading of the element with this id. */
  title(id: string): string {
    return words(this.heading(id));
  }
  /** The name of that heading's colour in the theme, such as `gold`. */
  titleColor(id: string): string | undefined {
    return /color:var\(--color-(\w+)\)/.exec(this.heading(id))?.[1];
  }
  private heading(id: string): string {
    const heading = /<h([12])\b.*?<\/h\1>/s.exec(this.html(`id="${id}"`));
    assert.ok(heading, `a heading in ${id}`);
    return heading[0];
  }

  /** What the campaign's panel lists of the hex under the cursor, such as `{ Talk: '3 places marked on your map' }`. */
  facts(): Record<string, string> {
    const rows = this.html('id="hex-info"').matchAll(/(<dt.*?<\/dt>)(<dd.*?<\/dd>)/gs);
    return Object.fromEntries([...rows].map(([, what, is]) => [words(what), words(is)]));
  }

  /** Fail unless the element with this id says each of these, as written here and in this order. */
  assertSays(id: string, ...parts: string[]): void {
    const missing = whatIsMissing(this.text(id), parts);
    assert.ok(missing === undefined, `${id}: ${missing}`);
  }

  /** ...and begins with the first of them. */
  assertStarts(id: string, start: string, ...then: string[]): void {
    const text = this.text(id);
    assert.ok(text.startsWith(start), `${id} does not start "${start}": ${text}`);
    this.assertSays(id, start, ...then);
  }

  /** Fail if the element with this id says any of these. */
  assertNeverSays(id: string, ...parts: string[]): void {
    const text = this.text(id);
    for (const part of parts) assert.ok(!text.includes(part), `"${part}" is in ${id}, which says: ${text}`);
  }

  /** The words on the buttons in the element with this id. */
  buttons(id: string): string[] {
    return [...this.html(`id="${id}"`).matchAll(/<button.*?<\/button>/gs)].map(([b]) => words(b));
  }

  /** Whether the button with this attribute is greyed out, and so can't be pressed or have the focus. */
  disabled(attribute: string): boolean {
    return /^<[^>]* disabled=""/.test(this.html(attribute));
  }

  /** What `aria-disabled` says of the element with this attribute: 'true' if it does nothing just now but can have the focus. Undefined without one. */
  ariaDisabled(attribute: string): string | undefined {
    return /^<[^>]* aria-disabled="(\w+)"/.exec(this.html(attribute))?.[1];
  }

  /** Whether the button with this attribute is the one pressed in (`aria-pressed`). */
  pressed(attribute: string): boolean {
    return /^<[^>]* aria-pressed="true"/.test(this.html(attribute));
  }

  /** The words in each player's column of the menu. */
  playerColumns(): string[] {
    return this.all('data-player="')
      .filter((h) => h.startsWith('<section'))
      .map(words);
  }

  /** The players whose boxes are over the fight, as they stand on the screen. */
  hudOrder(): number[] {
    return [...this.html('id="hud"').matchAll(/class="p(\d) /g)].map(([, i]) => Number(i));
  }

  /** How many ships are still to come, for each box over the fight that says so. */
  hudShipsLeft(): number[] {
    return [...this.html('id="hud"').matchAll(/data-left="(\d+)"/g)].map(([, n]) => Number(n));
  }

  /** This, with the gauntlet's leaderboard open over the menu. */
  board(): this {
    if (this.game.sidePage !== 'leaderboard') this.game.gauntlet.openBoard();
    return this;
  }

  /** Whether the element with this id is on the screen. */
  shows(id: string): boolean {
    return this.all(`id="${id}"`).length > 0;
  }

  /** Destroy these players' ships, whatever protects them just now: a gate, or a power-up they drifted into. */
  strike(...players: number[]): void {
    const world = this.game.world!;
    for (const i of players) {
      Object.assign(world.ships[i], { arriving: 0, shield: 0, invuln: 0 });
      world.damageShip(world.ships[i], 999);
    }
  }

  /** Destroy these players' ships, which are the last that they have. */
  strikeOut(...players: number[]): void {
    nothingToCome(this.game.world!, ...players);
    this.strike(...players);
  }

  /** Destroy these players' ships, and play on until the match or duel is called. */
  destroy(...players: number[]): void {
    this.tickUntil(() => this.game.startsIn <= 0, 200); // (it may count down first)
    this.strike(...players);
    this.tickUntil(() => this.game.state !== 'playing', 300);
  }
}

let open: RealGame | null = null;

function close(): void {
  if (open?.online || open?.overlay === 'online') open.leaveOnline({ quiet: true });
  clearTimeout(open?.toastTimer); // (or it would keep Node waiting)
  open?.gauntlet.leaderboard.stop(); // (as would this)
  open = null;
}
afterEach(close);

// After setRendering(true) the scene is worked out in full, but never drawn, by any renderer the game makes.
EffectComposer.prototype.render = () => {};

/**
 * Open the game's menu, with these saved tweaks. Its clock stands still but for `tick`. `saved`: what the
 * browser remembers from before (localStorage), such as `page.localStorage.all()` of an earlier game. `query`: the address's, such as '?fps'. `userAgent`: what the browser calls itself. `touch`: on a phone or tablet. `printed`: what it says is on the keys, by `code`.
 * A fight begins at once, and goes on at once after a pause: only with `countdown` does it count down first, as for players.
 * Its result comes at once too: only with `highlights` are those played before it.
 */
export async function openGame({
  tweaks: files = {},
  saved = {},
  query = '',
  userAgent,
  touch,
  printed,
  countdown = false,
  highlights = false,
}: {
  tweaks?: TweakFiles;
  saved?: Record<string, string>;
  query?: string;
  userAgent?: string;
  touch?: boolean;
  printed?: Record<string, string>;
  countdown?: boolean;
  highlights?: boolean;
} = {}): Promise<BareGame> {
  close();
  const page = newPage(saved, userAgent, touch, printed),
    tweaked = Object.keys(files).length;
  page.location.url.search = query;
  rereadSettings();
  const config = tweaked ? loadConfig(tweakedReadJson(readJson, files)) : structuredClone(shipped);
  if (!countdown) config.campaign.countdown = 0;
  const screen = new Screen();
  const game = new Game(
    config,
    { menus: () => screen, hud: (g) => new HudUpdates(g) },
    { files, tweaked, saved: tweaked },
    { gpu: fakeGpu(), editor: fakeEditor },
  );
  if (!highlights) game.showHighlights = () => false;
  game.setManual();
  game.setRendering(false);
  game.startDemo();
  screen.game = open = game;
  screen.render();
  return new BareGame(game, page, screen);
}

/** A fight of what is picked on the menu, paused. */
export async function paused(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  return p;
}

/** For the rest of the test, frames can be asked for as in a browser. */
export function asInABrowser(t: TestContext): void {
  Object.assign(globalThis, { requestAnimationFrame: () => 0 });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  });
}
