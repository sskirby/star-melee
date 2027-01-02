// Online play as someone who watches sees it (screens.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { pressBack } from '../../unit/support/fakes/page.ts';
import { browser, meet } from '../../unit/src/online/room.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import { NORMAL_CUSTOM } from '../../src/sim/world/custom-hazards.ts';
import { byTouch } from './screens.set-up.ts';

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
  m.r.guest.goingOnline.leave();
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
  assert.ok(game.online!.fight.hostTicks!.tick > r.host.online!.fight.hostTicks!.tick - 30);
  assert.equal(game.online!.fight.hostTicks!.resyncs, 0);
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

/** Which of the mode tabs are greyed out, from left to right. */
const modeTabsGreyedOut = (p: BareGame) => p.all('data-mode').map((tab) => tab.includes('disabled=""'));

/** Fail unless a button in the element with this id is greyed out. */
const assertHasGreyedButton = (p: BareGame, id: string) => assert.match(p.html(`id="${id}"`), /<button[^>]* disabled/);

test('in the picker a spectator can still open the options of the mode, to see them', async () => {
  const { p, game } = await watchingPicker();
  game.showOptions(true);
  assert.ok(p.shows('btn-arena'));
  assert.deepEqual(modeTabsGreyedOut(p), [false, true]);
});

test('in the picker a spectator can change neither the mode nor the hazards', async () => {
  const { p, game, r } = await watchingPicker();
  p.assertNeverSays('mode-tabs', 'switches');
  game.showOptions(true);
  for (const id of ['mode-tabs', 'hazard-level', 'sides']) assertHasGreyedButton(p, id);
  game.openSidePage('arena');
  assertHasGreyedButton(p, 'arena-rules');
  p.press('KeyT');
  r.run(5);
  assert.deepEqual([game.mode, r.host.mode, r.guest.mode], ['duel', 'duel', 'duel']);
});

/** ...of a gauntlet. */
async function watchingGauntletPicker() {
  const m = await watchingPicker();
  m.r.host.setMode('gauntlet');
  m.r.settle();
  return m;
}

test("in the picker a spectator can't switch the gauntlet's run", async () => {
  const { p, game } = await watchingGauntletPicker();
  game.showOptions(true);
  assert.equal(p.html('id="run-switch"').match(/<button[^>]* disabled/g)?.length, 2);
});

test("a spectator's button of the leaderboard is only its cup, to leave room for the button of a free seat", async () => {
  const { p } = await watchingGauntletPicker();
  assert.ok(p.html('id="btn-board"').includes('<span class="sr-only">Leaderboard</span>'));
});

test('in the picker a spectator can look at each of the custom hazards that a player picked', async () => {
  const { p, game, r } = await watchingPicker();
  r.guest.setArena({ hazards: { ...NORMAL_CUSTOM } });
  r.run(2);
  game.showOptions(true);
  assert.equal(p.disabled('id="btn-custom-hazards"'), false);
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
    [game.state, game.world!.ships[0].cfg.id, game.online!.fight.hostTicks!.resyncs],
    ['playing', 'talon_interceptor', 0],
  );
});

test('a spectator watches a gauntlet that the players go on to, with the same ships', async () => {
  const { game, r } = await watchingGauntlet();
  assert.deepEqual([game.state, game.mode, game.online!.fight.hostTicks!.resyncs], ['playing', 'gauntlet', 0]);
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
  r.host.goingOnline.leave();
  r.settle();
  p.assertSays('toast', 'The host left');
  assert.equal(game.online, null);
});

test("Android's Back leaves the game for a spectator", async () => {
  const { p } = await watchingLive();
  byTouch(p);
  assert.equal(pressBack(), false);
});
