// Pausing an online match, as a player's screens show it (screens.test.ts): Esc and Back, the other player's pause,
// switching away and losing the focus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import { pressBack } from '../../unit/support/fakes/page.ts';
import { seatKept } from '../../unit/src/online/seat-kept.ts';
import type { Game } from '../../src/app/main.ts';
import {
  hosting,
  joined,
  type Hosting,
  type Joined,
  dueling,
  SEATS,
  justPaused,
  hostWins,
  alone,
  byTouch,
} from './screens.set-up.ts';
import { addWatcher } from '../../unit/src/online/online-room.ts';

/** The same with How to play opened at once, and the pause now at the host. */
async function readingAsPauseArrives() {
  const m = await justPaused();
  m.p.game.openSidePage('howToPlay');
  m.r.run(20);
  return m;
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

for (const [me, [seat, sit]] of SEATS.entries()) {
  /** A duel with one watching, on this player's screen. */
  const watched = async () => {
    const m = await sit();
    await addWatcher(m.r);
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
    p.assertSays('over', seat === 'host' ? 'You win!' : 'You lose');
    assert.equal(p.game.online!.fight.hostTicks!.resyncs, 0);
  });
}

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
  assert.ok(p.disabled('id="btn-resume"'));
  alone(p, 3);
  for (const key of ['Enter', 'Escape']) p.press(key);
  assert.equal(p.game.online!.fight.hostTicks!.request, null);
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

/** The other player is lost too: their seat is held for them, and no more is known of where they look. */
function loseThemToo(p: BareGame): void {
  p.game.online!.guestSeat.kept = seatKept('lost');
  p.game.online!.away = [false, false];
  p.game.render();
}

test('a player who is lost as well as away is not said to leave the game free to resume', async () => {
  const { p } = await theySwitchedAway();
  alone(p, 3);
  loseThemToo(p);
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

test('losing the focus pauses nothing online', async () => {
  const { p, r } = await dueling(joined);
  p.blur();
  r.run(30);
  assert.equal(p.game.onlinePaused, false);
});

/** The two ships are far from where they were, and the one frame before a pause isn't enough for the camera to follow. */
function shipsJustJumped(k: Game): void {
  const w = k.world!;
  Object.assign(w.ships[0], { x: -600, y: 900, vx: 800, vy: 0 });
  Object.assign(w.ships[1], { x: 600, y: 900, vx: -800, vy: 0 });
  k.renderer.updateCamera(w, 'at once');
}

/** The host has asked for a pause, which takes effect this many ticks from now. */
function pauseDueIn(k: Game, ticks: number): void {
  const hostTicks = k.online!.fight.hostTicks!;
  k.acc = 0;
  hostTicks.request = 'pause';
  hostTicks.guests[0].pauseFrom = hostTicks.tick + ticks;
}

/** Where each ship's model is in the scene, across. */
const modelsAt = (k: Game) => k.world!.ships.map((s) => k.renderer.shipView(s.id)!.obj.position.x);

/** Fail unless the dimming of the pause screen leaves this spot clear. */
const assertLeftClear = (p: BareGame, spot: { x: number; y: number }) =>
  assert.ok(
    p.html('class="veil').includes(`at ${Math.round(spot.x)}px ${Math.round(spot.y)}px`),
    'the dimming has a hole at the ship',
  );

test('an online pause that lands in the middle of a frame leaves the ships clear and still', async () => {
  const { p } = await dueling(hosting),
    k = p.game,
    hostTicks = k.online!.fight.hostTicks!,
    w = k.world!;
  k.setRendering(true);
  shipsJustJumped(k);
  pauseDueIn(k, 12);
  const frame = 10 * w.dt; // the pause takes effect two steps into the second one
  k.tick(frame);
  assert.equal(hostTicks.paused, false);
  k.tick(frame);
  assert.equal(hostTicks.paused, true);
  const spots = k.renderer.shipSpots(w),
    first = modelsAt(k);
  assert.equal(spots.length, 4); // each ship, and its mark
  for (const s of spots) assertLeftClear(p, s);
  for (let i = 0; i < 10; i++) {
    k.tick(1 / 90);
    assert.deepEqual(modelsAt(k), first, 'the ships hold still');
  }
});

for (const [seat, sit] of SEATS)
  test(`Android's Back pauses the duel for both, pressed by the ${seat}`, async () => {
    const { p, r, them } = await dueling<Hosting | Joined>(sit);
    byTouch(p);
    assert.ok(pressBack());
    r.run(30);
    assert.deepEqual([p.game.onlinePaused, them.onlinePaused], [true, true]);
  });
