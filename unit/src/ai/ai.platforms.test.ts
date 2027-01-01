// How computer pilots deal with platforms (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { radians } from '../../../src/maths/angles.ts';
import { byId } from '../sim/arena.ts';
import { guarded } from '../sim/platforms.set-up.ts';

test("a computer pilot fires its point defense at an enemy's platform", () => {
  const { w, s, p } = guarded({ a: byId('nova_ascendant') });
  s.x = p.x + 100;
  assert.equal(new AIPilot(w, s, 'hard').update().primary, true);
});

test('a computer pilot gets out of a line that is drawn at it', () => {
  let hits = 0;
  for (let k = 0; k < 8; k++) {
    const { w, s, p } = guarded({ spec: { restSeconds: 60 } }),
      pilot = new AIPilot(w, s, 'hard');
    s.angle = radians((k * Math.PI) / 4);
    const crew = s.crew;
    while (p.rest === 0 && w.time < 10) w.step([pilot.update()]);
    if (s.crew < crew) hits++;
  }
  assert.ok(hits <= 3, `hit ${hits} times of 8`);
});

test("a computer pilot flies around a platform, and doesn't shoot at one of its own side", () => {
  for (const i of [0, 1]) {
    const { w, p } = guarded({ a: byId('iron_swarm'), b: byId('iron_swarm'), spec: { damage: 0 } }),
      s = w.ships[i],
      pilot = new AIPilot(w, s, 'hard'),
      other = w.ships[1 - i];
    Object.assign(other, { x: p.x + 100, y: p.y - 900 });
    Object.assign(s, { x: p.x, y: p.y + 80, vx: 0, vy: -150, angle: radians(-Math.PI / 2) });
    const input = pilot.update();
    assert.equal(input.primary, !i, i ? 'its own' : "an enemy's");
    assert.ok(input.left || input.right, 'turns aside');
  }
});
