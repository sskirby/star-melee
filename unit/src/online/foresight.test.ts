// What a guest sees of an online game: the fight ahead of the host's word (src/online/foresight.ts), in a room with a lag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, type Room } from './room.ts';
import { fakeSound } from '../sound/fakes/synth.ts';
import { byId, duel, stillShot } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import { together } from '../../../src/online/foresight.ts';
import { radians } from '../../../src/maths/angles.ts';
import { NO_SIDE, THEIRS } from '../../../src/sim/world/sides.ts';
import { placePlatforms } from '../../../src/sim/hazards/platform.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { SimEvent } from '../../../src/sim/world/entities.ts';
import type { FakeGame } from './fakes/game.ts';
import { speedOf } from '../../../src/sim/space/motion.ts';
import { onNextStep, whereShipsAre } from './steps.set-up.ts';
import { keys } from './host-ticks.set-up.ts';
import { shipNumber, type ShipNumber } from '../../../src/sim/world/seats.ts';
import { PLAYER_2 } from '../../../src/config/players.ts';

const WAY = 0.075; // seconds one way

/** Two players who picked ships that fire shots. */
async function twoGunships() {
  const r = await room();
  r.host.pick({ ship: 'iron_swarm' });
  r.guest.pick({ ship: 'chrome_raider' });
  r.settle();
  return r;
}

/** A duel under way for a while, with the lag above. */
async function flying(seconds = 5) {
  const r = await twoGunships();
  r.ready();
  r.play(seconds, 60, WAY);
  const { online } = r.guest,
    ahead = online!.fight.ahead!;
  return {
    r,
    ahead,
    hostTicks: online!.fight.hostTicks!,
    play: (s: number, seen?: () => void) => r.play(s, 60, WAY, seen),
  };
}
/** Where ship `i` is drawn. */
const drawn = (ahead: { world: Fight; drift: ReadonlyMap<number, { x: number; y: number }> }, i: number) => {
  const s = ahead.world.ships[i],
    d = ahead.drift.get(s.id) ?? { x: 0, y: 0 };
  return { x: s.x + d.x, y: s.y + d.y };
};
/** Follows ship `i` as it is drawn: how much further it has moved since the last look than it flies in 1/`rate` s. */
function follow(ahead: Parameters<typeof drawn>[0], i: number, rate: number): () => number {
  let last = drawn(ahead, i);
  return () => {
    const now = drawn(ahead, i),
      { arena } = ahead.world,
      leap = Math.hypot(arena.dx(last, now), arena.dy(last, now)) - speedOf(ahead.world.ships[i]) / rate;
    last = now;
    return leap;
  };
}
/** Call once a frame: how many ticks the guess has played since the last call. */
function ticksPlayed(ahead: { tick: number }): () => number {
  let { tick } = ahead;
  return () => {
    const played = ahead.tick - tick;
    ({ tick } = ahead);
    return played;
  };
}
/** The guest's key messages are lost for the first `frames` frames. Call what is returned after each: how many have gone by. */
function loseKeys(r: Room, frames: number): () => number {
  let gone = 0;
  r.guestLink.loses = (m) => m.type === 'in' && gone < frames;
  return () => ++gone;
}
/** Ship `i` is destroyed in the host's fight and in the guest's copy of it. */
function loseShip(r: Room, i: number): void {
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[i], 1000);
}
/** The guest's copy counts as loaded anew, so the guess is made afresh from it when it next looks. */
function loadAnew(world: Fight): void {
  world.loads++;
}
/** Notes where the guess had the ships at each tick, and has `check` compare with the truth once it gets there. */
function compare(r: Room<FakeGame, FakeGame>, check: (guess: number[][], truth: number[][], t: number) => void) {
  const { ahead, hostTicks } = r.guest.online!.fight,
    at = new Map<number, number[][]>(),
    was = hostTicks!.onTick;
  hostTicks!.onTick = (t, a, b) => {
    was?.(t, a, b);
    const g = at.get(t);
    if (g) check(g, whereShipsAre(hostTicks!.world), t);
  };
  return () => {
    at.set(ahead!.tick, whereShipsAre(ahead!.world));
  };
}

/** Whether the guest's ship has turned since this was asked for. */
function hasTurned(w: Fight): () => boolean {
  const from = w.ships[1].angle;
  return () => w.ships[1].angle !== from;
}
/** Plays for `seconds`: the first frame after which each of these was so (0: never). */
function firstFrames(
  play: (s: number, seen: () => void) => void,
  seconds: number,
  ...sos: (() => boolean)[]
): number[] {
  const first = sos.map(() => 0);
  let frames = 0;
  play(seconds, () => {
    frames++;
    sos.forEach((so, i) => {
      if (so()) first[i] ||= frames;
    });
  });
  return first;
}

test("the guest's ship answers its keys in the next frame or two, long before the host's word on them", async () => {
  const { r, ahead, hostTicks, play } = await flying();
  const seen = hasTurned(ahead.world),
    told = hasTurned(hostTicks.world);
  r.guest.held = keys({ left: true });
  const [seenAt, toldAt] = firstFrames(play, 1, seen, told);
  assert.ok(seenAt >= 1 && seenAt <= 2, `seen after ${seenAt} frames`);
  assert.ok(toldAt >= 9, `the host's word came after ${toldAt} frames`);
  assert.equal(r.host.online!.fight.ahead, null);
});

test('while the host holds the same keys, the guess is exactly what comes', async () => {
  const { r, ahead, play } = await flying();
  r.host.held = keys({ thrust: true, left: true });
  play(1);
  let compared = 0;
  const note = compare(r, (guess, truth) => {
    compared++;
    assert.deepEqual(guess, truth);
  });
  const { revisions } = ahead;
  play(1, () => {
    note();
    r.guest.held = keys({ thrust: compared % 20 < 9, right: compared % 30 < 14, primary: compared % 25 < 4 });
  });
  assert.ok(compared > 40, `compared ${compared}`);
  assert.equal(ahead.revisions, revisions);
});

/** How far off its place ship `i` is drawn, while it glides there. */
const driftOf = (ahead: { world: Fight; drift: ReadonlyMap<number, { x: number; y: number }> }, i: number) =>
  ahead.drift.get(ahead.world.ships[i].id);
const howFar = ({ x, y }: { x: number; y: number }) => Math.hypot(x, y);

/** The host starts to thrust, which the guest learns of late: the most its ship is drawn off its place, and moves in a frame beyond its flight. */
async function hostStartsThrusting() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  const { revisions } = ahead,
    leap = follow(ahead, 0, 60);
  let most = 0,
    off = 0;
  r.host.held = keys({ thrust: true });
  play(1.5, () => {
    most = Math.max(most, leap());
    off = Math.max(off, howFar(driftOf(ahead, 0) ?? { x: 0, y: 0 }));
  });
  return { ...flight, revisions, most, off };
}

test('when the host does something else, the guess follows and its ship glides to its new place', async () => {
  const { ahead, revisions, most, off } = await hostStartsThrusting();
  assert.ok(ahead.revisions > revisions);
  assert.ok(off > 0.5, `it was ${off} off`);
  assert.ok(most < off / 2, `it moved ${most} further in a frame than it flew`);
  assert.ok(howFar(driftOf(ahead, 0)!) < 0.01);
});

test('once the guess has followed the host, it is the truth again', async () => {
  const { r, hostTicks, play } = await hostStartsThrusting();
  const note = compare(r, (guess, truth) => assert.deepEqual(guess, truth));
  play(1, note);
  assert.equal(hostTicks.resyncs, 0);
});

/** The ships that this player's one press of fire is heard from on the guest's side, and after how many frames. */
async function heardFiring(who: 'host' | 'guest') {
  const { r, play } = await flying(),
    g = r[who];
  const heard: { id: number; at: number }[] = [];
  let frames = 0;
  r.guest.happened = (ev) => {
    if (ev.type === 'ability') heard.push({ id: ev.id, at: frames });
  };
  g.held = keys({ primary: true });
  play(1.5, () => {
    frames++;
    g.held = keys();
  });
  return { r, heard };
}

test("a shot of the guest's is heard as it is fired, and once", async () => {
  const { r, heard } = await heardFiring('guest');
  assert.deepEqual(
    heard.map((h) => h.id),
    [r.guest.world!.ships[1].id],
  );
  assert.ok(heard[0].at <= 1, `after ${heard[0].at} frames`);
});

test("a shot of the host's, which the guest could not foresee, is heard once", async () => {
  const { r, heard } = await heardFiring('host');
  assert.deepEqual(
    heard.map((h) => h.id),
    [r.guest.world!.ships[0].id],
  );
});

/** A blow that never came, which the guest's guess alone has its own ship take, and the ships that are then seen to blow up. */
async function guessedBlow() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  const booms: { x: number; y: number; frame: number }[] = [];
  let frame = 0;
  const mine = ahead.world.ships[1];
  r.guest.happened = (ev) => {
    if (ev.type === 'explosion' && ev.what === 'ship') booms.push({ x: ev.x, y: ev.y, frame });
  };
  ahead.world.damageShip(mine, 1000);
  assert.equal(mine.alive, true);
  play(0.5, () => frame++);
  return { ...flight, mine, booms };
}

test('nobody is seen to lose their ship before the host says so', async () => {
  const { mine, booms } = await guessedBlow();
  assert.deepEqual([booms.length, mine.alive, mine.crew], [0, true, mine.crewMax]);
});

test('a ship that both sides have lost is seen to blow up once, where it was drawn', async () => {
  const { r, hostTicks, play, mine, booms } = await guessedBlow();
  loseShip(r, 1);
  assert.equal(booms.length, 1);
  assert.deepEqual([booms[0].x, booms[0].y], [mine.x, mine.y]);
  play(0.1);
  assert.equal(mine.alive, false);
  assert.equal(hostTicks.resyncs, 0);
  play(4);
  assert.deepEqual([r.guest.state, booms.length], ['over', 1]);
});

/** The guest holds its fire key just in front of a platform that one hit destroys: how often it is drawn going off. */
async function guestShootsPlatform() {
  const { r, ahead, play } = await flying();
  for (const w of [r.host.world!, r.guest.online!.fight.hostTicks!.world, ahead.world]) {
    placePlatforms(
      w,
      { side: NO_SIDE, count: 1, spec: { ...r.host.config.game.centralBody.defensePlatforms!, hp: 1 } },
      () => 0.5,
    );
    const [p] = w.platforms.slice(-1);
    Object.assign(w.ships[1], { x: p.x - 150, y: p.y, vx: p.vx, vy: p.vy, angle: radians(0) });
  }
  let booms = 0;
  r.guest.happened = (ev) => {
    if (ev.type === 'explosion' && ev.what === 'ship' && ahead.world.events.includes(ev)) booms++;
  };
  r.guest.held = keys({ primary: true });
  play(1);
  return { ahead, booms };
}

test('a platform that the guest shoots down is seen to blow up, once', async () => {
  const { ahead, booms } = await guestShootsPlatform();
  assert.deepEqual([ahead.world.platforms.length, booms], [0, 1]);
});

/** A duel under way in which each player has a Red Marlin to come. */
async function withReserves() {
  const r = await room();
  for (const g of [r.host, r.guest]) {
    const newWorld = g.newWorld.bind(g);
    g.newWorld = (seats, seed, start) =>
      newWorld(
        seats.map((s) => ({ ...s, reserves: [byId('red_marlin')] })),
        seed,
        start,
      );
  }
  r.ready();
  return r;
}

test('a guess is made afresh when the truth has a player on another ship, even if it missed the moment between', async () => {
  const r = await withReserves();
  r.play(2, 60, WAY);
  const { ahead, hostTicks } = r.guest.online!.fight,
    truth = hostTicks!.world;
  truth.damageShip(truth.ships[0], 1000);
  while (!truth.ships[0].alive) truth.step([]);
  ahead!.check();
  assert.equal(ahead!.world.ships[0].cfg.id, 'red_marlin');
});

/** A match with more ships, in which the guest loses the first: what it then sees and hears of the next one's coming. */
async function nextShipComes() {
  const r = await withReserves();
  r.play(2, 60, WAY);
  const { ahead, hostTicks } = r.guest.online!.fight,
    { arena } = ahead!.world;
  for (const { world } of [r.host, r.guest])
    world!.beforeStep = () => {
      if (Math.round(world!.time / world!.dt) === 300) world!.damageShip(world!.ships[1], 1000);
    };
  const gates = new Set<string>();
  const told: number[] = [];
  r.guest.happened = (ev) => {
    if (ev.type === 'gate') told.push(ev.player);
  };
  let lost = false,
    jumped = 0,
    came = 0,
    last: { id: number; x: number; y: number } | null = null,
    frame = 0;
  r.play(6, 60, WAY, () => {
    if (ahead!.world.ships[1].alive && !came && !lost) return;
    lost = true;
    frame++;
    for (const g of ahead!.world.gates) gates.add(`${g.x},${g.y}`);
    const s = ahead!.world.ships[1];
    if (!s.alive) return;
    came ||= frame;
    const now = { id: s.id, ...drawn(ahead!, 1) };
    if (last?.id === s.id) jumped = Math.max(jumped, arena.distance(last, now));
    last = now;
  });
  return { r, ahead: ahead!, hostTicks: hostTicks!, gates, told, jumped, came };
}

test('a guest whose match has more ships sees its next one come through one gate, heard once', async () => {
  const { r, gates, told, came } = await nextShipComes();
  const { gate } = r.guest.world!.game.match;
  assert.ok(Math.abs(came / 60 - gate.waitSeconds) < 0.3, `it came after ${came / 60} s`);
  assert.equal(gates.size, 1, 'one gate, which stays where it is');
  assert.deepEqual(told, [1]);
});

test("the guest's next ship comes through without a jump, and is the one the host has", async () => {
  const { r, ahead, hostTicks, jumped } = await nextShipComes();
  assert.ok(jumped < 20, `it jumped ${jumped}`);
  assert.deepEqual(
    [ahead.world.ships[1].cfg.id, hostTicks.world.ships[1].cfg.id, r.host.world!.ships[1].cfg.id, hostTicks.resyncs],
    ['red_marlin', 'red_marlin', 'red_marlin', 0],
  );
});

test('the guest flies the ship that came through a gate like the first', async () => {
  const { r, ahead } = await nextShipComes();
  const { angle } = ahead.world.ships[1];
  r.guest.held = keys({ left: true });
  r.play(0.05, 60, WAY);
  assert.notEqual(ahead.world.ships[1].angle, angle);
});

test('a ship that a guess leaves without crew flies on, and says so', () => {
  const { w, s } = duel('talon_interceptor', 'red_marlin');
  w.spares = true;
  w.damageShip(s, 1000);
  assert.deepEqual([s.alive, s.crew, w.spared], [true, 0, true]);
});

/** A chain disruptor's blast destroys a ship beside it, in the truth or (`spares`) in a guess: if it flies on, and the blasts. */
function disruptorBlasts(spares: boolean) {
  const { w, s, t } = duel('chain_breaker', 'talon_interceptor');
  w.spares = spares;
  const shot = (owner: typeof s, x: number, y: number) =>
    stillShot(w, owner, { x, y }, ability(owner.cfg, 'secondary', 'projectile'));
  const bomb = shot(s, 0, 900);
  bomb.age = bomb.lifetime - w.dt / 2;
  shot(t, 0, 960);
  Object.assign(t, { x: 60, y: 900, crew: 3 });
  w.step([]);
  const blasts = w.events.flatMap((e) => (e.type === 'explosion' && e.what === 'blast' ? [[e.x, e.y]] : []));
  return { alive: t.alive, blasts };
}

test('a guess has the same blasts as the truth when a chain disruptor destroys a ship, or one beside it would be shown twice', () => {
  const truth = disruptorBlasts(false),
    guess = disruptorBlasts(true);
  assert.deepEqual([truth.alive, guess.alive], [false, true]);
  assert.equal(truth.blasts.length, 3);
  assert.deepEqual(guess.blasts, truth.blasts);
});

test("the guest's own pause stops what it sees at once, and going on starts it again", async () => {
  const { r, ahead, play } = await flying();
  r.guest.togglePause();
  const { time } = ahead.world;
  play(0.6);
  assert.ok(ahead.world.time < time + 0.03, `it went on for ${ahead.world.time - time} s`);
  r.guest.togglePause();
  play(1);
  assert.ok(ahead.world.time > time + 0.5);
  play(
    0.5,
    compare(r, (guess, truth) => assert.deepEqual(guess, truth)),
  );
});

test("a charge that the host's pause took back is heard when the guest starts it again", async () => {
  const r = await room();
  r.guest.pick({ ship: 'red_marlin' });
  r.settle();
  r.ready();
  r.play(5, 60, WAY);
  const { ahead } = r.guest.online!.fight,
    { sound, synth, clock } = fakeSound({ events: { charge: 'whine' }, sounds: { whine: {} } });
  r.guest.happened = (ev, world) => sound.onEvent(ev, world);
  // (As Game.show does: held in a pause, its clock and all.)
  const play = (s: number) =>
    r.play(s, 60, WAY, () => {
      if (!ahead!.paused) {
        clock.currentTime += 1 / 60;
        sound.update(ahead!.world);
      }
    });
  const charging = () => !!ahead!.world.ships[1].holdCharge;
  r.host.togglePause();
  r.guest.held = keys({ primary: true });
  play(0.05);
  assert.deepEqual([charging(), synth.sounding().length], [true, 1]);
  r.guest.held = keys();
  play(1);
  assert.deepEqual([ahead!.paused, charging()], [true, false], 'the pause came first');
  r.host.togglePause();
  play(0.2); // (sooner than the guess tells one charge from another)
  assert.deepEqual([ahead!.paused, synth.sounding().length], [false, 0]);
  r.guest.held = keys({ primary: true });
  play(0.1);
  assert.deepEqual([charging(), synth.sounding().length], [true, 1]);
});

test('while no word comes the fight goes on for a moment, and then waits', async () => {
  const { r, ahead } = await flying();
  const still: number[] = [],
    played = ticksPlayed(ahead);
  let frames = 0;
  r.play(
    1.5,
    60,
    (at) => (at < 1 ? 5 : WAY),
    () => {
      frames++;
      if (!played()) still.push(frames);
    },
  );
  assert.ok(still[0] > 12 && still[0] < 45, `it stood still from frame ${still[0]}`);
});

/** All ships that are against the players are destroyed, in the host's fight and in the guest's copy of it. */
function loseEnemies(r: Room): void {
  for (const g of [r.host, r.guest])
    for (const s of g.world!.ships)
      if (s.side === THEIRS) {
        s.invuln = 0;
        g.world!.damageShip(s, 1000);
      }
}

test('the guest sees the ships of a gauntlet as it foresees them, also once a fight is over', async () => {
  const r = await room();
  r.host.setMode('gauntlet');
  r.settle();
  r.ready();
  r.play(2, 60, WAY);
  const { ahead } = r.guest.online!.fight;
  assert.equal(r.guest.shown, ahead!.world);
  loseEnemies(r);
  r.play(6, 60, WAY, () => {
    if (r.guest.state !== 'between') return;
    assert.equal(r.guest.shown, r.guest.online!.fight.ahead!.world);
  });
  assert.equal(r.guest.state, 'between');
});

/** Everything that `g` is shown to happen, with the step that its fight (the guest's: the guess) is at. */
function events(g: FakeGame, type: SimEvent['type']) {
  const seen: { ev: SimEvent; step: number }[] = [];
  g.happened = (ev, w) => {
    if (ev.type === type) seen.push({ ev, step: Math.round(w.time / w.dt) });
  };
  return seen;
}
const stepOf = (w: Fight) => Math.round(w.time / w.dt);

test("a ship that comes through its gate somewhere else than the guest foresaw is heard once, and another player's as well", async () => {
  const { r, ahead } = await flying(),
    arrivals = events(r.guest, 'gate');
  const arrival = (player: ShipNumber, x: number) => ({ type: 'gate', player, x, y: 0 }) as const;
  onNextStep(ahead.world, (w) => w.emit(arrival(shipNumber(0), 0)));
  r.play(1 / 30, 60, WAY);
  assert.equal(arrivals.length, 1);
  ahead.confirmed(arrival(shipNumber(1), 0));
  assert.equal(arrivals.length, 2);
  ahead.confirmed(arrival(shipNumber(0), 900));
  assert.equal(arrivals.length, 2);
});

/** A duel that the guest has just lost, four seconds on, with where the host's ship was drawn in each frame. */
async function duelLost() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  r.host.held = keys({ thrust: true });
  play(0.5);
  const seen: number[] = [],
    bumps = events(r.guest, 'bump');
  loseShip(r, 1);
  play(4, () => seen.push(drawn(ahead, 0).x));
  return { ...flight, seen, bumps };
}

test('after a duel the ships drift on for the guest as well, engines off', async () => {
  const { r, ahead, hostTicks, seen } = await duelLost();
  assert.equal(r.guest.state, 'over');
  assert.equal(r.guest.online!.fight.hostTicks, hostTicks, 'as in every duel');
  assert.equal(ahead.world.ships[0].thrusting, false);
  assert.ok(
    seen.every((x, i) => i < 2 || x !== seen[i - 1]),
    'it never hangs still',
  );
});

test('the guest sees what happens to the ships that drift on after a duel', async () => {
  const { r, ahead, play, bumps } = await duelLost();
  // A rock in its way.
  const [s] = ahead.world.ships;
  ahead.world.spawnAsteroid({ x: s.x + Math.sign(s.vx) * 60, y: s.y, vx: 0, vy: 0, r: 30 });
  play(2);
  assert.ok(bumps.length > 0);
  assert.equal(r.guest.world!.events.length, 0, 'what the other world has of them is thrown away');
});

test('a ship drifting after a duel that is off its place glides to it', async () => {
  const { ahead, play } = await duelLost();
  const [s] = ahead.world.ships;
  ahead.drift.set(s.id, { x: 40, y: 0, angle: ahead.drift.get(s.id)!.angle });
  play(0.5);
  assert.ok(ahead.drift.get(s.id)!.x < 1);
});

test('a ship that crashes while they drift on after a duel is gone for the guest too, and explodes once', async () => {
  const { r, ahead, play } = await flying();
  loseShip(r, 1);
  play(4);
  const booms = events(r.guest, 'explosion');
  for (const w of [r.host.world!, r.guest.world!, ahead.world]) onNextStep(w, () => w.damageShip(w.ships[0], 1000));
  play(0.5);
  assert.equal(ahead.world.ships[0].alive, false);
  assert.equal(booms.filter(({ ev }) => ev.type === 'explosion' && ev.what === 'ship').length, 1);
});

test('back at the menu, nothing goes on ahead', async () => {
  const { r, ahead, play } = await flying();
  loseShip(r, 1);
  play(4);
  r.guest.showMenu();
  assert.equal(r.guest.online!.fight.ahead, null);
  assert.equal(r.guest.shown, r.guest.world);
  const { time } = ahead.world;
  play(0.2);
  assert.equal(ahead.world.time, time);
});

test('a shot whose key came too late, so that the host fires it later, is shown once', async () => {
  for (const frames of [4, 6, 9]) {
    const { r, play } = await flying(),
      shots = events(r.guest, 'ability');
    const frame = loseKeys(r, frames);
    r.guest.held = keys({ primary: true });
    play(1.5, () => {
      if (frame() > 4) r.guest.held = keys();
    });
    assert.equal(shots.length, 1, `${frames} frames late: ${shots.map((s) => s.step)}`);
  }
});

/** Something that happens in `w` by itself: a gravity well that collapses as it plays step `step`. */
function collapseAtStep(w: Fight, step: number): void {
  w.wells.push({
    id: 9000,
    owner: w.ships[0].id,
    x: 100,
    y: 100,
    t: (step - stepOf(w)) * w.dt,
    duration: 1,
    radius: 10,
    accel: 0,
    damagePerSecond: 0,
    color: '#fff',
    alive: true,
  } as unknown as Fight['wells'][number]);
}

test('what the guess had shown past the moment that the host paused is not shown again afterwards', async () => {
  const { r, ahead, play } = await flying(),
    booms = events(r.guest, 'collapse');
  // Something of the fight's own, due in all worlds a few steps after the host will have paused.
  const due = stepOf(r.guest.world!) + 34;
  for (const w of [r.host.world!, r.guest.world!, ahead.world]) collapseAtStep(w, due);
  r.play(0.075, 60, WAY);
  r.host.togglePause();
  play(2);
  assert.ok(ahead.paused);
  const before = booms.length;
  r.host.togglePause();
  play(2);
  assert.deepEqual([before, booms.length], [1, 1]);
});

test('a bump that turns out to be a little later is the same one, and another far away is not', async () => {
  const { r, ahead, play } = await flying(),
    bumps = events(r.guest, 'bump');
  /** The guess has a bump at `x` on its next step, and a frame plays that. */
  const guessBumps = (x: number) => {
    onNextStep(ahead.world, (w) => w.emit({ type: 'bump', x, y: 0, speed: 100 }));
    play(1 / 60);
  };
  /** The guess is made afresh, and plays on for a while. */
  const guessAfresh = (seconds = 1 / 60) => {
    loadAnew(r.guest.world!);
    play(seconds);
  };
  // The guess has one at its very front, then is made afresh, and it comes a few steps later.
  guessBumps(0);
  assert.equal(bumps.length, 1);
  guessAfresh();
  guessBumps(20);
  assert.equal(bumps.length, 1, 'the same');
  guessBumps(20);
  assert.equal(bumps.length, 2, 'another, in the same guess');
  guessAfresh();
  guessBumps(1000);
  assert.equal(bumps.length, 3, 'far away');
  // One that comes later with every guess is followed all the way.
  for (let i = 0; i < 4; i++) {
    guessAfresh(8 / 60);
    guessBumps(1000);
  }
  assert.equal(bumps.length, 3);
});

test("a shot that ran out in silence in the guest's guess is heard after all if the host's pulse got it first", async () => {
  const { r, ahead } = await flying(),
    fizzles = events(r.guest, 'fizzle');
  const fizzle = (spent: object) => ({ type: 'fizzle', x: 0, y: 0, color: '#fff', ...spent }) as const;
  onNextStep(ahead.world, (w) => {
    w.emit(fizzle({ spent: true }));
    w.emit(fizzle({ spent: true }));
  });
  r.play(1 / 30, 60, WAY);
  assert.equal(fizzles.length, 2);
  ahead.confirmed(fizzle({ spent: true }));
  assert.equal(fizzles.length, 2, 'as foreseen');
  ahead.confirmed(fizzle({}));
  assert.equal(fizzles.length, 3, 'destroyed');
});

/** For Room.play: the guest's page stands still from `from` seconds on, for `long` seconds. */
const guestStandsStill = (from: number, long: number) => (at: number, player: number) =>
  player === PLAYER_2 && at > from && at < from + long;

test("what happened while the guest's page stood still is shown all the same", async () => {
  for (const still of [0.3, 0.6]) {
    const r = await twoGunships();
    r.ready();
    r.play(4, 60, 0.005);
    const heard = events(r.guest, 'ability'),
      fired = events(r.host, 'ability');
    r.host.held = keys({ primary: true });
    r.play(2.5, 60, 0.005, undefined, { stands: guestStandsStill(0.5, still) });
    r.host.held = keys();
    r.play(0.5, 60, 0.005);
    assert.ok(fired.length > 3, `${fired.length} shots`);
    assert.ok(
      heard.length === fired.length || heard.length === fired.length + 1 /* one more, as they let go */,
      `${heard.length} of ${fired.length}`,
    );
  }
});

test('when the lag shoots up the ships glide to where they are by then', async () => {
  const { r, ahead } = await flying(4);
  for (const g of [r.host, r.guest]) g.held = keys({ thrust: true });
  const leaps = [follow(ahead, 0, 30), follow(ahead, 1, 30)],
    played = ticksPlayed(ahead);
  let most = 0,
    leapt = 0;
  r.play(
    3.5,
    60,
    (at) => (at < 1 ? WAY : 0.2),
    () => {
      leapt = Math.max(leapt, played());
      for (const leap of leaps) most = Math.max(most, leap());
    },
  );
  assert.ok(leapt > 12, `it played ${leapt} ticks at once`);
  assert.ok(most < 25, `a ship moved ${most} further than it flew`);
});

/** A pause of the guest's that is lost on its way for a moment: the most its picture then went on at once, in the second after. */
async function latePause() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  const frame = loseKeys(r, 4);
  r.guest.togglePause();
  play(1 / 60, frame);
  assert.ok(r.guest.onlinePaused && !r.guest.online!.fight.hostTicks!.paused, 'paused on this screen at once');
  let { time } = ahead.world,
    most = 0;
  play(1, () => {
    frame();
    most = Math.max(most, ahead.world.time - time);
    assert.ok(ahead.world.time >= time - 1e-9);
    ({ time } = ahead.world);
  });
  return { ...flight, most };
}

test("a pause of the guest's that the host hears of too late never has its picture go on and back", async () => {
  const { r, ahead, most } = await latePause();
  assert.ok(r.guest.online!.fight.hostTicks!.paused);
  assert.equal(ahead.world.time, r.guest.world!.time);
  assert.ok(most < 0.02, `it went on by ${most} s at once`);
});

test('going on after a late pause, the screen and the ships go on together', async () => {
  const { r, ahead, play } = await latePause();
  const { time } = ahead.world;
  r.guest.togglePause();
  play(0.6, () => {
    assert.equal(r.guest.onlinePaused, ahead.paused);
    if (ahead.world.time > time) assert.ok(!r.guest.onlinePaused);
  });
  assert.ok(ahead.world.time > time + 0.3);
});

test('when the host goes on after a pause, the ships glide to where that takes them', async () => {
  const { r, ahead, play } = await flying(4);
  r.host.held = keys({ thrust: true });
  play(2);
  r.host.togglePause();
  play(1);
  assert.ok(ahead.paused);
  assert.equal(r.guest.online!.fight.pausedBy, 0);
  // As fast as ships get.
  for (const w of [r.host.world!, r.guest.world!]) {
    loadAnew(w);
    Object.assign(w.ships[0], { vx: 880, vy: 0 });
  }
  play(0.1);
  r.host.togglePause();
  const leap = follow(ahead, 0, 30);
  let most = 0;
  play(1, () => {
    most = Math.max(most, leap());
  });
  assert.ok(!ahead.paused);
  assert.ok(most < 25, `it jumped ${most}`);
});

test('a new guess looks at the time it takes after every tick', async () => {
  const { r, ahead, hostTicks } = await flying();
  let looked = 0;
  loadAnew(r.guest.world!);
  const ticks = ahead.tick - hostTicks.tick;
  ahead.check(() => looked++);
  assert.ok(ticks > 10);
  assert.equal(looked, ticks);
  assert.throws(() => {
    loadAnew(r.guest.world!);
    ahead.check(() => {
      throw new Error('too long');
    });
  }, /too long/);
});

test('what is still to be drawn stays so when the guess is made afresh, and the end of a ship is drawn', async () => {
  const { r, ahead } = await flying();
  ahead.world.drainEvents();
  ahead.world.emit({ type: 'bump', x: 1, y: 2, speed: 3 });
  loadAnew(r.guest.world!);
  ahead.check();
  assert.deepEqual(ahead.world.events[0], { type: 'bump', x: 1, y: 2, speed: 3 });
  ahead.world.drainEvents();
  r.guest.world!.damageShip(r.guest.world!.ships[1], 1000);
  assert.ok(ahead.world.events.some((ev) => ev.type === 'explosion' && ev.what === 'ship'));
});

/** Notes how many turns are said to be still to come each time the keys are read here. */
function countQueuedTurns(g: FakeGame): number[] {
  const counted: number[] = [];
  g.humanInput = (_i, k = keys(), _ship?: number, queued = 0) => {
    counted.push(queued);
    return k;
  };
  return counted;
}

test('the turns still to come count from what the guest sees', async () => {
  const { r, ahead, hostTicks, play } = await flying();
  const counted = countQueuedTurns(r.guest);
  r.guest.held = keys({ left: true });
  play(0.5);
  assert.ok(hostTicks.queuedTurns() > 10, 'the host has all these to play');
  assert.ok(Math.max(...counted) <= 4, `${Math.max(...counted)} not seen yet`);
  assert.ok(ahead.tick > hostTicks.tick + 10);
});

test('a ship that turns out to be somewhere else altogether is shown there, not flown across the arena', async () => {
  const { r, ahead, play } = await flying(),
    truth = r.guest.world!,
    [s] = truth.ships;
  loadAnew(truth);
  truth.arena.place(s, s.x + 600, s.y);
  play(1 / 60);
  assert.equal(ahead.drift.has(s.id), false);
});

test("the guest's picture never stands still as the lag gets less, and goes on by as much as its fight does", async () => {
  const { r, ahead } = await flying(4),
    still: number[] = [],
    played = ticksPlayed(ahead);
  let n = 0;
  const { delayTicks } = r.guest.online!.fight.hostTicks!;
  r.play(
    12,
    60,
    (at) => (at < 1 ? WAY : 0.02),
    () => {
      n++;
      const ticks = played();
      if (!ticks) still.push(n);
      assert.ok(Math.abs(r.guest.online!.fight.played - ticks * ahead.world.dt) < 1e-9);
      assert.equal(r.guest.world!.events.length, 0, 'nobody else would clear them');
    },
  );
  assert.ok(r.guest.online!.fight.hostTicks!.delayTicks < delayTicks - 5);
  assert.deepEqual(still, []);
});

/**
 * Presses pause after these frames of the next two seconds, while the guest's keys are lost for the first `lost`: how
 * often its screen stopped or went on.
 */
function pressPauseLate(
  r: Room,
  play: (s: number, seen: () => void) => void,
  lost: number,
  presses: readonly number[],
): number {
  const frame = loseKeys(r, lost);
  let turns = 0,
    was = false;
  play(2, () => {
    if (presses.includes(frame())) r.guest.togglePause();
    if (r.guest.onlinePaused !== was) {
      turns++;
      was = r.guest.onlinePaused;
    }
  });
  return turns;
}

test("of a pause and going on again that both come too late, the guest's screen keeps to the last", async () => {
  for (const [lost, presses, flips] of [
    [12, [1, 2], 2],
    [12, [1, 5], 2],
    [40, [1], 1],
  ] as const) {
    const { r, play } = await flying();
    const turns = pressPauseLate(r, play, lost, presses);
    assert.equal(turns, flips, `${lost} frames lost, pressed at ${presses}`);
    assert.equal(r.guest.onlinePaused, r.host.onlinePaused);
  }
});

test('what nine players hold is told apart from the same with other keys for the last', () => {
  const eight = [1, 0, 0, 0, 0, 0, 0, 0];
  assert.notEqual(together([...eight, 0]), together([...eight, 1]));
});
