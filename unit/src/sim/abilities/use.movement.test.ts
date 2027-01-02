// Ways of moving and hiding: cloaks, flips, teleports and blinks, rewind, mirage fields,
// transforming, dives and the chance engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { ability, near } from '../../../support/helpers.ts';
import {
  still,
  weightless,
  byId,
  duel,
  run,
  hold,
  until,
  put,
  crewLost,
  eventsOf,
  useAgain,
  withAbility,
} from '../arena.ts';
import type { SimEvent } from '../../../../src/sim/world/world.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import type { ShipConfig, Slot } from '../../../../src/config/types.ts';
import { degrees, normAngle, radians, toRadians, fromDegrees } from '../../../../src/maths/angles.ts';
import { speedOf } from '../../../../src/sim/space/motion.ts';
import { teleport } from '../../../../src/sim/abilities/teleport.ts';
import { makeRng } from '../../../../src/maths/util.ts';

test('cloak hides the ship and attacking reveals it', () => {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  run(w, 10 * w.dt);
  s.energy = s.cfg.energy.max;
  w.step([{ primary: true }]);
  assert.equal(s.cloak, 0);
});

/** A lone ship flying at (200, 50), with its nose at this angle, just after using its special. */
function afterFlip(cfg: ShipConfig, angle = 0): Ship {
  const w = new Fight(still, [cfg], { seed: 1 });
  const s = put(w.ships[0], 1000, 600, { vx: 200, vy: 50, angle: radians(angle) });
  useAgain(w, s, 'secondary', 99);
  return s;
}

/** A Brawler whose flip is a quarter turn that does this to its course. */
const quarterFlip = (velocity: 'reverse' | 'rotate' | 'keep' | 'stop') =>
  withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity });

test("the brawler's flip reverses its course and keeps its nose where it was", () => {
  const brawler = byId('starwing_brawler');
  assert.equal(ability(brawler, 'secondary', 'maneuver').velocity, 'reverse');
  const s = afterFlip(brawler, 0.4);
  near(s.angle, 0.4, 1e-9, 'its nose');
  assert.deepEqual([s.vx, s.vy], [-200, -50]);
});

test('a reversal sends the ship back the way it came whatever its turn', () => {
  const s = afterFlip(quarterFlip('reverse'));
  near(s.angle, Math.PI / 2, 1e-9, 'its nose');
  assert.deepEqual([s.vx, s.vy], [-200, -50]);
});

test('a velocity-rotating flip turns the ship and its course together', () => {
  const s = afterFlip(quarterFlip('rotate'));
  near(s.angle, Math.PI / 2, 1e-9, 'its nose');
  near(s.vx, -50, 1e-9, 'vx');
  near(s.vy, 200, 1e-9, 'vy');
});

/** The velocity of a ship that flew at (200, 50), after a quarter turn by a maneuver of this kind. */
function courseAfter(velocity: 'keep' | 'stop'): [number, number] {
  const s = afterFlip(quarterFlip(velocity));
  return [s.vx, s.vy];
}

test('a flip that keeps its course drifts on as before', () => assert.deepEqual(courseAfter('keep'), [200, 50]));

test('a flip that stops leaves the ship at rest', () => assert.deepEqual(courseAfter('stop'), [0, 0]));

for (const [event, ship] of [
  ['buff', 'wraithsong_corsair'],
  ['transform', 'variable_kestrel'],
  ['impact', 'starwing_brawler'],
] as const)
  test(`the special of ${ship} is shown: ${event}`, () => {
    // (what is shown is what the world tells the screen and the sound)
    const { w } = duel(ship, 'dominion_wedge');
    w.step([{ secondary: true }]);
    assert.ok(eventsOf(w, event).length > 0);
  });

/** The events of 400 steps of fire at a Corsair in its mirage field, both ships held where they are and the Corsair's crew kept up. */
function fireAtAMirageField() {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  s.cfg = { ...s.cfg, energy: { max: 999, regenPerSecond: 999 } };
  t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 99 };
  const events: SimEvent[] = [];
  for (let i = 0; i < 400; i++) {
    t.crew = 99;
    hold(w, w.dt, [{ primary: true }], s, t);
    events.push(...w.drainEvents());
  }
  return { events, t };
}

test('a mirage field lets some shots pass through', () => {
  const { events, t } = fireAtAMirageField();
  const phased = events.filter((e) => e.type === 'phase').length;
  const hits = events.filter((e) => e.type === 'hit' && e.id === t.id).length;
  // evadeChance 0.6: well over half the shots should pass through.
  assert.ok(phased > hits, `phased ${phased}, hit ${hits}`);
  assert.ok(hits > 0);
});

test("teleporting lands behind the enemy and keeps the ship's own velocity and facing", () => {
  const { w, s, t } = duel('fold_navigator', 'iron_swarm', { rules: weightless });
  const teleport = ability(s.cfg, 'secondary', 'teleport');
  put(t, 1200, -600, { angle: toRadians(degrees(90)), vx: 100 });
  Object.assign(s, { angle: toRadians(degrees(200)), vx: -50, vy: 80 });
  w.step([{ secondary: true }]);
  until(w, () => eventsOf(w, 'teleport').length > 0, teleport.spoolTime + 2 * w.dt);
  const behind = w.arena.pointFrom(t, t.angle, -teleport.behindDistance);
  assert.ok(w.arena.distance(s, behind) < 5, `${w.arena.distance(s, behind)} from just behind the enemy`);
  near(normAngle(s.angle - toRadians(degrees(200))), 0, 0.001, 'its own facing');
  assert.deepEqual([s.vx, s.vy].map(Math.round), [-50, 80], 'its own velocity');
});

/** A Navigator that has teleported while its enemy was cloaked, its chance drawn from this seed. */
function teleportedBlind(seed: number) {
  const { w, s, t } = duel('fold_navigator', 'kharr_raptor');
  w.rng = makeRng(seed);
  put(t, 1200, -600);
  w.step([{ secondary: true }, { secondary: true }]);
  assert.ok(t.cloak > 0, 'cloaked while the teleport spools up');
  const teleport = ability(s.cfg, 'secondary', 'teleport');
  run(w, teleport.spoolTime + 2 * w.dt);
  return { w, s, t, teleport };
}

for (const seed of [1, 2, 3]) {
  test(`teleporting with a cloaked enemy still teleports (seed ${seed})`, () => {
    const { w, s } = teleportedBlind(seed);
    assert.ok(w.arena.distance(s, { x: 0, y: 400 }) > 50);
  });

  test(`teleporting does not find a cloaked enemy to land behind (seed ${seed})`, () => {
    const { w, s, t, teleport } = teleportedBlind(seed);
    assert.ok(Math.abs(w.arena.distance(s, t) - teleport.behindDistance) > 30);
  });
}

test('teleporting with a cloaked enemy does not go to the same place each time', () => {
  const landings = [1, 2, 3].map((seed) => teleportedBlind(seed).s.x);
  assert.equal(new Set(landings).size, 3);
});

/** The way a shot of the enemy's heads once the subverter has subverted it: it was coming up at the Agreement from below. */
function headingOfSubvertedShot(cloaked: boolean): number {
  const { w, s, t } = duel('polite_disagreement', 'kharr_raptor');
  t.x = 700;
  w.step([{}, { primary: true }]);
  const shot = put(w.projectiles[0], s.x, s.y + 100, { vy: -600 });
  t.cloak = cloaked ? 3 : 0;
  w.step([{ secondary: true }]);
  assert.equal(shot.owner, s);
  return shot.angle;
}

test('a shot subverted by the subverter goes at the maker that it can see', () => {
  near(headingOfSubvertedShot(false), 0, 0.3, 'at the enemy, to the right');
});

test('a shot subverted by the subverter goes back the way it came if its maker is cloaked', () => {
  near(headingOfSubvertedShot(true), Math.PI / 2, 0.1, 'back up');
});

/** Flies on for a while and returns where the ship was after each step. */
function pathOf(w: Fight, s: Ship, seconds: number) {
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([{}]);
    path.push({ x: s.x, y: s.y });
  }
  return path;
}

test('rewind puts the ship back where it was seconds ago', () => {
  const { w, s } = duel('paradox_box', 'iron_swarm');
  put(s, 600, 600, { vx: 100 });
  const path = pathOf(w, s, 4);
  const then = path[path.length - 1 - Math.round(ability(s.cfg, 'secondary', 'rewind').seconds / w.dt)];
  s.crew -= 3;
  w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, then) < 10, `${w.arena.distance(s, then)} from where it was`);
  assert.equal(crewLost(s), 3); // time travel doesn't bring the crew back
});

/** A Variable Kestrel that has just transformed, its key still down. */
function transformed() {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'transform');
  w.step([{ secondary: true }]);
  return { w, s, t, ab };
}

test('a transformation flips once per press, not again while the key is held', () => {
  const { w, s } = transformed();
  assert.equal(s.mode, 1);
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(s.mode, 1);
});

test('a second press transforms a ship back', () => {
  const { w, s } = transformed();
  run(w, 1); // past its cooldown
  w.step([{ secondary: true }]);
  assert.equal(s.mode, 0);
});

test('a transformed ship turns faster', () => {
  const { w, s, ab } = transformed(),
    a0 = s.angle;
  w.step([{ left: true }]);
  near(s.angle - a0, fromDegrees(s.cfg.turnRate * ab.turnMultiplier) * w.dt, 1e-9, 'how far it turned');
});

test("a transformed ship's gunpod hits harder", () => {
  const { w, s, t, ab } = transformed(),
    gun = ability(s.cfg, 'primary', 'projectile');
  hold(w, 0.4, [{ primary: true }], s, t);
  const hits = eventsOf(w, 'hit').map((e) => e.amount);
  assert.ok(hits.length > 0);
  for (const amount of hits) assert.equal(amount, gun.damage * ab.damageMultiplier);
});

/** A press of a Kestrel's gunpod at an enemy 700 ahead, in this mode: how long the round lasts, and what the enemy lost. */
function gunpodAtLongRange(mode: 0 | 1) {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', {
    aCfg: withAbility('variable_kestrel', 'primary', { jitter: degrees(0) }),
    rules: weightless,
  });
  s.y = t.y = 900; // clear of the central body
  t.x = s.x + 700;
  if (mode) {
    w.step([{ secondary: true }]);
    w.step([{}]);
  }
  w.step([{ primary: true }]);
  const { lifetime } = w.projectiles[0];
  hold(w, 1.5, [{}], s, t);
  return { lifetime, lost: crewLost(t) };
}

test('the gunpod reaches twice as far in fighter mode as in Guardian mode', () => {
  const gun = ability(byId('variable_kestrel'), 'primary', 'projectile');
  const [fighter, guardian] = [gunpodAtLongRange(0), gunpodAtLongRange(1)];
  assert.equal(fighter.lost, gun.damage * gun.salvo!.count, 'Fighter mode');
  assert.equal(guardian.lost, 0, 'Guardian mode');
  assert.equal(fighter.lifetime, 2 * guardian.lifetime);
});

for (const [from, to, mode, rounds] of [
  ['Fighter', 'Guardian', 0, [1, 1.1]],
  ['Guardian', 'Fighter', 1, [2, 0.55]],
] as const)
  test(`a salvo begun in ${from} mode keeps its damage and range through a change to ${to} mode`, () => {
    const { w, s } = duel('variable_kestrel', 'dominion_wedge', { rules: weightless });
    if (mode) {
      w.step([{ secondary: true }]);
      run(w, 1);
    }
    s.angle = radians(Math.PI / 2); // away from the enemy
    w.step([{ primary: true }]);
    w.step([{ secondary: true }]);
    assert.equal(s.mode, 1 - mode);
    run(w, 0.3);
    assert.deepEqual(
      w.projectiles.map((p) => [p.damage, p.lifetime]),
      Array(3).fill(rounds),
    );
  });

type Effect = 'swap' | 'vanish' | 'asteroid' | 'refill' | 'spin' | 'teleport';

/** A Longshot whose drive can only come out as `kind`, and its enemy 500 off, drifting to the right. */
function gambling(kind: Effect, enemy: string) {
  const cfg = withAbility('golden_longshot', 'secondary', { effects: [{ kind, weight: 1 }] });
  const { w, s, t } = duel('golden_longshot', enemy, { aCfg: cfg });
  t.x = 500;
  t.vx = 80;
  return { w, s, t, cfg };
}

/** The same with a torpedo of the enemy's in flight (to make vanish), and the drive used: where both were before that. */
function driven(kind: Effect) {
  const { w, s, t, cfg } = gambling(kind, 'talon_interceptor');
  w.step([{}, { secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  s.energy = 15;
  const before = { s: s.x, t: t.x, angle: t.angle, asteroids: w.asteroids.length };
  w.step([{ secondary: true }]);
  return { w, s, t, cfg, before };
}

const OUTCOMES: Record<Effect, (after: ReturnType<typeof driven>) => void> = {
  swap: ({ s, t, before }) => {
    near(s.x, before.t, 5, 'where the ship is');
    near(t.x, before.s, 5, 'where the enemy is');
  },
  vanish: ({ w }) => assert.equal(w.projectiles.length, 0),
  asteroid: ({ w, before }) => assert.equal(w.asteroids.length, before.asteroids + 1),
  refill: ({ s }) => assert.ok(s.energy > s.cfg.energy.max - 1),
  spin: ({ t, before }) => {
    assert.ok(t.vx < 0);
    near(Math.abs(t.angle - before.angle), Math.PI, 1e-9, 'how far the enemy is turned');
  },
  teleport: ({ w, s, t, cfg }) =>
    assert.ok(w.arena.distance(s, t) >= ability(cfg, 'secondary', 'gamble').teleportDistance),
};

for (const [kind, check] of Object.entries(OUTCOMES) as [Effect, (typeof OUTCOMES)[Effect]][])
  test(`the chance engine can ${kind}`, () => {
    const after = driven(kind);
    assert.deepEqual(
      eventsOf(after.w, 'gamble').map((e) => e.kind),
      [kind],
    );
    check(after);
  });

for (const kind of ['swap', 'vanish', 'asteroid', 'spin', 'teleport'] as const) {
  const outcome = kind === 'teleport' ? 'teleport' : 'refill';
  test(`the chance engine does not find a cloaked enemy: its ${kind} comes out as ${outcome}`, () => {
    const { w, s, t } = gambling(kind, 'kharr_raptor');
    w.step([{}, { secondary: true }]);
    assert.ok(t.cloak > 0);
    s.energy = 15;
    w.drainEvents();
    const vx = t.vx;
    w.step([{ secondary: true }]);
    const seen = eventsOf(w, 'gamble');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].kind, outcome);
    assert.ok(w.arena.distance(seen[0], s) < 5, 'shown at the ship that used it, not at the hidden one');
    near(t.x, 500, 5, 'the cloaked ship is left where it was');
    near(t.vx, vx, 5, 'and as fast');
    assert.ok(t.cloak > 0, 'still cloaked');
    assert.equal(w.asteroids.length, 0);
  });
}

test('a piercing dive hurts what it passes through', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 200;
  w.step([{ secondary: true }]);
  assert.ok(s.x > 300);
  assert.equal(crewLost(t), ability(s.cfg, 'secondary', 'blink').pathDamage);
});

/** The crew that a Probe's dive takes from an enemy that is this far ahead of where it sets off. */
function diveHurts(ahead: number): number {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  put(t, s.x + ahead, s.y);
  w.step([{ secondary: true }]);
  return crewLost(t);
}

/** How near the path of a dive the enemy's centre has to be: the dive is a little narrower than the hull. */
function diveReach(): number {
  const { s, t } = duel('teardrop_probe', 'dominion_wedge');
  return t.r + s.r * 0.7;
}

const DIVE = ability(byId('teardrop_probe'), 'secondary', 'blink');
for (const [name, ahead, crew] of [
  ['hurts what the ship overlaps where it lands', DIVE.distance + diveReach() - 2, DIVE.pathDamage],
  ['misses what is just out of reach of where it lands', DIVE.distance + diveReach() + 2, 0],
  ['hurts what the ship overlaps where it sets off', -(diveReach() - 2), DIVE.pathDamage],
  ['misses what is just out of reach behind where it sets off', -(diveReach() + 2), 0],
] as const)
  test(`a dive ${name}`, () => {
    assert.equal(diveHurts(ahead), crew);
  });

/** Who blinked, and by what, as a ship uses this ability and then has these keys down for a second. */
function teleportsOf(id: string, slot: Slot, patch: object = {}, input: object = {}): string[] {
  const { w, s, t } = duel(id, 'iron_swarm', { aCfg: withAbility(id, slot, patch) });
  run(w, 1); // (somewhere to rewind to)
  useAgain(w, s, slot);
  run(w, 1, [input]);
  const names = new Map([
    [s.id, 'self'],
    [t.id, 'enemy'],
  ]);
  return eventsOf(w, 'teleport').map((e) => `${names.get(e.id) ?? '?'}: ${e.by.type}`);
}

/** A Longshot whose drive can only come out as this. */
const onlyEffect = (kind: Effect) => ({ effects: [{ kind, weight: 1 }] });

const BLINKS: [string, () => string[], string[]][] = [
  [
    'a teleport as the gun fires',
    () => teleportsOf('chrome_raider', 'secondary', {}, { primary: true }),
    ['self: teleport'],
  ],
  ['a teleport', () => teleportsOf('fold_navigator', 'secondary'), ['self: teleport']],
  ['a dive', () => teleportsOf('teardrop_probe', 'secondary'), ['self: blink']],
  [
    'a gambled swap',
    () => teleportsOf('golden_longshot', 'secondary', onlyEffect('swap')),
    ['self: gamble', 'enemy: gamble'],
  ],
  ['a gambled teleport', () => teleportsOf('golden_longshot', 'secondary', onlyEffect('teleport')), ['self: gamble']],
];
for (const [name, seen, causes] of BLINKS)
  test(`every blink of ${name} says which ability caused it`, () => {
    assert.deepEqual(seen(), causes);
  });

test('a cloak runs out after its time', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', { rules: weightless });
  w.step([{ secondary: true }]);
  const { duration } = ability(s.cfg, 'secondary', 'cloak');
  run(w, duration - 0.1);
  assert.ok(s.cloak > 0 && eventsOf(w, 'decloak').length === 0);
  run(w, 0.2);
  assert.deepEqual([s.cloak, eventsOf(w, 'decloak').length], [0, 1]);
});

test('being hit reveals a cloaked ship', () => {
  const { w, t } = duel('iron_swarm', 'kharr_raptor');
  w.step([{}, { secondary: true }]);
  run(w, 1, [{ primary: true }]);
  assert.ok(crewLost(t) > 0);
  assert.equal(t.cloak, 0);
});

/** The damage of the shots of one press of the primary, the wait since the last one over. */
function volley(w: Fight, s: Ship): number[] {
  w.projectiles = [];
  w.step([{}]);
  s.cd.primary = 0;
  w.step([{ primary: true }]);
  return w.projectiles.map((p) => p.damage);
}

/** A Raptor that cloaks and then shoots twice, with its gun's damage and what the cloak makes of the first shot's. */
function twoVolleysOutOfACloak() {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge');
  const { damage } = ability(s.cfg, 'primary', 'projectile');
  const { firstShotMultiplier } = ability(s.cfg, 'secondary', 'cloak');
  w.step([{ secondary: true }]);
  const [first, second] = [volley(w, s), volley(w, s)];
  return { first, second, damage, firstShotMultiplier };
}

test('the first shot out of a cloak hits harder', () => {
  const { first, damage, firstShotMultiplier } = twoVolleysOutOfACloak();
  assert.ok(first.length > 0);
  assert.ok(
    first.every((d) => d === damage * firstShotMultiplier),
    `${first}`,
  );
});

test('only the first shot out of a cloak hits harder', () => {
  const { second, damage } = twoVolleysOutOfACloak();
  assert.ok(second.length > 0);
  assert.ok(
    second.every((d) => d === damage),
    `${second}`,
  );
});

const boost = { thrustMultiplier: 3, maxSpeedMultiplier: 1.6, turnMultiplier: 2, damageMultiplier: 4, duration: 1.5 };

/** A ship with a buff to use, and ways to measure what the buff changes. */
function withBoost() {
  const { w, s } = duel('iron_swarm', 'dominion_wedge', {
    aCfg: withAbility('iron_swarm', 'secondary', boost),
    rules: weightless,
  });
  const { thrust, turnRate, maxSpeed } = s.cfg;
  /** One step of thrust and one of turning, from rest and clear of the slingshot zone: how much faster and how far round, and the damage of a shot. */
  const measure = () => {
    put(s, -1500, 900, { angle: radians(0) });
    s.cd.primary = 0;
    w.projectiles = [];
    w.step([{ thrust: true }]);
    const gained = speedOf(s);
    w.step([{ left: true }]);
    const turned = s.angle;
    w.step([{ primary: true }]);
    return [
      gained / (thrust * w.dt),
      turned / (toRadians(turnRate) * w.dt),
      w.projectiles[0].damage / ability(s.cfg, 'primary', 'projectile').damage,
    ].map((x) => Math.round(x * 1e6) / 1e6);
  };
  /** The speed a second of thrust reaches, over the ship's own top speed. */
  const topSpeed = () => {
    put(s, -1500, 900, { vx: maxSpeed * 0.9, angle: radians(0) });
    run(w, 1, [{ thrust: true }]);
    return s.vx / maxSpeed;
  };
  return { w, s, measure, topSpeed };
}

test('before its buff a ship thrusts, turns and hits as its config says, up to its own top speed', () => {
  const { measure, topSpeed } = withBoost();
  assert.deepEqual(measure(), [1, 1, 1]);
  near(topSpeed(), 1, 1e-9, 'its top speed');
});

test('a buff multiplies thrust, turning and damage', () => {
  const { w, measure } = withBoost();
  w.step([{ secondary: true }]);
  assert.deepEqual(measure(), [3, 2, 4]);
});

test('a buff raises top speed', () => {
  const { w, topSpeed } = withBoost();
  w.step([{ secondary: true }]);
  near(topSpeed(), 1.6, 1e-9, 'its top speed');
});

test('a buff ends after its time', () => {
  const { w, s, measure } = withBoost();
  w.step([{ secondary: true }]);
  run(w, boost.duration + 0.1);
  assert.equal(s.buff, null);
  assert.deepEqual(measure(), [1, 1, 1]);
});

/** A Crescent that has phased out as it flew, and where it did. */
function phasedOut() {
  const { w, s } = duel('veiled_crescent', 'dominion_wedge');
  s.vx = 200;
  s.vy = -100;
  w.useAbility(s, 'secondary');
  const { x, y } = s;
  run(w, ability(s.cfg, 'secondary', 'buff').duration - 0.1);
  return { w, s, x, y };
}

test('phasing out stops the ship dead and lets it hang there, whatever the gravity', () => {
  const { s, x, y } = phasedOut();
  assert.deepEqual([s.x, s.y], [x, y]);
});

test('a ship falls again once it is back in phase', () => {
  const { w, s, y } = phasedOut();
  run(w, 0.5);
  assert.ok(s.y < y);
});

/** Blinks from this place, with the nose this way. */
function blinkFrom(w: Fight, s: Ship, x: number, y: number, angle = radians(0)) {
  put(s, x, y, { angle });
  assert.ok(useAgain(w, s, 'secondary', 99));
}

/** Blinks toward the central body from all sorts of distances, and a bit to either side: how far from its surface each landed, and how far it teleported. */
function blinksAtTheCentralBody() {
  const { w, s } = duel('umbral_weaver', 'dominion_wedge');
  const teleports: { from: number; off: number; gap: number; teleported: number }[] = [];
  for (let from = 130; from <= 560; from += 10) {
    for (let off = -30; off <= 30; off += 5) {
      blinkFrom(w, s, -from, 0, toRadians(degrees(off)));
      const gap = w.arena.distance(s, w.centralBody) - w.centralBody.r - s.r;
      teleports.push({ from, off, gap, teleported: Math.hypot(s.x + from, s.y) });
    }
  }
  return { teleports, distance: ability(s.cfg, 'secondary', 'blink').distance };
}

test('a blink always lands clear of the central body', () => {
  const { teleports, distance } = blinksAtTheCentralBody();
  assert.deepEqual(
    teleports.filter((j) => !(j.gap > 0 && j.teleported > distance - 1e-6)),
    [],
  );
  const carried = teleports.filter((j) => j.teleported > distance + 1).length;
  assert.ok(carried > 50, `${carried} would have landed in it`);
});

test('a blink wraps round the arena', () => {
  const { w, s } = duel('umbral_weaver', 'dominion_wedge');
  const { distance } = ability(s.cfg, 'secondary', 'blink');
  blinkFrom(w, s, w.arena.width / 2 - 100, 600);
  near(s.x, -w.arena.width / 2 + distance - 100, 1e-6, 'where it came out');
});

for (const [id, type] of [
  ['umbral_weaver', 'blink'],
  ['paradox_box', 'rewind'],
] as const)
  test(`a ship is untouchable for a moment after a ${type}`, () => {
    const { w, s } = duel(id, 'dominion_wedge');
    run(w, 1);
    useAgain(w, s, 'secondary', 99);
    w.damageShip(s, 5);
    assert.equal(crewLost(s), 0);
    run(w, ability(s.cfg, 'secondary', type).invulnerableTime + 0.05);
    w.damageShip(s, 5);
    assert.equal(crewLost(s), 5, 'once it wears off');
  });

/** Teleports a Raider 3000 times, its enemy somewhere else before each: how far from the central body's surface and from the enemy each landed. */
function randomJumps() {
  const { w, s, t } = duel('chrome_raider', 'dominion_wedge');
  const random = ability(s.cfg, 'secondary', 'teleport');
  const teleports = Array.from({ length: 3000 }, (_, i) => {
    Object.assign(t, { x: w.rng.range(-2400, 2400), y: w.rng.range(-1350, 1350) });
    teleport(w, s, random, random);
    return { i, gap: gapToCentralBody(w, s), fromEnemy: w.arena.distance(s, t) };
  });
  return { teleports, random };
}

/** How far the ship's hull is from the surface of the central body. */
const gapToCentralBody = (w: Fight, s: Ship) => w.arena.distance(s, w.centralBody) - w.centralBody.r - s.r;

test('a random teleport lands well clear of the central body', () => {
  assert.deepEqual(
    randomJumps().teleports.filter((j) => !(j.gap > 100)),
    [],
  );
});

test('a random teleport lands away from the enemy', () => {
  const { teleports, random } = randomJumps();
  assert.deepEqual(
    teleports.filter((j) => !(j.fromEnemy >= random.minDistanceFromEnemy)),
    [],
  );
});

// Behind an enemy flying away from the planet is inside the planet: the teleport goes somewhere else instead.
test('a teleport to behind an enemy lands clear of the central body, wherever round it the enemy is', () => {
  const { w, s, t } = duel('chrome_raider', 'dominion_wedge');
  const drive = ability(byId('fold_navigator'), 'secondary', 'teleport');
  for (let deg = 0; deg < 360; deg += 10) {
    const out = toRadians(degrees(deg));
    for (const from of [150, 220, 300]) {
      Object.assign(t, { ...w.arena.pointFrom(w.centralBody, out, from), angle: out });
      teleport(w, s, drive, drive);
      assert.ok(gapToCentralBody(w, s) > 0, `enemy ${from} out at ${deg} degrees: ${gapToCentralBody(w, s)}`);
      assert.ok(w.arena.distance(s, t) >= drive.minDistanceFromEnemy);
    }
  }
});

test('rewinding wipes out the stretch of history it undid', () => {
  const { w, s } = duel('paradox_box', 'dominion_wedge', { rules: weightless });
  put(s, -1000, 600, { vx: 200 });
  run(w, 4);
  useAgain(w, s, 'secondary', 99);
  const landed = { x: s.x, y: s.y };
  s.vx = 0;
  s.vy = 200;
  run(w, 1);
  useAgain(w, s, 'secondary', 99);
  // Only a second has passed since, so it goes back to where it landed, not into the undone flight.
  assert.ok(w.arena.distance(s, landed) < 30, `${w.arena.distance(s, landed)} from where it landed`);
});

/** What the drive came out as in each of 400 uses. */
function effectsOf400Uses(w: Fight, s: Ship): string[] {
  return Array.from({ length: 400 }, () => {
    useAgain(w, s, 'secondary', 99);
    return w.drainEvents().flatMap((e) => (e.type === 'gamble' ? [e.kind] : []));
  }).flat();
}

test('a chance engine without any effects teleports', () => {
  const { w, s } = duel('golden_longshot', 'dominion_wedge', {
    aCfg: withAbility('golden_longshot', 'secondary', { effects: [] }),
  });
  useAgain(w, s, 'secondary', 99);
  assert.deepEqual(
    eventsOf(w, 'gamble').map((e) => e.kind),
    ['teleport'],
  );
});

test('the chance engine picks its effects by their weights', () => {
  const effects = [
    { kind: 'refill', weight: 0 },
    { kind: 'spin', weight: 3 },
    { kind: 'vanish', weight: 1 },
  ];
  const { w, s } = duel('golden_longshot', 'dominion_wedge', {
    aCfg: withAbility('golden_longshot', 'secondary', { effects }),
  });
  const seen = effectsOf400Uses(w, s);
  const vanished = seen.filter((kind) => kind === 'vanish').length;
  assert.ok(!seen.includes('refill'));
  assert.ok(vanished > 60 && vanished < 140, `a quarter of 400: ${vanished}`);
});
