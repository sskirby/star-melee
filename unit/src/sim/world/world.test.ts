// What every body in the world shares: wraparound, gravity, orbits and the slingshot zone, and the limit on how many things there may be.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { MAX_THINGS } from '../../../../src/sim/world/world.ts';
import { rollTheme } from '../../../../src/sim/world/theme.ts';
import { destroyAsteroid } from '../../../../src/sim/asteroid/breaking.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../../../../src/sim/world/hazard-level.ts';

import { near } from '../../../support/helpers.ts';
import {
  config,
  ships,
  game,
  calm,
  still,
  weightless,
  byId,
  run,
  withAbility,
  put,
  crewLost,
  stillAsteroid,
} from '../arena.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/world.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { GameConfig, ShipConfig } from '../../../../src/config/types.ts';
import { normAngle, radians } from '../../../../src/maths/angles.ts';
import { speedOf, courseOf } from '../../../../src/sim/space/motion.ts';

test('ships wrap across the arena edge', () => {
  const w = new Fight(still, [ships[0]], { seed: 1 });
  const s = w.ships[0];
  put(s, w.arena.width / 2 - 1, w.arena.height / 2 - 50, { vx: 300 });
  w.step([]);
  assert.ok(s.x < 0, `expected to wrap, got x=${s.x}`);
});

/** A shot flying right above the planet, with only what the physics step reads. */
const driftingShot = (w: Fight, gravity: boolean) =>
  ({
    id: 0,
    kind: 'projectile',
    owner: w.ships[0],
    x: 0,
    y: 200,
    vx: 100,
    vy: 0,
    r: 2,
    age: 0,
    lifetime: 9,
    gravity,
    alive: true,
  }) as unknown as Projectile;

test('kinetic shots fall toward the planet, energy shots fly straight', () => {
  const w = new Fight(calm, [ships[0]], { seed: 1 });
  const kin = driftingShot(w, true),
    en = driftingShot(w, false);
  w.projectiles.push(kin, en);
  for (let i = 0; i < 30; i++) w.step([]);
  assert.ok(kin.y < 199);
  assert.equal(en.y, 200);
});

const zone = config.centralBody.slingshot!;

test('game.json turns the slingshot on', () => assert.ok(zone.radiusMultiplier > 0 && zone.maxSpeedMultiplier > 1));

/** The fastest a Zealot Lantern goes in three seconds of burning, far from the central body. */
function topSpeedFarOut() {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  put(s, w.centralBody.x + 1000, w.centralBody.y, { angle: radians(Math.PI / 2) });
  let top = 0;
  for (let i = 0; i < 3 / w.dt; i++) {
    w.step([{ thrust: true }]);
    top = Math.max(top, speedOf(s));
  }
  return { s, top };
}

/** A Zealot Lantern in the slingshot zone, about to burn straight across it past the planet. */
function aboutToCross() {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  const x = w.centralBody.r + s.r + 10,
    edge = w.centralBody.r * zone.radiusMultiplier;
  put(s, w.centralBody.x - x, w.centralBody.y - Math.sqrt(edge * edge - x * x) * 0.95, { angle: radians(Math.PI / 2) });
  return { w, s };
}

/** Burns until the ship is past the planet and out of the zone again: the fastest it went inside. */
function burnAcross(w: Fight, s: Ship) {
  let top = 0;
  while (w.inSlingshotZone(s) || s.y < w.centralBody.y) {
    w.step([{ thrust: true }]);
    if (w.inSlingshotZone(s)) top = Math.max(top, speedOf(s));
  }
  return top;
}

test('outside the slingshot zone, thrust stops at top speed', () => {
  const { s, top } = topSpeedFarOut();
  assert.ok(top <= s.cfg.maxSpeed + 1e-6, `outside: ${top} > ${s.cfg.maxSpeed}`);
});

test("inside the slingshot zone, thrust passes top speed, up to the zone's cap", () => {
  const { w, s } = aboutToCross();
  assert.ok(w.inSlingshotZone(s));
  const top = burnAcross(w, s);
  assert.ok(top > s.cfg.maxSpeed * 1.2, `inside the zone thrust reached only ${top}`);
  assert.ok(top <= s.cfg.maxSpeed * zone.maxSpeedMultiplier + 1e-6);
});

test("the slingshot's cap on speed rises in a straight line from the zone's edge to the surface", () => {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 });
  const at = (radii: number) => w.slingshotMultiplier('maxSpeedMultiplier', w.centralBody.r * radii);
  assert.deepEqual([at(zone.radiusMultiplier), at(zone.radiusMultiplier + 1)], [1, 1], 'none from the edge out');
  near(at(1), zone.maxSpeedMultiplier, 1e-9, 'at the surface');
  near(at((zone.radiusMultiplier + 1) / 2), (1 + zone.maxSpeedMultiplier) / 2, 1e-9, 'halfway down');
});

test('thrust never takes away speed a ship has from a dive', () => {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  for (const radii of [3, 8]) {
    put(s, w.centralBody.r * radii, 0, { vx: s.cfg.maxSpeed * 3.5, angle: radians(0) });
    w.step([{ thrust: true }]);
    assert.ok(
      s.vx >= s.cfg.maxSpeed * 3.5 - 1e-6 && s.vx < s.cfg.maxSpeed * 3.6,
      `${s.vx / s.cfg.maxSpeed} times its top speed ${radii} radii out`,
    );
  }
});

test('the engine is stronger the deeper a ship is in the slingshot zone', () => {
  assert.ok(zone.thrustMultiplier > 1, 'game.json turns it on');
  /** Speed gained in one step of thrust, next to what the ship's own engine gives. */
  const push = (radii: number) => {
    const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
      [s] = w.ships;
    put(s, w.centralBody.r * radii, 0, { angle: radians(0) });
    w.step([{ thrust: true }]);
    return s.vx / (s.cfg.thrust * w.dt);
  };
  near(push(zone.radiusMultiplier + 0.1), 1, 1e-6, 'outside');
  near(push((zone.radiusMultiplier + 1) / 2), (1 + zone.thrustMultiplier) / 2, 1e-6, 'halfway down');
  const deep = 1.5; // clear of the surface
  const deepPush = 1 + ((zone.thrustMultiplier - 1) * (zone.radiusMultiplier - deep)) / (zone.radiusMultiplier - 1);
  near(push(deep), deepPush, 1e-6, 'deep');
});

const { radiusMultiplier: edge, fallMultiplier } = zone;
/** `still`, with falling in the slingshot zone this many times as fast. */
const fallingAt = (fall: number): GameConfig => ({
  ...still,
  centralBody: { ...still.centralBody, slingshot: { ...still.centralBody.slingshot!, fallMultiplier: fall } },
});
/** Speed gained toward the central body in one step, at this velocity this many radii out. */
function gained(rules: GameConfig, radii: number, vx: number, vy: number) {
  const w = new Fight(rules, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  put(s, w.centralBody.r * radii, 0, { vx, vy });
  w.step([{}]);
  return vx - s.vx;
}
/** How many times as fast as plain gravity takes it a ship gains speed toward the body. */
const pull = (radii: number, vx: number, vy: number, multiplier = fallMultiplier) =>
  gained(fallingAt(multiplier), radii, vx, vy) / gained(fallingAt(1), radii, vx, vy);

test('game.json makes ships fall faster in the slingshot zone', () => assert.ok(fallMultiplier > 1));

/** Where a ship is (in body radii) and how it moves (vx below 0 is toward the body), and how hard it is pulled. */
const PULLS: [string, number, number, number, number][] = [
  ['a ship that dives in the slingshot zone falls faster than plain gravity takes it', 2, -100, 0, fallMultiplier],
  ['a ship that dives just inside the zone falls faster too', edge - 0.1, -100, 0, fallMultiplier],
  ['a ship that dives just outside the slingshot zone falls as usual', edge + 0.1, -100, 0, 1],
  ['a ship that climbs in the slingshot zone is pulled as usual', 2, 100, 0, 1],
  ['a ship that goes round in the slingshot zone is pulled as usual', 2, 0, 100, 1],
  [
    'a ship that dives at a slant falls part of the way faster',
    2,
    -100,
    100,
    1 + ((fallMultiplier - 1) * (Math.SQRT1_2 - 0.3)) / 0.7,
  ],
  ['a ship that sinks no more than an uneven orbit does is pulled as usual', 2, -25, 100, 1],
];
for (const [name, radii, vx, vy, times] of PULLS)
  test(name, () => near(pull(radii, vx, vy), times, 1e-3, 'times plain gravity'));

test('a fallMultiplier below 1 slows a dive', () => near(pull(2, -100, 0, 0.5), 0.5, 1e-3, 'times plain gravity'));

/**
 * Lets a Talon Interceptor coast, from this place and at this velocity (the place in body radii), until it is back out at the
 * zone's edge or the time is up: its speed then, and how near and far it was, in radii.
 */
function coast([x, y]: [number, number], [vx, vy]: [number, number], seconds = 20) {
  const w = new Fight(still, [byId('talon_interceptor')], { seed: 1 }),
    [s] = w.ships,
    { r } = w.centralBody;
  put(s, x * r, y * r, { vx, vy });
  let nearest = Infinity,
    furthest = 0;
  for (let t = 0; t < seconds && furthest < 4.6; t += w.dt) {
    w.step([{}]);
    const d = Math.hypot(s.x, s.y) / r;
    nearest = Math.min(nearest, d);
    furthest = Math.max(furthest, d);
  }
  assert.equal(crewLost(s), 0, 'it never touched the surface');
  return { speed: speedOf(s), nearest, furthest };
}

test('a ship that only coasts through a dive leaves faster than it came', () => {
  const dive = coast([-3.5, 2.9], [200, 0]);
  assert.ok(
    dive.nearest < 3 && dive.speed > 215,
    `in at 200, out at ${dive.speed} after passing ${dive.nearest} radii out`,
  );
});

/** The speed of a round orbit this many body radii out. */
const roundSpeed = (radii: number) => Math.sqrt(still.centralBody.mass / (radii * still.centralBody.radius));

// An uneven orbit, too: it used to gain a little each time round, until the ship crashed or was flung out.
for (const [radii, share] of [
  [2, 0.98],
  [2, 0.9],
  [3, 0.9],
  [3, 1.05],
  [4, 0.9],
])
  test(`a ship that starts ${radii} radii out at ${share} of the speed of a round orbit keeps circling`, () => {
    const { nearest, furthest } = coast([0, radii], [share * roundSpeed(radii), 0], 60);
    const far = (share ** 2 / (2 - share ** 2)) * radii; // the other end of its orbit
    assert.ok(
      nearest > Math.min(radii, far) * 0.97 && furthest < Math.max(radii, far) * 1.03,
      `it went from ${nearest} to ${furthest} radii out`,
    );
  });

/**
 * A ship comes in past the planet at 60% of its top speed, this high up, points where it is going as best it can and burns in
 * the slingshot zone: how fast it leaves, as a share of its top speed, or 0 if it was hurt on the way or never got out.
 */
function thrownOut(cfg: ShipConfig, height: number): number {
  const w = new Fight(still, [cfg], { seed: 1 }),
    [s] = w.ships,
    crew = s.crew;
  put(s, -600, height, { vx: cfg.maxSpeed * 0.6, angle: radians(0) });
  let inside = false;
  for (let t = 0; t < 12 && s.crew === crew; t += w.dt) {
    const off = normAngle(courseOf(s) - s.angle);
    w.step([{ thrust: w.inSlingshotZone(s) && Math.abs(off) < 0.6, left: off > 0.05, right: off < -0.05 }]);
    inside ||= w.inSlingshotZone(s);
    if (inside && Math.hypot(s.x, s.y) > 800) return speedOf(s) / cfg.maxSpeed;
  }
  return 0;
}

test('an ordinary dive with the engine on throws every ship out at twice its top speed', () => {
  const slow: string[] = [];
  for (const cfg of ships) {
    const best = Math.max(...[300, 350, 400].map((height) => thrownOut(cfg, height)));
    if (best < 2) slow.push(`${cfg.id} ${best.toFixed(2)}`);
  }
  assert.deepEqual(slow, []);
});

/** The densest kind of central body (a black hole) at the largest size there is, without its jets and with no asteroids. */
function heaviestBody() {
  // The highest hazard level lets the central body grow biggest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const hazardous = withHazardLevel(config, highest);
  const [, size] = hazardous.variety!.centralBodyRadiusMultiplier!;
  assert.ok(size > config.variety!.centralBodyRadiusMultiplier![1], 'more hazards, bigger bodies');
  const density = Math.max(...config.variety!.centralBodyTypes!.map((t) => t.densityMultiplier ?? 1));
  assert.ok(density > 1, 'stars and black holes are denser than planets');
  const theme = structuredClone(rollTheme(config, 1));
  theme.centralBody.kind = 'planet'; // (the jets are left out, as they could only help or hinder by luck)
  theme.centralBody.radius = config.centralBody.radius * size;
  theme.centralBody.mass = config.centralBody.mass * size ** config.variety!.massExponent! * density;
  theme.asteroidCount = 0;
  return theme;
}

/** The keys to burn away from the body, a little toward the way the ship is circling it. */
function burningOut(s: Ship, body: Point) {
  const dx = s.x - body.x,
    dy = s.y - body.y;
  const want = Math.atan2(dy, dx) + (Math.PI / 3) * (dx * s.vy - dy * s.vx >= 0 ? 1 : -1);
  const d = Math.atan2(Math.sin(want - s.angle), Math.cos(want - s.angle));
  return { thrust: Math.abs(d) < Math.PI / 3, left: d > 0.03, right: d < -0.03 };
}

/** Whether a ship that starts at rest on the surface gets well away within 30 seconds, burning 60 degrees off straight out. */
function burnsClear(cfg: ShipConfig, theme: ReturnType<typeof rollTheme>): boolean {
  const w = new Fight(config, [cfg], { seed: 1, theme });
  const s = w.ships[0];
  put(s, w.centralBody.x + w.centralBody.r + s.r + 1, w.centralBody.y, { angle: radians(0) });
  let escaped = false;
  for (let i = 0; i < 30 / w.dt && !escaped; i++) {
    escaped = Math.hypot(s.x - w.centralBody.x, s.y - w.centralBody.y) > 800;
    w.step([burningOut(s, w.centralBody)]);
    s.crew = s.crewMax; // scraping the surface on the way out doesn't count here
  }
  return escaped;
}

test('every ship can climb out of the heaviest central body from a standstill', () => {
  // Zealot Lantern used to be stuck for good on a big central body: thrust stopped at
  // top speed, which is slower than the climb out needs.
  const theme = heaviestBody();
  const stuck = ships.filter((cfg) => !burnsClear(cfg, theme)).map((cfg) => cfg.id);
  assert.deepEqual(stuck, []);
});

/** Two Bastion Carriers, the first with its flak guns changed. */
const crowded = (patch: object, maxThings?: number) =>
  new Fight(still, [withAbility('bastion_carrier', 'primary', { energyCost: 0, ...patch }), byId('bastion_carrier')], {
    seed: 2,
    maxThings,
  });

test('a world with a limit stops as soon as there are too many things in it, even within one step', () => {
  const huge: Record<string, () => Fight> = {
    'one volley': () => crowded({ count: 1e9 }, MAX_THINGS),
    'a volley from many muzzles in many directions': () =>
      crowded({ count: 100, sides: Array(100).fill(0), muzzles: Array(100).fill({ x: 0, y: 0 }) }, MAX_THINGS),
  };
  for (const [what, make] of Object.entries(huge)) {
    const w = make();
    assert.throws(() => run(w, 2, [{ primary: true }]), /things in it/, what);
    assert.equal(w.thingCount(), MAX_THINGS, what);
  }
  assert.throws(
    () =>
      new Fight(
        { ...game, asteroids: { ...game.asteroids, count: [1e9, 1e9] } },
        [byId('bastion_carrier'), byId('bastion_carrier')],
        { seed: 2, maxThings: MAX_THINGS },
      ),
    /things in it/,
  );
});

test('an asteroid that breaks into endless pieces stays within the limit', () => {
  const w = new Fight(
    { ...still, asteroids: { ...still.asteroids, fragments: 1e9 } },
    [byId('bastion_carrier'), byId('bastion_carrier')],
    { seed: 2, maxThings: MAX_THINGS },
  );
  const asteroid = stillAsteroid(w, 1000, 900, still.asteroids.splitMinRadius * 2);
  assert.throws(() => destroyAsteroid(w, asteroid, { canSplit: true }), /things in it/);
  assert.equal(w.thingCount(), MAX_THINGS);
});

/** Adds this many pieces of light wall, of which only their number matters. */
const addWalls = (w: Fight, count: number) => {
  for (let i = 0; i < count; i++) w.add(w.walls, {} as never);
};

test('light walls hardly count towards the limit, so a trail that lasts minutes can be laid', () => {
  const w = crowded({}, MAX_THINGS);
  addWalls(w, 7500); // both ships, for five minutes
  assert.ok(w.thingCount() < MAX_THINGS);
  assert.throws(() => addWalls(w, 7500), /things in it/);
});

test('a world without a limit, as in every offline fight, takes whatever its config asks for', () => {
  const w = crowded({ count: 1500, spread: 360 });
  run(w, 0.2, [{ primary: true }]);
  assert.ok(w.thingCount() > MAX_THINGS);
});
