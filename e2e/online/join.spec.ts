// The Play online dialog where it needs a browser: typing and focus, reloading the page, layout, and what reaches
// Sentry and GoatCounter. What it says and does at every step is in integration/online/dialog.*.test.ts.
// PeerJS is replaced by a stand-in the test drives, so no matchmaking server is needed.
import { test, expect, frames, hold, openGame, waitForGame, noPixels, TWEAKS_KEY } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';
import { exportTweaks } from '../../src/config/tweaks.ts';
import { PROTOCOL_VERSION } from '../../src/online/protocol.ts';
import { fakeLink, goOnlineOverFake, keepsSeats } from '../support/fakes/relay-link.ts';
import { scriptedPeerJsScript } from '../support/fakes/scripted-peerjs.ts';
import { errorsSent, expectSent, goatCounterHits, logsSent, sentryBodies } from '../support/sentry-reports.ts';
import { SPECTATOR } from '../../src/config/players.ts';

/** Every NetLink the dialog makes loads the scripted stand-in for PeerJS (e2e/support/fakes/scripted-peerjs.ts). */
async function fakePeerJs(page: Page) {
  await page.addScriptTag({ content: scriptedPeerJsScript });
  await page.evaluate(() => {
    const lobby = window.starMelee.lobby;
    const newLink = lobby.newLink.bind(lobby);
    lobby.newLink = (role) => {
      const link = newLink(role);
      link.load = async () => {
        link.onStage('library');
        return window.ScriptedPeer as unknown as typeof PeerType;
      };
      return link;
    };
  });
}

const status = (page: Page) => page.locator('#online-status');
/** The matchmaking server answers the newest peer that no host has this code. */
const nobodyHosts = (page: Page, code: string) =>
  page.evaluate((code) => {
    window
      .__peers!.at(-1)!
      .emit('error', { type: 'peer-unavailable', message: `Could not connect to peer star-melee-${code}` });
  }, code);

test('joining a code nobody hosts shows each step, says so, and is logged, not reported as an error', async ({
  page,
}) => {
  const sentry = await sentryBodies(page),
    hits = await goatCounterHits(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await fakePeerJs(page);
  await page.click('#btn-online');
  await page.fill('#join-code', 'abcdef');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
  await nobodyHosts(page, 'ABCDEF');
  await expect(status(page)).toHaveText(/^No game with that code/);
  await expect(status(page)).toHaveClass(/text-error/);

  await expect
    .poll(() => hits.map((hit) => hit.searchParams.get('p')))
    .toContain('online/failed/join/connect/peer-unavailable');
  await expectSent(page, () => sentry.join('\n')).toContain('No game with that code');
  const log = logsSent(sentry).find((l) => l.body.startsWith('No game with that code'))!;
  expect([log.level, log.attributes.stage.value, log.attributes.role.value]).toEqual(['warn', 'connect', 'join']);
  expect(errorsSent(sentry)).toEqual([]);
  expect(sentry.join('\n'), 'the room code stays out of reports').not.toContain('ABCDEF');
});

/** Press Tab, a frame at a time, until the focus is on the element of this id (or 40 times). */
async function tabTo(page: Page, id: string, focused: () => Promise<string | undefined>): Promise<void> {
  for (let i = 0; i < 40 && (await focused()) !== id; i++) {
    await page.keyboard.press('Tab');
    await frames(page, 1);
  }
}
/** Enter stays down for a few frames, repeating, and then comes up. */
async function holdDownEnter(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down('Enter');
    await frames(page, 1);
  }
  await page.keyboard.up('Enter');
}

test('a game can be hosted, and a code joined, from the keyboard alone', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await fakePeerJs(page);
  const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  await tabTo(page, 'btn-online', focused);
  // Held down, Enter opens the dialog and goes no further.
  await holdDownEnter(page);
  await expect(page.locator('#online')).toBeVisible();
  expect(await focused()).toBe('btn-host');
  expect(await page.evaluate(() => window.starMelee.lobby.pending)).toBeNull();

  await page.keyboard.press('Tab');
  await page.keyboard.type('abcdef');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Join
  await expect(status(page)).toHaveText('Connecting to the host...');
  await nobodyHosts(page, 'ABCDEF');
  await expect(status(page)).toHaveText(/^No game with that code/);

  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('btn-host');
  await page.keyboard.press('Enter');
  await expect(page.locator('#room-code')).toBeVisible();
  expect(await focused()).toBe('btn-copy-link');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // on Cancel
  await frames(page, 1);
  await expect(page.locator('#menu')).toBeVisible();
  expect(await page.evaluate(() => window.starMelee.state)).toBe('menu');
});

test('a failed join from an invite link: the room code in the address stays out of the report', async ({ page }) => {
  const sentry = await sentryBodies(page);
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window);
  await fakePeerJs(page);
  await page.evaluate(() => history.replaceState(null, '', '/?join=QWRXYZ&telemetry'));
  await page.evaluate(() => window.starMelee.lobby.open('QWRXYZ'));
  await expect(status(page)).toHaveText('Connecting to the host...');
  await nobodyHosts(page, 'QWRXYZ');
  await expectSent(page, () => sentry.join('\n')).toContain('No game with that code');
  expect(sentry.join('\n')).not.toContain('QWRXYZ');
});

/**
 * Someone joins the room this page hosts, through the scripted PeerJS; they are window.__guests'
 * newest.
 */
const knock = (page: Page) =>
  page.evaluate(() => {
    const c = new window.ScriptedConnection();
    ((window as unknown as { __guests?: unknown[] }).__guests ??= []).push(c);
    window.__peers!.at(-1)!.emit('connection', c);
    c.open = true;
    c.emit('open');
    c.emit('data', { type: 'ask' });
  });
/** A message from the `i`th to join. */
const says = (page: Page, i: number, m: object) =>
  page.evaluate(
    ([i, m]) => {
      (window as unknown as { __guests: { emit(ev: string, m: object): void }[] }).__guests[i].emit('data', m);
    },
    [i, m] as const,
  );

/** This page hosts a room: its code is up. */
async function hostARoom(page: Page): Promise<void> {
  await page.click('#btn-online');
  await page.click('#btn-host');
  await expect(page.locator('#room-code')).toBeVisible();
}
/** The first to knock gets the seat, and the host's game is online. */
async function aGuestTakesTheSeat(page: Page): Promise<void> {
  await knock(page);
  await expect.poll(() => page.evaluate(() => !!window.starMelee.online)).toBe(true);
}
/** One more joins, says hello with the host's config, and only watches. */
async function aSpectatorJoins(page: Page): Promise<void> {
  await knock(page);
  await says(page, 1, {
    type: 'hello',
    v: PROTOCOL_VERSION,
    config: await page.evaluate(() => window.starMelee.online!.sameGame.fingerprint),
    n: 0,
  });
  await says(page, 1, { type: 'watch' });
}

/** This page hosts a gauntlet run over a fake link, between two of its fights, and the guest has just left. */
async function hostBetweenFightsAsTheGuestLeaves(page: Page): Promise<void> {
  await fakeLink(page, '__link', '__relay');
  await keepsSeats(page);
  await goOnlineOverFake(page, 0, 'ABCDEF');
  await page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id),
      o = k.online!,
      { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = k.config.net;
    o.beginMatch({
      seed: 1,
      mode: 'gauntlet',
      ships: [ids[0], ids[2]],
      teams: null,
      arena: { hazards: 'normal', rule: null },
      delayTicks: 6,
      hashEvery: 60,
      countdown: 0,
      tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
    });
    o.fight.duelOver({ winner: 0, crew: [5, 0, 0, 0] } as Parameters<typeof o.fight.duelOver>[0]);
    window.__link.deliver({ type: 'bye', closing: true });
  });
  await frames(page, 70); // (a press counts only once the screen has been up for a moment)
}

/** This page watches a duel whose player's seat is free. */
async function watchWithASeatFree(page: Page): Promise<void> {
  await fakeLink(page, '__link', '__relay');
  await goOnlineOverFake(page, SPECTATOR, 'QWRXYZ');
  await page.evaluate(() => {
    const k = window.starMelee;
    window.__link.deliver({
      type: 'view',
      mode: 'duel',
      arena: { hazards: 'normal', rule: null },
      menu: true,
      waiting: true,
      picks: k.picks.map((p) => ({ ship: p.ship, ready: false, budget: p.budget, team: p.team })),
    });
  });
}

/** What the page's fake links send from now on. (Once a page: they send through window.__relay.) */
async function collectSent(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.exposeFunction('__relay', (m: string) => {
    sent.push(m);
  });
  return sent;
}

test('the buttons and lines that come up when the other player is gone: who still watches, stop waiting, and the free seat', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await fakePeerJs(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  const sent = await collectSent(page);
  await test.step('who still watches', async () => {
    await hostARoom(page);
    await aGuestTakesTheSeat(page);
    await aSpectatorJoins(page);
    await says(page, 0, { type: 'bye' });
    await expect(page.locator('#room-watchers')).toHaveText('1 person is still watching.');
    await page.click('#btn-online-cancel');
  });
  await test.step('a host between two fights of a run stops waiting', async () => {
    await hostBetweenFightsAsTheGuestLeaves(page);
    await hold(page, page.locator('#gauntlet-between #btn-stop-waiting'));
    await expect.poll(() => page.evaluate(() => window.starMelee.online!.waiting)).toBe(true); // (the room is kept)
    await page.evaluate(() => window.starMelee.goingOnline.leave());
  });
  await test.step('a spectator takes the free seat', async () => {
    await watchWithASeatFree(page);
    await page.click('#btn-take-seat');
    await expect.poll(() => sent.filter((m) => m.includes('"sit"')).length).toBe(1);
  });
});

test('an invite link pasted in the code box leaves its code there, and a code of the wrong length is not looked up', async ({
  page,
}) => {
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
  for (const text of ['q', 'qw', 'qwx'])
    await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await ime.send('Input.insertText', { text: 'qwx' });
  await expect(page.locator('#join-code')).toHaveValue('qwx');
  await page.fill('#join-code', 'abc');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('A room code has 6 characters.');
  await expect(status(page)).toHaveClass(/text-error/);
  expect(await page.evaluate(() => window.__peers?.length ?? 0), 'nobody was asked').toBe(0);
  await page.fill('#join-code', 'https://sskirby.github.io/star-melee/?join=QWRXYZ');
  await expect(page.locator('#join-code')).toHaveValue('QWRXYZ');
  await page.click('#online-join button[type=submit]');
  await expect(status(page)).toHaveText('Connecting to the host...');
});

test('a host whose copy is outdated reloads, and its room is opened again with the same code', async ({ page }) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {}); // for the page once reloaded: a server that never answers
  await openGame(page);
  await fakePeerJs(page);
  await hostARoom(page);
  const code = (await page.locator('#room-code').textContent())!;
  await aGuestTakesTheSeat(page);
  await page.evaluate(() => {
    window.starMelee.release = { id: 'old', at: 1 };
  });
  await says(page, 0, { type: 'hello', v: PROTOCOL_VERSION, release: { id: 'new', at: 2 }, config: 'x', n: 0 });
  await expect(status(page)).toHaveText(
    "Your copy of the game is older than your opponent's. Reload the page for the latest version, which opens your room again with the same code.",
  );
  await expect(page.locator('#btn-host')).toHaveCount(0);
  // It came up unasked: an Enter meant for the picker must not reload the page.
  await expect(page.locator('#btn-lobby-reload')).not.toBeFocused();
  await Promise.all([page.waitForEvent('load'), page.click('#btn-lobby-reload')]);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const l = window.starMelee?.lobby;
        return l && [l.role, window.starMelee.overlay];
      }),
    )
    .toEqual(['host', 'online']);
  await expect(page.locator('#online-status')).toHaveText('Contacting the matchmaking server...');
  expect(await page.evaluate(() => window.starMelee.lobby.again?.code)).toBe(code);
});

/** The room that is kept to be opened again after a reload, as it is saved. */
const keptRoom = (page: Page) => page.evaluate(() => sessionStorage.getItem('starMelee.room'));
/** An outdated host is asked to reload, with its room to be opened again. */
const askToReload = (page: Page) =>
  page.evaluate(() =>
    window.starMelee.goingOnline.leave({ reason: 'Old.', reload: true, reopen: { code: 'ABCDEF', token: 'x' } }),
  );
/** What is up, as what the dialog would join or host, and with which code again. */
const dialogShown = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return k && [k.overlay, k.lobby.role, k.lobby.again?.code];
  });
/** The browser hides or shows the page as it keeps it for Back. */
const pageTransition = (page: Page, type: 'pagehide' | 'pageshow') =>
  page.evaluate((type) => window.dispatchEvent(new PageTransitionEvent(type, { persisted: true })), type);

/**
 * From the next load: the player has turned to another tab, whose page gets no more paints, and has saved tweaks.
 * The page's `data-marks` gets an x each time those are marked as perhaps to blame for a hang.
 */
const inAnotherTabWithTweaks = (page: Page) =>
  page.addInitScript(
    ([key, saved]) => {
      localStorage.setItem(key, saved);
      window.requestAnimationFrame = () => 0;
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'starMelee.starting')
          document.documentElement.dataset.marks = `${document.documentElement.dataset.marks ?? ''}x`;
        setItem.call(this, key, value);
      };
      Object.defineProperty(document, 'hidden', { get: () => true });
    },
    [TWEAKS_KEY, JSON.stringify(exportTweaks({ 'config/game.json': { arena: { width: 3000 } } }))] as const,
  );

test("only a reload opens an outdated host's room again: not one after Cancel, nor after Back, nor a friend's invite", async ({
  page,
}) => {
  await noPixels(page);
  await page.routeWebSocket(/peerjs/, () => {});
  await openGame(page);
  await askToReload(page);
  await pageTransition(page, 'pagehide');
  expect(await keptRoom(page)).toContain('ABCDEF');
  await pageTransition(page, 'pageshow');
  expect(await keptRoom(page)).toBeNull();
  await page.click('#btn-online-cancel');
  await page.reload();
  await waitForGame(page); // (the menu is on the page a paint before the game can be reached)
  expect(await dialogShown(page)).toEqual(['menu', 'join', undefined]);
  await askToReload(page);
  await page.goto('/?join=FRIEN&notelemetry');
  await expect.poll(() => dialogShown(page)).toEqual(['online', 'join', undefined]);
  await expect(page.locator('#join-code')).toHaveValue('FRIEN');
  await page.goto('/?notelemetry');
  await waitForGame(page);
  // One who has turned to another tab by now opens it all the same.
  await askToReload(page);
  await inAnotherTabWithTweaks(page);
  await page.goto('/?notelemetry');
  await expect.poll(() => dialogShown(page)).toEqual(['online', 'host', 'ABCDEF']);
  // (Its tweaks are marked as perhaps to blame for a hang only until the menu is there: no frame would take off a second mark.)
  expect(await page.evaluate(() => [window.starMelee.tweaks.tweaked, document.documentElement.dataset.marks])).toEqual([
    1,
    'x',
  ]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true });

  test('the keyboard goes as a code is sent with its return key, and what is wrong with the code shows', async ({
    page,
  }) => {
    await noPixels(page);
    await openGame(page);
    await page.locator('#btn-online').tap();
    await page.locator('#join-code').tap();
    await expect(page.locator('#join-code')).toHaveAttribute('data-typing', 'true');
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('A room code has 6 characters.');
    await expect(page.locator('#join-code')).not.toBeFocused();
    await expect(page.locator('#join-code')).not.toHaveAttribute('data-typing');
    // Whoever has a keyboard of their own can type on.
    await page.keyboard.type('m2x');
    await expect(page.locator('#join-code')).toHaveValue('ABCm2x');
    expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
    await page.keyboard.press('Enter');
    await expect(status(page), 'the code is looked up').not.toContainText('6 characters');
    await expect(page.locator('#join-code')).not.toBeFocused();
    await page.keyboard.press('Backspace');
    await expect(page.locator('#join-code')).toHaveValue('ABCM2');
    await page.keyboard.press('Enter');
    await expect(page.locator('#join-code')).not.toBeFocused();
    await page.keyboard.press('Enter');
    await expect(status(page)).toBeInViewport({ ratio: 1 });
  });

  test("a thumb held on the game's words selects none, but what people copy can be selected", async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    const select = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el) => {
          getSelection()!.removeAllRanges();
          getSelection()!.selectAllChildren(el);
          return [getComputedStyle(el).userSelect, getSelection()!.toString() !== ''];
        });
    expect(await select('#mode-tabs button')).toEqual(['none', false]);
    await page.locator('#btn-online').tap();
    await page.evaluate(() => window.starMelee.toast('Oh no.'));
    expect(await select('#online p')).toEqual(['none', false]);
    expect(await select('#toast span')).toEqual(['text', true]);
    expect((await select('#online-status'))[0]).toBe('text');
    expect((await select('#join-code'))[0]).toBe('text');
  });
});
