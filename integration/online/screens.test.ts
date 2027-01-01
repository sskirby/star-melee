// Online play as one of the players sees it: what the screens and the tab say, the keys, pausing and leaving.
// The real Game (integration/support/bare-game.ts) sits at one end, and a FakeGame, which has no screens, at the other. The rules
// behind it all, on every side at once, are in unit/src/online/; the host's config editor is in
// integration/online/tweaks.test.ts; what needs a browser (layout, sound, touch, drawing) is in e2e/online/online.spec.ts.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { words, openGame, type BareGame } from '../support/bare-game.ts';
import { pressBack } from '../../unit/support/fakes/page.ts';
import { browser, meet, Room, wait, type RoomLink } from '../../unit/src/online/room.ts';
import { seatHeld } from '../../unit/src/online/seat-held.ts';
import { readJson } from '../../unit/support/helpers.ts';
import type { Channel, NetLink } from '../../src/online/net.ts';
import { SPECTATOR } from '../../src/online/protocol.ts';
import { releaseTag } from '../../src/browser/release.ts';
import { radians, turned } from '../../src/maths/angles.ts';
import { saveWorld } from '../../src/sim/netstate.ts';
import { Fight } from '../../src/sim/fight.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import type { TweakFiles, HazardLevel } from '../../src/config/types.ts';
import { NORMAL_CUSTOM } from '../../src/sim/custom-hazards.ts';

const TALON = 'config/ships/talon_interceptor.json';

/** This browser hosts, and someone has joined: `them`. */
async function hosting({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: host }),
    r = await meet(p.game, await browser(guest));
  return { p, r, them: r.guest };
}
/** This browser has joined a host: `them`. */
async function joined({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: guest }),
    r = await meet(await browser(host), p.game);
  return { p, r, them: r.host };
}
type Hosting = Awaited<ReturnType<typeof hosting>>;
type Joined = Awaited<ReturnType<typeof joined>>;
type Duel = (Hosting | Joined)['r'];

/** Both press ready, and a duel is under way. */
async function dueling<S extends Hosting | Joined>(sit: () => Promise<S>): Promise<S> {
  const seat = await sit(),
    r: Duel = seat.r;
  r.ready();
  r.run(10); // (every frame draws both sides' screens: no more of them than it takes)
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  return seat;
}
const SEATS = [
  ['host', hosting],
  ['guest', joined],
] as const;

/** Destroy ship `i` in this copy of the match, which then ends with the next tick, not after the usual wait. */
function destroy(g: Game | FakeGame, i: number): void {
  const w = g.world!;
  w.ships[i].alive = false;
  w.endTimer = 0.5 * w.dt;
}
/** A guest who has just paused a duel: the host has not heard of it yet. */
async function justPaused() {
  const m = await dueling(joined);
  m.p.press('Escape');
  return m;
}
/** The same with How to play opened at once, and the pause now at the host. */
async function readingAsPauseArrives() {
  const m = await justPaused();
  m.p.game.openSidePage('howToPlay');
  m.r.run(20);
  return m;
}

for (const [who, sit] of SEATS) {
  test(`the ${who}'s tab never reloads for a newer release while it is in a room, on the menu too`, async (t) => {
    const { p } = await sit(),
      later = Date.now() + 60 * 60_000;
    p.game.release = { id: 'ours', at: 1 };
    const asked = t.mock.method(globalThis, 'fetch', async () => new Response(releaseTag({ id: 'newer', at: 2 })));
    t.mock.method(Date, 'now', () => later);
    p.tick(5);
    assert.deepEqual([p.game.overlay, asked.mock.callCount()], ['menu', 0]);
  });
}

test("a guest's Esc brings up the pause at once, before the host has heard of it", async () => {
  const { p, r } = await justPaused();
  assert.equal(p.game.onlinePaused, true);
  assert.equal(r.host.onlinePaused, false);
});

/** The same, under a special rule. */
async function pausedUnderRule() {
  const m = await dueling(async () => {
    const s = await joined();
    s.r.host.setArena({ rule: 'slippery' });
    s.r.settle();
    return s;
  });
  assert.equal(m.p.shows('fight-rule'), true);
  m.p.press('Escape');
  return m;
}

test('an online pause names the special rule of the fight', async () => {
  (await pausedUnderRule()).p.assertSays('pause', 'Either of you can resume.', 'Slippery space');
});

test('the note of the rule that a fight begins with is not shown over an online pause screen', async () => {
  assert.equal((await pausedUnderRule()).p.shows('fight-rule'), false);
});

test('the frame rate is not shown over an online pause screen', async () => {
  const { p } = await justPaused();
  p.game.changeSetting('frameRate', true);
  assert.equal(p.shows('fps'), false);
});

test('How to play, opened the moment a guest pauses, stays up as the pause reaches the host', async () => {
  const { p, r } = await readingAsPauseArrives();
  assert.equal(r.host.onlinePaused, true);
  assert.equal(p.shows('how-to-play'), true);
});

test('Esc then only closes How to play, and the duel stays paused', async () => {
  const { p, r } = await readingAsPauseArrives();
  p.press('Escape');
  r.run(20);
  assert.deepEqual([p.shows('pause'), r.host.onlinePaused], [true, true]);
});

/** The host wins the duel, on both screens. */
function hostWins(r: Duel, then = 'over'): void {
  destroy(r.host, 1);
  r.runUntil(() => r.host.state === then && r.guest.state === then, `both are ${then}`);
}
/** `seconds` of this screen alone: the other page doesn't run. */
const alone = (p: BareGame, seconds: number) => p.tick(Math.round(seconds * 60));
/** Press a key, and give what it did time to reach the other side and take effect. */
function pressed(p: BareGame, r: Duel, key: string): void {
  p.press(key);
  r.run(30);
}

for (const [me, [seat, sit]] of SEATS.entries()) {
  /** A duel with one watching, on this player's screen. */
  const watched = async () => {
    const m = await sit();
    m.r.watch(await browser());
    m.r.settle();
    m.r.ready();
    m.r.run(10);
    return m;
  };
  /** The same paused by this player. */
  const pausedHere = async () => {
    const m = await watched();
    m.p.press('Escape');
    m.r.run(20);
    return m;
  };
  /** The same paused by the other one. */
  const pausedThere = async () => {
    const m = await watched();
    m.them.togglePause();
    m.r.run(20);
    return m;
  };
  const places = (p: BareGame) => p.game.world!.ships.map((s) => s.x);

  test(`in a duel the ${seat}'s cues are for their own ship, and it says how many watch`, async () => {
    const { p } = await watched(),
      { game } = p;
    assert.deepEqual([game.playersHere(), [...game.sound.ownSeats], [...game.renderer.ownSeats]], [[me], [me], [me]]);
    p.assertSays('net-info', '1 watching');
  });

  test(`Esc pauses a duel for both, and it stands still on the ${seat}'s screen`, async () => {
    const { p, r, them } = await pausedHere(),
      frozen = places(p);
    assert.equal(them.onlinePaused, true);
    p.assertSays('pause', 'You paused');
    r.run(20);
    assert.deepEqual(places(p), frozen);
  });

  test(`How to play, from the ${seat}'s pause, gives the keys for online play`, async () => {
    const { p } = await pausedHere();
    p.game.openSidePage('howToPlay');
    p.assertSays('how-to-play', 'Online, use either set');
  });

  test(`the other player can resume a duel that the ${seat} paused`, async () => {
    const { p, r, them } = await pausedHere(),
      frozen = places(p);
    them.togglePause();
    r.run(20);
    assert.equal(p.shows('pause'), false);
    assert.notDeepEqual(places(p), frozen);
  });

  test(`by touch, the ${seat} can close a message that lies over the pause screen`, async () => {
    const { p } = await pausedHere();
    p.game.touchUi = true;
    p.game.toast('Something to know.');
    assert.ok(p.shows('btn-toast-close'));
  });

  test(`the ${seat} reads that the opponent paused, and Enter on the highlighted Resume ends it for both`, async () => {
    const { p, r, them } = await pausedThere();
    p.assertSays('pause', 'Your opponent paused');
    p.press('Enter');
    r.run(20);
    assert.deepEqual([p.game.onlinePaused, them.onlinePaused], [false, false]);
  });

  test(`after pauses by both, the ${seat} reads how the duel ended, the same on both sides`, async () => {
    const { p, r, them } = await pausedHere();
    them.togglePause();
    r.run(20);
    them.togglePause();
    r.run(20);
    p.press('Enter');
    r.run(20);
    hostWins(r);
    p.assertSays('over', me ? 'You lose' : 'You win!');
    assert.equal(p.game.online!.hostTicks!.resyncs, 0);
  });
}

/** This browser has come to watch a match that is under way and paused, on a host with a wider arena. */
async function lateSpectator() {
  const p = await openGame(),
    { game } = p;
  const r = await meet<FakeGame, FakeGame, Game>(
    await browser({ 'config/game.json': { arena: { width: 3000 } } }),
    await browser(),
  );
  r.ready();
  r.run(60);
  r.guest.togglePause();
  r.run(20);
  r.watch(game);
  r.settleTo(() => game.state === 'playing', 'they see the match');
  r.run(2);
  return { p, game, r };
}
/** The same once the pause is over, this many frames on. */
async function watchingLive(frames = 10) {
  const m = await lateSpectator();
  m.r.guest.togglePause();
  m.r.run(frames);
  return m;
}
/** The same once both players are back in the picker. */
async function watchingPicker() {
  const m = await watchingLive();
  m.r.host.showMenu();
  m.r.guest.showMenu();
  m.r.run(2);
  return m;
}
/** The same in a rematch, with another ship for the host and the hazards that the players picked. */
async function watchingRematch() {
  const m = await watchingPicker();
  m.r.host.pick({ ship: 'talon_interceptor' });
  m.r.settle();
  m.r.guest.setArena({ hazards: 'high' });
  m.r.run(2);
  m.r.ready();
  m.r.run(90);
  return m;
}
/** The same in a gauntlet that the players went on to. */
async function watchingGauntlet() {
  const m = await watchingRematch();
  m.r.host.showMenu();
  m.r.guest.showMenu();
  m.r.host.setMode('gauntlet');
  m.r.run(2);
  m.r.ready();
  m.r.run(90);
  return m;
}
/** The same once the guest has left. */
async function guestGoneFromSpectator() {
  const m = await watchingRematch();
  m.r.guest.leaveOnline();
  m.r.settle();
  return m;
}

test("who joins after the guest watches the match, with the host's tweaks", async () => {
  const { game } = await lateSpectator();
  assert.equal(game.state, 'playing');
  assert.equal(game.config.game.arena.width, 3000);
});

test("who comes to watch during a pause is told whose it is, and can't resume", async () => {
  const { p } = await lateSpectator();
  p.assertSays('pause', 'Player 2 paused');
  assert.deepEqual([p.shows('btn-resume'), p.shows('btn-how')], [false, true]);
});

test('who came to watch during a pause sees the match go on live, in step with the players', async () => {
  const { p, game, r } = await watchingLive(150); // over two fingerprint checks
  assert.equal(p.shows('pause'), false);
  assert.deepEqual(
    game.world!.ships.map((s) => s.cfg.id),
    r.host.world!.ships.map((s) => s.cfg.id),
  );
  assert.ok(game.online!.hostTicks!.tick > r.host.online!.hostTicks!.tick - 30);
  assert.equal(game.online!.hostTicks!.resyncs, 0);
});

test('a spectator watching live has no ship of their own to hear of, and their Esc pauses nothing', async () => {
  const { p, game, r } = await watchingLive();
  assert.deepEqual([game.playersHere(), [...game.sound.ownSeats], [...game.renderer.ownSeats]], [[], [], []]);
  p.assertSays('net-info', 'Spectator');
  p.press('Escape');
  r.run(20);
  assert.equal(r.host.onlinePaused, false);
});

test("in the picker a spectator sees the players' choices, and no words or button about the start", async () => {
  const { p, game, r } = await watchingPicker();
  assert.equal(game.state, 'menu');
  r.host.pick({ ship: 'talon_interceptor' });
  r.settle();
  assert.equal(game.picks[0].ship, 'talon_interceptor');
  assert.equal(p.shows('btn-fight'), false);
  p.assertSays('net-info', 'Spectator');
  p.assertNeverSays('menu', "You're watching this game");
  p.assertSays('announcer', "You're watching this game. The match starts when both players are ready.");
});

test('in the picker a spectator can still open the options of the mode, to see them', async () => {
  const { p, game } = await watchingPicker();
  game.showOptions(true);
  assert.ok(p.shows('btn-arena'));
  assert.deepEqual(
    p.all('data-mode').map((tab) => tab.includes('disabled=""')),
    [false, true],
  );
});

test('in the picker a spectator can change neither the mode nor the hazards', async () => {
  const { p, game, r } = await watchingPicker();
  p.assertNeverSays('mode-tabs', 'switches');
  game.showOptions(true);
  for (const id of ['mode-tabs', 'hazard-level', 'sides']) assert.match(p.html(`id="${id}"`), /<button[^>]* disabled/);
  game.openSidePage('arena');
  assert.match(p.html('id="arena-rules"'), /<button[^>]* disabled/);
  p.press('KeyT');
  r.run(5);
  assert.deepEqual([game.mode, r.host.mode, r.guest.mode], ['duel', 'duel', 'duel']);
});

test('in the picker a spectator can look at each of the custom hazards that a player picked', async () => {
  const { p, game, r } = await watchingPicker();
  r.guest.setArena({ hazards: { ...NORMAL_CUSTOM } });
  r.run(2);
  game.showOptions(true);
  assert.doesNotMatch(p.all('id="btn-custom-hazards"')[0], /disabled=""/);
});

test('a spectator sees the hazards that a player picks', async () => {
  const { game, r } = await watchingPicker();
  r.guest.setArena({ hazards: 'high' });
  r.run(2);
  assert.equal(game.arena.hazards, 'high');
});

test('a spectator watches a rematch, with the ship and the hazards that the players picked', async () => {
  const { game, r } = await watchingRematch(),
    rocks = r.host.config.game.asteroids.respawnDelay / 2;
  assert.deepEqual(
    r.all((g) => g.world!.game.asteroids.respawnDelay),
    [rocks, rocks, rocks],
  );
  assert.deepEqual(
    [game.state, game.world!.ships[0].cfg.id, game.online!.hostTicks!.resyncs],
    ['playing', 'talon_interceptor', 0],
  );
});

test('a spectator watches a gauntlet that the players go on to, with the same ships', async () => {
  const { game, r } = await watchingGauntlet();
  assert.deepEqual([game.state, game.mode, game.online!.hostTicks!.resyncs], ['playing', 'gauntlet', 0]);
  const ships = r.all((g) => g.world!.ships.map((s) => s.cfg.id));
  assert.deepEqual(ships[2], ships[0]);
});

test('when the guest leaves, a spectator is told, aloud too, and offered their place', async () => {
  const { p } = await guestGoneFromSpectator();
  p.assertSays('toast', 'The other player left');
  assert.ok(p.shows('btn-take-seat'));
  p.assertNeverSays('menu', 'The other player left');
  p.assertSays('announcer', "You're watching this game. The other player left: take their place");
  p.assertSays('announcer', 'Player 2: nobody yet.');
});

test('when the host leaves, the game is over for a spectator', async () => {
  const { p, game, r } = await guestGoneFromSpectator();
  r.host.leaveOnline();
  r.settle();
  p.assertSays('toast', 'The host left');
  assert.equal(game.online, null);
});

/** This browser, with a saved tweak of its own, has joined a host who has other tweaks, among them a ship of their own. */
async function guestOfTweakedHost() {
  const [talon, index] = [readJson(TALON), readJson('config/ships/index.json')] as [object, { ships: string[] }];
  const mine = { [TALON]: { crew: 1 } },
    p = await openGame({ tweaks: mine }),
    { game } = p,
    { gl } = game.renderer;
  const r = await meet(
    await browser({
      'config/game.json': { arena: { width: 3000 } },
      'config/teams.json': { maxBudget: 60, defaultBudget: 60 },
      'config/ships/index.json': { ships: [...index.ships, 'host_ship'] },
      'config/ships/host_ship.json': { ...talon, id: 'host_ship', name: 'Host Ship' },
    }),
    game,
  );
  return { p, game, r, mine, gl };
}
/** The same in a duel where the host flies their own ship. */
async function duelWithHostShip() {
  const m = await guestOfTweakedHost();
  m.r.host.pick({ ship: 'host_ship' });
  m.r.settle();
  m.r.ready();
  m.r.run(30);
  return m;
}

test("a guest plays by the host's tweaks, not their own", async () => {
  const { game } = await guestOfTweakedHost();
  assert.deepEqual(
    [
      game.config.game.arena.width,
      game.config.teams.maxBudget,
      game.ship('talon_interceptor').crew,
      game.ship('host_ship').name,
    ],
    [3000, 60, 12, 'Host Ship'],
  );
});

test("the renderer for the host's tweaks keeps the GPU context: no slow shader compiles again", async () => {
  const { game, gl } = await guestOfTweakedHost();
  assert.equal(game.renderer.gl, gl);
});

test("a guest is told that these are the host's tweaks, and keeps their own saved", async () => {
  const { p, game, mine } = await guestOfTweakedHost();
  game.openSidePage('settings');
  p.assertSays('tweaks-note', "You are playing with the host's tweaks.");
  assert.deepEqual(game.tweaks.files, mine);
});

test('a guest sees a duel with a ship that only the host has', async () => {
  const { game } = await duelWithHostShip();
  assert.equal(game.world!.ships[0].cfg.id, 'host_ship');
});

test('a guest sees a melee with a ship that only the host has, after a duel', async () => {
  const { game, r } = await duelWithHostShip();
  r.host.showMenu();
  game.showMenu();
  r.host.setMode('melee');
  r.settle();
  r.host.pick({ team: ['host_ship', 'talon_interceptor'] });
  r.settle();
  r.ready();
  r.run(30);
  assert.deepEqual(
    [game.mode, game.state, game.world!.ships[0].cfg.id, game.online!.hostTicks!.resyncs],
    ['melee', 'playing', 'host_ship', 0],
  );
});

test('a guest who leaves gets their own tweaks back', async () => {
  const { game } = await duelWithHostShip();
  game.leaveOnline();
  assert.deepEqual(
    [game.config.game.arena.width, game.shipById('host_ship'), game.ship('talon_interceptor').crew],
    [4800, undefined, 1],
  );
});

const HOSTS_IS_OLDER = "The host's copy of the game is older than yours. Ask them to reload";
/** A guest whose host turns out to have an older copy of the game. */
async function hostIsOlder() {
  const m = await joined();
  m.p.game.online!.receive({ type: 'hello', v: 1, config: 'x' }); // (protocol versions only go up)
  return m;
}
/** This browser has followed an invite with an older release than the host has. */
async function olderRelease() {
  const p = await openGame();
  p.page.history.replaceState(null, '', '/?join=ABCDE');
  p.game.release = { id: 'built at 1', at: 1 };
  const host = await browser();
  host.release = { id: 'built at 2', at: 2 };
  new Room(host, p.game).settle();
  return { p, host };
}

test('a guest whose host has an older copy is told to ask them to reload, with no button for it', async () => {
  const { p } = await hostIsOlder();
  p.assertSays('toast', HOSTS_IS_OLDER);
  assert.equal(p.shows('btn-toast-action'), false);
  assert.equal(p.game.online, null);
});

test('who has the newer copy is told nothing else as the other side hangs up', async () => {
  const { p, r } = await hostIsOlder();
  r.guestLink.onClose();
  p.assertSays('toast', HOSTS_IS_OLDER);
});

test('a player whose copy of the game is older is offered a reload', async () => {
  const { p } = await olderRelease();
  p.assertSays('toast', "Your copy of the game is older than your opponent's. Reload the page");
});

test("the reload that they are offered joins the host's room again", async () => {
  const { p } = await olderRelease();
  p.game.toastAction!.run();
  assert.equal(p.page.location.reloads, 1);
  assert.equal(p.page.location.search, '?join=ABCDE');
});

test('a host whose opponent has the older copy says that they should reload', async () => {
  const { host } = await olderRelease(),
    { reason } = host.awaiting!;
  assert.ok(reason.includes("Your opponent's copy of the game is older than yours. Ask them to reload"), reason);
});

test('changing the hazards or the mode takes back both players\' "ready", and leaving brings back your own hazards', async () => {
  for (const [me, [, sit]] of SEATS.entries()) {
    const { p, r, them } = await sit(),
      both = [p.game, them];
    const ready = () => both.map((g) => g.picks.map((x) => !!x.ready));
    /** Here with the button. There as if it had one: both would save the choice in this one page's memory. */
    const pickHazards = (g: Game | FakeGame, level: HazardLevel) => {
      g.setArena({ ...g.arena, hazards: level }, { fromNet: g === them });
      if (g === them) g.online!.settingChanged('arena');
    };
    for (const [changes, waits, seat, level] of [
      [p.game, them, 1 - me, 'high'],
      [them, p.game, me, 'low'],
    ] as const) {
      for (const change of [
        () => pickHazards(changes, level),
        () => changes.setMode(changes.mode === 'duel' ? 'gauntlet' : 'duel'),
      ]) {
        waits.online!.setReady();
        r.settle();
        assert.deepEqual(ready(), [
          [!seat, !!seat],
          [!seat, !!seat],
        ]);
        change();
        r.settle();
        assert.deepEqual(ready(), [
          [false, false],
          [false, false],
        ]);
      }
    }
    assert.deepEqual(
      both.map((g) => [g.arena.hazards, g.mode]),
      [
        ['low', 'duel'],
        ['low', 'duel'],
      ],
    );
    p.game.leaveOnline();
    assert.equal(p.game.arena.hazards, 'high', 'the last level picked here');
  }
});

test("a guest who picks other hazards doesn't take home the host's changing centre", async () => {
  const { p, r, them } = await joined();
  them.setArena({ ...them.arena, changing: true }, { fromNet: true }); // (as if by hand: they would save it in this one page's memory)
  them.online!.settingChanged('arena');
  r.settle();
  assert.equal(p.game.arena.changing, true);
  p.game.setArena({ hazards: 'high' });
  p.game.leaveOnline();
  assert.deepEqual([p.game.arena.hazards, !!p.game.arena.changing], ['high', false]);
});

/** A guest in a duel has closed the tab. Their browser keeps the page, to show again on Back: it has left the game too. */
async function guestClosedTab() {
  const m = await dueling(joined);
  m.p.leave(true);
  return m;
}

test('a guest whose tab closes is out of the online game at once, though the browser keeps the page for Back', async () => {
  const { p } = await guestClosedTab();
  assert.equal(p.game.online, null); // (a page kept for Back is frozen, and hears no answer)
  assert.equal(p.shows('menu'), true);
});

test('the host hears at once that the guest has closed the tab', async () => {
  const { r, them } = await guestClosedTab();
  r.settle();
  const { reason } = them.parted!;
  assert.ok(reason.includes('Your opponent left the game.'), reason);
});

test('the guest and the spectators hear at once that the host has closed the tab, and wait for it in case that was a reload', async () => {
  const { p, r } = await dueling(hosting),
    watcher = await browser();
  r.watch(watcher);
  r.settle();
  p.leave();
  r.settle();
  assert.deepEqual(
    [r.guest, watcher].map((g) => [g.online, g.joining]),
    [
      [null, 'TEST'],
      [null, 'TEST'],
    ],
  );
});

test("a spectator is told that it is the host's page that closed", async () => {
  const p = await openGame(),
    r: Room<FakeGame, FakeGame, Game> = await meet(await browser(), await browser());
  r.watch(p.game);
  r.settle();
  r.host.online!.close(true);
  r.settle();
  p.assertSays('online-status', "The host's page closed. If that was a reload, you will rejoin automatically.");
});

/** A guest who still reads a result, while the host's page reloaded and the guest joined again by themselves. */
async function backWhileReading(mode: 'duel' | 'melee') {
  const m = await joined(),
    { p, r } = m;
  r.host.myName = 'Ann';
  r.hostLink.token = r.guestLink.token = 'secret';
  r.host.setMode(mode);
  r.settle();
  r.ready();
  r.run(10);
  destroy(r.host, 1);
  r.runUntil(() => p.game.state === 'over', 'the result is up');
  const host = await browser();
  host.myName = 'Ann';
  r.reload(host);
  assert.equal(p.game.lobby.back?.closed, true);
  p.game.lobby.cancel(false);
  r.join(p.game);
  r.settle();
  return m;
}

test('a guest who is back while they read a result is told that it is the same host', async () => {
  const { p } = await backWhileReading('duel');
  p.assertSays('over', 'Ann is back, and is in the picker.');
});

test('a guest who reads the result of a melee goes on doing so when the host is back', async () => {
  const { p } = await backWhileReading('melee');
  assert.equal(p.game.mode, 'melee');
  p.assertSays('over', 'Ann wins!');
});

test('a page kept for Back during an offline match goes on with it', async () => {
  const p = await openGame(),
    [a, b] = p.game.config.ships;
  p.game.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
  p.leave(true);
  assert.equal(p.game.state, 'playing');
});

/** Which columns are marked as ready. */
const readyTags = (p: BareGame) =>
  [...p.html('id="players"').matchAll(/<[^>]*class="[^"]*\bready-tag\b[^>]*>/g)].map(([tag]) =>
    tag.includes('aria-hidden="false"'),
  );
/** Whether the host is ready, as its screen shows it, which the guest must see the same way. */
function isReady({ p, r }: Hosting): boolean {
  r.settle();
  assert.deepEqual(readyTags(p), [!!p.game.picks[0].ready, false]);
  assert.equal(!!r.guest.picks[0].ready, !!p.game.picks[0].ready, 'as the guest sees it');
  return readyTags(p)[0];
}
/** Hosting, with a melee picked. */
async function hostingMelee() {
  const m = await hosting();
  m.p.game.setMode('melee');
  m.r.settle();
  return m;
}
const fightButton = (p: BareGame) => words(p.html('id="btn-fight"'));

test('online no fire key says ready', async () => {
  const m = await hosting();
  for (const key of ['KeyF', 'Semicolon']) {
    m.p.press(key);
    assert.equal(isReady(m), false, key);
  }
  assert.equal(m.p.game.state, 'menu');
});

test('online the button says that Enter makes ready, and then that it takes that back', async () => {
  const { p } = await hosting();
  assert.equal(fightButton(p), 'Ready! (Enter)');
  p.press('Enter');
  assert.equal(fightButton(p), 'Not ready (Enter)');
});

for (const { how, melee, before, act } of [
  { how: 'a key that picks', melee: false, before: () => {}, act: (p: BareGame) => p.press('KeyS') },
  {
    how: 'a click on another ship',
    melee: false,
    before: () => {},
    act: (p: BareGame) => p.game.choose(0, p.game.config.ships[5].id),
  },
  {
    how: 'a click on the same ship',
    melee: false,
    before: (p: BareGame) => p.game.choose(0, p.game.config.ships[5].id),
    act: (p: BareGame) => p.game.choose(0, p.game.config.ships[5].id),
  },
  { how: 'Enter again', melee: true, before: () => {}, act: (p: BareGame) => p.press('Enter') },
  { how: 'the button again', melee: true, before: () => {}, act: (p: BareGame) => p.game.startMatch() },
  { how: 'a new team', melee: true, before: () => {}, act: (p: BareGame) => p.press('KeyD') },
  { how: 'a new budget', melee: true, before: (p: BareGame) => p.press('KeyW'), act: (p: BareGame) => p.press('KeyD') },
]) {
  test(`online Enter says ready, and ${how} takes it back, but no key that picks nothing does`, async () => {
    const m = await (melee ? hostingMelee() : hosting()),
      { p } = m;
    before(p);
    p.press('Enter');
    assert.equal(isReady(m), true);
    for (const key of ['KeyF', 'Semicolon', 'KeyG', 'Quote']) {
      p.press(key);
      assert.equal(isReady(m), true, key);
    }
    act(p);
    assert.equal(isReady(m), false);
    assert.equal(p.game.state, 'menu');
  });
}

test('saying ready and taking it back leaves the team as it was', async () => {
  const { p } = await hostingMelee(),
    { team } = p.game.picks[0];
  p.press('Enter');
  p.game.startMatch();
  assert.equal(p.game.picks[0].team, team);
});

/** A melee's host, ready, who then keeps a ship with either set of keys and goes up to the budget. */
async function keptWhileReady() {
  const m = await hostingMelee();
  m.p.press('Enter');
  const stayed = ['KeyF', 'Semicolon', 'KeyF', 'KeyW'].map((key) => {
    m.p.press(key);
    return isReady(m);
  });
  return { ...m, stayed };
}

test('online keeping a ship, which is only for the next draw, or going up to the budget leaves a "ready" as it is', async () => {
  const { p, stayed } = await keptWhileReady();
  assert.deepEqual(stayed, [true, true, true, true]);
  assert.deepEqual(
    p.game.picks.map((pick) => p.game.seating.keptOf(pick)),
    [[0], []],
  );
});

test("online the other player's ships are not ours to keep", async () => {
  const { p } = await keptWhileReady(),
    columns = p.html('id="players"').split('data-player="1"');
  assert.deepEqual(
    columns.map((html) => /class="[^"]*keep /.test(html)),
    [true, false],
    'no Keep on theirs',
  );
  p.game.seating.toggleKeep(1, 0);
  assert.deepEqual(p.game.seating.keptOf(p.game.picks[1]), []);
});

test("online the keys of a guest stay on their ships, as the budget is the host's", async () => {
  const { p, r } = await joined(),
    { game } = p;
  r.host.setMode('melee');
  r.settle();
  p.tick();
  for (const key of ['KeyW', 'KeyD']) p.press(key);
  assert.deepEqual([game.seating.teamRow(game.picks[1]), game.picks[1].budget], [1, 60]);
});

// A budget already at its limit changes nothing.
for (const [limit, step, key] of [
  ['maxBudget', 1, 'KeyD'],
  ['minBudget', -1, 'KeyA'],
] as const) {
  test(`online a key that can't take the budget past ${limit} leaves a "ready" as it is`, async () => {
    const m = await hostingMelee(),
      { p } = m,
      { game } = p;
    p.press('KeyW'); // to the budget
    while (game.picks[0].budget !== game.config.teams[limit]) game.seating.stepBudget(0, step);
    p.press('Enter');
    game.seating.stepBudget(0, step);
    p.press(key);
    assert.equal(isReady(m), true);
  });
}

/** A host who reads How to play in a pause. */
async function readingInPause() {
  const m = await dueling(hosting);
  m.p.press('Escape');
  m.r.run(20);
  m.p.game.openSidePage('howToPlay');
  return m;
}
/** The same once the guest has not been heard from for a while. */
async function guestSilentInPause() {
  const m = await readingInPause();
  alone(m.p, 3.5);
  m.p.game.online!.heard = performance.now() - 5000;
  m.p.tick();
  return m;
}

test('a pause with both there shows no wait over How to play', async () => {
  assert.equal((await readingInPause()).p.shows('net-wait'), false);
});

test('who reads How to play in a pause is told that the other has gone silent, and how long is left', async () => {
  const { p } = await guestSilentInPause(),
    waiting = p.text('net-wait');
  assert.equal(p.shows('how-to-play'), true);
  assert.ok(waiting.startsWith('Waiting for opponent'), waiting);
  assert.match(p.text('net-wait-left'), /^Ending in \d/);
});

/** Hold the status line's Leave for so many seconds. */
function holdingLeave(p: BareGame, seconds: number): void {
  p.game.holdButton('hangUp');
  p.game.holdOn(seconds);
  p.tick();
}
for (const [who, sit] of SEATS) {
  test(`in a fight, the ${who}'s Leave in the status line has to be held`, async () => {
    const { p } = await dueling<Hosting | Joined>(sit);
    assert.equal(p.text('btn-leave'), 'Leave (hold)');
  });
}

test("holding the status line's Leave through a fight ends the match", async () => {
  const { p } = await dueling(hosting);
  holdingLeave(p, 1.1);
  assert.equal(p.game.online, null);
});

test("letting go of the status line's Leave early stays in the match", async () => {
  const { p } = await dueling(hosting);
  holdingLeave(p, 0.4);
  p.game.releaseButton('hangUp');
  p.game.holdOn(1.1);
  assert.ok(p.game.online);
});

test("in a paused fight, holding the status line's Leave ends the match too", async () => {
  const { p } = await justPaused();
  holdingLeave(p, 1.1);
  assert.equal(p.game.online, null);
});

test('before the fight, Leave in the status line takes only a click', async () => {
  const { p } = await hosting();
  assert.equal(p.text('btn-leave'), 'Leave');
});

test('on the menu the online status is once, beside the mode tabs, in the place of the button to play online', async () => {
  const { p } = await hosting();
  assert.equal(p.all('id="net-info"').length, 1);
  assert.ok(p.html('id="menu"').includes('id="net-info"'));
  assert.equal(p.shows('btn-online'), false);
});

test('over the settings opened from the menu, the online status is still there', async () => {
  const { p } = await hosting();
  p.game.openSidePage('settings');
  assert.equal(p.all('id="net-info"').length, 1);
});

test('the menu does not explain how to start an online match', async () => {
  const { p } = await hosting();
  p.assertNeverSays('menu', 'press ready');
});

test('over How to play, stopping the wait is by the mouse, as Esc goes back, and by Esc once it is closed', async () => {
  const { p } = await guestSilentInPause();
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold)');
  p.press('Escape');
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
});

/** A host's duel that has stood still for this long. The guest is still heard from. */
async function stalled(seconds: number) {
  const m = await dueling(hosting);
  alone(m.p, seconds);
  return m;
}
/** The guest was last heard from this long ago. */
function silentFor(p: BareGame, seconds: number): void {
  p.game.online!.heard = performance.now() - seconds * 1000;
  p.tick();
}
/** A host who has not heard from the guest for five seconds: the end is being counted down. */
async function endingSoon() {
  const m = await stalled(3.5);
  silentFor(m.p, 5);
  return m;
}
/** The same with Esc held for a moment. */
async function holdingEsc() {
  const m = await endingSoon();
  m.p.down('Escape');
  alone(m.p, 0.4);
  return m;
}
/** The same once Esc has been held long enough to stop the wait. */
async function stoppedWaiting() {
  const m = await endingSoon();
  m.p.down('Escape');
  alone(m.p, 1.1);
  return m;
}

test('a match whose guest has gone silent says that it waits, but a hiccup is not read out', async () => {
  const { p } = await stalled(1.5);
  assert.equal(p.text('net-wait'), 'Waiting for opponent...');
  p.assertNeverSays('announcer', 'Waiting');
});

// (A guest who switched tab, say.)
test('a stall that lasts, with the guest still heard from, offers to stop waiting but counts nothing down', async () => {
  const { p } = await stalled(3.5);
  assert.equal(p.shows('btn-stop-waiting'), true);
  assert.equal(p.shows('net-wait-left'), false);
});

test('a stall that lasts is read out', async () => {
  assert.equal((await stalled(3.5)).p.text('announcer'), 'Waiting for opponent...');
});

test("a guest who is not heard from is counted down on the host's screen", async () => {
  const { p } = await stalled(3.5);
  silentFor(p, 4.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 6');
  silentFor(p, 7.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 3');
});

test('a screen reader hears that the match ends if the silence lasts', async () => {
  const { p } = await stalled(3.5);
  silentFor(p, 4.5);
  assert.equal(p.text('announcer'), 'Waiting for opponent...The match ends if this takes too long.');
});

test('while the end is counted down, the button says that holding Esc stops the wait', async () => {
  assert.equal((await endingSoon()).p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
});

test('Esc held fills the button, and is not taken for a tap yet', async () => {
  const { p } = await holdingEsc();
  assert.match(p.html('id="btn-stop-waiting"'), /linear-gradient/);
  assert.equal(p.game.waitMenu, false);
});

test('a tap of Esc opens the box to leave from, and another closes it, without stopping the wait', async () => {
  const { p } = await holdingEsc();
  p.up('Escape');
  alone(p, 0.1);
  assert.equal(p.game.waitMenu, true);
  p.press('Escape');
  alone(p, 0.1);
  assert.equal(p.game.waitMenu, false);
});

test("a hold of Esc that the guest's return cuts short does nothing", async () => {
  const { p } = await holdingEsc(),
    { pace } = p.game.online!;
  pace.stalled = 0;
  p.tick();
  pace.stalled = 5;
  alone(p, 1.5);
  p.up('Escape');
  alone(p, 0.1);
  assert.deepEqual([p.game.waitMenu, p.game.state], [false, 'playing']);
});

test("holding Esc stops the wait, and the host's room stays open", async () => {
  const { p } = await stoppedWaiting(),
    status = p.text('online-status');
  assert.ok(status.startsWith('You stopped waiting for your opponent. Your room is still open'), status);
});

test('Esc still held after the wait was stopped leaves the room as it is', async () => {
  const { p } = await stoppedWaiting();
  alone(p, 1.5);
  p.up('Escape');
  p.tick();
  assert.equal(p.shows('room-code'), true);
  assert.equal(p.shows('net-wait'), false);
});

test('the guest is told that the host stopped waiting for them', async () => {
  const { r } = await stoppedWaiting();
  r.settle();
  const { reason } = r.guest.parted!;
  assert.ok(reason.includes('The host stopped waiting for you.'), reason);
});

const STILL_OPEN = 'Your opponent left the game. Your room is still open.';
/** A host's duel that the guest has left. */
async function guestGone() {
  const m = await dueling(hosting);
  m.r.guest.leaveOnline();
  m.r.settle();
  return m;
}
/** What the host hears of the server that matches players up. */
const broker = (p: BareGame, state: 'lost' | 'back' | 'gone') => {
  p.game.lobby.brokerChanged(p.game.lobby.pending!, state);
};
/** The same once the host has moved on to wait for the next guest, who then came, played, and left during a pause. */
async function nextGuestLeftInPause() {
  const m = await guestGone(),
    { p, r } = m;
  alone(p, 1.1);
  p.press('Enter');
  r.join(await browser());
  r.settleTo(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is there');
  r.ready();
  r.run(5);
  pressed(p, r, 'Escape');
  const held = () => p.game.sound['paused'],
    inPause = held();
  r.guest.leaveOnline();
  r.settle();
  return { ...m, inPause, afterwards: held() };
}

test('when the guest leaves, the host reads that the room is still open', async () => {
  (await guestGone()).p.assertSays('stopped', STILL_OPEN);
});

test('that screen says when nobody can join just now, and when they can again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await guestGone();
  broker(p, 'lost');
  p.assertSays(
    'stopped',
    'Your opponent left the game. Lost touch with the matchmaking server, so nobody can join right now.',
  );
  broker(p, 'back');
  p.assertSays('stopped', STILL_OPEN);
});

test('after the matchmaking server was lost and found again, Enter moves the host on to wait for the next guest', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await guestGone();
  broker(p, 'lost');
  broker(p, 'back');
  alone(p, 1.1);
  p.press('Enter');
  assert.equal(p.text('online-status'), 'Waiting for your opponent to join...');
  assert.equal(p.text('room-code'), 'TEST');
});

test("the fight stays on the host's screen, standing still, whatever keys were meant for something else", async () => {
  const { p } = await guestGone(),
    then = p.game.world!.time;
  p.down('Enter'); // as the box came up
  p.up('Enter');
  p.press('Escape');
  alone(p, 1.1);
  assert.equal(p.shows('stopped'), true);
  assert.equal(p.game.world!.time, then);
});

test('Enter then moves the host on to wait for the next guest, with the same code', async () => {
  const { p } = await guestGone();
  alone(p, 1.1);
  p.press('Enter');
  p.assertSays('online-status', 'waiting for someone to join with the same code');
  assert.equal(p.text('room-code'), 'TEST');
});

// A pause holds the sound. This has to end it without a frame played, or a hidden host would not hear the next one join.
test('a guest who leaves during a pause frees the sound at once', async () => {
  const { p, inPause, afterwards } = await nextGuestLeftInPause();
  p.assertSays('stopped', 'Your room is still open.');
  assert.deepEqual([inPause, afterwards], [true, false]);
});

test('once the room code dies, the host reads that it has stopped working, and can only go to the menu', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await nextGuestLeftInPause();
  broker(p, 'gone');
  p.assertSays('stopped', 'Your opponent left the game. Your room code has stopped working.');
  assert.deepEqual(p.buttons('stopped'), ['Back to menu (Enter)']);
});

/** A duel that the host has won, on the guest's screen. */
async function lostAsGuest() {
  const m = await dueling(joined);
  hostWins(m.r);
  return m;
}
/** The same once the host has left. */
async function hostLeftResult() {
  const m = await lostAsGuest();
  m.r.host.leaveOnline();
  m.r.settle();
  return m;
}

test('both sides of an online duel keep the same score', async () => {
  const { p, r } = await lostAsGuest();
  assert.deepEqual(
    [r.host.tally.wins, p.game.tally.wins],
    [
      [1, 0],
      [1, 0],
    ],
  );
});

test('a host who leaves starts the score over for whoever plays there next', async () => {
  const { r } = await lostAsGuest();
  r.host.leaveOnline();
  assert.deepEqual(r.host.tally.wins, []);
});

test("when the host leaves, the result stays on the guest's screen, and says that they left", async () => {
  const { p } = await hostLeftResult();
  p.assertSays('over', 'Your opponent left the game.');
  p.assertSays('over', 'You lose');
});

test('that result offers only the menu, with nothing left of the connection', async () => {
  const { p } = await hostLeftResult();
  assert.deepEqual(p.buttons('over'), ['Back to menu (Enter)']);
  assert.equal(p.shows('net-info'), false);
});

test('a guest moves on from that result to the menu', async () => {
  const { p } = await hostLeftResult();
  p.game.leaveParted();
  assert.equal(p.shows('menu'), true);
  assert.equal(p.game.online, null);
});

/** A host's duel that paused as the guest switched away. */
async function theySwitchedAway() {
  const m = await dueling(hosting);
  m.them.hide();
  m.r.settle();
  m.p.tickUntil(() => m.p.game.onlinePaused, 30);
  return m;
}

test('a player who switches away pauses the match, and the other is told why', async () => {
  (await theySwitchedAway()).p.assertSays('pause', 'Your opponent switched away. You can go on once they are back.');
});

test('nobody can resume while the other player is away', async () => {
  const { p } = await theySwitchedAway();
  assert.match(p.html('id="btn-resume"'), /^<button[^>]* disabled/);
  alone(p, 3);
  for (const key of ['Enter', 'Escape']) p.press(key);
  assert.equal(p.game.online!.hostTicks!.request, null);
});

// The waiting notice takes the place of the pause's own words.
test('a long wait for who switched away still says why Resume is off, and it is read out once', async () => {
  const { p } = await theySwitchedAway();
  alone(p, 3);
  p.assertSays('net-wait', 'Your opponent switched away', 'You can go on once they are back.');
  assert.equal(p.text('announcer').match(/switched away/g)?.length, 1);
});

test('once they are back, either player can resume', async () => {
  const { p, r, them } = await theySwitchedAway();
  them.hide(false);
  r.run(30);
  p.assertSays('pause', 'Your opponent switched away, so the game is paused. Either of you can resume.');
  p.game.resume();
  r.run(20);
  assert.deepEqual([p.game.onlinePaused, r.guest.onlinePaused], [false, false]);
});

test('a player who is lost as well as away is not said to leave the game free to resume', async () => {
  const { p } = await theySwitchedAway();
  alone(p, 3);
  Object.assign(p.game.online!, { seat: seatHeld('gone'), away: [false, false] });
  p.game.render();
  p.assertSays('announcer', 'Your opponent lost connection.');
  p.assertNeverSays('announcer', 'can resume');
});

test('a player who comes back after switching away reads that the game is paused for that', async () => {
  const { p, r } = await dueling(joined);
  p.hide();
  r.run(20);
  p.hide(false);
  r.run(30);
  p.assertSays('pause', 'You switched away, so the game is paused. Either of you can resume.');
});

/** A guest's duel that has stood still for a moment. */
async function waitingAsGuest() {
  const m = await dueling(joined);
  alone(m.p, 1.5);
  return m;
}
/** The same with the box to leave from open. */
async function leaveBox() {
  const m = await waitingAsGuest();
  m.p.press('Escape');
  return m;
}

test('a match that stands still says that it waits', async () => {
  assert.equal((await waitingAsGuest()).p.text('net-wait'), 'Waiting for opponent...');
});

test('Esc opens a box to leave from while the match stands still', async () => {
  const { p } = await leaveBox();
  assert.deepEqual(p.buttons('net-wait'), ['Keep waiting (Esc)', 'Leave online game']);
  p.assertSays('announcer', 'Keep waiting, or leave the online game?');
});

test('Esc closes that box, and opens it again', async () => {
  const { p } = await leaveBox();
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), false);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), true);
});

test('the box closes by itself once the match goes on, and Esc has paused nothing', async () => {
  const { p, r } = await leaveBox();
  r.runUntil(() => !p.shows('btn-wait-leave'), 'the match goes on');
  assert.deepEqual([p.game.onlinePaused, p.game.online!.hostTicks!.request], [false, null]);
});

test('after the box has closed by itself, Esc opens it again the next time the match stands still', async () => {
  const { p, r } = await leaveBox();
  r.runUntil(() => !p.shows('btn-wait-leave'), 'the match goes on');
  alone(p, 1.5);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), true);
});

test('the keys pick "Leave online game" in that box, which goes to the menu', async () => {
  const { p } = await leaveBox();
  p.press('KeyS');
  p.press('Enter');
  assert.equal(p.shows('menu'), true);
  assert.equal(p.game.online, null);
});

/** A guest reads the result while the host is back in the picker. */
async function hostBackInPicker() {
  const m = await lostAsGuest();
  m.r.host.showMenu();
  m.r.settle();
  return m;
}
/** The same once the host, while this player looked elsewhere, has picked the gauntlet and is ready. `seen`: the tab's title then. */
async function hostChangedMatch() {
  const m = await hostBackInPicker(),
    { document } = m.p.page,
    { title } = document;
  m.p.hide();
  m.r.settle();
  m.r.host.setMode('gauntlet');
  m.r.host.online!.setReady();
  m.r.settle();
  const seen = document.title;
  m.p.hide(false);
  return { ...m, title, seen };
}

test('a result says when the other player is back in the picker, and still offers a rematch', async () => {
  const { p } = await hostBackInPicker();
  p.assertSays('over', 'Your opponent is back in the picker.');
  assert.deepEqual(p.buttons('over'), ['Rematch (Enter)', 'Change ships (Esc)']);
});

test('the tab of a player who looks elsewhere says that the other is ready, until they look', async () => {
  const { p, title, seen } = await hostChangedMatch();
  assert.equal(seen, 'Your partner is ready');
  assert.equal(p.page.document.title, title);
});

test('once the other player has changed the next match, the result offers no rematch, only the picker', async () => {
  const { p } = await hostChangedMatch();
  p.assertSays('over', 'has changed the next match');
  assert.deepEqual(p.buttons('over'), ['To the picker (Enter)']);
});

test('Enter then goes to the picker of the new match, where only the other one is ready', async () => {
  const { p } = await hostChangedMatch();
  p.press('Enter');
  assert.equal(p.game.mode, 'gauntlet');
  assert.deepEqual(
    p.game.picks.map((x) => !!x.ready),
    [true, false],
  );
});

test('the picker says that the other player has switched away', async () => {
  const { p, r } = await hosting();
  p.assertSays('players', 'Player 2 (online)');
  r.guest.hide();
  r.settle();
  p.assertSays('players', 'Player 2 (online, switched away)');
});

test('the tab of a host who looks elsewhere says that someone joined, until the host looks or they leave', async () => {
  const p = await openGame(),
    { document } = p.page,
    { title } = document;
  p.hide();
  const r = await meet(p.game, await browser());
  assert.equal(document.title, 'Opponent joined!');
  p.hide(false);
  assert.equal(document.title, title);
  r.guest.leaveOnline();
  r.settle();
  p.hide();
  r.join(await browser());
  r.settle();
  assert.equal(document.title, 'Opponent joined!');
  r.guest.leaveOnline();
  r.settle();
  assert.equal(document.title, title);
});

test('a host who watches a replay of the match still sends the guest its last ticks, so that it can play to the end', async () => {
  const { p, r, them } = await dueling(hosting),
    { game } = p;
  // The host's word on the last ticks is lost on the way: it has the ending, and the guest is held up short of it.
  r.hostLink.loses = (m) => m.type === 'ticks';
  game.world!.ships[1].alive = false;
  game.world!.endTimer = 5.5 * game.world!.dt;
  r.runUntil(() => game.state === 'over', "the host's match is over");
  r.run(5);
  assert.equal(them.state, 'playing');
  p.press('KeyR');
  game.rewatch.pause();
  assert.ok(game.rewatch.replay);
  r.hostLink.loses = () => false;
  r.runUntil(() => them.state === 'over', "the guest's too");
  assert.deepEqual(
    them.world!.ships.map((s) => s.alive),
    [true, false],
  );
});

test('losing the focus pauses nothing online', async () => {
  const { p, r } = await dueling(joined);
  p.blur();
  r.run(30);
  assert.equal(p.game.onlinePaused, false);
});

for (const [me, [seat, sit]] of SEATS.entries()) {
  const who = `the ${seat}`;
  /** A duel that the host has won. */
  const result = async () => {
    const m = await dueling<Hosting | Joined>(sit);
    hostWins(m.r);
    return m;
  };
  const ready = (r: Duel) => r.all((g) => g.picks.map((x) => !!x.ready));
  /** The same once this player has asked for a rematch. */
  const asked = async () => {
    const m = await result();
    m.p.press('Enter');
    m.r.settle();
    return m;
  };
  /** The same once the other one has. */
  const theyAsked = async () => {
    const m = await result();
    m.them.online!.setReady();
    m.r.settle();
    return m;
  };

  test(`${who} who asks for a rematch is told that the other one is waited for`, async () => {
    (await asked()).p.assertSays('over', 'Waiting for your opponent...');
  });

  test(`a "ready" of ${who} outlasts the other one going to look at the ships, and shows on both screens`, async () => {
    const { p, r, them } = await asked();
    them.showMenu();
    r.settle();
    assert.deepEqual(ready(r), [
      [!me, !!me],
      [!me, !!me],
    ]);
    them.online!.setReady();
    r.run(5);
    assert.equal(p.game.state, 'playing');
  });

  test(`${who} is told when the other one wants a rematch`, async () => {
    (await theyAsked()).p.assertSays('over', 'Your opponent wants a rematch.');
  });

  test(`a screen reader tells ${who} when the other one wants a rematch`, async () => {
    (await theyAsked()).p.assertSays('announcer', 'Your opponent wants a rematch.');
  });

  test(`a "ready" outlasts ${who} going back to the picker`, async () => {
    const { p, r, them } = await theyAsked();
    p.game.showMenu();
    r.settle();
    assert.deepEqual(ready(r), [
      [!!me, !me],
      [!!me, !me],
    ]);
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.game.state, them.state], ['playing', 'playing']);
  });
}

for (const [who, sit] of SEATS) {
  /** The highlights of a duel online that player 2 has lost by flying into the planet are on this player's screen. */
  const highlights = async () => {
    const m = await dueling<Hosting | Joined>(sit),
      { r, p } = m;
    delete (p.game as Partial<Game>).showHighlights; // (as for players: integration/support/bare-game.ts does without)
    for (const { world } of [r.host, r.guest]) {
      const w = world!,
        step = w.step.bind(w),
        [, s] = w.ships;
      w.step = (...keys) => {
        if (w.time > 1 && s.alive) {
          // (on the same step of both, or they would not agree on how it ended)
          Object.assign(s, { shield: 0, invuln: 0 });
          w.damageShip(s, 999, s.x, s.y, { what: 'centralBody', speed: 9999 });
        }
        step(...keys);
      };
    }
    for (let i = 0; i < 600 && !p.shows('highlights'); i++) r.run(1);
    assert.ok(p.shows('highlights'));
    return m;
  };

  test(`${who} watching the highlights is told that the other one wants a rematch`, async () => {
    const { p, r, them } = await highlights();
    them.online!.setReady();
    r.settle();
    p.assertSays('highlights', 'Your opponent wants a rematch.');
  });

  test(`Enter takes ${who} from the highlights to the result, and only then to a rematch`, async () => {
    const { p, r, them } = await highlights();
    them.online!.setReady();
    r.settle();
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.shows('over'), p.game.state], [true, 'over']);
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.game.state, p.game.rewatch.reel, them.state], ['playing', null, 'playing']);
  });

  test(`the highlights of ${who} play on when the other one leaves, and the result follows`, async () => {
    const { p } = await highlights();
    p.game.stayBehind('They left.');
    p.assertSays('highlights', 'They left.');
    p.tickUntil(() => p.shows('over'), 900);
    p.assertSays('over', 'They left.');
  });
}

/** A result, after which the guest turns out to have come back with another release: they can't play another match. The host's is the older one. */
async function mixedReleases(sit: () => Promise<Hosting | Joined>) {
  const m = await dueling<Hosting | Joined>(sit);
  hostWins(m.r);
  for (const [at, g] of [m.r.host, m.r.guest].entries()) {
    g.release = { id: `built at ${at}`, at };
    g.online!.mixed = { id: 'other', at: 1 - at };
  }
  return m;
}
/** The guest's screen once they have asked for a rematch. */
async function newerGuest() {
  const m = await mixedReleases(joined);
  m.p.press('Enter');
  m.r.settle();
  return m;
}

test('a host whose release turns out to be the older one keeps the result, and is offered a reload', async () => {
  const { p, r } = await mixedReleases(hosting);
  r.guest.online!.setReady();
  r.settle();
  p.assertSays('over', "Your copy of the game is older than your opponent's.");
  assert.deepEqual(p.buttons('over'), ['Reload', 'Back to menu (Enter)', 'Watch replay (R)']);
});

test('a guest on the newer release keeps the result, and is offered to join again', async () => {
  const { p } = await newerGuest();
  p.assertSays('over', "The host's copy of the game is older than yours.");
  p.assertNeverSays('over', 'automatically');
  assert.deepEqual(p.buttons('over'), ['Join again (Enter)', 'Back to menu (Esc)']);
});

test('a guest who joins again then is told that it will happen by itself', async () => {
  const { p } = await newerGuest();
  alone(p, 1.1);
  p.press('Enter');
  p.assertSays('online-status', 'You will rejoin automatically');
});

// Broken or hostile worlds, and matches too big or slow to play: the player leaves, and the page goes on.

/** The page is back in the menu, says so, and still runs. */
function leftUsable(p: BareGame): void {
  p.tick(3);
  assert.equal(p.game.state, 'menu');
  assert.match(p.text('toast'), /Something went wrong in the online game/);
  assert.equal(p.game.online, null);
}
/** A world with nothing in it but ships that are empty: enough for the checks on what arrives. */
const hollow = (p: BareGame, projectiles: unknown[] = []) => ({
  ships: p.game.world!.ships.map((x) => ({ id: x.id, player: x.player, side: x.side })),
  projectiles,
  drones: [],
  asteroids: [],
  wells: [],
  zones: [],
  walls: [],
  hazards: [],
  powerUps: [],
  asteroidRespawnTimers: [],
  orphans: [],
  winner: null,
});

for (const [what, world] of [
  ['a broken world', () => ({})],
  ['a world that turns out to be broken halfway through loading', (p: BareGame) => hollow(p, [null])],
] as const) {
  test(`a guest sent ${what} leaves the match and can go on using the page`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { p } = await dueling(joined),
      o = p.game.online!;
    o.hostTicks!.awaitingSnapshot = true;
    o.receive({ type: 'snap', n: o.hostTicks!.tick, s: world(p), p: false });
    leftUsable(p);
  });
}

test('an ending that cannot be shown leaves the page usable', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined),
    { game } = p,
    o = game.online!;
  game.showResult = () => {
    throw new Error('no such ship');
  };
  o.final = { n: o.hostTicks!.tick, s: saveWorld(game.world!) };
  game.tick(0.001); // reached from a step, not from a message
  leftUsable(p);
});

test('a match whose every step takes a second ends after a few', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined),
    hostTicks = p.game.online!.hostTicks!;
  let steps = 0;
  hostTicks.advance = () => {
    steps++;
    wait(1000);
    return true;
  };
  p.game.tick(0.25);
  assert.ok(steps < 5, `${steps} steps`);
  leftUsable(p);
});

test('a match with far too much in its world ends with a message, not a frozen page', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p, r } = await dueling(hosting);
  p.game.world!.theme.asteroidCount = 1e9; // as many rocks as a host's tweaks could ask for
  r.run(5);
  leftUsable(p);
  assert.match(r.guest.parted!.reason, /Your opponent left the game/);
});

test('a player whose own config asks for too much for an online game leaves it with a message, and still has it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const p = await openGame(),
    { game } = p;
  game.config.game.asteroids.count = [1100, 1100]; // more than the config checks let in
  game.showMenu();
  game.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as Channel, 0, 'TEST');
  p.tick();
  leftUsable(p);
  assert.ok(game.world!.bodies() > 1000);
});

/** A host's duel where a spectator has sent messages without end. `theirs`: their end of the connection. */
async function floodedBySpectator() {
  const m = await dueling(hosting),
    watcher = await browser(),
    link = m.r.watch(watcher),
    theirs = link.other as RoomLink;
  m.r.run(5);
  for (let i = 0; i < 200; i++) link.send({ type: 'resync' });
  m.r.settle();
  return { ...m, watcher, theirs };
}

test('a spectator who sends messages without end is hung up on, and the players play on', async () => {
  const { p, watcher } = await floodedBySpectator();
  assert.equal(p.game.online!.spectators.length, 0);
  assert.ok(watcher.parted!.reason.includes('The host left'), watcher.parted!.reason);
  assert.equal(p.game.state, 'playing');
});

test('the line to who was hung up on closes once the goodbye has had time to arrive', async () => {
  const { theirs } = await floodedBySpectator();
  assert.equal(theirs.closed, false);
  wait(1000);
  assert.equal(theirs.closed, true);
});

test('a player who sends messages without end ends the match', async () => {
  const { p, r } = await dueling(hosting);
  for (let i = 0; i < 200; i++) r.guestLink.send({ type: 'resync' });
  r.settle();
  p.assertSays('toast', "Your opponent's game sent far too many messages");
  assert.equal(p.game.state, 'menu');
});

test('a spectator sent the picker many times at once draws it twice: the first, and the newest', async () => {
  const p = await openGame(),
    { game } = p,
    r = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  r.watch(game);
  r.settle();
  wait(200);
  const o = game.online!,
    show = mock.method(o, 'showView');
  const ships = game.config.ships.slice(0, 7).map((s) => s.id),
    pick = (i: number) => ({ ship: ships[i % 7], ready: false });
  for (let i = 0; i < 100; i++)
    o.receive({
      type: 'view',
      mode: 'gauntlet',
      arena: { hazards: 'normal', rule: null },
      menu: true,
      picks: [pick(i), pick(i)],
    });
  wait(200);
  assert.deepEqual([show.mock.callCount(), game.picks[0].ship], [2, ships[99 % 7]]);
});

test("the online status line and the match's stats note the ping and the input delay", async () => {
  const { p, r } = await hosting(),
    { game } = p;
  r.pass(2);
  r.ready();
  r.play(3, 60, 0.01);
  assert.match(p.text('net-info'), / 33 ms ping · 50 ms delay/); // (two frames, there and back)
  const { pings, delays, resyncs } = game.matchStats!.net!;
  assert.deepEqual([Math.round(pings[0]), Math.round(delays[0]), resyncs], [33, 50, 0]);
});

/** A link to someone who never answers. */
const silent = (sent: object[] = []) =>
  ({
    send: (m: object) => {
      sent.push(m);
    },
    close() {},
  }) as unknown as NetLink;

test('online, a screen reader hears the room code, how joining goes and what the opponent does', async () => {
  const p = await openGame(),
    k = p.game,
    heard = (what: string) => assert.ok(p.text('announcer').includes(what), `${what}\nin: ${p.text('announcer')}`);
  k.lobby.show();
  k.lobby.setStatus('No game with that code.', true);
  heard('No game with that code.');
  k.lobby.code = 'QXZT';
  k.render();
  heard('Your room code: QXZT');
  k.connectOnline(silent(), 0, 'QXZT');

  // The opponent scrolls through the ships, picks one, and looks elsewhere.
  const theirs = (ship: number, ready: boolean, away = false) => {
    Object.assign(k.picks[1], { ship: k.config.ships[ship].id, ready });
    k.online!.away[1] = away;
    k.render();
  };
  for (const ship of [1, 2]) {
    theirs(ship, false);
    heard('Player 2: choosing.');
  }
  theirs(3, true);
  heard(`Player 2: ${k.config.ships[3].name}, ready.`);
  theirs(3, false, true);
  heard('Player 2: choosing, switched away.');

  // They leave in the middle of the fight.
  k.parted = { reason: 'Your opponent left the game.' };
  k.setOverlay('stopped');
  heard('Match ended. Your opponent left the game.');
  k.leaveOnline({ reason: 'Someone left.' });
  heard('Someone left.');
});

test('a spectator hears who switched away, and that only they leave if it lasts', async () => {
  const p = await openGame(),
    k = p.game;
  k.connectOnline(silent(), 0, 'QXZT');
  const o = k.online!;
  const said = (watching: boolean) => {
    // A match that has stood still for a while, paused by player 1, with player 2 looking elsewhere.
    for (const [name, value] of Object.entries({
      watching,
      longStalled: true,
      givesUpIn: 5,
      hostTicks: { pausedBy: 0, watching: true },
    }))
      Object.defineProperty(o, name, { value, configurable: true });
    for (const [name, value] of Object.entries({ onlinePaused: true, netWaiting: () => true, spectating: watching }))
      Object.defineProperty(k, name, { value, configurable: true });
    o.away = [false, true];
    k.setOverlay(null);
    return p.text('announcer');
  };
  const spectator = said(true);
  assert.match(spectator, /Player 1 paused the game\./);
  assert.match(spectator, /Player 2 switched away/);
  assert.ok(spectator.includes('You leave the game if this takes too long.'), spectator);
  const player = said(false);
  assert.equal(player.match(/switched away/g)!.length, 1);
  assert.ok(player.includes('The match ends if this takes too long.'), player);
});

test('someone who opens How to play is not ready any more, and it closes as a match starts, not before', async () => {
  const p = await openGame(),
    k = p.game,
    sent: object[] = [];
  k.connectOnline(silent(sent), 0, 'TEST');
  k.picks[0].ready = true;
  k.render();
  sent.length = 0;
  k.openSidePage('howToPlay');
  assert.equal(k.picks[0].ready, false);
  assert.ok(sent.length > 0, 'the other player is told');
  assert.match(p.text('how-to-play'), /either set/);
  // The host's new tweaks, or the other player leaving, go through this.
  k.showMenu();
  assert.ok(p.shows('how-to-play'));
  k.setOverlay(null);
  k.setOverlay('menu');
  assert.equal(p.shows('how-to-play'), false);
});

test("after a resync the guest draws the host's things as what they are, whatever had their ids", async () => {
  // No rocks, and shots that fly long enough.
  const tweaks: TweakFiles = {
    'config/game.json': { asteroids: { count: [0, 0] } },
    [TALON]: { primary: { lifetime: 3 } },
  };
  const { p, r, them } = await joined({ host: tweaks, guest: tweaks }),
    k = p.game,
    { views } = k.renderer;
  them.choose(0, 'talon_interceptor');
  r.ready();
  r.run(5);
  // The drift: the guest has rocks the host doesn't, with the ids that the host's next shots get.
  const w = k.world!,
    s = w.ships[1];
  k.setRendering(true);
  const rocks = [0, 1, 2].map((i) => w.spawnAsteroid({ x: s.x + 300 + i * 100, y: s.y, vx: 0, vy: 0, r: 40 }).id);
  w.loads++; // (so that what it shows of the match, src/online/foresight.ts, has them too)
  k.tick(1 / 60);
  const before = new Map(views);
  assert.ok(rocks.every((id) => before.has(id)));
  k.setRendering(false); // (what happens until the resync needs no drawing)
  const { held } = them;
  them.held = { ...held, primary: true };
  r.runUntil(() => k.online!.hostTicks!.resyncs > 0, 'the two are out of step');
  them.held = held;
  k.setRendering(true);
  k.tick(1 / 60);
  const shots = k.shown!.projectiles.filter((shot) => rocks.includes(shot.id));
  assert.ok(shots.length > 0);
  for (const shot of shots) assert.notEqual(views.get(shot.id), before.get(shot.id), 'not drawn as a rock');
  for (const ship of k.world!.ships) assert.equal(views.get(ship.id), before.get(ship.id), 'a ship keeps its look');
});

test('an online pause that lands in the middle of a frame leaves the ships clear and still', async () => {
  const { p } = await dueling(hosting),
    k = p.game,
    hostTicks = k.online!.hostTicks!,
    w = k.world!;
  k.setRendering(true);
  Object.assign(w.ships[0], { x: -600, y: 900, vx: 800, vy: 0 });
  Object.assign(w.ships[1], { x: 600, y: 900, vx: -800, vy: 0 });
  // The ships have jumped, and the one frame before the pause isn't enough for the camera to follow.
  k.renderer.updateCamera(w, 0, true);
  k.acc = 0;
  hostTicks.request = 'pause';
  hostTicks.guests[0].pauseFrom = hostTicks.tick + 12;
  const at = () => w.ships.map((s) => k.renderer.shipView(s.id)!.obj.position.x),
    frame = 10 * w.dt; // the pause takes effect two steps into the second one
  k.tick(frame);
  assert.equal(hostTicks.paused, false);
  k.tick(frame);
  assert.equal(hostTicks.paused, true);
  const spots = k.renderer.shipSpots(w),
    first = at();
  assert.equal(spots.length, 4); // each ship, and its mark
  for (const s of spots)
    assert.ok(
      p.html('class="veil').includes(`at ${Math.round(s.x)}px ${Math.round(s.y)}px`),
      'the dimming has a hole at the ship',
    );
  for (let i = 0; i < 10; i++) {
    k.tick(1 / 90);
    assert.deepEqual(at(), first, 'the ships hold still');
  }
});

test('a guest whose page stood still for a moment plays what it missed at once', async () => {
  const {
    p: { game },
    r,
  } = await dueling(joined);
  r.run(30);
  const hostTicks = game.online!.hostTicks!;
  const loop = Object.assign(globalThis, { requestAnimationFrame: () => 0 });
  try {
    game.manual = false;
    game.frame(game.last + 1000 / 60);
    // (The host plays on, and its word waits for our page.)
    for (let i = 0; i < 30; i++) r.host.tick(1 / 60);
    r.settle();
    const { tick, backlog } = hostTicks;
    assert.ok(backlog >= 55, `${backlog}`);
    for (const ms of [500, 1000 / 60, 1000 / 60]) game.frame(game.last + ms);
    assert.ok(hostTicks.tick - tick >= 55, `${hostTicks.tick - tick} ticks in three frames`);
  } finally {
    Reflect.deleteProperty(loop, 'requestAnimationFrame');
  }
});

test("the guest's ship is drawn where its own keys have it, not where the host last said, and gliding there after a wrong guess", async () => {
  const { p, r, them } = await dueling(joined),
    k = p.game,
    { ahead, hostTicks } = k.online!;
  k.setRendering(true);
  let glided = 0;
  them.held = { ...them.held, thrust: true };
  r.play(0.5, 60, 0.05, () => {
    k.renderer.sync(ahead!.world, 0); // (as at a whole step)
    const drawn: { x: number; y: number }[] = [],
      { sync } = k.renderer;
    k.renderer.sync = function (this: typeof k.renderer, w, dt) {
      drawn.push(...w.ships.map((s) => ({ x: s.x, y: s.y })));
      sync.call(this, w, dt);
    };
    k.renderer.render(k.shown, 0, 0, 1, ahead!.drift);
    k.renderer.sync = sync;
    ahead!.world.ships.forEach((s, i) => {
      const d = ahead!.drift.get(s.id) ?? { x: 0, y: 0 };
      assert.ok(Math.hypot(drawn[i].x - s.x - d.x, drawn[i].y - s.y - d.y) < 1e-9);
      if (d.x || d.y) glided++;
    });
    assert.ok(ahead!.world.time > hostTicks!.world.time);
  });
  assert.ok(glided > 0);
  // But its replay is shown as it is.
  assert.equal(k.shown, ahead!.world);
  const { game, seats, options } = k.setup!,
    another = new Fight(game, seats, options);
  k.switchWorld(another);
  assert.equal(k.shown, another);
});

/** A guest who has paused their own duel, and seen nothing of the host since. `drawn` and `spots`: the worlds drawn, and where the ships were looked for. */
async function guestsOwnPause() {
  const { p, r } = await dueling(joined),
    k = p.game,
    { ahead, hostTicks } = k.online!,
    spots: unknown[] = [];
  k.renderer.shipSpots = (w) => {
    spots.push(w);
    return [];
  };
  const frames = (seconds: number) => r.play(seconds, 60, 0.1);
  const { render } = k.renderer,
    drawn = new Set<unknown>();
  k.renderer.render = function (this: typeof k.renderer, w, ...rest) {
    drawn.add(w);
    render.call(this, w, ...rest);
  };
  k.setRendering(true);
  frames(0.1);
  k.setRendering(false);
  frames(1);
  k.togglePause();
  frames(0.05);
  return { p, k, ahead: ahead!, hostTicks: hostTicks!, frames, drawn, spots };
}

test('a guest is shown the world that their own keys run ahead in', async () => {
  const { drawn, ahead } = await guestsOwnPause();
  assert.deepEqual([...drawn], [ahead.world]);
});

test("the guest's own pause brings up its screen at once, with the ships where the guest saw them", async () => {
  const { p, k, hostTicks, spots, ahead } = await guestsOwnPause();
  assert.ok(k.onlinePaused && !hostTicks.paused);
  p.assertSays('pause', 'You paused the game');
  assert.ok(spots.length > 0 && spots.every((w) => w === ahead.world));
});

test('a guest who goes on before the host has heard of the pause sees the ships flying', async () => {
  const { k, ahead, hostTicks, frames } = await guestsOwnPause();
  k.togglePause();
  frames(0.05);
  assert.ok(!k.onlinePaused);
  const { time } = ahead.world;
  frames(1);
  assert.ok(!hostTicks.paused && !k.onlinePaused);
  assert.ok(ahead.world.time > time + 0.8);
});

test("the guest's low-crew alarm goes by the host's word, like its crew bar", async () => {
  const { p, r } = await dueling(joined),
    k = p.game,
    { ahead } = k.online!,
    heard: number[][] = [];
  k.sound.update = (_w, _view, told) => {
    heard.push(told!.map((s) => s.crew));
  };
  ahead!.world.ships[1].crew = 1;
  k.tick(1 / 60);
  assert.deepEqual(
    heard.at(-1),
    k.world!.ships.map((s) => s.crew),
  );
  assert.ok(heard.at(-1)![1] > 1);
  r.settle();
});

test('a guest steers by touch from where it sees its ship', async () => {
  const { p } = await dueling(joined),
    k = p.game,
    { ahead } = k.online!;
  k.keys.touch[0] = { aim: radians(0.3), thrust: false };
  const off = () => k.touchAim(0, 1)?.off;
  const was = off();
  ahead!.world.ships[1].angle = turned(ahead!.world.ships[1].angle, radians(1));
  assert.notEqual(off(), was);
});

test('only the host is told how long its game waits with keys', async () => {
  for (const [me, told] of [
    [0, true],
    [1, false],
  ] as const) {
    const { p } = me ? await dueling(joined) : await dueling(hosting);
    assert.equal(/ms delay/.test(p.text('net-info')), told);
  }
});

for (const [me, who] of [
  [0, 'the host'],
  [1, 'the guest'],
  [SPECTATOR, 'a spectator'],
] as const) {
  /** An online duel that has just been started, on this screen, with the host's countdown of 3 s. */
  const started = async () => {
    const host = { 'config/campaign.json': { countdown: 3 } };
    const p = await openGame(),
      { game } = p; // (with none of its own: the host's counts)
    if (me === 0) game.config.campaign.countdown = 3;
    const r =
      me === 0
        ? await meet(game, await browser())
        : me === 1
          ? await meet(await browser(host), game)
          : await meet(await browser(host), await browser());
    if (me === SPECTATOR) {
      r.watch(game as Game & FakeGame);
      r.settle();
    }
    r.ready();
    const shown = () => (p.shows('countdown') ? p.text('countdown') : ''),
      times = () => r.all((g) => g.shown!.time);
    /** It counts down from here on: what it says, for how long the world stands still, and that the fight then goes on the same everywhere. */
    const assertCounted = () => {
      const before = Math.max(...times()),
        seen: string[] = [];
      let stood = 0;
      r.play(4.5, 60, 0.05, () => {
        const text = shown();
        if (text !== seen.at(-1)) seen.push(text);
        if (['3', '2', '1'].includes(text)) {
          stood++;
          assert.ok(game.shown!.time <= before + 0.2, `stands still at ${text}`);
        }
      });
      assert.deepEqual(
        seen.filter((text, i) => text || i > 0),
        ['3', '2', '1', 'Go!', ''],
      );
      assert.ok(Math.abs(stood / 60 - 3) < 0.25, `${stood / 60} s`); // (a guest begins a little later, and catches up)
      assert.ok(Math.min(...times()) > before + 0.5, 'then it goes on');
      assert.deepEqual(
        r.all((g) => g.online!.hostTicks!.resyncs),
        r.all(() => 0),
      );
    };
    return { r, shown, assertCounted };
  };
  /** The same once the countdown is over, and the fight paused. */
  const paused = async () => {
    const m = await started();
    m.r.run(240);
    m.r.host.togglePause();
    m.r.run(20);
    return m;
  };

  // (The first count and the one after a pause in one: each is seconds of play on every screen.)
  test(`an online fight counts down at its start, and again after a pause, on the screen of ${who}`, async () => {
    const { r, shown, assertCounted } = await started();
    assertCounted();
    r.host.togglePause();
    r.run(20);
    assert.ok(r.all((g) => g.onlinePaused).every(Boolean));
    assert.equal(shown(), '', 'not over the pause screen');
    r.host.togglePause();
    assertCounted();
  });

  test(`a pause half way through an online countdown starts it again, on the screen of ${who}`, async () => {
    const { r, assertCounted } = await paused();
    r.host.togglePause();
    r.run(120);
    r.guest.togglePause();
    r.run(20);
    r.guest.togglePause();
    assertCounted();
  });
}

test('someone who comes to watch while an online fight counts down sees the rest of it', async () => {
  const r = await meet(await browser({ 'config/campaign.json': { countdown: 3 } }), await browser());
  r.ready();
  r.run(90);
  const p = await openGame(),
    { game } = p;
  r.watch(game as Game & FakeGame);
  r.settle();
  r.run(1);
  assert.equal(p.text('countdown'), '2');
  assert.equal(p.all('data-launch="0"').length, 0, "out of nobody's ship");
  r.run(100);
  assert.deepEqual([p.text('countdown'), game.world!.time > 0, r.host.world!.time > 0], ['Go!', true, true]);
});

/** A room whose fights count down for 3 seconds, or `countdown`, in a duel that has just begun. */
async function countingDown(countdown = 3, files: TweakFiles = {}) {
  const r = await meet(await browser({ ...files, 'config/campaign.json': { countdown } }), await browser());
  r.settleTo(() => r.guest.online!.settled, 'the guest has the config');
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(1);
  return r;
}
/** Seconds since the last countdown started, as the start rings go by. */
const ringAge = (g: Game | FakeGame) => g.waited + g.shown!.time;

test("a guest who is back, and someone who comes to watch, have the start rings close in with everyone else's", async () => {
  const r = await countingDown();
  r.run(600);
  r.guestLink.drop();
  const guest = await browser();
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  r.run(30);
  r.host.togglePause();
  r.run(30);
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  r.run(10);
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['3', '3', '3'],
  );
  for (const age of r.all(ringAge)) assert.ok(age > 0.5 && age < 0.8, `${r.all(ringAge)}`);
  r.run(180);
  for (const age of r.all(ringAge)) assert.ok(age > 3.5 && age < 3.8, `${r.all(ringAge)}`);
});

test('no number of the countdown stays on screen while the match waits for a guest', async () => {
  for (const lost of [true, false]) {
    const r = await countingDown();
    r.run(70);
    assert.equal(r.host.countdown, '2');
    if (lost) r.guestLink.drop();
    else r.guestLink.loses = () => true;
    r.runUntil(() => r.host.netWaiting(), 'the host waits');
    assert.equal(r.host.countdown, '');
  }
});

test('an online replay leaves the countdowns out, and it lasts no longer than the config says', async () => {
  const r = await countingDown(3, { 'config/game.json': { physics: { timestep: 0.016 } } }); // (not a whole number of steps)
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['3', '3'],
  );
  r.run(250);
  r.host.togglePause();
  r.run(30);
  r.host.togglePause();
  r.run(250);
  for (const g of [r.host, r.guest]) {
    assert.ok(g.world!.time > 1);
    assert.equal(g.recording!.steps, Math.round(g.world!.time / g.world!.dt));
  }
});

test("a guest whose page stalls as the match goes on, and a spectator who takes the host's world anew, stand still through the countdown too", async () => {
  const r = await countingDown(),
    watcher = await browser();
  r.watch(watcher);
  r.settle();
  r.run(240);
  r.host.togglePause();
  r.run(20);
  const { time } = r.host.world!;
  let at = 0;
  r.play(
    1.6,
    60,
    0.05,
    () => {
      if (at === 7) r.host.togglePause(); // (as the guest's page has just stopped)
      if (at++ === 70) watcher.online!.hostTicks!.askForSnapshot();
      for (const g of r.all((x) => x)) assert.ok(g.shown!.time < time + 0.2, `at ${at}: ${g.shown!.time - time}`);
    },
    1,
    1,
    (when, player) => player === 1 && when < 0.6,
  );
  assert.equal(watcher.online!.hostTicks!.resyncs, 1);
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['2', '2', '2'],
  );
});

/** Hazards that the other player picks one by one. */
const THEIRS = { ...NORMAL_CUSTOM, centre: 'planet', platforms: 'two' } as const;
/** This browser has joined a host who then picks this arena. (What the host's browser remembers of it is taken away: they share one here.) */
async function joinedUnder(arena: Partial<Game['arena']>): Promise<Game> {
  const { p, r, them } = await joined();
  them.setArena(arena);
  p.page.localStorage.removeItem('starMelee.arena');
  r.settle();
  return p.game;
}

test("a player who changes only the hazards does not take over the other's special rule for later", async () => {
  const game = await joinedUnder({ rule: 'slippery' });
  game.setArena({ hazards: 'low' });
  assert.deepEqual(game.arena, { hazards: 'low', rule: 'slippery' });
  game.leaveOnline();
  assert.deepEqual(game.arena, { hazards: 'low', rule: null });
});

test("a player who changes only the rule does not take over the other's hazards for later", async () => {
  const game = await joinedUnder({ hazards: THEIRS });
  game.setArena({ rule: 'samples' });
  game.leaveOnline();
  assert.deepEqual([game.arena, game.customHazards], [{ hazards: 'normal', rule: 'samples' }, NORMAL_CUSTOM]);
});

test("of the other's custom hazards a player takes over only those they changed themselves", async () => {
  const game = await joinedUnder({ hazards: THEIRS });
  game.setArena({ hazards: { ...THEIRS, platforms: 'one' } });
  game.leaveOnline();
  assert.deepEqual(game.arena, { hazards: { ...NORMAL_CUSTOM, platforms: 'one' }, rule: null });
});

test('the options of a mode close when the host leaves', async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('gauntlet');
  const r = await meet(await browser(), game);
  game.showOptions(true);
  r.host.leaveOnline();
  r.settle();
  assert.deepEqual([game.mode, game.optionsOpen], ['gauntlet', false]);
});

test("the panel with the special rules closes when the host leaves and this player's own mode has none", async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('gauntlet');
  const r = await meet(await browser(), game);
  assert.equal(game.mode, 'duel');
  game.openSidePage('arena');
  r.host.leaveOnline();
  r.settle();
  assert.deepEqual([game.online, game.mode, p.shows('arena')], [null, 'gauntlet', false]);
});

for (const online of [false, true])
  test(`muted ${online ? 'online, where the bar of a replay is above the speaker, it always says so' : 'beside a replay, the speaker goes without the word where there is no room'}`, async () => {
    const { p } = online ? await dueling(hosting) : { p: await openGame() },
      { game } = p;
    if (!online) game.startMatch({ seed: 1 });
    destroy(game, 1);
    p.tickUntil(() => game.state === 'over', 400);
    game.rewatch.watch();
    p.tickUntil(() => p.shows('replay'), 600);
    game.sound.muteKey();
    game.render();
    assert.equal(p.text('sound-toggle'), 'Muted');
    assert.equal(p.html('id="sound-toggle"').includes('min-[800px]:max-[1279px]:sr-only'), !online);
  });

/** The player of this browser plays by touch from now on. */
function byTouch({ game }: BareGame): void {
  game.touchUi = true;
  game.render();
}

for (const [seat, sit] of SEATS)
  test(`Android's Back pauses the duel for both, pressed by the ${seat}`, async () => {
    const { p, r, them } = await dueling<Hosting | Joined>(sit);
    byTouch(p);
    assert.ok(pressBack());
    r.run(30);
    assert.deepEqual([p.game.onlinePaused, them.onlinePaused], [true, true]);
  });

test("Android's Back opens the box to leave from while the match stands still, and closes it again", async () => {
  const { p } = await waitingAsGuest();
  byTouch(p);
  for (const open of [true, false]) {
    assert.ok(pressBack());
    p.tick();
    assert.equal(p.game.waitMenu, open);
  }
});

test("Android's Back opens that box too for a host who may stop waiting, which takes a held Esc", async () => {
  const { p } = await dueling(hosting);
  alone(p, 20);
  byTouch(p);
  assert.equal(p.game.online!.mayStopWaiting, true);
  assert.ok(pressBack());
  p.tick();
  assert.equal(p.game.waitMenu, true);
});

test("Android's Back leaves the game for a spectator", async () => {
  const { p } = await watchingLive();
  byTouch(p);
  assert.equal(pressBack(), false);
});
