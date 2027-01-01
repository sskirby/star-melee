// How computer pilots leave a battle (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { byId, calm } from '../sim/arena.ts';
import { battle } from '../sim/way-out.set-up.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

test('computer pilots of that side fly to it, and those of the other go on fighting', () => {
  const w = battle({}, calm),
    pilots = w.ships.map((s) => new AIPilot(w, s));
  callWayOut(w, 0);
  for (const s of w.ships) s.invuln = 99;
  while (!w.over && w.time < 40) w.step(pilots.map((p) => p.update()));
  assert.deepEqual([w.over, w.winner, w.ships.map((s) => !!s.left)], [true, 1, [true, true, false, false]]);
});

test('a pilot that is leaving neither turns to ram an enemy nor jumps to behind one', () => {
  const D = byId('basilica_dreadnought'),
    F = byId('fold_navigator'),
    w = battle({
      teamFleets: [
        [D, F],
        [B, A],
      ],
    }),
    [d, f, foe] = w.ships;
  callWayOut(w, 0);
  const gate = wayOutOf(w, 0)!;
  for (const s of [d, f]) {
    const at = w.arena.pointFrom(gate, radians(0), 900 + s.player * 300);
    w.arena.place(s, at.x, at.y);
    Object.assign(s, { angle: w.arena.bearing(s, gate), vx: 0, vy: 0, energy: s.cfg.energy.max });
  }
  const behind = w.arena.pointFrom(d, radians(0), 150);
  w.arena.place(foe, behind.x, behind.y);
  const slot = (s: Ship, type: string) => (s.cfg.primary?.type === type ? 'primary' : 'secondary');
  w.useAbility(d, slot(d, 'buff'));
  const pilots = [d, f].map((s) => new AIPilot(w, s));
  const start = w.arena.distance(d, gate);
  for (let i = 0; i < 90; i++) {
    const keys = pilots.map((p) => p.update());
    assert.ok(!keys[1][slot(f, 'teleport')], 'no jump');
    w.step(keys);
  }
  assert.ok(w.arena.distance(d, gate) < start - 50, `${start} to ${w.arena.distance(d, gate)}`);
  assert.ok(Math.abs(normAngle(d.angle - w.arena.bearing(d, gate))) < 0.6, 'nose to the gate');
});

test('nor does it jump when it would have, with an enemy in sight that looks away', () => {
  const jumps = (leaving: boolean) => {
    const w = battle({
        teamFleets: [
          [byId('fold_navigator'), B],
          [B, A],
        ],
      }),
      [f, , foe, other] = w.ships;
    w.time = 10;
    other.alive = false;
    if (leaving) callWayOut(w, 0);
    w.arena.place(f, -400, 1100);
    w.arena.place(foe, 400, 1100);
    Object.assign(f, { angle: radians(0), vx: 0, vy: 0, energy: f.cfg.energy.max });
    Object.assign(foe, { angle: radians(0), vx: 0, vy: 0, invuln: 0 });
    return new AIPilot(w, f).think()[f.cfg.primary?.type === 'teleport' ? 'primary' : 'secondary'];
  };
  assert.deepEqual([jumps(false), jumps(true)], [true, false]);
});
