// Leaving a fight of the campaign (src/sim/gates/way-out.ts): a key held for a moment opens a gate some way off, and the ships that fly into it get away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { callWayOut, wayOutOf } from '../../../../src/sim/gates/way-out.ts';
import { FULL_TURN, radians } from '../../../../src/maths/angles.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import { byId, calm, destroy, eventsOf, run, playOut } from '../arena.ts';
import { near, readJson } from '../../../support/helpers.ts';
import { fight, into, openWayOut, oneAway, fightLeft, nextArriving, calledOff } from './way-out.set-up.ts';
import { NO_SIDE, OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded),
  { away, openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
/** The way out has just been called, round a planet with a belt of mines. `far`: how far from the gate something is. */
function called(seed: number) {
  const w = fight({ seed, mines: { count: 16, spec: campaign.mines } }, calm);
  assert.ok(callWayOut(w, OURS));
  const gate = wayOutOf(w, OURS)!;
  return { w, gate, far: (at: { x: number; y: number }) => w.arena.distance(gate, at) };
}

test('a gate opens some way off', () => {
  for (const seed of SEEDS) {
    const { w, far } = called(seed);
    near(far(w.ships[0]), away, 1, `seed ${seed}`);
  }
});

test('a gate opens clear of the planet and of the mines', () => {
  for (const seed of SEEDS) {
    const { w, gate, far } = called(seed);
    assert.ok(far(w.centralBody) > w.centralBody.r + gate.r + 100, `seed ${seed}`);
    assert.ok(w.mines.length);
    for (const m of w.mines)
      assert.ok(far(w.centralBody) - w.arena.distance(m, w.centralBody) > m.spec.trigger + gate.r, 'out of the belt');
  }
});

test("a gate doesn't open at the enemy", () => {
  for (const seed of SEEDS) {
    const { w, far } = called(seed),
      [, , c, d] = w.ships;
    assert.ok(Math.min(far(c), far(d)) > away / 2, `seed ${seed}`);
  }
});

test('the way out can be called only once', () => {
  for (const seed of SEEDS) assert.ok(!callWayOut(called(seed).w, OURS), `seed ${seed}`);
});

test('nobody comes in to take the place of a ship that got away', () => {
  const { w, a } = oneAway();
  run(w, w.game.match.gate.waitSeconds + 1);
  assert.equal(w.ships[0], a);
});

test('once all ships are away, the others have won', () => {
  const w = fightLeft();
  assert.deepEqual([w.over, w.winner, w.decided, wayOutOf(w, OURS)], [true, THEIRS, false, undefined]);
});

test('a gate that is opening closes again once the way out is called', () => {
  const { w } = nextArriving();
  callWayOut(w, OURS);
  const [gate] = w.gates.filter((g) => !g.exit),
    before = gate.t;
  run(w, 0.1);
  assert.ok(gate.t > before, 'back to closed');
});

test('a ship that was on its way in does not come once the way out is called', () => {
  const { w, a } = calledOff();
  assert.deepEqual([w.gates.length, w.ships[1].alive, a.alive], [1, false, true]);
});

/** Two against two, the way out open, and our first ship gone through it. */
function firstGone(): Fight {
  const w = openWayOut(
    fight({
      teamFleets: [
        [A, B],
        [B, B],
      ],
    }),
  );
  into(w, w.ships[0]);
  run(w, 0.05);
  return w;
}

test('those left behind can still win', () => {
  const w = firstGone(),
    [, b, c, d] = w.ships;
  destroy(w, c, d);
  assert.ok(b.alive);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, OURS]);
});

test('whoever is away wins when the last ships of both sides that are still there go at once', () => {
  const w = firstGone();
  destroy(w, ...w.ships.slice(1));
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, OURS], 'one of ours lives');
});

const MIXED: ShipConfig[][] = [
  [A, B],
  [B, A],
];

test('nothing is won over a convoy that got no harm, by beating the others after getting away', () => {
  const w = openWayOut(fight({ convoy: { side: THEIRS, count: 3, spec: campaign.convoys }, teamFleets: MIXED }));
  into(w, ...w.ships.slice(0, 2));
  run(w, 0.05);
  destroy(w, ...w.ships.slice(2));
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, NO_SIDE]);
});

test('nobody leaves any more once the fight is decided', () => {
  const w = openWayOut(fight({ teamFleets: MIXED })),
    [a, , ...enemies] = w.ships;
  destroy(w, ...enemies);
  run(w, 0.05);
  into(w, a);
  playOut(w);
  assert.deepEqual([a.alive, w.winner], [true, OURS]);
});

/** The way out called with the enemy on every other side: only the way past the central body would be further from them. */
function calledAway(seed: number) {
  const w = fight({ seed }, game),
    [a] = w.ships;
  w.ships.slice(2).forEach((s, i) => {
    const at = w.arena.pointFrom(a, w.arena.bearing(w.centralBody, a), 500 + i * 60);
    w.arena.place(s, at.x, at.y);
  });
  callWayOut(w, OURS);
  return { w, a, gate: wayOutOf(w, OURS)! };
}
const FORTY_SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

test('the gate keeps clear of asteroids', () => {
  let asteroids = 0;
  for (const seed of FORTY_SEEDS) {
    const { w, gate } = calledAway(seed);
    asteroids += w.asteroids.length;
    for (const r of w.asteroids) assert.ok(w.arena.distance(gate, r) > gate.r + r.r + 50, `seed ${seed}`);
  }
  assert.ok(asteroids > 100);
});

test('the central body is not in the way to the gate', () => {
  for (const seed of FORTY_SEEDS) {
    const { w, a, gate } = calledAway(seed),
      way = w.arena.bearing(a, gate),
      passes = w.arena.distanceToSegment(w.centralBody, a, Math.cos(way) * away, Math.sin(way) * away);
    assert.ok(passes > w.centralBody.r + 100, `seed ${seed}`);
  }
});

test('the gate keeps clear of the ship in a small arena', () => {
  const rules = structuredClone(calm);
  Object.assign(rules.arena, { width: 2400, height: 1200 });
  for (const seed of FORTY_SEEDS) {
    const w = fight({ seed }, rules);
    callWayOut(w, OURS);
    assert.ok(w.arena.distance(wayOutOf(w, OURS)!, w.ships[0]) > 600, `seed ${seed}`);
  }
});

/** A point this far from the central body, in the `i`th of 24 directions. */
const round = (w: Fight, i: number, far: number): Point =>
  w.arena.pointFrom(w.centralBody, radians((i / 24) * FULL_TURN), far);

// (A ship by the belt of mines, with an enemy behind it, would have it come out in there.)
test('the gate keeps out of the belt of mines, though the enemy is behind a ship that is by it', () => {
  for (let i = 0; i < 24; i++) {
    const w = fight({ mines: { count: 16, spec: campaign.mines } }, calm),
      at = round(w, i, 1300),
      back = round(w, i, 1700);
    w.arena.place(w.ships[0], at.x, at.y);
    for (const s of w.ships.slice(2)) w.arena.place(s, back.x, back.y);
    callWayOut(w, OURS);
    const far = w.arena.distance(wayOutOf(w, OURS)!, w.centralBody);
    for (const m of w.mines) assert.ok(far - w.arena.distance(m, w.centralBody) > m.spec.trigger, `${i}`);
  }
});

/** The first ship, which was winding up a shot and had hold of an enemy, has flown into the open gate. */
function gone() {
  const w = openWayOut(fight()),
    [a] = w.ships;
  a.spool = {} as Ship['spool'];
  a.tractorTarget = w.ships[2] as Ship['tractorTarget'];
  w.drainEvents();
  into(w, a);
  w.step();
  return { w, a };
}

test('a ship that leaves is done with what it was doing', () => {
  const { a } = gone();
  assert.deepEqual([a.flewOff, a.spool, a.tractorTarget], [true, null, null]);
});

test('a ship that leaves is heard to go through a gate, and not to blow up', () => {
  const { w } = gone();
  assert.deepEqual([eventsOf(w, 'gate').length > 0, eventsOf(w, 'explosion').length], [true, 0]);
});

/** A ship that sends out drones with its own crew in them. */
const CARRIER = ships.find((s) =>
  (['primary', 'secondary'] as const).some((slot) => {
    const ab = s[slot];
    return ab?.type === 'summon' && ab.crewFromShip;
  }),
)!;

/** Presses the first ship's drones out, three times in half a second. */
function sendOutCrew(w: Fight): void {
  const slot = w.ships[0].cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  for (let i = 0; i < 60; i++) w.step([{ [slot]: i % 20 > 3 }]);
}

test('people out in drones go home with the ship that leaves', () => {
  const w = fight({
      teamFleets: [
        [CARRIER, B],
        [B, A],
      ],
    }),
    [a] = w.ships;
  sendOutCrew(w);
  const out = w.drones.filter((d) => d.owner === a).reduce((n, d) => n + d.crew, 0);
  assert.ok(out > 0 && a.crew < CARRIER.crew);
  callWayOut(w, OURS);
  wayOutOf(w, OURS)!.t = 0;
  into(w, a);
  run(w, 0.05);
  assert.deepEqual([a.flewOff, a.crew], [true, CARRIER.crew]);
});

test('a fight that is decided can not be left any more', () => {
  const w = fight();
  w.endTimer = 1;
  assert.ok(!callWayOut(w, OURS));
});

test('a side without a ship there can not leave', () => {
  const w = fight();
  for (const s of w.ships.slice(0, 2)) s.alive = false;
  assert.ok(!callWayOut(w, OURS));
});

test('a fight with no way out can not be left', () => {
  assert.ok(!callWayOut(fight({ wayOut: undefined }), OURS));
});

/** A fight to hold out in, our first ship gone through the way out, and the second too unless it is to `stay`: held and winner. */
function holdingOut(stay: boolean) {
  const w = openWayOut(fight({ holdOut: { side: OURS, seconds: openSeconds + 1 } })),
    [a, b] = w.ships;
  into(w, a);
  if (!stay) into(w, b);
  run(w, 1);
  playOut(w);
  return [w.decided, w.winner];
}

test('whoever is away has not held out', () => {
  assert.deepEqual(holdingOut(false), [false, 1]);
});

test('somebody who stays holds out, also for those who are away', () => {
  assert.deepEqual(holdingOut(true), [true, 0]);
});

// (Nobody else is there: only lasting wins.)
test('getting away from a fight that goes on to the end wins nothing', () => {
  const w = fight({ holdOut: { side: OURS, seconds: 60, toTheEnd: true }, teamFleets: MIXED });
  for (const s of w.ships.slice(2)) s.alive = false;
  openWayOut(w);
  into(w, ...w.ships.slice(0, 2));
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner], [true, false, NO_SIDE]);
});

test('whoever leaves a convoy has not stopped it, and has lost', () => {
  const w = openWayOut(fight({ convoy: { side: THEIRS, count: 3, spec: campaign.convoys } }));
  into(w, ...w.ships.slice(0, 2));
  playOut(w);
  assert.deepEqual([w.over, w.decided, w.winner, w.convoys[0].caught], [true, false, THEIRS, 0]);
});
