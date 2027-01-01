// How computer pilots deal with the central body and its flares (src/ai/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { radians } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { byId, calm } from '../sim/arena.ts';
import { weightless, around, firing } from '../sim/hazards.set-up.ts';
const jets = calm.centralBody.ionJets!;

test("the computer pilot heads across a flare's path while it builds, and out of a jet", () => {
  for (const kind of ['star', 'blackHole'] as const) {
    // Above the line the hazard points along, nose already pointing up (straight across its path).
    const {
      w,
      h,
      ships: [s],
    } = around(kind, [500, 20]);
    const pilot = new AIPilot(w, s);
    assert.deepEqual(
      pilot.think(),
      { thrust: true, left: false, right: false, primary: false, secondary: false },
      kind,
    );
    // Below the line, it turns the other way.
    Object.assign(s, { y: -20 });
    const below = pilot.think();
    assert.ok(below.left || below.right, `${kind}: turns to head down`);
    // Calm: nothing to get away from, so it just cruises (here: not burning straight up).
    Object.assign(s, { y: 20 });
    h.phase = 'calm';
    assert.notDeepEqual(
      pilot.think(),
      { thrust: true, left: false, right: false, primary: false, secondary: false },
      `${kind}: calm`,
    );
  }
});

test('the computer pilot ignores a flare whose front has passed it, and shields against one about to hit', () => {
  const {
    w,
    h,
    ships: [s],
  } = around('star', [500, 0]);
  Object.assign(h, { phase: 'firing', front: 900 });
  const passed = new AIPilot(w, s).think();
  h.phase = 'calm';
  assert.deepEqual(passed, new AIPilot(w, s).think(), 'flies as if there were no flare');
  h.phase = 'firing';
  h.front = 300;
  assert.notDeepEqual(new AIPilot(w, s).think(), passed, 'but dodges one still on its way');

  const t = new World(weightless('star'), [byId('tomb_scythe')], { seed: 3 });
  const ship = Object.assign(t.ships[0], { x: 500, y: 0, vx: 0, vy: 0 });
  Object.assign(t.hazards[0], { phase: 'firing', angle: radians(0), front: 500 - ship.r - 100 });
  const slot = ship.cfg.primary?.type === 'shield' ? 'primary' : 'secondary';
  assert.equal(ship.cfg[slot]?.type, 'shield');
  assert.equal(new AIPilot(t, ship).think()[slot], true);
});

test('the computer pilot keeps further from a denser central body, which pulls harder', () => {
  const think = (density: number) => {
    const w = new World(weightless('planet'), [byId('red_marlin')], { seed: 3 });
    w.theme.centralBody.densityMultiplier = density;
    const s = w.ships[0];
    // Just outside the gap it keeps from a plain planet, but inside the wider one it keeps from a black hole.
    Object.assign(s, {
      x: w.centralBody.x + w.centralBody.r + s.r + calm.ai.centralBodySafetyMargin * 1.3,
      y: w.centralBody.y,
      vx: 0,
      vy: 0,
      angle: radians(Math.PI / 2),
    });
    return new AIPilot(w, s).think();
  };
  const dense = think(1.6);
  assert.equal(dense.right, true, 'turns to head out at a slant');
  assert.equal(dense.thrust, true);
  assert.notDeepEqual(think(1), dense, 'a plain planet at the same distance is no danger');
});

test('the computer pilot launches no drones, knives or mines into a firing jet from inside it or right beside it', () => {
  for (const [ship, slot] of [
    ['bastion_carrier', 'secondary'],
    ['polite_disagreement', 'primary'],
    ['mine_layer', 'secondary'],
  ] as const) {
    const { w, h, s, t } = firing('blackHole', ship);
    Object.assign(t, { x: 500, y: 250 });
    // Its hull clear of the jet, but not the circle its knives fly on or the place behind it where a mine is laid.
    const beside = jets.width / 2 + s.r + 5;
    for (const y of [0, beside]) {
      Object.assign(s, { x: 500, y });
      assert.equal(new AIPilot(w, s).think()[slot], false, `${ship} at ${y}`);
    }
    h.phase = 'calm';
    assert.equal(new AIPilot(w, s).think()[slot], true, `${ship}, once it is over`);
  }
});
