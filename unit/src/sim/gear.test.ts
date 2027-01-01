// What the gauntlet's upgrades build into a ship that changes how it plays (src/sim/gear.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel, hold, run, ships, weightless, withAbility } from './arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { fromDegrees, normAngle, radians, toDegrees, FULL_TURN } from '../../../src/maths/angles.ts';
import { courseOf, speedOf } from '../../../src/sim/motion.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World, type Drone } from '../../../src/sim/sim.ts';
import { collide } from '../../../src/sim/collisions.ts';
import { scorch } from '../../../src/sim/fields.ts';
import { bankCourse, layMine } from '../../../src/sim/gear.ts';
import { ricochet, spawnProjectile } from '../../../src/sim/projectiles.ts';
import type { Asteroid, Projectile, SimEvent } from '../../../src/sim/entities.ts';
import type { Ability, FittedShip, Gear, ShipConfig } from '../../../src/config/types.ts';

const { gauntlet } = loadConfig(readJson);
/** The ship with what these of the shipped upgrades build into it. */
const fitted = (ship: ShipConfig | string, ...ids: string[]): FittedShip => ({
  ...(typeof ship === 'string' ? byId(ship) : ship),
  gear: Object.assign({}, ...ids.map(gearOf)) as Gear,
});
const gearOf = (id: string): Gear => gauntlet.upgrades.find((u) => u.id === id)!.fit!;
/** A ship with these upgrades and an enemy 250 to its right, without gravity. */
const pair = (ship: ShipConfig | string, ids: string[], foe = 'bastion_carrier') =>
  duel('talon_interceptor', foe, { aCfg: fitted(ship, ...ids), rules: weightless });
const FIRE = [{ primary: true }],
  SPECIAL = [{ secondary: true }],
  THRUST = [{ thrust: true }];
const at = (x: number, y: number, r: number) => ({ x, y, r, vx: 0, vy: 0 });

/** How far off the nose each of the next volleys or beams of a ship's main gun goes, in degrees, whatever the ship turns to in between. */
function aims(ship: ShipConfig | string, ids: string[], n: number): number[] {
  const { w, s, t } = pair(ship, ids);
  t.x = -900;
  t.y = -900;
  return Array.from({ length: n }, () => {
    s.angle = fromDegrees(20);
    s.energy = s.cfg.energy.max;
    s.cd.primary = 0;
    w.projectiles = [];
    w.drainEvents();
    w.useAbility(s, 'primary');
    for (let i = 0; s.charging && s.charging.t > 0 && i < 5 / w.dt; i++) {
      s.angle = fromDegrees(20);
      w.step(FIRE);
    }
    w.step([]); // (one that is held goes off as its key is let go)
    const [p] = w.projectiles,
      beam = w.drainEvents().find((e) => e.type === 'beam');
    return toDegrees(normAngle((p ? courseOf(p) : (beam as { angle: number }).angle) - fromDegrees(20)));
  });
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
    aims(id, ['swing'], wave.length).forEach((at, i) =>
      assert.ok(Math.abs(at - wave[i]) < 1e-6, `${id}, shot ${i}: ${at}, not ${wave[i]}`),
    );
  assert.ok(aims('starwing_brawler', [], 5).every((at) => Math.abs(at) < 1e-9));
});

test('swinging gun: a volley swings as one, and each volley of a burst is a step of its own', () => {
  const angles = (ship: string, ...ids: string[]) => {
    const { w, s, t } = pair(withAbility(ship, 'primary', { jitter: 0 }), ids);
    t.x = -900;
    t.y = -900;
    w.useAbility(s, 'primary');
    for (let i = 0; i < 0.5 / w.dt; i++) w.step([]);
    return w.projectiles.map((p) => toDegrees(courseOf(p)));
  };
  const step = gearOf('swing').swing!.angle * Math.SQRT1_2;
  const [a, b, c] = angles('variable_kestrel', 'swing');
  for (const [got, want] of [
    [a, 0],
    [b, step],
    [c, 2 * step * Math.SQRT1_2],
  ])
    assert.ok(Math.abs(got - want) < 1e-6, `${got}, not ${want}`);

  const { w, s } = pair('dominion_wedge', ['swing']),
    plain = pair('dominion_wedge', []);
  s.gear!.shots = 1;
  w.useAbility(s, 'primary');
  plain.w.useAbility(plain.s, 'primary');
  assert.ok(w.projectiles.length > 1);
  w.projectiles.forEach((p, i) =>
    assert.ok(Math.abs(toDegrees(courseOf(p)) - toDegrees(courseOf(plain.w.projectiles[i])) - step) < 1e-6),
  );
});

test('swinging gun: a sweeping beam sweeps a little to one side, and one that aims itself is a little off', () => {
  for (const { id } of ships.filter((s) => s.primary?.type === 'beam' && (s.primary.sweepArc || s.primary.autoAim))) {
    const first = (shots: number) => {
      const { w, s } = pair(id, ['swing']);
      s.gear!.shots = shots;
      w.step(FIRE);
      w.step([]);
      return (w.drainEvents().find((e) => e.type === 'beam') as { angle: number }).angle;
    };
    assert.ok(Math.abs(toDegrees(normAngle(first(2) - first(0))) - gearOf('swing').swing!.angle) < 1e-6, id);
  }
});

test('swinging gun: a laser for one shot that is off its aim still hits another in its way', () => {
  const { w, s, t } = pair('nova_ascendant', ['swing']),
    { angle, shots } = gearOf('swing').swing!;
  Object.assign(t, { x: s.x - 900, y: s.y });
  for (const off of [0, angle])
    spawnProjectile(w, t, {
      ...w.arena.pointFrom(s, fromDegrees(off), 200 + off / 10),
      angle: fromDegrees(0),
      speed: 0,
      ab: ability(byId('talon_interceptor'), 'primary', 'projectile'),
    });
  for (const p of w.projectiles) Object.assign(p, { vx: 0, vy: 0 });
  const [, beside] = w.projectiles;
  w.step([]);
  s.gear!.shots = shots / 4; // the furthest it swings
  w.step(FIRE);
  assert.equal(beside.alive, false);
});

/** A Nova Ascendant with bank shots, the central body 90 to its right, and an enemy and still bolts of the enemy's at these places around it. */
function novaAtBody(enemy: { x: number; y: number }, bolts: { x: number; y: number }[], lasers: Partial<Ability> = {}) {
  const { w, s, t } = pair(withAbility('nova_ascendant', 'primary', lasers), ['bank'], 'dominion_wedge'),
    body = w.centralBody;
  Object.assign(s, { x: body.x - body.r - s.r - 90, y: body.y });
  Object.assign(t, { x: s.x + enemy.x, y: s.y + enemy.y });
  for (const { x, y } of bolts)
    spawnProjectile(w, t, {
      x: s.x + x,
      y: s.y + y,
      angle: fromDegrees(0),
      speed: 0,
      ab: ability(byId('talon_interceptor'), 'primary', 'projectile'),
    });
  for (const p of w.projectiles) Object.assign(p, { vx: 0, vy: 0 });
  return { w, s, t, bolts: [...w.projectiles] };
}

test('bank shot: point-defense lasers that bounce hurt an enemy only once a press', () => {
  const { w, s, t, bolts } = novaAtBody(
    { x: 40, y: 230 },
    Array.from({ length: 8 }, (_, i) => ({ x: 180 + i, y: 0 })),
  );
  w.useAbility(s, 'primary');
  assert.ok(bolts[0].alive, 'inside the central body, where no laser gets to');
  assert.equal(w.drainEvents().filter((e) => e.type === 'beam').length, 16);
  assert.equal(t.crew, t.cfg.crew - gearOf('bank').bankShot!.damageMultiplier!, 'one laser');
});

test('bank shot: a ship that dodges a laser that bounced is passed by the others of that press', () => {
  const { w, s, t, bolts } = novaAtBody({ x: 0, y: 150 }, [
    { x: 180, y: 0 },
    { x: 0, y: 290 },
  ]);
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 5 };
  w.useAbility(s, 'primary');
  assert.equal(t.crew, t.cfg.crew);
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
  assert.equal(
    w.drainEvents().filter((e) => e.type === 'beam').length,
    4,
    'the laser, an arc to each bolt and the bounce',
  );
  assert.equal(bolts[1].alive, false);
  assert.equal(t.crew, t.cfg.crew - gearOf('bank').bankShot!.damageMultiplier!, 'one laser');
});

test('swinging gun: the special does not swing', () => {
  const { w, s } = pair('talon_interceptor', ['swing']);
  s.gear!.shots = 2;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(courseOf(w.projectiles[0])) < 1e-9);
  assert.equal(s.gear!.shots, 2);
});

/** The ship shoots at a rock to its right, with the enemy out of its line, up and to the left of the rock. Returns the crew it lost. */
function offTheRock(ship: ShipConfig | string, ids: string[], { cloak = false, behind = false } = {}): number {
  const { w, s, t } = pair(ship, ids, 'kharr_raptor');
  const rock = w.spawnAsteroid(at(300, 400, 40));
  rock.hp = 1e6;
  t.x = behind ? 420 : 160;
  t.y = behind ? 400 : 600;
  t.cloak = cloak ? 99 : 0;
  const { crew } = t;
  hold(w, 1.5, FIRE, s, t, rock);
  return crew - t.crew;
}

test('bank shot: shots and beams bounce off a rock and turn on the enemy', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark', 'concord_explorer', 'chrome_raider']) {
    // a bolt, a beam, a held one and a shell that blows up
    assert.equal(offTheRock(ship, []), 0, ship);
    assert.ok(offTheRock(ship, ['bank']) > 0, ship);
  }
});

/** A shot has just bounced off a rock 300 to the right of its ship, with the enemy further down, at this x and velocity. */
function bouncedAt(ship: string, { x = -100, vx = 0, vy = 0 }: { x?: number; vx?: number; vy?: number } = {}) {
  const { w, s, t, rock } = atRock(ship, ['bank'], x, 700, { x: 300, y: 400, r: 30 });
  Object.assign(t, { vx, vy });
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles,
    { damage, mult } = shot;
  Object.assign(shot, { x: rock.x - rock.r - shot.r, y: rock.y });
  ricochet(w, shot, rock);
  return { w, s, t, rock, shot, damage, mult };
}

for (const [way, v] of Object.entries({ right: { vx: 200 }, up: { vy: 300 }, left: { vx: -200 } })) {
  test(`bank shot: a shot that bounces is led, so that it meets an enemy that flies on ${way}`, () => {
    const { w, t, shot } = bouncedAt('talon_interceptor', v),
      { crew } = t;
    run(w, 1.5);
    assert.ok(!shot.alive);
    assert.ok(t.crew < crew);
  });
}

test('bank shot: seen from an enemy that flies away, a shot that has bounced comes straight at it', () => {
  const { w, t, shot } = bouncedAt('talon_interceptor', { vx: -180, vy: 180 });
  const course = courseOf({ vx: shot.vx - t.vx, vy: shot.vy - t.vy });
  assert.ok(Math.abs(normAngle(course - w.arena.bearing(shot, t))) < 1e-6);
});

test('bank shot: a shot is led less at an enemy that a tear of its ship slows', () => {
  const { w, s, t, rock, shot } = bouncedAt('talon_interceptor', { vx: 300 }),
    speed = speedOf(shot);
  const at = { x: rock.x - rock.r - shot.r - 1, y: rock.y },
    pace = 0.35;
  w.zones.push({
    id: w.nextId++,
    kind: 'zone',
    owner: s,
    x: t.x,
    y: t.y,
    vx: 0,
    vy: 0,
    look: 'tear',
    radius: 5000,
    dps: 0,
    damage: 0,
    shredsShots: false,
    t: 9,
    duration: 9,
    acc: {},
    hit: {},
    color: '#fff',
    alive: true,
    pace,
  });
  const course = bankCourse(w, s, at, rock, speed)!;
  t.vx *= pace;
  w.zones.length = 0;
  assert.equal(course, bankCourse(w, s, at, rock, speed));
});

test('bank shot: a shot goes to where the enemy is now if the rock is in the way of where it will be', () => {
  const { w, t, shot } = bouncedAt('talon_interceptor', { x: 100, vx: 900 });
  assert.ok(Math.abs(normAngle(courseOf(shot) - w.arena.bearing(shot, t))) < 1e-9);
});

for (const [what, ship] of [
  ['a bolt', 'talon_interceptor'],
  ['a shell that blows up', 'chrome_raider'],
]) {
  test(`bank shot: ${what} hits harder once it has bounced, and no harder yet after its second bounce`, () => {
    const { w, rock, shot, damage, mult } = bouncedAt(ship),
      { damageMultiplier } = gearOf('bank').bankShot!;
    const harder = [damage * damageMultiplier!, mult * damageMultiplier!];
    assert.deepEqual([shot.damage, shot.mult], harder);
    ricochet(w, shot, rock);
    assert.deepEqual([shot.damage, shot.mult], harder);
  });
}

test('bank shot: without a damageMultiplier, as in tweaks from before it, a shot that has bounced hits as hard as before', () => {
  const { w, s, rock } = atRock('talon_interceptor', ['bank'], 100, 700);
  s.cfg = { ...s.cfg, gear: { bankShot: { bounces: 2 } } };
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles,
    { damage } = shot;
  ricochet(w, shot, rock);
  assert.equal(shot.damage, damage);
});

test('bank shot: lightning hurts an enemy that it arcs to from the rock as much as one that it bounces to', () => {
  const lost = (y: number) => {
    const { w, s, t, rock } = atRock('psion_arbiter', ['bank'], 150, y),
      { crew } = t;
    Object.assign(s, { x: -200, y: 600 });
    Object.assign(rock, { x: 200, y: 600 });
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.ok(lost(850) > 0);
  assert.equal(lost(850), lost(900), 'within reach of the arc, and beyond');
});

test('bank shot: a beam that drains energy drains more once it has bounced', () => {
  const drained = (...ids: string[]) => {
    const { w, s, t } = pair('tomb_scythe', ids),
      ab = ability(s.cfg, 'primary', 'beam');
    if (ids.length) Object.assign(s, { x: -300, y: 0 }), Object.assign(t, { x: -300, y: 200 });
    w.fireBeam(s, ab, s.angle);
    return t.cfg.energy.max - t.energy;
  };
  assert.ok(drained() > 0);
  assert.equal(drained('bank'), drained() * gearOf('bank').bankShot!.damageMultiplier!);
});

test('bank shot: a beam hits harder once it has bounced', () => {
  const { w, s, t } = pair('ragnarok_ark', ['bank']),
    { crew } = t;
  s.x = -400;
  s.y = 0;
  t.x = -300;
  t.y = 300;
  w.step(FIRE);
  assert.equal(crew - t.crew, ability(s.cfg, 'primary', 'beam').damage * gearOf('bank').bankShot!.damageMultiplier!);
});

test('bank shot: nothing turns on an enemy that is cloaked, or behind the rock', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark', 'concord_explorer']) {
    assert.equal(offTheRock(ship, ['bank'], { cloak: true }), 0);
    assert.equal(offTheRock(ship, ['bank'], { behind: true }), 0);
  }
});

test('bank shot: a shot bounces twice, off the central body too, and then no more', () => {
  const { w, s, t } = pair('talon_interceptor', ['bank']);
  t.x = -2000;
  t.y = -900;
  s.x = -400;
  s.y = 0;
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  assert.equal(p.banks, 2);
  run(w, 0.4);
  assert.deepEqual([p.alive, p.vx < 0, p.banks as number], [true, true, 1]);
  assert.equal(p.ability, s.cfg.primary);
  p.banks = 0;
  p.x = -w.centralBody.r - 20;
  p.y = 0;
  p.vx = 800;
  p.vy = 0;
  run(w, 0.1);
  assert.ok(!p.alive);
});

test('bank shot: mines, storms, gravity wells and bombs that appear at the enemy do not bank', () => {
  for (const id of ['mine_layer', 'psion_arbiter', 'singularity_frigate', 'ragnarok_ark']) {
    const { w, s } = pair(id, ['bank']);
    w.useAbility(s, 'secondary');
    assert.equal(w.projectiles[0].banks, undefined, id);
  }
});

test("mine layer: using any ship's special leaves a mine behind it, not more often than it may", () => {
  for (const { id } of ships) {
    const { w, s } = pair(id, ['mines']);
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

test('mine layer: a special that is held lays one every so often', () => {
  const { w, s, t } = pair('grid_lightjet', ['mines']);
  t.y = -900;
  let laid = 0;
  const { nextId } = w;
  const seen = new Set<number>();
  for (let i = 0; i < 4.5 / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    w.step(SPECIAL);
    for (const p of w.projectiles)
      if (p.id >= nextId && !seen.has(p.id)) {
        seen.add(p.id);
        laid++;
      }
  }
  assert.equal(laid, 1 + Math.floor(4.5 / gearOf('mines').mineLayer!.every));
});

test('mine layer: the mine hangs there and goes off under an enemy, but not under its own ship', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines'], 'kharr_raptor');
  t.x = 2000;
  t.y = -900;
  w.step(SPECIAL);
  const [mine] = w.projectiles,
    { x, y } = mine,
    { crew } = t;
  run(w, 2);
  assert.ok(mine.alive);
  assert.deepEqual([mine.x, mine.y], [x, y]);
  t.x = x - 60;
  t.y = y;
  t.vx = t.vy = 0;
  run(w, 0.1);
  assert.ok(!mine.alive);
  assert.equal(crew - t.crew, gearOf('mines').mineLayer!.damage);
  assert.equal(s.crew, s.cfg.crew);
});

test('hot exhaust: the engine leaves fire that burns whoever stays in it about three times a second, and then goes out', () => {
  const { w, s, t } = pair('talon_interceptor', ['exhaust']);
  t.y = -900;
  run(w, 0.5);
  assert.equal(w.zones.length, 0, 'not without thrust');
  run(w, 1, THRUST);
  assert.ok(w.zones.length >= 9 && w.zones.every((z) => z.look === 'fire'));
  const { crew } = t,
    [z] = w.zones;
  t.x = z.x;
  t.y = z.y;
  t.vx = t.vy = 0;
  s.y = -900;
  hold(w, 0.5, [], t);
  assert.equal(crew - t.crew, 2);
  assert.equal(s.crew, s.cfg.crew);
  run(w, 2);
  assert.equal(w.zones.length, 0);
});

test('hot exhaust: a shield keeps the fire out', () => {
  const { w, t } = pair('talon_interceptor', ['exhaust']);
  run(w, 0.3, THRUST);
  const [z] = w.zones,
    { crew } = t;
  t.x = z.x;
  t.y = z.y;
  t.shield = 9;
  run(w, 0.3);
  assert.equal(t.crew, crew);
});

/** The first ship flies into the second at 300, its nose `off` degrees from the way it goes. Returns the crew each lost. */
function crash(off: number, ids: string[], cfg: ShipConfig | string = 'scrap_krusha'): [number, number] {
  const { w, s, t } = pair(cfg, ids);
  s.vx = 300;
  s.angle = fromDegrees(off);
  run(w, 1);
  return [s.cfg.crew - s.crew, t.cfg.crew - t.crew];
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

test('battering ram: rocks do no harm to the nose, and as much as ever to the rest', () => {
  const lost = (off: number, ...ids: string[]) => {
    const { w, s, t } = pair('scrap_krusha', ids);
    t.y = -900;
    const rock = w.spawnAsteroid(at(200, 400, 40));
    s.vx = 400;
    s.angle = fromDegrees(off);
    run(w, 0.8);
    return [s.cfg.crew - s.crew, rock.maxHp - rock.hp];
  };
  const [hurt, chipped] = lost(0);
  assert.ok(hurt > 0);
  const [none, broken] = lost(0, 'ram');
  assert.equal(none, 0);
  assert.ok(broken > chipped);
  assert.deepEqual(lost(90, 'ram'), lost(90));
});

test('battering ram: the central body hurts a nose all the same', () => {
  const { w, s, t } = pair('scrap_krusha', ['ram']);
  t.x = 2000;
  s.x = -600;
  s.y = 0;
  s.vx = 400;
  run(w, 1.5);
  assert.ok(s.crew < s.cfg.crew);
});

test("battering ram: it adds to a ship's own ramming buff, and leaves other buffs on", () => {
  const buff = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;
  const hit = (cfg: ShipConfig, ...ids: string[]) => {
    const { w, s, t } = pair(cfg, ids);
    s.x = -100;
    w.useAbility(s, 'secondary');
    s.vx = 300;
    run(w, 1);
    return [t.cfg.crew - t.crew, !!s.buff];
  };
  const [plain] = hit(buff);
  assert.deepEqual(hit(buff, 'ram'), [(plain as number) + gearOf('ram').ram!.damage, false]);
  const other = withAbility(buff.id, 'secondary', { ramDamage: 0, duration: 9 });
  assert.equal(hit(other, 'ram')[1], true);
});

test('a fight with every one of them comes out the same from a saved world', () => {
  const { w } = pair('talon_interceptor', ['swing', 'bank', 'mines', 'exhaust', 'ram']);
  const keys = [{ thrust: true, primary: true, secondary: true, left: true }];
  run(w, 1.5, keys);
  const copy = new World(
    w.game,
    w.ships.map((s) => s.cfg),
    { seed: 2 },
  );
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  for (const x of [w, copy]) run(x, 1.5, keys);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.deepEqual(copy.ships[0].gear, w.ships[0].gear);
});

/** The ship flies nowhere, with a rock 200 ahead of it and the enemy at (x, y). */
function atRock(ship: ShipConfig | string, ids: string[], x: number, y: number, rockAt = { x: 200, y: 400, r: 30 }) {
  const { w, s, t } = pair(ship, ids);
  const rock = w.spawnAsteroid(at(rockAt.x, rockAt.y, rockAt.r));
  rock.hp = rock.maxHp = 1e6;
  t.x = x;
  t.y = y;
  return { w, s, t, rock };
}

test("bank shot: a shot that has bounced doesn't hurt the ship that fired it", () => {
  for (const [ship, x] of [
    ['starwing_brawler', 500],
    ['starwing_brawler', -500],
    ['torch_corvette', -500],
  ] as const) {
    // hidden behind the rock, or behind the ship
    const { w, s, t, rock } = atRock(ship, ['bank'], x, 400);
    hold(w, 2, ship === 'torch_corvette' ? SPECIAL : FIRE, s, t, rock);
    assert.equal(s.crew, s.cfg.crew, `${ship}, the enemy at ${x}`);
  }
});

test('bank shot: what goes through rocks still does, and a bomb made to break them does that', () => {
  const lost = (ship: string, slot: 'primary' | 'secondary', ...ids: string[]) => {
    const { w, s, t, rock } = atRock(ship, ids, 350, 400);
    w.useAbility(s, slot);
    const { crew } = t;
    hold(w, 1, [], s, t);
    return [crew - t.crew, rock.alive];
  };
  for (const [ship, slot] of [
    ['teardrop_probe', 'primary'],
    ['formic_breaker', 'secondary'],
  ] as const) {
    const plain = lost(ship, slot);
    assert.ok((plain[0] as number) > 0, ship);
    assert.deepEqual(lost(ship, slot, 'bank'), plain, ship);
  }
});

test('bank shot: a needle that goes through rocks does bounce off the central body', () => {
  const { w, s, t } = pair('teardrop_probe', ['bank']);
  s.x = -400;
  s.y = 0;
  t.x = -300;
  t.y = 300;
  const { crew } = t;
  w.useAbility(s, 'primary');
  hold(w, 1.5, [], s, t);
  assert.ok(t.crew < crew);
});

test('bank shot: a knife bounces once it is thrown, not from its circle, and strikes for no longer than others', () => {
  const { w, s, t } = pair('polite_disagreement', ['bank']);
  t.x = 2000;
  t.y = -900;
  w.useAbility(s, 'primary');
  w.step([]);
  const [knife] = w.projectiles,
    { x, y } = knife;
  const rock = w.spawnAsteroid(at(x, y, 15));
  rock.hp = rock.maxHp = 1e6;
  run(w, 0.2);
  assert.ok(!knife.alive);
  assert.equal(rock.maxHp - rock.hp, knife.damage);

  s.cd.primary = 0;
  w.useAbility(s, 'primary');
  const strike = w.projectiles[0];
  strike.launched = true;
  strike.age = strike.lifetime - 1;
  const { age } = strike;
  ricochet(w, strike, rock);
  assert.deepEqual([strike.banks, strike.age], [1, age]);
});

test('bank shot: any other shot has all its time again', () => {
  const { w, s, rock } = atRock('talon_interceptor', ['bank'], 100, 700);
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  p.age = p.lifetime * 0.9;
  ricochet(w, p, rock);
  assert.equal(p.age, 0);
});

test('bank shot: shots and beams turn on a decoy that looks nearer than the ship', () => {
  for (const ship of ['talon_interceptor', 'ragnarok_ark']) {
    const { w, s, t } = pair(ship, ['bank'], 'red_marlin'),
      beam = s.cfg.primary!.type === 'beam';
    const rock = w.spawnAsteroid(at(200, 400, 30));
    rock.hp = rock.maxHp = 1e6;
    t.x = 100;
    t.y = 800;
    w.useAbility(t, 'secondary');
    const [decoy] = w.drones;
    decoy.x = 100;
    decoy.y = 250;
    decoy.crew = 99;
    const { crew } = t;
    hold(w, beam ? w.dt : 0.6, FIRE, s, t, rock, decoy); // (one beam destroys it, and the next would be for the ship)
    assert.ok(beam ? !decoy.alive : decoy.crew < 99, `${ship}: the decoy is hit`);
    assert.equal(t.crew, crew);
  }
});

test('bank shot: beams bounce off the central body too, but once', () => {
  const beams = (ship: ShipConfig | string, place: (w: World) => void) => {
    const { w, s, t } = pair(ship, ['bank']);
    s.x = -400;
    s.y = 0;
    t.x = -300;
    t.y = 300;
    place(w);
    const { crew } = t;
    w.step(FIRE);
    return { bounced: w.drainEvents().filter((e) => e.type === 'beam' && e.arc).length, lost: crew - t.crew };
  };
  const off = beams('ragnarok_ark', () => {});
  assert.equal(off.bounced, 1);
  assert.ok(off.lost > 0);
  // A rock on the way from the body to the enemy: that is where it ends.
  const twice = beams('ragnarok_ark', (w) => {
    const body = w.centralBody.r,
      r = w.spawnAsteroid(at((-body - 300) / 2, 150, 30));
    r.hp = 1e6;
  });
  assert.deepEqual(twice, { bounced: 1, lost: 0 });
});

test('bank shot: an instant beam says it ended on a rock unless it bounces off there', () => {
  const { w, s, t } = pair('ragnarok_ark', ['bank']);
  s.x = 500;
  s.y = 800;
  const first = w.spawnAsteroid(at(750, 800, 40)),
    second = w.spawnAsteroid(at(660, 990, 40));
  first.hp = second.hp = 1e6;
  const on = (x: number, y: number) => {
    t.x = x;
    t.y = y;
    w.drainEvents();
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    return w.drainEvents().flatMap((e) => (e.type === 'beam' ? [e.on?.id] : []));
  };
  assert.deepEqual(on(600, 1200), [undefined, second.id], 'off the first onto the second');
  assert.deepEqual(on(1200, 800), [first.id], 'the enemy is behind it');
});

/** A held beam that has burned for a second off the central body, at an enemy it can only reach that way, with the crew the enemy had. */
function banked(gear: Parameters<typeof pair>[1] = ['bank']) {
  const { w, s, t } = pair('zealot_lantern', gear, 'dominion_wedge'),
    { crew } = t;
  s.x = -300;
  s.y = 0;
  t.x = -300;
  t.y = 300;
  hold(w, 1, SPECIAL, s, t);
  return { w, s, t, lost: crew - t.crew };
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
  assert.ok(Math.abs(nose + w.centralBody.r) < 1, String(nose));
  assert.ok(Math.abs(s.channelBounce!.angle - w.arena.bearing({ x: nose, y: 0 }, t)) < 0.02);
  assert.ok(Math.abs(s.channelBounce!.length - (w.arena.distance({ x: nose, y: 0 }, t) - t.r)) < 1);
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
  assert.deepEqual([s.channelBounce, t.crew], [null, t.cfg.crew]);
});

test('bank shot: a beam that goes through the enemy and bounces hits it once', () => {
  const lost = (...ids: string[]) => {
    const { w, s, t } = pair('fold_navigator', ids);
    s.x = -500;
    s.y = 0;
    t.x = -300;
    t.y = 0;
    const { crew } = t;
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.ok(lost() > 0);
  assert.equal(lost('bank'), lost());
});

test('bank shot: a sweeping beam goes on bouncing off a rock for as long as it is on it', () => {
  const { w, s, t, rock } = atRock('umbral_weaver', ['bank'], 150, 750, { x: 200, y: 400, r: 60 });
  let bounced = 0;
  for (let i = 0; i < 2 / w.dt; i++) {
    hold(w, w.dt, i ? [] : FIRE, s, t, rock);
    bounced += w.drainEvents().filter((e) => e.type === 'beam' && e.arc).length;
  }
  assert.ok(bounced > 5, `${bounced}`);
});

test('mine layer: with no room for a mine at the central body, none is laid, and none is lost', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines']);
  t.x = 2000;
  t.y = -900;
  s.x = w.centralBody.r + s.r + 5;
  s.y = 0;
  s.angle = fromDegrees(0);
  layMine(w, s);
  assert.deepEqual([w.projectiles.length, s.gear!.mine], [0, 0]);
  s.x += 100;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
});

test('mine layer: a rock that hits a mine sets it off, which hurts the rock but not the ship that laid it', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines'], 'kharr_raptor'),
    { damage } = gearOf('mines').mineLayer!;
  w.step([{ secondary: true }]);
  const [mine] = w.projectiles,
    { crew } = s,
    blasts: SimEvent[] = [];
  w.onEvent = (e) => {
    if (e.type === 'explosion' && e.what === 'mine') blasts.push(e);
  };
  const rock = w.spawnAsteroid({ r: 40, x: mine.x, y: mine.y + 40 + mine.r + 5, vx: 0, vy: 0 }),
    hp = (rock.hp = 50);
  hold(w, 1, [{}], s, t, rock);
  assert.ok(mine.alive, 'only near it');
  w.arena.place(rock, mine.x, mine.y + 40 + mine.r - 2);
  mine.age = 0;
  w.step([{}]);
  assert.ok(mine.alive, 'not before it is armed');
  mine.age = 1;
  w.step([{}]);
  assert.deepEqual([mine.alive, blasts.length, rock.hp, s.crew], [false, 1, hp - damage, crew]);
});

test("mine layer: a rock in its own ship's claw does not set a mine off, one in an enemy's does", () => {
  for (const side of [0, 1]) {
    const { w, s, t } = pair('tomb_scythe', ['mines'], 'kharr_raptor');
    w.step([{ secondary: true }]);
    const [mine] = w.projectiles,
      rock = w.spawnAsteroid({ r: 20, x: mine.x, y: mine.y, vx: 0, vy: 0 });
    w.ships.forEach((ship, i) => w.arena.place(ship, i ? 2300 : -2300, 1250));
    mine.age = 1;
    rock.held = { by: -1, side: [s, t][side].side } as typeof rock.held;
    collide(w);
    assert.equal(mine.alive, side === 0);
  }
});

test('mines: which rocks set off one that a ship laid, and when', () => {
  const setOff = (change: (w: World, mine: Projectile, rock: Asteroid) => void) => {
    const { w } = pair('tomb_scythe', ['mines'], 'kharr_raptor');
    w.step([{ secondary: true }]);
    const [mine] = w.projectiles,
      rock = w.spawnAsteroid({ r: 20, x: mine.x, y: mine.y, vx: 0, vy: 0 });
    w.ships.forEach((ship, i) => w.arena.place(ship, i ? 2300 : -2300, 1250));
    mine.age = 1;
    change(w, mine, rock);
    collide(w);
    return !mine.alive;
  };
  assert.equal(
    setOff(() => {}),
    true,
  );
  assert.equal(
    setOff((_, __, rock) => {
      rock.presence = 0.5;
    }),
    false,
    'a rock that is still growing in',
  );
  assert.equal(
    setOff((w) => {
      w.endTimer = 1;
    }),
    false,
    'once the fight is decided',
  );
  assert.equal(
    setOff((_, mine) => {
      mine.piercesRocks = true;
    }),
    false,
    'a mine that flies through rocks',
  );
  assert.equal(
    setOff((_, mine) => {
      mine.orbit = { radius: 90, degPerSecond: 90, strikeRange: 0, strikeTime: 1 } as unknown as Projectile['orbit'];
      mine.launched = false;
    }),
    false,
    'a mine that still circles its ship',
  );
});

test('mine layer: a mine can be shot down', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines'], 'ragnarok_ark');
  layMine(w, s);
  const [mine] = w.projectiles;
  s.y = -900;
  t.x = mine.x - 300;
  t.y = mine.y;
  t.angle = fromDegrees(0);
  for (let i = 0; i < 1 / w.dt; i++) w.step([{}, { primary: true }]);
  assert.ok(!mine.alive);
  assert.equal(t.crew, t.cfg.crew);
});

test('hot exhaust: bits of fire come so far apart, and each burns a drone once', () => {
  const { w, s, t } = pair('talon_interceptor', ['exhaust']);
  t.x = 2000;
  t.y = -900;
  run(w, 1, THRUST);
  const { every, damage } = gearOf('exhaust').hotExhaust!;
  assert.equal(w.zones.length, Math.ceil(1 / every - 1e-6));
  const [z] = w.zones,
    crew = 50;
  const d = {
    kind: 'drone',
    id: w.nextId++,
    owner: t,
    x: z.x,
    y: z.y,
    vx: 0,
    vy: 0,
    r: 7,
    crew,
    alive: true,
  } as unknown as Drone; // (only what fire reads)
  w.drones.push(d);
  for (let i = 0; i < 20; i++) scorch(w, z);
  assert.equal(crew - d.crew, damage);
  assert.ok(s.alive);
});

test('hot exhaust: a light wall laid with the fire hurts as much as without it', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = pair('grid_lightjet', ids, 'kharr_raptor');
    t.x = 0;
    t.y = -900;
    run(w, 1.5, [{ thrust: true, secondary: true }]);
    const wall = w.walls.at(-4)!;
    t.x = wall.x;
    t.y = wall.y - 60;
    t.vx = 0;
    t.vy = 300;
    run(w, 0.5);
    return t.cfg.crew - t.crew;
  };
  assert.ok(lost() >= 3);
  assert.ok(lost('exhaust') > lost());
});

test("battering ram: the other player's keeps their nose from harm as well", () => {
  const rammer = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;
  const { w, s, t } = duel(rammer.id, 'talon_interceptor', {
    bCfg: fitted('talon_interceptor', 'ram'),
    rules: weightless,
  });
  w.useAbility(s, 'secondary');
  t.vx = -250;
  t.angle = fromDegrees(180);
  run(w, 1.5);
  assert.ok(!s.buff, 'it hit');
  assert.equal(t.crew, t.cfg.crew);
});

test("battering ram: not even another ship's ramming hurts the nose, but it does the side", () => {
  const rammer = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;
  const lost = (off: number) => {
    const { w, s, t } = pair('talon_interceptor', ['ram'], rammer.id);
    w.useAbility(t, 'secondary');
    s.vx = 250;
    s.angle = fromDegrees(off);
    run(w, 1.5);
    assert.ok(!t.buff, 'it hit');
    return s.cfg.crew - s.crew;
  };
  assert.equal(lost(0), 0);
  assert.ok(lost(90) > 0);
});

test('bank shot: a bomb that has bounced spares its own ship in the blast too', () => {
  const lost = (rockX: number) => {
    const { w, s, t, rock } = atRock('nova_ascendant', ['bank'], -500, 400, { x: rockX, y: 400, r: 30 });
    w.useAbility(s, 'secondary');
    let blasts = 0;
    for (let i = 0; i < 5 / w.dt; i++) {
      hold(w, w.dt, [], s, t, rock);
      blasts += w.drainEvents().filter((e) => e.type === 'explosion').length;
    }
    assert.ok(blasts, 'it went off');
    return s.cfg.crew - s.crew;
  };
  for (const x of [200, 300, 400, 500]) assert.equal(lost(x), 0, `the rock at ${x}`);
});

test('bank shot: a chain beam hits a ship with its arc or its bounce, not both', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = atRock('psion_arbiter', ids, 120, 530);
    const { crew } = t;
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.ok(lost() > 0);
  assert.equal(
    lost('bank'),
    lost() * gearOf('bank').bankShot!.damageMultiplier!,
    'only once, and as hard as anything that has bounced',
  );
});
