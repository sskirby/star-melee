// Stars' solar flares and black holes' ion jets (src/sim/hazards.ts), and what the hazard level does to
// them and the other hazards (src/hazard-level.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { World, type Drone, type Hazard, type Projectile, type Ship, type SimEvent } from '../src/sim.ts';
import { degrees, radians } from '../src/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { inHazardPath } from '../src/sim/hazards.ts';
import { spawnProjectile } from '../src/sim/projectiles.ts';
import { AIPilot } from '../src/ai.ts';
import { byId, calm, config, oneBody, ships } from './arena.ts';
import { ability } from './helpers.ts';
import { rollTheme } from '../src/theme.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../src/hazard-level.ts';
import type { CentralBodyKind, GameConfig, Slot } from '../src/types.ts';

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

test('a flare warns for its warning time, then disables the ships in its wedge as its front passes', () => {
  // One ship in the flare's way, one beside the wedge, both at the same distance.
  const { w, h, ships: [inWay, aside] } = around('star', [500, 0], [0, 500]);
  // All through the warning nothing happens to anyone.
  const during = steps(w, flares.warning - w.dt);
  assert.deepEqual(during, []);
  assert.equal(inWay.status.shutdown, 0);
  // Then it erupts, and the front reaches the ship 500 out.
  const fired = steps(w, 2 * w.dt);
  assert.deepEqual(fired.map((e) => e.type === 'hazard' && e.phase), ['firing']);
  steps(w, (500 - inWay.r - flares.thickness / 2 - w.centralBody.r) / flares.speed);
  assert.equal(inWay.status.shutdown, 0, 'not before the front gets there');
  steps(w, (inWay.r + flares.thickness) / flares.speed);
  assert.ok(inWay.status.shutdown > flares.disableSeconds - 0.3, `disabled for ${inWay.status.shutdown}`);
  assert.equal(aside.status.shutdown, 0, 'the ship beside the wedge is left alone');
  // Disabled means no steering, thrust or weapons.
  const before = inWay.angle, energy = inWay.energy;
  w.step([{ thrust: true, left: true, primary: true }]);
  assert.equal(inWay.angle, before);
  assert.equal(inWay.vx, 0);
  assert.ok(inWay.energy >= energy);
  // It runs its course and goes calm again for a spell from the interval.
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

test('ion jets push ships out along both jets only while they fire, harder near the base', () => {
  const near = 300, far = 900;
  // Held still, so the ships stay inside the jets (the turning axis has its own test).
  const game = weightless('blackHole');
  game.centralBody.ionJets = { ...jets, precessionDegreesPerSecond: degrees(0) };
  const { w, h, ships: [right, left, outer, off] } = around(game, [near, 0], [-near, 0], [far, 0], [0, 400]);
  steps(w, jets.warning);
  assert.equal(h.phase, 'warning');
  for (const s of [right, left, outer, off]) assert.equal(s.vx, 0, 'no push during the warning');
  steps(w, 0.5);
  assert.equal(h.phase, 'firing');
  assert.ok(right.vx > 0, 'pushed outward along the +x jet');
  assert.ok(left.vx < 0, 'and along the other jet, the opposite way');
  assert.ok(Math.abs(left.vx + right.vx) < 1e-6 * right.vx, 'equally hard both ways');
  assert.ok(outer.vx > 0 && outer.vx < right.vx, 'gentler toward the far end');
  assert.equal(off.vx, 0); assert.equal(off.vy, 0);
  // Base push * (1 - distance / reach), for half a second.
  assert.ok(Math.abs(right.vx - jets.push * (1 - near / jets.reach) * 0.5) < jets.push * 0.05, `${right.vx}`);
  steps(w, jets.duration);
  assert.equal(h.phase, 'calm');
  const settled = right.vx;
  steps(w, 0.5);
  assert.equal(right.vx, settled, 'nothing once the jets stop');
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
  assert.ok(Math.abs(h.angle - (jets.precessionDegreesPerSecond * 2 * Math.PI) / 180) < 1e-3, `${h.angle}`);
});

test('inHazardPath: in a flare\'s wedge within reach, or inside either jet', () => {
  const { w, h } = around('star', [0, 600]);
  assert.ok(inHazardPath(w, h, { x: 500, y: 0 }, 10));
  assert.ok(!inHazardPath(w, h, { x: -500, y: 0 }, 10));
  assert.ok(!inHazardPath(w, h, { x: 0, y: 500 }, 10));
  assert.ok(!inHazardPath(w, h, { x: flares.reach + 50, y: 0 }, 10));
  assert.ok(inHazardPath(w, h, { x: flares.reach + 50, y: 0 }, 10, 60), 'a margin widens it');
  const j: Hazard = { ...h, type: 'jets' };
  const b = around('blackHole', [0, 600]);
  assert.ok(inHazardPath(b.w, { ...j, x: 0, y: 0 }, { x: -700, y: 20 }, 10));
  assert.ok(!inHazardPath(b.w, { ...j, x: 0, y: 0 }, { x: 300, y: jets.width / 2 + 30 }, 10));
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

test('normal hazards are the config as written; low and high scale the hazards by their multipliers', () => {
  assert.equal(withHazardLevel(config, 'normal'), config, 'normal (1x) changes nothing');
  const custom = { ...config, hazardMultipliers: { low: 0.25, normal: 1, high: 3 } };
  for (const [game, level] of [[config, 'low'], [config, 'high'], [custom, 'low'], [custom, 'high']] as const) {
    const m = hazardMultiplier(game, level);
    assert.equal(m, game.hazardMultipliers![level]);
    const g = withHazardLevel(game, level);
    const types = (c: typeof config) => c.variety!.centralBodyTypes!;
    types(g).forEach((t, i) => {
      const before = types(config)[i].weight ?? 1;
      assert.equal(t.weight, t.kind === 'star' || t.kind === 'blackHole' ? before * m : before, t.type);
    });
    const [lo, hi] = config.variety!.centralBodyRadiusMultiplier!;
    assert.deepEqual(g.variety!.centralBodyRadiusMultiplier, [lo, Math.max(lo, 1 + (hi - 1) * Math.sqrt(m))]);
    // Calm spells shrink (or grow) so whole cycles come m times as often.
    for (const k of ['solarFlares', 'ionJets'] as const) {
      const [a, b] = g.centralBody[k]!.interval, [a0, b0] = config.centralBody[k]!.interval;
      assert.ok(m > 1 ? a < a0 / m && b < b0 / m : a > a0 / m && b > b0 / m, `${k} ${a}-${b}`);
      assert.ok(a >= 0 && a <= b);
    }
    assert.deepEqual(g.asteroids.count, config.asteroids.count.map((n) => Math.round(n * m)));
    assert.equal(g.asteroids.respawnDelay, config.asteroids.respawnDelay / m);
    assert.equal(g.centralBody.defensePlatforms!.perPlanet, config.centralBody.defensePlatforms!.perPlanet * m);
    // Everything else is as it was, and the config itself is untouched.
    assert.equal(g.centralBody.solarFlares!.warning, config.centralBody.solarFlares!.warning);
    assert.deepEqual(g.physics, config.physics);
  }
  assert.equal(config.asteroids.count[0], 10, 'the config is not changed in place');
  // Hazards can't be divided by 0: it means next to none.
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
  test(`${name} burns up missiles and mines in its path, whoever's they are, and leaves other shots and what is beside it`, () => {
    const { w, s, t } = firing(kind, 'mine_layer', 'talon_interceptor');
    const mine = leave(w, s, 'secondary', 500, 0), missile = leave(w, t, 'secondary', 450, 20);
    const bolt = leave(w, t, 'primary', 550, 0), beside = leave(w, s, 'secondary', -20, 400);
    const needle = spawnProjectile(w, t, { x: 600, y: 0, angle: radians(0), speed: 0, ab: ability(byId('teardrop_probe'), 'primary', 'projectile') });
    const burnt: SimEvent[] = [];
    for (let i = 0; i < 0.4 / w.dt; i++) { w.step([]); burnt.push(...w.drainEvents().filter((e) => e.type === 'explosion')); }
    assert.deepEqual([mine.alive, missile.alive, bolt.alive, needle.alive, beside.alive], [false, false, true, true, true]);
    assert.deepEqual(burnt.map((e) => e.type === 'explosion' && e.what), ['shot', 'shot'], 'each is seen to burn up');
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
