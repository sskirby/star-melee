// How computer pilots deal with a planet's defenses (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radians } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { byId } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import type { Skill } from '../../../src/config/types.ts';
import { guarded } from '../sim/hazards/defenses.set-up.ts';
import { EIGHT_WAYS, flyUntilFired } from './ai.set-up.ts';
import { THEIRS } from '../../../src/sim/world/sides.ts';

/** The computer's ship, a Nova Ascendant unless told otherwise, close to a platform, with the enemy far away. */
function besideOne(skill: Skill = 'hard', ship = 'nova_ascendant') {
  const { w, s, t, p } = guarded(1500, [byId(ship), byId('chrome_raider')]);
  Object.assign(t, { x: -1500 });
  Object.assign(s, { x: p.x + 150 });
  return { w, s, p, pilot: new AIPilot(w, s, skill) };
}

test('a computer pilot spares it the lasers that aim themselves', () => {
  const { w, s, p, pilot } = besideOne();
  assert.deepEqual(w.autoTargets(s, ability(s.cfg, 'primary', 'beam')), [p], 'the only thing in reach');
  assert.equal(pilot.update().primary, false);
});

/** The same, about to fly into the platform, on a way past the planet. */
function aboutToHitOne(skill?: Skill, ship?: string) {
  const one = besideOne(skill, ship);
  Object.assign(one.s, { x: one.p.x, y: one.p.y + 100, angle: radians(-Math.PI / 2), vx: 0, vy: -200 });
  return one;
}

test('a computer pilot spares it those lasers also when about to fly into it', () => {
  assert.equal(aboutToHitOne().pilot.update().primary, false);
});

for (const [weapon, ship] of [
  ['gun', 'chrome_raider'],
  ['beam', 'fold_navigator'],
]) {
  test(`a computer pilot fires a ${weapon} that it has to aim at one that it is about to fly into`, () => {
    assert.equal(aboutToHitOne('hard', ship).pilot.update().primary, true);
  });
}

test("an Easy pilot that holds its fire still fires those lasers at an enemy's platform that it is about to fly into", () => {
  const { w, s, p, pilot } = aboutToHitOne('easy');
  p.side = THEIRS;
  w.energyUsed[s.player] = 15; // (three volleys, after which it holds its fire)
  assert.equal(pilot.update().primary, true);
});

/** Whether its shot hits a nimble ship whose pilot starts well out from the platform, its nose turned this way. */
function hitStartingAt(angle: number): boolean {
  const { w, s, t, p } = guarded(1500),
    pilot = new AIPilot(w, s, 'hard');
  Object.assign(t, { x: -1500 });
  Object.assign(s, { x: p.x + 400, angle: radians(angle) });
  flyUntilFired(w, pilot, p);
  assert.ok(p.rest > 0, 'it fired');
  return s.crew < s.cfg.crew;
}

test('a computer pilot in a nimble ship mostly gets out of its line', () => {
  const hits = EIGHT_WAYS.filter(hitStartingAt).length;
  assert.ok(hits <= 3, `hit ${hits} times of 8`);
});
