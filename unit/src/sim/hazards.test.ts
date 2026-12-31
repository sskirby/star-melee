// Stars' solar flares and black holes' ion jets (src/sim/hazards.ts), and what the hazard level does to
// them and the other hazards (src/sim/hazard-level.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { World, type Drone, type Projectile, type Ship, type SimEvent } from '../../../src/sim/sim.ts';
import { degrees, radians, fromDegrees } from '../../../src/maths/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { inHazardPath } from '../../../src/sim/hazards.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { byId, calm, config, oneBody, ships } from './arena.ts';
import { ability } from '../../support/helpers.ts';
import { rollTheme } from '../../../src/sim/theme.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../../../src/sim/hazard-level.ts';
import type { CentralBodyKind, GameConfig, Slot } from '../../../src/config/types.ts';

/** A `kind` of central body (the shipped type of that name; terran for a planet), no gravity, no asteroids, ships at rest: only the hazard moves them. */
const weightless = (kind: CentralBodyKind): GameConfig => ({
  ...oneBody({ ...calm, variety: config.variety }, kind === 'planet' ? 'terran' : kind),
  physics: { ...calm.physics, gravitationalConstant: 0 },
  match: { ...calm.match, startOrbiting: false },
  centralBody: { ...calm.centralBody }, // its own, for a test to change
});
const flares = calm.centralBody.solarFlares!;
const jets = calm.centralBody.ionJets!;

/** A world round a `kind` of central body, its ships parked at (x, y), and its hazard just starting its warning, pointing along +x. */
function around(kind: CentralBodyKind | GameConfig, ...at: [number, number][]) {
  const game = typeof kind === 'string' ? weightless(kind) : kind;
  const cfgs = at.map(() => byId('red_marlin'));
  const w = new World(game, cfgs, { seed: 3 });
  at.forEach(([x, y], i) => Object.assign(w.ships[i], { x, y, vx: 0, vy: 0, angle: radians(Math.PI / 2) }));
  const h = w.hazards[0];
  const warning = w.hazards[0].type === 'flare' ? flares.warning : jets.warning;
  Object.assign(h, { phase: 'warning', t: warning, duration: warning, angle: radians(0) });
  return { w, h, ships: w.ships };
}

/** Steps for `seconds`, collecting the hazard events. */
function steps(w: World, seconds: number): SimEvent[] {
  const seen: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds / w.dt); i++) { w.step([]); seen.push(...w.drainEvents().filter((e) => e.type === 'hazard')); }
  return seen;
}

test('a star flares, a black hole fires jets, a planet does neither', () => {
  assert.equal(new World(weightless('planet'), [byId('red_marlin')], { seed: 1 }).hazards.length, 0);
  assert.equal(new World(weightless('star'), [byId('red_marlin')], { seed: 1 }).hazards[0].type, 'flare');
  assert.equal(new World(weightless('blackHole'), [byId('red_marlin')], { seed: 1 }).hazards[0].type, 'jets');
  // The calm spell before the first one comes from the configured interval.
  for (let seed = 1; seed < 20; seed++) {
    const h = new World(weightless('star'), [byId('red_marlin')], { seed }).hazards[0];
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
    assert.deepEqual(warned.map((e) => e.type === 'hazard' && [e.hazard, e.phase]), [['flare', 'warning']]);
    assert.equal(h.phase, 'warning');
    assert.equal(h.t, flares.warning);
    angles.add(h.angle);
  }
  assert.equal(angles.size, 5, 'a new direction each time');
});

/** A flare just starting its warning, with one ship in its way and one beside its wedge, both 500 out. */
function beforeFlare() {
  const { w, h, ships: [inWay, aside] } = around('star', [500, 0], [0, 500]);
  return { w, h, inWay, aside };
}
/** The same the moment it erupts. */
function erupted() {
  const one = beforeFlare(), { w } = one;
  steps(w, flares.warning - w.dt);
  steps(w, 2 * w.dt);
  return one;
}
/** Its front past the ship in its way. */
function struck() {
  const one = erupted(), { w, inWay } = one;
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
  assert.deepEqual(steps(w, 2 * w.dt).map((e) => e.type === 'hazard' && e.phase), ['firing']);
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
  const { w, inWay } = struck(), before = inWay.angle, energy = inWay.energy;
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
  const { w, h, ships: [shielded, open] } = around('star', [400, 30], [700, -30]);
  shielded.shield = 99;
  steps(w, flares.warning + w.dt);
  assert.equal(h.phase, 'firing');
  let statusEvents = 0;
  for (let i = 0; i < 1 / w.dt; i++) { w.step([]); statusEvents += w.drainEvents().filter((e) => e.type === 'status').length; }
  assert.equal(shielded.status.shutdown, 0);
  assert.ok(open.status.shutdown > 0);
  assert.equal(statusEvents, 1, 'caught once, not on every step the front overlaps it');
});

test('a flare beyond its reach does nothing', () => {
  const { w, ships: [far] } = around('star', [flares.reach + byId('red_marlin').radius + 20, 0]);
  steps(w, flares.warning + flares.reach / flares.speed + 0.5);
  assert.equal(far.status.shutdown, 0);
});

const NEAR = 300, FAR = 900;
/** A black hole about to fire its jets, with ships near and far in them and one beside them. */
function beforeJets() {
  // Held still, so the ships stay inside the jets (the turning axis has its own test).
  const game = weightless('blackHole');
  game.centralBody.ionJets = { ...jets, precessionDegreesPerSecond: degrees(0) };
  const { w, h, ships: [right, left, outer, off] } = around(game, [NEAR, 0], [-NEAR, 0], [FAR, 0], [0, 400]);
  return { w, h, right, left, outer, off };
}
/** The same half a second into the firing. */
function inJets() {
  const one = beforeJets(), { w } = one;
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
  assert.ok(Math.abs(left.vx + right.vx) < 1e-6 * right.vx);
});

test('ion jets push harder near the base', () => {
  const { right, outer } = inJets();
  assert.ok(outer.vx > 0 && outer.vx < right.vx, 'gentler toward the far end');
  // Base push * (1 - distance / reach), for half a second.
  assert.ok(Math.abs(right.vx - jets.push * (1 - NEAR / jets.reach) * 0.5) < jets.push * 0.05, `${right.vx}`);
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

test('a ship sitting in a jet close to the heaviest black hole is thrown clear, not left to fall in', () => {
  // At a push of 450 the jets were weaker than the black hole's pull near its base,
  // so a ship caught there fell in anyway.
  // The highest hazard level lets the black hole grow biggest, so it pulls hardest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const game = withHazardLevel(config, highest);
  const size = game.variety!.centralBodyRadiusMultiplier![1];
  const density = game.variety!.centralBodyTypes!.find((t) => t.kind === 'blackHole')!.densityMultiplier!;
  const setup: GameConfig = { ...game, match: { ...game.match, startOrbiting: false }, centralBody: { ...game.centralBody, ionJets: { ...jets, precessionDegreesPerSecond: degrees(0) } } };
  const theme = structuredClone(rollTheme(setup, 1));
  Object.assign(theme.centralBody, { kind: 'blackHole', radius: game.centralBody.radius * size, mass: game.centralBody.mass * size ** game.variety!.massExponent! * density });
  theme.asteroidCount = 0;
  const w = new World(setup, [byId('red_marlin')], { seed: 3, theme });
  const s = w.ships[0], h = w.hazards[0], start = w.centralBody.r * 2;
  Object.assign(s, { x: w.centralBody.x + start, y: w.centralBody.y, vx: 0, vy: 0 });
  Object.assign(h, { phase: 'firing', t: jets.duration, duration: jets.duration, angle: radians(0) });
  steps(w, jets.duration);
  assert.ok(s.alive && s.x - w.centralBody.x > start * 3, `thrown out to ${s.x - w.centralBody.x}`);
  assert.ok(s.vx > 0, 'still flying outward');
});

test('the jets\' axis keeps turning at its precession rate', () => {
  const { w, h } = around('blackHole', [0, 600]);
  steps(w, 2);
  assert.ok(Math.abs(h.angle - fromDegrees(jets.precessionDegreesPerSecond * 2)) < 1e-3, `${h.angle}`);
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
  const { w, h } = around('blackHole', [0, 600]), j = { ...h, type: 'jets' as const, x: 0, y: 0 };
  assert.ok(inHazardPath(w, j, { x: -700, y: 20 }, 10));
  assert.ok(!inHazardPath(w, j, { x: 300, y: jets.width / 2 + 30 }, 10));
});

test('a saved world carries its hazard: both sides flare at the same moment', () => {
  const a = around('star', [500, 0]).w;
  steps(a, 1);
  const b = new World(weightless('star'), [byId('red_marlin')], { seed: 99 });
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  assert.equal(hashWorld(b), hashWorld(a));
  steps(a, flares.warning + 1);
  steps(b, flares.warning + 1);
  assert.deepEqual(b.hazards, a.hazards);
  assert.equal(b.ships[0].status.shutdown, a.ships[0].status.shutdown);
  assert.ok(a.ships[0].status.shutdown > 0);
});

test('the computer pilot heads across a flare\'s path while it builds, and out of a jet', () => {
  for (const kind of ['star', 'blackHole'] as const) {
    // Above the line the hazard points along, nose already pointing up (straight across its path).
    const { w, h, ships: [s] } = around(kind, [500, 20]);
    const pilot = new AIPilot(w, s);
    assert.deepEqual(pilot.think(), { thrust: true, left: false, right: false, primary: false, secondary: false }, kind);
    // Below the line, it turns the other way.
    Object.assign(s, { y: -20 });
    const below = pilot.think();
    assert.ok(below.left || below.right, `${kind}: turns to head down`);
    // Calm: nothing to get away from, so it just cruises (here: not burning straight up).
    Object.assign(s, { y: 20 });
    h.phase = 'calm';
    assert.notDeepEqual(pilot.think(), { thrust: true, left: false, right: false, primary: false, secondary: false }, `${kind}: calm`);
  }
});

test('the computer pilot ignores a flare whose front has passed it, and shields against one about to hit', () => {
  const { w, h, ships: [s] } = around('star', [500, 0]);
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

test('a hazard never reaches past the arena\'s nearer edges, where the short way round turns back', () => {
  // Reaches tweaked past half the arena's height: before, a jet pushed a ship over the
  // top edge and then, measured the short way, the other jet pushed it straight back.
  const half = Math.min(calm.arena.width, calm.arena.height) / 2;
  const game = weightless('blackHole');
  game.centralBody.ionJets = { ...jets, reach: half + 200, precessionDegreesPerSecond: degrees(0) };
  const { w, h, ships: [s] } = around(game, [0, half - 150]);
  h.angle = radians(Math.PI / 2); // straight up at the ship
  steps(w, jets.warning);
  let lowestVy = 0;
  for (let i = 0; i < jets.duration / w.dt; i++) { w.step([]); lowestVy = Math.min(lowestVy, s.vy); }
  assert.ok(s.vy > 0, 'pushed away');
  assert.ok(lowestVy >= 0, `never pushed back toward the black hole (vy fell to ${lowestVy})`);

  const star = weightless('star');
  star.centralBody.solarFlares = { ...flares, reach: half + 20 };
  const f = around(star, [0, 0]);
  let furthest = 0;
  while (f.h.phase !== 'calm') { f.w.step([]); furthest = Math.max(furthest, f.h.front); }
  assert.ok(furthest <= half + flares.speed * f.w.dt, `the flare's front went out to ${furthest}`);
});

test('the world\'s fingerprint changes with a hazard\'s phase and whom a flare has caught', () => {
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
  const b = new World(weightless('star'), [byId('red_marlin')], { seed: 99 });
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  steps(b, 0.5);
  assert.equal(b.ships[0].status.shutdown, 0, 'not caught a second time');
});

test('ion jets push asteroids too, not only ships', () => {
  const game = weightless('blackHole');
  game.centralBody.ionJets = { ...jets, precessionDegreesPerSecond: degrees(0) };
  const { w } = around(game, [0, 600]);
  const rock = w.spawnAsteroid({ x: 400, y: 0, vx: 0, vy: 0, r: 20 });
  steps(w, jets.warning + 0.5);
  assert.ok(rock.vx > 0, `${rock.vx}`);
});

test('the computer pilot keeps further from a denser central body, which pulls harder', () => {
  const think = (density: number) => {
    const w = new World(weightless('planet'), [byId('red_marlin')], { seed: 3 });
    w.theme.centralBody.densityMultiplier = density;
    const s = w.ships[0];
    // Just outside the gap it keeps from a plain planet, but inside the wider one it keeps from a black hole.
    Object.assign(s, { x: w.centralBody.x + w.centralBody.r + s.r + calm.ai.centralBodySafetyMargin * 1.3, y: w.centralBody.y, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
    return new AIPilot(w, s).think();
  };
  const dense = think(1.6);
  assert.equal(dense.right, true, 'turns to head out at a slant');
  assert.equal(dense.thrust, true);
  assert.notDeepEqual(think(1), dense, 'a plain planet at the same distance is no danger');
});

test('a big hazard multiplier does not ask for more asteroids than can be moved in time', () => {
  const game = withHazardLevel({ ...config, hazardMultipliers: { ...config.hazardMultipliers, high: 1000 } }, 'high');
  assert.deepEqual(game.asteroids.count, [500, 500]);
});

test('nor for more defense platforms than a planet may have', () => {
  const game = withHazardLevel({ ...config, hazardMultipliers: { ...config.hazardMultipliers, high: 1000 } }, 'high');
  assert.equal(game.centralBody.defensePlatforms!.perPlanet, 20);
});

test('normal (1x) hazards are the config as written', () => assert.equal(withHazardLevel(config, 'normal'), config));

/** Low and high hazards, with the shipped multipliers and with others: the config each makes. */
function lowAndHigh() {
  const custom = { ...config, hazardMultipliers: { low: 0.25, normal: 1, high: 3 } };
  return ([[config, 'low'], [config, 'high'], [custom, 'low'], [custom, 'high']] as const)
    .map(([game, level]) => ({ game, level, m: hazardMultiplier(game, level), g: withHazardLevel(game, level) }));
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
  for (const { m, g } of lowAndHigh()) assert.deepEqual(g.variety!.centralBodyRadiusMultiplier, [lo, Math.max(lo, 1 + (hi - 1) * Math.sqrt(m))]);
});

// So whole cycles come m times as often.
test('the hazard level shrinks or grows the calm spells between flares and jets', () => {
  for (const { m, g } of lowAndHigh()) {
    for (const k of ['solarFlares', 'ionJets'] as const) {
      const [a, b] = g.centralBody[k]!.interval, [a0, b0] = config.centralBody[k]!.interval;
      assert.ok(m > 1 ? a < a0 / m && b < b0 / m : a > a0 / m && b > b0 / m, `${k} ${a}-${b}`);
      assert.ok(a >= 0 && a <= b);
    }
  }
});

test('the hazard level scales how many asteroids there are, and how soon they come back', () => {
  for (const { m, g } of lowAndHigh()) {
    assert.deepEqual(g.asteroids.count, config.asteroids.count.map((n) => Math.round(n * m)));
    assert.equal(g.asteroids.respawnDelay, config.asteroids.respawnDelay / m);
  }
});

test('the hazard level scales how many planets have a defense platform', () => {
  for (const { m, g } of lowAndHigh()) assert.equal(g.centralBody.defensePlatforms!.perPlanet, config.centralBody.defensePlatforms!.perPlanet * m);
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

test('a world built at a hazard level plays by it: more stars and black holes, rocks and flares at high', () => {
  const tally = (level: 'low' | 'normal' | 'high') => {
    let hazardous = 0, rocks = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const w = new World(config, [ships[0], ships[1]], { seed, hazardLevel: level });
      if (w.theme.centralBody.kind !== 'planet') hazardous++;
      rocks += w.theme.asteroidCount;
      assert.equal(w.asteroids.length, w.theme.asteroidCount);
    }
    return { hazardous, rocks };
  };
  const low = tally('low'), normal = tally('normal'), high = tally('high');
  assert.ok(low.hazardous < normal.hazardous && normal.hazardous < high.hazardous, JSON.stringify([low, normal, high]));
  assert.ok(low.rocks < normal.rocks && normal.rocks < high.rocks);
  // Stars and black holes weigh 2 each beside five planets at 1: about 4 in 9 matches at normal.
  assert.ok(Math.abs(normal.hazardous / 300 - 4 / 9) < 0.08, String(normal.hazardous));
});

test('stars flare and black holes jet m times as often a minute at a level of m', () => {
  // Counted over whole cycles: calm spell, warning, then the flare or jets.
  const perMinute = (kind: 'star' | 'blackHole', level: 'low' | 'normal' | 'high') => {
    let warnings = 0, minutes = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const theme = structuredClone(rollTheme(config, seed));
      theme.centralBody.kind = kind;
      theme.asteroidCount = 0;
      const w = new World(config, [], { seed, theme, hazardLevel: level });
      for (let t = 0; t < 240 / w.dt; t++) {
        w.step([]);
        warnings += w.events.filter((e) => e.type === 'hazard' && e.phase === 'warning').length;
        w.events.length = 0;
      }
      minutes += 4;
    }
    return warnings / minutes;
  };
  for (const kind of ['star', 'blackHole'] as const) {
    const normal = perMinute(kind, 'normal');
    for (const level of ['low', 'high'] as const) {
      const ratio = perMinute(kind, level) / normal;
      assert.ok(Math.abs(ratio / hazardMultiplier(config, level) - 1) < 0.15, `${kind} ${level}: ${ratio.toFixed(2)}x as often`);
    }
  }
});

/** A kind of central body whose hazard is firing along +x and stays there, and an enemy pair well out of its way. */
function firing(kind: 'star' | 'blackHole', a: string, b = 'red_marlin') {
  const game = weightless(kind);
  game.centralBody.ionJets = { ...jets, precessionDegreesPerSecond: degrees(0) };
  const w = new World(game, [byId(a), byId(b)], { seed: 3 });
  Object.assign(w.ships[0], { x: 0, y: 700, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  Object.assign(w.ships[1], { x: 0, y: -700, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  const h = Object.assign(w.hazards[0], { phase: 'firing', t: jets.duration, duration: jets.duration, angle: radians(0), front: w.centralBody.r });
  return { w, h, s: w.ships[0], t: w.ships[1] };
}
/** One of a ship's own shots, left at rest at (x, y). */
function leave(w: World, owner: Ship, slot: Slot, x: number, y: number): Projectile {
  const ab = ability(owner.cfg, slot, 'projectile');
  return spawnProjectile(w, owner, { x, y, angle: radians(0), speed: 0, ab, ability: ab });
}
/** One of a ship's own drones, let go at (x, y). */
function release(w: World, owner: Ship, x: number, y: number): Drone {
  const before = w.drones.length;
  const slot = owner.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  owner.energy = owner.cfg.energy.max; owner.cd[slot] = 0;
  assert.ok(w.useAbility(owner, slot));
  const d = w.drones[before];
  Object.assign(d, { x, y, vx: 0, vy: 0 });
  w.drones.length = before + 1;
  return d;
}

for (const kind of ['star', 'blackHole'] as const) {
  const name = kind === 'star' ? 'a solar flare' : 'an ion jet';
  /** A mine and a missile in the way of the hazard, other shots there too and a mine beside it, and what is seen to blow up as it fires. */
  const fired = () => {
    const { w, s, t } = firing(kind, 'mine_layer', 'talon_interceptor');
    const mine = leave(w, s, 'secondary', 500, 0), missile = leave(w, t, 'secondary', 450, 20);
    const bolt = leave(w, t, 'primary', 550, 0), beside = leave(w, s, 'secondary', -20, 400);
    const needle = spawnProjectile(w, t, { x: 600, y: 0, angle: radians(0), speed: 0, ab: ability(byId('teardrop_probe'), 'primary', 'projectile') });
    const burnt: SimEvent[] = [];
    for (let i = 0; i < 0.4 / w.dt; i++) { w.step([]); burnt.push(...w.drainEvents().filter((e) => e.type === 'explosion')); }
    return { mine, missile, bolt, needle, beside, burnt };
  };

  test(`${name} burns up missiles and mines in its path, whoever's they are`, () => {
    const { mine, missile, burnt } = fired();
    assert.deepEqual([mine.alive, missile.alive], [false, false]);
    assert.deepEqual(burnt.map((e) => e.type === 'explosion' && e.what), ['shot', 'shot'], 'each is seen to burn up');
  });

  test(`${name} leaves other shots alone, and what is beside its path`, () => {
    const { bolt, needle, beside } = fired();
    assert.deepEqual([bolt.alive, needle.alive, beside.alive], [true, true, true]);
  });

  test(`${name} burns up a drone and the crew aboard it`, () => {
    const { w, s } = firing(kind, 'bastion_carrier');
    const caught = release(w, s, 500, 0), beside = release(w, s, 0, 500);
    const crew = s.crew; // without the crew they took along
    assert.ok(caught.ab.crewFromShip);
    const seen: SimEvent[] = [];
    for (let i = 0; i < 0.4 / w.dt; i++) { w.step([]); seen.push(...w.drainEvents()); }
    assert.equal(caught.alive, false);
    assert.deepEqual(seen.filter((e) => e.type === 'explosion' || e.type === 'fizzle').map((e) => [e.type, e.what]), [['explosion', 'drone']], 'it blows up');
    assert.equal(beside.alive, true);
    assert.equal(s.crew, crew, 'nobody aboard it comes back');
  });

  test(`${name} burns a leech off a ship's hull, and the ship keeps its crew`, () => {
    const { w, s, t } = firing(kind, 'shard_lattice');
    const leech = release(w, s, 500, 0);
    Object.assign(t, { x: 500, y: 0 });
    Object.assign(leech, { attached: t, offX: 0, offY: 0, drain: 9 });
    const crew = t.crew;
    steps(w, 0.4);
    assert.equal(leech.alive, false);
    assert.equal(t.crew, crew);
  });

  /** Limpets on a hull in the way of the hazard, or beside it. */
  const limpeted = (x: number, y: number) => {
    const { w, t } = firing(kind, 'mire_leech');
    Object.assign(t, { x, y });
    const does = ability(byId('mire_leech'), 'secondary', 'summon').limpet!;
    t.limpets = [1, 2].map((id) => ({ id, does, x: id, y: 0, r: 8, player: 0, hull: '#888888' }));
    const crew = t.crew, seen: SimEvent[] = [];
    for (let i = 0; i < 0.4 / w.dt; i++) { w.step([]); seen.push(...w.drainEvents()); }
    return { t, crew, burnt: seen.filter((e) => e.type === 'explosion' && e.what === 'drone').length };
  };

  test(`${name} burns the limpets off a ship's hull, and the ship keeps its crew`, () => {
    const { t, crew, burnt } = limpeted(500, 0);
    assert.deepEqual([t.limpets, t.crew, burnt], [undefined, crew, 2]);
  });

  test(`${name} leaves the limpets on a ship beside its path`, () => {
    assert.equal(limpeted(-20, 400).t.limpets?.length, 2);
  });

  test(`${name} burns up a nova bomb without setting it off`, () => {
    const { w, s, t } = firing(kind, 'nova_ascendant');
    const bomb = leave(w, s, 'secondary', 500, 0);
    Object.assign(t, { x: 500, y: 220 + t.r }); // within its blast, outside the hazard, too far off to trip it
    const crew = t.crew;
    steps(w, 0.4);
    assert.equal(bomb.alive, false);
    assert.equal(t.crew, crew);
  });
}

test('nothing burns up during the warning, nor where a flare\'s front is still to come or has passed', () => {
  const { w, h, s } = firing('star', 'mine_layer');
  const near = leave(w, s, 'secondary', 300, 0), far = leave(w, s, 'secondary', 800, 0);
  Object.assign(h, { phase: 'warning', t: 1, duration: 1 });
  steps(w, 0.5);
  assert.deepEqual([near.alive, far.alive], [true, true], 'only a warning so far');
  Object.assign(h, { phase: 'firing', front: 300 + flares.thickness + 50 });
  w.step([]);
  assert.deepEqual([near.alive, far.alive], [true, true], 'the front is between them');
  steps(w, 0.3);
  assert.deepEqual([near.alive, far.alive], [true, false]);
});

test('a jet burns nothing until it fires, and then whatever touches its edge', () => {
  const { w, h, s } = firing('blackHole', 'mine_layer');
  const inside = leave(w, s, 'secondary', 500, 0);
  const touching = leave(w, s, 'secondary', 600, jets.width / 2 + inside.r - 1), beside = leave(w, s, 'secondary', 700, jets.width / 2 + inside.r + 1);
  // (The mines drift toward an enemy: nobody is near enough to matter in a step.)
  for (const phase of ['calm', 'warning'] as const) {
    Object.assign(h, { phase, t: 1, duration: 1 });
    w.step([]);
    assert.deepEqual([inside.alive, touching.alive, beside.alive], [true, true, true], phase);
  }
  Object.assign(h, { phase: 'firing', t: 1, duration: 1 });
  w.step([]);
  assert.deepEqual([inside.alive, touching.alive, beside.alive], [false, false, true]);
});

test('a flare with a front of no depth still skips nothing it rolls over', () => {
  const { w, s, h } = firing('star', 'stasis_warden');
  w.game.centralBody.solarFlares = { ...flares, thickness: 0 };
  h.front = 400;
  const missiles = Array.from({ length: 40 }, (_, i) => Object.assign(leave(w, s, 'primary', 500 + i, 0), { homing: null }));
  steps(w, 0.2);
  assert.equal(missiles.filter((p) => p.alive).length, 0);
});

test('the computer pilot launches no drones, knives or mines into a firing jet from inside it or right beside it', () => {
  for (const [ship, slot] of [['bastion_carrier', 'secondary'], ['polite_disagreement', 'primary'], ['mine_layer', 'secondary']] as const) {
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

test('a hazard burns off only the limpets that it reaches, wherever the hull has turned them', () => {
  const { w, t } = firing('blackHole', 'mire_leech');
  const does = ability(byId('mire_leech'), 'secondary', 'summon').limpet!, { width } = w.game.centralBody.ionJets!;
  const at = (id: number, x: number) => ({ id, does, x, y: 0, r: 4, player: 0, hull: '#888888' });
  // (Nose up, above the jet to the right, so that what is behind the middle of the hull is in the jet.)
  Object.assign(t, { x: 500, y: width / 2 + 10, angle: radians(Math.PI / 2), limpets: [at(1, 20), at(2, -20)] });
  w.step([]);
  assert.deepEqual(t.limpets?.map((l) => l.id), [1]);
});
