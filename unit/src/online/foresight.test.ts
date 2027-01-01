// What a guest sees of an online game: the fight ahead of the host's word (src/online/foresight.ts), in a room with a lag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, type Room } from './room.ts';
import { fakeSound } from '../sound/fakes/synth.ts';
import { byId, duel } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import { together } from '../../../src/online/foresight.ts';
import { radians } from '../../../src/maths/angles.ts';
import { NOBODY } from '../../../src/sim/common.ts';
import { placePlatforms } from '../../../src/sim/platforms.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import type { Input } from '../../../src/config/types.ts';
import type { World } from '../../../src/sim/sim.ts';
import type { SimEvent } from '../../../src/sim/entities.ts';
import type { FakeGame } from './fakes/game.ts';
import { speedOf } from '../../../src/sim/motion.ts';

const WAY = 0.075; // seconds one way
const keys = (held: Partial<Input> = {}): Input => ({
  thrust: false,
  left: false,
  right: false,
  primary: false,
  secondary: false,
  ...held,
});

/** A duel under way for a while, with the lag above. */
async function flying(seconds = 5) {
  const r = await room();
  r.ready();
  r.play(seconds, 60, WAY);
  const { online } = r.guest,
    ahead = online!.ahead!;
  return { r, ahead, hostTicks: online!.hostTicks!, play: (s: number, seen?: () => void) => r.play(s, 60, WAY, seen) };
}
/** Where ship `i` is drawn. */
const drawn = (ahead: { world: World; drift: ReadonlyMap<number, { x: number; y: number }> }, i: number) => {
  const s = ahead.world.ships[i],
    d = ahead.drift.get(s.id) ?? { x: 0, y: 0 };
  return { x: s.x + d.x, y: s.y + d.y };
};
const places = (w: World) => w.ships.map((s) => [s.x, s.y, s.angle, s.energy]);
/** Notes where the guess had the ships at each tick, and has `check` compare with the truth once it gets there. */
function compare(r: Room<FakeGame, FakeGame>, check: (guess: number[][], truth: number[][], t: number) => void) {
  const { ahead, hostTicks } = r.guest.online!,
    at = new Map<number, number[][]>(),
    was = hostTicks!.onTick;
  hostTicks!.onTick = (t, a, b) => {
    was?.(t, a, b);
    const g = at.get(t);
    if (g) check(g, places(hostTicks!.world), t);
  };
  return () => {
    at.set(ahead!.tick, places(ahead!.world));
  };
}

test("the guest's ship answers its keys in the next frame or two, long before the host's word on them", async () => {
  const { r, ahead, hostTicks, play } = await flying();
  const turnedIn = (w: World) => {
    const from = w.ships[1].angle;
    return () => w.ships[1].angle !== from;
  };
  const seen = turnedIn(ahead.world),
    told = turnedIn(hostTicks.world);
  let frames = 0,
    seenAt = 0,
    toldAt = 0;
  r.guest.held = keys({ left: true });
  play(1, () => {
    frames++;
    if (seen()) seenAt ||= frames;
    if (told()) toldAt ||= frames;
  });
  assert.ok(seenAt >= 1 && seenAt <= 2, `seen after ${seenAt} frames`);
  assert.ok(toldAt >= 9, `the host's word came after ${toldAt} frames`);
  assert.equal(r.host.online!.ahead, null);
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

/** The host starts to thrust, which the guest learns of late: the most its ship is drawn off its place, and moves in a frame beyond its flight. */
async function hostStartsThrusting() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  const { revisions } = ahead,
    { arena } = ahead.world;
  let last = drawn(ahead, 0),
    most = 0,
    off = 0;
  r.host.held = keys({ thrust: true });
  play(1.5, () => {
    const now = drawn(ahead, 0),
      s = ahead.world.ships[0];
    most = Math.max(most, Math.hypot(arena.dx(last, now), arena.dy(last, now)) - speedOf(s) / 60);
    off = Math.max(off, Math.hypot(ahead.drift.get(s.id)?.x ?? 0, ahead.drift.get(s.id)?.y ?? 0));
    last = now;
  });
  return { ...flight, revisions, most, off };
}

test('when the host does something else, the guess follows and its ship glides to its new place', async () => {
  const { ahead, revisions, most, off } = await hostStartsThrusting();
  assert.ok(ahead.revisions > revisions);
  assert.ok(off > 0.5, `it was ${off} off`);
  assert.ok(most < off / 2, `it moved ${most} further in a frame than it flew`);
  assert.ok(
    Math.hypot(ahead.drift.get(ahead.world.ships[0].id)!.x, ahead.drift.get(ahead.world.ships[0].id)!.y) < 0.01,
  );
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
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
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
  for (const w of [r.host.world!, r.guest.online!.hostTicks!.world, ahead.world]) {
    placePlatforms(
      w,
      { side: NOBODY, count: 1, spec: { ...r.host.config.game.centralBody.defensePlatforms!, hp: 1 } },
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
  const { ahead, hostTicks } = r.guest.online!,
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
  const { ahead, hostTicks } = r.guest.online!,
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

test('a guess has the same blasts as the truth when a molecular disruptor destroys a ship, or one beside it would be shown twice', () => {
  const [truth, guess] = [false, true].map((spares) => {
    const { w, s, t } = duel('formic_breaker', 'talon_interceptor');
    w.spares = spares;
    const at = (owner: typeof s, x: number, y: number) =>
      spawnProjectile(w, owner, {
        x,
        y,
        angle: radians(0),
        speed: 0,
        ab: ability(owner.cfg, 'secondary', 'projectile'),
      });
    const bomb = at(s, 0, 900);
    bomb.age = bomb.lifetime - w.dt / 2;
    at(t, 0, 960);
    Object.assign(t, { x: 60, y: 900, crew: 3 });
    w.step([]);
    assert.equal(t.alive, spares);
    return w.events.flatMap((e) => (e.type === 'explosion' && e.what === 'blast' ? [[e.x, e.y]] : []));
  });
  assert.equal(truth.length, 3);
  assert.deepEqual(guess, truth);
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
  const { ahead } = r.guest.online!,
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
  const still: number[] = [];
  let last = ahead.tick,
    frames = 0;
  r.play(
    1.5,
    60,
    (at) => (at < 1 ? 5 : WAY),
    () => {
      frames++;
      if (ahead.tick === last) still.push(frames);
      last = ahead.tick;
    },
  );
  assert.ok(still[0] > 12 && still[0] < 45, `it stood still from frame ${still[0]}`);
});

test('the guest sees the ships of a gauntlet as it foresees them, also once a fight is over', async () => {
  const r = await room();
  r.host.setMode('gauntlet');
  r.settle();
  r.ready();
  r.play(2, 60, WAY);
  const { ahead } = r.guest.online!;
  assert.equal(r.guest.shown, ahead!.world);
  for (const g of [r.host, r.guest])
    for (const s of g.world!.ships)
      if (s.side) {
        s.invuln = 0;
        g.world!.damageShip(s, 1000);
      }
  r.play(6, 60, WAY, () => {
    if (r.guest.state !== 'between') return;
    assert.equal(r.guest.shown, r.guest.online!.ahead!.world);
  });
  assert.equal(r.guest.state, 'between');
});

/** Everything the guest is shown to happen, with the step of the fight that the guess is at. */
function events(r: Room<FakeGame, FakeGame>, type: SimEvent['type']) {
  const seen: { ev: SimEvent; step: number }[] = [];
  r.guest.happened = (ev, w) => {
    if (ev.type === type) seen.push({ ev, step: Math.round(w.time / w.dt) });
  };
  return seen;
}
const stepOf = (w: World) => Math.round(w.time / w.dt);

test("a ship that comes through its gate somewhere else than the guest foresaw is heard once, and another player's as well", async () => {
  const { r, ahead } = await flying(),
    arrivals = events(r, 'gate');
  const arrival = (player: number, x: number) => ({ type: 'gate', player, x, y: 0 }) as const;
  const { step } = ahead.world;
  ahead.world.step = (inputs) => {
    ahead.world.step = step;
    step.call(ahead.world, inputs);
    ahead.world.emit(arrival(0, 0));
  };
  r.play(1 / 30, 60, WAY);
  assert.equal(arrivals.length, 1);
  ahead.confirmed(arrival(1, 0));
  assert.equal(arrivals.length, 2);
  ahead.confirmed(arrival(0, 900));
  assert.equal(arrivals.length, 2);
});

/** A duel that the guest has just lost, four seconds on, with where the host's ship was drawn in each frame. */
async function duelLost() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  r.host.held = keys({ thrust: true });
  play(0.5);
  const seen: number[] = [],
    bumps = events(r, 'bump');
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
  play(4, () => seen.push(drawn(ahead, 0).x));
  return { ...flight, seen, bumps };
}

test('after a duel the ships drift on for the guest as well, engines off', async () => {
  const { r, ahead, hostTicks, seen } = await duelLost();
  assert.equal(r.guest.state, 'over');
  assert.equal(r.guest.online!.hostTicks, hostTicks, 'as in every duel');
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
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
  play(4);
  const booms = events(r, 'explosion');
  for (const w of [r.host.world!, r.guest.world!, ahead.world]) {
    const { step } = w;
    w.step = (inputs) => {
      w.step = step;
      step.call(w, inputs);
      w.damageShip(w.ships[0], 1000);
    };
  }
  play(0.5);
  assert.equal(ahead.world.ships[0].alive, false);
  assert.equal(booms.filter(({ ev }) => ev.type === 'explosion' && ev.what === 'ship').length, 1);
});

test('back at the menu, nothing goes on ahead', async () => {
  const { r, ahead, play } = await flying();
  for (const g of [r.host, r.guest]) g.world!.damageShip(g.world!.ships[1], 1000);
  play(4);
  r.guest.showMenu();
  assert.equal(r.guest.online!.ahead, null);
  assert.equal(r.guest.shown, r.guest.world);
  const { time } = ahead.world;
  play(0.2);
  assert.equal(ahead.world.time, time);
});

test('a shot whose key came too late, so that the host fires it later, is shown once', async () => {
  for (const frames of [4, 6, 9]) {
    const { r, play } = await flying(),
      shots = events(r, 'ability');
    let n = 0;
    r.guestLink.loses = (m) => m.type === 'in' && n < frames;
    r.guest.held = keys({ primary: true });
    play(1.5, () => {
      n++;
      if (n > 4) r.guest.held = keys();
    });
    assert.equal(shots.length, 1, `${frames} frames late: ${shots.map((s) => s.step)}`);
  }
});

test('what the guess had shown past the moment that the host paused is not shown again afterwards', async () => {
  const { r, ahead, play } = await flying(),
    booms = events(r, 'collapse');
  // Something of the fight's own, due in both worlds a few steps after the host will have paused.
  const due = (w: World, steps: number) =>
    w.wells.push({
      id: 9000,
      owner: w.ships[0].id,
      x: 100,
      y: 100,
      t: steps * w.dt,
      duration: 1,
      radius: 10,
      accel: 0,
      damagePerSecond: 0,
      color: '#fff',
      alive: true,
    } as unknown as World['wells'][number]);
  const { world } = r.guest,
    base = stepOf(world!);
  for (const w of [r.host.world!, world!, ahead.world]) due(w, base + 34 - stepOf(w));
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
    bumps = events(r, 'bump');
  const { world } = ahead,
    truth = r.guest.world!;
  const bump = (w: World, x: number) => w.emit({ type: 'bump', x, y: 0, speed: 100 });
  // The guess has one at its very front, then is made afresh, and it comes a few steps later.
  const once = (x: number) => {
    const { step } = world;
    world.step = (inputs) => {
      world.step = step;
      step.call(world, inputs);
      bump(world, x);
    };
  };
  once(0);
  play(1 / 60);
  assert.equal(bumps.length, 1);
  truth.loads++;
  play(1 / 60);
  once(20);
  play(1 / 60);
  assert.equal(bumps.length, 1, 'the same');
  once(20);
  play(1 / 60);
  assert.equal(bumps.length, 2, 'another, in the same guess');
  truth.loads++;
  play(1 / 60);
  once(1000);
  play(1 / 60);
  assert.equal(bumps.length, 3, 'far away');
  // One that comes later with every guess is followed all the way.
  for (let i = 0; i < 4; i++) {
    truth.loads++;
    play(8 / 60);
    once(1000);
    play(1 / 60);
  }
  assert.equal(bumps.length, 3);
});

test("a shot that ran out in silence in the guest's guess is heard after all if the host's pulse got it first", async () => {
  const { r, ahead } = await flying(),
    fizzles = events(r, 'fizzle');
  const fizzle = (spent: object) => ({ type: 'fizzle', x: 0, y: 0, color: '#fff', ...spent }) as const;
  const { step } = ahead.world;
  ahead.world.step = (inputs) => {
    ahead.world.step = step;
    step.call(ahead.world, inputs);
    ahead.world.emit(fizzle({ spent: true }));
    ahead.world.emit(fizzle({ spent: true }));
  };
  r.play(1 / 30, 60, WAY);
  assert.equal(fizzles.length, 2);
  ahead.confirmed(fizzle({ spent: true }));
  assert.equal(fizzles.length, 2, 'as foreseen');
  ahead.confirmed(fizzle({}));
  assert.equal(fizzles.length, 3, 'destroyed');
});

test("what happened while the guest's page stood still is shown all the same", async () => {
  for (const still of [0.3, 0.6]) {
    const r = await room();
    r.ready();
    r.play(4, 60, 0.005);
    const heard = events(r, 'ability'),
      fired: SimEvent[] = [];
    r.host.happened = (ev) => {
      if (ev.type === 'ability') fired.push(ev);
    };
    r.host.held = keys({ primary: true });
    r.play(
      2.5,
      60,
      0.005,
      () => {},
      1,
      1,
      (at, p) => p === 1 && at > 0.5 && at < 0.5 + still,
    );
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
  const { r, ahead } = await flying(4),
    { arena } = ahead.world;
  for (const g of [r.host, r.guest]) g.held = keys({ thrust: true });
  const last = [drawn(ahead, 0), drawn(ahead, 1)];
  let most = 0,
    leapt = 0,
    tick = ahead.tick;
  r.play(
    3.5,
    60,
    (at) => (at < 1 ? WAY : 0.2),
    () => {
      leapt = Math.max(leapt, ahead.tick - tick);
      tick = ahead.tick;
      ahead.world.ships.forEach((s, i) => {
        const now = drawn(ahead, i);
        most = Math.max(most, Math.hypot(arena.dx(last[i], now), arena.dy(last[i], now)) - speedOf(s) / 30);
        last[i] = now;
      });
    },
  );
  assert.ok(leapt > 12, `it played ${leapt} ticks at once`);
  assert.ok(most < 25, `a ship moved ${most} further than it flew`);
});

/** A pause of the guest's that is lost on its way for a moment: the most its picture then went on at once, in the second after. */
async function latePause() {
  const flight = await flying(),
    { r, ahead, play } = flight;
  let n = 0;
  r.guestLink.loses = (m) => m.type === 'in' && n < 4;
  r.guest.togglePause();
  play(1 / 60, () => n++);
  assert.ok(r.guest.onlinePaused && !r.guest.online!.hostTicks!.paused, 'paused on this screen at once');
  let { time } = ahead.world,
    most = 0;
  play(1, () => {
    n++;
    most = Math.max(most, ahead.world.time - time);
    assert.ok(ahead.world.time >= time - 1e-9);
    ({ time } = ahead.world);
  });
  return { ...flight, most };
}

test("a pause of the guest's that the host hears of too late never has its picture go on and back", async () => {
  const { r, ahead, most } = await latePause();
  assert.ok(r.guest.online!.hostTicks!.paused);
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
  const { r, ahead, play } = await flying(4),
    { arena } = ahead.world;
  r.host.held = keys({ thrust: true });
  play(2);
  r.host.togglePause();
  play(1);
  assert.ok(ahead.paused);
  assert.equal(r.guest.online!.pausedBy, 0);
  // As fast as ships get.
  for (const w of [r.host.world!, r.guest.world!]) {
    w.loads++;
    Object.assign(w.ships[0], { vx: 880, vy: 0 });
  }
  play(0.1);
  r.host.togglePause();
  let last = drawn(ahead, 0),
    most = 0;
  play(1, () => {
    const now = drawn(ahead, 0),
      s = ahead.world.ships[0];
    most = Math.max(most, Math.hypot(arena.dx(last, now), arena.dy(last, now)) - speedOf(s) / 30);
    last = now;
  });
  assert.ok(!ahead.paused);
  assert.ok(most < 25, `it jumped ${most}`);
});

test('a new guess looks at the time it takes after every tick', async () => {
  const { r, ahead, hostTicks } = await flying();
  let looked = 0;
  r.guest.world!.loads++;
  const ticks = ahead.tick - hostTicks.tick;
  ahead.check(() => looked++);
  assert.ok(ticks > 10);
  assert.equal(looked, ticks);
  assert.throws(() => {
    r.guest.world!.loads++;
    ahead.check(() => {
      throw new Error('too long');
    });
  }, /too long/);
});

test('what is still to be drawn stays so when the guess is made afresh, and the end of a ship is drawn', async () => {
  const { r, ahead } = await flying();
  ahead.world.drainEvents();
  ahead.world.emit({ type: 'bump', x: 1, y: 2, speed: 3 });
  r.guest.world!.loads++;
  ahead.check();
  assert.deepEqual(ahead.world.events[0], { type: 'bump', x: 1, y: 2, speed: 3 });
  ahead.world.drainEvents();
  r.guest.world!.damageShip(r.guest.world!.ships[1], 1000);
  assert.ok(ahead.world.events.some((ev) => ev.type === 'explosion' && ev.what === 'ship'));
});

test('the turns still to come count from what the guest sees', async () => {
  const { r, ahead, hostTicks, play } = await flying();
  const counted: number[] = [];
  r.guest.humanInput = (_i, k = keys(), _ship?: number, queued = 0) => {
    counted.push(queued);
    return k;
  };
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
  truth.loads++;
  truth.arena.place(s, s.x + 600, s.y);
  play(1 / 60);
  assert.equal(ahead.drift.has(s.id), false);
});

test("the guest's picture never stands still as the lag gets less, and goes on by as much as its fight does", async () => {
  const { r, ahead } = await flying(4),
    still: number[] = [];
  let { tick } = ahead,
    n = 0;
  const { delayTicks } = r.guest.online!.hostTicks!;
  r.play(
    12,
    60,
    (at) => (at < 1 ? WAY : 0.02),
    () => {
      n++;
      if (ahead.tick === tick) still.push(n);
      assert.ok(Math.abs(r.guest.online!.played - (ahead.tick - tick) * ahead.world.dt) < 1e-9);
      ({ tick } = ahead);
      assert.equal(r.guest.world!.events.length, 0, 'nobody else would clear them');
    },
  );
  assert.ok(r.guest.online!.hostTicks!.delayTicks < delayTicks - 5);
  assert.deepEqual(still, []);
});

test("of a pause and going on again that both come too late, the guest's screen keeps to the last", async () => {
  for (const [lost, presses, flips] of [
    [12, [1, 2], 2],
    [12, [1, 5], 2],
    [40, [1], 1],
  ] as const) {
    const { r, play } = await flying();
    let n = 0,
      turns = 0,
      was = false;
    r.guestLink.loses = (m) => m.type === 'in' && n < lost;
    play(2, () => {
      n++;
      if ((presses as readonly number[]).includes(n)) r.guest.togglePause();
      if (r.guest.onlinePaused !== was) {
        turns++;
        was = r.guest.onlinePaused;
      }
    });
    assert.equal(turns, flips, `${lost} frames lost, pressed at ${presses}`);
    assert.equal(r.guest.onlinePaused, r.host.onlinePaused);
  }
});

test('what nine players hold is told apart from the same with other keys for the last', () => {
  const eight = [1, 0, 0, 0, 0, 0, 0, 0];
  assert.notEqual(together([...eight, 0]), together([...eight, 1]));
});
