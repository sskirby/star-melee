// Bombs: the transporter charge that appears beside its target, the nova bomb, and what a blast does to all around it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { byId, weightless, duel, run, hold, withAbility, put, crewLost, decoyAt, stillAsteroid } from '../arena.ts';
import { newestShot, shotOf } from './projectile.set-up.ts';
import type { Input, ShipConfig } from '../../../../src/config/types.ts';
import { shootDown } from '../../../../src/sim/projectile/hits.ts';
import { radians } from '../../../../src/maths/angles.ts';

/** A transporter charge just sent at an enemy that drifts along. */
const transported = () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = 600;
  t.vx = 30;
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  return { w, t, ab, bomb: w.projectiles[0] };
};

test('a transporter charge appears beside the enemy and drifts with it', () => {
  const { w, t, bomb } = transported();
  assert.equal(w.projectiles.length, 1);
  assert.ok(w.arena.distance(bomb, t) < t.r + bomb.r + 20);
  assert.equal(bomb.vx, t.vx);
});

test('a transporter charge blows up when its fuse runs out, and not before', () => {
  const { w, t, ab } = transported();
  run(w, ab.lifetime - 0.1);
  assert.equal(crewLost(t), 0);
  run(w, 0.2);
  assert.equal(w.projectiles.length, 0);
  assert.equal(crewLost(t), ab.explode!.damage);
});

/** What a transporter charge costs an enemy that is at top speed as it arrives, and presses these keys while it waits. */
const lostAtTopSpeed = (keys: (seconds: number) => Partial<Input>) => {
  const { w, t } = duel('ragnarok_ark', 'concord_explorer', { rules: weightless });
  t.vx = t.cfg.maxSpeed;
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  while (w.projectiles.length) w.step([{}, keys(w.time)]);
  w.step([{}, {}]);
  return crewLost(t);
};
const transporterBlast = shotOf('ragnarok_ark', 'secondary').explode!.damage;

test('a transporter charge still catches an enemy that drifts on at top speed', () => {
  assert.equal(
    lostAtTopSpeed(() => ({})),
    transporterBlast,
  );
});

test('a transporter charge still catches an enemy that flies straight on at top speed', () => {
  assert.equal(
    lostAtTopSpeed(() => ({ thrust: true })),
    transporterBlast,
  );
});

test('even at top speed there is time to turn away from a transporter charge', () => {
  assert.equal(
    lostAtTopSpeed((seconds) => ({ thrust: true, left: seconds > 0.3 && seconds < 1 })),
    0,
  );
});

test('a transporter charge needs the enemy in range and costs nothing without it', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = ability(s.cfg, 'secondary', 'projectile').range! + 300;
  const e = s.energy;
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 0);
  assert.ok(s.energy >= e);
});

test('a nova bomb hurts everyone in the blast, its owner too', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  s.angle = radians(Math.PI);
  t.x = 160; // the bomb goes off on the planet side, both ships inside
  s.cfg = { ...s.cfg, secondary: { ...ab, lifetime: 0.05 } };
  w.step([{ secondary: true }]);
  run(w, 0.1);
  assert.equal(crewLost(t), ab.explode!.damage);
  assert.equal(crewLost(s), ab.explode!.damage);
});

const novaBlast = shotOf('nova_ascendant', 'secondary').explode!;

/**
 * Throws a nova bomb that flies past an enemy at rest, `gap` from its hull, and is level with it `ahead` of us. Says how far off it is
 * when it blows, along its way, and how far off our ship is clear of the blast.
 */
function throwPast(gap: number, ahead: number, patch: object = {}) {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', {
    aCfg: withAbility('nova_ascendant', 'secondary', patch),
    rules: weightless,
  });
  put(t, s.x + ahead, s.y + t.r + gap);
  w.step([{ secondary: true }]);
  const bomb = w.projectiles[0];
  hold(w, 3, [{}], s, t);
  assert.equal(bomb.alive, false);
  return { at: bomb.x - s.x, clear: novaBlast.radius + s.r, own: crewLost(s), theirs: crewLost(t) };
}

test('a nova bomb goes off near an enemy that it would miss, on its way past', () => {
  const passing = throwPast(novaBlast.proximity! - 20, 450);
  assert.ok(passing.at > passing.clear && passing.at < 450, `${passing.at}`);
  assert.deepEqual([passing.own, passing.theirs], [0, novaBlast.damage]);
});

test('a nova bomb flies on past an enemy beyond its trigger distance, to the end of its time', () => {
  assert.ok(throwPast(novaBlast.proximity! + 20, 300).at > 500);
});

test('a nova bomb holds until its own ship is out of the blast', () => {
  const near = throwPast(novaBlast.proximity! - 60, 250);
  assert.ok(near.at > near.clear && near.at < near.clear + 10, `${near.at}`);
  assert.deepEqual([near.own, near.theirs], [0, novaBlast.damage]);
});

// A tweak can leave the blast smaller than the trigger distance.
test('a nova bomb with a small blast never goes off out of its own reach', () => {
  const small = throwPast(-20, 450, { explode: { ...novaBlast, radius: 100 } });
  assert.deepEqual([small.own, small.theirs], [0, novaBlast.damage]);
});

test('a nova bomb that spares its owner does not wait for it to get clear', () => {
  const { hurtsOwner: _, ...harmless } = novaBlast;
  const near = throwPast(novaBlast.proximity! - 60, 250, { explode: harmless });
  assert.ok(near.at < near.clear - 50, `${near.at}`);
});

test('a nova bomb on a timer does not go off early', () => {
  assert.ok(throwPast(novaBlast.proximity! - 60, 300, { fuse: true }).at > 500);
});

/** A bomb level with us and `ahead` of us, that old, with a talon (or a decoy) 100 above it. Does it go off in the next step? */
function trips({ age = 1, ahead = 600, ally = false, drone = false, dead = false }) {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor', { rules: weightless });
  w.step([{ secondary: true }]);
  const bomb = w.projectiles[0];
  put(bomb, s.x + ahead, s.y, { age });
  put(t, bomb.x, bomb.y + 100 + t.r);
  if (ally) t.side = s.side;
  if (dead) s.alive = false;
  if (drone) {
    decoyAt(w, t, { x: bomb.x, y: bomb.y + 100 });
    t.x = bomb.x + 1500;
  }
  w.step([]);
  return !bomb.alive;
}
const TRIGGERS: [string, Parameters<typeof trips>[0], boolean][] = [
  ['an enemy ship sets off a nova bomb', {}, true],
  ['a nova bomb just thrown is not armed yet', { age: 0.1 }, false],
  ['an ally does not set off a nova bomb', { ally: true }, false],
  ['an enemy drone sets off a nova bomb', { drone: true }, true],
  ['a nova bomb waits while its own ship is in the blast', { ahead: 250 }, false],
  ['a nova bomb does not wait for the wreck of its own ship', { ahead: 250, dead: true }, true],
];
for (const [name, at, goesOff] of TRIGGERS) test(name, () => assert.equal(trips(at), goesOff));

/** A transporter charge shot down among both sides' ships, drones and shots, and an asteroid tough enough to outlast it. */
function blown() {
  const ark: ShipConfig = { ...byId('ragnarok_ark'), primary: byId('hive_kraken').secondary }; // with drones of its own
  const { w, s, t } = duel('ragnarok_ark', 'bastion_carrier', { aCfg: ark, rules: weightless });
  const blast = ability(ark, 'secondary', 'projectile').explode!;
  w.useAbility(s, 'secondary');
  const bomb = w.projectiles[0];
  w.useAbility(t, 'secondary');
  w.useAbility(s, 'primary');
  w.useAbility(t, 'primary');
  const enemyDrone = w.drones.find((d) => d.owner === t)!,
    ownDrone = w.drones.find((d) => d.owner === s)!;
  const [shell, farShell] = w.projectiles.filter((p) => p.owner === t);
  const ownShot = Object.assign(newestShot(w), { owner: s });
  const asteroid = stillAsteroid(w, 0, 0, 40),
    hp = blast.damage + 5;
  asteroid.hp = hp;
  const { x, y } = bomb;
  Object.assign(t, { x: x + 100, y });
  Object.assign(s, { x: x - 60, y });
  Object.assign(asteroid, { x, y: y + 80 });
  for (const e of [enemyDrone, ownDrone, shell, ownShot]) Object.assign(e, { x, y: y - 50, vx: 0, vy: 0 });
  Object.assign(farShell, { x, y: y - blast.radius - farShell.r - 5 });
  shootDown(w, bomb);
  return { s, t, blast, enemyDrone, ownDrone, shell, farShell, ownShot, asteroid, hp };
}

test('a blast hurts an enemy ship, whose crew are also short of those gone in its drones', () => {
  const { t, blast } = blown(),
    { droneCrew, count } = ability(t.cfg, 'secondary', 'summon');
  assert.equal(crewLost(t), blast.damage + droneCrew * count);
});

test('a blast pushes a ship straight away from it', () => {
  const { t } = blown();
  assert.ok(t.vx > 0 && Math.abs(t.vy) < 1e-9, `${t.vx}, ${t.vy}`);
});

test('a blast hurts and pushes asteroids', () => {
  const { asteroid, hp, blast } = blown();
  assert.equal(asteroid.hp, hp - blast.damage);
  assert.ok(asteroid.vy > 0);
});

test('a blast kills enemy drones and wipes out enemy shots', () => {
  const { enemyDrone, shell } = blown();
  assert.equal(enemyDrone.alive, false);
  assert.equal(shell.alive, false);
});

test('a blast leaves alone what is out of its reach', () => assert.ok(blown().farShell.alive));

test("a blast spares its own side's ship, drones and shots", () => {
  const { s, ownDrone, ownShot } = blown();
  assert.deepEqual([crewLost(s), s.vx, ownDrone.alive, ownShot.alive], [0, 0, true, true]);
});
