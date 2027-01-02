// What a shot does on its way and when it hits: piercing, corrosion, shields, discs that come back, mines that
// drift, and whom a ship's own shots hurt. Other subjects are in projectiles.<subject>.test.ts beside this file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import {
  still,
  weightless,
  byId,
  duel,
  run,
  hold,
  until,
  withAbility,
  put,
  crewLost,
  eventsOf,
  stillAsteroid,
} from '../arena.ts';
import { gather, mirageField } from './projectile.set-up.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Projectile } from '../../../../src/sim/world/entities.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import { speedOf } from '../../../../src/sim/space/motion.ts';
import { radians, fromDegrees } from '../../../../src/maths/angles.ts';

test('caustic missiles keep eating the hull after they hit', () => {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  const corrode = ab.corrode!;
  w.step([{ primary: true }]);
  until(w, () => crewLost(t) > 0, 3);
  assert.equal(crewLost(t), ab.damage);
  run(w, corrode.ticks * corrode.interval + 0.1);
  assert.equal(crewLost(t), ab.damage + corrode.ticks * corrode.damage);
  assert.equal(t.dots.length, 0);
});

test('a needle passes through everything in its path', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 500;
  const asteroid = stillAsteroid(w, 200, 400, 30);
  w.step([{ primary: true }]);
  hold(w, 0.8, [{}], asteroid, t);
  assert.ok(asteroid.hp < asteroid.maxHp || !asteroid.alive);
  assert.equal(crewLost(t), ability(s.cfg, 'primary', 'projectile').damage);
});

test('a piercing shot goes on through a ship to what is behind it, hitting each once', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  const asteroid = stillAsteroid(w, 450, 400, 34),
    hp = asteroid.hp;
  const { damage } = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  hold(w, 0.7, [{}], t, asteroid);
  assert.equal(crewLost(t), damage);
  assert.equal(asteroid.hp, hp - damage);
});

test('a ricochet disc comes back to be caught and refunds energy', () => {
  const drained: ShipConfig = { ...byId('grid_lightjet'), energy: { max: 22, regenPerSecond: 0 } };
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge', { aCfg: drained });
  t.x = 2000;
  const ab = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  const afterThrow = s.energy;
  hold(w, 3, [{}], s);
  assert.ok(eventsOf(w, 'catch').length > 0);
  assert.equal(disc.alive, false);
  assert.equal(s.energy, afterThrow + ab.returns!.refund!);
});

/** A disc on its way back, right at the ship that threw it, and what the next step tells. */
function discAtHand(patch: object, prepare: (s: Ship, disc: Projectile) => void = () => {}): string[] {
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge', {
    aCfg: withAbility('grid_lightjet', 'primary', patch),
    rules: weightless,
  });
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  Object.assign(disc, { x: s.x, y: s.y, age: 2, returning: true });
  t.x = s.x + 100;
  t.y = s.y;
  prepare(s, disc);
  w.drainEvents();
  w.step([]);
  return w.events.map((e) => e.type);
}

test('a disc that is a mine too does not go off as it is caught', () => {
  const events = discAtHand({ triggerRadius: 80 });
  assert.ok(events.includes('catch'));
  assert.ok(!events.includes('explosion'));
});

test('a disc whose ship is gone fizzles out', () =>
  assert.ok(
    discAtHand({}, (s) => {
      s.alive = false;
    }).includes('fizzle'),
  ));

test('a ricochet disc bounces off the planet', () => {
  const { w, s } = duel('grid_lightjet', 'dominion_wedge');
  s.angle = radians(-Math.PI / 2); // straight down at the planet
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  run(w, 0.5);
  assert.ok(disc.alive);
  assert.ok(disc.bounces < ability(s.cfg, 'primary', 'projectile').bounces!);
});

test("a spore mine drops out the back with 80% of the ship's speed, and lasts", () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  s.vx = 200;
  t.x = 1500;
  t.y = 1200; // out of its way
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  assert.ok(mine.x < s.x - s.r, 'behind the ship');
  near(mine.vx, 160, 3, "80% of the ship's speed");
  t.cloak = Infinity; // nothing for it to chase
  hold(w, 60, [{}], t, s);
  assert.ok(mine.alive, 'still around after a minute');
});

/** Flies on until the mine hits (8 s at most), the Leech taken out of the way after half a second so the ships don't meet. */
function untilTheMineHits(w: Fight, leech: Ship, enemy: Ship) {
  const { crew } = enemy;
  for (let i = 0; i < 8 / w.dt && enemy.crew === crew; i++) {
    w.step([{}]);
    if (i === 60) Object.assign(leech, { x: -2000, y: -1000, vx: 0 });
  }
}

// Where the enemy is from the Leech, how fast the Leech flies (to the right), and the enemy's course.
for (const [what, x, leechSpeed, vx, vy] of [
  ['that chases the Leech', -300, 200, 200, 0],
  ['that meets the Leech head-on', 400, 150, -150, 0],
  ['that flies away slowly ahead', 300, 200, 100, 0],
  ['that crosses slowly ahead', 300, 200, 0, 100],
] as const) {
  test(`a spore mine catches a ship ${what}`, () => {
    const { w, s, t } = duel('mine_layer', 'talon_interceptor', { rules: weightless });
    s.vx = leechSpeed;
    Object.assign(t, { x, vx, vy });
    w.step([{ secondary: true }]);
    untilTheMineHits(w, s, t);
    assert.equal(crewLost(t), ability(s.cfg, 'secondary', 'projectile').damage);
  });
}

/** Flies on, the ship kept where it is, until it is hurt or the time is up. */
function heldUntilHit(w: Fight, ship: Ship, seconds: number) {
  const { crew } = ship;
  for (let i = 0; i < seconds / w.dt && ship.crew === crew; i++) hold(w, w.dt, [{}], ship);
}

test('a spore mine never circles a ship that sits still, whichever way it was thrown', () => {
  for (const away of [200, 400])
    for (let angle = 0; angle <= 180; angle += 30)
      for (const leechSpeed of [0, 250]) {
        const { w, s, t } = duel('mine_layer', 'talon_interceptor', { rules: weightless });
        s.vx = leechSpeed;
        put(t, away * Math.cos(fromDegrees(angle)), s.y + away * Math.sin(fromDegrees(angle)));
        w.step([{ secondary: true }]);
        heldUntilHit(w, t, 8);
        assert.ok(crewLost(t) > 0, `enemy ${away} away, ${angle} degrees off the nose, Leech at ${leechSpeed}`);
      }
});

/** Holds the ships where they are for a while, and says how fast the shot got. */
function fastestOver(w: Fight, seconds: number, shot: Projectile, ...ships: Ship[]) {
  let fastest = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    hold(w, w.dt, [{}], ...ships);
    fastest = Math.max(fastest, speedOf(shot));
  }
  return fastest;
}

test('a drifting shot is pulled toward the enemy, but never past its top drift speed', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = put(w.projectiles[0], 0, 1200);
  s.x = -900;
  put(t, 0, 0);
  const fastest = fastestOver(w, 3, mine, t, s);
  assert.ok(mine.vy < 0 && Math.abs(mine.vx) < 1, 'straight at the enemy');
  near(fastest, ab.drift!.maxSpeed, 1, 'reaches its top speed and no more');
});

test('a drifting shot that flies past the enemy loses its sideways speed', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  w.step([{ secondary: true }]);
  const mine = put(w.projectiles[0], 0, 900, { vy: 100 });
  s.x = -900;
  put(t, 1200, 900);
  hold(w, 1.5, [{}], t, s);
  assert.ok(Math.abs(mine.vy) < 20, `still flies up at ${mine.vy}`);
});

test('a mine that has crept up to the enemy goes off', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = put(w.projectiles[0], 0, 400);
  s.x = -900;
  put(t, 0, 400 - (ab.triggerRadius! + t.r + 30));
  hold(w, 3, [{}], t, s);
  assert.equal(mine.alive, false);
  assert.equal(crewLost(t), ab.damage);
});

test('a mine arms before it goes off', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  w.useAbility(s, 'secondary');
  const mine = w.projectiles[0];
  Object.assign(mine, { x: t.x - t.r - 40, y: t.y });
  const arming = still.combat.projectileArmTime * 2;
  run(w, arming - 0.05);
  assert.ok(mine.alive, 'the enemy is close enough, but it is not armed yet');
  assert.equal(crewLost(t), 0);
  run(w, 0.1);
  assert.equal(mine.alive, false);
  assert.equal(crewLost(t), ability(s.cfg, 'secondary', 'projectile').damage);
});

/** Whether a ship is hurt by a bolt of its own, this old, that is right on it. */
const hurtByOwnShot = (ownShotsHurt: boolean, age: number) => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', {
    rules: { ...still, combat: { ...still.combat, ownShotsHurt } },
  });
  w.useAbility(s, 'primary');
  Object.assign(w.projectiles[0], { x: s.x, y: s.y, age });
  w.collide();
  return crewLost(s) > 0;
};
const armTime = still.combat.projectileArmTime;

test('a ship can fly into its own shot once it has armed', () => {
  assert.equal(hurtByOwnShot(true, armTime + 0.01), true);
});

test('a ship is not hurt by its own shot before it has armed', () => {
  assert.equal(hurtByOwnShot(true, armTime - 0.01), false);
});

test('a ship is not hurt by its own shot when own shots are set not to hurt', () => {
  assert.equal(hurtByOwnShot(false, armTime + 0.01), false);
});

/** Each weapon, and what it hits with. */
const WEAPONS = [
  ['chin lasers', 'iron_swarm', 'primary'],
  ['blast shells', 'chrome_raider', 'primary'],
  ['a pulsar lance', 'wraithsong_corsair', 'primary'],
  ['a transporter charge', 'ragnarok_ark', 'secondary'],
  ['caustic missiles', 'hex_bloom', 'primary'],
] as const;
for (const [what, id, slot] of WEAPONS) {
  /** Crew lost to one use of the weapon with `guard` up for 2 seconds (or until a bomb on a timer has gone off), in which it lands, and in the 3 after; then to a second use. */
  const lost = (guard: 'shield' | 'invuln' | null) => {
    const { w, s, t } = duel(id, 'dominion_wedge');
    const landed = () => w.events.some((e) => (e.type === 'hit' || e.type === 'deflect') && e.id === t.id);
    const ab = s.cfg[slot],
      up = ab?.type === 'projectile' && ab.fuse ? ab.lifetime + 0.5 : 2;
    if (guard) t[guard] = up;
    w.step([{ [slot]: true }]);
    hold(w, up - 0.05, [{}], s, t);
    assert.ok(landed(), `${id} landed, ${guard}`);
    hold(w, 3, [{}], s, t);
    const first = crewLost(t);
    s.energy = s.cfg.energy.max;
    w.step([{ [slot]: true }]);
    hold(w, 5, [{}], s, t);
    return [first, crewLost(t) - first];
  };

  test(`a shield or invulnerability stops all that ${what} would do, and only while it is up`, () => {
    const [full, again] = lost(null);
    assert.ok(full > 0 && again === full, id);
    assert.deepEqual(lost('shield'), [0, full], `${id} against a shield`);
    assert.deepEqual(lost('invuln'), [0, full], `${id} against invulnerability`);
  });
}

test('a mirage field decides once per shot whether it passes', () => {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  mirageField(t, 1);
  w.useAbility(s, 'primary');
  const shot = w.projectiles[0];
  Object.assign(shot, { x: t.x - t.r, y: t.y });
  w.collide();
  mirageField(t, 0); // it would be hit now if the field were asked again
  Object.assign(shot, { x: t.x, y: t.y });
  w.collide();
  assert.ok(shot.alive);
  assert.equal(crewLost(t), 0);
});

for (const [what, id, slot] of [
  ['a claw', 'scrap_krusha', 'secondary'],
  ['a corroding shot', 'hex_bloom', 'primary'],
] as const) {
  test(`${what} that destroys the ship leaves nothing on the wreck`, () => {
    const { w, s, t } = duel(id, 'red_marlin', { rules: weightless });
    w.useAbility(s, slot);
    t.crew = 1;
    gather(w, t);
    w.collide();
    assert.equal(t.alive, false);
    assert.deepEqual([s.tether, t.dots.length], [null, 0]);
  });
}
