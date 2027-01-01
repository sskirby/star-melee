// How the pilot of the Dominion's flagship flies it (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, weightless, seated } from '../sim/arena.ts';
import { bigShip, beat } from '../sim/flagship.set-up.ts';
const shipped = bigShip();

test('its pilot cruises behind the escorts and holds its fire, and goes for the enemy once it is desperate', () => {
  const flown = (phase: 1 | 2 | 3) => {
    const w = new World(
        weightless,
        seated([byId('concord_explorer'), shipped, byId('chrome_raider')], { sides: [0, 1, 1] }),
        { seed: 2 },
      ),
      [s, b, e] = w.ships,
      pilot = new AIPilot(w, b, 'hard');
    for (const ship of w.ships) {
      ship.vx = ship.vy = 0;
      ship.invuln = 0;
    }
    w.step([{}]);
    if (phase > 1) beat(w, e);
    if (phase > 2) b.crew = 10;
    w.step([{}]);
    b.shield = phase === 1 ? 1 : 0;
    let fired = 0,
      thrust = 0,
      off = Infinity;
    Object.assign(b, { x: 700, y: 0, vx: 0, vy: 0, angle: radians(0) });
    for (let i = 0; i < 180; i++) {
      Object.assign(s, {
        x: b.x + 180 * 1.25 * Math.cos(b.angle) + 120 * Math.cos(b.angle),
        y: b.y + 345 * Math.sin(b.angle),
        vx: 0,
        vy: 0,
        crew: s.cfg.crew,
      });
      const input = pilot.update();
      if (input.primary || input.secondary) fired++;
      if (input.thrust) thrust++;
      off = Math.abs(normAngle(w.arena.bearing(b, s) - b.angle));
      w.step([{}, input]);
      b.energy = b.cfg.energy.max;
    }
    return { fired, thrust, off };
  };
  const [behind, open, desperate] = [flown(1), flown(2), flown(3)];
  assert.equal(behind.fired, 0, 'an enemy right in front of it, behind its shield');
  assert.ok(open.fired > 0, 'and with its shield down');
  assert.ok(desperate.thrust > 150, `full thrust at it: ${desperate.thrust}`);
  assert.ok(
    open.thrust < desperate.thrust && behind.thrust < desperate.thrust,
    `${behind.thrust} ${open.thrust} ${desperate.thrust}`,
  );
});
