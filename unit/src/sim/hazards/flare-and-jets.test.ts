// Stars' solar flares and black holes' ion jets (src/sim/hazards/flare-and-jets.ts), and what the hazard level does to
// them and the other hazards (src/sim/world/hazard-level.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Drone, Hazard, Limpet, Projectile, Ship, SimEvent } from '../../../../src/sim/world/world.ts';
import { radians, fromDegrees } from '../../../../src/maths/angles.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { inHazardPath } from '../../../../src/sim/hazards/flare-and-jets.ts';
import {
  byId,
  calm,
  config,
  crewLost,
  eventsOf,
  put,
  run,
  ships,
  stillShot,
  useAgain,
  sendWorld,
  stillAsteroid,
} from '../arena.ts';
import { ability, near } from '../../../support/helpers.ts';
import { rollTheme } from '../../../../src/sim/world/theme.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../../../../src/sim/world/hazard-level.ts';
import type { Slot } from '../../../../src/config/types.ts';
import { weightless, around, firing, holdingJets } from './flare-and-jets.set-up.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';
const flares = calm.centralBody.solarFlares!;
const jets = calm.centralBody.ionJets!;

/** Steps for `seconds`, collecting the hazard events. */
function steps(w: Fight, seconds: number): SimEvent[] {
  const seen: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds / w.dt); i++) {
    w.step([]);
    seen.push(...w.drainEvents().filter((e) => e.type === 'hazard'));
  }
  return seen;
}

test('a star flares, a black hole fires jets, a planet does neither', () => {
  assert.equal(new Fight(weightless('planet'), [byId('red_marlin')], { seed: 1 }).hazards.length, 0);
  assert.equal(new Fight(weightless('star'), [byId('red_marlin')], { seed: 1 }).hazards[0].type, 'flare');
  assert.equal(new Fight(weightless('blackHole'), [byId('red_marlin')], { seed: 1 }).hazards[0].type, 'jets');
  // The calm spell before the first one comes from the configured interval.
  for (let seed = 1; seed < 20; seed++) {
    const h = new Fight(weightless('star'), [byId('red_marlin')], { seed }).hazards[0];
    assert.equal(h.phase, 'calm');
    assert.ok(h.t >= flares.interval[0] && h.t <= flares.interval[1], `${h.t}`);
  }
});

test('after its calm spell a flare starts to warn, somewhere round the star', () => {
  const { w, h } = around('star', [0, 600]);
  const angles = new Set<number>();
  for (let n = 0; n < 5; n++) {
    Object.assign(h, { phase: 'calm', t: w.dt / 2 });
    const warned = steps(w, w.dt);
    assert.deepEqual(
      warned.map((e) => e.type === 'hazard' && [e.hazard, e.phase]),
      [['flare', 'warning']],
    );
    assert.equal(h.phase, 'warning');
    assert.equal(h.t, flares.warning);
    angles.add(h.angle);
  }
  assert.equal(angles.size, 5, 'a new direction each time');
});

/** A flare just starting its warning, with one ship in its way and one beside its wedge, both 500 out. */
function beforeFlare() {
  const {
    w,
    h,
    ships: [inWay, aside],
  } = around('star', [500, 0], [0, 500]);
  return { w, h, inWay, aside };
}
/** The same the moment it erupts. */
function erupted() {
  const one = beforeFlare(),
    { w } = one;
  steps(w, flares.warning - w.dt);
  steps(w, 2 * w.dt);
  return one;
}
/** Its front past the ship in its way. */
function struck() {
  const one = erupted(),
    { w, inWay } = one;
  steps(w, (500 - inWay.r - flares.thickness / 2 - w.centralBody.r) / flares.speed);
  steps(w, (inWay.r + flares.thickness) / flares.speed);
  return one;
}

test('a flare harms nobody while it warns', () => {
  const { w, inWay } = beforeFlare();
  assert.deepEqual(steps(w, flares.warning - w.dt), []);
  assert.equal(inWay.status.shutdown, 0);
});

test('a flare erupts once its warning time is up', () => {
  const { w } = beforeFlare();
  steps(w, flares.warning - w.dt);
  assert.deepEqual(
    steps(w, 2 * w.dt).map((e) => e.type === 'hazard' && e.phase),
    ['firing'],
  );
});

test('a flare disables a ship in its wedge as its front passes, not before', () => {
  const { w, inWay } = erupted();
  steps(w, (500 - inWay.r - flares.thickness / 2 - w.centralBody.r) / flares.speed);
  assert.equal(inWay.status.shutdown, 0, 'not before the front gets there');
  steps(w, (inWay.r + flares.thickness) / flares.speed);
  assert.ok(inWay.status.shutdown > flares.disableSeconds - 0.3, `disabled for ${inWay.status.shutdown}`);
});

test('a flare leaves a ship beside its wedge alone', () => assert.equal(struck().aside.status.shutdown, 0));

test('a ship that a flare has disabled cannot steer, thrust or fire', () => {
  const { w, inWay } = struck(),
    before = inWay.angle,
    energy = inWay.energy;
  w.step([{ thrust: true, left: true, primary: true }]);
  assert.equal(inWay.angle, before);
  assert.equal(inWay.vx, 0);
  assert.ok(inWay.energy >= energy);
});

test('a flare runs its course and goes calm again for a spell', () => {
  const { w, h } = struck();
  steps(w, flares.reach / flares.speed);
  assert.equal(h.phase, 'calm');
  assert.ok(h.t <= flares.interval[1] && h.t > flares.interval[0] - flares.reach / flares.speed);
});

test('a flare catches each ship once, and a shield keeps it out', () => {
  const {
    w,
    h,
    ships: [shielded, open],
  } = around('star', [400, 30], [700, -30]);
  shielded.shield = 99;
  steps(w, flares.warning + w.dt);
  assert.equal(h.phase, 'firing');
  run(w, 1);
  assert.equal(shielded.status.shutdown, 0);
  assert.ok(open.status.shutdown > 0);
  assert.equal(eventsOf(w, 'status').length, 1, 'caught once, not on every step the front overlaps it');
});

test('a flare beyond its reach does nothing', () => {
  const {
    w,
    ships: [far],
  } = around('star', [flares.reach + byId('red_marlin').radius + 20, 0]);
  steps(w, flares.warning + flares.reach / flares.speed + 0.5);
  assert.equal(far.status.shutdown, 0);
});

const NEAR = 300,
  FAR = 900;
/** A black hole about to fire its jets, with ships near and far in them and one beside them. */
function beforeJets() {
  // Held still, so the ships stay inside the jets (the turning axis has its own test).
  const {
    w,
    h,
    ships: [right, left, outer, off],
  } = around(holdingJets(), [NEAR, 0], [-NEAR, 0], [FAR, 0], [0, 400]);
  return { w, h, right, left, outer, off };
}
/** The same half a second into the firing. */
function inJets() {
  const one = beforeJets(),
    { w } = one;
  steps(w, jets.warning);
  steps(w, 0.5);
  return one;
}

test('ion jets push nobody while they warn', () => {
  const { w, h, right, left, outer, off } = beforeJets();
  steps(w, jets.warning);
  assert.equal(h.phase, 'warning');
  for (const s of [right, left, outer, off]) assert.equal(s.vx, 0);
});

test('ion jets push ships outward along both jets, equally hard both ways', () => {
  const { h, right, left } = inJets();
  assert.equal(h.phase, 'firing');
  assert.ok(right.vx > 0 && left.vx < 0, `${right.vx}, ${left.vx}`);
  near(left.vx, -right.vx, 1e-6 * right.vx, 'the ship in the other jet');
});

test('ion jets push harder near the base', () => {
  const { right, outer } = inJets();
  assert.ok(outer.vx > 0 && outer.vx < right.vx, 'gentler toward the far end');
  // Base push * (1 - distance / reach), for half a second.
  near(right.vx, jets.push * (1 - NEAR / jets.reach) * 0.5, jets.push * 0.05, 'the speed of the nearer ship');
});

test('ion jets leave a ship beside them alone', () => {
  const { off } = inJets();
  assert.deepEqual([off.vx, off.vy], [0, 0]);
});

test('ion jets push no more once they stop', () => {
  const { w, h, right } = inJets();
  steps(w, jets.duration);
  assert.equal(h.phase, 'calm');
  const settled = right.vx;
  steps(w, 0.5);
  assert.equal(right.vx, settled);
});

/** A ship at rest in a firing jet, `start` out from the heaviest black hole that the config can roll. */
function deepInAJet() {
  // The highest hazard level lets the black hole grow biggest, so it pulls hardest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const game = withHazardLevel(config, highest);
  const size = game.variety!.centralBodyRadiusMultiplier![1];
  const density = game.variety!.centralBodyTypes!.find((t) => t.kind === 'blackHole')!.densityMultiplier!;
  const rules = holdingJets({
    ...game,
    match: { ...game.match, startOrbiting: false },
    centralBody: { ...game.centralBody },
  });
  const theme = structuredClone(rollTheme(rules, 1));
  Object.assign(theme.centralBody, {
    kind: 'blackHole',
    radius: game.centralBody.radius * size,
    mass: game.centralBody.mass * size ** game.variety!.massExponent! * density,
  });
  theme.asteroidCount = 0;
  const w = new Fight(rules, [byId('red_marlin')], { seed: 3, theme });
  const s = w.ships[0],
    start = w.centralBody.r * 2;
  put(s, w.centralBody.x + start, w.centralBody.y);
  Object.assign(w.hazards[0], { phase: 'firing', t: jets.duration, duration: jets.duration, angle: radians(0) });
  return { w, s, start };
}

test('a ship sitting in a jet close to the heaviest black hole is thrown clear, not left to fall in', () => {
  // At a push of 450 the jets were weaker than the black hole's pull near its base,
  // so a ship caught there fell in anyway.
  const { w, s, start } = deepInAJet();
  steps(w, jets.duration);
  assert.ok(s.alive && s.x - w.centralBody.x > start * 3, `thrown out to ${s.x - w.centralBody.x}`);
  assert.ok(s.vx > 0, 'still flying outward');
});

test("the jets' axis keeps turning at its precession rate", () => {
  const { w, h } = around('blackHole', [0, 600]);
  steps(w, 2);
  near(h.angle, fromDegrees(jets.precessionDegreesPerSecond * 2), 1e-3, 'the angle of the axis');
});

/** A point beside a flare along +x, the margin asked about, and whether it is in the flare's path. */
const BY_A_FLARE: [string, { x: number; y: number }, number | undefined, boolean][] = [
  ['ahead in its wedge', { x: 500, y: 0 }, undefined, true],
  ['behind the star', { x: -500, y: 0 }, undefined, false],
  ['beside its wedge', { x: 0, y: 500 }, undefined, false],
  ['beyond its reach', { x: flares.reach + 50, y: 0 }, undefined, false],
  ['beyond its reach but within a margin', { x: flares.reach + 50, y: 0 }, 60, true],
];
for (const [where, point, margin, inIt] of BY_A_FLARE) {
  test(`inHazardPath: a point ${where} of a flare is ${inIt ? 'in' : 'out of'} its path`, () => {
    const { w, h } = around('star', [0, 600]);
    assert.equal(inHazardPath(w, h, point, 10, margin), inIt);
  });
}

test('inHazardPath: the path of ion jets is inside either of the two', () => {
  const { w, h } = around('blackHole', [0, 600]),
    j = { ...h, type: 'jets' as const, x: 0, y: 0 };
  assert.ok(inHazardPath(w, j, { x: -700, y: 20 }, 10));
  assert.ok(!inHazardPath(w, j, { x: 300, y: jets.width / 2 + 30 }, 10));
});

/** A second world round a star, with one ship, that has loaded what this one saved. */
function loadedFrom(a: Fight): Fight {
  const b = new Fight(weightless('star'), [byId('red_marlin')], { seed: 99 });
  sendWorld(a, b);
  return b;
}

test('a saved world carries its hazard: both sides flare at the same moment', () => {
  const a = around('star', [500, 0]).w;
  steps(a, 1);
  const b = loadedFrom(a);
  assert.equal(hashWorld(b), hashWorld(a));
  steps(a, flares.warning + 1);
  steps(b, flares.warning + 1);
  assert.deepEqual(b.hazards, a.hazards);
  assert.equal(b.ships[0].status.shutdown, a.ships[0].status.shutdown);
  assert.ok(a.ships[0].status.shutdown > 0);
});

/** Half the arena's height: its nearer edges are this far from the central body. */
const TO_THE_EDGE = Math.min(calm.arena.width, calm.arena.height) / 2;

/** Plays the jets out, and says how fast this ship ever flew down: its lowest `vy`, or 0. */
function lowestVyWhileFiring(w: Fight, s: Ship): number {
  let lowest = 0;
  for (let i = 0; i < jets.duration / w.dt; i++) {
    w.step([]);
    lowest = Math.min(lowest, s.vy);
  }
  return lowest;
}

/** Plays until the flare is over, and says how far out its front went. */
function furthestFront(w: Fight, h: Hazard): number {
  let furthest = 0;
  while (h.phase !== 'calm') {
    w.step([]);
    furthest = Math.max(furthest, h.front);
  }
  return furthest;
}

// Reaches tweaked past half the arena's height: before, a jet pushed a ship over the
// top edge and then, measured the short way, the other jet pushed it straight back.
test("a jet never reaches past the arena's nearer edges, where the short way round turns back", () => {
  const {
    w,
    h,
    ships: [s],
  } = around(holdingJets(weightless('blackHole'), { reach: TO_THE_EDGE + 200 }), [0, TO_THE_EDGE - 150]);
  h.angle = radians(Math.PI / 2); // straight up at the ship
  steps(w, jets.warning);
  const lowestVy = lowestVyWhileFiring(w, s);
  assert.ok(s.vy > 0, 'pushed away');
  assert.ok(lowestVy >= 0, `never pushed back toward the black hole (vy fell to ${lowestVy})`);
});

test("a flare's front never goes out past the arena's nearer edges", () => {
  const star = weightless('star');
  star.centralBody.solarFlares = { ...flares, reach: TO_THE_EDGE + 20 };
  const { w, h } = around(star, [0, 0]);
  const furthest = furthestFront(w, h);
  assert.ok(furthest <= TO_THE_EDGE + flares.speed * w.dt, `the flare's front went out to ${furthest}`);
});

test("the world's fingerprint changes with a hazard's phase and whom a flare has caught", () => {
  const { w, h } = around('star', [500, 0]);
  const base = hashWorld(w);
  h.phase = 'firing';
  assert.notEqual(hashWorld(w), base);
  const firing = hashWorld(w);
  h.caught.push(w.ships[0].id);
  assert.notEqual(hashWorld(w), firing);
});

test('a world saved while a flare fires remembers whom it caught', () => {
  const a = around('star', [500, 0]).w;
  steps(a, flares.warning + 0.3);
  assert.deepEqual(a.hazards[0].caught, [a.ships[0].id], 'caught before the save');
  a.ships[0].status.shutdown = 0; // so a second catch would show
  const b = loadedFrom(a);
  steps(b, 0.5);
  assert.equal(b.ships[0].status.shutdown, 0, 'not caught a second time');
});

test('ion jets push asteroids too, not only ships', () => {
  const { w } = around(holdingJets(), [0, 600]);
  const asteroid = stillAsteroid(w, 400, 0, 20);
  steps(w, jets.warning + 0.5);
  assert.ok(asteroid.vx > 0, `${asteroid.vx}`);
});

/** High hazards where a mod has them a thousand times as many. */
const hugeHazards = () =>
  withHazardLevel({ ...config, hazardMultipliers: { ...config.hazardMultipliers, high: 1000 } }, 'high');

test('a big hazard multiplier does not ask for more asteroids than can be moved in time', () => {
  assert.deepEqual(hugeHazards().asteroids.count, [500, 500]);
});

test('nor for more defense platforms than a planet may have', () => {
  const game = hugeHazards();
  assert.equal(game.centralBody.defensePlatforms!.perPlanet, 20);
});

test('normal (1x) hazards are the config as written', () => assert.equal(withHazardLevel(config, 'normal'), config));

/** Low and high hazards, with the shipped multipliers and with others: the config each makes. */
function lowAndHigh() {
  const custom = { ...config, hazardMultipliers: { low: 0.25, normal: 1, high: 3 } };
  return (
    [
      [config, 'low'],
      [config, 'high'],
      [custom, 'low'],
      [custom, 'high'],
    ] as const
  ).map(([game, level]) => ({ game, level, m: hazardMultiplier(game, level), g: withHazardLevel(game, level) }));
}

test('a hazard level takes its multiplier from the config', () => {
  for (const { game, level, m } of lowAndHigh()) assert.equal(m, game.hazardMultipliers![level]);
});

test('the hazard level scales how often stars and black holes come up, and no other bodies', () => {
  const types = (c: typeof config) => c.variety!.centralBodyTypes!;
  for (const { m, g } of lowAndHigh()) {
    types(g).forEach((t, i) => {
      const before = types(config)[i].weight ?? 1;
      assert.equal(t.weight, t.kind === 'star' || t.kind === 'blackHole' ? before * m : before, t.type);
    });
  }
});

test('the hazard level scales how big a central body can be', () => {
  const [lo, hi] = config.variety!.centralBodyRadiusMultiplier!;
  for (const { m, g } of lowAndHigh())
    assert.deepEqual(g.variety!.centralBodyRadiusMultiplier, [lo, Math.max(lo, 1 + (hi - 1) * Math.sqrt(m))]);
});

// So whole cycles come m times as often.
test('the hazard level shrinks or grows the calm spells between flares and jets', () => {
  for (const { m, g } of lowAndHigh()) {
    for (const k of ['solarFlares', 'ionJets'] as const) {
      const [a, b] = g.centralBody[k]!.interval,
        [a0, b0] = config.centralBody[k]!.interval;
      assert.ok(m > 1 ? a < a0 / m && b < b0 / m : a > a0 / m && b > b0 / m, `${k} ${a}-${b}`);
      assert.ok(a >= 0 && a <= b);
    }
  }
});

test('the hazard level scales how many asteroids there are, and how soon they come back', () => {
  for (const { m, g } of lowAndHigh()) {
    assert.deepEqual(
      g.asteroids.count,
      config.asteroids.count.map((n) => Math.round(n * m)),
    );
    assert.equal(g.asteroids.respawnDelay, config.asteroids.respawnDelay / m);
  }
});

test('the hazard level scales how many planets have a defense platform', () => {
  for (const { m, g } of lowAndHigh())
    assert.equal(g.centralBody.defensePlatforms!.perPlanet, config.centralBody.defensePlatforms!.perPlanet * m);
});

test('the hazard level leaves everything else as it was', () => {
  for (const { g } of lowAndHigh()) {
    assert.equal(g.centralBody.solarFlares!.warning, config.centralBody.solarFlares!.warning);
    assert.deepEqual(g.physics, config.physics);
  }
});

test('setting a hazard level does not change the config in place', () => {
  lowAndHigh();
  assert.equal(config.asteroids.count[0], 10);
});

// Hazards can't be divided by 0: it means next to none.
test('a hazard multiplier of 0 means next to no hazards', () => {
  const none = withHazardLevel({ ...config, hazardMultipliers: { low: 0, normal: 1, high: 2 } }, 'low');
  assert.deepEqual(none.asteroids.count, [0, 0]);
  assert.ok(none.centralBody.solarFlares!.interval[0] > 100 && Number.isFinite(none.asteroids.respawnDelay));
});

/** Over 300 matches at this level: how many are round a star or a black hole, and the asteroids there are. */
function tally(level: 'low' | 'normal' | 'high') {
  let hazardous = 0,
    asteroids = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const w = new Fight(config, [ships[0], ships[1]], { seed, hazardLevel: level });
    if (w.theme.centralBody.kind !== 'planet') hazardous++;
    asteroids += w.theme.asteroidCount;
    assert.equal(w.asteroids.length, w.theme.asteroidCount);
  }
  return { hazardous, asteroids };
}

test('a world built at a hazard level plays by it: more stars and black holes, asteroids and flares at high', () => {
  const low = tally('low'),
    normal = tally('normal'),
    high = tally('high');
  assert.ok(low.hazardous < normal.hazardous && normal.hazardous < high.hazardous, JSON.stringify([low, normal, high]));
  assert.ok(low.asteroids < normal.asteroids && normal.asteroids < high.asteroids);
  // Stars and black holes weigh 2 each beside five planets at 1: about 4 in 9 matches at normal.
  assert.ok(Math.abs(normal.hazardous / 300 - 4 / 9) < 0.08, String(normal.hazardous));
});

/** How often a minute this kind of body warns at this level, over whole cycles: calm spell, warning, then the flare or jets. */
function warningsPerMinute(kind: 'star' | 'blackHole', level: 'low' | 'normal' | 'high') {
  let warnings = 0,
    minutes = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const theme = structuredClone(rollTheme(config, seed));
    theme.centralBody.kind = kind;
    theme.asteroidCount = 0;
    const w = new Fight(config, [], { seed, theme, hazardLevel: level });
    for (let t = 0; t < 240 / w.dt; t++) {
      w.step([]);
      warnings += w.drainEvents().filter((e) => e.type === 'hazard' && e.phase === 'warning').length;
    }
    minutes += 4;
  }
  return warnings / minutes;
}

test('stars flare and black holes jet m times as often a minute at a level of m', () => {
  for (const kind of ['star', 'blackHole'] as const) {
    const normal = warningsPerMinute(kind, 'normal');
    for (const level of ['low', 'high'] as const) {
      const ratio = warningsPerMinute(kind, level) / normal;
      assert.ok(
        Math.abs(ratio / hazardMultiplier(config, level) - 1) < 0.15,
        `${kind} ${level}: ${ratio.toFixed(2)}x as often`,
      );
    }
  }
});

/** One of a ship's own shots, left at rest at (x, y). */
function leave(w: Fight, owner: Ship, slot: Slot, x: number, y: number): Projectile {
  return stillShot(w, owner, { x, y }, ability(owner.cfg, slot, 'projectile'));
}
/** One of a ship's own drones, let go at (x, y). */
function release(w: Fight, owner: Ship, x: number, y: number): Drone {
  const before = w.drones.length;
  const slot = owner.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  assert.ok(useAgain(w, owner, slot));
  const d = put(w.drones[before], x, y);
  w.drones.length = before + 1;
  return d;
}

/** A Mire Leech's limpet on a hull, `x` ahead of the middle of it. */
function limpet(id: number, x: number, r: number): Limpet {
  const does = ability(byId('mire_leech'), 'secondary', 'summon').limpet!;
  return { id, does, x, y: 0, r, player: shipNumber(0), hull: '#888888' };
}

/** Starts this phase of a hazard, with a second of it to go. */
const begin = (h: Hazard, phase: Hazard['phase']) => Object.assign(h, { phase, t: 1, duration: 1 });

for (const kind of ['star', 'blackHole'] as const) {
  const name = kind === 'star' ? 'a solar flare' : 'an ion jet';
  /** A mine and a missile in the way of the hazard, other shots there too and a mine beside it, and what is seen to blow up as it fires. */
  const fired = () => {
    const { w, s, t } = firing(kind, 'mine_layer', 'talon_interceptor');
    const mine = leave(w, s, 'secondary', 500, 0),
      missile = leave(w, t, 'secondary', 450, 20);
    const bolt = leave(w, t, 'primary', 550, 0),
      beside = leave(w, s, 'secondary', -20, 400);
    const needle = stillShot(w, t, { x: 600, y: 0 }, ability(byId('teardrop_probe'), 'primary', 'projectile'));
    run(w, 0.4);
    return { mine, missile, bolt, needle, beside, burnt: eventsOf(w, 'explosion') };
  };

  test(`${name} burns up missiles and mines in its path, whoever's they are`, () => {
    const { mine, missile, burnt } = fired();
    assert.deepEqual([mine.alive, missile.alive], [false, false]);
    assert.deepEqual(
      burnt.map((e) => e.what),
      ['shot', 'shot'],
      'each is seen to burn up',
    );
  });

  test(`${name} leaves other shots alone, and what is beside its path`, () => {
    const { bolt, needle, beside } = fired();
    assert.deepEqual([bolt.alive, needle.alive, beside.alive], [true, true, true]);
  });

  test(`${name} burns up a drone and the crew aboard it`, () => {
    const { w, s } = firing(kind, 'bastion_carrier');
    const caught = release(w, s, 500, 0),
      beside = release(w, s, 0, 500);
    const crew = s.crew; // without the crew they took along
    assert.ok(caught.ab.crewFromShip);
    run(w, 0.4);
    assert.equal(caught.alive, false);
    assert.deepEqual(
      w.events.filter((e) => e.type === 'explosion' || e.type === 'fizzle').map((e) => [e.type, e.what]),
      [['explosion', 'drone']],
      'it blows up',
    );
    assert.equal(beside.alive, true);
    assert.equal(s.crew, crew, 'nobody aboard it comes back');
  });

  test(`${name} burns a leech off a ship's hull, and the ship keeps its crew`, () => {
    const { w, s, t } = firing(kind, 'shard_lattice');
    const leech = release(w, s, 500, 0);
    Object.assign(t, { x: 500, y: 0 });
    Object.assign(leech, { attached: t, offX: 0, offY: 0, drain: 9 });
    steps(w, 0.4);
    assert.equal(leech.alive, false);
    assert.equal(crewLost(t), 0);
  });

  /** Limpets on a hull in the way of the hazard, or beside it. */
  const limpeted = (x: number, y: number) => {
    const { w, t } = firing(kind, 'mire_leech');
    Object.assign(t, { x, y });
    t.limpets = [1, 2].map((id) => limpet(id, id, 8));
    run(w, 0.4);
    return { t, burnt: eventsOf(w, 'explosion').filter((e) => e.what === 'drone').length };
  };

  test(`${name} burns the limpets off a ship's hull, and the ship keeps its crew`, () => {
    const { t, burnt } = limpeted(500, 0);
    assert.deepEqual([t.limpets, crewLost(t), burnt], [undefined, 0, 2]);
  });

  test(`${name} leaves the limpets on a ship beside its path`, () => {
    assert.equal(limpeted(-20, 400).t.limpets?.length, 2);
  });

  test(`${name} burns up a nova bomb without setting it off`, () => {
    const { w, s, t } = firing(kind, 'nova_ascendant');
    const bomb = leave(w, s, 'secondary', 500, 0);
    Object.assign(t, { x: 500, y: 220 + t.r }); // within its blast, outside the hazard, too far off to trip it
    steps(w, 0.4);
    assert.equal(bomb.alive, false);
    assert.equal(crewLost(t), 0);
  });
}

test("nothing burns up during the warning, nor where a flare's front is still to come or has passed", () => {
  const { w, h, s } = firing('star', 'mine_layer');
  const close = leave(w, s, 'secondary', 300, 0),
    far = leave(w, s, 'secondary', 800, 0);
  begin(h, 'warning');
  steps(w, 0.5);
  assert.deepEqual([close.alive, far.alive], [true, true], 'only a warning so far');
  Object.assign(h, { phase: 'firing', front: 300 + flares.thickness + 50 });
  w.step([]);
  assert.deepEqual([close.alive, far.alive], [true, true], 'the front is between them');
  steps(w, 0.3);
  assert.deepEqual([close.alive, far.alive], [true, false]);
});

test('a jet burns nothing until it fires, and then whatever touches its edge', () => {
  const { w, h, s } = firing('blackHole', 'mine_layer');
  const inside = leave(w, s, 'secondary', 500, 0);
  const touching = leave(w, s, 'secondary', 600, jets.width / 2 + inside.r - 1),
    beside = leave(w, s, 'secondary', 700, jets.width / 2 + inside.r + 1);
  // (The mines drift toward an enemy: nobody is near enough to matter in a step.)
  for (const phase of ['calm', 'warning'] as const) {
    begin(h, phase);
    w.step([]);
    assert.deepEqual([inside.alive, touching.alive, beside.alive], [true, true, true], phase);
  }
  begin(h, 'firing');
  w.step([]);
  assert.deepEqual([inside.alive, touching.alive, beside.alive], [false, false, true]);
});

test('a flare with a front of no depth still skips nothing it rolls over', () => {
  const { w, s, h } = firing('star', 'stasis_warden');
  w.game.centralBody.solarFlares = { ...flares, thickness: 0 };
  h.front = 400;
  const missiles = Array.from({ length: 40 }, (_, i) =>
    Object.assign(leave(w, s, 'primary', 500 + i, 0), { homing: null }),
  );
  steps(w, 0.2);
  assert.equal(missiles.filter((p) => p.alive).length, 0);
});

test('a hazard burns off only the limpets that it reaches, wherever the hull has turned them', () => {
  const { w, t } = firing('blackHole', 'mire_leech');
  const { width } = w.game.centralBody.ionJets!;
  // (Nose up, above the jet to the right, so that what is behind the middle of the hull is in the jet.)
  Object.assign(t, {
    x: 500,
    y: width / 2 + 10,
    angle: radians(Math.PI / 2),
    limpets: [limpet(1, 20, 4), limpet(2, -20, 4)],
  });
  w.step([]);
  assert.deepEqual(
    t.limpets?.map((l) => l.id),
    [1],
  );
});
