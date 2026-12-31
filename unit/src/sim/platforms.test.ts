// The beam platforms that guard the Dominion's planets in the campaign (src/sim/platforms.ts): how they circle, aim and fire,
// what hurts them, and what they leave alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { degrees, radians, fromDegrees } from '../../../src/maths/angles.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { isAimedAt, placePlatforms } from '../../../src/sim/platforms.ts';
import { trackedTarget } from '../../../src/sim/beams.ts';
import { goOff } from '../../../src/sim/projectiles.ts';
import { damage, together } from '../../../src/sim/damage.ts';
import { byId, hold, run, weightless, seated } from './arena.ts';
import { worldOf } from '../campaign/campaign-player.ts';
import { ability, readJson } from '../../support/helpers.ts';
import type { BeamAbility, ChannelAbility, PlatformConfig, ShipConfig } from '../../../src/config/types.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const loaded = loadConfig(readJson), { game, ships, gauntlet: { upgrades } } = loaded, campaign = campaignRules(loaded);
const shipped = campaign.platforms;

/** Two ships that do nothing, and one platform of the second one's side at the right of the planet, which stays there and is ready to aim. */
function guarded({ spec = {}, a = byId('iron_swarm'), b = byId('chrome_raider'), count = 1 }: { spec?: Partial<PlatformConfig>; a?: ShipConfig; b?: ShipConfig; count?: number } = {}) {
  const w = new World(weightless, [a, b], { seed: 2, platforms: { side: 1, count, spec: { ...shipped, orbitSpeed: degrees(0), ...spec } } }), [s, t] = w.ships, [p] = w.platforms;
  p.orbit = p.angle = radians(0);
  p.rest = 0;
  w.step([{}]);
  for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
  s.x = p.x + 400; s.y = p.y;
  t.x = -1500; t.y = 0; // (behind the planet)
  return { w, s, t, p };
}
/** What happens in the next seconds, with both ships kept where they are. */
function events(w: World, seconds: number): World['events'] {
  w.events.length = 0;
  hold(w, seconds, [{}], ...w.ships);
  return w.events;
}

test('platforms are spread round the planet and circle it at their height', () => {
  const w = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2, platforms: { side: 1, count: 2, spec: { ...shipped, damage: 0 } } }), [p, q] = w.platforms;
  const from = p.orbit, out = w.centralBody.r + shipped.height;
  assert.ok(Math.abs(w.arena.distance(p, q) - 2 * out) < 1e-6, 'across from each other');
  run(w, 10);
  assert.ok(Math.abs(p.orbit - from - fromDegrees(shipped.orbitSpeed * 10)) < 0.01, 'sixty degrees in ten seconds');
  assert.ok(Math.abs(w.arena.distance(p, w.centralBody) - out) < 1e-6);
});

/** So many platforms, the first drawn at the right of the planet, with rocks this big where platforms would be at these angles. */
function amongRocks(count: number, rocks: number[], { r = 40, time = 0 } = {}) {
  const w = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2 }), out = w.centralBody.r + shipped.height;
  for (const at of rocks) w.spawnAsteroid({ x: out * Math.cos(fromDegrees(at)), y: out * Math.sin(fromDegrees(at)), vx: 0, vy: 0, r });
  w.time = time;
  placePlatforms(w, { side: 1, count, spec: shipped }, () => 0);
  return { w, touching: w.platforms.filter((p) => w.asteroids.some((a) => w.arena.touching(p, a))).length, first: w.platforms[0].orbit };
}

test('a platform does not start inside a rock, but a little beside it', () => {
  const { touching, first } = amongRocks(1, [0]);
  assert.equal(touching, 0);
  assert.ok(first !== 0 && Math.abs(first) <= fromDegrees(15), `${first}`);
});

test('a platform turns the other way round where that is nearer', () => {
  const { touching, first } = amongRocks(1, [0, 8, 16]);
  assert.equal(touching, 0);
  assert.ok(first < 0, `${first}`);
});

test('a platform starts across the planet if rocks fill the half where it was drawn', () => {
  const { touching, first } = amongRocks(1, Array.from({ length: 27 }, (_, i) => (i - 13) * 8));
  assert.equal(touching, 0);
  assert.ok(Math.abs(first) > Math.PI / 2, `${first}`);
});

test('a platform that has yet to rise, in the middle of a fight, comes up where it was drawn', () => assert.equal(amongRocks(1, [0], { time: 20 }).first, 0));

test('platforms stay evenly spread when one of them makes way for a rock', () => {
  const { w, touching } = amongRocks(2, [180]), [p, q] = w.platforms;
  assert.equal(touching, 0);
  assert.ok(Math.abs(w.arena.distance(p, q) - 2 * p.out) < 1e-6);
});

test('a platform starts where it was drawn when no rock is there', () => assert.equal(amongRocks(1, [90]).first, 0));

test('a platform starts where it was drawn when there are rocks all round', () => assert.equal(amongRocks(1, Array.from({ length: 36 }, (_, i) => i * 10)).first, 0));

/** A platform and the ship it aims at, the moment after it has fired. */
function justFired() {
  const one = guarded(), { w } = one;
  events(w, shipped.aimSeconds + 0.1);
  return one;
}

test('a platform draws its line for a while before it fires', () => {
  const { w, s, p } = guarded(), crew = s.crew;
  events(w, shipped.aimSeconds - 0.1);
  assert.ok(p.aim > 0);
  assert.equal(s.crew, crew, 'only a warning yet');
});

test('a platform fires once it has aimed', () => {
  const { w, s, p } = guarded(), crew = s.crew;
  events(w, shipped.aimSeconds - 0.1);
  events(w, 0.2);
  assert.equal(s.crew, crew - shipped.damage);
  assert.equal(p.aim, 0);
});

test('a platform rests after it has fired, and then aims again', () => {
  const { w, p } = justFired();
  events(w, shipped.restSeconds - 0.3);
  assert.equal(p.aim, 0, 'it rests');
  events(w, 0.5);
  assert.ok(p.aim > 0, 'and aims again');
});

test('a ship that flies out of the line is missed, as the gun turns slowly while it aims', () => {
  const { w, s, p } = guarded(), crew = s.crew;
  events(w, 0.1);
  assert.ok(p.aim > 0);
  for (let t = 0; t < shipped.aimSeconds + 0.1; t += w.dt) { s.y += 250 * w.dt; w.step([{}]); }
  assert.equal(p.aim, 0);
  assert.ok(p.rest > 0, 'it fired');
  assert.equal(s.crew, crew);
});

test('a platform waits while its enemy is too far away, cloaked or behind the planet', () => {
  const far = guarded({ spec: { range: 390 - 34 } }), cloaked = guarded(), behind = guarded();
  cloaked.s.cloak = 100;
  behind.s.x = -behind.p.x;
  for (const { w, p } of [far, cloaked, behind]) { events(w, 2); assert.equal(p.aim, 0); assert.equal(w.ships[0].crew, w.ships[0].cfg.crew); }
});

test('its beam goes by the ships of its own side, and stops at the first thing it hits', () => {
  const { w, s, t, p } = guarded();
  t.x = p.x + 200; t.y = p.y;
  const [mine, theirs] = [s.crew, t.crew];
  events(w, shipped.aimSeconds + 0.1);
  assert.deepEqual([s.crew, t.crew], [mine - shipped.damage, theirs]);
});

test('shots and beams wear a platform down until it blows up, which wins nothing', () => {
  for (const id of ['iron_swarm', 'concord_explorer']) {
    const { w, s, p } = guarded({ a: byId(id), spec: { hp: 3, damage: 0 } });
    s.x = p.x + 150; s.angle = radians(Math.PI);
    for (let i = 0; i < 12 / w.dt && p.alive; i++) { s.energy = s.cfg.energy.max; hold(w, w.dt, [{ primary: true }], ...w.ships); }
    assert.equal(p.alive, false, id);
    assert.equal(w.platforms.length, 0);
    assert.equal(w.over, false);
  }
});

test('nobody is hurt by the platforms of their own side, nor hurts them', () => {
  for (const id of ['iron_swarm', 'chrome_raider', 'bastion_carrier', 'grid_lightjet', 'nova_ascendant']) {
    const { w, t, p } = guarded({ b: byId(id), spec: { damage: 0 } });
    t.x = p.x + 150; t.y = p.y; t.angle = radians(Math.PI);
    for (let i = 0; i < 3 / w.dt; i++) { t.energy = t.cfg.energy.max; hold(w, w.dt, [{}, { primary: true }], ...w.ships); }
    assert.equal(p.hp, p.maxHp, id);
  }
  const { w, t, p } = guarded({ b: byId('chrome_raider') });
  w.useAbility(t, 'primary');
  const [shell] = w.projectiles;
  Object.assign(shell, { x: p.x, y: p.y });
  goOff(w, shell);
  assert.equal(p.hp, p.maxHp, 'a blast right on it');
  const claw = guarded({ b: byId('scrap_krusha') }), wall = guarded({ b: byId('grid_lightjet') });
  claw.w.useAbility(claw.t, (['primary', 'secondary'] as const).find((one) => (claw.t.cfg[one] as { tether?: unknown }).tether)!);
  Object.assign(claw.w.projectiles[0], { x: claw.p.x, y: claw.p.y });
  wall.w.add(wall.w.walls, { id: wall.w.nextId++, kind: 'wall', owner: wall.t, x: wall.p.x - 20, y: wall.p.y, dx: 40, dy: 0, damage: 3, t: 5, duration: 5, color: '#ffffff', alive: true });
  for (const one of [claw, wall]) { one.w.step([{}]); assert.equal(one.p.hp, one.p.maxHp); }
});

test('every ship has a weapon that wears a platform down, and no use of an ability beside one breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let hurt = 0;
    for (const slot of ['primary', 'secondary'] as const) for (const [away, facing] of [[30, Math.PI], [30, 0 /* it burns what is behind it */], [250, Math.PI]]) {
      const { w, s, p } = guarded({ a: cfg, spec: { damage: 0, hp: 1000 } });
      s.x = p.x + p.r + s.r + away; s.angle = radians(facing);
      for (let i = 0; i < 4 / w.dt; i++) { s.energy = s.cfg.energy.max; hold(w, w.dt, [{ [slot]: i % 80 < 70 /* long enough to charge a beam */ }], ...w.ships); }
      assert.ok(Number.isFinite(p.hp) && Number.isFinite(s.crew) && s.crew <= s.cfg.crew, `${cfg.id} ${slot}`);
      hurt += 1000 - p.hp;
    }
    if (!hurt) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it, as below');
});

test('an explosion hurts a platform once, and so does a disc that comes back', () => {
  for (const id of ['chrome_raider', 'grid_lightjet']) {
    const { w, s, p } = guarded({ a: byId(id), spec: { damage: 0 } }), ab = s.cfg.primary as { damage?: number; explode?: { damage: number } };
    s.x = p.x + 200; s.angle = radians(Math.PI);
    w.useAbility(s, 'primary');
    const shots = w.projectiles.length;
    hold(w, 3, [{}], ...w.ships);
    assert.equal(p.maxHp - p.hp, shots * (ab.explode?.damage ?? ab.damage!), id);
  }
});

test('a nova bomb that passes near an enemy platform goes off and hurts it, one that passes a platform of its own side does not', () => {
  const passing = (side: number) => {
    const { w, s, t, p } = guarded({ a: byId('nova_ascendant'), spec: { damage: 0 } });
    p.side = side;
    Object.assign(s, { x: p.x - 200, y: p.y + p.r + 150, angle: radians(0) }); // (the bomb flies by 150 from its hull)
    w.step([{ secondary: true }]);
    const bomb = w.projectiles.find((q) => q.look === 'nova')!;
    hold(w, 1.6, [{}], s, t);
    return { alive: bomb.alive, hurt: p.maxHp - p.hp };
  };
  assert.deepEqual(passing(1), { alive: false, hurt: ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!.damage });
  assert.deepEqual(passing(0), { alive: true, hurt: 0 });
});

test('a disc that touches a ship and a platform at once hurts each of them once', () => {
  const { w, s, t, p } = guarded({ a: byId('grid_lightjet'), spec: { damage: 0 } });
  Object.assign(t, { x: p.x, y: p.y + p.r + t.r + 1 });
  Object.assign(s, { x: p.x + 200, y: p.y + p.r, angle: radians(Math.PI) });
  w.useAbility(s, 'primary');
  const { damage: once } = s.cfg.primary as { damage: number };
  hold(w, 3, [{}], ...w.ships);
  assert.deepEqual([t.cfg.crew - t.crew, p.maxHp - p.hp], [once, once]);
});

test('a chain reaction goes on from a platform that it destroys', () => {
  const lost = [1, 1000].map((hp) => {
    const { w, s, t, p } = guarded({ a: byId('formic_breaker'), b: byId('basilica_dreadnought'), spec: { damage: 0, hp } });
    w.useAbility(s, 'secondary');
    const [bomb] = w.projectiles, { radius } = bomb.explode!;
    Object.assign(bomb, { x: p.x - radius - p.r + 5, y: p.y, vx: 0, vy: 0 });
    Object.assign(t, { x: p.x + radius, y: p.y });
    together(w, () => goOff(w, bomb));
    return t.cfg.crew - t.crew;
  });
  assert.ok(lost[0] > 0, 'the platform blew up too');
  assert.equal(lost[1], 0, 'too far for the bomb itself');
});

test('point defense fires at a platform only when nothing else is in reach', () => {
  const { w, s, t, p } = guarded({ a: byId('nova_ascendant') }), ab = s.cfg.primary as BeamAbility;
  s.x = p.x + 100;
  assert.deepEqual(w.autoTargets(s, ab), [p]);
  t.x = s.x + 200; t.y = s.y;
  assert.deepEqual(w.autoTargets(s, ab), [t]);
});

test('a computer pilot fires its point defense at an enemy\'s platform', () => {
  const { w, s, p } = guarded({ a: byId('nova_ascendant') });
  s.x = p.x + 100;
  assert.equal(new AIPilot(w, s, 'hard').update().primary, true);
});

test('a claw hits a platform and comes back, and a light wall hurts it', () => {
  const claw = guarded({ a: byId('scrap_krusha'), spec: { damage: 0 } }), wall = guarded({ a: byId('grid_lightjet'), spec: { damage: 0 } });
  claw.s.x = claw.p.x + 150; claw.s.angle = radians(Math.PI);
  const slot = (['primary', 'secondary'] as const).find((one) => (claw.s.cfg[one] as { tether?: unknown }).tether)!;
  claw.w.useAbility(claw.s, slot);
  const [shot] = claw.w.projectiles;
  let least = Infinity;
  for (let i = 0; i < 2 / claw.w.dt && shot.alive; i++) { hold(claw.w, claw.w.dt, [{}], ...claw.w.ships); least = Math.min(least, shot.x - claw.p.x); }
  assert.ok(claw.p.hp < claw.p.maxHp);
  assert.ok(least > 0, 'not through it');
  const { w, s, p } = wall;
  Object.assign(s, { x: p.x + 20, y: p.y - 60, angle: radians(Math.PI / 2) });
  for (let i = 0; i < 2 / w.dt && p.hp === p.maxHp; i++) { s.energy = s.cfg.energy.max; s.y = p.y + 60 + i * 2; s.x = p.x + 20; w.step([{ secondary: true }]); for (const one of w.walls) one.y -= 1; }
  assert.ok(p.hp < p.maxHp);
});

test('a fight is won while platforms are left, and they stand down', () => {
  const { w, s, t, p } = guarded();
  damage(w, t, 1000, t.x, t.y);
  events(w, 0.1);
  assert.equal(p.aim, 0);
  run(w, 5);
  assert.deepEqual([w.over, w.winner, w.platforms.length], [true, 0, 1]);
  assert.equal(s.crew, s.cfg.crew);
});

/** A ship flown into a platform that does no damage of its own, and the platform and where that was. */
function flownInto(id: string, side: number) {
  const { w, p } = guarded({ a: byId(id), b: byId(id), spec: { damage: 0 } }), s = w.ships[side], { x, y } = p, keys = id === 'chrome_raider' ? {} : { primary: true, secondary: true };
  Object.assign(s, { x: p.x + 100, y: p.y, vx: -300, angle: radians(Math.PI), energy: s.cfg.energy.max });
  w.ships[1 - side].x = -1500;
  run(w, 0.6, side ? [{}, keys] : [keys]);
  return { w, s, p, was: [x, y] };
}
const RAMS = [['chrome_raider', 0, false], ['basilica_dreadnought', 0, true], ['basilica_dreadnought', 1, false]] as const;

test('a ship bounces off a platform, which stays on its way', () => {
  for (const [id, side] of RAMS) {
    const { w, s, p, was } = flownInto(id, side);
    assert.ok(w.arena.distance(s, p) >= s.r + p.r - 1, `${id} is not inside it`);
    assert.deepEqual([p.x, p.y], was);
  }
});

test('only an enemy\'s ram hurts a platform', () => {
  for (const [id, side, hurts] of RAMS) {
    const { p } = flownInto(id, side);
    assert.equal(p.hp < p.maxHp, hurts, `${id} of side ${side}`);
  }
});

test('a ramming buff is spent on the platform it hits', () => {
  const { w, p } = guarded({ a: byId('basilica_dreadnought'), spec: { damage: 0 } }), [s] = w.ships;
  run(w, 0.1, [{ secondary: true }]);
  assert.ok(s.buff);
  Object.assign(s, { x: p.x + 100, y: p.y, vx: -300, vy: 0 });
  run(w, 0.5);
  assert.ok(p.hp < p.maxHp);
  assert.equal(s.buff, null);
});

/** A ship of this seat flown hard into a platform that does no damage of its own. */
function bumpedHard(seat: number) {
  const { w, p } = guarded({ a: byId('basilica_dreadnought'), b: byId('basilica_dreadnought'), spec: { damage: 0 } }), s = w.ships[seat];
  s.x = p.x + 100; s.y = p.y; s.vx = -600;
  run(w, 0.3);
  return { s, p };
}
/** A platform that does no damage, with one rock in the world. */
function platformAndRock() {
  const w = new World({ ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } }, [byId('red_marlin'), byId('chrome_raider')], { seed: 2, platforms: { side: 1, count: 1, spec: { ...shipped, orbitSpeed: degrees(0), damage: 0 } } }), [p] = w.platforms, [rock] = w.asteroids;
  return { w, p, rock };
}

test('a hard bump against a platform costs a ship of either side crew, but not the platform', () => {
  for (const seat of [0, 1]) {
    const { s, p } = bumpedHard(seat);
    assert.ok(s.crew < s.cfg.crew);
    assert.equal(p.hp, p.maxHp);
  }
});

test('a rock bounces off a platform', () => {
  const { w, p, rock } = platformAndRock();
  Object.assign(rock, { x: p.x + 150, y: p.y, vx: -200, vy: 0 });
  run(w, 1);
  assert.ok(rock.vx > 0);
});

test('a drone bounces off a platform, and does it no harm', () => {
  const { w, p, rock } = platformAndRock(), [s] = w.ships;
  w.useAbility(s, (['primary', 'secondary'] as const).find((slot) => s.cfg[slot]!.type === 'summon')!);
  const [drone] = w.drones;
  assert.ok(drone);
  rock.x = -2000;
  Object.assign(drone, { x: p.x + 60, y: p.y, vx: -200, vy: 0 });
  w.step([{}]);
  assert.ok(w.arena.distance(drone, p) >= drone.r + p.r - 1 && drone.vx > 0);
  assert.equal(p.hp, p.maxHp);
});

test('platforms go along in a snapshot, and are part of what two games compare', () => {
  const { w, p } = guarded({ count: 2, spec: { orbitSpeed: shipped.orbitSpeed } });
  events(w, 0.5);
  const copy = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2 });
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const world of [w, copy]) run(world, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const field of ['hp', 'aim', 'rest'] as const) {
    const was = p[field];
    p[field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w), field);
    p[field] = was;
  }
});

test('a computer pilot gets out of a line that is drawn at it', () => {
  let hits = 0;
  for (let k = 0; k < 8; k++) {
    const { w, s, p } = guarded({ spec: { restSeconds: 60 } }), pilot = new AIPilot(w, s, 'hard');
    s.angle = radians((k * Math.PI) / 4);
    const crew = s.crew;
    while (p.rest === 0 && w.time < 10) w.step([pilot.update()]);
    if (s.crew < crew) hits++;
  }
  assert.ok(hits <= 3, `hit ${hits} times of 8`);
});

test('a computer pilot behind the planet flies on, whatever line is drawn at it, and none aims through it', () => {
  const { w, s, p } = guarded();
  s.x = -p.x; s.y = p.y;
  p.angle = radians(Math.PI); p.aim = 0.5;
  assert.equal(isAimedAt(w, p, s, 30), false);
  s.x = p.x - 100;
  assert.equal(isAimedAt(w, p, s, 30), true);
});

test('a computer pilot flies around a platform, and doesn\'t shoot at one of its own side', () => {
  for (const i of [0, 1]) {
    const { w, p } = guarded({ a: byId('iron_swarm'), b: byId('iron_swarm'), spec: { damage: 0 } }), s = w.ships[i], pilot = new AIPilot(w, s, 'hard'), other = w.ships[1 - i];
    Object.assign(other, { x: p.x + 100, y: p.y - 900 });
    Object.assign(s, { x: p.x, y: p.y + 80, vx: 0, vy: -150, angle: radians(-Math.PI / 2) });
    const input = pilot.update();
    assert.equal(input.primary, !i, i ? 'its own' : 'an enemy\'s');
    assert.ok(input.left || input.right, 'turns aside');
  }
});

test('the gun finds its target faster than it follows one while it aims, and aims only once it points there', () => {
  const { w, s, p } = guarded();
  p.angle = radians(Math.PI / 2);
  hold(w, 0.5, [{}], ...w.ships);
  assert.ok(Math.abs(p.angle - Math.PI / 2 + (shipped.turnRate * Math.PI) / 360) < 0.05);
  assert.equal(p.aim, 0, 'not there yet');
  events(w, 0.6);
  assert.ok(p.aim > 0);
  Object.assign(s, { x: p.x, y: p.y + 400 });
  const from = p.angle;
  hold(w, 0.3, [{}], ...w.ships);
  assert.ok(Math.abs(p.angle - from - fromDegrees(shipped.aimTurnRate * 0.3)) < 0.02);
});

test('a platform fires at a ship between it and the planet too', () => {
  for (const above of [5, 200]) {
    const { w, s, p } = guarded(), crew = s.crew;
    s.x = w.centralBody.r + s.r + above;
    p.angle = radians(Math.PI);
    events(w, shipped.aimSeconds + 0.1);
    assert.equal(s.crew, crew - shipped.damage, `${above} above the surface`);
  }
});

test('a beam that follows a target stays on a ship, though a platform is nearer', () => {
  const { w, s, t, p } = guarded({ a: byId('concord_explorer') }), ab = (['primary', 'secondary'] as const).map((slot) => s.cfg[slot]).find((one) => one?.type === 'channel' && one.trackArc > 0) as ChannelAbility;
  Object.assign(s, { x: p.x + p.r + 60, y: p.y + p.r + 20, angle: radians(Math.PI) });
  Object.assign(t, { x: s.x - 150, y: s.y + 12 });
  assert.equal(trackedTarget(w, s, ab)?.target, t);
  t.x = -1500;
  assert.equal(trackedTarget(w, s, ab)?.target, p);
});

test('its beam starts at the gun, with a flash, wherever the ships are', () => {
  const { w, p } = guarded(), beams = events(w, shipped.aimSeconds + 0.1).filter((e) => e.type === 'beam');
  assert.equal(beams.length, 1);
  const [e] = beams;
  assert.ok(Math.abs(e.x - p.x - p.r) < 1 && Math.abs(e.y - p.y) < 1);
  assert.deepEqual([e.arc, e.flash], [true, true]);
});

test('no gate opens on a platform', () => {
  const spec = { ...shipped, orbitSpeed: degrees(0), radius: 100, height: 700 }, close: number[] = [];
  for (let seed = 0; seed < 40; seed++) {
    const w = new World(weightless, seated([byId('iron_swarm'), byId('chrome_raider')], { sides: [0, 1] }), { seed, teamFleets: [[byId('iron_swarm'), byId('iron_swarm')], [byId('chrome_raider')]], platforms: { side: 1, count: 30, spec } });
    w.ships[0].invuln = 0;
    damage(w, w.ships[0], 1000, 0, 0);
    for (let i = 0; i < 5 / w.dt && !w.gates.length; i++) w.step([{}]);
    if (w.gates.some((g) => w.platforms.some((p) => w.arena.distance(g, p) < p.r + 30))) close.push(seed);
    assert.ok(w.gates.length, 'a gate');
  }
  assert.deepEqual(close, []);
});

/** Every battle that the campaign has for a place of the Dominion's: the campaign as the fight begins, the choice that led to it, and its world. */
function* everyGuardedBattle() {
  for (const kind of campaign.places) for (const [option, o] of kind.options.entries()) {
    if (!o.guards) continue;
    const c = Campaign.start({ ...campaign, map: { ...campaign.map, worlds: 9 } }, ships, 3, upgrades), at = c.state.places.findIndex((p) => p.kind === kind.id);
    if (at < 0) continue;
    const { row, col } = c.state.places[at];
    Object.assign(c.state, { ark: { row, col } });
    c.state.places[at].visited = true;
    c.uncover(c.state.ark);
    c.act(option);
    if (c.battle) yield { c, at, option, kind, platforms: o.guards.platforms, w: worldOf(game, c.battle) };
  }
}
function guardedBattles() {
  const all = [...everyGuardedBattle()];
  assert.ok(all.length >= 5, `${all.length} battles`);
  return all;
}
const defenses = (c: Campaign, find: Parameters<typeof hexInfo>[2]) => hexInfo(c, c.state.ark, find).facts?.find(([name]) => name === 'Defenses');

test('battles for the Dominion\'s worlds that weaken the flagship have platforms on its side, and others have none', () => {
  let planets = 0;
  for (const { kind, platforms, w } of guardedBattles()) {
    assert.equal(w.platforms.length, platforms ?? 0, kind.id);
    assert.ok(w.platforms.every((p) => p.side === 1));
    if (platforms) { planets++; assert.equal(kind.look, 'planet'); }
  }
  assert.equal(planets, 5);
});

test('a battle for one of the Dominion\'s planets is fought round a planet, unless there is a star or a black hole beside it', () => {
  let seen = 0;
  for (const { c, kind } of guardedBattles()) {
    if (kind.look !== 'planet') continue;
    seen++;
    assert.equal(battleTheme(game, 'normal', c.battle!.seed, c.battle!.setting)!.centralBody!.kind ?? 'planet', c.setting.body ?? 'planet');
  }
  assert.ok(seen);
});

test('the panel tells of a place\'s platforms while its guards are there', () => {
  for (const { c, platforms } of guardedBattles()) {
    assert.equal(defenses(c, (id) => ships.find((s) => s.id === id))?.[1], platforms ? '2 beam platforms. They aim before they fire: get out of the line.' : undefined);
  }
});

test('the panel tells of no platforms once nobody is left who fires them', () => {
  for (const { c, at, option } of guardedBattles()) {
    c.state.battle = null;
    c.state.places[at].guards[option] = [];
    assert.equal(defenses(c, () => undefined), undefined);
  }
});
