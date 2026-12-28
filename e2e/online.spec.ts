// Online play in real browsers: one happy path through its screens, and what only a browser has: layout, sound,
// touch, drawing, and the config editor's page. What the screens say, the keys, pausing and leaving are tested
// much faster in test/online-screens.test.ts, the host's tweaks in test/online-tweaks.test.ts, and the rules behind
// it all in test/online-session.test.ts: put a test here only if it needs the page.
// The two browsers talk through a relay in the test instead of WebRTC, so no broker is needed.
import { test, expect, hold, openGame, noPixels, editorText, setEditorText } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';
import type { TweakFiles } from '../src/types.ts';
import { fakeLink, type FakeLink } from './fakes/relay-link.ts';


interface Player { page: Page; context: Awaited<ReturnType<Browser['newContext']>>; errors: string[] }

test.use({ viewport: { width: 480, height: 320 } }); // (small, as most of these tests look at the state, not the layout)
test.setTimeout(180_000); // two browsers stepping in turn: slow on CPU-only machines

const TALON = 'config/ships/talon_interceptor.json';
// The guest switching to the host's config rebuilds its renderer and demo match (planet textures,
// ship models): about a second here, but several times that on CI's software GL.
const CONFIG_SWITCH = { timeout: 60_000 };

const NET = JSON.parse(await readFile(new URL('../config/net.json', import.meta.url), 'utf8'));

async function player(browser: Browser, tweaks?: TweakFiles, { phone = false } = {}): Promise<Player> {
  const context = await browser.newContext({ viewport: { width: 480, height: 320 }, hasTouch: phone, isMobile: phone });
  // A busy machine can hold a page up for longer than the other waits before it hangs up (half of this, in real time).
  await context.route('**/config/net.json', (route) => route.fulfill({ json: { ...NET, connectTimeoutSeconds: 1e6 } }));
  // No real matchmaking server: a host that reloads opens its room again, and a guest who waits for one asks for it.
  await context.routeWebSocket(/peerjs/, () => {});
  await context.route(/peerjs\.com/, (route) => route.abort());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await noPixels(page);
  await openGame(page, { tweaks });
  await page.evaluate(() => window.kirbyMelee.setRendering(false)); // state checks only: drawing would make this very slow
  return { page, context, errors };
}

/** Pages that already have window.__relay (it can only be exposed once). */
const relayed = new WeakSet<Page>();

/** The messages between the pages that have yet to arrive. */
const onTheWay = new Set<Promise<void>>();
const arrived = () => Promise.allSettled(onTheWay);
/** Let `page` send messages through window[name], which `deliver` takes to another page. */
const relay = (page: Page, name: string, deliver: (msg: string) => Promise<void>) => page.exposeFunction(name, (msg: string) => {
  const arrives = deliver(msg).finally(() => onTheWay.delete(arrives));
  onTheWay.add(arrives);
  return arrives;
});

/** Join two pages as host (0) and guest (1). They can be joined again after leaving. */
async function connect(host: Player, guest: Player) {
  const pages = [host.page, guest.page];
  for (const [i, page] of pages.entries()) {
    if (!relayed.has(page)) {
      relayed.add(page);
      await relay(page, '__relay', (msg) => pages[1 - i].evaluate((m) => window.__link.deliver(JSON.parse(m)), msg));
    }
    await fakeLink(page, '__link', '__relay');
  }
  for (const [i, page] of pages.entries()) await page.evaluate((me) => window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, me, 'TEST'), i);
}

/** Another page joins the host's game: it is turned into a spectator, as the host's NetLink does for late callers. */
async function spectate(host: Player, spectator: Player) {
  const spec = '__spec', sendsBy = '__relaySpec';
  await relay(host.page, sendsBy, (msg) => spectator.page.evaluate((m) => window.__link.deliver(JSON.parse(m)), msg));
  await relay(spectator.page, '__relay', (msg) => host.page.evaluate(([m, spec]) => (window as unknown as Record<string, FakeLink>)[spec].deliver(JSON.parse(m)), [msg, spec] as const));
  await fakeLink(host.page, spec, sendsBy);
  await fakeLink(spectator.page, '__link', '__relay');
  expect(await host.page.evaluate((spec) => window.__link.onSpectator!((window as unknown as Record<string, FakeLink>)[spec]), spec)).toBe(true);
  await spectator.page.evaluate(() => window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, -1, 'TEST')); // (SPECTATOR in src/net.ts)
}

/**
 * Step the games in turn, as the real-time loop would. What each sends arrives before the next goes on, so that no match stalls because the machine is slow.
 * (How many ticks ahead keys are sent still hangs on the ping, so wait for what they do with `runUntil`.)
 */
async function run(a: Player, b: Player, ticks: number, ...more: Player[]) {
  for (let i = 0; i < ticks; i++) {
    for (const p of [a, b, ...more]) {
      await p.page.evaluate(() => window.kirbyMelee.tick(1 / 60));
      await arrived();
    }
  }
}

/** Step them until `done`, whatever it takes. (expect.poll would wait longer and longer between its tries, up to a second each.) */
async function runUntil(done: () => Promise<boolean>, a: Player, b: Player, ...more: Player[]) {
  for (const end = Date.now() + CONFIG_SWITCH.timeout; !await done();) {
    if (Date.now() > end) throw new Error(`still not so: ${done}`);
    await run(a, b, 2, ...more);
  }
}
/** Step them until every one is in this state. */
const reach = (then: string, ...players: [Player, Player, ...Player[]]) => runUntil(async () => (await Promise.all(players.map(state))).every((s) => s.state === then), ...players);

/** Step them until the fight is paused on both screens, or goes on: which tick that is hangs on how long the messages take. */
const bothPaused = (paused: boolean, a: Player, b: Player) => runUntil(async () => (await Promise.all([a, b].map((p) => p.page.evaluate(() => window.kirbyMelee.onlinePaused)))).every((now) => now === paused), a, b);
/** Esc in a fight that isn't waiting for the other's keys: while it is, that opens the box to leave from instead. (Only a step changes that, so it still holds as the key goes down.) */
async function pressPause(p: Player, a: Player, b: Player, ...more: Player[]) {
  await runUntil(() => p.page.evaluate(() => !window.kirbyMelee.netWaiting()), a, b, ...more);
  await p.page.keyboard.press('Escape');
}
/** Whose engines this page is sounding. */
const engines = (p: Player) => p.page.evaluate(() => [...window.kirbyMelee.sound.loops.keys()].filter((l) => l.startsWith('thrust')));

const state = (p: Player) => p.page.evaluate(() => {
  const g = window.kirbyMelee;
  return { mode: g.mode, state: g.state, tick: g.online?.lock?.tick, resyncs: g.online?.lock?.resyncs ?? 0, ships: g.world?.ships.map((s) => s.cfg.id) };
});

/** Host and guest in a duel that has just begun, with fingerprint checks off: a drift now is never resynced. */
async function duelUnderway(browser: Browser) {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest);
  await run(host, guest, 30);
  for (const p of [host, guest]) await p.page.evaluate(() => { window.kirbyMelee.online!.lock!.hashEvery = 1e9; });
  return { host, guest };
}

/** The page goes out of sight, or comes back, as the browser tells it. */
const show = (p: Player, state: 'hidden' | 'visible') => p.page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
/** `seconds` on this page alone. */
const playOne = (p: Player, seconds: number) => p.page.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.kirbyMelee.tick(1 / 60); }, seconds);

test('two players and a spectator, by the buttons: ready, pause, a result, a rematch, and leaving', async ({ browser }) => {
  const host = await player(browser, { 'config/game.json': { arena: { width: 3000 } } }), guest = await player(browser), spectator = await player(browser);
  const everyone = [host, guest, spectator], [h, g, s] = everyone.map((p) => p.page);
  for (const p of [h, g, s]) await p.setViewportSize({ width: 1280, height: 720 });
  const both = (then: string) => reach(then, host, guest, spectator);
  // (The host takes no "ready" from a guest that has yet to load its tweaks.)
  const loaded = () => expect.poll(() => h.evaluate(() => { const o = window.kirbyMelee.online!; return o.guestConfig === o.configHash; }), CONFIG_SWITCH).toBe(true);
  await connect(host, guest);
  await spectate(host, spectator);
  // (They load the host's tweaks from the site's real files.)
  for (const p of [g, s]) await expect.poll(() => p.evaluate(() => window.kirbyMelee.config.game.arena.width), CONFIG_SWITCH).toBe(3000);
  await loaded();
  await run(host, guest, 2, spectator);
  for (const p of [h, g]) await p.click('#btn-fight');
  await both('playing');
  await pressPause(guest, host, guest, spectator);
  await runUntil(async () => await s.locator('#pause').count() === 1, host, guest, spectator);
  await h.click('#btn-resume');
  await runUntil(async () => await s.locator('#pause').count() === 0, host, guest, spectator);

  await h.evaluate(() => { const w = window.kirbyMelee.world!; w.ships[1].alive = false; w.endTimer = w.dt / 2; });
  await both('over');
  await expect(h.locator('#over')).toContainText('You win!');
  await expect(g.locator('#over')).toContainText('You lose');
  await h.click('#btn-rematch');
  await expect(g.locator('#over')).toContainText('Your opponent wants a rematch.');
  await g.click('#btn-menu');
  await g.click('#btn-fight');
  await both('playing');

  // The guest leaves, and the host waits for the next one, then gives that up too.
  await g.click('#btn-leave');
  await expect(g.locator('#menu')).toBeVisible();
  await h.click('#btn-wait-next');
  await expect(h.locator('#room-code')).toHaveText('TEST');
  await expect(s.locator('#btn-take-seat')).toBeVisible();
  await h.click('#btn-online-cancel');
  await expect(s.locator('#toast')).toContainText('The host left');

  // The two play again, and the host leaves in the middle of it.
  await connect(host, guest);
  await loaded();
  for (const p of [h, g]) await p.click('#btn-fight');
  await reach('playing', host, guest);
  await h.click('#btn-leave');
  await g.click('#stopped #btn-parted-menu');
  await expect(g.locator('#menu')).toBeVisible();
  for (const p of everyone) { expect(p.errors).toEqual([]); await p.context.close(); }
});

test('three players and a computer in a melee, by the buttons: seats, a new team, ready, a result and the teams again', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser), third = await player(browser);
  const everyone = [host, guest, third] as const, [h, g, t] = everyone.map((p) => p.page);
  for (const p of [h, g, t]) await p.setViewportSize({ width: 1280, height: 720 });
  const all = (then: string) => reach(then, ...everyone);
  await connect(host, guest);
  await spectate(host, third);
  await run(host, guest, 2, third);
  await h.getByRole('button', { name: 'Melee' }).click();
  await expect(t.locator('.player')).toHaveCount(3);
  await expect(t.locator('.player').nth(2)).toContainText('(you)');
  await h.click('#btn-add-computer');
  await h.locator('.player').nth(3).getByRole('button', { name: 'Easy' }).click();
  await expect(t.locator('.player').nth(3)).toContainText('Skill: Easy');
  await h.locator('.player').nth(2).getByTitle('Bigger budget').click();
  await expect(t.locator('.player').nth(2).locator('.val')).toHaveText('65');
  const team = t.locator('.player').nth(2).locator('.team-list');
  await team.locator('.keep').first().click();
  const kept = await team.locator('.name').first().textContent();
  await t.locator('.player').nth(2).getByRole('button', { name: /^New/ }).click();
  await expect(team).toContainText(kept!);
  await expect(h.locator('.player').nth(2).locator('.team-list')).toContainText(kept!);
  for (const p of [h, g, t]) await p.click('#btn-fight');
  await all('playing');

  // Four boxes, over nothing of each other, the player's own the largest.
  await expect(t.locator('#hud .p2 .ability')).toHaveCount(2);
  const boxes = await Promise.all([2, 0, 1, 3].map(async (i) => (await t.locator(`#hud .p${i}`).boundingBox())!));
  for (const b of boxes.slice(1)) expect(b.height).toBeLessThan(boxes[0].height * 0.7);
  for (const [i, b] of boxes.entries()) if (i > 1) expect(b.y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height);

  await h.evaluate(() => {
    const w = window.kirbyMelee.world!;
    for (const s of w.ships.slice(1)) { (w.fleets as unknown as unknown[][])[s.player].length = s.nth + 1; s.alive = false; }
  });
  await all('over');
  await expect(h.locator('#over')).toContainText('You win!');
  await expect(t.locator('#over .side')).toHaveCount(4);
  await t.click('#btn-rematch');
  await expect(h.locator('#over')).toContainText('Player 3 wants a rematch.');
  await h.click('#btn-menu');
  await expect(h.locator('.player').nth(2)).toContainText('READY');
  for (const p of everyone) expect(p.errors).toEqual([]);
});

test('a gauntlet for two, by the buttons: a pick each, then a lost partner: the host carries on with a computer wingman, the guest on a phone ends the run', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser, undefined, { phone: true });
  await guest.page.setViewportSize({ width: 844, height: 390 });
  await connect(host, guest);
  await host.page.locator('#mode-tabs').getByRole('button', { name: 'Gauntlet' }).click();
  await runUntil(async () => (await state(guest)).mode === 'gauntlet', host, guest);
  for (const p of [host, guest]) await p.page.click('#btn-fight');
  await reach('playing', host, guest);
  await host.page.evaluate(() => { // the host's word goes: the pair is lost
    const w = window.kirbyMelee.world!;
    for (const s of w.ships.slice(2)) w.damageShip(Object.assign(s, { shield: 0, invuln: 0 }), 999);
  });
  await reach('between', host, guest);
  await run(host, guest, 60); // (a press counts once the screen has been there for a moment)
  await host.page.click('[data-offer="0.1"]');
  await guest.page.tap('[data-offer="1.1"]');
  // ...and one way for the two.
  await runUntil(async () => (await host.page.locator('[data-way]').count()) > 0 && (await guest.page.locator('[data-way]').count()) > 0, host, guest);
  await host.page.click('#btn-fly');
  await guest.page.tap('[data-way="0"]');
  await guest.page.tap('#btn-fly');
  await reach('playing', host, guest);
  for (const p of [host, guest]) await p.page.evaluate(() => {
    Object.assign(window.__link, { token: 'secret', holdSeat: () => 'back' });
    window.kirbyMelee.lobby.join = async () => {}; // (there is no broker to find the host through)
    window.__link.onClose!();
  });
  await playOne(host, 0.1);
  await host.page.click('#btn-carry-on');
  const before = (await state(host)).tick!;
  await playOne(host, 1);
  expect((await state(host)).tick).toBeGreaterThan(before + 30);
  await expect(host.page.locator('#hud')).toContainText('Computer wingman');
  // The phone has room for both ways on.
  for (const id of ['#btn-carry-on', '#btn-parted-menu']) await expect(guest.page.locator(id)).toBeInViewport({ ratio: 1 });
  await guest.page.tap('#btn-parted-menu');
  expect((await state(guest)).state).toBe('menu');
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('two players on different releases: each button that reloads the page does, and one joins again', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser), h = host.page, g = guest.page;
  await h.evaluate(() => { const w = window.kirbyMelee.world!; w.ships[1].alive = false; w.endTimer = w.dt / 2; });
  await reach('over', host, guest);
  for (const [at, p] of [h, g].entries()) await p.evaluate((at) => { const k = window.kirbyMelee; k.release = { id: `built at ${at}`, at }; k.online!.mixed = { id: 'other', at: 1 - at }; }, at);
  await g.click('#btn-rematch');
  await g.click('#btn-parted-rejoin');
  await expect(g.locator('#online-status')).toContainText('You will rejoin automatically');
  await g.click('#btn-online-cancel');
  await Promise.all([h.waitForEvent('load'), h.click('#btn-parted-reload')]);

  await h.waitForFunction(() => window.kirbyMelee?.played);
  await h.evaluate(() => window.kirbyMelee.toast('Your copy of the game is older.', 60_000, true));
  await Promise.all([h.waitForEvent('load'), h.click('#btn-toast-action')]);
  for (const p of [host, guest]) { expect(p.errors).toEqual([]); await p.context.close(); }
});

const XSS = '<img src=x onerror="window.__pwned=1">';

test('a host cannot run script on the guest through its tweaks', async ({ browser }) => {
  // HTML in free text is allowed, but shown as text.
  const host = await player(browser, { [TALON]: { name: XSS, role: XSS } });
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  const g = guest.page;
  // The host's own tweaks have arrived: any still on their way would replace the bad ones the test sends next.
  await expect.poll(() => g.evaluate(() => window.kirbyMelee.ship('talon_interceptor').name), CONFIG_SWITCH).toBe(XSS);
  await g.evaluate(() => window.kirbyMelee.setMode('team'));
  await g.evaluate(() => window.kirbyMelee.setMode('duel'));
  await expect(g.locator('#players .ship-card img')).toHaveCount(0);
  await expect(g.locator('#players .ship-card .name').filter({ hasText: XSS }).first()).toBeVisible();

  // HTML where the game expects a number or a color is refused outright: the guest leaves.
  // Leaving switches the guest back to its own config before the toast shows, so allow for that.
  await g.evaluate((xss) => window.kirbyMelee.online!.receive({ type: 'tweaks', files: { 'config/ships/talon_interceptor.json': { score: xss } }, config: 'x' }), XSS);
  await expect(g.locator('#toast')).toHaveText(/could not be used/, CONFIG_SWITCH);
  expect(await g.evaluate(() => window.kirbyMelee.online)).toBeNull();

  expect(await g.evaluate(() => window.__pwned)).toBeUndefined();
  // The host's tweaks were never saved on the guest.
  expect(await g.evaluate(() => JSON.parse(localStorage.getItem('kirby-melee.tweaks')!).files)).toEqual({ 'config/game.json': { arena: { width: 3000 } } });
  await host.context.close();
  await guest.context.close();
});

test('an online pause holds the sound and the picture on both screens; each has the keys of its own ship', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest);
  // The host is thrusting, and both hear its engine.
  for (const p of [host, guest]) {
    await p.page.keyboard.press('Shift'); // browsers only start audio after a key press or click
    await p.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  }
  await host.page.keyboard.down('KeyW');
  await runUntil(async () => (await Promise.all([host, guest].map(engines))).every((on) => on.length === 1), host, guest);

  // Each sees their own ship's abilities, with both keys that use them.
  const primary = guest.page.locator('#hud .p1 .ability[data-slot="primary"]');
  await expect(primary.locator('.key')).toHaveText(['F', ';']);
  const [f, semicolon] = await primary.locator('.key').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  expect(f, 'in the order of the players').toBeLessThan(semicolon);
  // Long key names leave the ability's name room, and a key that is in both sets shows once.
  const bind = (keys: string[]) => guest.page.evaluate((keys) => { const k = window.kirbyMelee; k.config.controls.players.forEach((p, i) => { p.primary = keys[i]; }); k.render(); }, keys);
  await bind(['NumpadSubtract', 'NumpadMultiply']);
  expect((await primary.locator('.name').boundingBox())!.width).toBeGreaterThan(80);
  expect((await primary.boundingBox())!.height).toBeLessThan(40);
  await bind(['KeyF', 'KeyF']);
  await expect(primary.locator('.key')).toHaveText(['F']);
  await bind(['KeyF', 'Semicolon']);
  await expect(guest.page.locator('#hud .p0 .ability')).toHaveCount(0);
  await expect(host.page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(host.page.locator('#hud .p1 .ability')).toHaveCount(0);

  // The guest pauses: both games stop and say who paused.
  await pressPause(guest, host, guest);
  await bothPaused(true, host, guest);
  // The ships stand still, so nothing drones on, though the key is still down.
  for (const p of [host, guest]) {
    await p.page.waitForFunction(() => window.kirbyMelee.sound.ctx!.state === 'suspended');
    expect(await engines(p), 'held, to go on with the fight').toHaveLength(1);
  }
  await host.page.keyboard.up('KeyW');
  // The paused picture holds still, so the holes the pause screen leaves round the ships stay on them:
  // a camera still easing toward the ships, or shaking from a hit, doesn't move.
  const still = await host.page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.setRendering(true);
    k.tick(1 / 60);
    r.view.x += 300;
    r.shake = 12;
    const view = { ...r.view };
    for (let i = 0; i < 5; i++) k.tick(1 / 60);
    // Online, a cloaked ship stays hidden while paused, even the player's own: no hole shows where it is.
    k.world!.ships.forEach((s) => { s.cloak = 1; });
    k.tick(1 / 60);
    const holes = r.shipSpots(k.world!).length;
    k.world!.ships.forEach((s) => { s.cloak = 0; });
    k.setRendering(false);
    return { moved: r.view.x - view.x, shake: r.shake, holes };
  });
  expect(still).toEqual({ moved: 0, shake: 0, holes: 0 });

  await host.page.keyboard.press('Enter');
  await bothPaused(false, host, guest);
  for (const p of [host, guest]) await p.page.waitForFunction(() => window.kirbyMelee.sound.ctx!.state === 'running');
  // (Pages that a busy machine holds up for long don't hang up on each other: see player().)
  expect(await guest.page.evaluate(() => window.kirbyMelee.config.net.connectTimeoutSeconds)).toBeGreaterThan(1e5);

  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('the online status bar covers nothing on the match\'s screens', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  await expect(guest.page.locator('#tweaks-note')).toHaveText(/host's config/, CONFIG_SWITCH); // one more line in the menu
  // A phone's pause, between-duels and result screens, on the guest's page alone.
  await guest.page.setViewportSize({ width: 844, height: 390 });
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(async () => (await state(guest)).mode).toBe('team');
  await run(host, guest, 2);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest);
  await run(host, guest, 60);
  await pressPause(guest, host, guest);
  await bothPaused(true, host, guest);
  const covered = (id: string) => guest.page.locator(id).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const bottom = Math.max(...[...el.children].filter((c) => !c.classList.contains('veil')).map((c) => c.getBoundingClientRect().bottom));
    return { scrolls: el.scrollHeight > el.clientHeight, under: bottom - document.querySelector('#net-info')!.getBoundingClientRect().top };
  });
  const end = (p = guest) => p.page.evaluate(() => window.kirbyMelee.teamBattle.fightOver({ crew: [5, 0], energy: [5, 0] }));
  for (const id of ['#pause', '#between', '#over']) {
    if (id === '#between') {
      await end();
      // Before any scrolling, the button that goes on waits just above the bar.
      const gap = await guest.page.evaluate(() => document.querySelector('#net-info')!.getBoundingClientRect().top - document.querySelector('#btn-next')!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(25);
    }
    if (id === '#over') while ((await state(guest)).state !== 'over') await end();
    const { scrolls, under } = await covered(id);
    expect(scrolls, `${id} is taller than the phone, so its end could be under the bar`).toBe(true);
    expect(under, id).toBeLessThanOrEqual(0);
  }

  // On a result screen much taller than the phone (as big teams make it), the button that goes on, and whom the next match
  // waits for, show above the bar before any scrolling.
  await guest.page.setViewportSize({ width: 844, height: 220 });
  await guest.page.locator('#over').evaluate((el) => { el.scrollTop = 0; });
  const inView = (el: Element) => {
    const { x, width, top, bottom } = el.getBoundingClientRect();
    return bottom <= document.querySelector('#net-info')!.getBoundingClientRect().top && el.contains(document.elementFromPoint(x + width / 2, (top + bottom) / 2));
  };
  const button = (name: RegExp) => guest.page.locator('#over').getByRole('button', { name }).evaluate(inView);
  const note = (text: RegExp) => guest.page.locator('#over').getByText(text).evaluate(inView);
  await guest.page.evaluate(() => window.kirbyMelee.startMatch()); // (the host is still in the match)
  expect([await button(/Rematch/), await note(/^Waiting for/)], 'after pressing Rematch').toEqual([true, true]);
  while ((await state(host)).state !== 'over') await end(host);
  await guest.page.locator('#btn-menu').focus();
  await host.page.evaluate(() => { window.kirbyMelee.showMenu(); window.kirbyMelee.setMode('duel'); });
  expect([await button(/To the picker/), await note(/changed the next match/)], 'once the host has picked another mode').toEqual([true, true]);
  await expect(guest.page.locator('#btn-menu'), 'whoever was at the button there before still is').toBeFocused();
  await guest.page.locator('#over').evaluate((el) => { el.scrollTop = el.scrollHeight; });

  // Its longest line, on a small phone with the sound muted: it stays off the gear and the sound button (Leave is at that end).
  await guest.page.setViewportSize({ width: 667, height: 375 });
  const [barRight, soundLeft] = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    if (!k.sound.muted) k.sound.toggleMute();
    Object.assign(o, { code: 'ABCDE', rtt: 238, watchers: 8 });
    o.lock!.resyncs = 3;
    k.render();
    return [document.querySelector('#net-info')!.getBoundingClientRect().right, document.querySelector('#btn-settings')!.getBoundingClientRect().left];
  });
  await expect(guest.page.locator('#net-info')).toContainText('8 watching · resynced 3×');
  await expect(guest.page.locator('#sound-toggle')).toContainText('Muted');
  expect(barRight).toBeLessThanOrEqual(soundLeft);
  await host.context.close();
  await guest.context.close();
});

test('while the other player\'s game has gone quiet, the ships standing still make no sound or exhaust', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.keyboard.press('Shift'); // browsers only start audio after a key press or click
  await host.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  // (Always the same arena, without mines: the host flies blind for some seconds, and in some it would crash.)
  await host.page.evaluate(() => { crypto.getRandomValues = (into) => { (into as unknown as Uint32Array).fill(9); return into; }; });
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest); // (the demo behind the menu sounds engines too)
  await host.page.keyboard.down('KeyW');
  const engineOn = async () => (await engines(host)).length === 1;
  await runUntil(engineOn, host, guest);

  // The guest's browser stops running its page (it switched tab, say).
  const quiet = await host.page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    r.composer.render = () => {}; // (the scene is worked out, but not sent to the software GPU)
    k.setRendering(true);
    const heard = () => k.sound.loops.size;
    while (!k.online!.pace.stalled) k.tick(1 / 60);
    for (let i = 0; i < 6; i++) k.tick(1 / 60);
    const hiccup = heard();
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    const add = r.pool.add;
    let puffs = 0;
    r.pool.add = ((...a: Parameters<typeof add>) => { puffs++; return add.apply(r.pool, a); }) as typeof add;
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    r.pool.add = add;
    k.setRendering(false);
    return { waiting: k.netWaiting(), hiccup, after: heard(), puffs };
  });
  expect(quiet).toEqual({ waiting: true, hiccup: 1, after: 0, puffs: 0 });

  // Its page runs for a moment now and then. The match goes on, and until it is sure to, the notice stays: the picture, and so the camera, keeps up with the match.
  const at = () => host.page.evaluate(() => { const k = window.kirbyMelee; return { waiting: k.netWaiting(), drawn: k.renderer.time, played: k.online!.lock!.tick * k.world!.dt }; });
  await host.page.evaluate(() => window.kirbyMelee.setRendering(true));
  let played = 0;
  for (let s = 0; s < 3; s++) {
    await host.page.evaluate(() => { const k = window.kirbyMelee; for (let i = 0; i < 200 && !(k.online!.pace.stalled > k.config.net.waitingNoticeSeconds); i++) k.tick(1 / 60); });
    const before = await at();
    expect(before.waiting).toBe(true);
    await guest.page.evaluate(() => { for (let i = 0; i < 15; i++) window.kirbyMelee.tick(1 / 60); });
    await arrived(); // (the host plays only as far as it has heard from the guest)
    await host.page.evaluate(() => { for (let i = 0; i < 15; i++) window.kirbyMelee.tick(1 / 60); });
    const after = await at();
    expect(after.waiting).toBe(true);
    expect(after.drawn - before.drawn).toBeCloseTo(after.played - before.played, 5);
    played += after.played - before.played;
  }
  expect(played).toBeGreaterThan(0.4);
  await host.page.evaluate(() => window.kirbyMelee.setRendering(false));

  // It comes back, and so does the engine, once play has run on for half a second.
  const back = (await at()).played;
  await runUntil(engineOn, host, guest);
  expect((await at()).played - back, 'seconds of play').toBeLessThan(1);
  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('the notice about a silent opponent stands on the pause screen where it covers nothing and moves nothing, and has a button to stop waiting', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page, wait = h.locator('#net-wait');
  await h.evaluate(() => { window.kirbyMelee.config.net.connectTimeoutSeconds = 20; }); // (as shipped)
  const box = async (id: string) => (await h.locator(id).boundingBox())!;
  // It says the most as the opponent has switched away.
  await show(guest, 'hidden');
  await h.waitForFunction(() => window.kirbyMelee.online!.theirAway);
  await playOne(host, 0.5);
  expect(await h.evaluate(() => window.kirbyMelee.onlinePaused)).toBe(true);
  await playOne(host, 1);
  for (const [width, height] of [[568, 320], [1280, 720], [480, 320]]) {
    await h.setViewportSize({ width, height });
    await expect(wait.getByText('You can go on once they are back.')).toBeVisible();
    const notice = await box('#net-wait');
    expect(notice.y, `${width}x${height}`).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual((await box('#btn-resume')).y);
  }
  await show(guest, 'visible');
  await expect.poll(() => h.evaluate(() => window.kirbyMelee.online!.theirAway)).toBe(false);

  // One gone silent gets a countdown.
  await playOne(host, 3.5);
  const silentFor = (seconds: number) => h.evaluate((s) => { const k = window.kirbyMelee; k.online!.heard = performance.now() - s * 1000; k.tick(1 / 60); }, seconds);
  await h.evaluate(() => { const k = window.kirbyMelee; k.online!.lock!.paused = true; k.render(); });
  await expect(h.locator('#pause #btn-stop-waiting')).toBeVisible();
  // It comes and goes, so it must not move the buttons: a click on Resume would land on Leave.
  for (const [width, height] of [[1280, 720], [667, 375], [568, 320]]) {
    await h.setViewportSize({ width, height });
    await silentFor(5);
    const notice = await box('#net-wait'), resume = await box('#btn-resume');
    expect(notice.y).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual(resume.y);
    // On a wide screen it stands between the two ships' sheets.
    if (width === 1280) {
      const [left, right] = [await box('.pause-ship.p0'), await box('.pause-ship.p1')];
      expect(notice.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(notice.x + notice.width).toBeLessThanOrEqual(right.x);
    }
    await h.evaluate(() => { const k = window.kirbyMelee; k.online!.pace.stalled = k.online!.pace.waitShown = 0; k.live = ''; k.render(); }); // the guest's keys came
    await expect(wait).toHaveCount(0);
    expect(await box('#btn-resume')).toEqual(resume);
    await h.evaluate(() => { window.kirbyMelee.online!.pace.stalled = 5; });
  }
  await silentFor(5);
  await h.click('#btn-stop-waiting'); // not enough
  await playOne(host, 1.1);
  expect(await h.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await silentFor(5);
  await hold(h, h.locator('#btn-stop-waiting'));
  await expect(h.locator('#online-status')).toHaveText(/^You stopped waiting for your opponent\. Your room is still open/);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('a host who looks elsewhere hears someone join', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser);
  await host.page.keyboard.press('Shift');
  await host.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  await host.page.evaluate(() => {
    const { sound } = window.kirbyMelee, play = sound.play, w = window as unknown as { __played: unknown[] };
    w.__played = [];
    sound.play = (...a) => { const p = play.apply(sound, a); if (p) w.__played.push(a[0]); return p; };
  });
  await show(host, 'hidden');
  await connect(host, guest);
  await expect(host.page).toHaveTitle('Opponent joined!');
  expect(await host.page.evaluate(() => (window as unknown as { __played: unknown[] }).__played)).toContain(await host.page.evaluate(() => window.kirbyMelee.sound.cfg.events.joined));
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('on a phone the ways on from a battle the other player left between duels are in view, clear of the status bar', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page;
  await h.setViewportSize({ width: 844, height: 390 });
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(h.locator('#stopped')).toBeVisible();
  await h.click('#btn-wait-next');
  await connect(host, guest);
  await h.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.mode)).toBe('team');
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest);
  await h.evaluate(() => window.kirbyMelee.teamBattle.fightOver({ crew: [5, 0], energy: [5, 0] }));
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(h.locator('#between')).toContainText('Your opponent left the game.');
  const { scrolls, bar, ends } = await h.evaluate(() => {
    const el = document.querySelector('#between')!, box = (id: string) => document.querySelector(id)!.getBoundingClientRect();
    return { scrolls: el.scrollHeight > el.clientHeight, bar: box('#net-info').top, ends: [box('#btn-wait-next').bottom, box('#btn-parted-menu').bottom] };
  });
  // And so is what they answer to: nothing lies over it.
  expect(await h.locator('#between').getByText('Your room is still open.').evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  expect(scrolls, 'taller than the phone').toBe(true);
  for (const end of ends) expect(end).toBeLessThanOrEqual(bar);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('a guest sent a broken ending, or a world that only breaks once it is drawn, leaves too', async ({ browser }) => {
  test.slow();
  const { host, guest } = await duelUnderway(browser);
  // The toast is read in the same go: on a busy machine, what was drawn keeps the page for so long that the toast's few seconds are over before the test can look again.
  const drawn = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!;
    k.setRendering(true);
    k.online!.ahead = null; // as for a spectator: a guest's guess at what comes next (src/foresight.ts) would meet them before any drawing
    k.updateAbilityLabels = () => {}; // the HUD's labels would meet the empty ships as the result comes up, before any drawing
    // Everything the checks look at is there, but the ships themselves are empty.
    const s = { ships: w.ships.map((x) => ({ id: x.id, player: x.player, nth: x.nth, side: x.side })), projectiles: [], drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], gates: [], platforms: [], mines: [], convoys: [], transports: [], hulks: [], wards: [], parts: [], asteroidRespawnTimers: [], orphans: [], leaving: null, towedBy: null, towed: [], winner: null };
    k.online!.receive({ type: 'over', n: 0, s });
    const onlineBeforeDrawing = !!k.online;
    k.acc = 0;
    k.tick(0.001); // too short for a step, so drawing is the first to meet it
    return { onlineBeforeDrawing, toast: document.querySelector('#toast')?.textContent };
  });
  expect(drawn.onlineBeforeDrawing).toBe(true);
  expect((await state(guest)).state).toBe('menu');
  expect(drawn.toast).toContain('Something went wrong in the online game');
  await guest.page.evaluate(() => { for (let i = 0; i < 3; i++) window.kirbyMelee.tick(1 / 60); });
  expect(await guest.page.evaluate(() => !!window.kirbyMelee.online)).toBe(false);
  expect(guest.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

/** Hold back every config file this page asks for from now on, until the returned function is called. */
async function holdConfig(page: Page): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/config/**', async (route) => { await released; await route.fallback(); });
  return release;
}

/** The host opens the editor, writes this as the Talon's file, saves, and closes the editor at once. */
async function saveTalonAndClose(h: Page, change: (talon: Record<string, unknown>) => object) {
  await h.click('#btn-tweaks');
  await h.locator(`#tweaks .files button[title^="${TALON}"]`).click();
  await expect(h.locator('#tweaks .path')).toHaveText(TALON);
  const talon = JSON.parse(await editorText(h));
  const release = await holdConfig(h);
  await setEditorText(h, JSON.stringify(change(talon), null, 2));
  await h.click('#tweaks .btn-save');
  await h.click('#tweaks .btn-close');
  await expect(h.locator('#tweaks')).toBeHidden();
  return release;
}


test('flying by touch online: no Leave button among the controls, and the buttons are your own ship\'s', async ({ browser }) => {
  const host = await player(browser, undefined, { phone: true }), guest = await player(browser, undefined, { phone: true });
  const g = guest.page;
  await connect(host, guest);
  await g.setViewportSize({ width: 568, height: 320 });
  await run(host, guest, 2);
  for (const [i, p] of [host, guest].entries()) await p.page.evaluate((i) => { const k = window.kirbyMelee; k.picks[i].ship = k.config.ships[i].id; k.online!.sendPick(); }, i);
  await run(host, guest, 2);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await reach('playing', host, guest);
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = false; k.render(); });
  await expect(g.locator('#btn-leave')).toBeVisible(); // with a keyboard it stays
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = true; k.online!.rtt = 238; k.render(); });

  await expect(g.locator('#net-info')).toHaveText('238 ms ping');
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  const name = await g.evaluate(() => window.kirbyMelee.world!.ships[1].cfg.primary!.name!);
  await expect(g.locator('#touch-primary')).toHaveText(name);
  const colors = await g.evaluate(() => [getComputedStyle(document.querySelector('#touch-controls')!).getPropertyValue('--pc'), ...window.kirbyMelee.colors]);
  expect(colors[0]).toBe(colors[2]);
  const [bar, stick, special] = await Promise.all(['#net-info', '#touch-rest', '#touch-secondary'].map(async (sel) => (await g.locator(sel).boundingBox())!));
  expect(bar.x).toBeGreaterThanOrEqual(stick.x + stick.width);
  expect(bar.x + bar.width).toBeLessThanOrEqual(special.x);

  // An opponent gone quiet can't be asked for a pause, so leaving is offered up with that notice, clear of the thumbs.
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0);
  const stall = (page: Page, stalled: number) => page.evaluate((stalled) => { const k = window.kirbyMelee; Object.assign(k.online!.pace, { waitShown: stalled, stalled }); k.render(); }, stalled);
  await stall(g, 1);
  await expect(g.locator('#net-wait')).toBeVisible();
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0); // it may be a mere hiccup
  await host.page.setViewportSize({ width: 568, height: 320 });
  await host.page.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    Object.defineProperty(o, 'givesUpIn', { configurable: true, get: () => 20 });
    k.touchUi = true;
    o.rtt = 238;
  });
  for (const p of [g, host.page]) { // the host has more there: a countdown, and "Stop waiting"
    await stall(p, 3);
    const leave = (await p.locator('#btn-wait-leave').boundingBox())!, ping = (await p.locator('#net-info').boundingBox())!;
    expect(leave.y + leave.height).toBeLessThanOrEqual(ping.y);
    expect(leave.y + leave.height).toBeLessThanOrEqual((await p.locator('#touch-secondary').boundingBox())!.y); // nor on the ability buttons
    await p.locator('#touch-pause').click(); // the box has its own Leave, in place of that one
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave online game');
    await p.locator('#btn-keep-waiting').click();
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave');
    await stall(p, 0);
  }
  await expect(host.page.locator('#net-wait')).toHaveCount(0);
  await host.page.evaluate(() => { const k = window.kirbyMelee; delete (k.online as { givesUpIn?: unknown }).givesUpIn; });

  // Paused, the bar is whole again.
  await g.evaluate(() => window.kirbyMelee.togglePause());
  await bothPaused(true, host, guest);
  await expect(g.locator('#btn-quit')).toBeVisible();
  await expect(g.locator('#btn-leave')).toBeVisible();

  // Between duels that screen has its own button, except that a spectator, whose thumbs are idle, keeps the bar's.
  await g.evaluate(() => {
    const k = window.kirbyMelee;
    k.online!.lock!.paused = false;
    k.setOverlay('between');
  });
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  await g.evaluate(() => { const k = window.kirbyMelee; Object.defineProperty(k, 'spectating', { get: () => true }); k.render(); });
  await expect(g.locator('#btn-leave')).toBeVisible();
  for (const p of [host, guest]) { expect(p.errors).toEqual([]); await p.context.close(); }
});

test('the host\'s config editor: saved and closed while it loads, the picker says so; typed in meanwhile, it stays as it was', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const h = host.page, text = h.locator('#tweaks .cm-content'), scroller = h.locator('#tweaks .cm-scroller');
  const release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 30 }));
  await expect(h.locator('#menu .saving')).toHaveText(/Loading your saved tweaks/); // why nothing starts
  await h.setViewportSize({ width: 1280, height: 720 }); // and nothing covers it
  expect(await h.locator('#menu .saving').evaluate((el) => {
    const r = el.getBoundingClientRect(), bar = document.querySelector('#net-info')!.getBoundingClientRect();
    return r.bottom <= bar.top;
  })).toBe(true);

  await h.click('#btn-tweaks');
  await expect(text).toContainText('"crew": 30');
  await expect(text).not.toHaveAttribute('aria-readonly', 'true');
  const edited = (await editorText(h)).replace(/"mass": [\d.]+/, '"mass": 9.5');
  await setEditorText(h, edited);
  await scroller.evaluate((t) => { t.scrollTop = 200; });
  release();
  await expect(h.locator('#tweaks .status')).toHaveText(/Saved\. Sent to your opponent/);
  expect(await editorText(h)).toBe(edited);
  expect(await scroller.evaluate((t) => t.scrollTop)).toBe(200); // typing goes on where it was
  await expect(h.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toHaveCount(1);
  await expect(h.locator('#tweaks .btn-save')).toContainText('Save & apply');
  await h.click('#tweaks .btn-save');
  await expect(h.locator('#tweaks .files button.draft')).toHaveCount(0);
  await h.click('#tweaks .btn-close');
  for (const p of [host, guest]) await expect.poll(() => p.page.evaluate(() => { const { crew, mass } = window.kirbyMelee.ship('talon_interceptor'); return [crew, mass]; }), CONFIG_SWITCH).toEqual([30, 9.5]);
  for (const p of [host, guest]) { expect(p.errors).toEqual([]); await p.context.close(); }
});
