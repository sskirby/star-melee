// How computer pilots leave a battle (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { byId, calm, put } from '../sim/arena.ts';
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

const slotOf = (s: Ship, type: string) => (s.cfg.primary?.type === type ? 'primary' : 'secondary');

/**
 * A Dreadnought with its charge on and a Fold Navigator fly by their pilots to the way out for 90 steps, an enemy just behind
 * the Dreadnought: how far that one was from the gate before and is after, and whether the Navigator pressed to jump.
 */
function fleeing() {
  const w = battle({
      teamFleets: [
        [byId('basilica_dreadnought'), byId('fold_navigator')],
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
  w.useAbility(d, slotOf(d, 'buff'));
  const pilots = [d, f].map((s) => new AIPilot(w, s));
  const start = w.arena.distance(d, gate);
  let jumped = false;
  for (let i = 0; i < 90; i++) {
    const keys = pilots.map((p) => p.update());
    jumped ||= !!keys[1][slotOf(f, 'teleport')];
    w.step(keys);
  }
  return { w, d, gate, start, jumped };
}

test('a pilot that is leaving does not turn to ram an enemy', () => {
  const { w, d, gate, start } = fleeing();
  assert.ok(w.arena.distance(d, gate) < start - 50, `${start} to ${w.arena.distance(d, gate)}`);
  assert.ok(Math.abs(normAngle(d.angle - w.arena.bearing(d, gate))) < 0.6, 'nose to the gate');
});

test('a pilot that is leaving does not jump to behind an enemy', () => {
  assert.equal(fleeing().jumped, false);
});

/** Whether a Fold Navigator's pilot presses to jump behind an enemy in sight that looks away. */
function jumps({ leaving }: { leaving: boolean }) {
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
  put(f, -400, 1100, { angle: radians(0), energy: f.cfg.energy.max });
  put(foe, 400, 1100, { angle: radians(0), invuln: 0 });
  return new AIPilot(w, f).think()[slotOf(f, 'teleport')];
}

test('a pilot that is leaving does not jump to behind an enemy that looks away, as it otherwise would', () => {
  assert.deepEqual([jumps({ leaving: false }), jumps({ leaving: true })], [true, false]);
});
