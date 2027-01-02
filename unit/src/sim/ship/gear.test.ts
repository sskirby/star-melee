// What the gauntlet's upgrades build into a ship that changes how it plays (src/sim/ship/gear.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  byId,
  crewLost,
  decoyAt,
  duel,
  eventsOf,
  fieldAt,
  hold,
  put,
  run,
  ships,
  stillShot,
  useAgain,
  weightless,
  withAbility,
  sendWorld,
  stillAsteroid,
} from '../arena.ts';
import { ability, near, readJson } from '../../../support/helpers.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { fromDegrees, normAngle, radians, toDegrees, FULL_TURN } from '../../../../src/maths/angles.ts';
import { courseOf, speedOf } from '../../../../src/sim/space/motion.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { collide } from '../../../../src/sim/encounters/collisions.ts';
import { scorch } from '../../../../src/sim/field/zone.ts';
import { bankCourse } from '../../../../src/sim/ship/gear.ts';
import { layMine } from '../../../../src/sim/abilities/gear.ts';
import { ricochet } from '../../../../src/sim/projectile/bouncing.ts';
import type { Asteroid, Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import type { Ability, FittedShip, Gear, ShipConfig } from '../../../../src/config/types.ts';

const { gauntlet } = loadConfig(readJson);
/** The ship with what these of the shipped upgrades build into it. */
const fitted = (ship: ShipConfig, ...ids: string[]): FittedShip => ({
  ...ship,
  gear: Object.assign({}, ...ids.map(gearOf)) as Gear,
});
const gearOf = (id: string): Gear => gauntlet.upgrades.find((u) => u.id === id)!.fit!;
/** A ship with these upgrades and an enemy 250 to its right, without gravity. */
const pair = (ship: ShipConfig, ids: string[], enemy = 'bastion_carrier') =>
  duel('talon_interceptor', enemy, { aCfg: fitted(ship, ...ids), rules: weightless });
const FIRE = [{ primary: true }],
  SPECIAL = [{ secondary: true }],
  THRUST = [{ thrust: true }];
const BOLT = ability(byId('talon_interceptor'), 'primary', 'projectile');
const RAMMER = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;

/** An asteroid that hangs here and that nothing in a test can break. */
function toughAsteroid(w: Fight, x: number, y: number, r: number): Asteroid {
  const asteroid = stillAsteroid(w, x, y, r);
  asteroid.hp = asteroid.maxHp = 1e6;
  return asteroid;
}

/** How far off the nose each of the next volleys or beams of a ship's main gun goes, in degrees, whatever the ship turns to in between. */
function aims(ship: ShipConfig, ids: string[], n: number): number[] {
  const { w, s, t } = pair(ship, ids);
  put(t, -900, -900);
  return Array.from({ length: n }, () => nextAim(w, s));
}

/** Uses the main gun once more, its nose held 20 degrees round until it is out: how far off the nose it went, in degrees. */
function nextAim(w: Fight, s: Ship): number {
  const nose = fromDegrees(20);
  s.angle = nose;
  w.projectiles = [];
  w.drainEvents();
  useAgain(w, s, 'primary');
  for (let i = 0; s.charging && s.charging.t > 0 && i < 5 / w.dt; i++) {
    s.angle = nose;
    w.step(FIRE);
  }
  w.step([]); // (one that is held goes off as its key is let go)
  const [p] = w.projectiles;
  return toDegrees(normAngle((p ? courseOf(p) : eventsOf(w, 'beam')[0].angle) - nose));
}

test('swinging gun: shots and beams swing to both sides and back in a sine wave, the first one straight ahead', () => {
  const { angle, shots } = gearOf('swing').swing!;
  const wave = Array.from({ length: shots + 2 }, (_, i) => angle * Math.sin((i / shots) * FULL_TURN));
  assert.ok(Math.max(...wave) === angle && Math.min(...wave) < -angle * 0.99);
  const beams = ships
    .filter((s) => s.primary?.type === 'beam' && !s.primary.sweepArc && !s.primary.autoAim)
    .map((s) => s.id);
  assert.ok(
    beams.some((id) => ability(byId(id), 'primary', 'beam').chargeTime),
    'one that charges up too',
  );
  for (const id of ['starwing_brawler', ...beams])
    aims(byId(id), ['swing'], wave.length).forEach((off, i) => near(off, wave[i], 1e-6, `${id}, shot ${i}`));
  assert.ok(aims(byId('starwing_brawler'), [], 5).every((at) => Math.abs(at) < 1e-9));
});

/** How far round each step of a swing of three steps is from the one before. */
const SWING_STEP = gearOf('swing').swing!.angle * Math.SQRT1_2;

test('swinging gun: each volley of a salvo is a step of its own', () => {
  const { w, s, t } = pair(withAbility('variable_kestrel', 'primary', { jitter: 0 }), ['swing']);
  put(t, -900, -900);
  w.useAbility(s, 'primary');
  run(w, 0.5, []);
  const [a, b, c] = w.projectiles.map((p) => toDegrees(courseOf(p)));
  near(a, 0, 1e-6);
  near(b, SWING_STEP, 1e-6);
  near(c, 2 * SWING_STEP * Math.SQRT1_2, 1e-6);
});

test('swinging gun: a volley swings as one', () => {
  const { w, s } = pair(byId('dominion_wedge'), ['swing']),
    plain = pair(byId('dominion_wedge'), []);
  s.gear!.shots = 1;
  w.useAbility(s, 'primary');
  plain.w.useAbility(plain.s, 'primary');
  assert.ok(w.projectiles.length > 1);
  w.projectiles.forEach((p, i) =>
    near(toDegrees(courseOf(p)) - toDegrees(courseOf(plain.w.projectiles[i])), SWING_STEP, 1e-6),
  );
});

/** The way the first beam of a ship with a swinging gun goes, after this many shots. */
function firstBeamAngle(id: string, shots: number) {
  const { w, s } = pair(byId(id), ['swing']);
  s.gear!.shots = shots;
  w.step(FIRE);
  w.step([]);
  return eventsOf(w, 'beam')[0].angle;
}

test('swinging gun: a sweeping beam sweeps a little to one side, and one that aims itself is a little off', () => {
  for (const { id } of ships.filter((s) => s.primary?.type === 'beam' && (s.primary.sweepArc || s.primary.autoAim))) {
    const swung = toDegrees(normAngle(firstBeamAngle(id, 2) - firstBeamAngle(id, 0)));
    near(swung, gearOf('swing').swing!.angle, 1e-6, id);
  }
});

test('swinging gun: a laser for one shot that is off its aim still hits another in its way', () => {
  const { w, s, t } = pair(byId('nova_ascendant'), ['swing']),
    { angle, shots } = gearOf('swing').swing!;
  put(t, s.x - 900, s.y);
  const [, beside] = [0, angle].map((off) =>
    stillShot(w, t, w.arena.pointFrom(s, fromDegrees(off), 200 + off / 10), BOLT),
  );
  w.step([]);
  s.gear!.shots = shots / 4; // the furthest it swings
  w.step(FIRE);
  assert.equal(beside.alive, false);
});

/** A Nova Ascendant with bank shots, the central body 90 to its right, and an enemy and still bolts of the enemy's at these places around it. */
function novaAtBody(enemy: { x: number; y: number }, bolts: { x: number; y: number }[], lasers: Partial<Ability> = {}) {
  const { w, s, t } = pair(withAbility('nova_ascendant', 'primary', lasers), ['bank'], 'dominion_wedge'),
    body = w.centralBody;
  put(s, body.x - body.r - s.r - 90, body.y);
  put(t, s.x + enemy.x, s.y + enemy.y);
  return { w, s, t, bolts: bolts.map(({ x, y }) => stillShot(w, t, { x: s.x + x, y: s.y + y }, BOLT)) };
}

test('bank shot: point-defense lasers that bounce hurt an enemy only once a press', () => {
  const { w, s, t, bolts } = novaAtBody(
    { x: 40, y: 230 },
    Array.from({ length: 8 }, (_, i) => ({ x: 180 + i, y: 0 })),
  );
  w.useAbility(s, 'primary');
  assert.ok(bolts[0].alive, 'inside the central body, where no laser gets to');
  assert.equal(eventsOf(w, 'beam').length, 16);
  assert.equal(crewLost(t), gearOf('bank').bankShot!.damageMultiplier!, 'one laser');
});

test('bank shot: a ship that dodges a laser that bounced is passed by the others of that press', () => {
  const { w, s, t, bolts } = novaAtBody({ x: 0, y: 150 }, [
    { x: 180, y: 0 },
    { x: 0, y: 290 },
  ]);
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 5 };
  w.useAbility(s, 'primary');
  assert.equal(crewLost(t), 0);
  assert.deepEqual(
    bolts.map((b) => b.alive),
    [true, false],
  );
});

test('bank shot: lightning that aims itself and bounces goes on through a shot that it arced to', () => {
  const { w, t, bolts } = novaAtBody(
    { x: 40, y: 300 },
    [
      { x: 160, y: 0 },
      { x: 89, y: 150 },
    ],
    { everyShot: false, chain: { jumps: 2, range: 300 } },
  );
  w.step(FIRE); // (its arcs and its bounce land together, once all are worked out)
  assert.equal(eventsOf(w, 'beam').length, 4, 'the laser, an arc to each bolt and the bounce');
  assert.equal(bolts[1].alive, false);
  assert.equal(crewLost(t), gearOf('bank').bankShot!.damageMultiplier!, 'one laser');
});

test('swinging gun: the special does not swing', () => {
  const { w, s } = pair(byId('talon_interceptor'), ['swing']);
  s.gear!.shots = 2;
  w.useAbility(s, 'secondary');
  near(courseOf(w.projectiles[0]), 0, 1e-9);
  assert.equal(s.gear!.shots, 2);
});

/** The ship shoots at an asteroid to its right, with the enemy out of its line, up and to the left of the asteroid. Returns the crew it lost. */
function offTheAsteroid(ship: ShipConfig, ids: string[], { cloak = false, behind = false } = {}): number {
  const { w, s, t } = pair(ship, ids, 'kharr_raptor');
  const asteroid = toughAsteroid(w, 300, 400, 40);
  put(t, behind ? 420 : 160, behind ? 400 : 600, { cloak: cloak ? 99 : 0 });
  hold(w, 1.5, FIRE, s, t, asteroid);
  return crewLost(t);
}

test('bank shot: shots and beams bounce off an asteroid and turn on the enemy', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark', 'concord_explorer', 'chrome_raider']) {
    // a bolt, a beam, a held one and a shell that blows up
    assert.equal(offTheAsteroid(byId(ship), []), 0, ship);
    assert.ok(offTheAsteroid(byId(ship), ['bank']) > 0, ship);
  }
});

/** A shot has just bounced off an asteroid 300 to the right of its ship, with the enemy further down, at this x and velocity. */
function bouncedAt(ship: string, { x = -100, vx = 0, vy = 0 }: { x?: number; vx?: number; vy?: number } = {}) {
  const { w, s, t, asteroid } = atAsteroid(byId(ship), ['bank'], x, 700, { x: 300, y: 400, r: 30 });
  Object.assign(t, { vx, vy });
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles,
    { damage, mult } = shot;
  Object.assign(shot, { x: asteroid.x - asteroid.r - shot.r, y: asteroid.y });
  ricochet(w, shot, asteroid);
  return { w, s, t, asteroid, shot, damage, mult };
}

for (const [way, v] of Object.entries({ right: { vx: 200 }, up: { vy: 300 }, left: { vx: -200 } })) {
  test(`bank shot: a shot that bounces is led, so that it meets an enemy that flies on ${way}`, () => {
    const { w, t, shot } = bouncedAt('talon_interceptor', v);
    run(w, 1.5);
    assert.ok(!shot.alive);
    assert.ok(crewLost(t) > 0);
  });
}

test('bank shot: seen from an enemy that flies away, a shot that has bounced comes straight at it', () => {
  const { w, t, shot } = bouncedAt('talon_interceptor', { vx: -180, vy: 180 });
  const course = courseOf({ vx: shot.vx - t.vx, vy: shot.vy - t.vy });
  near(normAngle(course - w.arena.bearing(shot, t)), 0, 1e-6);
});

test('bank shot: a shot is led less at an enemy that a tear of its ship slows', () => {
  const { w, s, t, asteroid, shot } = bouncedAt('talon_interceptor', { vx: 300 }),
    speed = speedOf(shot);
  const at = { x: asteroid.x - asteroid.r - shot.r - 1, y: asteroid.y },
    pace = 0.35;
  fieldAt(w, s, t, 'tear', { radius: 5000, pace });
  const course = bankCourse(w, s, at, asteroid, speed)!;
  t.vx *= pace;
  w.zones.length = 0;
  assert.equal(course, bankCourse(w, s, at, asteroid, speed));
});

test('bank shot: a shot goes to where the enemy is now if the asteroid is in the way of where it will be', () => {
  const { w, t, shot } = bouncedAt('talon_interceptor', { x: 100, vx: 900 });
  near(normAngle(courseOf(shot) - w.arena.bearing(shot, t)), 0, 1e-9);
});

for (const [what, ship] of [
  ['a bolt', 'talon_interceptor'],
  ['a shell that blows up', 'chrome_raider'],
]) {
  test(`bank shot: ${what} hits harder once it has bounced, and no harder yet after its second bounce`, () => {
    const { w, asteroid, shot, damage, mult } = bouncedAt(ship),
      { damageMultiplier } = gearOf('bank').bankShot!;
    const harder = [damage * damageMultiplier!, mult * damageMultiplier!];
    assert.deepEqual([shot.damage, shot.mult], harder);
    ricochet(w, shot, asteroid);
    assert.deepEqual([shot.damage, shot.mult], harder);
  });
}

test('bank shot: without a damageMultiplier, as in tweaks from before it, a shot that has bounced hits as hard as before', () => {
  const { w, s, asteroid } = atAsteroid(byId('talon_interceptor'), ['bank'], 100, 700);
  s.cfg = { ...s.cfg, gear: { bankShot: { bounces: 2 } } };
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles,
    { damage } = shot;
  ricochet(w, shot, asteroid);
  assert.equal(shot.damage, damage);
});

test('bank shot: lightning hurts an enemy that it arcs to from the asteroid as much as one that it bounces to', () => {
  const lost = (y: number) => {
    const { w, s, t, asteroid } = atAsteroid(byId('psion_arbiter'), ['bank'], 150, y);
    put(s, -200, 600);
    put(asteroid, 200, 600);
    w.step(FIRE);
    return crewLost(t);
  };
  assert.ok(lost(850) > 0);
  assert.equal(lost(850), lost(900), 'within reach of the arc, and beyond');
});

test('bank shot: a beam that drains energy drains more once it has bounced', () => {
  const drained = (...ids: string[]) => {
    const { w, s, t } = pair(byId('tomb_scythe'), ids),
      ab = ability(s.cfg, 'primary', 'beam');
    if (ids.length) {
      put(s, -300, 0);
      put(t, -300, 200);
    }
    w.fireBeam(s, ab, s.angle);
    return t.cfg.energy.max - t.energy;
  };
  assert.ok(drained() > 0);
  assert.equal(drained('bank'), drained() * gearOf('bank').bankShot!.damageMultiplier!);
});

/** The ship faces the central body, and the enemy is below, off its line, where only a bounce off the body gets to. */
function atTheBody(s: Ship, t: Ship) {
  put(s, -400, 0);
  put(t, -300, 300);
}

test('bank shot: a beam hits harder once it has bounced', () => {
  const { w, s, t } = pair(byId('ragnarok_ark'), ['bank']);
  atTheBody(s, t);
  w.step(FIRE);
  assert.equal(crewLost(t), ability(s.cfg, 'primary', 'beam').damage * gearOf('bank').bankShot!.damageMultiplier!);
});

test('bank shot: nothing turns on an enemy that is cloaked, or behind the asteroid', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark', 'concord_explorer']) {
    assert.equal(offTheAsteroid(byId(ship), ['bank'], { cloak: true }), 0);
    assert.equal(offTheAsteroid(byId(ship), ['bank'], { behind: true }), 0);
  }
});

test('bank shot: a shot bounces twice, off the central body too, and then no more', () => {
  const { w, s, t } = pair(byId('talon_interceptor'), ['bank']);
  put(t, -2000, -900);
  put(s, -400, 0);
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  assert.equal(p.banks, 2);
  run(w, 0.4);
  assert.deepEqual([p.alive, p.vx < 0, p.banks as number], [true, true, 1]);
  assert.equal(p.ability, s.cfg.primary);
  put(p, -w.centralBody.r - 20, 0, { vx: 800, banks: 0 }); // at the body again, with no bounce left
  run(w, 0.1);
  assert.ok(!p.alive);
});

test('bank shot: mines, storms, gravity wells and bombs that appear at the enemy do not bank', () => {
  for (const id of ['mine_layer', 'psion_arbiter', 'singularity_frigate', 'ragnarok_ark']) {
    const { w, s } = pair(byId(id), ['bank']);
    w.useAbility(s, 'secondary');
    assert.equal(w.projectiles[0].banks, undefined, id);
  }
});

test("mine layer: using any ship's special leaves a mine behind it, not more often than it may", () => {
  for (const { id } of ships) {
    const { w, s } = pair(byId(id), ['mines']);
    const mines = () => w.projectiles.filter((p) => p.look === 'mine' && !p.ability);
    const { x } = s;
    w.step(SPECIAL);
    w.step([]);
    assert.equal(mines().length, 1, id);
    assert.ok(mines()[0].x < x - s.r, `${id}: behind where it was`);
    w.step(SPECIAL);
    assert.equal(mines().length, 1, id);
  }
});

/** Holds the special down for a while with the battery kept full: how many shots came into the world meanwhile. */
function laidWhileHeld(w: Fight, s: Ship, seconds: number): number {
  const { nextId } = w;
  const seen = new Set<number>();
  for (let i = 0; i < seconds / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    w.step(SPECIAL);
    for (const p of w.projectiles) if (p.id >= nextId) seen.add(p.id);
  }
  return seen.size;
}

test('mine layer: a special that is held lays one every so often', () => {
  const { w, s, t } = pair(byId('grid_lightjet'), ['mines']);
  t.y = -900;
  const laid = laidWhileHeld(w, s, 4.5);
  assert.equal(laid, 1 + Math.floor(4.5 / gearOf('mines').mineLayer!.every));
});

test('mine layer: the mine hangs there and goes off under an enemy, but not under its own ship', () => {
  const { w, s, t } = pair(byId('tomb_scythe'), ['mines'], 'kharr_raptor');
  put(t, 2000, -900);
  w.step(SPECIAL);
  const [mine] = w.projectiles,
    { x, y } = mine;
  run(w, 2);
  assert.ok(mine.alive);
  assert.deepEqual([mine.x, mine.y], [x, y]);
  put(t, x - 60, y);
  run(w, 0.1);
  assert.ok(!mine.alive);
  assert.equal(crewLost(t), gearOf('mines').mineLayer!.damage);
  assert.equal(crewLost(s), 0);
});

test('hot exhaust: the engine leaves fire, but only while it thrusts', () => {
  const { w, t } = pair(byId('talon_interceptor'), ['exhaust']);
  t.y = -900;
  run(w, 0.5);
  assert.equal(w.zones.length, 0, 'not without thrust');
  run(w, 1, THRUST);
  assert.ok(w.zones.length >= 9 && w.zones.every((z) => z.look === 'fire'));
});

/** A ship has just burnt its engine for a second, with the enemy far off. */
function exhaustTrail() {
  const fight = pair(byId('talon_interceptor'), ['exhaust']);
  fight.t.y = -900;
  run(fight.w, 0.5);
  run(fight.w, 1, THRUST);
  return fight;
}

test('hot exhaust: the fire burns whoever stays in it about three times a second, but not the ship that left it', () => {
  const { w, s, t } = exhaustTrail(),
    [z] = w.zones;
  put(t, z.x, z.y);
  s.y = -900;
  hold(w, 0.5, [], t);
  assert.equal(crewLost(t), 2);
  assert.equal(crewLost(s), 0);
});

test('hot exhaust: the fire goes out', () => {
  const { w } = exhaustTrail();
  run(w, 2.5);
  assert.equal(w.zones.length, 0);
});

test('hot exhaust: a shield keeps the fire out', () => {
  const { w, t } = pair(byId('talon_interceptor'), ['exhaust']);
  run(w, 0.3, THRUST);
  const [z] = w.zones;
  put(t, z.x, z.y, { shield: 9 });
  run(w, 0.3);
  assert.equal(crewLost(t), 0);
});

/** The first ship flies into the second at 300, its nose `off` degrees from the way it goes. Returns the crew each lost. */
function crash(off: number, ids: string[], cfg = byId('scrap_krusha')): [number, number] {
  const { w, s, t } = pair(cfg, ids);
  s.vx = 300;
  s.angle = fromDegrees(off);
  run(w, 1);
  return [crewLost(s), crewLost(t)];
}

test("battering ram: a ship hit with the nose is hurt more, and the ram's ship not at all", () => {
  const [mine, theirs] = crash(0, []);
  assert.ok(mine > 0);
  assert.deepEqual(crash(0, ['ram']), [0, theirs + gearOf('ram').ram!.damage]);
  assert.deepEqual(crash(40, ['ram']), [0, theirs + gearOf('ram').ram!.damage]);
});

test('battering ram: a side or the tail is hurt as ever', () => {
  for (const off of [60, 90, 180, -60]) assert.deepEqual(crash(off, ['ram']), crash(off, []), `${off}°`);
});

test('battering ram: asteroids do no harm to the nose, and as much as ever to the rest', () => {
  const lost = (off: number, ...ids: string[]) => {
    const { w, s, t } = pair(byId('scrap_krusha'), ids);
    t.y = -900;
    const asteroid = stillAsteroid(w, 200, 400, 40);
    s.vx = 400;
    s.angle = fromDegrees(off);
    run(w, 0.8);
    return [crewLost(s), asteroid.maxHp - asteroid.hp];
  };
  const [hurt, chipped] = lost(0);
  assert.ok(hurt > 0);
  const [none, broken] = lost(0, 'ram');
  assert.equal(none, 0);
  assert.ok(broken > chipped);
  assert.deepEqual(lost(90, 'ram'), lost(90));
});

test('battering ram: the central body hurts a nose all the same', () => {
  const { w, s, t } = pair(byId('scrap_krusha'), ['ram']);
  t.x = 2000;
  put(s, -600, 0, { vx: 400 });
  run(w, 1.5);
  assert.ok(crewLost(s) > 0);
});

/** A ship with these upgrades uses its buff and flies into the enemy: the crew the enemy lost, and whether the buff is still on. */
function flyInBuffed(cfg: ShipConfig, ...ids: string[]) {
  const { w, s, t } = pair(cfg, ids);
  s.x = -100;
  w.useAbility(s, 'secondary');
  s.vx = 300;
  run(w, 1);
  return [crewLost(t), !!s.buff] as const;
}

test("battering ram: it adds to the damage of a ship's own ramming buff", () => {
  const [plain] = flyInBuffed(RAMMER);
  assert.deepEqual(flyInBuffed(RAMMER, 'ram'), [plain + gearOf('ram').ram!.damage, false]);
});

test('battering ram: it leaves other buffs on', () => {
  const other = withAbility(RAMMER.id, 'secondary', { ramDamage: 0, duration: 9 });
  assert.equal(flyInBuffed(other, 'ram')[1], true);
});

test('a fight with every one of them comes out the same from a saved world', () => {
  const { w } = pair(byId('talon_interceptor'), ['swing', 'bank', 'mines', 'exhaust', 'ram']);
  const keys = [{ thrust: true, primary: true, secondary: true, left: true }];
  run(w, 1.5, keys);
  const copy = new Fight(
    w.game,
    w.ships.map((s) => s.cfg),
    { seed: 2 },
  );
  sendWorld(w, copy);
  for (const x of [w, copy]) run(x, 1.5, keys);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.deepEqual(copy.ships[0].gear, w.ships[0].gear);
});

/** The ship flies nowhere, with an asteroid 200 ahead of it and the enemy at (x, y). */
function atAsteroid(ship: ShipConfig, ids: string[], x: number, y: number, where = { x: 200, y: 400, r: 30 }) {
  const { w, s, t } = pair(ship, ids);
  const asteroid = toughAsteroid(w, where.x, where.y, where.r);
  put(t, x, y);
  return { w, s, t, asteroid };
}

test("bank shot: a shot that has bounced doesn't hurt the ship that fired it", () => {
  for (const [ship, x] of [
    ['starwing_brawler', 500],
    ['starwing_brawler', -500],
    ['torch_corvette', -500],
  ] as const) {
    // hidden behind the asteroid, or behind the ship
    const { w, s, t, asteroid } = atAsteroid(byId(ship), ['bank'], x, 400);
    hold(w, 2, ship === 'torch_corvette' ? SPECIAL : FIRE, s, t, asteroid);
    assert.equal(crewLost(s), 0, `${ship}, the enemy at ${x}`);
  }
});

test('bank shot: what goes through asteroids still does, and a bomb made to break them does that', () => {
  const lost = (ship: string, slot: 'primary' | 'secondary', ...ids: string[]) => {
    const { w, s, t, asteroid } = atAsteroid(byId(ship), ids, 350, 400);
    w.useAbility(s, slot);
    hold(w, 1, [], s, t);
    return [crewLost(t), asteroid.alive] as const;
  };
  for (const [ship, slot] of [
    ['teardrop_probe', 'primary'],
    ['formic_breaker', 'secondary'],
  ] as const) {
    const plain = lost(ship, slot);
    assert.ok(plain[0] > 0, ship);
    assert.deepEqual(lost(ship, slot, 'bank'), plain, ship);
  }
});

test('bank shot: a needle that goes through asteroids does bounce off the central body', () => {
  const { w, s, t } = pair(byId('teardrop_probe'), ['bank']);
  atTheBody(s, t);
  w.useAbility(s, 'primary');
  hold(w, 1.5, [], s, t);
  assert.ok(crewLost(t) > 0);
});

/** A ship's circling knife has just run into an asteroid, on its way round the ship. */
function knifeAtAsteroid() {
  const { w, s, t } = pair(byId('polite_disagreement'), ['bank']);
  put(t, 2000, -900);
  w.useAbility(s, 'primary');
  w.step([]);
  const [knife] = w.projectiles;
  const asteroid = toughAsteroid(w, knife.x, knife.y, 15);
  run(w, 0.2);
  return { w, s, knife, asteroid };
}

test('bank shot: a knife that still circles its ship does not bounce off an asteroid', () => {
  const { knife, asteroid } = knifeAtAsteroid();
  assert.ok(!knife.alive);
  assert.equal(asteroid.maxHp - asteroid.hp, knife.damage);
});

test('bank shot: a thrown knife bounces off an asteroid, and strikes for no longer than before', () => {
  const { w, s, asteroid } = knifeAtAsteroid();
  useAgain(w, s, 'primary');
  const strike = w.projectiles[0];
  strike.launched = true;
  strike.age = strike.lifetime - 1;
  const { age } = strike;
  ricochet(w, strike, asteroid);
  assert.deepEqual([strike.banks, strike.age], [1, age]);
});

test('bank shot: any other shot has all its time again', () => {
  const { w, s, asteroid } = atAsteroid(byId('talon_interceptor'), ['bank'], 100, 700);
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  p.age = p.lifetime * 0.9;
  ricochet(w, p, asteroid);
  assert.equal(p.age, 0);
});

test('bank shot: shots and beams turn on a decoy that looks nearer than the ship', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark']) {
    const { w, s, t } = pair(byId(ship), ['bank'], 'red_marlin'),
      beam = s.cfg.primary!.type === 'beam';
    const asteroid = toughAsteroid(w, 200, 400, 30);
    put(t, 100, 800);
    w.useAbility(t, 'secondary');
    const [decoy] = w.drones;
    Object.assign(decoy, { x: 100, y: 250, crew: 99 });
    hold(w, beam ? w.dt : 0.6, FIRE, s, t, asteroid, decoy); // (one beam destroys it, and the next would be for the ship)
    assert.ok(beam ? !decoy.alive : decoy.crew < 99, `${ship}: the decoy is hit`);
    assert.equal(crewLost(t), 0);
  }
});

test('bank shot: beams bounce off the central body too, but once', () => {
  const beams = (place: (w: Fight) => void) => {
    const { w, s, t } = pair(byId('ragnarok_ark'), ['bank']);
    atTheBody(s, t);
    place(w);
    w.step(FIRE);
    return { bounced: eventsOf(w, 'beam').filter((e) => e.arc).length, lost: crewLost(t) };
  };
  const off = beams(() => {});
  assert.equal(off.bounced, 1);
  assert.ok(off.lost > 0);
  // An asteroid on the way from the body to the enemy: that is where it ends.
  const twice = beams((w) => toughAsteroid(w, (-w.centralBody.r - 300) / 2, 150, 30));
  assert.deepEqual(twice, { bounced: 1, lost: 0 });
});

test('bank shot: an instant beam says it ended on an asteroid unless it bounces off there', () => {
  const { w, s, t } = pair(byId('ragnarok_ark'), ['bank']);
  put(s, 500, 800);
  const first = toughAsteroid(w, 750, 800, 40),
    second = toughAsteroid(w, 660, 990, 40);
  /** Fires with the enemy there: the asteroid that each beam says it ended on. */
  const endsWithEnemyAt = (x: number, y: number) => {
    put(t, x, y);
    w.drainEvents();
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    return eventsOf(w, 'beam').map((e) => e.on?.id);
  };
  assert.deepEqual(endsWithEnemyAt(600, 1200), [undefined, second.id], 'off the first onto the second');
  assert.deepEqual(endsWithEnemyAt(1200, 800), [first.id], 'the enemy is behind it');
});

/** A held beam that has burned for a second off the central body, at an enemy it can only reach that way, with the crew the enemy had. */
function banked(gear: Parameters<typeof pair>[1] = ['bank']) {
  const { w, s, t } = pair(byId('zealot_lantern'), gear, 'dominion_wedge');
  put(s, -300, 0);
  put(t, -300, 300);
  hold(w, 1, SPECIAL, s, t);
  return { w, s, t, lost: crewLost(t) };
}

test('bank shot: a held beam burns harder after its bounce', () => {
  const { s, lost } = banked(),
    { damagePerSecond } = ability(s.cfg, 'secondary', 'channel'),
    { damageMultiplier } = gearOf('bank').bankShot!;
  assert.ok(
    lost >= (damagePerSecond - 1) * damageMultiplier! && lost <= damagePerSecond * damageMultiplier!,
    `lost ${lost}`,
  );
});

test('bank shot: a held beam that meets the central body bounces off it at the enemy', () => {
  const { w, s, t } = banked();
  const nose = -300 + s.r + s.channelLength; // where it meets the central body
  const meets = { x: nose, y: 0 };
  near(nose, -w.centralBody.r, 1, 'where it meets the central body');
  near(s.channelBounce!.angle, w.arena.bearing(meets, t), 0.02, 'the way it bounces');
  near(s.channelBounce!.length, w.arena.distance(meets, t) - t.r, 1, 'how far it goes on');
  assert.deepEqual([s.channelOn, s.channelBounce!.on], [null, t.id]);
});

// So that it is drawn smoothly in between.
test('bank shot: a held beam keeps the same bounce from step to step', () => {
  const { w, s, t } = banked(),
    bounce = s.channelBounce;
  hold(w, 0.05, SPECIAL, s, t);
  assert.equal(s.channelBounce, bounce);
});

/** The same beam let go and pressed again. */
function pressedAgain() {
  const one = banked(),
    { w, s, t } = one,
    bounce = s.channelBounce;
  run(w, 0.1);
  hold(w, 1 / 60, SPECIAL, s, t);
  return { ...one, bounce };
}

test('bank shot: a held beam let go and pressed again bounces afresh', () => {
  const { s, bounce } = pressedAgain();
  assert.ok(s.channelBounce && s.channelBounce !== bounce);
});

test('bank shot: a held beam that no longer meets anything has no bounce', () => {
  const { w, s, t } = pressedAgain();
  s.angle = radians(Math.PI);
  hold(w, 0.05, SPECIAL, s, t);
  assert.equal(s.channelBounce, null);
});

test('a held beam does not bounce without bank shot', () => {
  const { s, t } = banked([]);
  assert.deepEqual([s.channelBounce, crewLost(t)], [null, 0]);
});

test('bank shot: a beam that goes through the enemy and bounces hits it once', () => {
  const lost = (...ids: string[]) => {
    const { w, s, t } = pair(byId('fold_navigator'), ids);
    put(s, -500, 0);
    put(t, -300, 0);
    w.step(FIRE);
    return crewLost(t);
  };
  assert.ok(lost() > 0);
  assert.equal(lost('bank'), lost());
});

test('bank shot: a sweeping beam goes on bouncing off an asteroid for as long as it is on it', () => {
  const { w, s, t, asteroid } = atAsteroid(byId('umbral_weaver'), ['bank'], 150, 750, { x: 200, y: 400, r: 60 });
  hold(w, w.dt, FIRE, s, t, asteroid);
  hold(w, 2 - w.dt, [], s, t, asteroid);
  const bounced = eventsOf(w, 'beam').filter((e) => e.arc).length;
  assert.ok(bounced > 5, `${bounced}`);
});

test('mine layer: with no room for a mine at the central body, none is laid, and none is lost', () => {
  const { w, s, t } = pair(byId('tomb_scythe'), ['mines']);
  put(t, 2000, -900);
  put(s, w.centralBody.r + s.r + 5, 0, { angle: fromDegrees(0) });
  layMine(w, s);
  assert.deepEqual([w.projectiles.length, s.gear!.mine], [0, 0]);
  s.x += 100;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
});

test('mine layer: an asteroid that hits a mine sets it off, which hurts the asteroid but not the ship that laid it', () => {
  const { w, s, t } = pair(byId('tomb_scythe'), ['mines'], 'kharr_raptor'),
    { damage } = gearOf('mines').mineLayer!;
  w.step([{ secondary: true }]);
  const [mine] = w.projectiles,
    asteroid = stillAsteroid(w, mine.x, mine.y + 40 + mine.r + 5, 40),
    hp = 50;
  asteroid.hp = hp;
  hold(w, 1, [{}], s, t, asteroid);
  assert.ok(mine.alive, 'only near it');
  w.arena.place(asteroid, mine.x, mine.y + 40 + mine.r - 2);
  mine.age = 0;
  w.step([{}]);
  assert.ok(mine.alive, 'not before it is armed');
  mine.age = 1;
  w.step([{}]);
  const blasts = eventsOf(w, 'explosion').filter((e) => e.what === 'mine');
  assert.deepEqual([mine.alive, blasts.length, asteroid.hp, crewLost(s)], [false, 1, hp - damage, 0]);
});

/** A ship's armed mine with an asteroid right on it, and both ships far off. Nothing has collided yet. */
function asteroidOnMine() {
  const { w, s, t } = pair(byId('tomb_scythe'), ['mines'], 'kharr_raptor');
  w.step([{ secondary: true }]);
  const [mine] = w.projectiles,
    asteroid = stillAsteroid(w, mine.x, mine.y, 20);
  w.ships.forEach((ship, i) => w.arena.place(ship, i ? 2300 : -2300, 1250));
  mine.age = 1;
  return { w, s, t, mine, asteroid };
}

for (const [whose, side, armed] of [
  ["its own ship's claw does not set a mine off", 0, true],
  ["an enemy's claw sets a mine off", 1, false],
] as const)
  test(`mine layer: an asteroid in ${whose}`, () => {
    const { w, s, t, mine, asteroid } = asteroidOnMine();
    asteroid.carried = { by: -1, side: [s, t][side].side } as typeof asteroid.carried;
    collide(w);
    assert.equal(mine.alive, armed);
  });

/** Whether the asteroid on a mine sets it off, after `change`. */
function setsOff(change: (w: Fight, mine: Projectile, asteroid: Asteroid) => void): boolean {
  const { w, mine, asteroid } = asteroidOnMine();
  change(w, mine, asteroid);
  collide(w);
  return !mine.alive;
}

test('mines: an asteroid on one that a ship laid sets it off', () =>
  assert.equal(
    setsOff(() => {}),
    true,
  ));

const DUDS: [string, Parameters<typeof setsOff>[0]][] = [
  [
    'an asteroid that is still growing in does not set one off',
    (_, __, asteroid) => {
      asteroid.presence = 0.5;
    },
  ],
  [
    'no asteroid sets one off once the fight is decided',
    (w) => {
      w.endTimer = 1;
    },
  ],
  [
    'an asteroid does not set off a mine that flies through asteroids',
    (_, mine) => {
      mine.piercesRocks = true;
    },
  ],
  [
    'an asteroid does not set off a mine that still circles its ship',
    (_, mine) => {
      mine.orbit = { radius: 90, degPerSecond: 90, strikeRange: 0, strikeTime: 1 } as unknown as Projectile['orbit'];
      mine.launched = false;
    },
  ],
];
for (const [what, change] of DUDS) test(`mines: ${what}`, () => assert.equal(setsOff(change), false));

test('mine layer: a mine can be shot down', () => {
  const { w, s, t } = pair(byId('tomb_scythe'), ['mines'], 'ragnarok_ark');
  layMine(w, s);
  const [mine] = w.projectiles;
  s.y = -900;
  put(t, mine.x - 300, mine.y, { angle: fromDegrees(0) });
  run(w, 1, [{}, { primary: true }]);
  assert.ok(!mine.alive);
  assert.equal(crewLost(t), 0);
});

test('hot exhaust: bits of fire come so far apart, and each burns a drone once', () => {
  const { w, s, t } = pair(byId('talon_interceptor'), ['exhaust']);
  put(t, 2000, -900);
  run(w, 1, THRUST);
  const { every, damage } = gearOf('exhaust').hotExhaust!;
  assert.equal(w.zones.length, Math.ceil(1 / every - 1e-6));
  const [z] = w.zones,
    crew = 50;
  const d = decoyAt(w, t, z, crew);
  for (let i = 0; i < 20; i++) scorch(w, z);
  assert.equal(crew - d.crew, damage);
  assert.ok(s.alive);
});

test('hot exhaust: a light wall laid with the fire hurts as much as without it', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = pair(byId('grid_lightjet'), ids, 'kharr_raptor');
    put(t, 0, -900);
    run(w, 1.5, [{ thrust: true, secondary: true }]);
    const wall = w.walls.at(-4)!;
    put(t, wall.x, wall.y - 60, { vy: 300 });
    run(w, 0.5);
    return crewLost(t);
  };
  assert.ok(lost() >= 3);
  assert.ok(lost('exhaust') > lost());
});

test("battering ram: the other player's keeps their nose from harm as well", () => {
  const { w, s, t } = duel(RAMMER.id, 'talon_interceptor', {
    bCfg: fitted(byId('talon_interceptor'), 'ram'),
    rules: weightless,
  });
  w.useAbility(s, 'secondary');
  t.vx = -250;
  t.angle = fromDegrees(180);
  run(w, 1.5);
  assert.ok(!s.buff, 'it hit');
  assert.equal(crewLost(t), 0);
});

test("battering ram: not even another ship's ramming hurts the nose, but it does the side", () => {
  const lost = (off: number) => {
    const { w, s, t } = pair(byId('talon_interceptor'), ['ram'], RAMMER.id);
    w.useAbility(t, 'secondary');
    s.vx = 250;
    s.angle = fromDegrees(off);
    run(w, 1.5);
    assert.ok(!t.buff, 'it hit');
    return crewLost(s);
  };
  assert.equal(lost(0), 0);
  assert.ok(lost(90) > 0);
});

test('bank shot: a bomb that has bounced spares its own ship in the blast too', () => {
  const lost = (asteroidX: number) => {
    const { w, s, t, asteroid } = atAsteroid(byId('nova_ascendant'), ['bank'], -500, 400, {
      x: asteroidX,
      y: 400,
      r: 30,
    });
    w.useAbility(s, 'secondary');
    hold(w, 5, [], s, t, asteroid);
    assert.ok(eventsOf(w, 'explosion').length, 'it went off');
    return crewLost(s);
  };
  for (const x of [200, 300, 400, 500]) assert.equal(lost(x), 0, `the asteroid at ${x}`);
});

test('bank shot: a chain beam hits a ship with its arc or its bounce, not both', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = atAsteroid(byId('psion_arbiter'), ids, 120, 530);
    w.step(FIRE);
    return crewLost(t);
  };
  assert.ok(lost() > 0);
  assert.equal(
    lost('bank'),
    lost() * gearOf('bank').bankShot!.damageMultiplier!,
    'only once, and as hard as anything that has bounced',
  );
});
