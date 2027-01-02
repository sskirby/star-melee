// The Dominion's flagship (src/sim/turn/flagship.ts): its parts and what each does, the three phases of its fight, and what hurts it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { degrees, normAngle, radians, fromDegrees } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { trackedTarget } from '../../../../src/sim/beam/targets.ts';
import { damage } from '../../../../src/sim/encounters/damage.ts';
import { hullReach, middleUnder, moveParts, touchesHull } from '../../../../src/sim/ship/flagship-hull.ts';
import { PARTS, PART_NAMES, type PartName } from '../../../../src/sim/world/parts.ts';
import { latchTo } from '../../../../src/sim/drone/boarding.ts';
import { limpetPlace } from '../../../../src/sim/ship/limpets.ts';
import { advanceDrone } from '../../../../src/sim/drone/drone.ts';
import { cos, sin } from '../../../../src/maths/trig.ts';
import { statMultiplier } from '../../../../src/sim/ship/engine.ts';
import {
  byId,
  hold,
  run,
  put,
  crewLost,
  fieldAt,
  stillShot,
  wallAt,
  weightless,
  seated,
  sendWorld,
  standStill,
} from '../arena.ts';
import { openWell } from '../../../../src/sim/projectile/payloads.ts';
import { oneDrone } from '../drone/drone.set-up.ts';
import { ability, readJson } from '../../../support/helpers.ts';
import type { Drone, Ship } from '../../../../src/sim/world/entities.ts';
import type { ShipConfig, Slot } from '../../../../src/config/types.ts';

import { bigShip, quiet, facing, beat, escorted, escortBeaten, desperate } from './flagship.set-up.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const shipped = bigShip(),
  fit = campaign.flagship.fit;

/** A flagship as `facing` gives it. */
type Facing = ReturnType<typeof facing>;

/** Parts that take far more than any test deals out. */
const TOUGH = { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } };

/** What the flagship has lost: crew, and what its parts can take. */
const hurt = ({ w, b }: Pick<Facing, 'w' | 'b'>) => crewLost(b) + w.parts.reduce((sum, p) => sum + p.maxHp - p.hp, 0);

/** No part of the flagship fires. */
const holdFire = (w: Fight) => {
  for (const p of w.parts) p.rest = 1000;
};

/** An ability's key, pressed and let go over and over, at the `i`th step. */
const tapping = (slot: Slot, i: number) => [{ [slot]: i % 80 < 70 }];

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
  for (const at of [b, part('port')]) damage(w, at, 50);
  assert.deepEqual([crewLost(b), part('port').hp], [0, fit.hp.battery]);
});

test('while an escort is left, only the nose gun fires', () => {
  const { w, s } = escorted();
  assert.ok(crewLost(s) > 0, 'the nose gun');
  assert.equal(w.projectiles.length, 0, 'not the batteries');
});

test('once the last escort is beaten, the parts can be shot', () => {
  const { w, part } = escortBeaten();
  damage(w, part('port'), 1);
  assert.equal(part('port').hp, fit.hp.battery - 1);
});
/** Then, with its nose gun ready, it stayed so for as long as its shield lasts. `each` looks after every step. */
function shieldSpent(each: (all: ReturnType<typeof facing>) => void = () => {}) {
  const all = desperate(),
    { w, b, part } = all;
  standStill(w, 0.5);
  part('nose').rest = 0;
  for (let i = 0; i < fit.rage.shieldSeconds / w.dt; i++) {
    b.energy = b.cfg.energy.max;
    standStill(w, w.dt);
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
  standStill(w, 0.5);
  assert.equal(w.drones.filter((d) => d.type === 'fighter').length, fit.hangar.count);
});

test("a desperate flagship's nose gun is silent", () => {
  shieldSpent(({ part }) => assert.equal(part('nose').aim, 0, 'an enemy right ahead'));
});

test('a flagship stays desperate, with no more fighters out than it can have', () => {
  const { w, b } = shieldSpent();
  standStill(w, 25);
  assert.ok(w.drones.filter((d) => d.alive).length <= fit.hangar.maxActive);
  assert.equal(b.flagship!.phase, 3);
});

/** This part of the flagship has been shot off. `before`: the flagship's crew until then. */
function shotOff(name: PartName) {
  const all = facing();
  standStill(all.w, 0.1);
  const p = all.part(name),
    before = all.b.crew;
  damage(all.w, p, 1000);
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
  standStill(w, 8);
  assert.equal(s.crew, crew);
});

test('without its hangar the flagship launches no fighters, even desperate', () => {
  const { w, b } = shotOff('hangar');
  b.crew = 5;
  standStill(w, 3);
  assert.equal(w.drones.length, 0);
});

/** The most shots there were at once, in so long. */
function mostShots(w: Fight, seconds: number) {
  let most = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    standStill(w, w.dt);
    most = Math.max(most, w.projectiles.length);
  }
  return most;
}

for (const [name, fires] of [
  ['port', false],
  ['starboard', true],
] as const) {
  test(`without its ${name} battery the flagship ${fires ? 'still fires' : 'fires nothing'} to its left`, () => {
    const { w, s, b } = shotOff(name);
    Object.assign(s, { x: b.x - 80, y: b.y + 450 });
    assert.equal(mostShots(w, 4) > 0, fires);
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

test('with every part gone it fights on', () => {
  const { w, b, part } = facing();
  standStill(w, 0.1);
  for (const name of PART_NAMES) damage(w, part(name), 1000);
  standStill(w, 0.1);
  assert.deepEqual(
    [w.parts.length, b.alive, b.flagship!.phase],
    [0, true, b.crew <= b.cfg.crew * fit.rage.crewShare ? 3 : 2],
  );
});

test('with its middle beaten all of the flagship goes', () => {
  const { w, b } = facing();
  standStill(w, 0.1);
  beat(w, b);
  assert.deepEqual([b.alive, w.parts.length], [false, 0]);
  run(w, 5);
  assert.deepEqual([w.over, w.winner], [true, OURS]);
});

/** The nose gun is ready to fire at the ship ahead, and the batteries hold their fire. */
function noseReady() {
  const all = facing(),
    nose = all.part('nose');
  nose.rest = 0;
  quiet(all.w);
  return { ...all, nose };
}

test('the nose gun draws its line before it fires', () => {
  const { w, s, nose } = noseReady();
  standStill(w, fit.nose.aimSeconds - 0.1);
  assert.ok(nose.aim > 0);
  assert.equal(crewLost(s), 0, 'only a warning yet');
  standStill(w, 0.3);
  assert.equal(crewLost(s), fit.nose.damage);
});

test('the nose gun turns only so far', () => {
  const { w, s, b, nose } = noseReady();
  standStill(w, fit.nose.aimSeconds - 0.1);
  standStill(w, 0.3); // it has fired at the ship ahead
  Object.assign(s, { x: b.x + 100, y: b.y + 700 });
  standStill(w, 6);
  assert.equal(nose.aim, 0, 'too far to its side');
  assert.ok(Math.abs(normAngle(nose.angle - b.angle)) <= (fit.nose.arc * Math.PI) / 360 + 1e-9);
});

test("the batteries can't hit what is right behind it", () => {
  const { w, s, b } = facing();
  Object.assign(s, { x: b.x - 400, y: b.y });
  standStill(w, 8);
  assert.equal(crewLost(s), 0);
});

/** The flagship is in this phase of its fight, and launches no fighters. */
function inPhase(b: Ship, phase: 2 | 3) {
  b.flagship!.phase = phase;
  b.flagship!.launch = 1000;
  if (phase === 3) b.crew = 10;
}

/** The crew that a ship just ahead of the nose loses as the flagship runs into it. */
function lostToARam(phase: 2 | 3) {
  const { w, s, b, part } = facing({ change: { hangar: { ...fit.hangar, every: 1000 } } });
  standStill(w, 0.1);
  holdFire(w);
  inPhase(b, phase);
  Object.assign(s, { x: part('nose').x + part('nose').r + s.r + 5, y: part('nose').y });
  b.vx = 100;
  run(w, 0.3);
  return crewLost(s);
}

test('desperate, it hurts whoever it runs into', () => {
  const [calm, angry] = [lostToARam(2), lostToARam(3)];
  assert.equal(angry - calm, fit.rage.ramDamage);
});

/** Puts the ship flying into the flagship, just touching: into its nose, or from the side into its middle, with the parts gone. */
function pressAgainst({ w, s, b, part }: Facing, at: 'nose' | 'middle') {
  if (at === 'nose') {
    const nose = part('nose');
    put(s, nose.x + nose.r + s.r - 1, nose.y, { vx: -200 });
  } else {
    put(s, b.x, b.y + b.r + s.r - 1, { vy: -200 });
    for (const one of w.parts) one.alive = false;
  }
}

for (const at of ['nose', 'middle'] as const)
  test(`desperate, it rams a ship pressed against its ${at} once, not at every step`, () => {
    const all = facing({ mine: byId('basilica_dreadnought') }),
      { w, s, b } = all;
    standStill(w, 0.1);
    quiet(w);
    inPhase(b, 3);
    let hits = 0;
    for (let i = 0; i < 10; i++) {
      // (it is pressed against it for a sixth of a second)
      pressAgainst(all, at);
      const { crew } = s;
      w.step([{}]);
      if (crew - s.crew >= fit.rage.ramDamage) hits++;
    }
    assert.equal(hits, 1);
  });

test('desperate, it never hurts its own escorts', () => {
  const { w, b, e, part } = facing({ escort: true });
  Object.assign(e, { x: part('nose').x + part('nose').r + e.r + 5, y: 0 });
  b.vx = 200;
  run(w, 0.3);
  assert.equal(crewLost(e), 0);
});

/**
 * A flagship with tough parts, after four seconds of this ship using one ability again and again, from `away` beyond
 * the nose and facing `angle`.
 */
function besideItsNose(mine: ShipConfig, slot: Slot, away: number, angle: number) {
  const all = facing({ mine, change: TOUGH }),
    { w, s, part } = all,
    nose = part('nose');
  standStill(w, 0.1);
  Object.assign(s, { x: nose.x + nose.r + s.r + away, y: nose.y, angle: radians(angle) });
  holdFire(w);
  for (let i = 0; i < 4 / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    standStill(w, w.dt, tapping(slot, i));
  }
  return { ...all, nose };
}

test('every ship can shoot a part off it, and no use of an ability beside it breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let done = 0;
    for (const slot of ['primary', 'secondary'] as const)
      for (const [away, angle] of [
        [30, Math.PI],
        [30, 0],
        [250, Math.PI],
      ]) {
        const all = besideItsNose(cfg, slot, away, angle);
        assert.ok(Number.isFinite(all.nose.hp) && Number.isFinite(all.b.crew), `${cfg.id} ${slot}`);
        done += hurt(all);
      }
    if (!done) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it');
});

test('it keeps all of its hull off the planet', () => {
  const { w, b, part } = facing();
  standStill(w, 0.1);
  Object.assign(b, { x: w.centralBody.r + fit.size * 1.6, y: 0, angle: radians(Math.PI), vx: -150 });
  for (let i = 0; i < 3 / w.dt; i++) {
    w.step([{}]);
    assert.ok(w.arena.distance(part('nose'), w.centralBody) >= part('nose').r + w.centralBody.r - 5);
  }
  assert.ok(b.vx > 0, 'it bounced');
});

test('it smashes asteroids without a scratch', () => {
  const w = new Fight(
      { ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } },
      seated([byId('iron_swarm'), shipped], { sides: [OURS, THEIRS] }),
      { seed: 2 },
    ),
    [, b] = w.ships,
    [asteroid] = w.asteroids;
  w.step([{}]);
  put(b, 600, 0, { invuln: 0, shield: 0 });
  put(asteroid, 600, b.r + asteroid.r - 1, { vy: -300 });
  w.step([{}]);
  assert.equal(crewLost(b), 0);
});

test('its hull bounces off a singularity too', () => {
  const { w, s, b, part } = facing(),
    engines = part('engines');
  const at = { x: engines.x - engines.r - 60, y: engines.y };
  openWell(w, stillShot(w, s, at, ability(byId('singularity_frigate'), 'secondary', 'projectile')));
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
  standStill(w, 3);
  beat(w, w.ships[2]);
  damage(w, part('port'), 1000);
  standStill(w, 1);
  const copy = facing({ escort: true }).w;
  sendWorld(w, copy);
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

/** The most that one step takes from the flagship, as the ship uses an ability for a while and then lets it be. */
function biggestBlow(all: Facing, slot: Slot) {
  const { w } = all;
  let last = 0,
    biggest = 0;
  for (let i = 0; i < 5 / w.dt; i++) {
    standStill(w, w.dt, [{ [slot]: i < 100 }]);
    const now = hurt(all);
    biggest = Math.max(biggest, now - last);
    last = now;
  }
  return biggest;
}

for (const [id, slot, most] of [
  ['nova_ascendant', 'secondary', ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!.damage],
  ['teardrop_probe', 'secondary', ability(byId('teardrop_probe'), 'secondary', 'blink').pathDamage],
  [
    'dawnstar_battleship',
    'secondary',
    4 * ability(byId('dawnstar_battleship'), 'secondary', 'beam').damage /* (with all of its energy) */,
  ],
  ['chrome_raider', 'primary', ability(byId('chrome_raider'), 'primary', 'projectile').explode!.damage],
] as const)
  test(`what hits an area, pierces or arcs hurts the hull once, at the nearest part: the ${slot} of ${id}`, () => {
    const all = facing({ mine: byId(id), change: TOUGH }),
      { w, s, b } = all;
    standStill(w, 0.1);
    quiet(w);
    Object.assign(s, { x: b.x + 130, y: b.y + 330, angle: radians(-Math.PI / 2 - 0.4), energy: s.cfg.energy.max });
    const biggest = biggestBlow(all, slot);
    assert.ok(biggest > 0, `${id} hits`);
    assert.ok(biggest <= most, `${id} took ${biggest} at once, ${most} a hit`);
  });

/** What the flagship has lost to one disc, thrown from behind and to its left at this angle, once it is back. */
function lostToADisc(deg: number) {
  const all = facing({ mine: byId('grid_lightjet'), change: TOUGH }),
    { w, s, b } = all;
  standStill(w, 0.1);
  quiet(w);
  Object.assign(s, { x: b.x - 150, y: b.y + 150, angle: fromDegrees(deg) });
  w.useAbility(s, 'primary');
  standStill(w, 5);
  return hurt(all);
}

test('a disc that comes back hits the hull once, whichever of it comes first', () => {
  const once = ability(byId('grid_lightjet'), 'primary', 'projectile').damage;
  let hits = 0;
  for (let deg = -140; deg <= -60; deg += 4) {
    const lost = lostToADisc(deg);
    assert.ok(lost <= once, `${lost} at ${deg}`);
    if (lost) hits++;
  }
  assert.ok(hits > 5);
});

/** A flagship with tough parts, and what its crew and parts can still take. */
function toughFlagship() {
  const all = facing({ change: TOUGH }),
    { w, b } = all,
    left = () => b.crew + w.parts.reduce((sum, p) => sum + p.hp, 0);
  standStill(w, 0.1);
  return { ...all, left };
}

test('a storm that covers the hull hurts it once a tick', () => {
  const { w, s, b, left } = toughFlagship();
  const full = left();
  fieldAt(w, s, { x: b.x + 60, y: b.y }, 'storm', { radius: 400, dps: 3, t: 2, duration: 2 });
  standStill(w, 2.2);
  assert.ok(Math.abs(full - left() - 6) <= 1, `three a second for two seconds: ${full - left()}`);
});

test('a light wall hurts the hull as often as any ship', () => {
  const { w, s, b, left } = toughFlagship();
  const before = left();
  for (let i = 0; i < 40; i++)
    wallAt(w, s, { x: b.x - 100 + i * 8, y: b.y + 40 }, { dx: 8, damage: 3, t: 5, duration: 5 });
  standStill(w, 0.3);
  assert.equal(before - left(), 3);
});

/** Whether this is ever so, as a ship with half its crew uses one ability on the nose, again and again. */
function onTheNose(id: string, slot: Slot, seen: (b: Ship, s: Ship) => boolean) {
  const { w, s, b, part } = facing({ mine: byId(id), change: TOUGH }),
    nose = part('nose');
  standStill(w, 0.1);
  quiet(w);
  Object.assign(s, {
    x: nose.x + nose.r + s.r + 60,
    y: nose.y,
    angle: radians(Math.PI),
    crew: Math.ceil(s.cfg.crew / 2),
  });
  let ok = false;
  for (let i = 0; i < 4 / w.dt && !ok; i++) {
    s.energy = s.cfg.energy.max;
    nose.rest = 1000;
    standStill(w, w.dt, tapping(slot, i));
    ok = seen(b, s);
  }
  return ok;
}

test('what corrodes a ship corrodes it through its parts', () => {
  assert.ok(
    ships.some((cfg) =>
      (['primary', 'secondary'] as const).some((slot) => onTheNose(cfg.id, slot, (b) => b.dots.length > 0)),
    ),
  );
});

test('what freezes a ship freezes it through its parts', () => {
  assert.ok(onTheNose('formic_breaker', 'primary', (b) => b.status.freeze > 0));
});

test('what steals crew from a ship steals it through its parts', () => {
  assert.ok(onTheNose('mire_leech', 'primary', (_, s) => s.crew > Math.ceil(s.cfg.crew / 2)));
});

/** The ship is ahead of the flagship, looking back at it past an escort of the flagship's. */
function pastAnEscort(mine?: ShipConfig) {
  const all = facing({ mine, escort: true }),
    { s, b, e } = all;
  Object.assign(s, { x: b.x + 420, y: 0, angle: radians(Math.PI) });
  Object.assign(e, { x: s.x - 40, y: 190 });
  return all;
}

test('point defense passes over it while it is behind its escorts', () => {
  const { w, s, e } = pastAnEscort(byId('nova_ascendant'));
  assert.deepEqual(w.autoTargets(s, ability(s.cfg, 'primary', 'beam')), [e]);
});

test('point defense finds it once its escort is beaten', () => {
  const { w, s, e } = pastAnEscort(byId('nova_ascendant'));
  beat(w, e);
  assert.notDeepEqual(w.autoTargets(s, ability(s.cfg, 'primary', 'beam')), []);
});

test('a beam that tracks by itself passes over it while it is behind its escorts', () => {
  const { w, s, e } = pastAnEscort();
  const lance = ability(s.cfg, 'primary', 'channel');
  Object.assign(e, { x: s.x - 330, y: 60 });
  assert.equal(trackedTarget(w, s, { ...lance, trackArc: degrees(60) })?.target, e);
});

for (const id of ['teardrop_probe', 'umbral_weaver', 'concord_explorer'])
  test(`${id}, having got in among its parts, comes out again, wherever that was`, () => {
    for (let x = -118; x <= 182; x += 20)
      for (let y = -78; y <= 82; y += 20) {
        const { w, s, b } = facing({ mine: byId(id) });
        standStill(w, 0.1);
        quiet(w);
        put(s, b.x + x, b.y + y, { crew: s.cfg.crew });
        hold(w, 2.5, [{}], b);
        assert.ok(
          w.arena.distance(s, b) > s.r + b.r - 1 && w.parts.every((p) => w.arena.distance(s, p) > p.r),
          `${id} from ${x}, ${y}`,
        );
      }
  });

/** The other side has turned every drone of the flagship's. */
function turnFighters({ w, s, b }: Facing) {
  for (const d of w.drones) {
    assert.equal(d.owner, b);
    d.launcher = b;
    d.owner = s;
  }
}

test('fighters that were turned leave room for new ones', () => {
  const all = facing(),
    { w, b } = all;
  standStill(w, 0.1);
  b.crew = 10;
  standStill(w, 0.2);
  turnFighters(all);
  b.flagship!.launch = 0;
  for (let i = 0; i < 3; i++) {
    standStill(w, 0.1);
    b.flagship!.launch = 0;
  }
  assert.ok(w.drones.filter((d) => d.owner === b).length >= fit.hangar.maxActive - 1);
});

/** An Iron Swarm with this much Kamikaze dies against the nose: whether it lives, and the crew the flagship loses. */
function diedAgainstItsNose(kamikaze: number) {
  const swarm = byId('iron_swarm'),
    { w, s, b, part } = facing({
      mine: { ...swarm, secondary: { ...ability(swarm, 'secondary', 'buff'), kamikaze } },
    }),
    nose = part('nose');
  b.flagship!.phase = 2;
  b.shield = 0;
  const crew = b.crew;
  put(s, nose.x + nose.r + s.r + 3, nose.y, { vx: -400, crew: 1, invuln: 0 });
  run(w, 0.1);
  return [s.alive, crew - b.crew];
}

test('an Iron Swarm with Kamikaze that dies against one of its parts takes 8 more of its crew', () => {
  assert.deepEqual(
    [diedAgainstItsNose(0), diedAgainstItsNose(8)],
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
  assert.equal(crewLost(e), 0);
  assert.ok(e.vy > 0, 'it bounced');
});

test('with only cloaked escorts left, there is still somebody to fight', () => {
  const { w, s, e } = facing({ escort: true });
  e.cloak = 5;
  assert.equal(w.enemyOf(s), e);
});

/** A ship that sends boarders, and the slot it sends them from. */
function boardingShip() {
  const carrier = ships.find((cfg) =>
    (['primary', 'secondary'] as const).some((slot) => {
      const ab = cfg[slot];
      return ab?.type === 'summon' && ab.drone === 'boarder';
    }),
  )!;
  const slot: Slot = carrier.primary?.type === 'summon' ? 'primary' : 'secondary';
  return { carrier, slot };
}

/** A boarder has latched on to the side of the nose, and the flagship has then turned a quarter. */
function turnedWithABoarderOnItsNose() {
  const { carrier, slot } = boardingShip();
  const all = facing({ mine: carrier }),
    { w, s, b, part } = all,
    nose = part('nose');
  standStill(w, 0.1);
  quiet(w);
  Object.assign(s, { x: nose.x + 200, y: 0, angle: radians(Math.PI) });
  w.useAbility(s, slot);
  const [d] = w.drones;
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.step([{}]);
  assert.equal(d.attached, b);
  b.angle = radians(Math.PI / 2);
  w.step([{}]);
  return { ...all, d, nose };
}

test('a drone that latched on to its nose goes along as it turns', () => {
  const { w, d, nose } = turnedWithABoarderOnItsNose();
  assert.ok(w.arena.distance(d, nose) < nose.r + d.r, 'still on it');
});

test('a drone that latched on to its nose lets go at the hull', () => {
  const { w, b, d, nose } = turnedWithABoarderOnItsNose();
  d.drain = 0;
  w.step([{}]);
  assert.equal(d.attached, null);
  assert.ok(w.arena.distance(d, b) > w.arena.distance(nose, b), 'not at its middle');
});

/** A drone latches on to the flagship where it is, with nothing to drain, so that its next move lets it go. */
function latchAndLetGo(w: Fight, d: Drone, b: Ship) {
  latchTo(w, d, b);
  Object.assign(d, { attached: b, returning: false, drain: 0, life: 9 });
  advanceDrone(w, d);
}

for (const name of ['nose', 'hangar', 'port', 'starboard', 'engines'] as const) {
  test(`a drone that lets go of its ${name} comes off clear of the whole hull`, () => {
    const { w, s, b, part } = facing({ mine: byId('ravager_hulk') }),
      on = part(name);
    const d = oneDrone(w, s);
    for (let way = 0; way < 360; way += 15) {
      w.arena.placeFrom(d, on, fromDegrees(way), on.r);
      latchAndLetGo(w, d, b);
      assert.ok(!d.attached && !touchesHull(w, b, d), `from ${way} degrees`);
    }
  });
}

test('an asteroid that hits a drone on one of its parts destroys the drone', () => {
  const { w, s, b, part } = facing({ mine: byId('ravager_hulk') }),
    nose = part('nose');
  standStill(w, 0.1);
  const d = oneDrone(w, s);
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.collide();
  assert.equal(d.attached, b);
  s.x = nose.x + 900; // (out of the asteroid's way)
  w.step([{}]);
  w.asteroids = [];
  w.spawnAsteroid({ x: nose.x, y: nose.y + nose.r + 28, vx: 0, vy: -400, r: 30 });
  w.collide();
  assert.equal(d.alive, false);
});

test('a boarder that lets go beside the central body comes off clear of the whole hull', () => {
  const { w, s, b, part } = facing({ mine: byId('ravager_hulk') }),
    { centralBody: body } = w;
  const d = oneDrone(w, s);
  Object.assign(b, { x: body.x + 280, y: body.y });
  moveParts(w);
  w.arena.placeFrom(d, part('port'), fromDegrees(180), part('port').r);
  latchAndLetGo(w, d, b);
  assert.ok(!d.attached && !touchesHull(w, b, d));
});

/** Those that latch on, and who launches them. */
const LAUNCHERS = { leech: 'shard_lattice', boarder: 'ravager_hulk', limpet: 'mire_leech' };
/** A drone of this kind latches on to the flagship, which points this way, where it touches it at `x`, `y` in the flagship's own frame. */
function latchedAt(kind: keyof typeof LAUNCHERS, x: number, y: number, angle = 0) {
  const all = facing({ mine: byId(LAUNCHERS[kind]) }),
    { w, s, b, part } = all;
  b.angle = radians(angle);
  standStill(w, 0.1);
  s.energy = 99;
  const d = oneDrone(w, s),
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
    for (const name of names) damage(w, part(name), 1000);
    standStill(w, w.dt);
    assert.deepEqual(b.flagship!.lost, names);
  };
  return { ...all, d, holdsOn, place, lose };
}
const noseTip = (PARTS.nose.x + PARTS.nose.r) * fit.size;

for (const kind of ['leech', 'boarder', 'limpet'] as const) {
  test(`a ${kind} on a part that is shot off stays on what is left of the hull`, () => {
    const { w, b, holdsOn, place, lose } = latchedAt(kind, noseTip, 0);
    lose('nose');
    assert.ok(holdsOn() && touchesHull(w, b, place()));
  });
  test(`an asteroid can hit a ${kind} whose part was shot off`, () => {
    const { w, s, part, holdsOn, lose } = latchedAt(kind, noseTip, 0),
      hangar = part('hangar');
    lose('nose');
    standStill(w, w.dt);
    s.x = hangar.x + 900; // (out of the asteroid's way)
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
      assert.ok(touchesHull(w, b, place()), `from ${way} degrees`);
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
  advanceDrone(w, d);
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
