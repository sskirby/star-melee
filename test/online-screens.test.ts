// Online play as one of the players sees it: what the screens and the tab say, the keys, pausing and leaving.
// The real Game (test/bare-game.ts) sits at one end, and a FakeGame, which has no screens, at the other. The rules
// behind it all, on every side at once, are in test/online-session.test.ts; the host's config editor is in
// test/online-tweaks.test.ts; what needs a browser (layout, sound, touch, drawing) is in e2e/online.spec.ts.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { words, openGame, type BareGame } from './bare-game.ts';
import { browser, meet, Room, wait, type RoomLink } from './room.ts';
import { readJson } from './helpers.ts';
import { SPECTATOR, type Channel, type NetLink } from '../src/net.ts';
import { radians, turned } from '../src/angles.ts';
import { saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import type { HazardLevel } from '../src/hazard-level.ts';
import type { FakeGame } from './fakes/game.ts';
import type { Game } from '../src/main.ts';
import type { TweakFiles } from '../src/types.ts';

const TALON = 'config/ships/talon_interceptor.json';

/** This browser hosts, and someone has joined: `them`. */
async function hosting({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: host }), r = await meet(p.game, await browser(guest));
  return { p, r, them: r.guest };
}
/** This browser has joined a host: `them`. */
async function joined({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: guest }), r = await meet(await browser(host), p.game);
  return { p, r, them: r.host };
}
type Hosting = Awaited<ReturnType<typeof hosting>>;
type Joined = Awaited<ReturnType<typeof joined>>;
type Duel = (Hosting | Joined)['r'];

/** Both press ready, and a duel is under way. */
async function dueling<S extends Hosting | Joined>(sit: () => Promise<S>): Promise<S> {
  const seat = await sit(), r: Duel = seat.r;
  r.ready();
  r.run(30);
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  return seat;
}
const SEATS = [['host', hosting], ['guest', joined]] as const;

/** Destroy ship `i` in this copy of the match, which then ends with the next tick, not after the usual wait. */
function destroy(g: Game | FakeGame, i: number): void {
  const w = g.world!;
  w.ships[i].alive = false;
  w.endTimer = 0.5 * w.dt;
}
test('How to play, opened the moment a guest pauses, stays up as the pause reaches the host', async () => {
  const { p, r } = await dueling(joined), { game } = p;
  p.press('Escape');
  assert.equal(game.onlinePaused, true);
  game.changeSetting('frameRate', true);
  assert.equal(p.shows('fps'), false, 'not over the pause screen');
  assert.equal(r.host.onlinePaused, false, 'not there yet');
  game.openSidePage('howToPlay');
  r.run(20);
  assert.equal(r.host.onlinePaused, true);
  assert.equal(p.shows('how-to-play'), true);
  p.press('Escape');
  r.run(20);
  assert.deepEqual([p.shows('pause'), r.host.onlinePaused], [true, true], 'and Esc only closes it');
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

for (const [me, [seat, sit]] of SEATS.entries()) test(`a duel on the ${seat}'s screen: their own ship and keys, a pause by either player, and the result`, async () => {
  const { p, r, them } = await sit();
  r.watch(await browser());
  r.settle();
  r.ready();
  r.run(30);
  const { game } = p;
  assert.deepEqual([game.playersHere(), [...game.sound.ownSeats], [...game.renderer.ownSeats]], [[me], [me], [me]]);
  assert.match(p.text('net-info'), /1 watching/);

  p.press('Escape');
  r.run(20);
  assert.equal(them.onlinePaused, true);
  assert.match(p.text('pause'), /You paused/);
  game.openSidePage('howToPlay');
  assert.match(p.text('how-to-play'), /Online, use either set/);
  const frozen = game.world!.ships.map((s) => s.x);
  r.run(20);
  assert.deepEqual(game.world!.ships.map((s) => s.x), frozen);
  them.togglePause();
  r.run(20);
  assert.equal(p.shows('pause'), false);
  assert.notDeepEqual(game.world!.ships.map((s) => s.x), frozen);
  them.togglePause();
  r.run(20);
  assert.match(p.text('pause'), /Your opponent paused/);
  p.press('Enter'); // on the highlighted Resume
  r.run(20);
  assert.deepEqual([game.onlinePaused, them.onlinePaused], [false, false]);

  hostWins(r);
  assert.match(p.text('over'), me ? /You lose/ : /You win!/);
  assert.equal(game.online!.lock!.resyncs, 0);
});

test('someone who joins after the guest watches the match live, with the host\'s tweaks, and can\'t change it', async () => {
  const p = await openGame(), { game } = p;
  const r = await meet<FakeGame, FakeGame, Game>(await browser({ 'config/game.json': { arena: { width: 3000 } } }), await browser());
  // A match is under way, and paused, when they arrive.
  r.ready();
  r.run(60);
  r.guest.togglePause();
  r.run(20);
  r.watch(game);
  await r.until(() => game.state === 'playing', 'they see the match');
  assert.equal(game.config.game.arena.width, 3000);
  r.run(2);
  assert.match(p.text('pause'), /Player 2 paused/);
  assert.deepEqual([p.shows('btn-resume'), p.shows('btn-how')], [false, true]);
  r.guest.togglePause();
  r.run(150); // over two fingerprint checks
  assert.equal(p.shows('pause'), false);
  assert.deepEqual(game.world!.ships.map((s) => s.cfg.id), r.host.world!.ships.map((s) => s.cfg.id));
  assert.ok(game.online!.lock!.tick > r.host.online!.lock!.tick - 30);
  assert.equal(game.online!.lock!.resyncs, 0);
  assert.deepEqual([game.playersHere(), [...game.sound.ownSeats], [...game.renderer.ownSeats]], [[], [], []], 'no cues for a ship of their own');
  assert.match(p.text('net-info'), /Watching/);
  // Their Esc doesn't pause.
  p.press('Escape');
  r.run(20);
  assert.equal(r.host.onlinePaused, false);

  // Back in the picker they see the players' choices, but it isn't theirs.
  r.host.showMenu();
  r.guest.showMenu();
  r.run(2);
  assert.equal(game.state, 'menu');
  r.host.pick({ ship: 'talon_interceptor' });
  r.settle();
  assert.equal(game.picks[0].ship, 'talon_interceptor');
  assert.equal(p.shows('btn-fight'), false);
  assert.match(p.text('menu'), /You're watching this game\. The match starts when both players are ready\./);
  assert.doesNotMatch(p.text('mode-tabs'), /switches/);
  for (const id of ['mode-tabs', 'hazard-level']) assert.match(p.html(`id="${id}"`), /<button[^>]* disabled/);
  p.press('KeyT');
  r.run(5);
  assert.deepEqual([game.mode, r.host.mode, r.guest.mode], ['duel', 'duel', 'duel']);
  r.guest.setHazardLevel('high');
  r.run(2);
  assert.equal(game.hazardLevel, 'high');

  // A rematch, with the hazards the players picked, and then a team battle start on their screen too.
  r.ready();
  r.run(90);
  const rocks = r.host.config.game.asteroids.respawnDelay / 2;
  assert.deepEqual(r.all((g) => g.world!.game.asteroids.respawnDelay), [rocks, rocks, rocks]);
  assert.deepEqual([game.state, game.world!.ships[0].cfg.id, game.online!.lock!.resyncs], ['playing', 'talon_interceptor', 0]);
  r.host.showMenu();
  r.guest.showMenu();
  r.host.setMode('team');
  r.run(2);
  r.ready();
  r.run(90);
  assert.deepEqual([game.state, game.mode, game.online!.lock!.resyncs], ['playing', 'team', 0]);
  const teams = r.all((g) => g.teamBattle.match!.teams.map((t) => t.map((e) => e.id)));
  assert.deepEqual(teams[2], teams[0]);

  // When the guest leaves, they wait with the host for the next one; when the host leaves, the game is over.
  r.guest.leaveOnline();
  r.settle();
  assert.match(p.text('toast'), /The other player left/);
  assert.match(p.text('menu'), /The other player left: take their place/);
  assert.match(p.text('announcer'), /You're watching this game\. The other player left: take their place/);
  assert.match(p.text('announcer'), /Player 2: nobody yet\./);
  r.host.leaveOnline();
  r.settle();
  assert.match(p.text('toast'), /The host left/);
  assert.equal(game.online, null);
});

test('the guest plays with the host\'s tweaks, in a duel and in a team battle, then gets its own back', async () => {
  const [talon, index] = await Promise.all([readJson(TALON), readJson('config/ships/index.json')]) as [object, { ships: string[] }];
  const mine = { [TALON]: { crew: 1 } }, p = await openGame({ tweaks: mine }), { game } = p, { gl } = game.renderer;
  const r = await meet(await browser({
    'config/game.json': { arena: { width: 3000 } },
    'config/teams.json': { maxBudget: 60, defaultBudget: 60 },
    'config/ships/index.json': { ships: [...index.ships, 'host_ship'] },
    'config/ships/host_ship.json': { ...talon, id: 'host_ship', name: 'Host Ship' },
  }), game);
  assert.deepEqual([game.config.game.arena.width, game.config.teams.maxBudget, game.ship('talon_interceptor').crew, game.ship('host_ship').name], [3000, 60, 12, 'Host Ship']);
  assert.equal(game.renderer.gl, gl, 'the new renderer keeps the GPU context: no slow shader compiles again');
  assert.match(p.text('tweaks-note'), /host's config tweaks/);
  assert.deepEqual(game.tweaks.files, mine, 'its own saved tweaks are untouched');
  r.host.pick({ ship: 'host_ship' });
  r.settle();
  r.ready();
  r.run(30);
  assert.equal(game.world!.ships[0].cfg.id, 'host_ship');
  r.host.showMenu();
  game.showMenu();
  r.host.setMode('team');
  r.settle();
  r.host.pick({ team: ['host_ship', 'talon_interceptor'] });
  r.settle();
  r.ready();
  r.run(30);
  assert.deepEqual([game.mode, game.state, game.world!.ships[0].cfg.id, game.online!.lock!.resyncs], ['team', 'playing', 'host_ship', 0]);
  game.leaveOnline();
  assert.deepEqual([game.config.game.arena.width, game.shipById('host_ship'), game.ship('talon_interceptor').crew], [4800, undefined, 1]);
});

test('a player whose copy of the game is older is offered a reload; one whose copy is newer is not, nor told anything else as the other side hangs up', async () => {
  const { p: newer, r } = await joined();
  let p = newer;
  p.game.online!.receive({ type: 'hello', v: 1, config: 'x' }); // (protocol versions only go up)
  assert.match(p.text('toast'), /The host's copy of the game is older than yours\. Ask them to reload/);
  assert.equal(p.shows('btn-toast-action'), false);
  assert.equal(p.game.online, null);
  r.guestLink.onClose();
  assert.match(p.text('toast'), /The host's copy of the game is older than yours/);

  p = await openGame();
  p.page.history.replaceState(null, '', '/?join=ABCDE');
  p.game.release = { id: 'built at 1', at: 1 };
  const host = await browser();
  host.release = { id: 'built at 2', at: 2 };
  new Room(host, p.game).settle();
  assert.match(p.text('toast'), /Your copy of the game is older than your opponent's\. Reload the page/);
  p.game.toastAction!.run();
  assert.equal(p.page.location.reloads, 1);
  assert.equal(p.page.location.search, '?join=ABCDE', 'the reload joins the host\'s room again');
  assert.match(host.awaiting!.reason, /Your opponent's copy of the game is older than yours\. Ask them to reload/);
});

test('changing the hazards or the mode takes back both players\' "ready", and leaving brings back your own hazards', async () => {
  for (const [me, [, sit]] of SEATS.entries()) {
    const { p, r, them } = await sit(), both = [p.game, them];
    const ready = () => both.map((g) => g.picks.map((x) => !!x.ready));
    /** Here with the button. There as if it had one: both would save the choice in this one page's memory. */
    const pickHazards = (g: Game | FakeGame, level: HazardLevel) => {
      g.setHazardLevel(level, { fromNet: g === them });
      if (g === them) g.online!.settingChanged('hazards');
    };
    for (const [changes, waits, seat, level] of [[p.game, them, 1 - me, 'high'], [them, p.game, me, 'low']] as const) {
      for (const change of [() => pickHazards(changes, level), () => changes.setMode(changes.mode === 'duel' ? 'team' : 'duel')]) {
        waits.online!.setReady();
        r.settle();
        assert.deepEqual(ready(), [[!seat, !!seat], [!seat, !!seat]]);
        change();
        r.settle();
        assert.deepEqual(ready(), [[false, false], [false, false]]);
      }
    }
    assert.deepEqual(both.map((g) => [g.hazardLevel, g.mode]), [['low', 'duel'], ['low', 'duel']]);
    p.game.leaveOnline();
    assert.equal(p.game.hazardLevel, 'high', 'the last level picked here');
  }
});

test('closing the tab tells the other side at once: the host when the guest goes, the guest and spectators when the host goes', async () => {
  // The guest's browser keeps its page to show again on Back: that page has left the game too.
  const guest = await dueling(joined);
  guest.p.leave(true);
  assert.equal(guest.p.game.online, null, 'now: a page kept for Back is frozen, and hears no answer');
  assert.equal(guest.p.shows('menu'), true);
  guest.r.settle();
  assert.match(guest.them.parted!.reason, /Your opponent left the game\./);

  const host = await dueling(hosting), watcher = await browser();
  host.r.watch(watcher);
  host.r.settle();
  host.p.leave();
  host.r.settle();
  assert.match(host.r.guest.parted!.reason, /Your opponent left the game\./);
  assert.match(watcher.parted!.reason, /The host left/);

  // A page kept for Back while playing offline goes on with its match.
  const p = await openGame(), [a, b] = p.game.config.ships;
  p.game.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
  p.leave(true);
  assert.equal(p.game.state, 'playing');
});

test('online, Enter or the button says ready and no fire key does, and the same again or a changed pick takes it back', async () => {
  const { p, r } = await hosting(), { game } = p, { ships, teams } = game.config;
  const tags = () => [...p.html('id="players"').matchAll(/<[^>]*class="[^"]*\bready-tag\b[^>]*>/g)].map(([tag]) => tag.includes('aria-hidden="false"'));
  const ready = () => { r.settle(); assert.deepEqual(tags(), [!!game.picks[0].ready, false]); assert.equal(!!r.guest.picks[0].ready, !!game.picks[0].ready, 'as the guest sees it'); return tags()[0]; };
  for (const key of ['KeyF', 'Semicolon']) { p.press(key); assert.equal(ready(), false, key); }
  const takenBack = (how: string, act: () => void) => {
    p.press('Enter');
    assert.equal(ready(), true, how);
    for (const key of ['KeyF', 'Semicolon', 'KeyG', 'Quote']) { p.press(key); assert.equal(ready(), true, key); }
    act();
    assert.equal(ready(), false, how);
  };
  const button = () => words(p.html('id="btn-fight"'));
  assert.equal(button(), 'Ready! (Enter)');
  p.press('Enter');
  assert.equal(button(), 'Not ready (Enter)');
  p.press('Enter');
  takenBack('a key', () => p.press('KeyS'));
  takenBack('another ship', () => game.choose(0, ships[5].id));
  takenBack('the same ship', () => game.choose(0, ships[5].id));

  game.setMode('team');
  const { team } = game.picks[0];
  takenBack('Enter again', () => p.press('Enter'));
  takenBack('the button again', () => game.startMatch());
  assert.equal(game.picks[0].team, team, 'with the same team');
  takenBack('a new team', () => p.press('KeyD'));
  // Keeping a ship is only for the next draw. (Player 2's is not ours to keep.)
  p.press('Enter');
  for (const key of ['KeyF', 'Semicolon', 'KeyF', 'KeyW']) { p.press(key); assert.equal(ready(), true, key); } // (either set of keys; and up to the budget)
  assert.deepEqual(game.picks.map((pick) => game.keptOf(pick)), [[0], []]);
  const columns = p.html('id="players"').split('data-player="1"');
  assert.deepEqual(columns.map((html) => /class="[^"]*keep /.test(html)), [true, false], 'no Keep on theirs');
  game.toggleKeep(1, 0);
  assert.deepEqual(game.keptOf(game.picks[1]), []);
  p.press('Enter');
  // A budget already at its limit changes nothing.
  for (const [limit, step, key] of [['maxBudget', 1, 'KeyD'], ['minBudget', -1, 'KeyA']] as const) {
    while (game.picks[0].budget !== teams[limit]) game.stepBudget(0, step);
    p.press('Enter');
    game.stepBudget(0, step);
    p.press(key);
    assert.equal(ready(), true, limit);
    p.press('Enter');
  }
  takenBack('a budget', () => p.press('KeyD'));
  assert.equal(game.state, 'menu');
});

test('who reads How to play in a pause is told that the other has gone silent, and can stop waiting', async () => {
  const { p, r } = await dueling(hosting), { game } = p;
  p.press('Escape');
  r.run(20);
  game.openSidePage('howToPlay');
  assert.equal(p.shows('net-wait'), false);
  alone(p, 3.5);
  game.online!.heard = performance.now() - 5000;
  p.tick();
  assert.equal(p.shows('how-to-play'), true);
  assert.match(p.text('net-wait'), /^Waiting for opponent/);
  assert.match(p.text('net-wait-left'), /^Ending in \d/);
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold)', 'with the mouse: Esc goes back');
  p.press('Escape');
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
});

test('a match whose guest has gone silent counts down on the host\'s screen, and the host can stop waiting and keep the room', async () => {
  const { p, r } = await dueling(hosting), { game } = p, o = game.online!;
  alone(p, 1.5);
  assert.equal(p.text('net-wait'), 'Waiting for opponent...');
  assert.doesNotMatch(p.text('announcer'), /Waiting/, 'a hiccup is not read out');
  // A stall that lasts, with the guest still heard from (it switched tab, say): no countdown, but no need to wait either.
  alone(p, 2);
  assert.equal(p.shows('btn-stop-waiting'), true);
  assert.equal(p.shows('net-wait-left'), false);
  assert.equal(p.text('announcer'), 'Waiting for opponent...');
  const silentFor = (seconds: number) => { o.heard = performance.now() - seconds * 1000; p.tick(); };
  silentFor(4.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 6');
  assert.equal(p.text('announcer'), 'Waiting for opponent...The match ends if this takes too long.');
  silentFor(7.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 3');

  // Holding Esc does it too, but not a tap, which opens the box to leave from (or closes it), nor a hold that the guest's return cuts short.
  silentFor(5);
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
  p.down('Escape');
  alone(p, 0.4);
  assert.match(p.html('id="btn-stop-waiting"'), /linear-gradient/);
  assert.equal(game.waitMenu, false, 'not known yet to be a tap');
  p.up('Escape');
  alone(p, 0.1);
  assert.equal(game.waitMenu, true);
  p.press('Escape');
  alone(p, 0.1);
  assert.equal(game.waitMenu, false);
  p.down('Escape');
  alone(p, 0.4);
  o.pace.stalled = 0;
  p.tick();
  o.pace.stalled = 5;
  alone(p, 1.5);
  p.up('Escape');
  alone(p, 0.1);
  assert.deepEqual([game.waitMenu, game.state], [false, 'playing']);
  p.down('Escape');
  alone(p, 1.1);
  assert.match(p.text('online-status'), /^You stopped waiting for your opponent\. Your room is still open/);
  alone(p, 1.5); // Esc still down
  p.up('Escape');
  p.tick();
  assert.equal(p.shows('room-code'), true);
  assert.equal(p.shows('net-wait'), false);
  r.settle();
  assert.match(r.guest.parted!.reason, /The host stopped waiting for you\./);
});

test('when the guest leaves, the fight stays on the host\'s screen until the host moves on, with what has become of the room', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p, r } = await dueling(hosting), { game } = p;
  const broker = (state: 'lost' | 'back' | 'gone') => { game.lobby.brokerChanged(game.lobby.pending!, state); };
  r.guest.leaveOnline();
  r.settle();
  assert.match(p.text('stopped'), /Your opponent left the game\. Your room is still open\./);
  broker('lost');
  assert.match(p.text('stopped'), /Your opponent left the game\. Lost touch with the matchmaking server, so nobody can join right now\./);
  broker('back');
  assert.match(p.text('stopped'), /Your opponent left the game\. Your room is still open\./);
  const then = game.world!.time;
  p.down('Enter'); // meant for something else, as the box came up
  p.up('Enter');
  p.press('Escape');
  alone(p, 1.1);
  assert.equal(p.shows('stopped'), true);
  assert.equal(game.world!.time, then);
  p.press('Enter');
  assert.equal(p.text('online-status'), 'Waiting for your opponent to join...');
  assert.equal(p.text('room-code'), 'TEST');

  // The room code dies while the host still looks at the next fight. That was paused, which held the sound: this is
  // over at once, without a frame played, or a hidden host would not hear the next one join.
  r.join(await browser());
  await r.until(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is there');
  r.ready();
  r.run(5);
  pressed(p, r, 'Escape');
  const held = () => game.sound['paused'];
  assert.equal(held(), true);
  r.guest.leaveOnline();
  r.settle();
  assert.match(p.text('stopped'), /Your room is still open\./);
  assert.equal(held(), false);
  broker('gone');
  assert.match(p.text('stopped'), /Your opponent left the game\. Your room code has stopped working\./);
  assert.deepEqual(p.buttons('stopped'), ['Back to menu (Enter)']);
});

test('when the host leaves, the result stays on the guest\'s screen until the guest moves on', async () => {
  const { p, r } = await dueling(joined), { game } = p;
  hostWins(r);
  assert.deepEqual([r.host.tally.wins, game.tally.wins], [[1, 0], [1, 0]]);
  r.host.leaveOnline();
  assert.deepEqual(r.host.tally.wins, [0, 0], 'whoever plays here next starts at nothing');
  r.settle();
  assert.match(p.text('over'), /Your opponent left the game\./);
  assert.match(p.text('over'), /You lose/);
  assert.deepEqual(p.buttons('over'), ['Back to menu (Enter)']);
  assert.equal(p.shows('net-info'), false);
  game.leaveParted();
  assert.equal(p.shows('menu'), true);
  assert.equal(game.online, null);
});

test('a player who switches away pauses the match, and the other is told why and goes on only once they are back', async () => {
  const { p, r, them } = await dueling(hosting), { game } = p;
  them.hide();
  r.settle();
  p.tickUntil(() => game.onlinePaused, 30);
  assert.match(p.text('pause'), /Your opponent switched away\. You can go on once they are back\./);
  assert.match(p.html('id="btn-resume"'), /^<button[^>]* disabled/);
  // The waiting notice takes the place of the pause's own words, and still says why Resume is off.
  alone(p, 3);
  assert.match(p.text('net-wait'), /Your opponent switched away.*You can go on once they are back\./);
  assert.equal(p.text('announcer').match(/switched away/g)?.length, 1, 'read out once');
  for (const key of ['Enter', 'Escape']) p.press(key);
  assert.equal(game.online!.lock!.request, null);

  them.hide(false);
  r.run(30);
  assert.match(p.text('pause'), /Your opponent switched away, so the game is paused\. Either of you can resume\./);
  game.resume();
  r.run(20);
  assert.deepEqual([game.onlinePaused, r.guest.onlinePaused], [false, false]);

  // Lost as well as away: nobody can resume.
  them.hide();
  r.settle();
  p.tickUntil(() => game.onlinePaused, 30);
  alone(p, 3);
  Object.assign(game.online!, { absence: 'gone', heldUntil: performance.now() + 60_000, away: [false, false] });
  game.render();
  assert.match(p.text('announcer'), /Your opponent lost connection\./);
  assert.doesNotMatch(p.text('announcer'), /can resume/);
});

test('a player who comes back after switching away reads that the game is paused for that', async () => {
  const { p, r } = await dueling(joined);
  p.hide();
  r.run(20);
  p.hide(false);
  r.run(30);
  assert.match(p.text('pause'), /You switched away, so the game is paused\. Either of you can resume\./);
});

test('Esc opens a box to leave from while the match stands still, which closes once it goes on', async () => {
  const { p, r } = await dueling(joined), { game } = p;
  alone(p, 1.5);
  assert.equal(p.text('net-wait'), 'Waiting for opponent...');
  p.press('Escape');
  assert.deepEqual(p.buttons('net-wait'), ['Keep waiting (Esc)', 'Leave online game']);
  assert.match(p.text('announcer'), /Keep waiting, or leave the online game\?/);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), false);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), true);
  r.runUntil(() => !p.shows('btn-wait-leave'), 'the match goes on');
  assert.deepEqual([game.onlinePaused, game.online!.lock!.request], [false, null]);
  alone(p, 1.5);
  p.press('Escape');
  p.press('KeyS');
  p.press('Enter');
  assert.equal(p.shows('menu'), true);
  assert.equal(game.online, null);
});

test('the result screen offers no rematch once the other player has changed the next match, and is named after the one that ended', async () => {
  const { p, r } = await dueling(joined), { game } = p;
  hostWins(r);
  r.host.showMenu();
  r.settle();
  assert.match(p.text('over'), /Your opponent is back in the picker\./);
  assert.deepEqual(p.buttons('over'), ['Rematch (Enter)', 'Change ships (Esc)']);
  // The tab of a player who looks elsewhere says that the other is waiting for them, until they look.
  const { document } = p.page, { title } = document;
  p.hide();
  r.settle();
  r.host.setMode('team');
  r.host.online!.setReady();
  r.settle();
  assert.equal(document.title, 'Opponent is ready');
  p.hide(false);
  assert.equal(document.title, title);
  assert.match(p.text('over'), /has changed the next match/);
  assert.deepEqual(p.buttons('over'), ['To the picker (Enter)']);
  p.press('Enter');
  assert.match(p.html('id="menu"'), /team-list/);
  assert.deepEqual(game.picks.map((x) => !!x.ready), [true, false]);
});

test('the picker says that the other player has switched away', async () => {
  const { p, r } = await hosting();
  assert.match(p.text('players'), /Player 2 \(online\)/);
  r.guest.hide();
  r.settle();
  assert.match(p.text('players'), /Player 2 \(online, switched away\)/);
});

test('the tab of a host who looks elsewhere says that someone joined, until the host looks or they leave', async () => {
  const p = await openGame(), { document } = p.page, { title } = document;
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
  const { p, r, them } = await dueling(hosting), { game } = p;
  // The host's word on the last ticks is lost on the way: it has the ending, and the guest is held up short of it.
  r.hostLink.loses = (m) => m.type === 'ticks';
  game.world!.ships[1].alive = false;
  game.world!.endTimer = 5.5 * game.world!.dt;
  r.runUntil(() => game.state === 'over', 'the host\'s match is over');
  r.run(5);
  assert.equal(them.state, 'playing');
  p.press('KeyR');
  game.pauseReplay();
  assert.ok(game.replay);
  r.hostLink.loses = () => false;
  r.runUntil(() => them.state === 'over', 'the guest\'s too');
  assert.deepEqual(them.world!.ships.map((s) => s.alive), [true, false]);
});

test('someone who comes to watch between two duels sees the standings, not the picker', async () => {
  const p = await openGame(), { game } = p, r = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  r.host.setMode('team');
  r.settle();
  r.ready();
  r.run(5);
  destroy(r.host, 1);
  r.runUntil(() => r.host.state === 'between' && r.guest.state === 'between', 'the duel is over');
  r.watch(game);
  await r.until(() => game.state === 'between', 'they see how it stands');
  assert.match(p.text('between'), /Player 1 won the duel/);
  assert.match(p.text('between'), /Waiting for the players\.\.\./);
  assert.equal(p.html('id="between"').match(/class="[^"]*\blost\b/g)?.length, 1);
  assert.deepEqual(game.world!.ships.map((s) => s.cfg.id), r.host.world!.ships.map((s) => s.cfg.id));
  alone(p, 1);
});

for (const me of [0, 1, SPECTATOR]) test(`a team battle on the screen of ${['the host', 'the guest', 'a spectator'].at(me)}: who is ready between the duels, the countdown, and the result`, async () => {
  const p = await openGame(), { game } = p;
  const [host, guest, watcher] = await Promise.all([0, 1, SPECTATOR].map((i) => (i === me ? game : browser())));
  const r = await meet<Game | FakeGame, Game | FakeGame, Game | FakeGame>(host, guest), all = [host, guest, watcher];
  r.watch(watcher);
  r.host.setMode('team');
  r.settle();
  const ids = host.config.ships.toSorted((a, b) => a.score - b.score).slice(0, 3).map((s) => s.id);
  for (const [g, team] of [[host, [ids[0]]], [guest, [ids[1], ids[2]]]] as const) {
    g.picks[g.online!.me].team = [...team];
    g.online!.sendPick();
    r.settle();
  }
  r.ready();
  r.run(5);
  /** The guest's ship is destroyed on every screen, and the host's is left with this much crew. */
  const win = (crew: number, then: string) => {
    assert.deepEqual(all.map((g) => g.state), ['playing', 'playing', 'playing']);
    for (const g of all) {
      const w = g.world!;
      g.online!.lock!.hashEvery = 1e9; // (the copies are changed at slightly different ticks)
      w.ships[0].crew = crew;
      w.ships[1].alive = false;
      w.endTimer = 20 * w.dt;
    }
    r.runUntil(() => all.every((g) => g.state === then), then);
  };
  win(2, 'between');
  assert.match(p.text('between'), [/You won the duel/, /Your opponent won the duel/, /Player 1 won the duel/].at(me)!);
  // Losing the focus stops nothing here, and a tap of Esc only says to hold it.
  p.blur();
  p.press('Escape');
  r.run(2);
  assert.doesNotMatch(p.text('between'), /paused/);
  p.game.openSidePage('settings');
  assert.deepEqual([p.shows('btn-settings'), p.shows('settings'), p.shows('between')], [false, false, true], 'the next duel waits for nobody at the settings');
  if (me === SPECTATOR) assert.match(p.text('between'), /Waiting for the players\.\.\./);
  else {
    assert.match(p.text('between'), /Hold Esc to leave\./);
    assert.match(p.text('announcer'), /Hold Esc to leave\./);
    game.parted = { reason: 'Gone.' };
    game.render();
    assert.doesNotMatch(p.text('announcer'), /Hold Esc/, 'a tap leaves once the other player is gone');
    game.parted = null;
    game.render();
  }
  if (me === 0) p.press('Enter');
  else host.nextDuelPressed();
  r.run(2);
  if (me === 0) assert.match(p.text('between'), /Waiting for your opponent\.\.\. Hold Esc to leave\./);
  if (me === 1) {
    assert.match(p.text('between'), /Your opponent is ready\./);
    assert.match(p.text('announcer'), /Your opponent is ready\./);
  }
  assert.deepEqual(all.map((g) => g.state), ['between', 'between', 'between']);

  // The guest presses nothing: it is ready once its countdown runs out. The host's ship comes back as it was left.
  for (let t = 0; t <= guest.config.teams.intermissionSeconds; t += 0.1) guest.tick(0.1);
  r.settle();
  assert.deepEqual(game.world!.ships.map((s) => [s.cfg.id, s.crew]), [[ids[0], 2], [ids[2], game.ship(ids[2]).crew]]);
  r.run(5);
  win(1, 'over');
  assert.match(p.text('over'), [/Your team wins!/, /Your team lost/, /Player 1's team wins!/].at(me)!);
  assert.equal(p.text('tally'), ['You 1 – 0 Your opponent', 'Your opponent 1 – 0 You', 'Player 1 1 – 0 Player 2'].at(me));
  // The host goes back to the picker while the guest still looks at the result: the spectator follows the host.
  host.showMenu();
  r.run(2);
  assert.deepEqual(all.map((g) => g.state), ['menu', 'over', 'menu']);
});

test('Esc held between duels leaves, whoever starts the next one meanwhile; a tap only says to hold it, for that countdown', async () => {
  const { p, r } = await dueling(joined), { game } = p, ids = game.config.ships.map((s) => s.id);
  p.blur();
  r.run(30);
  assert.equal(game.onlinePaused, false, 'losing the focus pauses nothing online');
  // A team battle seen from this page alone, between two duels.
  const lost = { crew: [5, 0], energy: [5, 0] };
  game.startMatch({ teams: [ids.slice(0, 3), ids.slice(3, 6)], seed: 1 });
  game.teamBattle.fightOver(lost);
  p.press('Escape');
  assert.match(p.text('between'), /Hold Esc to leave\./);
  game.teamBattle.nextFight();
  game.teamBattle.fightOver(lost);
  assert.doesNotMatch(p.text('between'), /Hold Esc to leave\./);
  const before = game.betweenTimer;
  p.down('Escape');
  p.tick(30);
  assert.ok(Math.abs(before - game.betweenTimer - 0.5) < 1e-6, 'the countdown runs on, as the other side\'s does');
  game.teamBattle.nextFight(); // as when the other player is ready
  p.tick(10);
  assert.equal(game.state, 'playing');
  p.tick(25);
  p.up('Escape');
  assert.equal(game.state, 'menu');
  assert.equal(game.online, null);
});

test('each player is told when the other wants a rematch, and a "ready" outlasts the other going back to the picker', async () => {
  for (const [me, [, sit]] of SEATS.entries()) {
    const { p, r, them } = await dueling<Hosting | Joined>(sit), { game } = p;
    const ready = () => r.all((g) => g.picks.map((x) => !!x.ready));
    hostWins(r);
    p.press('Enter');
    r.settle();
    assert.match(p.text('over'), /Waiting for your opponent\.\.\./);
    // The other one looks at the ships first: the picker shows who is ready, on both screens.
    them.showMenu();
    r.settle();
    assert.deepEqual(ready(), [[!me, !!me], [!me, !!me]]);
    them.online!.setReady();
    r.run(5);
    assert.equal(game.state, 'playing');

    hostWins(r);
    them.online!.setReady();
    r.settle();
    assert.match(p.text('over'), /Your opponent wants a rematch\./);
    game.showMenu();
    r.settle();
    assert.deepEqual(ready(), [[!!me, !me], [!!me, !me]]);
    p.press('Enter');
    r.run(5);
    assert.deepEqual([game.state, them.state], ['playing', 'playing']);
  }
});

test('two players whose releases turn out to differ keep the result: the older side is offered a reload, and a guest on the newer to join again', async () => {
  for (const [me, [, sit]] of SEATS.entries()) {
    const { p, r } = await dueling<Hosting | Joined>(sit), { game } = p;
    hostWins(r);
    // The guest came back to this match with a newer release, say: they can't play another.
    for (const [at, g] of [r.host, r.guest].entries()) {
      g.release = { id: `built at ${at}`, at };
      g.online!.mixed = { id: 'other', at: 1 - at };
    }
    if (me) p.press('Enter');
    else r.guest.online!.setReady();
    r.settle();
    if (me === 0) {
      assert.match(p.text('over'), /Your copy of the game is older than your opponent's\./);
      assert.deepEqual(p.buttons('over'), ['Reload', 'Back to menu (Enter)', 'Watch replay (R)']);
    } else {
      assert.match(p.text('over'), /The host's copy of the game is older than yours\./);
      assert.doesNotMatch(p.text('over'), /automatically/);
      assert.deepEqual(p.buttons('over'), ['Join again (Enter)', 'Back to menu (Esc)']);
      alone(p, 1.1);
      p.press('Enter');
      assert.match(p.text('online-status'), /You will rejoin automatically/);
      game.leaveOnline();
    }
  }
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
const hollow = (p: BareGame, projectiles: unknown[] = []) => ({ ships: p.game.world!.ships.map((x) => ({ id: x.id, player: x.player, side: x.side })), projectiles, drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], asteroidRespawnTimers: [], orphans: [], winner: null });

for (const [what, world] of [['a broken world', () => ({})], ['a world that turns out to be broken halfway through loading', (p: BareGame) => hollow(p, [null])]] as const) {
  test(`a guest sent ${what} leaves the match and can go on using the page`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { p } = await dueling(joined), o = p.game.online!;
    o.lock!.awaitingSnapshot = true;
    o.receive({ type: 'snap', n: o.lock!.tick, s: world(p), p: false });
    leftUsable(p);
  });
}

test('an ending that cannot be shown leaves the page usable', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined), { game } = p, o = game.online!;
  game.showResult = () => { throw new Error('no such ship'); };
  o.final = { n: o.lock!.tick, s: saveWorld(game.world!) };
  game.tick(0.001); // reached from a step, not from a message
  leftUsable(p);
});

test('a match whose every step takes a second ends after a few', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { p } = await dueling(joined), lock = p.game.online!.lock!;
  let steps = 0;
  lock.advance = () => { steps++; wait(1000); return true; };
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
  const p = await openGame(), { game } = p;
  game.config.game.asteroids.count = [1100, 1100]; // more than the config checks let in
  game.showMenu();
  game.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as Channel, 0, 'TEST');
  p.tick();
  leftUsable(p);
  assert.ok(game.world!.bodies() > 1000);
});

test('a page that sends messages without end is hung up on, once the goodbye has had time to arrive: a spectator, and the other player', async () => {
  const { p, r } = await dueling(hosting), watcher = await browser(), link = r.watch(watcher), theirs = link.other as RoomLink;
  r.run(5);
  for (let i = 0; i < 200; i++) link.send({ type: 'resync' });
  r.settle();
  assert.equal(p.game.online!.spectators.length, 0);
  assert.match(watcher.parted!.reason, /The host left/);
  assert.equal(p.game.state, 'playing', 'the players play on');
  assert.equal(theirs.closed, false);
  wait(1000);
  assert.equal(theirs.closed, true);
  for (let i = 0; i < 200; i++) r.guestLink.send({ type: 'resync' });
  r.settle();
  assert.match(p.text('toast'), /Your opponent's game sent far too many messages/);
  assert.equal(p.game.state, 'menu');
});

test('a spectator sent the picker many times at once draws it twice: the first, and the newest', async () => {
  const p = await openGame(), { game } = p, r = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  r.watch(game);
  r.settle();
  wait(200);
  const o = game.online!, show = mock.method(o, 'showView');
  const pick = (budget: number) => ({ ship: 'red_marlin', ready: false, budget, team: ['red_marlin'] });
  for (let i = 0; i < 100; i++) o.receive({ type: 'view', mode: 'team', hazards: 'normal', menu: true, picks: [pick(50 + i), pick(50 + i)] });
  wait(200);
  assert.deepEqual([show.mock.callCount(), game.picks[0].budget], [2, 149]);
});

test('the online status line and the match\'s stats note the ping and the input delay', async () => {
  const { p, r } = await hosting(), { game } = p;
  r.pass(2);
  r.ready();
  r.play(3, 60, 0.01);
  assert.match(p.text('net-info'), / 33 ms ping · 50 ms delay/); // (two frames, there and back)
  const { pings, delays, resyncs } = game.matchStats!.net!;
  assert.deepEqual([Math.round(pings[0]), Math.round(delays[0]), resyncs], [33, 50, 0]);
});

/** A link to someone who never answers. */
const silent = (sent: object[] = []) => ({ send: (m: object) => { sent.push(m); }, close() {} }) as unknown as NetLink;

test('online, a screen reader hears the room code, how joining goes and what the opponent does', async () => {
  const p = await openGame(), k = p.game, heard = (what: string) => assert.ok(p.text('announcer').includes(what), `${what}\nin: ${p.text('announcer')}`);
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
  for (const ship of [1, 2]) { theirs(ship, false); heard('Player 2: choosing.'); }
  theirs(3, true);
  heard(`Player 2: ${k.config.ships[3].name}, ready.`);
  theirs(3, false, true);
  heard('Player 2: choosing, switched away.');
  Object.defineProperty(k.editor, 'saving', { value: true });
  k.render();
  heard('No match can start until they have loaded.');

  // They leave in the middle of the fight.
  k.parted = { reason: 'Your opponent left the game.' };
  k.setOverlay('stopped');
  heard('Match ended. Your opponent left the game.');
  k.leaveOnline({ reason: 'Someone left.' });
  heard('Someone left.');
});

test('a spectator hears who switched away, and that only they leave if it lasts', async () => {
  const p = await openGame(), k = p.game;
  k.connectOnline(silent(), 0, 'QXZT');
  const o = k.online!;
  const said = (watching: boolean) => {
    // A match that has stood still for a while, paused by player 1, with player 2 looking elsewhere.
    for (const [name, value] of Object.entries({ watching, longStalled: true, givesUpIn: 5, lock: { pausedBy: 0, watching: true } })) Object.defineProperty(o, name, { value, configurable: true });
    for (const [name, value] of Object.entries({ onlinePaused: true, netWaiting: () => true, spectating: watching })) Object.defineProperty(k, name, { value, configurable: true });
    o.away = [false, true];
    k.setOverlay(null);
    return p.text('announcer');
  };
  const spectator = said(true);
  assert.match(spectator, /Player 1 paused the game\./);
  assert.match(spectator, /Player 2 switched away/);
  assert.match(spectator, /You leave the game if this takes too long\./);
  const player = said(false);
  assert.equal(player.match(/switched away/g)!.length, 1);
  assert.match(player, /The match ends if this takes too long\./);
});

test('someone who opens How to play is not ready any more, and it closes as a match starts, not before', async () => {
  const p = await openGame(), k = p.game, sent: object[] = [];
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

test('after a resync the guest draws the host\'s things as what they are, whatever had their ids', async () => {
  // No rocks, and shots that fly long enough.
  const tweaks: TweakFiles = { 'config/game.json': { asteroids: { count: [0, 0] } }, [TALON]: { primary: { lifetime: 3 } } };
  const { p, r, them } = await joined({ host: tweaks, guest: tweaks }), k = p.game, { views } = k.renderer;
  them.choose(0, 'talon_interceptor');
  r.ready();
  r.run(5);
  // The drift: the guest has rocks the host doesn't, with the ids that the host's next shots get.
  const w = k.world!, s = w.ships[1];
  k.setRendering(true);
  const rocks = [0, 1, 2].map((i) => w.spawnAsteroid({ x: s.x + 300 + i * 100, y: s.y, vx: 0, vy: 0, r: 40 }).id);
  w.loads++; // (so that what it shows of the match, src/foresight.ts, has them too)
  k.tick(1 / 60);
  const before = new Map(views);
  assert.ok(rocks.every((id) => before.has(id)));
  k.setRendering(false); // (what happens until the resync needs no drawing)
  const { held } = them;
  them.held = { ...held, primary: true };
  r.runUntil(() => k.online!.lock!.resyncs > 0, 'the two are out of step');
  them.held = held;
  k.setRendering(true);
  k.tick(1 / 60);
  const shots = k.shown!.projectiles.filter((shot) => rocks.includes(shot.id));
  assert.ok(shots.length > 0);
  for (const shot of shots) assert.notEqual(views.get(shot.id), before.get(shot.id), 'not drawn as a rock');
  for (const ship of k.world!.ships) assert.equal(views.get(ship.id), before.get(ship.id), 'a ship keeps its look');
});

test('an online pause that lands in the middle of a frame leaves the ships clear and still', async () => {
  const { p } = await dueling(hosting), k = p.game, lock = k.online!.lock!, w = k.world!;
  k.setRendering(true);
  Object.assign(w.ships[0], { x: -600, y: 900, vx: 800, vy: 0 });
  Object.assign(w.ships[1], { x: 600, y: 900, vx: -800, vy: 0 });
  // The ships have jumped, and the one frame before the pause isn't enough for the camera to follow.
  k.renderer.updateCamera(w, 0, true);
  k.acc = 0;
  lock.request = 'pause';
  lock.guests[0].pauseFrom = lock.tick + 12;
  const at = () => w.ships.map((s) => k.renderer.shipView(s.id)!.obj.position.x), frame = 10 * w.dt; // the pause takes effect two steps into the second one
  k.tick(frame);
  assert.equal(lock.paused, false);
  k.tick(frame);
  assert.equal(lock.paused, true);
  const spots = k.renderer.shipSpots(w), first = at();
  assert.equal(spots.length, 2);
  for (const s of spots) assert.ok(p.html('id="pause"').includes(`at ${Math.round(s.x)}px ${Math.round(s.y)}px`), 'the dimming has a hole at the ship');
  for (let i = 0; i < 10; i++) { k.tick(1 / 90); assert.deepEqual(at(), first, 'the ships hold still'); }
});

test('a guest whose page stood still for a moment plays what it missed at once', async () => {
  const { p: { game }, r } = await dueling(joined);
  r.run(30);
  const lock = game.online!.lock!;
  const loop = Object.assign(globalThis, { requestAnimationFrame: () => 0 });
  try {
    game.manual = false;
    game.frame(game.last + 1000 / 60);
    // (The host plays on, and its word waits for our page.)
    for (let i = 0; i < 30; i++) r.host.tick(1 / 60);
    r.settle();
    const { tick, backlog } = lock;
    assert.ok(backlog >= 55, `${backlog}`);
    for (const ms of [500, 1000 / 60, 1000 / 60]) game.frame(game.last + ms);
    assert.ok(lock.tick - tick >= 55, `${lock.tick - tick} ticks in three frames`);
  } finally { Reflect.deleteProperty(loop, 'requestAnimationFrame'); }
});

test('the guest\'s ship is drawn where its own keys have it, not where the host last said, and gliding there after a wrong guess', async () => {
  const { p, r, them } = await dueling(joined), k = p.game, { ahead, lock } = k.online!;
  k.setRendering(true);
  let glided = 0;
  them.held = { ...them.held, thrust: true };
  r.play(0.5, 60, 0.05, () => {
    k.renderer.sync(ahead!.world, 0); // (as at a whole step)
    const drawn: { x: number; y: number }[] = [], { sync } = k.renderer;
    k.renderer.sync = function (this: typeof k.renderer, w, dt) { drawn.push(...w.ships.map((s) => ({ x: s.x, y: s.y }))); sync.call(this, w, dt); };
    k.renderer.render(k.shown, 0, 0, 1, ahead!.drift);
    k.renderer.sync = sync;
    ahead!.world.ships.forEach((s, i) => {
      const d = ahead!.drift.get(s.id) ?? { x: 0, y: 0 };
      assert.ok(Math.hypot(drawn[i].x - s.x - d.x, drawn[i].y - s.y - d.y) < 1e-9);
      if (d.x || d.y) glided++;
    });
    assert.ok(ahead!.world.time > lock!.world.time);
  });
  assert.ok(glided > 0);
  // But its replay is shown as it is.
  assert.equal(k.shown, ahead!.world);
  const { game, seats, options } = k.setup!, another = new World(game, seats, options);
  k.switchWorld(another);
  assert.equal(k.shown, another);
});

test('the guest\'s own pause brings up its screen at once, with the ships where it saw them, and going on takes it away with them flying', async () => {
  const { p, r } = await dueling(joined), k = p.game, { ahead, lock } = k.online!, spots: unknown[] = [];
  k.renderer.shipSpots = (w) => { spots.push(w); return []; };
  const frames = (seconds: number, seen: () => void) => r.play(seconds, 60, 0.1, seen);
  const { render } = k.renderer, drawn = new Set<unknown>();
  k.renderer.render = function (this: typeof k.renderer, w, ...rest) { drawn.add(w); render.call(this, w, ...rest); };
  k.setRendering(true);
  frames(0.1, () => {});
  k.setRendering(false);
  assert.deepEqual([...drawn], [ahead!.world]);
  frames(1, () => {});
  k.togglePause();
  frames(0.05, () => {});
  assert.ok(k.onlinePaused && !lock!.paused);
  assert.match(p.text('pause'), /You paused the game/);
  assert.ok(spots.length > 0 && spots.every((w) => w === ahead!.world));
  k.togglePause(); // changed their mind, before the host has heard of any of it
  frames(0.05, () => {});
  assert.ok(!k.onlinePaused);
  const { time } = ahead!.world;
  frames(1, () => {});
  assert.ok(!lock!.paused && !k.onlinePaused);
  assert.ok(ahead!.world.time > time + 0.8);
});

test('the guest\'s low-crew alarm goes by the host\'s word, like its crew bar', async () => {
  const { p, r } = await dueling(joined), k = p.game, { ahead } = k.online!, heard: number[][] = [];
  k.sound.update = (_w, _view, told) => { heard.push(told!.map((s) => s.crew)); };
  ahead!.world.ships[1].crew = 1;
  k.tick(1 / 60);
  assert.deepEqual(heard.at(-1), k.world!.ships.map((s) => s.crew));
  assert.ok(heard.at(-1)![1] > 1);
  r.settle();
});

test('a guest steers by touch from where it sees its ship', async () => {
  const { p } = await dueling(joined), k = p.game, { ahead } = k.online!;
  k.keys.touch[0] = { aim: radians(0.3), thrust: false };
  const off = () => k.touchAim(0, 1)?.off;
  const was = off();
  ahead!.world.ships[1].angle = turned(ahead!.world.ships[1].angle, radians(1));
  assert.notEqual(off(), was);
});

test('only the host is told how long its game waits with keys', async () => {
  for (const [me, told] of [[0, true], [1, false]] as const) {
    const { p } = me ? await dueling(joined) : await dueling(hosting);
    assert.equal(/ms delay/.test(p.text('net-info')), told);
  }
});

test('an online fight counts down at its start and after a pause, on every screen alike, and stands still until then', async () => {
  const host = { 'config/campaign.json': { countdown: 3 } };
  for (const me of [0, 1, SPECTATOR]) {
    const p = await openGame(), { game } = p; // (with none of its own: the host's counts)
    if (me === 0) game.config.campaign.countdown = 3;
    const r = me === 0 ? await meet(game, await browser()) : me === 1 ? await meet(await browser(host), game) : await meet(await browser(host), await browser());
    if (me === SPECTATOR) { r.watch(game as Game & FakeGame); r.settle(); }
    r.ready();
    const shown = () => (p.shows('countdown') ? p.text('countdown') : ''), times = () => r.all((g) => g.shown!.time);
    /** What it says from here on, and for how many seconds. */
    const counted = () => {
      const before = Math.max(...times()), seen: string[] = [];
      let stood = 0;
      r.play(4.5, 60, 0.05, () => {
        const text = shown();
        if (text !== seen.at(-1)) seen.push(text);
        if (['3', '2', '1'].includes(text)) { stood++; assert.ok(game.shown!.time <= before + 0.2, `stands still at ${text}`); }
      });
      assert.deepEqual(seen.filter((text, i) => text || i > 0), ['3', '2', '1', 'Go!', ''], `on the screen of ${me}`);
      assert.ok(Math.abs(stood / 60 - 3) < 0.25, `${stood / 60} s`); // (a guest begins a little later, and catches up)
      assert.ok(Math.min(...times()) > before + 0.5, 'then it goes on');
    };
    counted();
    r.host.togglePause();
    r.run(20);
    assert.ok(r.all((g) => g.onlinePaused).every(Boolean));
    assert.equal(shown(), '', 'not over the pause screen');
    r.host.togglePause();
    counted();
    // A pause half way through it starts it again.
    r.guest.togglePause();
    r.run(20);
    r.guest.togglePause();
    r.run(120);
    r.guest.togglePause();
    r.run(20);
    r.guest.togglePause();
    counted();
    assert.deepEqual(r.all((g) => g.online!.lock!.resyncs), r.all(() => 0), 'the same fight on every screen');
    r.all((g) => g.online && g.leaveOnline());
  }
});

test('someone who comes to watch while an online fight counts down sees the rest of it', async () => {
  const r = await meet(await browser({ 'config/campaign.json': { countdown: 3 } }), await browser());
  r.ready();
  r.run(90);
  const p = await openGame(), { game } = p;
  r.watch(game as Game & FakeGame);
  r.settle();
  r.run(1);
  assert.equal(p.text('countdown'), '2');
  assert.equal(p.all('data-launch="0"').length, 0, 'out of nobody\'s ship');
  r.run(100);
  assert.deepEqual([p.text('countdown'), game.world!.time > 0, r.host.world!.time > 0], ['Go!', true, true]);
});

/** A room whose fights count down for 3 seconds, or `countdown`, in a duel that has just begun. */
async function countingDown(countdown = 3, files: TweakFiles = {}) {
  const r = await meet(await browser({ ...files, 'config/campaign.json': { countdown } }), await browser());
  await r.until(() => r.guest.online!.settled, 'the guest has the config');
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(1);
  return r;
}
/** Seconds since the last countdown started, as the start rings go by. */
const ringAge = (g: Game | FakeGame) => g.waited + g.shown!.time;

test('a guest who is back, and someone who comes to watch, have the start rings close in with everyone else\'s', async () => {
  const r = await countingDown();
  r.run(600);
  r.guestLink.drop();
  const guest = await browser();
  r.rejoin(guest);
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  r.run(30);
  r.host.togglePause();
  r.run(30);
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  r.run(10);
  assert.deepEqual(r.all((g) => g.countdown), ['3', '3', '3']);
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
  assert.deepEqual(r.all((g) => g.countdown), ['3', '3']);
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

test('a guest whose page stalls as the match goes on, and a spectator who takes the host\'s world anew, stand still through the countdown too', async () => {
  const r = await countingDown(), watcher = await browser();
  r.watch(watcher);
  r.settle();
  r.run(240);
  r.host.togglePause();
  r.run(20);
  const { time } = r.host.world!;
  let at = 0;
  r.play(1.6, 60, 0.05, () => {
    if (at === 7) r.host.togglePause(); // (as the guest's page has just stopped)
    if (at++ === 70) watcher.online!.lock!.askForSnapshot();
    for (const g of r.all((x) => x)) assert.ok(g.shown!.time < time + 0.2, `at ${at}: ${g.shown!.time - time}`);
  }, 1, 1, (when, player) => player === 1 && when < 0.6);
  assert.equal(watcher.online!.lock!.resyncs, 1);
  assert.deepEqual(r.all((g) => g.countdown), ['2', '2', '2']);
});
