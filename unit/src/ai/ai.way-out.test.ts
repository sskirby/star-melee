// How computer pilots leave a fight (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callWayOut, wayOutOf } from '../../../src/sim/gates/way-out.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { byId, calm, put } from '../sim/arena.ts';
import { fight } from '../sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

test('computer pilots of that side fly to it, and those of the other go on fighting', () => {
  const w = fight({}, calm),
    pilots = w.ships.map((s) => new AIPilot(w, s));
  callWayOut(w, OURS);
  for (const s of w.ships) s.invuln = 99;
  while (!w.over && w.time < 40) w.step(pilots.map((p) => p.update()));
  assert.deepEqual([w.over, w.winner, w.ships.map((s) => !!s.flewOff)], [true, THEIRS, [true, true, false, false]]);
});

/**
 * A Dreadnought with its charge on and a Fold Navigator fly by their pilots to the way out for 90 steps, an enemy just behind
 * the Dreadnought: how far that one was from the gate before and is after, and whether the Navigator pressed to teleport.
 */
function fleeing() {
  const w = fight({
      teamFleets: [
        [byId('basilica_dreadnought'), byId('fold_navigator')],
        [B, A],
      ],
    }),
    [d, f, foe] = w.ships;
  callWayOut(w, OURS);
  const gate = wayOutOf(w, OURS)!;
  for (const s of [d, f]) {
    const at = w.arena.pointFrom(gate, radians(0), 900 + s.player * 300);
    w.arena.place(s, at.x, at.y);
    Object.assign(s, { angle: w.arena.bearing(s, gate), vx: 0, vy: 0, energy: s.cfg.energy.max });
  }
  const behind = w.arena.pointFrom(d, radians(0), 150);
  w.arena.place(foe, behind.x, behind.y);
  w.useAbility(d, 'secondary');
  const pilots = [d, f].map((s) => new AIPilot(w, s));
  const start = w.arena.distance(d, gate);
  let teleported = false;
  for (let i = 0; i < 90; i++) {
    const keys = pilots.map((p) => p.update());
    teleported ||= !!keys[1].secondary;
    w.step(keys);
  }
  return { w, d, gate, start, teleported };
}

test('a pilot that is leaving does not turn to ram an enemy', () => {
  const { w, d, gate, start } = fleeing();
  assert.ok(w.arena.distance(d, gate) < start - 50, `${start} to ${w.arena.distance(d, gate)}`);
  assert.ok(Math.abs(normAngle(d.angle - w.arena.bearing(d, gate))) < 0.6, 'nose to the gate');
});

test('a pilot that is leaving does not teleport to behind an enemy', () => {
  assert.equal(fleeing().teleported, false);
});

/** A Fold Navigator and a partner against one enemy. */
function navigatorAgainstOne() {
  const w = fight({
    teamFleets: [
      [byId('fold_navigator'), B],
      [B, A],
    ],
  });
  w.time = 10;
  w.ships[3].alive = false;
  return w;
}

/** Does the Navigator's pilot press to teleport, with the enemy in sight and looking away? */
function teleports(w: ReturnType<typeof fight>) {
  const [f, , foe] = w.ships;
  put(f, -400, 1100, { angle: radians(0), energy: f.cfg.energy.max });
  put(foe, 400, 1100, { angle: radians(0), invuln: 0 });
  return new AIPilot(w, f).think().secondary;
}

test('a pilot teleports to behind an enemy that looks away', () => {
  const w = navigatorAgainstOne();
  assert.equal(teleports(w), true);
});

test('a pilot that is leaving does not teleport to behind an enemy that looks away', () => {
  const w = navigatorAgainstOne();
  callWayOut(w, OURS);
  assert.equal(teleports(w), false);
});
