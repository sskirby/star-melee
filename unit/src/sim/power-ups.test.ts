// Power-ups (src/sim/power-ups.ts): when and where they come, who gets them, what they do, and that the
// computer pilot goes for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, type SimEvent } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ability } from '../../support/helpers.ts';
import { normAngle, radians, FULL_TURN } from '../../../src/maths/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { spawnPowerUp } from '../../../src/sim/power-ups.ts';
import { burst } from '../../../src/sim/projectiles.ts';
import { byId, calm, config, duel, game, oneBody, run, still, weightless } from './arena.ts';
import type { BuffAbility, GameConfig, PowerUpKind } from '../../../src/config/types.ts';
import { speedOf } from '../../../src/sim/motion.ts';

/** `rules` with power-ups on. */
const withPowerUps = (rules: GameConfig, patch: Partial<GameConfig['powerUps']> = {}): GameConfig => ({ ...rules, powerUps: { ...config.powerUps, ...patch } });
const cfg = config.powerUps;
/** The shipped kind that has this effect. */
const kind = (effect: keyof PowerUpKind): PowerUpKind => cfg.kinds.find((k) => k[effect])!;

/** Two ships with nothing pulling at them, and a power-up of this kind, all there, touching the first. */
function handed(what: PowerUpKind, a = 'red_marlin') {
  const { w, s, t } = duel(a, 'bastion_carrier', { rules: weightless });
  const p = spawnPowerUp(w, what)!;
  p.presence = 1;
  Object.assign(p, { x: s.x + s.r + p.r - 1, y: s.y, vx: 0, vy: 0 });
  return { w, s, t, p };
}

/** Seventy seconds of 25 matches with ships that stay put: what was seen of the power-ups in each. Flown once, as it takes a while. */
let watched: ReturnType<typeof watchPowerUps>[] | undefined;
const matches = () => (watched ??= Array.from({ length: 25 }, (_, i) => watchPowerUps(i + 1)));
function watchPowerUps(seed: number) {
  const w = new World(withPowerUps(still), [byId('red_marlin'), byId('bastion_carrier')], { seed });
  const hold = w.ships.map((s) => ({ x: s.x, y: s.y }));
  const seen: { phase: string; at: number }[] = [], arrivals: { radii: number; a: number; b: number }[] = [];
  let arrived: number | null = null, most = 0;
  while (w.time < 70) {
    w.step();
    w.ships.forEach((s, i) => Object.assign(s, hold[i], { vx: 0, vy: 0 }));
    most = Math.max(most, w.powerUps.length);
    for (const e of w.drainEvents()) if (e.type === 'powerUp') {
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
  for (const { arrived } of matches()) assert.ok(arrived >= cfg.firstInterval[0] && arrived <= cfg.firstInterval[1] + 0.1, `${arrived}`);
});

test('a power-up comes near the central body', () => {
  for (const { radii } of matches().flatMap((m) => m.arrivals)) assert.ok(radii > cfg.orbitRadii[0] - 0.1 && radii < cfg.orbitRadii[1] + 0.1, `${radii} radii out`);
});

test('a power-up comes about as far from both ships', () => {
  for (const { a, b } of matches().flatMap((m) => m.arrivals)) assert.ok(Math.abs(a - b) < 60, `${a} from one and ${b} from the other`);
});

test('a power-up stays as long as the config says, and another comes after it', () => {
  for (const { seen } of matches()) {
    assert.deepEqual(seen.slice(0, 3).map((e) => e.phase), ['arriving', 'gone', 'arriving']);
    assert.ok(Math.abs(seen[1].at - seen[0].at - cfg.arrivalSeconds - cfg.lifetime) < 0.1);
  }
});

test('the next power-up comes after the wait the config gives for that', () => {
  for (const { seen } of matches()) {
    const wait = seen[2].at - seen[1].at;
    assert.ok(wait >= cfg.interval[0] - 0.1 && wait <= cfg.interval[1] + 0.1, `${wait}`);
  }
});

test('left alone it circles the central body, slowly, inside the slingshot zone, whatever the body', () => {
  for (const type of ['terran', 'star', 'blackHole']) for (const size of config.variety.centralBodyRadiusMultiplier) {
    // (Its hazards are left out: a jet does throw it out.)
    const rules = oneBody({ ...calm, variety: config.variety, centralBody: { ...calm.centralBody, solarFlares: undefined, ionJets: undefined } }, type);
    rules.variety = { ...rules.variety, centralBodyRadiusMultiplier: [size, size] };
    const w = new World(rules, [byId('red_marlin'), byId('bastion_carrier')], { seed: 3 });
    const p = spawnPowerUp(w, kind('crewShare'))!;
    w.ships.forEach((s) => { s.invuln = 99; });
    for (let i = 0; i < (cfg.arrivalSeconds + cfg.lifetime - 0.1) / w.dt; i++) {
      w.ships.forEach((s, n) => Object.assign(s, { x: n ? 1500 : -1500, y: 1000, vx: 0, vy: 0 }));
      w.step();
      const far = w.arena.distance(p, w.centralBody) / w.centralBody.r;
      assert.ok(p.alive && far > 2.5 && far < 4.6, `${far} radii from a ${type} of size ${size}`);
      // Slower than gravity alone would have it, and neither falling nor drifting off.
      const share = speedOf(p) / Math.sqrt(w.GM / w.arena.distance(p, w.centralBody));
      assert.ok(Math.abs(share - cfg.orbitSpeedMultiplier) < 0.03, `${share} of the speed of an orbit`);
    }
  }
});

/** A crew power-up that is only just arriving, touching a ship that is short of crew, and the power-up events seen as time goes on. */
function arrivingByAShip() {
  const { w, s, p } = handed(kind('crewShare'));
  s.crew = 5;
  p.presence = 0;
  const events: SimEvent[] = [];
  const go = (seconds: number) => { run(w, seconds); events.push(...w.drainEvents().filter((e) => e.type === 'powerUp')); };
  return { w, s, events, go };
}

test('a power-up is there at once if the rules give it no time to arrive', () => {
  const w = new World(withPowerUps(still, { arrivalSeconds: 0 }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 }), p = spawnPowerUp(w)!;
  w.step([]);
  assert.equal(p.presence, 1);
});

test('nobody can take a power-up that is still arriving', () => {
  const { s, go } = arrivingByAShip();
  go(cfg.arrivalSeconds - 0.05);
  assert.equal(s.crew, 5);
});

test('a ship that touches a power-up has it once it has arrived, and it is gone', () => {
  const { w, s, go } = arrivingByAShip();
  go(cfg.arrivalSeconds - 0.05);
  go(0.1);
  assert.equal(s.crew, 5 + Math.round(14 * 0.25));
  assert.deepEqual(w.powerUps, []);
});

test('a power-up is said to arrive, and then who took it', () => {
  const { s, events, go } = arrivingByAShip();
  go(cfg.arrivalSeconds + 0.05);
  assert.deepEqual(events.map((e) => e.type === 'powerUp' && [e.phase, 'id' in e && e.id]), [['arriving', false], ['taken', s.id]]);
});

test('when both ships touch it, the nearer has it, whichever player that is', () => {
  for (const nearer of [0, 1]) {
    const { w, p } = handed(kind('damageMultiplier'));
    w.ships.forEach((s, i) => Object.assign(s, { x: p.x + (i ? 1 : -1) * (s.r + p.r - (i === nearer ? 10 : 2)), y: p.y }));
    w.step();
    assert.deepEqual(w.ships.map((s) => !!s.boost), [nearer === 0, nearer === 1]);
  }
});

/** A power-up, all there, `up` from the central body's centre, and two ships at rest far away. */
function floating(up: number, rules: GameConfig = still) {
  const w = new World(withPowerUps(rules), [byId('red_marlin'), byId('bastion_carrier')], { seed: 2 }), [s, t] = w.ships;
  const p = spawnPowerUp(w, kind('damageMultiplier'))!;
  Object.assign(p, { x: 0, y: up, vx: 0, vy: 0, presence: 1 });
  Object.assign(s, { x: -1500, y: 1000, vx: 0, vy: 0 });
  Object.assign(t, { x: 1500, y: 1000, vx: 0, vy: 0 });
  /** Put a ship so that there is this gap between it and the power-up, on its left (-1) or right (1). */
  const beside = (ship: typeof s, gap: number, side: 1 | -1) => { Object.assign(ship, { x: p.x + side * (ship.r + p.r + gap), y: p.y }); };
  return { w, s, t, p, beside };
}

/** How far a power-up moves in one step toward a ship at this gap. */
function drawn(gap: number, setup: (at: ReturnType<typeof floating>) => void = () => {}) {
  const at = floating(700, weightless);
  at.beside(at.s, gap, -1);
  setup(at);
  at.w.step();
  return 0 - at.p.x;
}

test('a power-up moves toward a ship that comes near, faster the nearer', () => {
  const { pullRange, pullSpeed } = cfg, { dt } = floating(700).w;
  assert.ok(Math.abs(drawn(pullRange / 2) - pullSpeed * 0.5 * dt) < 1e-6);
  assert.ok(Math.abs(drawn(pullRange / 4) - pullSpeed * 0.75 * dt) < 1e-6);
});

/** A ship that a power-up doesn't move toward. */
const UNDRAWN: [string, () => number][] = [
  ['a ship out of its range', () => drawn(cfg.pullRange + 1)],
  ['a ship while it arrives', () => drawn(cfg.pullRange / 2, ({ p }) => { p.presence = 0; })],
  ['a wreck', () => drawn(cfg.pullRange / 2, ({ s }) => { s.alive = false; })],
  // Which it would give away.
  ['a cloaked ship', () => drawn(cfg.pullRange / 2, ({ s }) => { s.cloak = 5; })],
];
for (const [what, moved] of UNDRAWN) test(`a power-up does not move toward ${what}`, () => assert.equal(moved(), 0));

test('a power-up moves past a cloaked ship to one that is in sight', () => {
  assert.ok(drawn(cfg.pullRange / 2, ({ s, t, beside }) => { s.cloak = 5; beside(t, 150, 1); }) < 0);
});

test('with both ships near, it goes to the nearer, whichever player that is', () => {
  for (const nearer of [0, 1]) {
    const { w, p, beside } = floating(700, weightless);
    w.ships.forEach((s, i) => beside(s, i === nearer ? 80 : 110, i ? 1 : -1));
    run(w, 2);
    assert.ok(!p.alive);
    assert.deepEqual(w.ships.map((s) => !!s.boost), [nearer === 0, nearer === 1]);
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
  const { w, s, p, beside } = floating(1000, weightless);
  w.game.powerUps.pullSpeed = 1e6;
  beside(s, 100, -1);
  w.step();
  assert.ok(w.arena.distance(s, p) < 1);
});

test('a ship near it takes away nothing of what a jet or a singularity gave it', () => {
  const { w, s, p, beside } = floating(800);
  beside(s, cfg.pullRange - 1, -1);
  p.vy = 500;
  w.step();
  assert.ok(Math.abs(p.vy - 500) < 5, `${p.vy}`);
});

test('left behind by the ship that drew it, it circles on from where it got to', () => {
  const { w, s, p, beside } = floating(300);
  p.vx = -Math.sqrt(w.GM / 300) * cfg.orbitSpeedMultiplier; // on its orbit
  for (let i = 0; i < 0.5 / w.dt; i++) { beside(s, 120, 1); Object.assign(s, { vx: 0, vy: 0 }); w.step(); }
  Object.assign(s, { x: -1500, y: 1000 });
  const from = w.arena.distance(p, w.centralBody);
  for (let i = 0; i < 10 / w.dt; i++) {
    for (const ship of w.ships) Object.assign(ship, { x: ship === s ? -1500 : 1500, y: 1000, vx: 0, vy: 0 });
    w.step();
    const now = w.arena.distance(p, w.centralBody);
    assert.ok(p.alive && Math.abs(now - from) < from * 0.05, `${now} from the central body, and it was ${from}`);
  }
});

test('a ship that skims the central body does not draw one down into it', () => {
  // The ship starts a little ahead of it, just above the surface, and goes round.
  const { w, s, p } = floating(160), { centralBody: body, arena } = w, low = body.r + s.r + 5;
  p.vx = -Math.sqrt(w.GM / 160) * cfg.orbitSpeedMultiplier;
  for (let i = 0; i < 2 / w.dt && p.alive; i++) {
    arena.placeFrom(s, body, radians(FULL_TURN / 3 + i * w.dt * 3), low);
    Object.assign(s, { vx: 0, vy: 0 });
    w.step();
    assert.ok(arena.distance(p, body) > body.r + p.r, `it touches the body after ${i} steps`);
  }
});

test('one that something threw lower than a ship would draw it is not lifted by one', () => {
  const { w, s, p, beside } = floating(0), body = w.centralBody;
  p.y = body.r + p.r + 8;
  beside(s, 190, 1);
  w.step();
  assert.ok(w.arena.distance(p, body) < body.r + p.r + 9);
});

test('crew never passes what the ship can hold', () => {
  const { w, s } = handed(kind('crewShare'));
  s.crew = s.crewMax - 1;
  w.step();
  assert.equal(s.crew, s.crewMax);
});

test('a power cell fills the battery, which then refills twice as fast for as long as it says', () => {
  const what = kind('energyShare'), { w, s } = handed(what);
  s.energy = 1;
  w.step();
  assert.equal(s.energy, s.cfg.energy.max);
  s.energy = 0;
  run(w, 1);
  assert.ok(Math.abs(s.energy - 2 * s.cfg.energy.regenPerSecond) < 0.1, `${s.energy}`);
  run(w, what.seconds!);
  assert.equal(s.boost, null);
  s.energy = 0;
  run(w, 1);
  assert.ok(Math.abs(s.energy - s.cfg.energy.regenPerSecond) < 0.1, `${s.energy}`);
});

test('a shield stops damage until it runs out, and never cuts short a longer one', () => {
  const what = kind('shieldSeconds'), { w, s } = handed(what), full = s.crew;
  w.step();
  w.damageShip(s, 5);
  assert.equal(s.crew, full);
  run(w, what.shieldSeconds! + 0.05);
  w.damageShip(s, 5);
  assert.equal(s.crew, full - 5);
  const other = handed(what);
  other.s.shield = 60;
  other.w.step();
  assert.ok(other.s.shield > 59);
});

test('what a power-up does for a ship lasts for as long as the config gives', () => {
  const lasting = cfg.kinds.filter((k) => k.seconds || k.shieldSeconds);
  assert.ok(lasting.length > 0);
  for (const what of lasting) {
    const { w, s } = handed(what), seconds = (what.seconds || what.shieldSeconds)!;
    w.step();
    run(w, seconds - 0.1);
    assert.equal(s.boost?.what, what, `${what.name} still works just before ${seconds} s`);
    assert.equal(s.shield > 0, Boolean(what.shieldSeconds), what.name);
    run(w, 0.2);
    assert.equal(s.boost, null, `${what.name} is over just after ${seconds} s`);
    assert.ok(s.shield <= 0, what.name);
  }
});

test('double damage also doubles what a shot does after it: shards, a storm and corrosion', () => {
  const what = kind('damageMultiplier');
  /** The enemy's crew lost to one shot of this ability, going off beside it. */
  const lost = (ship: string, slot: 'primary' | 'secondary', boosted: boolean) => {
    const { w, s, t } = duel(ship, 'bastion_carrier', { rules: weightless });
    ability(s.cfg, slot, 'projectile');
    if (boosted) s.boost = { what, t: 9, duration: 9 };
    Object.assign(s, { x: t.x - 200, y: t.y, angle: radians(0) });
    w.useAbility(s, slot);
    const [p] = w.projectiles;
    if (p.burst) { Object.assign(p, { x: t.x - 60, y: t.y }); burst(w, p); p.alive = false; }
    run(w, 6);
    return t.crewMax - t.crew;
  };
  for (const [ship, slot] of [['psion_arbiter', 'secondary'], ['shard_lattice', 'primary'], ['hex_bloom', 'primary']] as const) {
    const plain = lost(ship, slot, false);
    assert.ok(plain > 0, ship);
    // (A storm's damage a second is counted out in whole crew.)
    const boosted = lost(ship, slot, true);
    assert.ok(Math.abs(boosted - 2 * plain) <= 1, `${ship}: ${boosted} against ${plain}`);
  }
});

test('double damage doubles shots and held beams', () => {
  const what = kind('damageMultiplier');
  const fired = (boosted: boolean) => {
    const { w, s } = duel('red_marlin', 'bastion_carrier', { rules: weightless });
    if (boosted) s.boost = { what, t: 5, duration: 5 };
    w.useAbility(s, 'primary');
    return w.projectiles.reduce((sum, p) => sum + p.damage, 0);
  };
  assert.ok(fired(false) > 0);
  assert.equal(fired(true), 2 * fired(false));
  const burnt = (boosted: boolean) => {
    const { w, s, t } = duel('zealot_lantern', 'bastion_carrier', { rules: weightless });
    if (boosted) s.boost = { what, t: 5, duration: 5 };
    const slot = s.cfg.primary!.type === 'channel' ? 'primary' : 'secondary';
    run(w, 1, [{ [slot]: true }]);
    return t.crewMax - t.crew;
  };
  assert.ok(burnt(false) > 0);
  assert.ok(Math.abs(burnt(true) - 2 * burnt(false)) <= 1, `${burnt(true)} against ${burnt(false)}`);
});

test('overdrive makes a ship faster and quicker to turn, on top of a buff of its own', () => {
  const what = kind('thrustMultiplier'), { w, s } = handed(what);
  w.step();
  Object.assign(s, { x: 0, y: 1200 }); // clear of the slingshot zone
  run(w, 2, [{ thrust: true }]);
  assert.ok(Math.abs(speedOf(s) - s.cfg.maxSpeed * what.maxSpeedMultiplier!) < 1);
  /** How far it turns in one step. */
  const turned = () => { const from = s.angle; w.step([{ left: true }]); return normAngle(s.angle - from); };
  const boosted = turned();
  const own = { maxSpeedMultiplier: 1.2 } as BuffAbility;
  s.buff = { ab: own, t: 9 };
  run(w, 2, [{ thrust: true }]);
  assert.ok(Math.abs(speedOf(s) - s.cfg.maxSpeed * what.maxSpeedMultiplier! * 1.2) < 1);
  s.boost = s.buff = null;
  assert.ok(Math.abs(boosted - turned() * what.turnMultiplier!) < 1e-9);
});

test('one that touches the central body is gone', () => {
  const w = new World(withPowerUps(still), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 }), p = spawnPowerUp(w)!;
  w.drainEvents();
  Object.assign(p, { x: w.centralBody.r, y: 0, presence: 1 });
  w.step();
  assert.deepEqual(w.powerUps, []);
  assert.deepEqual(w.drainEvents().flatMap((e) => (e.type === 'powerUp' ? [e.phase] : [])), ['gone']);
});

test('kinds come as often as their weights say, and even a tiny ship gets a crew member from a crate', () => {
  const [a, b, c] = cfg.kinds;
  const w = new World(withPowerUps(weightless, { kinds: [{ ...a, weight: 3 }, { ...b, weight: 0 }, { ...c, weight: 1 }] }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 });
  const rolled = Array.from({ length: 400 }, () => spawnPowerUp(w)!.what.name);
  const share = rolled.filter((n) => n === a.name).length / 400;
  assert.ok(share > 0.68 && share < 0.82, `${share}`);
  assert.ok(!rolled.includes(b.name));
  const { w: w2, s } = handed({ ...kind('crewShare'), crewShare: 0.01 });
  s.crew = 3;
  w2.step();
  assert.equal(s.crew, 4);
});

test('once a ship is lost, no more come', () => {
  const w = new World(withPowerUps(weightless, { firstInterval: [1, 1] }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  run(w, 2.4);
  assert.deepEqual(w.powerUps, []);
});

test('turned off, or with no kind to give, none come', () => {
  for (const patch of [{ enabled: false }, { kinds: [] }, { kinds: cfg.kinds.map((k) => ({ ...k, weight: 0 })) }]) {
    const w = new World(withPowerUps(weightless, { firstInterval: [0, 0], ...patch }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 });
    run(w, 1);
    assert.deepEqual(w.powerUps, []);
  }
});

/** A match with a power-up in it and another at work on a ship, saved and loaded into a second world. */
function savedAndLoaded() {
  const make = () => new World(withPowerUps(game, { firstInterval: [0, 0], arrivalSeconds: 0.5 }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 4 });
  const a = make(), b = make();
  run(a, 0.3);
  a.ships[1].boost = { what: a.game.powerUps.kinds[1], t: 3, duration: 8 };
  const load = () => { loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a)))); };
  load();
  return { a, b, load };
}

test('a world saved with a power-up in it, and one at work on a ship, goes on the same on the other side', () => {
  const { a, b } = savedAndLoaded();
  for (let i = 0; i < 4 / a.dt; i++) { a.step(); b.step(); }
  assert.equal(hashWorld(a), hashWorld(b));
});

test('a loaded power-up is of the kind in the other side\'s own config', () => {
  const { a, b } = savedAndLoaded();
  assert.equal(b.powerUps[0].what, b.game.powerUps.kinds.find((k) => k.name === a.powerUps[0].what.name));
});

test('two sides notice when they disagree about how long a power-up has left, or when the next comes', () => {
  const { a, b, load } = savedAndLoaded();
  b.powerUps[0].t -= 0.1;
  assert.notEqual(hashWorld(a), hashWorld(b));
  load();
  assert.equal(hashWorld(a), hashWorld(b));
  b.powerUpTimer += 0.1;
  assert.notEqual(hashWorld(a), hashWorld(b));
});

test('power-ups count towards the most a world may hold', () => {
  const { a } = savedAndLoaded(), bodies = a.bodies();
  spawnPowerUp(a);
  assert.equal(a.bodies(), bodies + 1);
});

test('a saved world without its list of power-ups is refused', () => {
  const { a, b } = savedAndLoaded();
  const { powerUps: _, ...without } = saveWorld(a) as unknown as Record<string, unknown>;
  assert.throws(() => loadWorld(b, JSON.parse(JSON.stringify(without))), /without its lists/);
});

/** The pilot at rest beside the central body, facing up, with the enemy far off to its left and a power-up 250 to its right: what it presses. */
function pilotBy(what: PowerUpKind, setup: (w: World) => void = () => {}) {
  const w = new World(withPowerUps(weightless), [byId('red_marlin'), byId('bastion_carrier')], { seed: 2 }), [s, t] = w.ships;
  Object.assign(s, { x: 0, y: 700, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  Object.assign(t, { x: -1200, y: 700, vx: 0, vy: 0 });
  const p = spawnPowerUp(w, what)!;
  Object.assign(p, { x: 250, y: 700, vx: 0, vy: 0, presence: 1 });
  setup(w);
  return new AIPilot(w, s).think();
}
const damageBoost = kind('damageMultiplier'), energy: PowerUpKind = { ...kind('energyShare'), seconds: undefined }, crew = kind('crewShare');
const charge = (w: World) => { const ab = ability(byId('dawnstar_battleship'), 'secondary', 'beam'); w.ships[0].charging = { ab, slot: 'secondary', t: 0.5 }; };
const sweep = (w: World) => { charge(w); w.ships[0].sweep = { ab: w.ships[0].charging!.ab, t: 0, hit: new Set(), mult: 1 }; w.ships[0].charging = null; };
const lanceLeft = (t: number) => (w: World) => { const ab = ability(byId('veiled_crescent'), 'primary', 'beam'); w.ships[0].charging = { ab, slot: 'primary', t }; };
const enemyAt = (x: number) => (w: World) => { w.ships[1].x = -500; w.powerUps[0].x = x; };
const low = (vy: number) => (w: World) => { Object.assign(w.ships[0], { y: 300, vy }); w.powerUps[0].y = 300; };
// The nose is between the two: the power-up is to its right, the enemy to its left.
const race = (x: number, y: number) => ({ ships: [s, t], powerUps: [p] }: World) => { s.angle = radians(0.15); p.x = 700; Object.assign(t, { x, y }); };

/** What the pilot does, and whether it then turns right, to the power-up (or else left, to the enemy). */
const FETCHES: [string, PowerUpKind, ((w: World) => void) | undefined, boolean][] = [
  ['turns to a power-up it can use, not to the enemy', damageBoost, undefined, true],
  ['does not leave a fight at close range for a power-up', damageBoost, enemyAt(500), false],
  ['takes a power-up at hand even in a fight at close range', damageBoost, enemyAt(80), true],
  // A beam goes where the nose points.
  ['does not turn to a power-up while it charges a beam', damageBoost, charge, false],
  ['does not turn to a power-up while it charges a lance', damageBoost, lanceLeft(0.2), false],
  ['turns to a power-up while it holds a charged lance, which can wait', damageBoost, lanceLeft(0), true],
  ['does not turn to a power-up while it sweeps a beam', damageBoost, sweep, false],
  ['leaves energy alone with a full battery', energy, undefined, false],
  ['fetches energy with an empty battery', energy, (w) => { w.ships[0].energy = 0; }, true],
  ['leaves crew alone with a full ship', crew, undefined, false],
  ['fetches crew for a ship short of them', crew, (w) => { w.ships[0].crew = 4; }, true],
  ['leaves a power-up that will be gone', damageBoost, (w) => { w.powerUps[0].t = 0.2; }, false],
  ['fetches a power-up low over the central body', damageBoost, low(0), true],
  ['races the enemy for a power-up that the enemy is far from', damageBoost, race(1400, 1120), true],
  ['leaves a power-up that the enemy is beside, and sure to have first', damageBoost, race(650, 900), false],
  ['does not wait beside a power-up that is still arriving', damageBoost, (w) => { w.powerUps[0].presence = 0; }, false],
];
for (const [what, gift, setup, fetches] of FETCHES) {
  test(`the computer pilot ${what}`, () => assert.equal(pilotBy(gift, setup)[fetches ? 'right' : 'left'], true));
}

test('the computer pilot leaves a power-up when it is about to fall into the central body', () => {
  assert.equal(pilotBy(damageBoost, low(-200)).right, false);
});

test('computer pilots take most of their power-ups on purpose, and seldom fall in doing it', () => {
  let taken = 0, fell = 0;
  const rules = withPowerUps(game, { interval: cfg.firstInterval }); // more of them than the game has, to have enough to count
  for (let seed = 1; seed <= 24; seed++) {
    const w = new World(rules, [byId('red_marlin'), byId('tomb_scythe')], { seed });
    const pilots = w.ships.map((s) => new AIPilot(w, s));
    while (!w.over && w.time < 60) {
      w.step(pilots.map((p) => p.update()));
      for (const e of w.drainEvents()) if (e.type === 'powerUp' && e.phase === 'taken') taken++;
    }
    fell += w.ships.filter((s) => s.crashedInto?.what === 'centralBody').length;
  }
  assert.ok(taken >= 15, `${taken} taken`);
  assert.ok(fell <= 3, `${fell} fell`);
});
