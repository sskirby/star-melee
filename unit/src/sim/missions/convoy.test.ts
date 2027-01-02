// Convoys (src/sim/missions/convoy.ts): transports that cross the arena with an escort, stopping them, and who has won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { damageTransport, underWay } from '../../../../src/sim/missions/convoy.ts';
import { together } from '../../../../src/sim/world/turns.ts';
import { structures } from '../../../../src/sim/world/bodies.ts';
import { goOff } from '../../../../src/sim/projectile/bomb.ts';
import {
  byId,
  crewLost,
  eventsOf,
  put,
  run,
  seated,
  unhurt,
  until,
  useAgain,
  weightless,
  playOut,
  lose,
} from '../arena.ts';
import { near, readJson } from '../../../support/helpers.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { fight, firstIn, stop } from './convoy.set-up.ts';
import { otherSide, OURS, type Side, THEIRS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  spec = campaign.convoys;
/** The first transport is about to get away. */
const atExit = (w: Fight) => {
  w.transports[0].travelled = w.convoys[0].length;
};
const summonSlot = (cfg: ShipConfig) => (cfg.primary?.type === 'summon' ? 'primary' : 'secondary');
/** The side of each gate that has been heard since the last time. */
const gatesHeard = (w: Fight) => w.drainEvents().flatMap((e) => (e.type === 'gate' ? [w.sides[e.player]] : []));
const transportsFor = (w: Fight, s: Ship) => w.hostileTargets(s).filter((t) => t.kind === 'transport').length;

/** A convoy of three that nobody stops, flown until the first one is away: when each came in, and where the first one was. */
function crossing(seed: number) {
  const w = fight(3, { seed, spec: { ...spec, aside: seed === 1 ? 9999 : spec.aside } }),
    [c] = w.convoys,
    came: number[] = [],
    track: Point[] = [];
  while (c.away < 1) {
    run(w, 0.1);
    if (w.transports.length + c.away > came.length) came.push(w.time);
    const [t] = w.transports;
    if (t && !c.away) track.push({ x: t.x, y: t.y });
  }
  return { w, c, came, track };
}
/** Five such convoys, flown once for the tests of them. */
let flown: ReturnType<typeof crossing>[] | undefined;
const crossings = () => (flown ??= [1, 2, 3, 4, 5].map(crossing));

test('transports come in one after another', () => {
  for (const { came } of crossings()) came.forEach((t, k) => near(t, spec.first + k * spec.every, 0.15, `${k}`));
});

test('a transport keeps well clear of the central body and of the edge', () => {
  for (const { w, track } of crossings())
    for (const at of track) {
      assert.ok(w.arena.distance(at, w.centralBody) > w.centralBody.r + 300);
      assert.ok(w.arena.height / 2 - Math.abs(at.y) >= 150, 'clear of the edge');
    }
});

test('a transport flies at an even speed', () => {
  for (const { w, track } of crossings())
    for (let i = 1; i < track.length; i++)
      near(w.arena.distance(track[i - 1], track[i]), spec.speed * 0.1, spec.speed * 0.02, 'in a tenth of a second');
});

test('a transport flies straight from gate to gate', () => {
  for (const { w, c, track } of crossings()) {
    near(w.arena.distance(track.at(-1)!, c), 0, spec.speed * 0.2, 'to the far gate');
    near(w.time, spec.first + c.length / spec.speed, 0.3, 'in the time the straight way takes');
  }
});

test('a transport is stopped only once its engines are shot out', () => {
  const w = firstIn(),
    [c] = w.convoys;
  damageTransport(w, w.transports[0], spec.hp - 1);
  assert.deepEqual([w.transports[0].hp, c.caught], [1, 0]);
  damageTransport(w, w.transports[0], 1);
  assert.equal(c.caught, 1);
  run(w, 0.1);
  assert.equal(underWay(c), 2);
});

test('a transport that is stopped leaves through a gate of those who did it', () => {
  const w = firstIn();
  damageTransport(w, w.transports[0], spec.hp - 1);
  w.drainEvents();
  damageTransport(w, w.transports[0], 1);
  assert.deepEqual([w.sides[w.gates.at(-1)!.player], eventsOf(w, 'gate').length], [OURS, 1]);
  run(w, 0.1);
  assert.equal(w.transports.length, 0);
});

test('one that is stopped in the step in which it would get away is only stopped', () => {
  const w = fight(2),
    [c] = w.convoys;
  until(w, () => w.transports.length === 2, 10);
  w.transports[0].travelled = c.length;
  stop(w);
  run(w, w.dt);
  assert.deepEqual([c.caught, c.away, underWay(c), w.decided], [1, 0, 1, false]);
});

test('the last one stopped with nobody left to have it ends nothing by itself', () => {
  const w = firstIn(1);
  for (const s of w.ships.slice(0, 2)) s.alive = false;
  stop(w);
  run(w, w.dt);
  assert.equal(w.decided, false);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});

/** A transport has just come in, and what was heard as it did has been heard. */
function justIn(): Fight {
  const w = fight(2, { spec: { ...spec, first: 0 } });
  w.drainEvents();
  run(w, w.dt);
  return w;
}

test('a gate is heard when a transport comes in', () => {
  assert.deepEqual(gatesHeard(justIn()), [THEIRS]);
});

test('a gate is heard when a transport gets away', () => {
  const w = justIn();
  w.drainEvents();
  atExit(w);
  run(w, w.dt);
  assert.deepEqual(gatesHeard(w), [THEIRS]);
});

test('claws, light walls, drones and gates know a transport as they do a platform', () => {
  const w = firstIn(1);
  assert.deepEqual(structures(w), w.transports);
  assert.equal(transportsFor(w, w.ships[0]), 1);
  assert.equal(transportsFor(w, w.ships[2]), 0);
});

/** A transport of theirs that has come in and all but stands still, and a ship of each side. */
function standing(fleet: ShipConfig[], hp: number): Fight {
  return new Fight(weightless, seated(fleet, { sides: [OURS, THEIRS] }), {
    seed: 1,
    convoy: { side: THEIRS, count: 1, spec: { ...spec, first: 0, speed: 1, hp } },
  });
}

/** The ship of `side` has sent its swarmers at a transport of theirs right beside it, and they have had six seconds. */
function swarmed(side: Side) {
  const hive = byId('hive_kraken'),
    w = standing([hive, hive], 100);
  unhurt(w.ships);
  run(w, 0.1);
  const [t] = w.transports,
    me = w.ships[side],
    other = w.ships[otherSide(side)],
    slot = summonSlot(hive);
  w.arena.place(me, t.x, t.y - 250);
  w.arena.place(other, t.x + 2000, -t.y);
  for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  run(w, 0.1, side === THEIRS ? [{}, { [slot]: true }] : [{ [slot]: true }, {}]);
  assert.ok(w.drones.length);
  run(w, 6);
  return t;
}

test("a swarmer goes off on an enemy's transport, once", () => {
  assert.equal(swarmed(OURS).hp, 100 - 3 * 2); // (three of them, of 2 damage each)
});

test("a swarmer doesn't go off on a transport of its own side", () => {
  assert.equal(swarmed(THEIRS).hp, 100);
});

/** The world's fingerprint with this number of a thing one higher. */
function hashWith(w: Fight, thing: object, field: string): number | string {
  const o = thing as Record<string, number>,
    was = o[field];
  o[field] = was + 1;
  const hash = hashWorld(w);
  o[field] = was;
  return hash;
}

test("a transport that comes in changes the world's fingerprint", () => {
  const w = fight(1),
    was = hashWorld(w);
  until(w, () => w.transports.length > 0);
  assert.notEqual(was, hashWorld(w));
});

for (const field of ['x', 'y', 'hp'])
  test(`a transport's ${field} is in the world's fingerprint`, () => {
    const w = firstIn(1);
    assert.notEqual(hashWith(w, w.transports[0], field), hashWorld(w));
  });

/** The crew that a ship on the far side of a transport with `hp` loses to a bomb that goes off on the near side. */
function lostBeyond(hp: number): number {
  const w = standing([byId('formic_breaker'), byId('basilica_dreadnought')], hp);
  run(w, 2);
  const [t] = w.transports,
    [me, enemy] = w.ships,
    away = Math.sign(t.y);
  w.useAbility(me, 'secondary');
  const [bomb] = w.projectiles,
    { radius } = bomb.explode!;
  put(bomb, t.x, t.y + away * (radius + t.r - 5));
  Object.assign(enemy, { x: t.x, y: t.y - away * radius });
  together(w, () => goOff(w, bomb));
  return crewLost(enemy);
}

test('a chain reaction goes on from a transport that it stops', () => {
  assert.ok(lostBeyond(1) > 0, 'it blew up too');
  assert.equal(lostBeyond(1000), 0, 'too far for the bomb itself');
});

test("homing shots go for the nearest of the enemy's ships and transports", () => {
  const w = firstIn(1),
    [me, , enemy] = w.ships,
    [t] = w.transports;
  w.arena.place(me, t.x, t.y - 300);
  w.arena.place(enemy, t.x, t.y + 300);
  assert.equal(w.aimTargetOf(me), t);
  assert.equal(w.aimTargetOf(enemy)?.kind, 'ship', "but not its own side's");
  w.arena.place(enemy, t.x, t.y - 400);
  assert.equal(w.aimTargetOf(me), enemy);
});

/** The escort of a convoy was beaten after a second, and there has been time for the fight to end. */
function unescorted(): Fight {
  const w = fight();
  run(w, 1);
  lose(w, 2);
  playOut(w);
  return w;
}

test('it goes on without an escort while transports are under way', () => {
  const w = unescorted();
  assert.deepEqual([w.over, w.endTimer], [false, null]);
});

test('without an escort it is over once no transport is under way', () => {
  const w = unescorted();
  for (let k = 0; k < 3; k++) {
    until(w, () => w.transports.length > 0);
    stop(w);
    run(w, 0.1);
  }
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner, w.convoys[0].caught], [true, true, OURS, 3]);
});

/** Both transports of a convoy have come and gone, the first of them stopped or not. */
function convoyGone(stopped: boolean): Fight {
  const w = firstIn(2);
  if (stopped) stop(w);
  until(w, () => w.decided, 120);
  return w;
}

for (const [stopped, caught, winner, won] of [
  [true, 1, 0, 'is won by those who stopped one'],
  [false, 0, 1, 'is won by the convoy if none was stopped'],
] as const) {
  test(`an escort that is left leaves with the last transport, with ${caught} stopped`, () => {
    const w = convoyGone(stopped),
      [c] = w.convoys;
    assert.deepEqual([c.caught, c.away, w.ships[2].alive, !!w.ships[2].flewOff], [caught, 2 - caught, false, true]);
  });

  test(`a fight in which the escort has left ${won}`, () => {
    const w = convoyGone(stopped);
    lose(w, 0, 1); // (nothing is lost in the last moments)
    playOut(w);
    assert.deepEqual([w.over, w.winner, w.ships[0].alive], [true, winner, true]);
  });
}

test('once nobody is left to stop them the escort has won, with transports still to come', () => {
  const w = firstIn(3, { spec: { ...spec, every: 1 } });
  stop(w);
  lose(w, 0, 1);
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, false, THEIRS]);
  assert.equal(w.convoys[0].sent, 1, 'and no more come in');
});

/** A transport is under way, and its escort has let go of a decoy. `s`: a ship that attacks them, `at`: where its seeker is. */
function decoyed() {
  const w = firstIn(1, { theirs: [byId('red_marlin')] }),
    marlin = w.ships.find((s) => s.side === THEIRS)!,
    [s] = w.ships;
  assert.ok(useAgain(w, marlin, 'secondary', 99));
  const [decoy] = w.drones,
    [t] = w.transports,
    at = { x: 0, y: 900 };
  Object.assign(marlin, { x: 50, y: 900 });
  Object.assign(decoy, { x: 1000, y: 900 });
  Object.assign(t, { x: -300, y: 900 });
  return { w, s, marlin, decoy, t, at };
}

test('a transport close by still counts for a seeker, though its escort has a decoy out', () => {
  const { w, s, t, at } = decoyed();
  assert.equal(w.homingTargetOf(s, at), t);
});

test('boarders and leeches go for the decoy, never for a transport close by', () => {
  const { w, s, decoy, at } = decoyed();
  assert.equal(w.homingTargetOf(s, at, true), decoy);
});

test("an escort's decoy draws a seeker from a transport that is farther off", () => {
  const { w, s, t, decoy, at } = decoyed();
  t.x = -600;
  assert.equal(w.homingTargetOf(s, at), decoy);
});

test('with the decoy gone, a seeker goes for the transport, and boarders for the ship', () => {
  const { w, s, marlin, decoy, t, at } = decoyed();
  decoy.alive = false;
  t.x = -20;
  assert.equal(w.homingTargetOf(s, at), t);
  assert.equal(w.homingTargetOf(s, at, true), marlin);
});

for (const [what, id] of [
  ['boarders', 'ravager_hulk'],
  ['leeches', 'shard_lattice'],
  ['limpets', 'mire_leech'],
])
  test(`${what} fly past a transport, at the ship that escorts it`, () => {
    const w = firstIn(1, { ours: [byId(id), B] }),
      [s] = w.ships,
      escort = w.ships.find((e) => e.side === THEIRS)!;
    assert.ok(useAgain(w, s, 'secondary', 99));
    const [d] = w.drones,
      [t] = w.transports;
    w.arena.place(d, t.x + 300, t.y);
    w.arena.place(escort, t.x + 800, t.y);
    Object.assign(d, { vx: 0, vy: 100 });
    assert.equal(w.aimTargetOf(s, d), t, 'the transport is nearer');
    run(w, 0.3);
    assert.ok(d.vx > 0);
  });
