// A gauntlet for two online, as both players see it: marks, offers, the result, and leaving.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { browser, meet, Room } from '../../unit/src/online/room.ts';
import { resume } from '../../unit/src/online/online-room.ts';
import { replayShows, highlighted } from '../support/scene-game.ts';
import { filled } from './screens.set-up.ts';
import type { NetLink } from '../../src/online/net.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { OnlineGame } from '../../src/online/online-game.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { inLine, fighting, run, finish, win, inStep, backAgain } from '../../unit/src/online/online-gauntlet.set-up.ts';
import { HOST, otherPlayer, PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';
type AnyRoom = Room<OnlineGame & { tick(dt: number): void }, OnlineGame & { tick(dt: number): void }>;

/** A run whose host sees it in the real game, drawn. */
async function drawnRun() {
  const p = await openGame({ tweaks: inLine() }),
    r = fighting(await meet(p.game, await browser()));
  p.game.setRendering(true);
  return { p, r };
}
/** How many ships have a marker: under them, and in the HUD's boxes. */
function markers(p: BareGame): [ships: number, boxes: number] {
  const { game } = p;
  game.tick(1 / 60);
  return [
    game.world!.ships.filter((s) => game.renderer.shipView(s.id)?.mark.mesh.visible).length,
    [...p.html('id="hud"').matchAll(/<svg class="mark /g)].length,
  ];
}

test('every ship has a marker while two fly a run', async () => {
  const { p } = await drawnRun();
  assert.deepEqual(markers(p), [4, 4]);
});

/** ...whose guest was lost, and the host carried on with a computer wingman. */
async function drawnWithWingman() {
  const { p, r } = await drawnRun();
  r.hostLink.drop();
  p.game.online!.gauntlet.carryOn();
  return p;
}

test('the markers go in the middle of a fight as the computer takes over for a lost partner', async () => {
  assert.deepEqual(markers(await drawnWithWingman()), [0, 0]);
});

test('there are still no markers on the result of a run that was ended with a computer wingman', async () => {
  const p = await drawnWithWingman(),
    { game } = p;
  finish(game, 0, 0, 9, 9);
  p.tickUntil(() => game.state !== 'playing', 60);
  assert.equal(game.state, 'over');
  assert.deepEqual(markers(p), [0, 0]);
});

// ---------------------------------------------------------------- what each of them sees and presses

/** The real game hosts, or has joined. */
async function seated(seat: 'host' | 'guest') {
  const p = await openGame(),
    other = await browser();
  inALine(p.game.config);
  other.myName = 'Ann';
  const r = (seat === 'host' ? await meet(p.game, other) : await meet(other, p.game)) as unknown as AnyRoom;
  return { p, r, other };
}
/** What the screen between two fights says of each player. */
const columns = (p: BareGame) =>
  p
    .all('data-player')
    .filter((html) => html.includes('data-offer'))
    .map(words);
/** Which of player `i`'s three offers are greyed out. */
const greyedOut = (p: BareGame, i: number) => [0, 1, 2].map((k) => p.disabled(`data-offer="${i}.${k}"`));

/** Which ships have a start ring that shows. */
const ringed = (game: BareGame['game']) =>
  game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight?.mesh.visible);

for (const seat of ['host', 'guest'] as const)
  test(`the start rings close in on the two players' ships, not on the computers', as the ${seat} sees them`, async () => {
    const {
      p: { game },
      r,
    } = await seated(seat);
    game.setRendering(true);
    fighting(r);
    assert.deepEqual(highlighted(game), [true, true, false, false]);
  });

/** Win this fight and begin the next. */
function nextFight(host: OnlineGame, play: (frames: number) => void, pick: () => void) {
  const until = (state: string) => {
    for (let i = 0; i < 400 && host.state !== state; i++) play(1);
    assert.equal(host.state, state);
  };
  finish(host, 9, 9);
  until('between');
  pick();
  until('playing');
  play(12);
}
/**
 * The real game in the `seat` has lost the other player in the first fight of a run, drawn, and is 12 frames into
 * the second, where the computer flies their ship.
 */
async function secondFightWithWingman(seat: 'host' | 'guest') {
  const { p, r } = await seated(seat),
    { game } = p;
  game.setRendering(true);
  fighting(r);
  (seat === 'host' ? r.hostLink : r.guestLink).drop();
  game.online!.gauntlet.carryOn();
  nextFight(
    game,
    (n) => p.tick(n),
    () => game.coop.choose(game.online!.me, 0),
  );
  return { p, game };
}
/** The fight ends, and its replay plays from the start. */
async function watchReplay(p: BareGame) {
  const { game } = p;
  finish(game);
  p.tickUntil(() => game.state === 'over', 400);
  assert.equal(game.online!.gauntlet.wingman, null);
  game.rewatch.watch();
  await replayShows(game);
  p.tick(2);
  assert.ok(game.overlay === 'replay' && game.world!.time < 1);
}

// (Grouped: drawing the fights takes over a second, and the replay needs the run that was flown.)
test('no start ring closes in on the ship that the computer flies for the gone guest', async () => {
  const { p, game } = await secondFightWithWingman('host');
  assert.deepEqual(ringed(game), [true, false, false, false]);
  // Nor in the replay, with the room open for someone else by then.
  await watchReplay(p);
  assert.deepEqual(ringed(game), [true, false, false, false]);
});

test('no start ring closes in on the ship that the computer flies for the gone host', async () => {
  const { game } = await secondFightWithWingman('guest');
  assert.deepEqual(ringed(game), [false, true, false, false]);
});

// (Someone who watches hears that the computer flies only after the fight has come. Grouped, as drawing is slow.)
test('a spectator sees no start ring on the computer wingman, and sees it again once the guest is back', async () => {
  const r = await run(),
    { game } = await openGame(),
    { host } = r;
  inALine(game.config);
  r.watch(game as unknown as FakeGame);
  r.settle();
  game.setRendering(true);
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  nextFight(
    host,
    (n) => r.run(n),
    () => host.coop.choose(PLAYER_1, 0),
  );
  assert.deepEqual(
    [game.state, game.flyers.names[1], ringed(game)],
    ['playing', 'Computer wingman', [true, false, false, false]],
  );
  resume(await backAgain(r));
  r.settle();
  nextFight(
    host,
    (n) => r.run(n),
    () => {
      host.coop.choose(PLAYER_1, 0);
      r.guest.coop.choose(PLAYER_2, 0);
    },
  );
  assert.deepEqual([game.state, ringed(game)], ['playing', [true, true, false, false]]);
});

test('a spectator of a run that the computer flies on with is told who pauses it, not that the guest is back', async () => {
  const r = await run(),
    p = await openGame();
  inALine(p.game.config);
  r.watch(p.game as unknown as FakeGame);
  r.settle();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  r.run(30);
  r.host.togglePause();
  r.run(20);
  p.assertSays('pause', 'Player 1 paused the game.');
});

test('the menu online has the gauntlet for two, and no run for one', async () => {
  const { p, r } = await seated('host');
  p.game.setMode('gauntlet');
  r.settle();
  assert.deepEqual(
    r.all((g) => [g.mode, g.coop.isPicked, g.gauntlet.today]),
    [
      ['gauntlet', true, false],
      ['gauntlet', true, false],
    ],
  );
  assert.ok(!p.shows('open-seats') && !p.shows('btn-remove-player'));
  assert.equal(p.all('data-player').length, 2);
  p.press('Quote');
  assert.ok(p.game.coop.isPicked, "player 2's key sends nobody off");
});

for (const [me, seat] of [
  [HOST, 'host'],
  [PLAYER_2, 'guest'],
] as const) {
  const them = otherPlayer(me);
  /** The real game in the `seat`, between the first fight and the second. */
  const choosing = async () => {
    const { p, r } = await seated(seat);
    fighting(r);
    win(r, 9, 9);
    p.tick(70);
    return { p, r };
  };
  /** ...where this player has picked their second offer. */
  const picked = async () => {
    const { p, r } = await choosing();
    p.press('KeyK');
    p.press('KeyF');
    r.settle();
    return { p, r };
  };

  test(`the ${seat}'s screen between two fights marks its own column, the only one whose offers it can press`, async () => {
    const { p } = await choosing();
    assert.match(columns(p)[me], /\(you\)/);
    assert.match(columns(p)[them], /^Ann ?Choosing/);
    assert.deepEqual(greyedOut(p, them), [true, true, true]);
    assert.deepEqual(greyedOut(p, me), [false, false, false]);
    assert.equal(p.text('btn-between-quit'), 'Leave online game (hold Esc)');
  });

  test(`between two fights, the ${seat}'s Leave in the status line has to be held`, async () => {
    const { p } = await choosing();
    assert.equal(p.text('btn-leave'), 'Leave (hold)');
  });

  test(`holding the ${seat}'s Leave below the offers does not fill the status line's`, async () => {
    const { p } = await choosing();
    p.game.holdButton('leave');
    p.tick(10);
    assert.deepEqual(
      ['btn-between-quit', 'btn-leave'].map((id) => filled(p, id)),
      [true, false],
    );
  });

  test(`letting go of one Leave does not cut short a hold of the other, on the ${seat}'s screen`, async () => {
    const { p } = await choosing();
    p.game.holdButton('hangUp');
    p.game.releaseButton('leave');
    p.game.holdOn(1.1);
    assert.equal(p.game.online, null);
  });

  test(`the ${seat} picks with either set of keys, and both screens have the pick`, async () => {
    const { p, r } = await choosing();
    p.press('KeyK');
    assert.equal(p.game.coop.choice[me], 1);
    p.press('KeyF');
    r.settle();
    assert.deepEqual(
      r.all((g) => g.coop.run!.picked[me]),
      [1, 1],
    );
    assert.ok(columns(p)[me].includes('Ready'), columns(p)[me]);
    p.assertSays('announcer', 'picked');
  });

  test(`the ${seat} sees that the other has picked`, async () => {
    const { p, r } = await choosing();
    (me === HOST ? r.guest : r.host).coop.choose(them, 1);
    r.settle();
    assert.ok(columns(p)[them].includes('Ready'), columns(p)[them]);
  });

  test(`the ${seat} can still leave the run after picking`, async () => {
    const { p } = await picked();
    assert.equal(p.text('btn-between-quit'), 'Leave online game (hold Esc)');
  });

  test(`the next fight begins in step for the ${seat} once the other picks too`, async () => {
    const { p, r } = await picked();
    (me === HOST ? r.guest : r.host).coop.choose(them, 0);
    r.settle();
    assert.equal(p.game.state, 'playing');
    r.run(30);
    inStep(r);
  });
}

/** The real game hosts a run in its first fight. */
async function hosting() {
  const seat = await seated('host');
  fighting(seat.r);
  return seat;
}
/** ...whose guest was lost, half a second ago. */
async function hostLosesGuest() {
  const seat = await hosting();
  seat.r.hostLink.drop();
  seat.p.tick(30);
  return seat;
}
/** ...and the host carried on. */
async function hostCarriedOn() {
  const seat = await hostLosesGuest(),
    { p } = seat;
  p.tick(60);
  p.press('Enter');
  p.tick(5);
  return seat;
}

test('the host of a run whose guest is lost in a fight is offered to carry on or to end it', async () => {
  const { p } = await hostLosesGuest();
  assert.equal(
    p.text('net-wait'),
    'Ann lost connection. Waiting for them to come back...Carry on with a computer wingman (Enter)End the run (hold Esc)',
  );
  p.assertSays('announcer', 'Ann lost connection');
});

test('Enter has the computer fly on for a lost guest', async () => {
  const { p } = await hostCarriedOn();
  assert.ok(!p.shows('net-wait') && p.game.online!.gauntlet.covered);
});

test('a run flown on with the computer can be paused and resumed', async () => {
  const { p } = await hostCarriedOn();
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, true);
  p.press('Escape');
  p.tick(5);
  assert.equal(p.game.onlinePaused, false);
});

/** A run that the host paused, whose guest was then lost. */
async function pausedThenLost() {
  const seat = await hosting(),
    { p, r } = seat;
  p.press('Escape');
  r.run(20);
  assert.ok(p.shows('pause'));
  r.hostLink.drop();
  p.tick(80);
  return seat;
}

test('a host can carry on from a pause too, and the fight goes on at once', async () => {
  const { p } = await pausedThenLost();
  assert.ok(p.shows('btn-carry-on'));
  p.press('Enter');
  p.tick(5);
  assert.deepEqual([p.game.onlinePaused, p.game.online!.gauntlet.covered], [false, true]);
});

/** The guest left between two fights. */
async function leftBetween() {
  const seat = await hosting(),
    { p, r } = seat;
  win(r, 9, 9);
  r.guest.goingOnline.leave();
  r.settle();
  p.tick(70);
  return seat;
}

test('a host whose guest left between two fights is offered to carry on or to end the run', async () => {
  const { p } = await leftBetween();
  p.assertSays('gauntlet-between', 'Ann left the game.Carry on with a computer wingman (Enter)End the run (hold Esc)');
});

/** The guest is lost between two fights, and may still come back. */
async function lostWhileChoosing() {
  const seat = await hosting(),
    { p, r } = seat;
  win(r, 9, 9);
  r.hostLink.drop();
  p.tick(70);
  return seat;
}
test('a host who chooses while its guest is lost sees that nobody can join any more, until somebody can', async () => {
  const { p, r } = await lostWhileChoosing(),
    notice = 'nobody can join with your room code any more.';
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'gone');
  p.assertSays('gauntlet-between', notice);
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'back');
  p.assertNeverSays('gauntlet-between', notice);
});

const where = ({ game }: BareGame) => [game.state, game.overlay];

test('what a win offers is heard as the player settles on it, and not as the other does', async () => {
  const { p, r } = await hosting(),
    acted = mock.method(p.game.sound, 'acted', () => {}).mock;
  win(r, 9, 9);
  p.tick(70);
  r.guest.online!.gauntlet.choose(0);
  r.settle();
  assert.equal(acted.callCount(), 0);
  p.game.coop.choose(PLAYER_1, 0);
  assert.deepEqual(acted.calls[0].arguments, ['upgraded']);
});

test('between two fights with the guest there, nothing offers to stop waiting', async () => {
  const { p, r } = await hosting();
  win(r, 9, 9);
  p.tick(70);
  assert.deepEqual([...where(p), p.shows('btn-stop-waiting')], ['between', 'gauntlet', false]);
});

test('between two fights a host whose guest is lost can hold a button to end the run', async () => {
  const { p } = await lostWhileChoosing();
  p.assertSays('gauntlet-between', 'Ann lost connection. Waiting for them to come back...');
  assert.equal(p.text('btn-stop-waiting'), 'End the run (hold Esc)');
});

test('the button to stop waiting, let go of too early, does nothing', async () => {
  const { p } = await lostWhileChoosing(),
    { game } = p;
  game.holdButton('stopWaiting');
  p.tick(30);
  game.releaseButton('stopWaiting');
  p.tick(90);
  assert.deepEqual(where(p), ['between', 'gauntlet']);
});

test('a tap of Esc does nothing to the wait between two fights', async () => {
  const { p } = await lostWhileChoosing();
  p.press('Escape');
  p.tick(5);
  assert.deepEqual(where(p), ['between', 'gauntlet']);
});

/** Fail unless the bar of this held button is about half way across it. */
const assertHalfFilled = (p: BareGame, id: string) => assert.match(p.html(`id="${id}"`), / (49|50|51)[.\d]*%/);

test('Esc held fills the button that stops the wait', async () => {
  const { p } = await lostWhileChoosing();
  p.down('Escape');
  p.tick(30);
  assertHalfFilled(p, 'btn-stop-waiting');
});

for (const [how, hold] of [
  ['the button', (p) => p.game.holdButton('stopWaiting')],
  ['Esc', (p) => p.down('Escape')],
] as [string, (p: BareGame) => void][]) {
  test(`between two fights, holding ${how} stops the wait, and keeps the room`, async () => {
    const { p } = await lostWhileChoosing();
    hold(p);
    p.tick(66);
    assert.equal(p.game.online!.waiting, true);
  });
}

test('a computer wingman taken on between two fights is ready, and nothing more is offered', async () => {
  const { p } = await leftBetween();
  p.press('Enter');
  assert.match(columns(p)[1], /^Computer wingman ?Ready/);
  assert.ok(!p.shows('btn-carry-on') && !p.shows('btn-stop-waiting'));
});

/** The real game has joined a run, and lost its host. */
async function guestLosesHost() {
  const { p, r } = await seated('guest'),
    { game } = p;
  fighting(r);
  game.lobby.join = async (_code, back = null) => {
    game.lobby.back = back;
  }; // (no matchmaking here)
  r.guestLink.drop();
  p.tick(70);
  return { p, game };
}
/** ...and then heard that it could not get back. */
async function gaveUpGettingBack() {
  const lost = await guestLosesHost(),
    { game } = lost;
  game.lobby.back = null;
  game.lobby.setStatus('Could not get back into the fight.', { isError: true });
  return lost;
}
/** ...and pressed Enter, to play on alone. */
async function playsAlone() {
  const lost = await gaveUpGettingBack(),
    { p } = lost;
  p.press('Enter');
  p.tick(5);
  return lost;
}
test('a guest whose host is lost is told that the run waits, and that the game tries to get back', async () => {
  const { p } = await guestLosesHost();
  assert.equal(
    p.text('stopped'),
    'The run waitsLost the connection to Ann. Trying to get back to them...Carry on with a computer wingman (Enter)End the run (Esc)',
  );
  p.assertSays('announcer', 'The run waits. Lost the connection to Ann.');
});

test('a guest who cannot get back into the run is told so', async () => {
  const { p } = await gaveUpGettingBack();
  p.assertSays('stopped', 'Lost the connection to Ann. Could not get back into the fight.');
});

test('Enter has a guest who lost their host play on alone', async () => {
  const { p, game } = await playsAlone();
  assert.ok(!p.shows('stopped'));
  assert.equal(game.state, 'playing');
});

for (const key of ['KeyW', 'KeyI']) {
  test(`a guest playing on alone flies their ship with ${key}`, async () => {
    const { p, game } = await playsAlone();
    p.down(key);
    p.tick(2);
    assert.equal(game.world!.ships[1].thrusting, true);
  });
}

test('a guest who plays on alone no longer tries to get back to the host', async () => {
  const { p, game } = await guestLosesHost();
  assert.ok(game.lobby.back);
  p.press('Enter');
  assert.equal(game.lobby.back, null);
});

test('a guest who plays on alone between two fights is not offered it again', async () => {
  const { p, r } = await seated('guest');
  fighting(r);
  win(r, 9, 9);
  r.guestLink.drop();
  p.tick(70);
  assert.ok(p.shows('btn-carry-on'));
  p.press('Enter');
  assert.deepEqual([p.game.state, p.shows('btn-carry-on')], ['between', false]);
});

/** ...whose player then looks at another window. */
async function looksAway() {
  const lost = await playsAlone();
  lost.p.blur();
  return lost;
}

test('a run played alone pauses when its player looks away, as a run at home does', async () => {
  const { game } = await looksAway();
  assert.equal(game.state, 'paused');
});

test('the pause of a run played alone offers to end the run, held, and tells of no connection', async () => {
  const { p } = await looksAway();
  p.assertSays('pause', 'End the run (hold)');
  assert.ok(!p.shows('net-info'));
});

test('Esc resumes a run played alone', async () => {
  const { p, game } = await looksAway();
  p.press('Escape');
  assert.equal(game.state, 'playing');
});

/** A run that a guest played alone, both ships now destroyed. */
async function playedAloneToTheEnd() {
  const lost = await playsAlone(),
    { p, game } = lost;
  p.strike(0, 1);
  p.tickUntil(() => game.state === 'over', 400);
  return lost;
}

test('the result of a run played alone says whose connection was lost', async () => {
  const { p } = await playedAloneToTheEnd();
  p.assertSays('over', 'Lost the connection to Ann.');
});

test('the result of a run played alone offers no rematch', async () => {
  const { p } = await playedAloneToTheEnd();
  assert.ok(!p.shows('btn-carry-on') && !p.shows('btn-rematch'));
});

test('the result of a run played alone is left with Esc', async () => {
  const { p, game } = await playedAloneToTheEnd();
  p.tick(70);
  p.press('Escape');
  assert.deepEqual([game.state, game.online], ['menu', null]);
});

/** A guest's fight in which the host, who switched away, has been gone for a while: the game is paused. */
async function hostLooksElsewhere() {
  const { p, r, other } = await seated('guest');
  fighting(r);
  other.hide();
  r.settle();
  p.tick(200);
  return p;
}

test('in an online pause, Enter is for the button it highlights: it never leaves a host who only looks elsewhere', async () => {
  const p = await hostLooksElsewhere();
  assert.equal(p.text('btn-carry-on'), 'Carry on with a computer wingman', 'the button is there, without the key');
  p.press('Enter');
  p.press('KeyS');
  p.tick(5);
  assert.deepEqual([p.game.online!.gauntlet.alone, p.game.onlinePaused], [false, true]);
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.online], ['menu', null], 'that was "Leave online game"');
});

test('in the pause of a host whose guest is lost, the keys can go to "Leave online game"', async () => {
  const { p } = await pausedThenLost();
  p.press('KeyS');
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.online], ['menu', null]);
});

/** The real game has just been offered to carry on with a computer: its host has gone quiet, or its guest is lost. */
async function justOfferedToCarryOn(how: 'quiet' | 'lost') {
  const { p, r } = await seated(how === 'quiet' ? 'guest' : 'host');
  fighting(r);
  if (how === 'quiet') {
    r.hostLink.silence();
    p.tickUntil(() => p.game.online!.gauntlet.mayCarryOn, 400);
  } else r.hostLink.drop();
  return p;
}

for (const [how, what] of [
  ['quiet', 'to a guest whose host has gone quiet'],
  ['lost', 'to a host whose guest is lost'],
] as const) {
  test(`an Enter pressed just as carrying on is offered ${what} does nothing`, async () => {
    const p = await justOfferedToCarryOn(how);
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.gauntlet.covered, false);
    p.tick(70);
    p.press('Enter');
    p.tick(2);
    assert.equal(p.game.online!.gauntlet.covered, true);
  });
}

/** A guest whose host has gone quiet has opened the box to leave from, with Esc. */
async function askedToKeepWaiting() {
  const p = await justOfferedToCarryOn('quiet');
  p.tick(70);
  p.press('Escape');
  p.tick(2);
  assert.equal(p.game.waitMenu, true);
  return p;
}

test('in the box to leave from, Enter keeps waiting instead of carrying on', async () => {
  const p = await askedToKeepWaiting();
  p.press('Enter');
  p.tick(2);
  assert.deepEqual([p.game.waitMenu, p.game.online!.gauntlet.covered], [false, false]);
});

/** A guest who flies on alone, having lost their host, in a pause. */
async function pausedFlyingOnAlone() {
  const { p, r } = await seated('guest'),
    { game } = p;
  fighting(r);
  r.guestLink.drop();
  game.online!.gauntlet.carryOn();
  game.togglePause();
  return game;
}

test('a guest who flies on alone sees no cloaked computers in a pause', async () => {
  const game = await pausedFlyingOnAlone(),
    players = game.world!.ships.slice(0, 2).map((s) => s.id);
  assert.deepEqual([game.state, [...game.playersShips()]], ['paused', players]);
});

test('a guest who flies on alone keeps the run when the browser keeps the page', async () => {
  const game = await pausedFlyingOnAlone();
  game.pageClosing(true);
  assert.deepEqual([game.state, !!game.coop.run, game.online!.gauntlet.alone], ['paused', true, true]);
});
