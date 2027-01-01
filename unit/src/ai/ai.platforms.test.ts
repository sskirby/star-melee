// How computer pilots deal with platforms (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { radians } from '../../../src/maths/angles.ts';
import { byId } from '../sim/arena.ts';
import { guarded } from '../sim/hazards/platform.set-up.ts';
import { EIGHT_WAYS, flyUntilFired } from './ai.set-up.ts';

test("a computer pilot fires its point defense at an enemy's platform", () => {
  const { w, s, p } = guarded({ a: byId('nova_ascendant') });
  s.x = p.x + 100;
  assert.equal(new AIPilot(w, s, 'hard').update().primary, true);
});

/** Whether its shot hits an Iron Swarm whose computer pilot starts with its nose turned this way. */
function hitStartingAt(angle: number): boolean {
  const { w, s, p } = guarded({ spec: { restSeconds: 60 } }),
    pilot = new AIPilot(w, s, 'hard');
  s.angle = radians(angle);
  const crew = s.crew;
  flyUntilFired(w, pilot, p);
  return s.crew < crew;
}

test('a computer pilot gets out of a line that is drawn at it', () => {
  const hits = EIGHT_WAYS.filter(hitStartingAt).length;
  assert.ok(hits <= 3, `hit ${hits} times of 8`);
});

/** What the computer presses that is about to fly into a platform, of the enemy's for the first ship, its own for the second. */
function flyingIntoPlatform(seat: 0 | 1) {
  const { w, p } = guarded({ a: byId('iron_swarm'), b: byId('iron_swarm'), spec: { damage: 0 } }),
    s = w.ships[seat],
    pilot = new AIPilot(w, s, 'hard'),
    other = w.ships[1 - seat];
  Object.assign(other, { x: p.x + 100, y: p.y - 900 });
  Object.assign(s, { x: p.x, y: p.y + 80, vx: 0, vy: -150, angle: radians(-Math.PI / 2) });
  return pilot.update();
}

test("a computer pilot turns aside from an enemy's platform in its way, and shoots at it", () => {
  const { left, right, primary } = flyingIntoPlatform(0);
  assert.equal(primary, true);
  assert.ok(left || right, 'turns aside');
});

test("a computer pilot turns aside from its own side's platform, and doesn't shoot at it", () => {
  const { left, right, primary } = flyingIntoPlatform(1);
  assert.equal(primary, false);
  assert.ok(left || right, 'turns aside');
});
