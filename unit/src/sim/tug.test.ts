// Tug of war (src/sim/tug.ts): a wreck that ships hook on a line and tow to a gate, who has it in the end, and one that falls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { bodiesIn } from '../../../src/sim/things.ts';
import { goalOf, shareOfPush, towerOf } from '../../../src/sim/tug.ts';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { byId, calm, run } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import { FULL_TURN } from '../../../src/maths/angles.ts';
import { battle, beside, atGate, beat, towedByFoe } from './tug.set-up.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.tugs;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [0, 0, 1, 1],
  GO = { thrust: true };
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('the wreck starts as far from one side as from the other, on an orbit, and each side has a gate behind it that stays open', () => {
  const ways = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const w = battle({ seed, rules: calm }),
      { hulk: h, arena, centralBody: body } = w,
      [mine, theirs] = [0, 1].map((side) => goalOf(w, side)!);
    assert.ok(Math.abs(arena.distance(h, mine) - arena.distance(h, theirs)) < 1);
    assert.deepEqual(
      [mine, theirs].map((g) => Math.sign(arena.dx(body, g))),
      [w.ships[0], w.ships[2]].map((s) => Math.sign(arena.dx(body, s))),
    );
    ways.add(`${Math.sign(h.y)} ${Math.sign(h.vx)}`);
    const out = arena.distance(h, body);
    run(w, 10);
    assert.ok(Math.abs(arena.distance(h, body) - out) < 60, 'it stays up');
    assert.deepEqual([mine.t, theirs.t, w.gates.length], [0, 0, 2]);
  }
  assert.equal(ways.size, 4, 'above or below, one way round or the other');
});

test('a ship that comes close hooks it, and tows all of its mass: a heavy one is hardly slowed', () => {
  const w = battle(),
    [a] = w.ships,
    [heavy] = ships.toSorted((x, y) => y.mass - x.mass);
  beside(w, a, spec.radius + a.r + spec.reach + 5);
  run(w, 0.1);
  assert.equal(w.hulk.by, null, 'not close enough');
  beside(w, a);
  run(w, 0.1);
  assert.equal(towerOf(w, w.hulk), a);
  /** How fast it goes to the left after two seconds of thrust, alone and with the wreck. */
  const speeds = (cfg: ShipConfig) =>
    [false, true].map((tows) => {
      const v = battle({
          teamFleets: [
            [cfg, B],
            [B, A],
          ],
        }),
        [s] = v.ships;
      beside(v, s, tows ? 80 : 1500);
      s.angle = Math.PI as Ship['angle'];
      v.hulk.length = 0;
      run(v, 2, [GO]);
      assert.equal(v.hulk.by, tows ? s.id : null);
      return -s.vx;
    });
  const [alone, towing] = speeds(A),
    [fast, slowed] = speeds(heavy);
  assert.ok(towing < alone * 0.6, `${towing} of ${alone}`);
  assert.ok(slowed / fast > towing / alone + 0.2, `${slowed} of ${fast}`);
});

test('the wreck follows on its line, and the ship turns more slowly until it is rid of it', () => {
  const w = battle(),
    [a] = w.ships,
    turned = (s: Ship) => {
      const was = s.angle;
      run(w, 0.1, [{ left: true }]);
      return Math.abs(s.angle - was);
    };
  a.angle = 1 as Ship['angle'];
  const freely = turned(a);
  beside(w, a);
  run(w, 0.05);
  assert.ok(Math.abs(turned(a) / freely - spec.turnMultiplier) < 0.01);
  a.angle = Math.PI as Ship['angle'];
  run(w, 5, [GO]);
  const far = w.arena.distance(a, w.hulk);
  assert.ok(far > spec.line * 0.9 && far < spec.line + a.r + 15, `${far} behind`);
  assert.ok(w.hulk.vx < -20, 'it comes along');
  assert.ok(Math.abs(Math.cos(w.hulk.angle) + 1) < 0.02, 'bow first');
  w.arena.place(a, w.hulk.x + spec.snaps + 50, w.hulk.y);
  w.drainEvents();
  run(w, 0.02);
  assert.deepEqual(
    [w.hulk.by, a.towing, w.drainEvents().some((e) => e.type === 'snap')],
    [null, undefined, true],
    'a jump snaps the line',
  );
});

test('of two that come close at once the nearer one has it', () => {
  const w = battle(),
    [a, , c] = w.ships;
  beside(w, a, 90);
  w.arena.place(c, w.hulk.x + 80, w.hulk.y);
  run(w, 0.02);
  assert.equal(w.hulk.by, c.id);
});

test('the wreck is whose gate it goes through, whoever tows it, and the others leave', () => {
  for (const side of [0, 1]) {
    const w = battle();
    atGate(w, side);
    run(w, 0.1);
    assert.deepEqual([w.towedBy, w.hulks.length, w.held], [side, 0, true]);
    assert.deepEqual(
      w.ships.map((s) => s.left ?? false),
      SIDES.map((s) => s !== side),
    );
    end(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  }
});

test('nothing can take the wreck, or a ship, from those who have it through their gate', () => {
  for (const side of [0, 1]) {
    const w = battle(),
      mine = side ? [2, 3] : [0, 1];
    atGate(w, side);
    run(w, 0.1);
    beat(w, ...mine);
    end(w);
    assert.deepEqual([w.winner, mine.map((i) => w.ships[i].alive)], [side, [true, true]]);
  }
});

test('nobody comes in for the others any more in the step in which the wreck goes through', () => {
  const w = battle({
    teamFleets: [
      [A, B, A],
      [B, A, B],
    ],
  });
  const incoming = () => w.gates.find((g) => g.player === 2 && !g.goal);
  beat(w, 2);
  while (!incoming()) w.step();
  incoming()!.t = 1e-6;
  const g = goalOf(w, 0)!;
  w.arena.place(w.hulk, g.x, g.y);
  w.step();
  assert.equal(w.towedBy, 0);
  end(w);
  assert.ok(!w.ships[2].alive);
});

test('a wreck that burns once the fight is decided is no news', () => {
  const w = battle({ falls: true }),
    body = w.centralBody;
  beat(w, 0, 1);
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.hulk, body.x + body.r, body.y);
  run(w, 0.1);
  assert.deepEqual([w.hulks.length, w.towedBy], [0, null]);
});

test('the way out keeps away from the gates for the wreck', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = battle({ rules: calm, seed, wayOut: campaign.retreat }),
      g = goalOf(w, 0)!,
      way = (seed / 60) * FULL_TURN;
    w.arena.place(w.ships[0], g.x + Math.cos(way) * campaign.retreat.away, g.y + Math.sin(way) * campaign.retreat.away);
    callWayOut(w, 0);
    const out = wayOutOf(w, 0)!;
    for (const one of [g, goalOf(w, 1)!]) assert.ok(w.arena.distance(out, one) > out.r + one.r, `seed ${seed}`);
  }
});

test('it bounces off the central body', () => {
  const w = battle({ rules: calm }),
    { hulk: h, centralBody: body } = w;
  w.arena.place(h, body.r + h.r + 50, 0);
  Object.assign(h, { vx: -200, vy: 0 });
  run(w, 0.6);
  assert.ok(h.alive && h.vx > 0);
  // And off a singularity, also if it is one that falls.
  const v = battle({ falls: true }),
    [s] = v.ships,
    hole = {
      id: 9999,
      kind: 'well' as const,
      r: 40,
      owner: s,
      GM: 0,
      x: 900,
      y: 600,
      vx: 0,
      vy: 0,
      radius: 300,
      softening: 50,
      t: 9,
      duration: 9,
      color: '#ffffff',
      alive: true,
    };
  v.wells.push(hole);
  v.arena.place(v.hulk, hole.x + hole.r + v.hulk.r + 20, hole.y);
  Object.assign(v.hulk, { vx: -200, vy: 0 });
  run(v, 0.5);
  assert.ok(v.hulk.alive && v.hulk.vx > 0, `${v.hulk.vx}`);
});

test('one that falls spirals down in a while, burns up, and then the others have won', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const w = battle({ falls: true, rules: calm, seed });
    assert.deepEqual([!!goalOf(w, 0), !!goalOf(w, 1)], [true, false]);
    for (const s of w.ships) w.arena.place(s, 2200, 1200);
    while (w.hulks.length && w.time < 120) {
      for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, x: 2200, y: 1200 });
      w.step();
    }
    assert.ok(w.time > 20 && w.time < 60, `down after ${w.time} s`);
    assert.equal(w.towedBy, -1);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1]);
  }
});

/** A wreck that falls, with both of the others beaten. */
function othersBeaten() {
  const w = battle({ falls: true });
  beat(w, 2, 3);
  run(w, 5);
  return w;
}

test("the others can't hook a wreck that falls", () => {
  const w = battle({ falls: true }),
    [, , c] = w.ships;
  beside(w, c);
  run(w, 0.1);
  assert.equal(w.hulk.by, null);
});

test("beating the others doesn't end a fight over a wreck that falls", () => {
  assert.equal(othersBeaten().endTimer, null);
});

test('a wreck that falls is saved by hooking it and towing it home, also with the others beaten', () => {
  const w = othersBeaten(),
    [a] = w.ships;
  beside(w, a);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id);
  atGate(w, 0);
  w.arena.place(a, w.hulk.x, w.hulk.y + 60);
  run(w, 0.1);
  end(w);
  assert.deepEqual([w.towedBy, w.winner], [0, 0]);
});

test('a wreck that falls is lost with nobody left to save it', () => {
  const lost = battle({ falls: true });
  beat(lost, 0, 1);
  end(lost);
  assert.deepEqual([lost.over, lost.winner], [true, 1]);
});

test('a wreck that falls is not saved by leaving the battle', () => {
  const gone = battle({ falls: true, wayOut: campaign.retreat });
  callWayOut(gone, 0);
  run(gone, campaign.retreat.openSeconds + 0.1);
  for (const s of gone.ships.slice(0, 2)) {
    const g = gone.gates.find((x) => x.exit)!;
    gone.arena.place(s, g.x, g.y);
  }
  beat(gone, 2, 3);
  end(gone);
  assert.notEqual(gone.winner, 0);
});

test('a gate to tow to is no gate that a ship comes through', () => {
  const w = battle({
      teamFleets: [
        [A, B, A],
        [B, A, B],
      ],
    }),
    { waitSeconds } = w.game.match.gate;
  beat(w, 0);
  run(w, waitSeconds / 2);
  assert.ok(!w.ships[0].alive);
  run(w, waitSeconds / 2 + 0.2);
  assert.ok(w.ships[0].alive);
  assert.ok(w.arena.distance(w.ships[0], goalOf(w, 0)!) > 200);
  assert.ok(goalOf(w, 0) && goalOf(w, 1));
});

test('it plays the same from a snapshot, and a made-up side is refused', () => {
  const w = battle({ rules: game }),
    copy = battle({ rules: game });
  beside(w, w.ships[0]);
  run(w, 1, [GO]);
  const saved = JSON.parse(JSON.stringify(saveWorld(w)));
  loadWorld(copy, saved);
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const v of [w, copy]) run(v, 2, [GO, GO, GO, GO]);
  assert.equal(hashWorld(copy), hashWorld(w));
  copy.hulks[0].x += 1;
  assert.notEqual(hashWorld(copy), hashWorld(w));
  assert.throws(() => loadWorld(copy, { ...saved, towedBy: 7 }), /towed/);
  assert.equal(bodiesIn(w), bodiesIn({ ...w, hulks: [] }) + 1);
});

test('only the ship that tows is slowed down', () => {
  const { w, a, c } = towedByFoe();
  assert.ok(shareOfPush(w, c) < 1 && shareOfPush(w, a) === 1);
});
