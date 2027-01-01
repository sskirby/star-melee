// The arrow out of the central body's well: src/render/way-out.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { rollTheme } from '../../../src/sim/world/theme.ts';
import { hazardMultiplier, withHazardLevel } from '../../../src/sim/world/hazard-level.ts';
import { HAZARD_LEVELS } from '../../../src/sim/world/hazard-level.ts';
import { angleOf, fromDegrees, normAngle, radians, turned, type Radians } from '../../../src/maths/angles.ts';
import { onTheWayOut, wayOut, type LastWay } from '../../../src/render/way-out.ts';
import { engineThrust } from '../../../src/sim/ship/engine.ts';
import { byId, config, ships, still } from '../sim/arena.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';

/** A plain planet of this size, heavy for it, in place of the body that the first seed draws. */
function heavyPlanet(size: number) {
  const theme = structuredClone(rollTheme(config, 1));
  Object.assign(theme.centralBody, {
    kind: 'planet',
    radius: config.centralBody.radius * size,
    mass: config.centralBody.mass * size ** 3 * 1.6,
  });
  return theme;
}

/** What a pilot who follows the arrow presses. With no arrow, they just burn straight up. */
function keysToFollow(s: Ship, way: ReturnType<typeof wayOut>) {
  const off = normAngle((way?.heading ?? angleOf(s.x, s.y)) - s.angle);
  return { thrust: way ? onTheWayOut(s, way) : true, left: off > 0.03, right: off < -0.03 };
}

/** How long `cfg` takes to get out of the biggest black hole (its jets left out) by following the arrow, `gap` above the surface at first, circling at `vy` and diving at `dive`. */
function secondsOut(cfg: ShipConfig, gap: number, vy: number, dive = 0): number {
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const size = withHazardLevel(config, highest).variety!.centralBodyRadiusMultiplier![1];
  const theme = heavyPlanet(size);
  theme.asteroidCount = 0;
  const w = new Fight(config, [cfg], { seed: 1, theme }),
    [s] = w.ships;
  Object.assign(s, { x: w.centralBody.r + s.r + gap, y: 0, vx: -dive, vy, angle: radians(0), crew: 1e6 }); // (hitting the surface on the way doesn't count here, and would destroy a small ship at once)
  const last: LastWay = { shown: false };
  for (let i = 0; i < 60 / w.dt; i++) {
    if (w.arena.distance(s, w.centralBody) > 800) return i * w.dt;
    const way = wayOut(w, s, last);
    last.shown = !!way;
    last.side = way?.side ?? last.side;
    w.step([keysToFollow(s, way)]);
  }
  return Infinity;
}

test('every ship that follows the arrow gets out of the well, from the surface up and circling either way', () => {
  const stuck: string[] = [];
  for (const cfg of ships) if (secondsOut(cfg, 1, 0) === Infinity) stuck.push(cfg.id);
  // The slowest two used to settle into a circle halfway up, with the arrow still on.
  for (const id of ['dominion_wedge', 'basilica_dreadnought']) {
    for (const gap of [1, 200, 400])
      for (const vy of [-150, -100, 100, 150])
        if (secondsOut(byId(id), gap, vy) === Infinity) stuck.push(`${id} ${gap} up at ${vy}`);
  }
  // Ones that come in at a dive, too late to turn.
  for (const id of ['iron_swarm', 'talon_interceptor', 'dominion_wedge']) {
    for (const gap of [120, 250])
      for (const vy of [-50, 0, 50])
        if (secondsOut(byId(id), gap, vy, 200) === Infinity) stuck.push(`${id} diving from ${gap} up at ${vy}`);
  }
  assert.deepEqual(stuck, []);
});

/** A weaker slingshot zone than the game's, which leaves the slowest ship's engine weaker than gravity well above the surface, and no extra pull on a fall. */
const weakZone = {
  ...still,
  centralBody: {
    ...still.centralBody,
    slingshot: { radiusMultiplier: 4.6, maxSpeedMultiplier: 4, thrustMultiplier: 2, fallMultiplier: 1 },
  },
};

/** A Dominion Wedge round a plain planet, moved to `d` out with this speed. */
function wedge(d = 250, vx = 0, vy = 0, rules: GameConfig = weakZone) {
  const w = new Fight(rules, [byId('dominion_wedge')], { seed: 1 }),
    [s] = w.ships;
  Object.assign(s, { x: d, y: 0, vx, vy });
  return { w, s };
}

/** The arrow, if any, of a Dominion Wedge `d` out with this speed. */
function arrowAt(d: number, vx = 0, vy = 0) {
  const { w, s } = wedge(d, vx, vy);
  return wayOut(w, s);
}

test('the arrow shows only when the ship is not getting out by itself', () => {
  assert.ok(arrowAt(250));
  assert.equal(arrowAt(700), null); // its engine is stronger than the pull there
  assert.equal(arrowAt(250, 300), null); // on its way up fast enough
  assert.ok(arrowAt(300, -400)); // diving straight at the body
});

test('the arrow counts on the stronger engine a ship has in the slingshot zone', () => {
  // Its engine alone would beat gravity only from 365 out. With the zone's help it does from about 327.
  assert.ok(arrowAt(315));
  assert.equal(arrowAt(340), null);
  assert.equal(arrowAt(300, 90), null); // coasts up to about 354
  assert.ok(arrowAt(300, 50)); // and to only 315
});

const buffed = (patch: object) => (s: Fight['ships'][0]) => {
  s.buff = { t: 1, ab: { thrustMultiplier: 1, ignoreGravity: false, ...patch } } as unknown as typeof s.buff;
};
/** What is done to a ship that would have the arrow, and whether it then has one. */
const HELD: [string, (s: Fight['ships'][0]) => void, boolean][] = [
  ['a ship that gravity holds has the arrow', () => {}, true],
  [
    'a ship that is shut down has no arrow',
    (s) => {
      s.status.shutdown = 1;
    },
    false,
  ],
  ['a ship that gravity does not hold has no arrow', buffed({ ignoreGravity: true }), false],
  ['a ship whose engine a buff makes stronger than the pull has no arrow', buffed({ thrustMultiplier: 3 }), false], // over 180 against a pull of 127
  ['a ship with a buff that changes neither still has the arrow', buffed({}), true],
  [
    'a ship that is gone has no arrow',
    (s) => {
      s.alive = false;
    },
    false,
  ],
];
for (const [name, change, arrow] of HELD) {
  test(name, () => {
    const { w, s } = wedge();
    change(s);
    assert.equal(!!wayOut(w, s), arrow);
  });
}

/** How far out the engine of `s` starts to beat gravity. */
function crossover(w: Fight, s: Fight['ships'][0]): number {
  let d = w.centralBody.r + s.r;
  while (engineThrust(w, s, d) < w.GM / (d * d)) d += 0.05;
  return d;
}

test('an arrow that shows stays on a climbing ship until it is clearly getting out, so it does not flicker', () => {
  // Climbing just fast enough to reach the height where its engine beats gravity.
  const { w, s } = wedge(200);
  s.vx = 1.002 * Math.sqrt(2 * w.GM * (1 / 200 - 1 / crossover(w, s)));
  assert.equal(wayOut(w, s), null);
  assert.ok(wayOut(w, s, { shown: true }));
  s.vx *= 1.2;
  assert.equal(wayOut(w, s, { shown: true }), null);
});

test('an arrow that shows stays on a ship hovering where its engine just beats gravity', () => {
  const { w, s } = wedge(200),
    top = crossover(w, s);
  s.x = top + 2;
  assert.equal(wayOut(w, s), null);
  assert.ok(wayOut(w, s, { shown: true }));
  s.x = top * 1.25;
  assert.equal(wayOut(w, s, { shown: true }), null);
});

// Where the arrow goes is 1.25 times as far out as where the engine beats gravity.
test('an arrow that shows stays on a circling ship until it is clearly on its way to where the arrow goes', () => {
  const { w, s } = wedge(200),
    top = crossover(w, s);
  s.x = top * 1.09;
  const furthest = (r: number) => Math.sqrt((2 * w.GM * (1 / s.x - 1 / r)) / (1 - (s.x / r) ** 2)); // the speed across that coasts out to r
  s.vy = furthest(top * 1.22);
  assert.ok(wayOut(w, s, { shown: true }));
  s.vy = furthest(top * 1.28);
  assert.equal(wayOut(w, s, { shown: true }), null);
});

// Past the body with a little to spare: `vy` misses it by 5.
test('an arrow that shows stays on a ship falling fast enough to come back out as far', () => {
  const { w, s } = wedge(200);
  const near = w.centralBody.r + s.r + 5,
    vx = -500;
  s.x = 300;
  s.vx = vx;
  s.vy = Math.sqrt((vx * vx + 2 * w.GM * (1 / near - 1 / 300)) / ((300 / near) ** 2 - 1));
  assert.equal(wayOut(w, s), null);
  assert.ok(wayOut(w, s, { shown: true }));
});

/** Lets the ship coast until it is hurt, well out or 5 s have passed: the least room it then had above the surface. */
function coast(w: Fight, s: Fight['ships'][0]): number {
  const crew = s.crew;
  let gap = Infinity;
  for (let t = 0; t < 5 && s.crew === crew && Math.hypot(s.x, s.y) < 400; t += w.dt) {
    w.step([{}]);
    gap = Math.min(gap, Math.hypot(s.x, s.y) - w.centralBody.r - s.r);
  }
  return gap;
}

test('a falling ship has the arrow if it would hit the surface, counting the harder pull on a fall', () => {
  const pulled = (fallMultiplier: number) => ({
    ...weakZone,
    centralBody: { ...weakZone.centralBody, slingshot: { ...weakZone.centralBody.slingshot, fallMultiplier } },
  });
  let onlyPulled = 0;
  for (let vy = 100; vy <= 500; vy += 10) {
    const shows = [1, 3].map((fallMultiplier) => {
      const { w, s } = wedge(300, -500, vy, pulled(fallMultiplier)),
        arrow = !!wayOut(w, s),
        crew = s.crew;
      // What coasting comes to: the surface, or out to where the engine is stronger than gravity.
      const gap = coast(w, s);
      if (s.crew === crew && gap < 4) return arrow; // too near the line to call
      assert.equal(arrow, s.crew < crew, `at ${vy} across, pulled ${fallMultiplier} times as hard`);
      return arrow;
    });
    if (shows[1] && !shows[0]) onlyPulled++;
  }
  assert.ok(onlyPulled > 0, 'the harder pull makes a difference to some');
});

/** Lets the ship fall until it is hurt, for 10 s at most, and fails if the arrow is ever gone on the way. */
function fallUnderTheArrow(w: Fight, s: Fight['ships'][0]) {
  const last: LastWay = { shown: false },
    crew = s.crew;
  for (let i = 0; i < 10 / w.dt && s.crew === crew; i++) {
    const way = wayOut(w, s, last);
    assert.ok(way, `${s.cfg.id}: no arrow ${(s.x / w.centralBody.r).toFixed(2)} radii out`);
    last.shown = true;
    last.side = way.side;
    w.step([{}]);
  }
  assert.ok(s.crew < crew, 'it fell all the way');
}

test('round a body so heavy that a slow engine beats gravity only in the middle of the zone, the arrow stays on through a fall', () => {
  for (const id of ['bastion_carrier', 'nova_ascendant', 'basilica_dreadnought']) {
    const w = new Fight(still, [byId(id)], { seed: 1, theme: heavyPlanet(1.25) }),
      [s] = w.ships,
      { r } = w.centralBody;
    const beats = (radii: number) => engineThrust(w, s, radii * r) > w.GM / (radii * r) ** 2;
    assert.deepEqual([1.5, 3.5, 4.6, 6].map(beats), [false, true, false, true], `${id}: the case this is about`);
    // Falling from rest above the zone, straight in, until the surface.
    Object.assign(s, { x: r * 4.7, y: 0, vx: 0, vy: 0, angle: radians(0) });
    fallUnderTheArrow(w, s);
  }
});

/** The furthest out, from the surface on, that a ship at rest sinks with its engine on. 0 if it never does. */
function furthestItSinks(w: Fight, s: Fight['ships'][0]): number {
  const sinks = (d: number) => {
    const e = { x: d, y: 0, vx: 0, vy: 0 };
    w.applyGravity(e);
    return -e.vx > engineThrust(w, s, d) * w.dt;
  };
  let last = 0;
  for (let d = w.centralBody.r + s.r; d < 1200; d += 1) if (sinks(d)) last = d;
  return last;
}

test('a ship at rest has an arrow only if gravity beats its engine there or further out, whatever the body', () => {
  const seen = { arrow: 0, none: 0 };
  // (The last body is one round which the slowest engines only just win at the zone's edge.)
  const themes = [
    ...Array.from({ length: 40 }, (_, i) => rollTheme(config, i + 1)),
    rollTheme(withHazardLevel(config, 'low'), 597),
  ];
  for (const [body, theme] of themes.entries())
    for (const cfg of ships) {
      const w = new Fight(still, [cfg], { seed: 1, theme }),
        [s] = w.ships,
        surface = w.centralBody.r + s.r;
      w.hazards = [];
      const last = furthestItSinks(w, s);
      for (const gap of [0, 50, 180, 350]) {
        const d = surface + gap;
        if (gap && Math.abs(d - last) < 2) continue; // too near the line to call
        Object.assign(s, { x: d, y: 0, vx: 0, vy: 0 });
        const arrow = !!wayOut(w, s);
        assert.equal(arrow, d <= last, `${cfg.id}, body ${body + 1}, ${gap} up`);
        seen[arrow ? 'arrow' : 'none']++;
      }
    }
  assert.ok(seen.arrow > 100 && seen.none > 100, JSON.stringify(seen));
});

test('the arrow points the way the ship circles, and keeps its side when it slows', () => {
  const { w, s } = wedge(250, 0, 100);
  assert.equal(wayOut(w, s)!.side, 1);
  s.vy = -100;
  assert.equal(wayOut(w, s, { side: 1, shown: true })!.side, -1);
  s.vy = -10;
  s.angle = radians(-0.5); // the nose on the other side changes nothing
  assert.equal(wayOut(w, s, { side: 1, shown: true })!.side, 1);
});

test('a burn counts up to 60 degrees off the way out', () => {
  const { w, s } = wedge(),
    way = wayOut(w, s)!;
  const off = (by: Radians) => {
    s.angle = turned(way.heading, by);
    return onTheWayOut(s, way);
  };
  assert.deepEqual(
    [off(fromDegrees(55)), off(fromDegrees(-55)), off(fromDegrees(65)), off(fromDegrees(-65))],
    [true, true, false, false],
  );
});
