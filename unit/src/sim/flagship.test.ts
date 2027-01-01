// The Dominion's flagship (src/sim/flagship.ts): its parts and what each does, the three phases of its battle, and what hurts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { degrees, normAngle, radians, fromDegrees } from '../../../src/maths/angles.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { trackedTarget } from '../../../src/sim/beams.ts';
import { damage } from '../../../src/sim/damage.ts';
import {
  hullReach,
  middleUnder,
  moveParts,
  PARTS,
  PART_NAMES,
  touchesHull,
  type PartName,
} from '../../../src/sim/flagship.ts';
import { latchTo, limpetPlace, updateDrone } from '../../../src/sim/drones.ts';
import { cos, sin } from '../../../src/maths/trig.ts';
import { statMultiplier } from '../../../src/sim/ships.ts';
import { byId, hold, run, weightless, seated } from './arena.ts';
import { openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { ability, readJson } from '../../support/helpers.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import type { BeamAbility, ChannelAbility } from '../../../src/config/types.ts';
import { bigShip, quiet, facing, beat, escorted, escortBeaten, desperate } from './flagship.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const shipped = bigShip(),
  fit = campaign.flagship.fit;
const still = (w: World, seconds: number) => hold(w, seconds, [{}], ...w.ships);

test('the flagship is huge, with five parts round its middle that go where it goes', () => {
  const { w, b, part } = facing();
  assert.deepEqual(
    w.parts.map((p) => p.name),
    PART_NAMES,
  );
  assert.ok(hullReach(b) > 3 * byId(campaign.flagship.ship).radius);
  assert.ok(part('nose').x > b.x && part('engines').x < b.x && part('port').y > b.y && part('starboard').y < b.y);
  b.angle = radians(Math.PI);
  run(w, 0.1);
  assert.ok(part('nose').x < b.x && part('port').y < b.y);
  for (const p of w.parts) assert.ok(w.arena.distance(p, b) + p.r <= hullReach(b) + fit.size * 0.1, p.name);
});

test('while an escort is left, nothing hurts the flagship or its parts', () => {
  const { w, b, part } = escorted();
  for (const at of [b, part('port')]) damage(w, at, 50, at.x, at.y);
  assert.deepEqual([b.crew, part('port').hp], [b.cfg.crew, fit.hp.battery]);
});

test('while an escort is left, only the nose gun fires', () => {
  const { w, s } = escorted();
  assert.ok(s.crew < s.cfg.crew, 'the nose gun');
  assert.equal(w.projectiles.length, 0, 'not the batteries');
});

test('once the last escort is beaten, the parts can be shot', () => {
  const { w, part } = escortBeaten();
  damage(w, part('port'), 1, 0, 0);
  assert.equal(part('port').hp, fit.hp.battery - 1);
});
/** Then, with its nose gun ready, it stayed so for as long as its shield lasts. `each` looks after every step. */
function shieldSpent(each: (all: ReturnType<typeof facing>) => void = () => {}) {
  const all = desperate(),
    { w, b, part } = all;
  still(w, 0.5);
  part('nose').rest = 0;
  for (let i = 0; i < fit.rage.shieldSeconds / w.dt; i++) {
    b.energy = b.cfg.energy.max;
    still(w, w.dt);
    each(all);
  }
  return all;
}

test('a desperate flagship gets its shield back for a moment', () => {
  assert.ok(desperate().b.shield > fit.rage.shieldSeconds - 0.1);
  assert.equal(shieldSpent().b.shield, 0);
});

test('a desperate flagship launches fighters', () => {
  const { w } = desperate();
  still(w, 0.5);
  assert.equal(w.drones.filter((d) => d.type === 'fighter').length, fit.hangar.count);
});

test("a desperate flagship's nose gun is silent", () => {
  shieldSpent(({ part }) => assert.equal(part('nose').aim, 0, 'an enemy right ahead'));
});

test('a flagship stays desperate, with no more fighters out than it can have', () => {
  const { w, b } = shieldSpent();
  still(w, 25);
  assert.ok(w.drones.filter((d) => d.alive).length <= fit.hangar.maxActive);
  assert.equal(b.flagship!.phase, 3);
});

/** This part of the flagship has been shot off. `before`: the flagship's crew until then. */
function shotOff(name: PartName) {
  const all = facing();
  still(all.w, 0.1);
  const p = all.part(name),
    before = all.b.crew;
  damage(all.w, p, 1000, p.x, p.y);
  all.w.step([{}]);
  return { ...all, gone: p, before };
}
for (const name of ['nose', 'hangar', 'port', 'starboard', 'engines'] as const) {
  test(`shooting off the flagship's ${name} takes the part and costs it crew`, () => {
    const { w, b, gone, before } = shotOff(name);
    assert.equal(before - b.crew, fit.crewPerPart);
    assert.deepEqual(b.flagship!.lost, [name]);
    assert.ok(!w.parts.includes(gone));
  });
}

test('without its nose gun the flagship fires nothing ahead', () => {
  const { w, s, b } = shotOff('nose');
  b.energy = b.cfg.energy.max;
  quiet(w);
  const { crew } = s;
  still(w, 8);
  assert.equal(s.crew, crew);
});

test('without its hangar the flagship launches no fighters, even desperate', () => {
  const { w, b } = shotOff('hangar');
  b.crew = 5;
  still(w, 3);
  assert.equal(w.drones.length, 0);
});

for (const [name, fires] of [
  ['port', false],
  ['starboard', true],
] as const) {
  test(`without its ${name} battery the flagship ${fires ? 'still fires' : 'fires nothing'} to its left`, () => {
    const { w, s, b } = shotOff(name);
    Object.assign(s, { x: b.x - 80, y: b.y + 450 });
    let shots = 0;
    for (let i = 0; i < 4 / w.dt; i++) {
      still(w, w.dt);
      shots = Math.max(shots, w.projectiles.length);
    }
    assert.equal(shots > 0, fires);
  });
}

test('without its engines the flagship is slower to thrust and to turn', () => {
  const { b } = shotOff('engines');
  assert.equal(statMultiplier(b, 'thrustMultiplier'), fit.crippled.thrust);
  assert.equal(statMultiplier(b, 'turnMultiplier'), fit.crippled.turnRate);
});

test('lost engines stay lost when the flagship is desperate', () => {
  const { w, b } = shotOff('engines');
  b.crew = 5;
  w.step([{}]);
  assert.equal(statMultiplier(b, 'thrustMultiplier'), fit.crippled.thrust);
});

test('with every part gone it fights on, and with its middle beaten all of it goes', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  for (const name of PART_NAMES) damage(w, part(name), 1000, 0, 0);
  still(w, 0.1);
  assert.deepEqual(
    [w.parts.length, b.alive, b.flagship!.phase],
    [0, true, b.crew <= b.cfg.crew * fit.rage.crewShare ? 3 : 2],
  );
  const other = facing();
  still(other.w, 0.1);
  beat(other.w, other.b);
  assert.deepEqual([other.b.alive, other.w.parts.length], [false, 0]);
  run(other.w, 5);
  assert.deepEqual([other.w.over, other.w.winner], [true, 0]);
});

test('the nose gun draws its line before it fires, and turns only so far', () => {
  const { w, s, b, part } = facing(),
    nose = part('nose');
  nose.rest = 0;
  quiet(w);
  still(w, fit.nose.aimSeconds - 0.1);
  assert.ok(nose.aim > 0);
  assert.equal(s.crew, s.cfg.crew, 'only a warning yet');
  still(w, 0.3);
  assert.equal(s.crew, s.cfg.crew - fit.nose.damage);
  Object.assign(s, { x: b.x + 100, y: b.y + 700 });
  still(w, 6);
  assert.equal(nose.aim, 0, 'too far to its side');
  assert.ok(Math.abs(normAngle(nose.angle - b.angle)) <= (fit.nose.arc * Math.PI) / 360 + 1e-9);
});

test("the batteries can't hit what is right behind it", () => {
  const { w, s, b } = facing();
  Object.assign(s, { x: b.x - 400, y: b.y });
  still(w, 8);
  assert.equal(s.crew, s.cfg.crew);
});

test('desperate, it hurts whoever it runs into, once at a time, and its own escorts never', () => {
  const ram = (phase: 2 | 3) => {
    const { w, s, b, part } = facing({ change: { hangar: { ...fit.hangar, every: 1000 } } });
    still(w, 0.1);
    for (const p of w.parts) p.rest = 1000;
    b.flagship!.phase = phase;
    b.flagship!.launch = 1000;
    if (phase === 3) b.crew = 10;
    Object.assign(s, { x: part('nose').x + part('nose').r + s.r + 5, y: part('nose').y });
    b.vx = 100;
    run(w, 0.3);
    return s.cfg.crew - s.crew;
  };
  const [calm, angry] = [ram(2), ram(3)];
  assert.equal(angry - calm, fit.rage.ramDamage);
  for (const at of ['nose', 'middle'] as const) {
    const { w, s, b, part } = facing({ mine: byId('basilica_dreadnought') }),
      [p, side] = at === 'nose' ? [part('nose'), 0] : [b, 1];
    still(w, 0.1);
    quiet(w);
    b.crew = 10;
    b.flagship!.phase = 3;
    b.flagship!.launch = 1000;
    let hits = 0;
    for (let i = 0; i < 10; i++) {
      // (it is pressed against it for a sixth of a second)
      Object.assign(s, {
        x: p.x + (side ? 0 : p.r + s.r - 1),
        y: p.y + (side ? p.r + s.r - 1 : 0),
        vx: side ? 0 : -200,
        vy: side ? -200 : 0,
      });
      if (at === 'middle') for (const one of w.parts) one.alive = false;
      const { crew } = s;
      w.step([{}]);
      if (crew - s.crew >= fit.rage.ramDamage) hits++;
    }
    assert.equal(hits, 1, `once with its ${at}`);
  }
  const { w, b, e, part } = facing({ escort: true });
  Object.assign(e, { x: part('nose').x + part('nose').r + e.r + 5, y: 0 });
  b.vx = 200;
  run(w, 0.3);
  assert.equal(e.crew, e.cfg.crew);
});

test('every ship can shoot a part off it, and no use of an ability beside it breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let hurt = 0;
    for (const slot of ['primary', 'secondary'] as const)
      for (const [away, angle] of [
        [30, Math.PI],
        [30, 0],
        [250, Math.PI],
      ]) {
        const { w, s, b, part } = facing({
            mine: cfg,
            change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } },
          }),
          p = part('nose');
        still(w, 0.1);
        Object.assign(s, { x: p.x + p.r + s.r + away, y: p.y, angle: radians(angle) });
        for (const one of w.parts) one.rest = 1000;
        for (let i = 0; i < 4 / w.dt; i++) {
          s.energy = s.cfg.energy.max;
          hold(w, w.dt, [{ [slot]: i % 80 < 70 }], ...w.ships);
        }
        assert.ok(Number.isFinite(p.hp) && Number.isFinite(b.crew), `${cfg.id} ${slot}`);
        hurt += b.cfg.crew - b.crew + w.parts.reduce((sum, one) => sum + one.maxHp - one.hp, 0);
      }
    if (!hurt) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it');
});

test('it keeps all of its hull off the planet, and smashes rocks without a scratch', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  Object.assign(b, { x: w.centralBody.r + fit.size * 1.6, y: 0, angle: radians(Math.PI), vx: -150 });
  for (let i = 0; i < 3 / w.dt; i++) {
    w.step([{}]);
    assert.ok(w.arena.distance(part('nose'), w.centralBody) >= part('nose').r + w.centralBody.r - 5);
  }
  assert.ok(b.vx > 0, 'it bounced');
  const rocky = new World(
      { ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } },
      seated([byId('iron_swarm'), shipped], { sides: [0, 1] }),
      { seed: 2 },
    ),
    [, r] = rocky.ships,
    [rock] = rocky.asteroids;
  rocky.step([{}]);
  Object.assign(r, { x: 600, y: 0, vx: 0, vy: 0, invuln: 0, shield: 0 });
  Object.assign(rock, { x: 600, y: r.r + rock.r - 1, vx: 0, vy: -300 });
  rocky.step([{}]);
  assert.equal(r.crew, r.cfg.crew);
});

test('its hull bounces off a singularity too', () => {
  const { w, s, b, part } = facing(),
    engines = part('engines');
  const at = { x: engines.x - engines.r - 60, y: engines.y };
  openWell(
    w,
    spawnProjectile(w, s, {
      ...at,
      angle: radians(0),
      speed: 0,
      ab: ability(byId('singularity_frigate'), 'secondary', 'projectile'),
    }),
  );
  w.wells[0].GM = 0;
  b.vx = -150;
  for (let i = 0; i < 1 / w.dt; i++) {
    w.step([{}]);
    assert.ok(w.arena.distance(part('engines'), at) >= part('engines').r + w.wells[0].r - 5);
  }
  assert.ok(b.vx > 0);
});

/** A flagship that has lost its escort and a part, and a copy of the world loaded from its snapshot. */
function copied() {
  const { w, b, part } = facing({ escort: true });
  still(w, 3);
  beat(w, w.ships[2]);
  damage(w, part('port'), 1000, 0, 0);
  still(w, 1);
  const copy = facing({ escort: true }).w;
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  return { w, b, copy };
}
/** Both have then gone on, desperate. */
function goneOn() {
  const all = copied(),
    { w, copy } = all;
  for (const world of [w, copy]) {
    world.ships[1].crew = 10;
    run(world, 8);
  }
  assert.equal(hashWorld(copy), hashWorld(w));
  return all;
}

test('a flagship goes along in a snapshot', () => {
  const { w, copy } = copied();
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('a copy from a snapshot of a flagship goes on as the first game does', () => {
  assert.equal(goneOn().b.flagship!.phase, 3);
});

test('the parts in a copy from a snapshot belong to its own flagship', () => {
  const { copy } = goneOn();
  assert.ok(copy.parts.length && copy.parts.every((p) => p.owner === copy.ships[1]));
});

for (const field of ['hp', 'aim', 'rest'] as const) {
  test(`a flagship part's ${field} is part of what two games compare`, () => {
    const { w, copy } = goneOn();
    w.parts[0][field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w));
  });
}
for (const field of ['launch', 'ram'] as const) {
  test(`a flagship's ${field} is part of what two games compare`, () => {
    const { w, b, copy } = goneOn();
    b.flagship![field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w));
  });
}

test('pilots go for the escorts first, as nothing hurts the flagship, and then for it', () => {
  const { w, s, b, e } = facing({ escort: true });
  assert.equal(w.enemyOf(s), e, 'though it is further off');
  beat(w, e);
  assert.equal(w.enemyOf(s), b);
});

test('whatever hits an area, pierces or arcs hurts the hull once, at the nearest part', () => {
  const lost = ({ w, b }: Pick<ReturnType<typeof facing>, 'w' | 'b'>) =>
    b.cfg.crew - b.crew + w.parts.reduce((sum, p) => sum + p.maxHp - p.hp, 0);
  const tough = { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } };
  for (const [id, slot, most] of [
    ['nova_ascendant', 'secondary', ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!.damage],
    ['teardrop_probe', 'secondary', ability(byId('teardrop_probe'), 'secondary', 'blink').pathDamage],
    [
      'dawnstar_battleship',
      'secondary',
      4 * ability(byId('dawnstar_battleship'), 'secondary', 'beam').damage /* (with all of its energy) */,
    ],
    ['chrome_raider', 'primary', ability(byId('chrome_raider'), 'primary', 'projectile').explode!.damage],
  ] as const) {
    const all = facing({ mine: byId(id), change: tough }),
      { w, s, b } = all;
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: b.x + 130, y: b.y + 330, angle: radians(-Math.PI / 2 - 0.4), energy: s.cfg.energy.max });
    const shots = new Set<number>();
    let last = 0,
      biggest = 0;
    for (let i = 0; i < 5 / w.dt; i++) {
      hold(w, w.dt, [{ [slot]: i < 100 }], ...w.ships);
      for (const p of w.projectiles) shots.add(p.id);
      const now = lost(all);
      biggest = Math.max(biggest, now - last);
      last = now;
    }
    assert.ok(biggest > 0, `${id} hits`);
    assert.ok(biggest <= most, `${id} took ${biggest} at once, ${most} a hit`);
  }
});

test('a disc that comes back hits the hull once, whichever of it comes first', () => {
  const once = ability(byId('grid_lightjet'), 'primary', 'projectile').damage,
    tough = { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } };
  let hits = 0;
  for (let deg = -140; deg <= -60; deg += 4) {
    const { w, s, b } = facing({ mine: byId('grid_lightjet'), change: tough });
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: b.x - 150, y: b.y + 150, angle: fromDegrees(deg) });
    w.useAbility(s, 'primary');
    hold(w, 5, [{}], ...w.ships);
    const lost = b.cfg.crew - b.crew + w.parts.reduce((sum, p) => sum + p.maxHp - p.hp, 0);
    assert.ok(lost <= once, `${lost} at ${deg}`);
    if (lost) hits++;
  }
  assert.ok(hits > 5);
});

test('a storm that covers the hull hurts it once a tick, and a light wall as often as any ship', () => {
  const { w, s, b } = facing({ change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } } }),
    left = () => b.crew + w.parts.reduce((sum, p) => sum + p.hp, 0);
  still(w, 0.1);
  const full = left();
  w.add(w.zones, {
    id: w.nextId++,
    kind: 'zone',
    owner: s,
    x: b.x + 60,
    y: b.y,
    vx: 0,
    vy: 0,
    look: 'storm',
    radius: 400,
    dps: 3,
    damage: 0,
    shredsShots: false,
    t: 2,
    duration: 2,
    acc: {},
    hit: {},
    color: '#ffffff',
    alive: true,
  });
  still(w, 2.2);
  assert.ok(Math.abs(full - left() - 6) <= 1, `three a second for two seconds: ${full - left()}`);
  const before = left();
  for (let i = 0; i < 40; i++)
    w.add(w.walls, {
      id: w.nextId++,
      kind: 'wall',
      owner: s,
      x: b.x - 100 + i * 8,
      y: b.y + 40,
      dx: 8,
      dy: 0,
      damage: 3,
      t: 5,
      duration: 5,
      color: '#ffffff',
      alive: true,
    });
  still(w, 0.3);
  assert.equal(before - left(), 3);
});

test('what works on a ship works on it through its parts: corrosion, status effects, drained energy and stolen crew', () => {
  const did = (id: string, slot: 'primary' | 'secondary', seen: (b: Ship, s: Ship) => boolean) => {
    const { w, s, b, part } = facing({
        mine: byId(id),
        change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } },
      }),
      p = part('nose');
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: p.x + p.r + s.r + 60, y: p.y, angle: radians(Math.PI), crew: Math.ceil(s.cfg.crew / 2) });
    let ok = false;
    for (let i = 0; i < 4 / w.dt && !ok; i++) {
      s.energy = s.cfg.energy.max;
      p.rest = 1000;
      hold(w, w.dt, [{ [slot]: i % 80 < 70 }], ...w.ships);
      ok = seen(b, s);
    }
    return ok;
  };
  assert.ok(
    ships.some((cfg) =>
      (['primary', 'secondary'] as const).some((slot) => did(cfg.id, slot, (b) => b.dots.length > 0)),
    ),
    'corrosion',
  );
  assert.ok(
    did('formic_breaker', 'primary', (b) => b.status.freeze > 0),
    'frozen',
  );
  assert.ok(
    did('mire_leech', 'primary', (_, s) => s.crew > Math.ceil(s.cfg.crew / 2)),
    'crew stolen',
  );
});

test('weapons that aim by themselves pass over it while it is behind its escorts', () => {
  const nova = facing({ mine: byId('nova_ascendant'), escort: true }),
    concord = facing({ escort: true });
  for (const { s, b, e } of [nova, concord]) {
    Object.assign(s, { x: b.x + 420, y: 0, angle: radians(Math.PI) });
    Object.assign(e, { x: s.x - 40, y: 190 });
  }
  const gun = nova.s.cfg.primary as BeamAbility,
    lance =
      nova &&
      ((['primary', 'secondary'] as const)
        .map((slot) => concord.s.cfg[slot])
        .find((ab) => ab?.type === 'channel') as ChannelAbility);
  assert.deepEqual(nova.w.autoTargets(nova.s, gun), [nova.e]);
  Object.assign(concord.e, { x: concord.s.x - 330, y: 60 });
  assert.equal(trackedTarget(concord.w, concord.s, { ...lance, trackArc: degrees(60) })?.target, concord.e);
  beat(nova.w, nova.e);
  assert.notDeepEqual(nova.w.autoTargets(nova.s, gun), [], 'and then find it');
});

test('a ship that has got in among its parts comes out again, wherever that was', () => {
  for (const id of ['teardrop_probe', 'umbral_weaver', 'concord_explorer']) {
    for (let x = -118; x <= 182; x += 20)
      for (let y = -78; y <= 82; y += 20) {
        const { w, s, b } = facing({ mine: byId(id) });
        still(w, 0.1);
        quiet(w);
        Object.assign(s, { x: b.x + x, y: b.y + y, vx: 0, vy: 0, crew: s.cfg.crew });
        hold(w, 2.5, [{}], b);
        assert.ok(
          w.arena.distance(s, b) > s.r + b.r - 1 && w.parts.every((p) => w.arena.distance(s, p) > p.r),
          `${id} from ${x}, ${y}`,
        );
      }
  }
});

test('fighters that were turned leave room for new ones', () => {
  const { w, s, b } = facing();
  still(w, 0.1);
  b.crew = 10;
  still(w, 0.2);
  for (const d of w.drones) {
    assert.equal(d.owner, b);
    d.launcher = b;
    d.owner = s;
  }
  b.flagship!.launch = 0;
  for (let i = 0; i < 3; i++) {
    still(w, 0.1);
    b.flagship!.launch = 0;
  }
  assert.ok(w.drones.filter((d) => d.owner === b).length >= fit.hangar.maxActive - 1);
});

test('an Iron Swarm with Kamikaze that dies against one of its parts takes 8 more of its crew', () => {
  const died = (kamikaze: number) => {
    const swarm = byId('iron_swarm'),
      { w, s, b, part } = facing({
        mine: { ...swarm, secondary: { ...ability(swarm, 'secondary', 'buff'), kamikaze } },
      }),
      nose = part('nose');
    b.flagship!.phase = 2;
    b.shield = 0;
    const crew = b.crew;
    Object.assign(s, { crew: 1, x: nose.x + nose.r + s.r + 3, y: nose.y, vx: -400, vy: 0, invuln: 0 });
    run(w, 0.1);
    return [s.alive, crew - b.crew];
  };
  assert.deepEqual(
    [died(0), died(8)],
    [
      [false, 0],
      [false, 8],
    ],
  );
});

test('its escorts only bump into its middle too', () => {
  const { w, b, e } = facing({ escort: true });
  Object.assign(e, { x: b.x, y: b.y + b.r + e.r + 5, vy: -400 });
  run(w, 0.2);
  assert.equal(e.crew, e.cfg.crew);
  assert.ok(e.vy > 0, 'it bounced');
});

test('with only cloaked escorts left, there is still somebody to fight', () => {
  const { w, s, e } = facing({ escort: true });
  e.cloak = 5;
  assert.equal(w.enemyOf(s), e);
});

test('a drone that latched on to its nose goes along as it turns, and lets go at the hull', () => {
  const carrier = ships.find((cfg) =>
      (['primary', 'secondary'] as const).some((slot) => {
        const ab = cfg[slot];
        return ab?.type === 'summon' && ab.drone === 'boarder';
      }),
    )!,
    slot = carrier.primary?.type === 'summon' ? 'primary' : 'secondary';
  const { w, s, b, part } = facing({ mine: carrier }),
    nose = part('nose');
  still(w, 0.1);
  quiet(w);
  Object.assign(s, { x: nose.x + 200, y: 0, angle: radians(Math.PI) });
  w.useAbility(s, slot);
  const [d] = w.drones;
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.step([{}]);
  assert.equal(d.attached, b);
  b.angle = radians(Math.PI / 2);
  w.step([{}]);
  assert.ok(w.arena.distance(d, nose) < nose.r + d.r, 'still on it');
  d.drain = 0;
  w.step([{}]);
  assert.equal(d.attached, null);
  assert.ok(w.arena.distance(d, b) > w.arena.distance(nose, b), 'not at its middle');
});

for (const name of ['nose', 'hangar', 'port', 'starboard', 'engines'] as const) {
  test(`a drone that lets go of its ${name} comes off clear of the whole hull`, () => {
    const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }),
      on = part(name);
    w.useAbility(s, 'secondary');
    w.drones.length = 1;
    const [d] = w.drones;
    for (let way = 0; way < 360; way += 15) {
      w.arena.placeFrom(d, on, fromDegrees(way), on.r);
      latchTo(w, d, b);
      Object.assign(d, { attached: b, returning: false, drain: 0, life: 9 });
      updateDrone(w, d);
      assert.ok(!d.attached && !touchesHull(w, d, b), `from ${way} degrees`);
    }
  });
}

test('a rock that hits a drone on one of its parts destroys the drone', () => {
  const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }),
    nose = part('nose');
  still(w, 0.1);
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones;
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.collide();
  assert.equal(d.attached, b);
  s.x = nose.x + 900; // (out of the rock's way)
  w.step([{}]);
  w.asteroids = [];
  w.spawnAsteroid({ x: nose.x, y: nose.y + nose.r + 28, vx: 0, vy: -400, r: 30 });
  w.collide();
  assert.equal(d.alive, false);
});

test('a boarder that lets go beside the central body comes off clear of the whole hull', () => {
  const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }),
    { centralBody: body } = w;
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones;
  Object.assign(b, { x: body.x + 280, y: body.y });
  moveParts(w);
  w.arena.placeFrom(d, part('port'), fromDegrees(180), part('port').r);
  latchTo(w, d, b);
  Object.assign(d, { attached: b, drain: 0, life: 9 });
  updateDrone(w, d);
  assert.ok(!d.attached && !touchesHull(w, d, b));
});

/** Those that latch on, and who launches them. */
const LAUNCHERS = { leech: 'shard_lattice', boarder: 'ravager_hulk', limpet: 'mire_leech' };
/** A drone of this kind latches on to the flagship, which points this way, where it touches it at `x`, `y` in the flagship's own frame. */
function latchedAt(kind: keyof typeof LAUNCHERS, x: number, y: number, angle = 0) {
  const all = facing({ mine: byId(LAUNCHERS[kind]) }),
    { w, s, b, part } = all;
  b.angle = radians(angle);
  still(w, 0.1);
  s.energy = 99;
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones,
    on = (px: number, py: number) => ({
      x: b.x + px * cos(b.angle) - py * sin(b.angle),
      y: b.y + px * sin(b.angle) + py * cos(b.angle),
    });
  Object.assign(d, on(x, y));
  w.collide();
  const holdsOn = () => !!b.limpets || (d.alive && d.attached === b);
  assert.ok(holdsOn());
  /** Where it holds on now. */
  const place = () => (b.limpets ? limpetPlace(w, b, b.limpets[0]) : { ...on(d.offX!, d.offY!), r: d.r });
  /** These parts are shot off, in one step. */
  const lose = (...names: PartName[]) => {
    for (const name of names) damage(w, part(name), 1000, part(name).x, part(name).y);
    still(w, w.dt);
    assert.deepEqual(b.flagship!.lost, names);
  };
  return { ...all, d, holdsOn, place, lose };
}
const noseTip = (PARTS.nose.x + PARTS.nose.r) * fit.size;

for (const kind of ['leech', 'boarder', 'limpet'] as const) {
  test(`a ${kind} on a part that is shot off stays on what is left of the hull`, () => {
    const { w, b, holdsOn, place, lose } = latchedAt(kind, noseTip, 0);
    lose('nose');
    assert.ok(holdsOn() && touchesHull(w, place(), b));
  });
  test(`a rock can hit a ${kind} whose part was shot off`, () => {
    const { w, s, part, holdsOn, lose } = latchedAt(kind, noseTip, 0),
      hangar = part('hangar');
    lose('nose');
    still(w, w.dt);
    s.x = hangar.x + 900; // (out of the rock's way)
    w.asteroids = [];
    w.spawnAsteroid({ x: hangar.x + hangar.r + 10, y: hangar.y, vx: -400, vy: 0, r: 12 });
    w.collide();
    assert.ok(!holdsOn());
  });
}

for (const name of PART_NAMES)
  test(`a limpet on the ${name} moves no further than to the nearest edge of what is left as that is shot off`, () => {
    const { x, y, r } = PARTS[name],
      { size } = fit;
    for (let way = 0; way < 360; way += 30) {
      const { w, b, place, lose } = latchedAt(
          'limpet',
          (x + r * cos(fromDegrees(way))) * size,
          (y + r * sin(fromDegrees(way))) * size,
          2,
        ),
        was = place();
      lose(name);
      const left = [b, ...w.parts],
        gap = Math.min(...left.map((p) => w.arena.distance(was, p) - p.r)),
        moved = w.arena.distance(was, place());
      assert.ok(touchesHull(w, place(), b), `from ${way} degrees`);
      assert.ok(moved <= Math.max(0, gap) + 0.25 * b.r, `from ${way} degrees: ${moved}, ${gap} from the edge`); // (it sits a little way in from there)
    }
  });

test("where a limpet goes doesn't depend on which of two parts is shot off first", () => {
  const after = (...lost: PartName[]) => {
    const { b, lose } = latchedAt('limpet', -114, 118);
    lose(...lost);
    const [{ x, y }] = b.limpets!;
    return { x, y };
  };
  assert.deepEqual(after('engines', 'port'), after('port', 'engines'));
});

for (const kind of ['leech', 'limpet'] as const)
  test(`a ${kind} on another part stays where it is when a part is shot off`, () => {
    const { b, d, lose } = latchedAt(kind, PARTS.port.x * fit.size, (PARTS.port.y + PARTS.port.r) * fit.size + 5),
      at = () => (b.limpets ? [b.limpets[0].x, b.limpets[0].y] : [d.offX, d.offY]),
      was = at();
    lose('nose');
    assert.deepEqual(at(), was);
  });

test('a boarder lets go on the side of the flagship that it was on', () => {
  const { w, b, d, part } = latchedAt('boarder', PARTS.port.x * fit.size, (PARTS.port.y + PARTS.port.r) * fit.size);
  Object.assign(d, { drain: 0 });
  updateDrone(w, d);
  assert.ok(!d.attached && w.arena.distance(d, part('port')) < w.arena.distance(d, b));
});

/** In shares of the flagship's size: what a limpet at `at` sits on, with `lost` shot off. */
const UNDER: { what: string; at: [number, number]; lost?: PartName[]; on: PartName | 'middle' }[] = [
  { what: 'the middle', at: [0.05, 0.33], on: 'middle' },
  { what: 'the edge of a part', at: [0.82, 0.24], on: 'nose' },
  { what: 'two parts, nearer to the middle of the hangar', at: [0.63, 0], on: 'hangar' },
  { what: 'two parts, nearer to the middle of the nose', at: [0.68, 0], on: 'nose' },
  { what: 'two parts, one of them lost', at: [0.63, 0], lost: ['hangar'], on: 'nose' },
];
for (const {
  what,
  at: [x, y],
  lost = [],
  on,
} of UNDER)
  test(`what sits on ${what} is on the ${on}`, () => {
    const { b } = facing(),
      { size } = fit,
      spot = on === 'middle' ? { x: 0, y: 0, r: b.r / size } : PARTS[on];
    b.flagship!.lost = lost;
    assert.deepEqual(middleUnder(b, { x: x * size, y: y * size, r: 8 }), {
      x: spot.x * size,
      y: spot.y * size,
      r: spot.r * size,
    });
  });
