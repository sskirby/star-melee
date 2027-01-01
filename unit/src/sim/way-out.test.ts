// Leaving a battle of the campaign (src/sim/way-out.ts): a key held for a moment opens a gate some way off, and the ships that fly into it get away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import { FULL_TURN, radians } from '../../../src/maths/angles.ts';
import { byId, calm, run } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle, into, oneAway, fightLeft, nextArriving, calledOff } from './way-out.set-up.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded),
  { away, openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** Until the fight is over. */
const toTheEnd = (w: World) => run(w, w.game.match.endDelay + 0.1);

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
/** The way out has just been called, round a planet with a belt of mines. `far`: how far from the gate something is. */
function called(seed: number) {
  const w = battle({ seed, mines: { count: 16, spec: campaign.mines } }, calm);
  assert.ok(callWayOut(w, 0));
  const gate = wayOutOf(w, 0)!;
  return { w, gate, far: (at: { x: number; y: number }) => w.arena.distance(gate, at) };
}

test('a gate opens some way off', () => {
  for (const seed of SEEDS) {
    const { w, far } = called(seed);
    assert.ok(Math.abs(far(w.ships[0]) - away) < 1, `seed ${seed}`);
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
  for (const seed of SEEDS) assert.ok(!callWayOut(called(seed).w, 0), `seed ${seed}`);
});

test('nobody comes in to take the place of a ship that got away', () => {
  const { w, a } = oneAway();
  run(w, w.game.match.gate.waitSeconds + 1);
  assert.equal(w.ships[0], a);
});

test('once all ships are away, the others have won', () => {
  const w = fightLeft();
  assert.deepEqual([w.over, w.winner, w.held, wayOutOf(w, 0)], [true, 1, false, undefined]);
});

test('a gate that is opening closes again once the way out is called', () => {
  const { w } = nextArriving();
  callWayOut(w, 0);
  const [gate] = w.gates.filter((g) => !g.exit),
    before = gate.t;
  run(w, 0.1);
  assert.ok(gate.t > before, 'back to closed');
});

test('a ship that was on its way in does not come once the way out is called', () => {
  const { w, a } = calledOff();
  assert.deepEqual([w.gates.length, w.ships[1].alive, a.alive], [1, false, true]);
});

test('those left behind can still win, also when the last ships of both sides go at once', () => {
  const w = battle({
      teamFleets: [
        [A, B],
        [B, B],
      ],
    }),
    [a, b, c, d] = w.ships;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  into(w, a);
  run(w, 0.05);
  for (const s of [c, d]) {
    s.invuln = 0;
    w.damageShip(s, 999);
  }
  assert.ok(b.alive);
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner], [true, 0]);

  const v = battle({
    teamFleets: [
      [A, B],
      [B, B],
    ],
  });
  callWayOut(v, 0);
  run(v, openSeconds + 0.1);
  into(v, v.ships[0]);
  run(v, 0.05);
  for (const s of v.ships.slice(1)) {
    s.invuln = 0;
    v.damageShip(s, 999);
  }
  toTheEnd(v);
  assert.deepEqual([v.over, v.winner], [true, 0], 'one of ours lives');
});

test('nobody leaves any more once the battle is decided, and nothing is won over a convoy that got no harm', () => {
  const w = battle({
    convoy: { side: 1, count: 3, spec: campaign.convoys },
    teamFleets: [
      [A, B],
      [B, A],
    ],
  });
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  for (const s of w.ships.slice(0, 2)) into(w, s);
  run(w, 0.05);
  for (const s of w.ships.slice(2)) {
    s.invuln = 0;
    w.damageShip(s, 999);
  }
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner], [true, -1]);

  const v = battle({
      teamFleets: [
        [A, B],
        [B, A],
      ],
    }),
    [a, , ...foes] = v.ships;
  callWayOut(v, 0);
  run(v, openSeconds + 0.1);
  for (const s of foes) {
    s.invuln = 0;
    v.damageShip(s, 999);
  }
  run(v, 0.05);
  into(v, a);
  toTheEnd(v);
  assert.deepEqual([a.alive, v.winner], [true, 0]);
});

test('the gate keeps clear of rocks, the central body and what is in the way, and of the ship in a small arena', () => {
  const rules = structuredClone(calm);
  Object.assign(rules.arena, { width: 2400, height: 1200 });
  let rocks = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const w = battle({ seed }, game),
      [a] = w.ships;
    // (Enemies on every other side: only the way past the body would be further from them.)
    w.ships.slice(2).forEach((s, i) => {
      const at = w.arena.pointFrom(a, w.arena.bearing(w.centralBody, a), 500 + i * 60);
      w.arena.place(s, at.x, at.y);
    });
    callWayOut(w, 0);
    const gate = wayOutOf(w, 0)!,
      way = w.arena.bearing(a, gate);
    rocks += w.asteroids.length;
    for (const r of w.asteroids) assert.ok(w.arena.distance(gate, r) > gate.r + r.r + 50, `rocks, seed ${seed}`);
    assert.ok(
      w.arena.distanceToSegment(w.centralBody, a, Math.cos(way) * away, Math.sin(way) * away) > w.centralBody.r + 100,
      `nothing in the way, seed ${seed}`,
    );
    const small = battle({ seed }, rules);
    callWayOut(small, 0);
    assert.ok(small.arena.distance(wayOutOf(small, 0)!, small.ships[0]) > 600, `small arena, seed ${seed}`);
  }
  assert.ok(rocks > 100);
  // (A ship by the belt of mines, with an enemy behind it, would have it come out in there.)
  const { centralBody: body } = battle({}, calm);
  for (let i = 0; i < 24; i++) {
    const v = battle({ mines: { count: 16, spec: campaign.mines } }, calm),
      at = v.arena.pointFrom(body, radians((i / 24) * FULL_TURN), 1300),
      back = v.arena.pointFrom(body, radians((i / 24) * FULL_TURN), 1700);
    v.arena.place(v.ships[0], at.x, at.y);
    for (const s of v.ships.slice(2)) v.arena.place(s, back.x, back.y);
    callWayOut(v, 0);
    const far = v.arena.distance(wayOutOf(v, 0)!, body);
    for (const m of v.mines) assert.ok(far - v.arena.distance(m, body) > m.spec.trigger, `out of the belt, ${i}`);
  }
});

test('a ship that leaves is done with what it was doing, and is heard to go', () => {
  const w = battle(),
    [a] = w.ships,
    heard: string[] = [];
  w.onEvent = (e) => {
    heard.push(e.type);
  };
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  a.spool = {} as Ship['spool'];
  a.tractorTarget = w.ships[2] as Ship['tractorTarget'];
  heard.length = 0;
  into(w, a);
  w.step();
  assert.deepEqual(
    [a.left, a.spool, a.tractorTarget, heard.includes('gate'), heard.includes('explosion')],
    [true, null, null, true, false],
  );
});

test('people out in drones go home with the ship that leaves', () => {
  const D = ships.find((s) =>
    (['primary', 'secondary'] as const).some((slot) => {
      const ab = s[slot];
      return ab?.type === 'summon' && ab.crewFromShip;
    }),
  )!;
  const w = battle({
      teamFleets: [
        [D, B],
        [B, A],
      ],
    }),
    [a] = w.ships,
    slot = a.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  for (let i = 0; i < 60; i++) w.step([{ [slot]: i % 20 > 3 }]);
  const out = w.drones.filter((d) => d.owner === a).reduce((n, d) => n + d.crew, 0);
  assert.ok(out > 0 && a.crew < D.crew);
  callWayOut(w, 0);
  wayOutOf(w, 0)!.t = 0;
  into(w, a);
  run(w, 0.05);
  assert.deepEqual([a.left, a.crew], [true, D.crew]);
});

test('a battle that is decided can not be left any more, nor one without a ship there, or that has no way out', () => {
  const w = battle();
  w.endTimer = 1;
  assert.ok(!callWayOut(w, 0));
  const v = battle();
  for (const s of v.ships.slice(0, 2)) s.alive = false;
  assert.ok(!callWayOut(v, 0));
  assert.ok(!callWayOut(battle({ wayOut: undefined }), 0));
});

test('whoever is away has not held out, unless somebody stayed to do so', () => {
  const holds = (stay: boolean) => {
    const w = battle({ holdOut: { side: 0, seconds: openSeconds + 1 } }),
      [a, b] = w.ships;
    callWayOut(w, 0);
    run(w, openSeconds + 0.1);
    into(w, a);
    if (!stay) into(w, b);
    run(w, 1);
    toTheEnd(w);
    return [w.held, w.winner];
  };
  assert.deepEqual(
    [holds(false), holds(true)],
    [
      [false, 1],
      [true, 0],
    ],
  );
  // (Nobody else is there: only lasting wins.)
  const w = battle({
    holdOut: { side: 0, seconds: 60, toTheEnd: true },
    teamFleets: [
      [A, B],
      [B, A],
    ],
  });
  for (const s of w.ships.slice(2)) s.alive = false;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  for (const s of w.ships.slice(0, 2)) into(w, s);
  toTheEnd(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, -1]);
});

test('nor has a convoy been stopped, or got through', () => {
  const w = battle({ convoy: { side: 1, count: 3, spec: campaign.convoys } });
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  for (const s of w.ships.slice(0, 2)) into(w, s);
  toTheEnd(w);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, false, 1, 0]);
});
