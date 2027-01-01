// How computer pilots deal with the central body and its flares (src/ai/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { Hazard } from '../../../src/sim/world/entities.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { byId, calm, put } from '../sim/arena.ts';
import { weightless, around, firing } from '../sim/hazards/flare-and-jets.set-up.ts';

const jets = calm.centralBody.ionJets!;

const STRAIGHT_ON = { thrust: true, left: false, right: false, primary: false, secondary: false };

/**
 * A ship above the line a hazard points along, while it builds, its nose already pointing up (straight across its path), and
 * its pilot.
 */
function aboveHazard(kind: 'star' | 'blackHole') {
  const {
    w,
    h,
    ships: [s],
  } = around(kind, [500, 20]);
  return { h, s, pilot: new AIPilot(w, s) };
}

for (const [kind, what] of [
  ['star', 'flare'],
  ['blackHole', 'jet'],
] as const) {
  test(`the computer pilot heads straight across the path of a ${what} while it builds`, () => {
    assert.deepEqual(aboveHazard(kind).pilot.think(), STRAIGHT_ON);
  });

  test(`the computer pilot below the path of a building ${what} turns to head down`, () => {
    const { s, pilot } = aboveHazard(kind);
    s.y = -20;
    const below = pilot.think();
    assert.ok(below.left || below.right);
  });

  test(`the computer pilot has nothing to get away from while a ${what} is calm`, () => {
    const { h, pilot } = aboveHazard(kind);
    h.phase = 'calm';
    assert.notDeepEqual(pilot.think(), STRAIGHT_ON); // it just cruises
  });
}

/** What a ship's pilot does on the path of a star's flare that is like this. */
function onFlarePath(flare: Partial<Hazard>) {
  const {
    w,
    h,
    ships: [s],
  } = around('star', [500, 0]);
  Object.assign(h, flare);
  return new AIPilot(w, s).think();
}

const CALM: Partial<Hazard> = { phase: 'calm' };

/** It is firing, with its front this far out. */
const frontAt = (front: number): Partial<Hazard> => ({ phase: 'firing', front });

test('the computer pilot ignores a flare whose front has passed it', () => {
  assert.deepEqual(onFlarePath(frontAt(900)), onFlarePath(CALM));
});

test('the computer pilot dodges a flare still on its way', () => {
  assert.notDeepEqual(onFlarePath(frontAt(300)), onFlarePath(frontAt(900)));
});

test('the computer pilot shields against a flare about to hit', () => {
  const w = new Fight(weightless('star'), [byId('tomb_scythe')], { seed: 3 });
  const ship = put(w.ships[0], 500, 0);
  Object.assign(w.hazards[0], { phase: 'firing', angle: radians(0), front: 500 - ship.r - 100 });
  assert.equal(ship.cfg.secondary?.type, 'shield');
  assert.equal(new AIPilot(w, ship).think().secondary, true);
});

/**
 * What the pilot does just outside the gap it keeps from a plain planet, but inside the wider one it keeps from a black hole,
 * its nose pointing up, by a central body this dense.
 */
function byBody(density: number) {
  const w = new Fight(weightless('planet'), [byId('red_marlin')], { seed: 3 });
  w.theme.centralBody.densityMultiplier = density;
  const s = w.ships[0];
  put(s, w.centralBody.x + w.centralBody.r + s.r + calm.ai.centralBodySafetyMargin * 1.3, w.centralBody.y, {
    angle: radians(Math.PI / 2),
  });
  return new AIPilot(w, s).think();
}

test('the computer pilot keeps further from a denser central body, which pulls harder', () => {
  const dense = byBody(1.6);
  assert.equal(dense.right, true, 'turns to head out at a slant');
  assert.equal(dense.thrust, true);
  assert.notDeepEqual(byBody(1), dense, 'a plain planet at the same distance is no danger');
});

/** This ship right in a firing jet, with an enemy near. */
function insideJet(ship: string) {
  const { w, h, s, t } = firing('blackHole', ship);
  Object.assign(t, { x: 500, y: 250 });
  Object.assign(s, { x: 500, y: 0 });
  return { w, h, s };
}

/** Its hull clear of the jet, but not the circle its knives fly on or the place behind it where a mine is laid. */
function besideJet(ship: string) {
  const { w, h, s } = insideJet(ship);
  s.y = jets.width / 2 + s.r + 5;
  return { w, h, s };
}

for (const [what, ship, slot] of [
  ['drones', 'bastion_carrier', 'secondary'],
  ['knives', 'polite_disagreement', 'primary'],
  ['mines', 'mine_layer', 'secondary'],
] as const) {
  test(`the computer pilot launches no ${what} into a firing jet from inside it`, () => {
    const { w, s } = insideJet(ship);
    assert.equal(new AIPilot(w, s).think()[slot], false);
  });

  test(`the computer pilot launches no ${what} into a firing jet from right beside it`, () => {
    const { w, s } = besideJet(ship);
    assert.equal(new AIPilot(w, s).think()[slot], false);
  });

  test(`the computer pilot launches ${what} beside a jet once it is over`, () => {
    const { w, h, s } = besideJet(ship);
    h.phase = 'calm';
    assert.equal(new AIPilot(w, s).think()[slot], true);
  });
}
