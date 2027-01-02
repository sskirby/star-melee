// Online play in real browsers: one happy path through its screens, and what only a browser has: layout, sound,
// touch, drawing, and the config editor's page. What the screens say, the keys, pausing and leaving are tested
// much faster in integration/online/screens.*.test.ts, the host's tweaks in integration/online/tweaks.test.ts, and the rules behind
// it all in unit/src/online/ and integration/online/: put a test here only if it needs the page.
// The two browsers talk through a relay in the test instead of WebRTC, so no broker is needed.
import {
  test,
  expect,
  frames,
  hold,
  openGame,
  noPixels,
  resize,
  editorText,
  setEditorText,
  toEditor,
  scrollTo,
} from '../support/fixtures.ts';
import type { Browser, Locator, Page } from '@playwright/test';
import { CONFIG_VERSION } from '../../src/config/migrations.ts';
import type { NetLink } from '../../src/online/net.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { fakeLink, goOnlineOverFake, keepsSeats, type FakeLink } from '../support/fakes/relay-link.ts';
import { scriptedPeerJsScript } from '../support/fakes/scripted-peerjs.ts';
import { type PlayerNumber, SPECTATOR } from '../../src/config/players.ts';

interface Player {
  page: Page;
  context: Awaited<ReturnType<Browser['newContext']>>;
  errors: string[];
}

test.use({ viewport: { width: 480, height: 320 } }); // (small, as most of these tests look at the state, not the layout)
test.setTimeout(180_000); // two browsers stepping in turn: slow on CPU-only machines

const TALON = 'config/ships/talon_interceptor.json';
// The guest switching to the host's config rebuilds its renderer and demo match (planet textures,
// ship models): about a second here, but several times that on CI's software GL.
const CONFIG_SWITCH = { timeout: 60_000 };

async function player(browser: Browser, tweaks?: TweakFiles, { phone = false } = {}): Promise<Player> {
  const context = await browser.newContext({ viewport: { width: 480, height: 320 }, hasTouch: phone, isMobile: phone });
  // No real matchmaking server: a host that reloads opens its room again, and a guest who waits for one asks for it.
  await context.routeWebSocket(/peerjs/, () => {});
  await context.route(/peerjs\.com/, (route) => route.abort());
  // A busy machine can hold a page up for longer than the other waits before it hangs up (half of this, in real time).
  await context.addInitScript(() => {
    window.onGame = (g) => {
      g.config.net.connectTimeoutSeconds = 1e6;
    };
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await noPixels(page);
  await openGame(page, { tweaks });
  await page.evaluate(() => window.starMelee.setRendering(false)); // state checks only: drawing would make this very slow
  return { page, context, errors };
}

/** Pages that already have window.__relay (it can only be exposed once). */
const relayed = new WeakSet<Page>();

/** The messages between the pages that have yet to arrive. */
const onTheWay = new Set<Promise<void>>();
const arrived = () => Promise.allSettled(onTheWay);
/** Let `page` send messages through window[name], which `deliver` takes to another page. */
const relay = (page: Page, name: string, deliver: (msg: string) => Promise<void>) =>
  page.exposeFunction(name, (msg: string) => {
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
  for (const [i, page] of pages.entries()) await goOnlineOverFake(page, i, 'TEST');
}

/** Another page joins the host's game: it is turned into a spectator, as the host's NetLink does for late callers. */
async function spectate(host: Player, spectator: Player) {
  const spec = '__spec',
    sendsBy = '__relaySpec';
  await relay(host.page, sendsBy, (msg) => spectator.page.evaluate((m) => window.__link.deliver(JSON.parse(m)), msg));
  await relay(spectator.page, '__relay', (msg) =>
    host.page.evaluate(([m, spec]) => (window as unknown as Record<string, FakeLink>)[spec].deliver(JSON.parse(m)), [
      msg,
      spec,
    ] as const),
  );
  await fakeLink(host.page, spec, sendsBy);
  await fakeLink(spectator.page, '__link', '__relay');
  expect(
    await host.page.evaluate(
      (spec) => window.__link.onSpectator!((window as unknown as Record<string, FakeLink>)[spec]),
      spec,
    ),
  ).toBe(true);
  await goOnlineOverFake(spectator.page, SPECTATOR, 'TEST');
}

/**
 * Step the games in turn, as the real-time loop would. What each sends arrives before the next goes on, so that no match stalls because the machine is slow.
 * (How many ticks ahead keys are sent still hangs on the ping, so wait for what they do with `runUntil`.)
 */
async function run(a: Player, b: Player, ticks: number, ...more: Player[]) {
  for (let i = 0; i < ticks; i++) {
    for (const p of [a, b, ...more]) {
      await p.page.evaluate(() => window.starMelee.tick(1 / 60));
      await arrived();
    }
  }
}

/** Step them until `done`, whatever it takes. (expect.poll would wait longer and longer between its tries, up to a second each.) */
async function runUntil(done: () => Promise<boolean>, a: Player, b: Player, ...more: Player[]) {
  for (const end = Date.now() + CONFIG_SWITCH.timeout; !(await done()); ) {
    if (Date.now() > end) throw new Error(`still not so: ${done}`);
    await run(a, b, 2, ...more);
  }
}
/** Step them until every one is in this state. */
const reach = (then: string, ...players: [Player, Player, ...Player[]]) =>
  runUntil(async () => (await Promise.all(players.map(state))).every((s) => s.state === then), ...players);

/** Step them until the fight is paused on both screens, or goes on: which tick that is hangs on how long the messages take. */
const bothPaused = (paused: boolean, a: Player, b: Player) =>
  runUntil(
    async () =>
      (await Promise.all([a, b].map((p) => p.page.evaluate(() => window.starMelee.onlinePaused)))).every(
        (now) => now === paused,
      ),
    a,
    b,
  );
/** Esc in a fight that isn't waiting for the other's keys: while it is, that opens the box to leave from instead. (Only a step changes that, so it still holds as the key goes down.) */
async function pressPause(p: Player, a: Player, b: Player, ...more: Player[]) {
  await runUntil(() => p.page.evaluate(() => !window.starMelee.netWaiting()), a, b, ...more);
  await p.page.keyboard.press('Escape');
}
/** Whose engines this page is sounding. */
const engines = (p: Player) =>
  p.page.evaluate(() => [...window.starMelee.sound.loops.keys()].filter((l) => l.startsWith('thrust')));

const state = (p: Player) =>
  p.page.evaluate(() => {
    const g = window.starMelee;
    return {
      mode: g.mode,
      state: g.state,
      tick: g.online?.fight.hostTicks?.tick,
      resyncs: g.online?.fight.hostTicks?.resyncs ?? 0,
      ships: g.world?.ships.map((s) => s.cfg.id),
    };
  });

const ready = async (...players: Player[]) => {
  for (const p of players) await p.page.evaluate(() => window.starMelee.online!.setReady());
};
/** Each says "ready", and the fight is on for both. */
async function startFight(host: Player, guest: Player) {
  await ready(host, guest);
  await reach('playing', host, guest);
}
/** On the host: player 2's ship is gone, and the fight is over in the next step. */
const endDuel = (host: Player) =>
  host.page.evaluate(() => {
    const w = window.starMelee.world!;
    w.ships[1].alive = false;
    w.endTimer = w.dt / 2;
  });
const noErrors = (...players: Player[]) => {
  for (const p of players) expect(p.errors).toEqual([]);
};
const close = async (...players: Player[]) => {
  for (const p of players) await p.context.close();
};

/** Host and guest in a duel that has just begun, with fingerprint checks off: a drift now is never resynced. */
async function duelUnderway(browser: Browser) {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await startFight(host, guest);
  await run(host, guest, 30);
  for (const p of [host, guest])
    await p.page.evaluate(() => {
      window.starMelee.online!.fight.hostTicks!.hashEvery = 1e9;
    });
  return { host, guest };
}

/** The page goes out of sight, or comes back, as the browser tells it. */
const show = (p: Player, state: 'hidden' | 'visible') =>
  p.page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
/** `seconds` on this page alone. */
const playOne = (p: Player, seconds: number) =>
  p.page.evaluate((s) => {
    for (let t = 0; t < s; t += 1 / 60) window.starMelee.tick(1 / 60);
  }, seconds);
/** A key press, as browsers only start audio after one or a click. */
async function soundOn(p: Player) {
  await p.page.keyboard.press('Shift');
  await p.page.waitForFunction(() => window.starMelee.sound.ready);
}

test('two players and a spectator, by the buttons: ready, pause, a result, a rematch, and leaving', async ({
  browser,
}) => {
  const host = await player(browser, { 'config/game.json': { arena: { width: 3000 } } }),
    guest = await player(browser),
    spectator = await player(browser);
  const everyone = [host, guest, spectator],
    [h, g, s] = everyone.map((p) => p.page);
  for (const p of [h, g, s]) await p.setViewportSize({ width: 1280, height: 720 });
  const both = (then: string) => reach(then, host, guest, spectator);
  // (The host takes no "ready" from a guest that has yet to load its tweaks.)
  const loaded = () =>
    expect
      .poll(
        () =>
          h.evaluate(() => {
            const o = window.starMelee.online!;
            return o.sameGame.otherHasOurRules;
          }),
        CONFIG_SWITCH,
      )
      .toBe(true);
  await connect(host, guest);
  await spectate(host, spectator);
  // (They load the host's tweaks from the site's real files.)
  for (const p of [g, s])
    await expect.poll(() => p.evaluate(() => window.starMelee.config.game.arena.width), CONFIG_SWITCH).toBe(3000);
  await loaded();
  await run(host, guest, 2, spectator);
  for (const p of [h, g]) await p.click('#btn-fight');
  await both('playing');
  await pressPause(guest, host, guest, spectator);
  await runUntil(async () => (await s.locator('#pause').count()) === 1, host, guest, spectator);
  await h.click('#btn-resume');
  await runUntil(async () => (await s.locator('#pause').count()) === 0, host, guest, spectator);

  await endDuel(host);
  await both('over');
  await expect(h.locator('#over')).toContainText('You win!');
  await expect(g.locator('#over')).toContainText('You lose');
  await h.click('#btn-rematch');
  await expect(g.locator('#over')).toContainText('Your opponent wants a rematch.');
  await g.click('#btn-menu');
  await g.click('#btn-fight');
  await both('playing');

  // The guest leaves, and the host waits for the next one, then gives that up too.
  await hold(g, g.locator('#btn-leave'));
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
  await h.click('#btn-leave'); // a click is not enough in a fight
  await expect(h.locator('#stopped')).toHaveCount(0);
  expect(await h.evaluate(() => window.starMelee.state)).toBe('playing');
  await hold(h, h.locator('#btn-leave'));
  await g.click('#stopped #btn-stranded-menu');
  await expect(g.locator('#menu')).toBeVisible();
  noErrors(...everyone);
  await close(...everyone);
});

/** In the host's fight, every ship but its own is gone for good. */
const loseAllButPlayer1 = (host: Player) =>
  host.page.evaluate(() => {
    const w = window.starMelee.world!;
    for (const s of w.ships.slice(1)) {
      (w.fleets as unknown as unknown[][])[s.player].length = s.nth + 1;
      s.alive = false;
    }
  });

/** Four boxes, over nothing of each other, the player's own (the third) the largest. */
async function expectFourBoxes(page: Page) {
  await expect(page.locator('#hud .p2 .ability')).toHaveCount(2);
  const boxes = await Promise.all([2, 0, 1, 3].map(async (i) => (await page.locator(`#hud .p${i}`).boundingBox())!));
  for (const b of boxes.slice(1)) expect(b.height).toBeLessThan(boxes[0].height * 0.7);
  for (const [i, b] of boxes.entries())
    if (i > 1) expect(b.y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height);
}

test('three players and a computer in a melee, by the buttons: seats, a new team, ready, a result and the teams again', async ({
  browser,
}) => {
  const host = await player(browser),
    guest = await player(browser),
    third = await player(browser);
  const everyone = [host, guest, third] as const,
    [h, g, t] = everyone.map((p) => p.page);
  for (const p of [h, g, t]) await p.setViewportSize({ width: 1280, height: 720 });
  const all = (then: string) => reach(then, ...everyone);
  await connect(host, guest);
  await spectate(host, third);
  await run(host, guest, 2, third);
  await h.locator('[data-mode="melee"]').click(); // (its options)
  await h.locator('[data-sides="free"]').click();
  await h.locator('[data-mode="melee"]').click();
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
  await expectFourBoxes(t);

  await loseAllButPlayer1(host);
  await all('over');
  await expect(h.locator('#over')).toContainText('You win!');
  await expect(t.locator('#over .side')).toHaveCount(4);
  await t.click('#btn-rematch');
  await expect(h.locator('#over')).toContainText('Player 3 wants a rematch.');
  await h.click('#btn-menu');
  await expect(h.locator('.player').nth(2)).toContainText('READY');
  noErrors(...everyone);
});

/** On the host, whose word goes: the pair's two ships are shot down. */
const shootDownThePair = (host: Player) =>
  host.page.evaluate(() => {
    const w = window.starMelee.world!;
    for (const s of w.ships.slice(2)) w.damageShip(Object.assign(s, { shield: 0, invuln: 0 }), 999);
  });
/** Both screens' links close, as when the two lose each other, with the guest's seat kept for it. */
async function loseEachOther(host: Player, guest: Player) {
  for (const p of [host, guest]) {
    await keepsSeats(p.page);
    await p.page.evaluate(() => {
      window.starMelee.lobby.join = async () => {}; // (there is no broker to find the host through)
      window.__link.onClose!();
    });
  }
}
const waysOffered = async (p: Player) => (await p.page.locator('[data-way]').count()) > 0;

test('a gauntlet for two, by the buttons: a pick each, then a lost partner: the host carries on with a computer wingman, the guest on a phone ends the run', async ({
  browser,
}) => {
  const host = await player(browser),
    guest = await player(browser, undefined, { phone: true });
  await guest.page.setViewportSize({ width: 844, height: 390 });
  await connect(host, guest);
  await host.page.locator('#mode-tabs').getByRole('button', { name: 'Gauntlet' }).click();
  await runUntil(async () => (await state(guest)).mode === 'gauntlet', host, guest);
  for (const p of [host, guest]) await p.page.click('#btn-fight');
  await reach('playing', host, guest);
  await shootDownThePair(host);
  await reach('between', host, guest);
  await run(host, guest, 60); // (a press counts once the screen has been there for a moment)
  await host.page.click('[data-offer="0.1"]');
  await guest.page.tap('[data-offer="1.1"]');
  // ...and one way for the two.
  await runUntil(async () => (await waysOffered(host)) && (await waysOffered(guest)), host, guest);
  await host.page.click('#btn-fly');
  await guest.page.tap('[data-way="0"]');
  await guest.page.tap('#btn-fly');
  await reach('playing', host, guest);
  await loseEachOther(host, guest);
  await playOne(host, 0.1);
  await host.page.click('#btn-carry-on');
  const before = (await state(host)).tick!;
  await playOne(host, 1);
  expect((await state(host)).tick).toBeGreaterThan(before + 30);
  await expect(host.page.locator('#hud')).toContainText('Computer wingman');
  // The phone has room for both ways on.
  for (const id of ['#btn-carry-on', '#btn-stranded-menu'])
    await expect(guest.page.locator(id)).toBeInViewport({ ratio: 1 });
  await guest.page.tap('#btn-stranded-menu');
  expect((await state(guest)).state).toBe('menu');
  noErrors(host, guest);
});

test('two players on different releases: each button that reloads the page does, and one joins again', async ({
  browser,
}) => {
  const { host, guest } = await duelUnderway(browser),
    h = host.page,
    g = guest.page;
  await endDuel(host);
  await reach('over', host, guest);
  for (const [at, p] of [h, g].entries())
    await p.evaluate((at) => {
      const k = window.starMelee;
      k.release = { id: `built at ${at}`, at };
      k.online!.sameGame.mixed = { id: 'other', at: 1 - at };
    }, at);
  await g.click('#btn-rematch');
  await g.click('#btn-stranded-rejoin');
  await expect(g.locator('#online-status')).toContainText('You will rejoin automatically');
  await g.click('#btn-online-cancel');
  await Promise.all([h.waitForEvent('load'), h.click('#btn-stranded-reload')]);

  await h.waitForFunction(() => window.starMelee?.played);
  await h.evaluate(() => window.starMelee.toast('Your copy of the game is older.', 60_000, { offerReload: true }));
  await Promise.all([h.waitForEvent('load'), h.click('#btn-toast-action')]);
  noErrors(host, guest);
  await close(host, guest);
});

/** From the next load: the page finds a matchmaking server, played by the stand-in for PeerJS. */
async function playPeerJsFromTheNextLoad(page: Page) {
  await page.addInitScript(scriptedPeerJsScript);
  await page.addInitScript(() => {
    window.onGame = ({ lobby, config }) => {
      config.campaign.countdown = 0; // the rules that the fight began under (openGame)
      const newLink = lobby.newLink.bind(lobby);
      lobby.newLink = (role) => Object.assign(newLink(role), { load: async () => window.ScriptedPeer });
    };
  });
}

test('a host whose page reloads mid-fight is back in it, waiting for the guest in the same room', async ({
  browser,
}) => {
  const { host, guest } = await duelUnderway(browser),
    h = host.page;
  const ships = (await state(host)).ships;
  await h.evaluate(() => {
    (window.__link as unknown as NetLink).token = 'guest';
  }); // what the guest asked for the seat with
  await guest.page.evaluate(() => {
    window.__link.send = () => {};
  }); // the relay leads to the page that is about to go
  await arrived();
  await playPeerJsFromTheNextLoad(h);
  await h.reload();
  await h.waitForFunction(() => window.starMelee?.state === 'playing');
  expect((await state(host)).ships).toEqual(ships);
  await h.evaluate(() => {
    window.starMelee.setRendering(false);
    window.starMelee.tick(1 / 60);
  });
  await expect(h.locator('#net-wait')).toContainText('Your opponent');
  await expect(h.locator('#net-info')).toContainText('room TEST');
  noErrors(host, guest);
  await close(host, guest);
});

const XSS = '<img src=x onerror="window.__pwned=1">';

test('a host cannot run script on the guest through its tweaks', async ({ browser }) => {
  // HTML in free text is allowed, but shown as text.
  const host = await player(browser, { [TALON]: { name: XSS, role: XSS } });
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  const g = guest.page;
  // The host's own tweaks have arrived: any still on their way would replace the bad ones the test sends next.
  await expect.poll(() => g.evaluate(() => window.starMelee.ship('talon_interceptor').name), CONFIG_SWITCH).toBe(XSS);
  await g.evaluate(() => window.starMelee.setMode('gauntlet'));
  await g.evaluate(() => window.starMelee.setMode('duel'));
  await expect(g.locator('#players .ship-card img')).toHaveCount(0);
  await expect(g.locator('#players .ship-card .name').filter({ hasText: XSS }).first()).toBeVisible();

  // HTML where the game expects a number or a color is refused outright: the guest leaves.
  // Leaving switches the guest back to its own config before the toast shows, so allow for that.
  await g.evaluate(
    ([score, configVersion]) =>
      window.starMelee.online!.receive({
        type: 'tweaks',
        files: { 'config/ships/talon_interceptor.json': { score } },
        configVersion,
        config: 'x',
      }),
    [XSS, CONFIG_VERSION] as const,
  );
  await expect(g.locator('#toast')).toHaveText(/could not be used/, CONFIG_SWITCH);
  expect(await g.evaluate(() => window.starMelee.online)).toBeNull();

  expect(await g.evaluate(() => window.__pwned)).toBeUndefined();
  // The host's tweaks were never saved on the guest.
  expect(await g.evaluate(() => JSON.parse(localStorage.getItem('starMelee.tweaks')!).files)).toEqual({
    'config/game.json': { arena: { width: 3000 } },
  });
  await close(host, guest);
});

/** Where this ability's key names stand, from left to right. */
const keyPlaces = (ability: Locator) =>
  ability.locator('.key').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
/** Give the players these keys for their primary ability. */
const bindPrimary = (p: Player, keys: string[]) =>
  p.page.evaluate((keys) => {
    const k = window.starMelee;
    k.config.controls.players.forEach((p, i) => {
      p.primary = keys[i];
    });
    k.render();
  }, keys);

/**
 * With the fight paused, draw it after nudging and shaking the camera, and with every ship cloaked: how far the camera
 * moved, how hard it still shakes, and how many holes the pause screen would leave round ships.
 */
const drawThePauseAfterAShake = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer;
    k.setRendering(true);
    k.tick(1 / 60);
    r.view.x += 300;
    r.shake = 12;
    const view = { ...r.view };
    for (let i = 0; i < 5; i++) k.tick(1 / 60);
    const cloakBoth = (cloak: number) => {
      for (const s of k.world!.ships) s.cloak = cloak;
    };
    // Online, a cloaked ship stays hidden while paused, even the player's own: no hole shows where it is.
    cloakBoth(1);
    k.tick(1 / 60);
    const holes = r.shipSpots(k.world!).length;
    cloakBoth(0);
    k.setRendering(false);
    return { moved: r.view.x - view.x, shake: r.shake, holes };
  });

test('an online pause holds the sound and the picture on both screens; each has the keys of its own ship', async ({
  browser,
}) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await startFight(host, guest);
  // The host is thrusting, and both hear its engine.
  for (const p of [host, guest]) await soundOn(p);
  await host.page.keyboard.down('KeyW');
  await runUntil(
    async () => (await Promise.all([host, guest].map(engines))).every((on) => on.length === 1),
    host,
    guest,
  );

  // Each sees their own ship's abilities, with both keys that use them.
  const primary = guest.page.locator('#hud .p1 .ability[data-slot="primary"]');
  await expect(primary.locator('.key')).toHaveText(['F', ';']);
  const [f, semicolon] = await keyPlaces(primary);
  expect(f, 'in the order of the players').toBeLessThan(semicolon);
  // Long key names leave the ability's name room, and a key that is in both sets shows once.
  await bindPrimary(guest, ['NumpadSubtract', 'NumpadMultiply']);
  expect((await primary.locator('.name').boundingBox())!.width).toBeGreaterThan(80);
  expect((await primary.boundingBox())!.height).toBeLessThan(40);
  await bindPrimary(guest, ['KeyF', 'KeyF']);
  await expect(primary.locator('.key')).toHaveText(['F']);
  await bindPrimary(guest, ['KeyF', 'Semicolon']);
  await expect(guest.page.locator('#hud .p0 .ability')).toHaveCount(0);
  await expect(host.page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(host.page.locator('#hud .p1 .ability')).toHaveCount(0);

  // The guest pauses: both games stop and say who paused.
  await pressPause(guest, host, guest);
  await bothPaused(true, host, guest);
  // The ships stand still, so nothing drones on, though the key is still down.
  for (const p of [host, guest]) {
    await p.page.waitForFunction(() => window.starMelee.sound.ctx!.state === 'suspended');
    expect(await engines(p), 'held, to go on with the fight').toHaveLength(1);
  }
  await host.page.keyboard.up('KeyW');
  // The paused picture holds still, so the holes the pause screen leaves round the ships stay on them:
  // a camera still easing toward the ships, or shaking from a hit, doesn't move.
  expect(await drawThePauseAfterAShake(host)).toEqual({ moved: 0, shake: 0, holes: 0 });

  await host.page.keyboard.press('Enter');
  await bothPaused(false, host, guest);
  for (const p of [host, guest]) await p.page.waitForFunction(() => window.starMelee.sound.ctx!.state === 'running');
  // (Pages that a busy machine holds up for long don't hang up on each other: see player().)
  expect(await guest.page.evaluate(() => window.starMelee.config.net.connectTimeoutSeconds)).toBeGreaterThan(1e5);

  noErrors(host, guest);
  await close(host, guest);
});

/** With this screen scrolled to its end: whether it scrolls at all, and how far its end reaches under the status bar. */
const underTheBar = (p: Player, id: string) =>
  p.page.locator(id).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const bottom = Math.max(...[...el.children].map((c) => c.getBoundingClientRect().bottom));
    return {
      scrolls: el.scrollHeight > el.clientHeight,
      under: bottom - document.querySelector('#net-info')!.getBoundingClientRect().top,
    };
  });
/** The gauntlet pair's fight on this page is over, won or lost. */
const endPairsFight = (p: Player, won: boolean) =>
  p.page.evaluate(
    (crew) => {
      const { coop } = window.starMelee;
      while (coop.run!.choosing) for (const i of [0, 1]) coop.run!.pick(i as PlayerNumber, 0);
      coop.fightOver({ crew });
    },
    won ? [5, 5, 0, 0] : [0, 0, 5, 5],
  );
/** In the page: whether this is above the status bar, with nothing over its middle. */
const clearOfTheBar = (el: Element) => {
  const { x, width, top, bottom } = el.getBoundingClientRect();
  return (
    bottom <= document.querySelector('#net-info')!.getBoundingClientRect().top &&
    el.contains(document.elementFromPoint(x + width / 2, (top + bottom) / 2))
  );
};
/** Make the status bar say all it can, with the sound muted: where the bar ends, and where the settings button begins. */
const longestStatus = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee,
      o = k.online!;
    if (!k.sound.muted) k.sound.toggleMute();
    Object.assign(o, { code: 'ABCDEF', watchers: 8 });
    o.inTouch.rtt = 238;
    o.fight.hostTicks!.resyncs = 3;
    k.render();
    return [
      document.querySelector('#net-info')!.getBoundingClientRect().right,
      document.querySelector('#btn-settings')!.getBoundingClientRect().left,
    ];
  });

const goToTheMenuForADuel = (p: Player) =>
  p.page.evaluate(() => {
    window.starMelee.showMenu();
    window.starMelee.setMode('duel');
  });

test("the online status bar covers nothing on the match's screens", async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  await guest.page.waitForFunction(() => window.starMelee.ruleset.from === 'host', null, CONFIG_SWITCH);
  // A phone's pause, between-fights and result screens, on the guest's page alone.
  await guest.page.setViewportSize({ width: 844, height: 390 });
  await host.page.evaluate(() => window.starMelee.setMode('gauntlet'));
  await expect.poll(async () => (await state(guest)).mode).toBe('gauntlet');
  await run(host, guest, 2);
  await startFight(host, guest);
  await run(host, guest, 60);
  await pressPause(guest, host, guest);
  await bothPaused(true, host, guest);
  for (const id of ['#pause', '#gauntlet-between', '#over']) {
    if (id === '#gauntlet-between') await endPairsFight(guest, true);
    if (id === '#over') await endPairsFight(guest, false);
    const { scrolls, under } = await underTheBar(guest, id);
    expect(scrolls, `${id} is taller than the phone, so its end could be under the bar`).toBe(true);
    expect(under, id).toBeLessThanOrEqual(0);
  }

  // On a result screen much taller than the phone (as a long run makes it), the button that goes on, and whom the next match
  // waits for, show above the bar before any scrolling.
  await guest.page.setViewportSize({ width: 844, height: 220 });
  await scrollTo(guest.page.locator('#over'), 0);
  const button = (id: string) => guest.page.locator(id).evaluate(clearOfTheBar);
  const note = (text: RegExp) => guest.page.locator('#over').getByText(text).evaluate(clearOfTheBar);
  await guest.page.evaluate(() => window.starMelee.startMatch()); // (the host is still in the match)
  expect([await button('#btn-rematch'), await note(/^Waiting for/)], 'after pressing Rematch').toEqual([true, true]);
  await endPairsFight(host, false);
  await guest.page.locator('#btn-menu').focus();
  await goToTheMenuForADuel(host);
  expect(
    [await button('#btn-menu'), await note(/changed the next match/)],
    'once the host has picked another mode',
  ).toEqual([true, true]);
  await expect(guest.page.locator('#btn-menu'), 'whoever was at the button there before still is').toBeFocused();
  await scrollTo(guest.page.locator('#over'), 100_000);

  // Its longest line, on a small phone with the sound muted: it stays off the gear and the sound button (Leave is at that end).
  await guest.page.setViewportSize({ width: 667, height: 375 });
  const [barRight, soundLeft] = await longestStatus(guest);
  await expect(guest.page.locator('#net-info')).toContainText('238 ms ping · 8 watching · resynced 3×');
  await expect(guest.page.locator('#sound-toggle')).toContainText('Muted');
  expect(barRight).toBeLessThanOrEqual(soundLeft);
  await close(host, guest);
});

/** Every match the host starts from now on has the same arena. */
const alwaysTheSameArena = (host: Player) =>
  host.page.evaluate(() => {
    crypto.getRandomValues = (into) => {
      (into as unknown as Uint32Array).fill(9);
      return into;
    };
  });

/**
 * Play on, on this page alone, until it has waited for the other for a while: whether it says so, how many engines sound
 * after a hiccup and after a second more, and how many puffs of exhaust the ships make in the second after that.
 */
const stallAndListen = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee,
      r = k.renderer;
    r.composer.render = () => {}; // (the scene is worked out, but not sent to the software GPU)
    k.setRendering(true);
    const heard = () => k.sound.loops.size;
    while (!k.online!.fight.pace.stalled) k.tick(1 / 60);
    for (let i = 0; i < 6; i++) k.tick(1 / 60);
    const hiccup = heard();
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    const puffsDuring = (frames: number) => {
      const add = r.pool.add;
      let puffs = 0;
      r.pool.add = ((...a: Parameters<typeof add>) => {
        puffs++;
        return add.apply(r.pool, a);
      }) as typeof add;
      for (let i = 0; i < frames; i++) k.tick(1 / 60);
      r.pool.add = add;
      return puffs;
    };
    const puffs = puffsDuring(60);
    k.setRendering(false);
    return { waiting: k.netWaiting(), hiccup, after: heard(), puffs };
  });
/** Play on until the notice of waiting for the other is due. */
const playUntilNotice = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee;
    for (let i = 0; i < 200 && !(k.online!.fight.pace.stalled > k.config.net.waitingNoticeSeconds); i++) k.tick(1 / 60);
  });
/** Whether this page says it is waiting, and the seconds that its picture and its match have got to. */
const clocks = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee;
    return { waiting: k.netWaiting(), drawn: k.renderer.time, played: k.online!.fight.hostTicks!.tick * k.world!.dt };
  });

test("while the other player's game has gone quiet, the ships standing still make no sound or exhaust", async ({
  browser,
}) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await soundOn(host);
  // (Always the same arena, without mines: the host flies blind for some seconds, and in some it would crash.)
  await alwaysTheSameArena(host);
  await startFight(host, guest); // (the demo behind the menu sounds engines too)
  await host.page.keyboard.down('KeyW');
  const engineOn = async () => (await engines(host)).length === 1;
  await runUntil(engineOn, host, guest);

  // The guest's browser stops running its page (it switched tab, say).
  expect(await stallAndListen(host)).toEqual({ waiting: true, hiccup: 1, after: 0, puffs: 0 });

  // Its page runs for a moment now and then. The match goes on, and until it is sure to, the notice stays: the picture, and so the camera, keeps up with the match.
  await host.page.evaluate(() => window.starMelee.setRendering(true));
  let played = 0;
  for (let s = 0; s < 3; s++) {
    await playUntilNotice(host);
    const before = await clocks(host);
    expect(before.waiting).toBe(true);
    await frames(guest.page, 15);
    await arrived(); // (the host plays only as far as it has heard from the guest)
    await frames(host.page, 15);
    const after = await clocks(host);
    expect(after.waiting).toBe(true);
    expect(after.drawn - before.drawn).toBeCloseTo(after.played - before.played, 5);
    played += after.played - before.played;
  }
  expect(played).toBeGreaterThan(0.4);
  await host.page.evaluate(() => window.starMelee.setRendering(false));

  // It comes back, and so does the engine, once play has run on for half a second.
  const back = (await clocks(host)).played;
  await runUntil(engineOn, host, guest);
  expect((await clocks(host)).played - back, 'seconds of play').toBeLessThan(1);
  noErrors(host, guest);
  await close(host, guest);
});

/** As if nothing had come from the other player for this long. */
const silentFor = (p: Player, seconds: number) =>
  p.page.evaluate((s) => {
    const k = window.starMelee;
    k.online!.other.heard = performance.now() - s * 1000;
    k.tick(1 / 60);
  }, seconds);
const pauseTheMatch = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee;
    k.online!.fight.hostTicks!.paused = true;
    k.render();
  });
/** The other's keys have come: nothing is waited for. */
const keysCame = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee;
    k.online!.fight.pace.stalled = k.online!.fight.pace.waitShown = 0;
    k.live = '';
    k.render();
  });
const boxOf = async (p: Player, id: string) => (await p.page.locator(id).boundingBox())!;

const waitAsLongAsShipped = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.config.net.connectTimeoutSeconds = 20;
  });

/** The match is held up for the other player again, without the page being told to draw. */
const goSilentAgain = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.online!.fight.pace.stalled = 5;
  });

test('the notice about a silent opponent stands on the pause screen where it covers nothing and moves nothing, and has a button to stop waiting', async ({
  browser,
}) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page,
    wait = h.locator('#net-wait');
  await waitAsLongAsShipped(h);
  // It says the most as the opponent has switched away.
  await show(guest, 'hidden');
  await h.waitForFunction(() => window.starMelee.online!.theirAway);
  await playOne(host, 0.5);
  expect(await h.evaluate(() => window.starMelee.onlinePaused)).toBe(true);
  await playOne(host, 1);
  for (const [width, height] of [
    [568, 320],
    [1280, 720],
    [480, 320],
  ]) {
    await resize(h, width, height);
    await expect(wait.getByText('You can go on once they are back.')).toBeVisible();
    const notice = await boxOf(host, '#net-wait');
    expect(notice.y, `${width}x${height}`).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual((await boxOf(host, '#btn-resume')).y);
  }
  await show(guest, 'visible');
  await expect.poll(() => h.evaluate(() => window.starMelee.online!.theirAway)).toBe(false);

  // One gone silent gets a countdown.
  await playOne(host, 3.5);
  await pauseTheMatch(host);
  await expect(h.locator('#pause #btn-stop-waiting')).toBeVisible();
  // It comes and goes, so it must not move the buttons: a click on Resume would land on Leave.
  for (const [width, height] of [
    [1280, 720],
    [667, 375],
    [568, 320],
  ]) {
    await resize(h, width, height);
    await silentFor(host, 5);
    const notice = await boxOf(host, '#net-wait'),
      resume = await boxOf(host, '#btn-resume');
    expect(notice.y).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual(resume.y);
    // On a wide screen it stands between the two ships' sheets.
    if (width === 1280) {
      const [left, right] = [await boxOf(host, '.pause-ship.p0'), await boxOf(host, '.pause-ship.p1')];
      expect(notice.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(notice.x + notice.width).toBeLessThanOrEqual(right.x);
    }
    await keysCame(host);
    await expect(wait).toHaveCount(0);
    expect(await boxOf(host, '#btn-resume')).toEqual(resume);
    await goSilentAgain(h);
  }
  await silentFor(host, 5);
  await h.click('#btn-stop-waiting'); // not enough
  await playOne(host, 1.1);
  expect(await h.evaluate(() => window.starMelee.state)).toBe('playing');
  await silentFor(host, 5);
  await hold(h, h.locator('#btn-stop-waiting'));
  await expect(h.locator('#online-status')).toHaveText(
    /^You stopped waiting for your opponent\. Your room is still open/,
  );
  noErrors(host, guest);
});

/** Have this page note the name of every sound it plays from now on, and say which those were. */
async function noteSounds(p: Player): Promise<() => Promise<unknown[]>> {
  await p.page.evaluate(() => {
    const { sound } = window.starMelee,
      play = sound.play,
      w = window as unknown as { __played: unknown[] };
    w.__played = [];
    sound.play = (...a) => {
      const sounding = play.apply(sound, a);
      if (sounding) w.__played.push(a[0]);
      return sounding;
    };
  });
  return () => p.page.evaluate(() => (window as unknown as { __played: unknown[] }).__played);
}

test('a host who looks elsewhere hears someone join', async ({ browser }) => {
  const host = await player(browser),
    guest = await player(browser);
  await soundOn(host);
  const played = await noteSounds(host);
  await show(host, 'hidden');
  await connect(host, guest);
  await expect(host.page).toHaveTitle('Opponent joined!');
  expect(await played()).toContain(await host.page.evaluate(() => window.starMelee.sound.cfg.events.joined));
  noErrors(host, guest);
});

/**
 * Have this guest sent the end of the fight with a world in which everything the checks look at is there, but the ships
 * themselves are empty, and draw it. Returns whether it was still online before the drawing, and what the toast says.
 * (The toast is read in the same go: on a busy machine, what was drawn keeps the page for so long that the toast's few
 * seconds are over before the test can look again.)
 */
const drawAnEndingWithEmptyShips = (p: Player) =>
  p.page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!;
    k.setRendering(true);
    k.online!.fight.ahead = null; // as for a spectator: a guest's guess at what comes next (src/online/foresight.ts) would meet them before any drawing
    k.hud.updateLabels = () => {}; // the HUD's labels would meet the empty ships as the result comes up, before any drawing
    const s = {
      ships: w.ships.map((x) => ({ id: x.id, player: x.player, nth: x.nth, side: x.side })),
      projectiles: [],
      drones: [],
      asteroids: [],
      wells: [],
      zones: [],
      walls: [],
      hazards: [],
      powerUps: [],
      gates: [],
      platforms: [],
      mines: [],
      convoys: [],
      transports: [],
      wrecks: [],
      wards: [],
      parts: [],
      asteroidRespawnTimers: [],
      orphans: [],
      leaving: null,
      safeSide: null,
      towedBy: null,
      towed: [],
      winner: null,
    };
    k.online!.receive({ type: 'over', n: 0, s });
    const onlineBeforeDrawing = !!k.online;
    k.acc = 0;
    k.tick(0.001); // too short for a step, so drawing is the first to meet it
    return { onlineBeforeDrawing, toast: document.querySelector('#toast')?.textContent };
  });

test('a guest sent a broken ending, or a world that only breaks once it is drawn, leaves too', async ({ browser }) => {
  test.slow();
  const { host, guest } = await duelUnderway(browser);
  const drawn = await drawAnEndingWithEmptyShips(guest);
  expect(drawn.onlineBeforeDrawing).toBe(true);
  expect((await state(guest)).state).toBe('menu');
  expect(drawn.toast).toContain('Something went wrong in the online game');
  await frames(guest.page, 3);
  expect(await guest.page.evaluate(() => !!window.starMelee.online)).toBe(false);
  noErrors(guest);
  await close(host, guest);
});

/** Show this page's game as on a touch screen, or not, at this ping. */
const setTouch = (page: Page, touch: boolean, rtt?: number) =>
  page.evaluate(
    ([touch, rtt]) => {
      const k = window.starMelee;
      k.touchUi = touch!;
      if (rtt) k.online!.inTouch.rtt = rtt;
      k.render();
    },
    [touch, rtt] as const,
  );
/** This player's ship is the `i`th, and the other is told. */
const pickShip = (p: Player, i: number) =>
  p.page.evaluate((i) => {
    const k = window.starMelee;
    k.picks[i].ship = k.config.ships[i].id;
    k.online!.sendPick();
  }, i);
/** As if this page had waited for the other player's keys for `stalled` seconds. */
const stall = (page: Page, stalled: number) =>
  page.evaluate((stalled) => {
    const k = window.starMelee;
    Object.assign(k.online!.fight.pace, { waitShown: stalled, stalled });
    k.render();
  }, stalled);
/** A phone's page as the host's, 20 s from giving up on the other. */
const aboutToGiveUp = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      o = k.online!;
    Object.defineProperty(o.inTouch, 'givesUpIn', { configurable: true, get: () => 20 });
    k.touchUi = true;
    o.inTouch.rtt = 238;
  });

/** The ping stands between the stick and the ability buttons. */
async function expectPingBetweenThumbs(page: Page) {
  const [bar, stick, special] = await Promise.all(
    ['#net-info', '#touch-rest', '#touch-secondary'].map(async (sel) => (await page.locator(sel).boundingBox())!),
  );
  expect(bar.x).toBeGreaterThanOrEqual(stick.x + stick.width);
  expect(bar.x + bar.width).toBeLessThanOrEqual(special.x);
}

/** The colour of the touch controls, then each player's. */
const controlsAndPlayerColours = (page: Page) =>
  page.evaluate(() => [
    getComputedStyle(document.querySelector('#touch-controls')!).getPropertyValue('--pc'),
    ...window.starMelee.colors,
  ]);

/** What `aboutToGiveUp` said of the other's silence no longer holds. */
const noLongerAboutToGiveUp = (page: Page) =>
  page.evaluate(() => {
    delete (window.starMelee.online!.inTouch as { givesUpIn?: unknown }).givesUpIn;
  });

const showBetweenTwoFights = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.online!.fight.hostTicks!.paused = false;
    k.setOverlay('gauntlet');
  });

/** The page takes it that its player watches. */
const watchAsASpectator = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    Object.defineProperty(k, 'spectating', { get: () => true });
    k.render();
  });

test("flying by touch online: no Leave button among the controls, and the buttons are your own ship's", async ({
  browser,
}) => {
  const host = await player(browser, undefined, { phone: true }),
    guest = await player(browser, undefined, { phone: true });
  const g = guest.page;
  await connect(host, guest);
  await g.setViewportSize({ width: 568, height: 320 });
  await run(host, guest, 2);
  for (const [i, p] of [host, guest].entries()) await pickShip(p, i);
  await run(host, guest, 2);
  await startFight(host, guest);
  await setTouch(g, false);
  await expect(g.locator('#btn-leave')).toBeVisible(); // with a keyboard it stays
  await setTouch(g, true, 238);

  await expect(g.locator('#net-info')).toHaveText('238 ms ping');
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  const name = await g.evaluate(() => window.starMelee.world!.ships[1].cfg.primary!.name!);
  await expect(g.locator('#touch-primary')).toHaveText(name);
  const colors = await controlsAndPlayerColours(g);
  expect(colors[0]).toBe(colors[2]);
  await expectPingBetweenThumbs(g);

  // An opponent gone quiet can't be asked for a pause, so leaving is offered up with that notice, clear of the thumbs.
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0);
  await stall(g, 1);
  await expect(g.locator('#net-wait')).toBeVisible();
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0); // it may be a mere hiccup
  await host.page.setViewportSize({ width: 568, height: 320 });
  await aboutToGiveUp(host.page);
  for (const p of [g, host.page]) {
    // the host has more there: a countdown, and "Stop waiting"
    await stall(p, 3);
    const leave = (await p.locator('#btn-wait-leave').boundingBox())!,
      ping = (await p.locator('#net-info').boundingBox())!;
    expect(leave.y + leave.height).toBeLessThanOrEqual(ping.y);
    expect(leave.y + leave.height).toBeLessThanOrEqual((await p.locator('#touch-secondary').boundingBox())!.y); // nor on the ability buttons
    await p.locator('#touch-pause').click(); // the box has its own Leave, in place of that one
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave online game');
    await p.locator('#btn-keep-waiting').click();
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave');
    await stall(p, 0);
  }
  await expect(host.page.locator('#net-wait')).toHaveCount(0);
  await noLongerAboutToGiveUp(host.page);

  // Paused, the bar is whole again.
  await g.evaluate(() => window.starMelee.togglePause());
  await bothPaused(true, host, guest);
  await expect(g.locator('#btn-quit')).toBeVisible();
  await expect(g.locator('#btn-leave')).toBeVisible();

  // Between two fights that screen has its own button, except that a spectator, whose thumbs are idle, keeps the bar's.
  await showBetweenTwoFights(g);
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  await watchAsASpectator(g);
  await expect(g.locator('#btn-leave')).toBeVisible();
  noErrors(host, guest);
  await close(host, guest);
});

test('what the host saves in the config editor is on both screens', async ({ browser }) => {
  const host = await player(browser),
    guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const h = host.page,
    text = h.locator('#tweaks .cm-content'),
    scroller = h.locator('#tweaks .cm-scroller');
  await toEditor(h);
  await h.locator(`#tweaks .files button[title^="${TALON}"]`).click();
  await expect(text).toContainText('"crew"');
  await setEditorText(h, (await editorText(h)).replace(/"crew": \d+/, '"crew": 30'));
  await scroller.evaluate((t) => {
    t.scrollTop = 200;
  });
  await expect(h.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toHaveCount(1);
  await expect(h.locator('#tweaks .btn-save')).toContainText('Save & apply');
  await h.click('#tweaks .btn-save');
  await expect(h.locator('#tweaks .status')).toHaveText(/Saved\. Sent to your opponent/);
  await expect(h.locator('#tweaks .files button.draft')).toHaveCount(0);
  expect(await scroller.evaluate((t) => t.scrollTop)).toBe(200); // typing goes on where it was
  await h.click('#tweaks .btn-close');
  for (const p of [host, guest])
    await expect
      .poll(() => p.page.evaluate(() => window.starMelee.ship('talon_interceptor').crew), CONFIG_SWITCH)
      .toBe(30);
  await guest.page.click('#btn-leave'); // no fight is on, so a click is enough
  await expect(guest.page.locator('#btn-leave')).toHaveCount(0);
  noErrors(host, guest);
  await close(host, guest);
});
