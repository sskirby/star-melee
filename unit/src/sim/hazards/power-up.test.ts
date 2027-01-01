// Power-ups (src/sim/hazards/power-up.ts): when and where they come, who gets them, and what they do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import { ability, near } from '../../../support/helpers.ts';
import { normAngle, radians, FULL_TURN } from '../../../../src/maths/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../../src/sim/netstate.ts';
import { spawnPowerUp } from '../../../../src/sim/hazards/power-up.ts';
import { burst } from '../../../../src/sim/projectile/payloads.ts';
import {
  byId,
  calm,
  config,
  crewLost,
  destroy,
  duel,
  eventsOf,
  game,
  oneBody,
  put,
  run,
  still,
  unhurt,
  weightless,
  sendWorld,
} from '../arena.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { PowerUp } from '../../../../src/sim/world/entities.ts';
import type { BuffAbility, GameConfig, PowerUpKind, Slot } from '../../../../src/config/types.ts';
import { speedOf } from '../../../../src/sim/space/motion.ts';
import { withPowerUps } from './power-up.set-up.ts';
const cfg = config.powerUps;
/** The shipped kind that has this effect. */
const kind = (effect: keyof PowerUpKind): PowerUpKind => cfg.kinds.find((k) => k[effect])!;

/** A fight of the two ships that most tests here have. */
const match = (rules: GameConfig, seed = 1) =>
  new Fight(rules, [byId('red_marlin'), byId('bastion_carrier')], { seed });

/** Puts the two ships at rest far from the middle, one on each side. */
function park(w: Fight): void {
  w.ships.forEach((s, i) => put(s, i ? 1500 : -1500, 1000));
}

/** Puts a ship at rest so that there is this gap between it and the power-up, on its left (-1) or right (1). */
function beside(ship: Ship, p: Point & { r: number }, gap: number, side: 1 | -1): void {
  put(ship, p.x + side * (ship.r + p.r + gap), p.y);
}

/** Which ships have what a power-up does for one. */
const boosted = (w: Fight) => w.ships.map((s) => !!s.boost);

/** Has a ship at work with what a power-up of this kind does, `t` seconds of `duration` to go. */
function boost(s: Ship, what: PowerUpKind, t = 9, duration = t): void {
  s.boost = { what, t, duration };
}

/** Two ships with nothing pulling at them, and a power-up of this kind, all there, touching the first. */
function handed(what: PowerUpKind, a = 'red_marlin') {
  const { w, s, t } = duel(a, 'bastion_carrier', { rules: weightless });
  const p = spawnPowerUp(w, what)!;
  p.presence = 1;
  put(p, s.x + s.r + p.r - 1, s.y);
  return { w, s, t, p };
}

/** Seventy seconds of 25 matches with ships that stay put: what was seen of the power-ups in each. Flown once, as it takes a while. */
let watched: ReturnType<typeof watchPowerUps>[] | undefined;
const matches = () => (watched ??= Array.from({ length: 25 }, (_, i) => watchPowerUps(i + 1)));
function watchPowerUps(seed: number) {
  const w = match(withPowerUps(still), seed);
  const parked = w.ships.map((s) => ({ x: s.x, y: s.y }));
  const seen: { phase: string; at: number }[] = [],
    arrivals: { radii: number; a: number; b: number }[] = [];
  let arrived: number | null = null,
    most = 0;
  while (w.time < 70) {
    w.step();
    w.ships.forEach((s, i) => put(s, parked[i].x, parked[i].y));
    most = Math.max(most, w.powerUps.length);
    for (const e of w.drainEvents())
      if (e.type === 'powerUp') {
        seen.push({ phase: e.phase, at: w.time });
        if (e.phase !== 'arriving') continue;
        const [p] = w.powerUps;
        const [a, b] = w.ships.map((s) => w.arena.distance(s, p));
        arrivals.push({ radii: w.arena.distance(p, w.centralBody) / w.centralBody.r, a, b });
      }
    if (arrived === null && w.powerUps[0]) arrived = w.time;
  }
  assert.ok(arrivals.length >= 2, `${arrivals.length} arrived`);
  return { seen, arrivals, arrived: arrived!, most };
}

test('one power-up at a time comes', () => {
  for (const { most } of matches()) assert.equal(most, 1);
});

test('the first power-up comes after the wait the config gives', () => {
  for (const { arrived } of matches())
    assert.ok(arrived >= cfg.firstInterval[0] && arrived <= cfg.firstInterval[1] + 0.1, `${arrived}`);
});

test('a power-up comes near the central body', () => {
  for (const { radii } of matches().flatMap((m) => m.arrivals))
    assert.ok(radii > cfg.orbitRadii[0] - 0.1 && radii < cfg.orbitRadii[1] + 0.1, `${radii} radii out`);
});

test('a power-up comes about as far from both ships', () => {
  for (const { a, b } of matches().flatMap((m) => m.arrivals))
    assert.ok(Math.abs(a - b) < 60, `${a} from one and ${b} from the other`);
});

test('a power-up stays as long as the config says, and another comes after it', () => {
  for (const { seen } of matches()) {
    assert.deepEqual(
      seen.slice(0, 3).map((e) => e.phase),
      ['arriving', 'gone', 'arriving'],
    );
    assert.ok(Math.abs(seen[1].at - seen[0].at - cfg.arrivalSeconds - cfg.lifetime) < 0.1);
  }
});

test('the next power-up comes after the wait the config gives for that', () => {
  for (const { seen } of matches()) {
    const wait = seen[2].at - seen[1].at;
    assert.ok(wait >= cfg.interval[0] - 0.1 && wait <= cfg.interval[1] + 0.1, `${wait}`);
  }
});

/** Calm rules round a body of this type and size, without the hazards that it would have: a jet does throw a power-up out. */
function roundABody(type: string, size: number): GameConfig {
  const rules = oneBody(
    {
      ...calm,
      variety: config.variety,
      centralBody: { ...calm.centralBody, solarFlares: undefined, ionJets: undefined },
    },
    type,
  );
  rules.variety = { ...rules.variety, centralBodyRadiusMultiplier: [size, size] };
  return rules;
}

test('left alone it circles the central body, slowly, inside the slingshot zone, whatever the body', () => {
  for (const type of ['terran', 'star', 'blackHole'])
    for (const size of config.variety.centralBodyRadiusMultiplier) {
      const w = match(roundABody(type, size), 3);
      const p = spawnPowerUp(w, kind('crewShare'))!;
      unhurt(w.ships);
      for (let i = 0; i < (cfg.arrivalSeconds + cfg.lifetime - 0.1) / w.dt; i++) {
        park(w);
        w.step();
        const far = w.arena.distance(p, w.centralBody) / w.centralBody.r;
        assert.ok(p.alive && far > 2.5 && far < 4.6, `${far} radii from a ${type} of size ${size}`);
        // Slower than gravity alone would have it, and neither falling nor drifting off.
        const share = speedOf(p) / Math.sqrt(w.GM / w.arena.distance(p, w.centralBody));
        near(share, cfg.orbitSpeedMultiplier, 0.03, 'its share of the speed of an orbit');
      }
    }
});

/** A crew power-up that is only just arriving, touching a ship that is short of crew. */
function arrivingByAShip() {
  const { w, s, p } = handed(kind('crewShare'));
  s.crew = 5;
  p.presence = 0;
  return { w, s };
}

test('a power-up is there at once if the rules give it no time to arrive', () => {
  const w = match(withPowerUps(still, { arrivalSeconds: 0 })),
    p = spawnPowerUp(w)!;
  w.step([]);
  assert.equal(p.presence, 1);
});

test('nobody can take a power-up that is still arriving', () => {
  const { w, s } = arrivingByAShip();
  run(w, cfg.arrivalSeconds - 0.05);
  assert.equal(s.crew, 5);
});

test('a ship that touches a power-up has it once it has arrived, and it is gone', () => {
  const { w, s } = arrivingByAShip();
  run(w, cfg.arrivalSeconds - 0.05);
  run(w, 0.1);
  assert.equal(s.crew, 5 + Math.round(14 * 0.25));
  assert.deepEqual(w.powerUps, []);
});

test('a power-up is said to arrive, and then who took it', () => {
  const { w, s } = arrivingByAShip();
  run(w, cfg.arrivalSeconds + 0.05);
  assert.deepEqual(
    eventsOf(w, 'powerUp').map((e) => [e.phase, 'id' in e && e.id]),
    [
      ['arriving', false],
      ['taken', s.id],
    ],
  );
});

test('when both ships touch it, the nearer has it, whichever player that is', () => {
  for (const nearer of [0, 1]) {
    const { w, p } = handed(kind('damageMultiplier'));
    w.ships.forEach((s, i) => beside(s, p, i === nearer ? -10 : -2, i ? 1 : -1));
    w.step();
    assert.deepEqual(boosted(w), [nearer === 0, nearer === 1]);
  }
});

/** A power-up, all there, `up` from the central body's centre, and two ships at rest far away. */
function floating(up: number, rules: GameConfig = still) {
  const w = match(withPowerUps(rules), 2),
    [s, t] = w.ships;
  const p = put(spawnPowerUp(w, kind('damageMultiplier'))!, 0, up, { presence: 1 });
  park(w);
  return { w, s, t, p };
}

/** How far a power-up moves in one step toward a ship at this gap. */
function drawn(gap: number, setup: (at: ReturnType<typeof floating>) => void = () => {}) {
  const at = floating(700, weightless);
  beside(at.s, at.p, gap, -1);
  setup(at);
  at.w.step();
  return 0 - at.p.x;
}

test('a power-up moves toward a ship that comes near, faster the nearer', () => {
  const { pullRange, pullSpeed } = cfg,
    { dt } = floating(700).w;
  near(drawn(pullRange / 2), pullSpeed * 0.5 * dt, 1e-6, 'at half its range');
  near(drawn(pullRange / 4), pullSpeed * 0.75 * dt, 1e-6, 'at a quarter of it');
});

/** A ship that a power-up doesn't move toward: what makes it so, and the gap between them if that is what does. */
const UNDRAWN: [string, (at: ReturnType<typeof floating>) => void, number?][] = [
  ['a ship out of its range', () => {}, cfg.pullRange + 1],
  ['a ship while it arrives', ({ p }) => (p.presence = 0)],
  ['a wreck', ({ s }) => (s.alive = false)],
  // Which it would give away.
  ['a cloaked ship', ({ s }) => (s.cloak = 5)],
];
for (const [what, how, gap = cfg.pullRange / 2] of UNDRAWN)
  test(`a power-up does not move toward ${what}`, () => assert.equal(drawn(gap, how), 0));

test('a power-up moves past a cloaked ship to one that is in sight', () => {
  assert.ok(
    drawn(cfg.pullRange / 2, ({ s, t, p }) => {
      s.cloak = 5;
      beside(t, p, 150, 1);
    }) < 0,
  );
});

test('with both ships near, it goes to the nearer, whichever player that is', () => {
  for (const nearer of [0, 1]) {
    const { w, p } = floating(700, weightless);
    w.ships.forEach((s, i) => beside(s, p, i === nearer ? 80 : 110, i ? 1 : -1));
    run(w, 2);
    assert.ok(!p.alive);
    assert.deepEqual(boosted(w), [nearer === 0, nearer === 1]);
  }
});

test('a ship that flies past at speed without touching it gets it', () => {
  const { w, s, p } = floating(1000, weightless);
  Object.assign(s, { x: -500, y: p.y + s.r + p.r + 100, vx: 250, vy: 0 });
  run(w, 4);
  assert.ok(!p.alive && s.boost);
});

test('it goes the short way to a ship across the edge of the arena', () => {
  const { w, s, p } = floating(1000, weightless);
  p.x = w.arena.width / 2 - 30;
  Object.assign(s, { x: w.arena.wrapX(p.x + s.r + p.r + 100), y: p.y });
  run(w, 2);
  assert.ok(!p.alive && s.boost);
});

test('however fast the config has it move, it never flies past the ship', () => {
  const { w, s, p } = floating(1000, weightless);
  w.game.powerUps.pullSpeed = 1e6;
  beside(s, p, 100, -1);
  w.step();
  assert.ok(w.arena.distance(s, p) < 1);
});

test('a ship near it takes away nothing of what a jet or a singularity gave it', () => {
  const { w, s, p } = floating(800);
  beside(s, p, cfg.pullRange - 1, -1);
  p.vy = 500;
  w.step();
  near(p.vy, 500, 5, 'what it was given');
});

/** Gives a power-up that is `up` from the middle, straight above it, the speed at which it circles there. */
function intoOrbit(w: Fight, p: PowerUp, up: number): void {
  p.vx = -Math.sqrt(w.GM / up) * cfg.orbitSpeedMultiplier;
}

test('left behind by the ship that drew it, it circles on from where it got to', () => {
  const { w, s, p } = floating(300);
  intoOrbit(w, p, 300);
  for (let i = 0; i < 0.5 / w.dt; i++) {
    beside(s, p, 120, 1);
    w.step();
  }
  park(w);
  const from = w.arena.distance(p, w.centralBody);
  for (let i = 0; i < 10 / w.dt; i++) {
    park(w);
    w.step();
    const now = w.arena.distance(p, w.centralBody);
    assert.ok(p.alive && Math.abs(now - from) < from * 0.05, `${now} from the central body, and it was ${from}`);
  }
});

test('a ship that skims the central body does not draw one down into it', () => {
  // The ship starts a little ahead of it, just above the surface, and goes round.
  const { w, s, p } = floating(160),
    { centralBody: body, arena } = w,
    low = body.r + s.r + 5;
  intoOrbit(w, p, 160);
  for (let i = 0; i < 2 / w.dt && p.alive; i++) {
    arena.placeFrom(s, body, radians(FULL_TURN / 3 + i * w.dt * 3), low);
    Object.assign(s, { vx: 0, vy: 0 });
    w.step();
    assert.ok(arena.distance(p, body) > body.r + p.r, `it touches the body after ${i} steps`);
  }
});

test('one that something threw lower than a ship would draw it is not lifted by one', () => {
  const { w, s, p } = floating(0),
    body = w.centralBody;
  p.y = body.r + p.r + 8;
  beside(s, p, 190, 1);
  w.step();
  assert.ok(w.arena.distance(p, body) < body.r + p.r + 9);
});

test('crew never passes what the ship can hold', () => {
  const { w, s } = handed(kind('crewShare'));
  s.crew = s.crewMax - 1;
  w.step();
  assert.equal(s.crew, s.crewMax);
});

/** What the battery of a ship that has none left has filled up to a second later. */
function refilledInASecond(w: Fight, s: Ship): number {
  s.energy = 0;
  run(w, 1);
  return s.energy;
}

test('a power cell fills the battery, which then refills twice as fast for as long as it says', () => {
  const what = kind('energyShare'),
    { w, s } = handed(what);
  s.energy = 1;
  w.step();
  assert.equal(s.energy, s.cfg.energy.max);
  near(refilledInASecond(w, s), 2 * s.cfg.energy.regenPerSecond, 0.1, 'twice as fast');
  run(w, what.seconds!);
  assert.equal(s.boost, null);
  near(refilledInASecond(w, s), s.cfg.energy.regenPerSecond, 0.1, 'as fast as ever');
});

test('a shield stops damage until it runs out, and never cuts short a longer one', () => {
  const what = kind('shieldSeconds'),
    { w, s } = handed(what);
  w.step();
  w.damageShip(s, 5);
  assert.equal(crewLost(s), 0);
  run(w, what.shieldSeconds! + 0.05);
  w.damageShip(s, 5);
  assert.equal(crewLost(s), 5);
  const other = handed(what);
  other.s.shield = 60;
  other.w.step();
  assert.ok(other.s.shield > 59);
});

test('what a power-up does for a ship lasts for as long as the config gives', () => {
  const lasting = cfg.kinds.filter((k) => k.seconds || k.shieldSeconds);
  assert.ok(lasting.length > 0);
  for (const what of lasting) {
    const { w, s } = handed(what),
      seconds = (what.seconds || what.shieldSeconds)!;
    w.step();
    run(w, seconds - 0.1);
    assert.equal(s.boost?.what, what, `${what.name} still works just before ${seconds} s`);
    assert.equal(s.shield > 0, Boolean(what.shieldSeconds), what.name);
    run(w, 0.2);
    assert.equal(s.boost, null, `${what.name} is over just after ${seconds} s`);
    assert.ok(s.shield <= 0, what.name);
  }
});

/** The enemy's crew lost to one shot of this ability, going off beside it, fired with a power-up's boost or none. */
function crewLostToOneShot(ship: string, slot: Slot, what?: PowerUpKind): number {
  const { w, s, t } = duel(ship, 'bastion_carrier', { rules: weightless });
  ability(s.cfg, slot, 'projectile');
  if (what) boost(s, what);
  Object.assign(s, { x: t.x - 200, y: t.y, angle: radians(0) });
  w.useAbility(s, slot);
  const [p] = w.projectiles;
  if (p.burst) {
    Object.assign(p, { x: t.x - 60, y: t.y });
    burst(w, p);
    p.alive = false;
  }
  run(w, 6);
  return crewLost(t);
}

test('double damage also doubles what a shot does after it: shards, a storm and corrosion', () => {
  const what = kind('damageMultiplier');
  for (const [ship, slot] of [
    ['psion_arbiter', 'secondary'],
    ['shard_lattice', 'primary'],
    ['hex_bloom', 'primary'],
  ] as const) {
    const plain = crewLostToOneShot(ship, slot);
    assert.ok(plain > 0, ship);
    // (A storm's damage a second is counted out in whole crew.)
    const doubled = crewLostToOneShot(ship, slot, what);
    assert.ok(Math.abs(doubled - 2 * plain) <= 1, `${ship}: ${doubled} against ${plain}`);
  }
});

/** The damage of all the shots that one pull of the trigger fires. */
function shotDamage(what?: PowerUpKind): number {
  const { w, s } = duel('red_marlin', 'bastion_carrier', { rules: weightless });
  if (what) boost(s, what, 5);
  w.useAbility(s, 'primary');
  return w.projectiles.reduce((sum, p) => sum + p.damage, 0);
}

/** The enemy's crew lost to a second of a held beam. */
function crewLostToABeam(what?: PowerUpKind): number {
  const { w, s, t } = duel('zealot_lantern', 'bastion_carrier', { rules: weightless });
  if (what) boost(s, what, 5);
  const slot = s.cfg.primary!.type === 'channel' ? 'primary' : 'secondary';
  run(w, 1, [{ [slot]: true }]);
  return crewLost(t);
}

test('double damage doubles shots and held beams', () => {
  const what = kind('damageMultiplier');
  assert.ok(shotDamage() > 0);
  assert.equal(shotDamage(what), 2 * shotDamage());
  assert.ok(crewLostToABeam() > 0);
  const doubled = crewLostToABeam(what);
  assert.ok(Math.abs(doubled - 2 * crewLostToABeam()) <= 1, `${doubled} against ${crewLostToABeam()}`);
});

test('overdrive makes a ship faster and quicker to turn, on top of a buff of its own', () => {
  const what = kind('thrustMultiplier'),
    { w, s } = handed(what);
  w.step();
  Object.assign(s, { x: 0, y: 1200 }); // clear of the slingshot zone
  run(w, 2, [{ thrust: true }]);
  near(speedOf(s), s.cfg.maxSpeed * what.maxSpeedMultiplier!, 1, 'its top speed');
  /** How far it turns in one step. */
  const turned = () => {
    const from = s.angle;
    w.step([{ left: true }]);
    return normAngle(s.angle - from);
  };
  const turnedBoosted = turned();
  const own = { maxSpeedMultiplier: 1.2 } as BuffAbility;
  s.buff = { ab: own, t: 9 };
  run(w, 2, [{ thrust: true }]);
  near(speedOf(s), s.cfg.maxSpeed * what.maxSpeedMultiplier! * 1.2, 1, 'its top speed with the buff');
  s.boost = s.buff = null;
  near(turnedBoosted, turned() * what.turnMultiplier!, 1e-9, 'how far it turned');
});

test('one that touches the central body is gone', () => {
  const w = match(withPowerUps(still)),
    p = spawnPowerUp(w)!;
  w.drainEvents();
  Object.assign(p, { x: w.centralBody.r, y: 0, presence: 1 });
  w.step();
  assert.deepEqual(w.powerUps, []);
  assert.deepEqual(
    eventsOf(w, 'powerUp').map((e) => e.phase),
    ['gone'],
  );
});

test('kinds come as often as their weights say', () => {
  const [a, b, c] = cfg.kinds;
  const w = match(
    withPowerUps(weightless, {
      kinds: [
        { ...a, weight: 3 },
        { ...b, weight: 0 },
        { ...c, weight: 1 },
      ],
    }),
  );
  const rolled = Array.from({ length: 400 }, () => spawnPowerUp(w)!.what.name);
  const share = rolled.filter((n) => n === a.name).length / 400;
  assert.ok(share > 0.68 && share < 0.82, `${share}`);
  assert.ok(!rolled.includes(b.name));
});

test('even a tiny ship gets a crew member from a crate', () => {
  const { w, s } = handed({ ...kind('crewShare'), crewShare: 0.01 });
  s.crew = 3;
  w.step();
  assert.equal(s.crew, 4);
});

test('once a ship is lost, no more come', () => {
  const w = match(withPowerUps(weightless, { firstInterval: [1, 1] }));
  destroy(w, w.ships[1]);
  run(w, 2.4);
  assert.deepEqual(w.powerUps, []);
});

const NONE_TO_GIVE: [string, Partial<GameConfig['powerUps']>][] = [
  ['turned off', { enabled: false }],
  ['with no kinds', { kinds: [] }],
  ['with every kind weighing nothing', { kinds: cfg.kinds.map((k) => ({ ...k, weight: 0 })) }],
];
for (const [when, patch] of NONE_TO_GIVE)
  test(`${when}, no power-ups come`, () => {
    const w = match(withPowerUps(weightless, { firstInterval: [0, 0], ...patch }));
    run(w, 1);
    assert.deepEqual(w.powerUps, []);
  });

/** A match with a power-up in it and another at work on a ship, saved and loaded into a second world. */
function savedAndLoaded() {
  const make = () => match(withPowerUps(game, { firstInterval: [0, 0], arrivalSeconds: 0.5 }), 4);
  const a = make(),
    b = make();
  run(a, 0.3);
  boost(a.ships[1], a.game.powerUps.kinds[1], 3, 8);
  const load = () => {
    sendWorld(a, b);
  };
  load();
  return { a, b, load };
}

test('a world saved with a power-up in it, and one at work on a ship, goes on the same on the other side', () => {
  const { a, b } = savedAndLoaded();
  run(a, 4);
  run(b, 4);
  assert.equal(hashWorld(a), hashWorld(b));
});

test("a loaded power-up is of the kind in the other side's own config", () => {
  const { a, b } = savedAndLoaded();
  assert.equal(
    b.powerUps[0].what,
    b.game.powerUps.kinds.find((k) => k.name === a.powerUps[0].what.name),
  );
});

test('two sides notice when they disagree about how long a power-up has left', () => {
  const { a, b, load } = savedAndLoaded();
  b.powerUps[0].t -= 0.1;
  assert.notEqual(hashWorld(a), hashWorld(b));
  load();
  assert.equal(hashWorld(a), hashWorld(b));
});

test('two sides notice when they disagree about when the next power-up comes', () => {
  const { a, b } = savedAndLoaded();
  assert.equal(hashWorld(a), hashWorld(b));
  b.powerUpTimer += 0.1;
  assert.notEqual(hashWorld(a), hashWorld(b));
});

test('power-ups count towards the most a world may hold', () => {
  const { a } = savedAndLoaded(),
    bodies = a.bodies();
  spawnPowerUp(a);
  assert.equal(a.bodies(), bodies + 1);
});

/** What this world saves, but for its list of power-ups. */
function savedWithoutPowerUps(w: Fight) {
  const { powerUps: _, ...rest } = saveWorld(w) as unknown as Record<string, unknown>;
  return rest;
}

test('a saved world without its list of power-ups is refused', () => {
  const { a, b } = savedAndLoaded();
  const without = savedWithoutPowerUps(a);
  assert.throws(() => loadWorld(b, JSON.parse(JSON.stringify(without))), /without its lists/);
});
