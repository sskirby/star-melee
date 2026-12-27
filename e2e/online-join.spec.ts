// The Play online dialog where it needs a browser: typing and focus, reloading the page, layout, and what reaches
// Sentry and GoatCounter. What it says and does at every step is in test/online-dialog.test.ts.
// PeerJS is replaced by a stand-in the test drives, so no matchmaking server is needed.
import { test, expect, hold, openGame, waitForGame, noPixels, TWEAKS_KEY } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';
import { PROTOCOL_VERSION } from '../src/protocol.ts';
import type { NetLink } from '../src/net.ts';
import { fakeLink } from './fakes/relay-link.ts';
import { scriptedPeerJsScript } from './fakes/scripted-peerjs.ts';
import { errorsSent, logsSent, sendNow } from './sentry-reports.ts';

/** Every NetLink the dialog makes loads the scripted stand-in for PeerJS (e2e/fakes/scripted-peerjs.ts). */
async function fakePeerJs(page: Page) {
  await page.addScriptTag({ content: scriptedPeerJsScript });
  await page.evaluate(() => {
    const lobby = window.kirbyMelee.lobby;
    const newLink = lobby.newLink.bind(lobby);
    lobby.newLink = (role) => {
      const link = newLink(role);
      link.load = async () => { link.onStage('library'); return window.ScriptedPeer as unknown as typeof PeerType; };
      return link;
    };
  });
}

/** What reached Sentry and GoatCounter. */
async function reports(page: Page) {
  const sentry: string[] = [], counted: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    sentry.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await page.route('https://*.goatcounter.com/**', (route) => {
    counted.push(new URL(route.request().url()).searchParams.get('p') ?? '');
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  return { sentry, counted };
}

const status = (page: Page) => page.locator('#online-status');

test('joining a code nobody hosts shows each step, says so, and is logged, not reported as an error', async ({ page }) => {
  const { sentry, counted } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcde');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-ABCDE' }));
  await expect(status(page)).toHaveText(/^No game with that code/);
  await expect(status(page)).toHaveClass(/text-error/);

  await expect.poll(() => counted).toContain('online/failed/join/connect/peer-unavailable');
  await expect.poll(async () => { await sendNow(page); return sentry.find((b) => b.includes('No game with that code')) ?? ''; }, { timeout: 15000 }).not.toBe('');
  const log = logsSent(sentry).find((l) => l.body.startsWith('No game with that code'))!;
  expect([log.level, log.attributes.stage.value, log.attributes.role.value]).toEqual(['warn', 'connect', 'join']);
  expect(errorsSent(sentry)).toEqual([]);
  expect(sentry.join('\n'), 'the room code stays out of reports').not.toContain('ABCDE');
});

test('a game can be hosted, and a code joined, from the keyboard alone', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await fakePeerJs(page);
  const step = () => page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  for (let i = 0; i < 40 && await focused() !== 'btn-online'; i++) { await page.keyboard.press('Tab'); await step(); }
  // Held down, Enter opens the dialog and goes no further.
  for (let i = 0; i < 3; i++) { await page.keyboard.down('Enter'); await step(); }
  await page.keyboard.up('Enter');
  await expect(page.locator('#online')).toBeVisible();
  expect(await focused()).toBe('btn-host');
  expect(await page.evaluate(() => window.kirbyMelee.lobby.pending)).toBeNull();

  await page.keyboard.press('Tab');
  await page.keyboard.type('abcde');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Join
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-ABCDE' }));
  await expect(status(page)).toHaveText(/^No game with that code/);

  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('btn-host');
  await page.keyboard.press('Enter');
  await expect(page.locator('#room-code')).toBeVisible();
  expect(await focused()).toBe('btn-copy-link');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Cancel
  await step();
  await expect(page.locator('#menu')).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('menu');
});

test('a failed join from an invite link: the room code in the address stays out of the report', async ({ page }) => {
  const { sentry } = await reports(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  await page.evaluate(() => history.replaceState(null, '', '/?join=QWXYZ&telemetry'));
  await page.evaluate(() => window.kirbyMelee.lobby.open('QWXYZ'));
  await expect(status(page)).toHaveText('Connecting to the host...');
  await page.evaluate(() => window.__peers!.at(-1)!.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer kirby-melee-QWXYZ' }));
  await expect.poll(async () => { await sendNow(page); return sentry.find((b) => b.includes('No game with that code')) ?? ''; }, { timeout: 15000 }).not.toBe('');
  expect(sentry.join('\n')).not.toContain('QWXYZ');
});

/**
 * Someone joins the room this page hosts, through the scripted PeerJS; they are window.__guests'
 * newest.
 */
const knock = (page: Page) => page.evaluate(() => {
  const c = new window.ScriptedConnection();
  ((window as unknown as { __guests?: unknown[] }).__guests ??= []).push(c);
  window.__peers!.at(-1)!.emit('connection', c);
  c.open = true;
  c.emit('open');
  c.emit('data', { type: 'ask' });
});
/** A message from the `i`th to join. */
const says = (page: Page, i: number, m: object) => page.evaluate(([i, m]) => {
  (window as unknown as { __guests: { emit(ev: string, m: object): void }[] }).__guests[i].emit('data', m);
}, [i, m] as const);

test('the buttons and lines that come up when the other player is gone: who still watches, stop waiting, and the free seat', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  await knock(page);
  await says(page, 1, { type: 'hello', v: PROTOCOL_VERSION, config: await page.evaluate(() => window.kirbyMelee.online!.configHash), n: 0 });
  await says(page, 1, { type: 'watch' });
  await says(page, 0, { type: 'bye' });
  // On a small phone held sideways the status keeps clear of the line below it.
  await expect(page.locator('#room-watchers')).toHaveText('1 person is still watching.');
  await page.setViewportSize({ width: 568, height: 320 });
  const [above, below] = [await status(page).evaluate((e) => e.getBoundingClientRect().top + e.scrollHeight), (await page.locator('#room-watchers').boundingBox())!.y];
  expect(above).toBeLessThanOrEqual(below);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.click('#btn-online-cancel');

  // A host between two duels of a battle.
  const sent: string[] = [];
  await page.exposeFunction('__relay', (m: string) => { sent.push(m); });
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.connectOnline(Object.assign(window.__link, { token: 'secret', holdSeat: () => 'back' }) as unknown as NetLink, 0, 'ABCDE');
    const o = k.online!, { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = k.config.net;
    o.beginMatch({
      seed: 1, mode: 'team', ships: [ids[0], ids[2]], teams: [[ids[0], ids[1]], [ids[2], ids[3]]], arena: { hazards: 'normal', rule: null }, delayTicks: 6, hashEvery: 60, countdown: 0,
      tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
    });
    o.duelOver({ winner: 0, crew: [5, 0], energy: [5, 0] } as Parameters<typeof o.duelOver>[0]);
    window.__link.deliver({ type: 'bye', closing: true });
    k.tick(1 / 60);
  });
  await hold(page, page.locator('#between #btn-stop-waiting'));
  await expect(status(page)).toHaveText(/^You stopped waiting for your opponent/);
  await page.click('#btn-online-cancel');

  // A spectator.
  await fakeLink(page, '__link', '__relay');
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.connectOnline(window.__link as unknown as NetLink, -1, 'QWXYZ'); // (SPECTATOR in src/net.ts)
    window.__link.deliver({ type: 'view', mode: 'duel', arena: { hazards: 'normal', rule: null }, menu: true, waiting: true, picks: k.picks.map((p) => ({ ship: p.ship, ready: false, budget: p.budget, team: p.team })) });
  });
  await page.click('#btn-take-seat');
  await expect.poll(() => sent.filter((m) => m.includes('"sit"')).length).toBe(1);
});

test('an invite link pasted in the code box leaves its code there, and a code of the wrong length is not looked up', async ({ page }) => {
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  // Fixing a code in the middle: the cursor stays where it is.
  await page.locator('#join-code').pressSequentially('axyde');
  for (const key of ['ArrowLeft', 'ArrowLeft', 'Backspace', 'Backspace']) await page.keyboard.press(key);
  await page.keyboard.type('bc');
  await expect(page.locator('#join-code')).toHaveValue('abcde');
  // A keyboard that composes its words doesn't double them.
  await page.fill('#join-code', '');
  const ime = await page.context().newCDPSession(page);
  for (const text of ['q', 'qw', 'qwx']) await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await ime.send('Input.insertText', { text: 'qwx' });
  await expect(page.locator('#join-code')).toHaveValue('qwx');
  await page.fill('#join-code', 'abc');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('A room code has 5 letters and digits.');
  await expect(status(page)).toHaveClass(/text-error/);
  expect(await page.evaluate(() => window.__peers?.length ?? 0), 'nobody was asked').toBe(0);
  await page.fill('#join-code', 'https://sskirby.github.io/star-melee/?join=QWXYZ');
  await expect(page.locator('#join-code')).toHaveValue('QWXYZ');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
});

test('a host whose copy is outdated reloads, and its room is opened again with the same code', async ({ page }) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {}); // for the page once reloaded: a server that never answers
  await openGame(page);
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.click('#btn-host');
  const code = (await page.locator('#room-code').textContent())!;
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
  await page.evaluate(() => { window.kirbyMelee.release = { id: 'old', at: 1 }; });
  await says(page, 0, { type: 'hello', v: PROTOCOL_VERSION, release: { id: 'new', at: 2 }, config: 'x', n: 0 });
  await expect(status(page)).toHaveText('Your copy of the game is older than your opponent\'s. Reload the page for the latest version, which opens your room again with the same code.');
  await expect(page.locator('#btn-host')).toHaveCount(0);
  // It came up unasked: an Enter meant for the picker must not reload the page.
  await expect(page.locator('#btn-lobby-reload')).not.toBeFocused();
  await Promise.all([page.waitForEvent('load'), page.click('#btn-lobby-reload')]);
  await expect.poll(() => page.evaluate(() => { const l = window.kirbyMelee?.lobby; return l && [l.role, window.kirbyMelee.overlay]; })).toEqual(['host', 'online']);
  await expect(page.locator('#online-status')).toHaveText('Contacting the matchmaking server...');
  expect(await page.evaluate(() => window.kirbyMelee.lobby.again?.code)).toBe(code);
});

test('only a reload opens an outdated host\'s room again: not one after Cancel, nor after Back, nor a friend\'s invite', async ({ page }) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {});
  await openGame(page);
  const kept = () => page.evaluate(() => sessionStorage.getItem('kirbyMelee.room'));
  const ask = () => page.evaluate(() => window.kirbyMelee.leaveOnline({ reason: 'Old.', reload: true, reopen: { code: 'ABCDE', token: 'x' } }));
  const shown = () => page.evaluate(() => { const k = window.kirbyMelee; return k && [k.overlay, k.lobby.role, k.lobby.again?.code]; });
  await ask();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  expect(await kept()).toContain('ABCDE');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(await kept()).toBeNull();
  await page.click('#btn-online-cancel');
  await page.reload();
  await waitForGame(page); // (the menu is on the page a paint before the game can be reached)
  expect(await shown()).toEqual(['menu', 'join', undefined]);
  await ask();
  await page.goto('/?join=FRIEN&notelemetry');
  await expect.poll(shown).toEqual(['online', 'join', undefined]);
  await expect(page.locator('#join-code')).toHaveValue('FRIEN');
  await page.goto('/?notelemetry');
  await waitForGame(page);
  // One who has turned to another tab by now, whose page gets no more paints, opens it all the same.
  await ask();
  await page.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files: { 'config/game.json': { arena: { width: 3000 } } } }));
    window.requestAnimationFrame = () => 0;
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) { if (key === 'kirbyMelee.starting') document.documentElement.dataset.marks = `${document.documentElement.dataset.marks ?? ''}x`; setItem.call(this, key, value); };
    Object.defineProperty(document, 'hidden', { get: () => true });
  }, TWEAKS_KEY);
  await page.goto('/?notelemetry');
  await expect.poll(shown).toEqual(['online', 'host', 'ABCDE']);
  // (Its tweaks are marked as perhaps to blame for a hang only until the menu is there: no frame would take off a second mark.)
  expect(await page.evaluate(() => [window.kirbyMelee.tweaks.tweaked, document.documentElement.dataset.marks])).toEqual([1, 'x']);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true });

  test('the keyboard goes as a code is sent with its return key, and what is wrong with the code shows', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.locator('#btn-online').tap();
    await page.locator('#join-code').tap();
    await expect(page.locator('#join-code')).toHaveAttribute('data-typing', 'true');
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText(/5 letters/);
    await expect(page.locator('#join-code')).not.toBeFocused();
    await expect(page.locator('#join-code')).not.toHaveAttribute('data-typing');
    // Whoever has a keyboard of their own can type on.
    await page.keyboard.type('m2');
    await expect(page.locator('#join-code')).toHaveValue('ABCm2');
    expect(await page.evaluate(() => window.kirbyMelee.sound.muted)).toBe(false);
    await page.keyboard.press('Enter');
    await expect(page.locator('#join-code')).not.toBeFocused();
    await page.keyboard.press('Backspace');
    await expect(page.locator('#join-code')).toHaveValue('ABCM');
    await page.keyboard.press('Enter');
    await expect(page.locator('#join-code')).not.toBeFocused();
    await page.keyboard.press('Enter');
    await expect(status(page)).toBeInViewport({ ratio: 1 });
  });

  test('a double tap on what leaves a screen presses nothing on the menu that comes up under it', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    // The events' times are the test's own, so that a slow machine changes nothing.
    await page.evaluate(() => { const w = window as unknown as { at: number }; w.at = 1e6; Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => w.at }); });
    const tapAt = async ({ x, y }: { x: number; y: number }, later: number) => { await page.evaluate((later) => { (window as unknown as { at: number }).at += later; }, later); await page.touchscreen.tap(x, y); };
    const online = () => page.evaluate(() => { const g = window.kirbyMelee; if (g.overlay === 'online') g.leaveOnline(); g.connectOnline({ send() {}, close() {} } as unknown as NetLink, 1, 'TEST'); g.touchUi = true; g.render(); });
    const show = (what: (g: Window['kirbyMelee']) => void) => page.evaluate(`(${what})(window.kirbyMelee); window.kirbyMelee.render()`);
    // A fight that stands still for want of the other side.
    const waiting = async (box: boolean) => {
      await online();
      await page.evaluate((box) => {
        const g = window.kirbyMelee;
        g.state = 'playing';
        g.setOverlay(null);
        Object.defineProperty(g.online!, 'longStalled', { value: true });
        g.netWaiting = () => !!g.online;
        g.waitMenu = box;
        g.render();
      }, box);
    };
    const ways: [string, () => Promise<unknown>][] = [
      ['#btn-leave', online],
      ['#btn-online-cancel', () => page.locator('#btn-online').tap()],
      ['#btn-parted-menu', () => show((g) => { g.startMatch(); g.stayBehind('Gone.'); })],
      ['#btn-wait-leave', () => waiting(false)],
      ['#btn-wait-leave', () => waiting(true)], // the one in the box with Keep waiting
      ['#btn-quit', () => show((g) => { g.startMatch(); g.togglePause(); })],
      ['#btn-menu', () => show((g) => { g.startMatch(); const w = g.world!; w.ships[1].alive = false; w.endTimer = w.dt / 2; g.tick(1 / 60); g.tick(1 / 60); })],
      ['#btn-settings-close', () => show((g) => g.openSidePage('settings'))],
      ['#btn-how-close', () => show((g) => g.openSidePage('howToPlay'))],
    ];
    for (const [button, open] of ways) {
      await page.evaluate(() => document.querySelector('#under')?.remove());
      await open();
      const box = (await page.locator(button).boundingBox())!, at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      // Put a ship of the menu's under it, wherever it is.
      await page.addStyleTag({ content: `[data-player="1"] .ship-card:nth-of-type(3) { position: fixed !important; left: ${at.x - 40}px; top: ${at.y - 20}px; width: 80px; height: 40px; z-index: 99; }` }).then((s) => s.evaluate((el) => { (el as Element).id = 'under'; }));
      const picked = () => page.evaluate(() => JSON.stringify([window.kirbyMelee.picks.map((p) => p.ship), window.kirbyMelee.overlay]));
      await tapAt(at, 5000);
      await expect(page.locator('#menu'), button).toBeVisible();
      const before = await picked();
      await tapAt(at, 200);
      expect(await picked(), button).toBe(before);
      await expect(page.locator('#ship-tip'), button).toBeHidden();
      // Later ones are meant, however quick one after another.
      await tapAt(at, 600);
      await expect(page.locator('#ship-tip'), button).toBeVisible();
      await page.keyboard.press('Shift'); // closes the card
    }
  });

  test('a double tap on Back from the settings presses nothing on the result that comes up under it', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => {
      const g = window.kirbyMelee;
      Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => 1e6 }); // (so that a slow machine changes nothing)
      g.startMatch();
      const w = g.world!;
      w.ships[1].alive = false;
      w.endTimer = w.dt / 2;
      for (let i = 0; i < 2; i++) g.tick(1 / 60);
      g.openSidePage('settings');
    });
    const { x, y, width, height } = (await page.locator('#btn-settings-close').boundingBox())!;
    await page.addStyleTag({ content: `#btn-rematch { position: fixed !important; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px; z-index: 99; }` });
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(page.locator('#over')).toBeVisible();
    expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('over');
  });

  test('a thumb held on the game\'s words selects none, but what people copy can be selected', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    const select = (sel: string) => page.locator(sel).first().evaluate((el) => {
      getSelection()!.removeAllRanges();
      getSelection()!.selectAllChildren(el);
      return [getComputedStyle(el).userSelect, getSelection()!.toString() !== ''];
    });
    expect(await select('#mode-tabs button')).toEqual(['none', false]);
    await page.locator('#btn-online').tap();
    await page.evaluate(() => window.kirbyMelee.toast('Oh no.'));
    expect(await select('#online p')).toEqual(['none', false]);
    expect(await select('#toast span')).toEqual(['text', true]);
    expect((await select('#online-status'))[0]).toBe('text');
    expect((await select('#join-code'))[0]).toBe('text');
  });
});
