// How computer pilots deal with singularities (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { byId, duel, run, weightless, withAbility } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs, willTrip } from '../../../src/ai/projectile.ts';
import { untilBlast } from '../../../src/ai/threats.ts';
import { radians, fromDegrees } from '../../../src/maths/angles.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import { open, scene } from '../sim/field/singularity.set-up.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');
const CORE = CHARGE.well!.coreRadius!;

/** Flying right at this height, the singularity to its right and 400 up: what kind of hole it sees, and does it turn? */
function passingAt(y: number) {
  const { w, s } = scene('dominion_wedge');
  w.ships[1].cloak = 99; // nobody to fight
  Object.assign(s, { x: 0, y, vx: 200, vy: 0, angle: radians(0) });
  const pilot = new AIPilot(w, s),
    hole = pilot.fallsInto();
  const { left, right } = pilot.think();
  return { hole: hole?.kind ?? null, turns: left || right };
}

test('the computer pilot steers clear of a singularity in its way', () => {
  assert.deepEqual(passingAt(400), { hole: 'well', turns: true });
});

test('the computer pilot pays no heed to a singularity out of its way', () => {
  assert.equal(passingAt(800).hole, null);
});

test('the computer pilot sees that one will be gone before it gets there', () => {
  const { w, s, well } = scene('dominion_wedge');
  s.vx = 200;
  well.t = 0.3;
  assert.equal(new AIPilot(w, s).fallsInto(), null);
});

test('the computer pilot opens no singularity on an enemy so near that it would fall in too', () => {
  const throws = (distance: number) => {
    const { w, s, t } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
    t.x = distance;
    return new AIPilot(w, s).think().secondary;
  };
  assert.deepEqual([throws(200), throws(300)], [false, true]);
});

test('the computer pilot fires its beam at an enemy in reach', () => {
  const { w, s } = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
  assert.equal(new AIPilot(w, s).think().primary, true);
});

test('the computer pilot holds a beam that a singularity would stop', () => {
  const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
  open(w, t, 125, 400);
  assert.equal(new AIPilot(w, s).think().primary, false);
});

/** An agile ship drifts in the pull of a singularity, with its enemy out of sight. */
function inThePull() {
  const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: 2300, y: -1300, cloak: 99 });
  const well = open(w, t, 0, 400, true);
  Object.assign(s, { x: 300, y: 400, angle: radians(Math.PI), vx: -60 });
  return { w, s, well };
}

test('a ship that coasts in the pull of a singularity crashes into it', () => {
  const { w, s, well } = inThePull();
  run(w, well.duration);
  assert.ok(s.crew < s.cfg.crew);
});

test('the computer pilot flies an agile ship out of the pull of a singularity', () => {
  const { w, s, well } = inThePull(),
    pilot = new AIPilot(w, s);
  for (let i = 0; i < well.duration / w.dt; i++) w.step([pilot.update()]);
  assert.equal(s.crew, s.cfg.crew);
});

/** A computer pilot whose ship falls toward a singularity at 150, 60 off its surface, its nose this many degrees off the way in. */
function falling(id: string, noseOff: number) {
  const { w, s, t } = duel(id, 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: 2300, y: -1300 });
  const well = open(w, t, 0, 400, true);
  Object.assign(s, {
    x: well.r + s.r + 60,
    y: 400,
    vx: -150,
    angle: radians(Math.PI - fromDegrees(noseOff)),
    energy: s.cfg.energy.max,
  });
  return new AIPilot(w, s).think();
}

for (const [id, noseOff] of [
  ['veiled_crescent', 0],
  ['paradox_box', 0],
  ['umbral_weaver', 180],
  ['teardrop_probe', 180],
] as const) {
  test(`a computer ${byId(id).name} gets out of a fall into a singularity as out of one into the central body`, () => {
    assert.equal(falling(id, noseOff).secondary, true);
  });
}

test('a computer pilot does not blink straight at a singularity that it falls into', () => {
  assert.equal(falling('umbral_weaver', 0).secondary, false);
});

/** Whether a Dreadnought loses crew to a singularity between it and the enemy that it starts to ram. */
function ramsIntoSingularity() {
  const { w, s, t } = duel('basilica_dreadnought', 'dominion_wedge', { rules: weightless });
  t.x = 700;
  open(w, t, 220, 400).t = 99;
  const pilot = new AIPilot(w, s);
  w.useAbility(s, 'secondary');
  let crashed = false;
  for (let i = 0; i < 3 / w.dt; i++) {
    const crew = s.crew;
    w.step([pilot.update()]);
    crashed ||= s.crew < crew && w.wells.some((h) => w.arena.distance(s, h) < 90);
  }
  return crashed;
}

test('a computer pilot that rams breaks off for a singularity in between', () => {
  assert.equal(ramsIntoSingularity(), false);
});

/** A Nova Ascendant with an enemy in front of it. */
function enemyInFront() {
  const at = duel('nova_ascendant', 'dominion_wedge', { rules: weightless });
  at.t.x = 600;
  return at;
}

/** The same, with a singularity in between that lasts this long. */
function singularityInBetween(seconds: number) {
  const at = enemyInFront();
  open(at.w, at.t, 200, 400).t = seconds;
  return at;
}

/**
 * The pilot's forecasts of a bomb that flies at the enemy: does a nova trip on it, how long until a timed bomb goes off, and
 * would a nova with no trigger catch its owner?
 */
function forecasts({ w, s, t }: ReturnType<typeof duel>) {
  const pilot = new AIPilot(w, s),
    nova = ability(s.cfg, 'secondary', 'projectile');
  const timed = spawnProjectile(w, t, {
    x: 0,
    y: 400,
    angle: radians(0),
    speed: 100,
    ab: { ...CHARGE, well: undefined, lifetime: 4, fuse: true },
  });
  const until = untilBlast(pilot, timed);
  w.projectiles.length = 0;
  return {
    trips: willTrip(pilot, nova, t),
    until: Math.round(until * 10) / 10,
    bombsUs: bombsUs(pilot, { ...nova, explode: { ...nova.explode!, proximity: 0 } }, t),
  };
}

test("the pilot's forecasts of a bomb have it fly on to the enemy with nothing in between", () => {
  assert.deepEqual(forecasts(enemyInFront()), { trips: true, until: 4, bombsUs: false });
});

test("the pilot's forecasts of a bomb stop at a singularity", () => {
  const { trips, until, bombsUs } = forecasts(singularityInBetween(99));
  assert.deepEqual({ trips, bombsUs }, { trips: false, bombsUs: true });
  assert.ok(until < 2, `${until}`);
});

test("the pilot's forecasts of a bomb do not stop at a singularity that has collapsed by then", () => {
  assert.deepEqual(forecasts(singularityInBetween(0.05)), forecasts(enemyInFront()));
});

test('the pilot holds on to a charge that opens on release when an enemy comes near', () => {
  const { w, s, t } = duel(FRIGATE, 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility(FRIGATE, 'secondary', { burstOnRelease: true }),
  });
  t.x = 400;
  w.step([{ secondary: true }]);
  t.x = 200;
  assert.equal(new AIPilot(w, s).think().secondary, true);
});

/** An Umbral Weaver with an enemy far ahead, and how far it blinks. */
function weaverBehindEnemy() {
  const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', { rules: weightless });
  const { distance } = ability(s.cfg, 'secondary', 'blink');
  Object.assign(s, { y: 900, energy: s.cfg.energy.max });
  Object.assign(t, { x: distance + 700, y: 900 });
  return { w, s, t, distance };
}

test('the pilot blinks after an enemy far ahead', () => {
  const { w, s } = weaverBehindEnemy();
  assert.equal(new AIPilot(w, s).think().secondary, true);
});

test('the pilot does not blink to right beside a singularity', () => {
  const { w, s, t, distance } = weaverBehindEnemy();
  open(w, t, distance, 900 + CORE + s.r + 60);
  assert.equal(new AIPilot(w, s).think().secondary, false);
});

test('the pilot keeps as far from a singularity whatever the central body is', () => {
  const { w, s, well } = scene(),
    pilot = new AIPilot(w, s),
    before = pilot.safeDistance(well);
  w.theme = { ...w.theme, centralBody: { ...w.theme.centralBody, densityMultiplier: 2 } };
  assert.equal(pilot.safeDistance(well), before);
});
