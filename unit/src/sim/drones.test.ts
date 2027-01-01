// Fighters, swarmers, boarders and crewed drones.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { ability } from '../../support/helpers.ts';
import { config, ships, still, byId, duel, run, hold, weightless, withAbility } from './arena.ts';
import type { Drone, Ship } from '../../../src/sim/sim.ts';
import { damage } from '../../../src/sim/damage.ts';
import { goOff, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { statMultiplier } from '../../../src/sim/ships.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import {
  angleOf,
  fromDegrees,
  normAngle,
  QUARTER_TURN,
  radians,
  times,
  toDegrees,
  turned,
  within,
} from '../../../src/maths/angles.ts';
import { aimAgainstDrift, courseOf } from '../../../src/sim/motion.ts';
import { cos, sin } from '../../../src/maths/trig.ts';
import { boardersOffAWreck } from './drones.set-up.ts';

test('summoned fighters appear and respect maxActive', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  for (let i = 0; i < 4; i++) {
    s.energy = 99;
    s.cd.secondary = 0;
    w.step([{ secondary: true }]);
  }
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').maxActive);
});

test('a launch with room for only some of its drones sends those, for the usual energy and only their crew', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  const ab = ability(s.cfg, 'secondary', 'summon');
  const launch = () => {
    s.energy = 99;
    s.cd.secondary = 0;
    return w.useAbility(s, 'secondary');
  };
  while (w.drones.length < ab.maxActive) launch();
  w.drones.pop();
  s.crew = ab.droneCrew + 1; // enough for one more, not for a full launch
  assert.ok(launch());
  assert.equal(w.drones.length, ab.maxActive);
  assert.equal(s.energy, 99 - ab.energyCost);
  assert.equal(s.crew, 1);
  assert.equal(launch(), false);
});

test('a maxActive of 0 is no limit', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm', {
    aCfg: withAbility('bastion_carrier', 'secondary', { maxActive: 0, crewFromShip: false }),
  });
  for (let i = 0; i < 5; i++) {
    s.energy = 99;
    s.cd.secondary = 0;
    assert.ok(w.useAbility(s, 'secondary'));
  }
  assert.equal(w.drones.length, 5 * ability(s.cfg, 'secondary', 'summon').count);
});

test('a drone sent to replace a lost one goes to its side', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  const launch = () => {
    s.energy = 99;
    s.cd.secondary = 0;
    s.crew = s.crewMax;
    assert.ok(w.useAbility(s, 'secondary'));
  };
  const sides = () => w.drones.map((d) => d.orbitWay).sort();
  launch();
  launch();
  for (const lost of [-1, -1, 1]) {
    w.drones.splice(
      w.drones.findIndex((d) => d.orbitWay === lost),
      1,
    );
    launch();
    assert.deepEqual(sides(), [-1, -1, 1, 1]);
  }
  // Those on their way home don't count.
  w.drones.splice(0, 4, ...w.drones.filter((d) => d.orbitWay > 0));
  for (const d of w.drones) d.returning = true;
  launch();
  assert.deepEqual(
    w.drones
      .slice(2)
      .map((d) => d.orbitWay)
      .sort(),
    [-1, 1],
  );
});

test('spore swarmers fly into the enemy and burst', () => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge');
  t.x = 400;
  w.step([{ secondary: true }]);
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').count);
  for (let i = 0; i < 3 / w.dt && w.drones.length; i++) w.step([{}]);
  assert.equal(w.drones.length, 0);
  assert.ok(t.crew <= t.cfg.crew - ability(s.cfg, 'secondary', 'summon').damage * 2);
});

function carrierWorld() {
  const carrier = byId('bastion_carrier');
  const other = ships.find((s) => s.id !== 'bastion_carrier')!;
  const w = new World(still, [carrier, other], { seed: 3 });
  const [c, o] = w.ships;
  c.x = -1200;
  c.y = 800;
  c.vx = c.vy = 0;
  c.angle = radians(0);
  o.x = 1200;
  o.y = -800;
  o.vx = o.vy = 0;
  c.energy = 99;
  return { w, c, o };
}

test('crewed drones take crew on launch and give it back when they dock', () => {
  const { w, c } = carrierWorld();
  const ab = ability(c.cfg, 'secondary', 'summon');
  assert.equal(ab.crewFromShip, true);
  const before = c.crew;
  assert.ok(w.useAbility(c, 'secondary'));
  const launched = w.drones.filter((d) => d.owner === c);
  assert.equal(c.crew, before - ab.droneCrew * launched.length);
  // Time's up: they fly home and dock.
  for (const d of launched) d.life = 0;
  for (let i = 0; i < 10 / w.dt && w.drones.length; i++) {
    c.vx = c.vy = 0;
    w.step([]);
  }
  assert.equal(w.drones.length, 0);
  assert.equal(c.crew, before);
});

test('a damaged drone returns only the crew that survived', () => {
  const { w, c } = carrierWorld();
  const before = c.crew;
  const crew = ability(c.cfg, 'secondary', 'summon').droneCrew;
  w.useAbility(c, 'secondary');
  const [d1, d2] = w.drones as [Drone, Drone];
  w.damage(d1, 1, d1.x, d1.y); // one hand lost
  w.damage(d2, 99, d2.x, d2.y); // shot down
  assert.equal(d2.alive, false);
  d1.life = 0;
  for (let i = 0; i < 10 / w.dt && w.drones.some((d) => d.alive); i++) {
    c.vx = c.vy = 0;
    w.step([]);
  }
  assert.equal(c.crew, before - crew * 2 + (crew - 1));
});

test('crew coming home never takes a ship past its maximum', () => {
  const { w, c } = carrierWorld();
  w.useAbility(c, 'secondary');
  c.crew = c.crewMax; // made up its losses while they were out
  for (const d of w.drones) d.life = 0;
  for (let i = 0; i < 10 / w.dt && w.drones.length; i++) {
    c.vx = c.vy = 0;
    w.step([]);
  }
  assert.equal(w.drones.length, 0);
  assert.equal(c.crew, c.crewMax);
});

test('a ship will not launch its last crew as drones', () => {
  const { w, c } = carrierWorld();
  const ab = ability(c.cfg, 'secondary', 'summon');
  c.crew = ab.droneCrew * ab.count;
  assert.equal(w.useAbility(c, 'secondary'), false);
  assert.equal(w.drones.length, 0);
});

test('drones die on the planet and bounce off asteroids', () => {
  const { w, c } = carrierWorld();
  w.useAbility(c, 'secondary');
  const [d1, d2] = w.drones as [Drone, Drone];
  d1.x = w.centralBody.x + w.centralBody.r - 2;
  d1.y = w.centralBody.y;
  const a = w.spawnAsteroid({ x: 600, y: 600, vx: 0, vy: 0, r: 30 });
  d2.x = 600 - 30 - d2.r + 2;
  d2.y = 600;
  d2.vx = 300;
  d2.vy = 0;
  w.collide();
  assert.equal(d1.alive, false);
  assert.ok(d2.alive);
  assert.ok(d2.vx < 0, `drone should bounce back, vx=${d2.vx}`);
  assert.ok(a.alive);
});

test('boarders latch on, kill crew, then fly home with whoever is left', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'summon');
  t.x = 400;
  w.step([{ secondary: true }]);
  assert.equal(s.crew, s.cfg.crew - ab.droneCrew * ab.count);
  hold(w, 1.5, [{}], s, t);
  assert.ok(w.drones.every((d) => d.attached === t));
  hold(w, ab.boardTime + 1, [{}], s, t);
  assert.ok(t.crew <= t.cfg.crew - Math.floor(ab.crewPerSecond * ab.boardTime) * ab.count);
  hold(w, 4, [{}], s, t);
  assert.equal(w.drones.length, 0);
  assert.equal(s.crew, s.cfg.crew, 'everyone came home');
});

test('a boarder whose time runs out while latched on lets go, so the planet can stop it on the way home', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  t.x = 400;
  w.step([{ secondary: true }]);
  hold(w, 1.5, [{}], s, t);
  const d = w.drones[0];
  assert.equal(d.attached, t);
  d.life = 0.1;
  hold(w, 0.2, [{}], s, t);
  assert.equal(d.attached, null);
  assert.equal(d.returning, true);
  assert.ok(d.alive && !w.arena.touching(d, t), 'clear of the hull');
  d.x = w.centralBody.x + w.centralBody.r;
  d.y = w.centralBody.y;
  w.collide();
  assert.equal(d.alive, false);
});

test('boarders leave a ship that blows up, clear of its wreck, and head home', () => {
  const { w, t, ab } = boardersOffAWreck();
  assert.equal(w.drones.length, ab.count);
  for (const d of w.drones) assert.ok(d.returning && !d.attached && !w.arena.touching(d, t));
});

test('boarders from a wreck all get home', () => {
  const { w, s, t } = boardersOffAWreck();
  hold(w, 4, [{}], s, t);
  assert.equal(w.drones.length, 0);
  assert.equal(s.crew, s.cfg.crew);
});

test('boarders that did not come off the ship add no crew to it when they come home', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', {
    aCfg: withAbility('ravager_hulk', 'secondary', { crewFromShip: false }),
  });
  t.x = 400;
  s.crew = 10;
  w.step([{ secondary: true }]);
  hold(w, 1.5, [{}], s, t);
  assert.ok(w.drones.length > 0 && w.drones.every((d) => d.attached === t));
  w.damageShip(t, 999);
  hold(w, 4, [{}], s, t);
  assert.equal(w.drones.length, 0);
  assert.equal(s.crew, 10);
});

test('a leech goes with the ship it is latched on to', () => {
  const { w, s, t } = duel('shard_lattice', 'dominion_wedge');
  w.useAbility(s, 'secondary');
  const d = w.drones[0];
  d.x = t.x - t.r;
  d.y = t.y;
  w.collide();
  assert.equal(d.attached, t);
  w.damageShip(t, 999);
  w.step([{}]);
  assert.equal(d.alive, false);
});

test('a boarder flying home does not latch on again', () => {
  const { w, t } = duel('ravager_hulk', 'dominion_wedge');
  w.step([{ secondary: true }]);
  const d = w.drones[0];
  d.returning = true;
  d.x = t.x;
  d.y = t.y;
  w.collide();
  assert.ok(!d.attached);
});

test('a latched drone is not killed by the edge of the planet', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  t.x = 400;
  w.step([{ secondary: true }]);
  hold(w, 1.5, [{}], s, t);
  const d = w.drones[0];
  assert.equal(d.attached, t);
  d.x = w.centralBody.x + w.centralBody.r;
  d.y = w.centralBody.y;
  w.collide();
  assert.ok(d.alive);
});

test('a latched leech drains energy through a shield', () => {
  /** Energy a latched leech takes in half a second. */
  const drained = (shield: number) => {
    const { w, s, t } = duel('shard_lattice', 'tomb_scythe');
    w.useAbility(s, 'secondary');
    const d = w.drones[0];
    d.x = t.x - t.r;
    d.y = t.y;
    w.collide();
    assert.equal(d.attached, t);
    t.shield = shield;
    t.energy = 10;
    hold(w, 0.5, [{}], s, t);
    return 10 + t.cfg.energy.regenPerSecond * 0.5 - t.energy;
  };
  const rate = ability(byId('shard_lattice'), 'secondary', 'summon').drainPerSecond;
  assert.ok(Math.abs(drained(2) - rate * 0.5) < 0.1, `drained ${drained(2)}`);
  assert.equal(drained(2), drained(0));
});

test('a drone without a crew from the ship is gone when its time is up', () => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge');
  t.x = 2000; // too far for the swarm to reach
  w.step([{ secondary: true }]);
  const life = ability(s.cfg, 'secondary', 'summon').droneLifetime;
  hold(w, life - 0.2, [{}], s, ...w.drones);
  assert.ok(w.drones.length > 0, 'still flying');
  run(w, 0.4);
  assert.equal(w.drones.length, 0);
});

/** A Shard Lattice's leech, or a Ravager Hulk's boarder, on the enemy's hull. */
const latched = (launcher: 'shard_lattice' | 'ravager_hulk' = 'shard_lattice') => {
  const { w, s, t } = duel(launcher, 'dominion_wedge');
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const d = w.drones[0];
  Object.assign(d, { x: t.x - t.r, y: t.y });
  w.collide();
  assert.equal(d.attached, t);
  return { w, s, t, d, ab: ability(s.cfg, 'secondary', 'summon') };
};

test('a leech lets go once it has drained the energy it came for', () => {
  const { w, s, t, d, ab } = latched();
  const seconds = ab.drainTotal / ab.drainPerSecond;
  t.energy = 99;
  hold(w, seconds - 0.1, [{}], s, t);
  assert.ok(d.alive);
  hold(w, 0.2, [{}], s, t);
  assert.equal(d.alive, false);
});

test('a leech takes no more than the energy it came for', () => {
  const { w, s, t, d, ab } = latched();
  t.cfg = { ...t.cfg, energy: { ...t.cfg.energy, max: 99, regenPerSecond: 0 } };
  t.energy = 99;
  while (d.alive) hold(w, 0.1, [{}], s, t);
  assert.ok(Math.abs(99 - t.energy - ab.drainTotal) < 1e-6, `${99 - t.energy}`);
});

test('a leech waits on an empty battery, past its own lifetime, until there is energy to take', () => {
  const { w, s, t, d, ab } = latched();
  t.cfg = { ...t.cfg, energy: { ...t.cfg.energy, max: 99, regenPerSecond: 0 } };
  t.energy = 0;
  hold(w, ab.droneLifetime + 1, [{}], s, t);
  assert.ok(d.alive);
  t.energy = 99;
  hold(w, ab.drainTotal / ab.drainPerSecond + 0.1, [{}], s, t);
  assert.equal(d.alive, false);
});

test('two leeches on one empty battery share what comes into it, whichever is first in the list', () => {
  const { w, s, t, d } = latched();
  t.cfg = { ...t.cfg, energy: { ...t.cfg.energy, regenPerSecond: 2 } };
  const other = { ...d, id: w.nextId++ };
  w.drones.push(other);
  t.energy = 0;
  hold(w, 3, [{}], s, t);
  assert.ok(d.drain < 23, `${d.drain}`);
  assert.equal(other.drain, d.drain);
});

test('a leech that drains nothing lets go at once', () => {
  const { w, s, t } = duel('shard_lattice', 'dominion_wedge', {
    aCfg: withAbility('shard_lattice', 'secondary', { drainPerSecond: 0 }),
  });
  w.useAbility(s, 'secondary');
  Object.assign(w.drones[0], { x: t.x - t.r, y: t.y });
  w.collide();
  w.step([{}]);
  assert.equal(w.drones.length, 0);
});

test('an effector turns a leech on its way, but not one that has latched on', () => {
  const turned = (on: boolean) => {
    const { w, s, t, d } = latched();
    t.cfg = { ...t.cfg, secondary: byId('polite_disagreement').secondary };
    if (!on) d.attached = null;
    t.energy = 99;
    assert.ok(w.useAbility(t, 'secondary'));
    return d.owner !== s;
  };
  assert.deepEqual([turned(false), turned(true)], [true, false]);
});

test('fighters called home shoot at the enemy, not at a leech that has latched on', () => {
  const { w, s, t } = duel('bastion_carrier', 'shard_lattice');
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [fighter] = w.drones;
  s.recalled = true;
  w.useAbility(t, 'secondary');
  const leech = w.drones[1];
  Object.assign(leech, { x: s.x + 40, y: s.y, attached: s, offX: 40, offY: 0, drain: 99 });
  Object.assign(fighter, { x: s.x + 150, y: s.y, vx: 0, vy: 0, fireCd: 0 });
  Object.assign(t, { x: s.x + 350, y: s.y });
  w.step([{}]);
  const bolt = w.projectiles.find((p) => p.owner === s);
  assert.ok(bolt && bolt.vx > 0, 'at the ship to the right, away from the leech');
});

test('a boarder still goes home when its lifetime ends', () => {
  const { w, s, t, d } = latched('ravager_hulk');
  d.life = 0.1;
  hold(w, 0.2, [{}], s, t);
  assert.deepEqual([d.attached, d.returning], [null, true]);
});

/** What an enemy can do to a drone right where it is. */
const WEAPONS: Record<string, (w: World, t: Ship, d: Drone) => void> = {
  'a shot': (w, t, d) => {
    const gun = ability(byId('starwing_brawler'), 'primary', 'projectile');
    spawnProjectile(w, t, { x: d.x, y: d.y, angle: radians(0), speed: 0, ab: { ...gun, damage: 9 }, ability: gun });
    w.collide();
  },
  'a blast': (w, t, d) => {
    const bomb = ability(byId('nova_ascendant'), 'secondary', 'projectile');
    goOff(w, spawnProjectile(w, t, { x: d.x, y: d.y, angle: radians(0), speed: 0, ab: bomb, ability: bomb }));
  },
  'a beam': (w, t, d) => {
    t.angle = w.arena.bearing(t, d);
    w.fireBeam(t, { ...ability(byId('ragnarok_ark'), 'primary', 'beam'), damage: 9 }, t.angle);
  },
};
for (const [weapon, fire] of Object.entries(WEAPONS))
  for (const launcher of ['shard_lattice', 'ravager_hulk'] as const) {
    const what = launcher === 'shard_lattice' ? 'leech' : 'boarder';
    test(`${weapon} destroys a ${what} on its way, but not one that has latched on`, () => {
      const survives = (on: boolean) => {
        const { w, t, d } = latched(launcher);
        if (!on) {
          d.attached = null;
          w.arena.place(d, t.x - t.r - 60, t.y);
        }
        fire(w, t, d);
        return d.alive;
      };
      assert.deepEqual([survives(false), survives(true)], [false, true]);
    });
  }

test('a point defense does not aim at a latched drone', () => {
  const { w, t, d } = latched();
  const defense = ability(byId('nova_ascendant'), 'primary', 'beam');
  assert.ok(!w.autoTargets(t, defense).includes(d));
  d.attached = null;
  assert.ok(w.autoTargets(t, defense).includes(d));
});

test('drones die with the ship that launched them', () => {
  for (const id of ['bastion_carrier', 'hive_kraken', 'red_marlin']) {
    const { w, s, t } = duel(id, 'dominion_wedge');
    t.x = 1500;
    w.step([{ secondary: true }]);
    assert.ok(w.drones.length > 0);
    w.damageShip(s, 999);
    w.step([{}]);
    assert.equal(w.drones.length, 0, id);
  }
});

test('fighters hit an enemy that stays put, though they shoot while circling it', () => {
  // large, middling and tiny
  for (const enemy of ['dominion_wedge', 'concord_explorer', 'iron_swarm']) {
    const { w, s, t } = duel('bastion_carrier', enemy, { rules: weightless });
    t.x = 500;
    t.crew = 1000;
    w.useAbility(s, 'secondary');
    const shots = new Set<number>();
    for (let i = 0; i < 10 / w.dt; i++) {
      hold(w, w.dt, [{}], s, t);
      for (const p of w.projectiles) shots.add(p.id);
    }
    const hits = (1000 - t.crew) / ability(s.cfg, 'secondary', 'summon').damage;
    assert.ok(shots.size > 20, `${shots.size} shots at ${enemy}`);
    assert.equal(hits, shots.size - w.projectiles.length, enemy);
  }
});

test('a shot aimed against the drift flies where it is meant to, or square on against a drift too fast to cancel', () => {
  for (const [dx, dy] of [
    [300, 0],
    [-200, 100],
    [50, -250],
    [-10, -90],
  ]) {
    for (const [vx, vy] of [
      [0, 0],
      [260, 0],
      [-150, 200],
      [30, -400],
    ]) {
      const a = aimAgainstDrift(dx, dy, vx, vy, 600);
      const flies = angleOf(cos(a) * 600 + vx, sin(a) * 600 + vy);
      assert.ok(within(normAngle(flies - angleOf(dx, dy)), 1e-9), `${[dx, dy]} from ${[vx, vy]}`);
    }
  }
  assert.ok(within(normAngle(aimAgainstDrift(100, 0, 0, 700, 600) + QUARTER_TURN), 1e-9));
});

test('fighters circle the enemy and shoot at it rather than ramming it', () => {
  const { w, s, t } = duel('bastion_carrier', 'dominion_wedge');
  t.x = 500;
  w.step([{ secondary: true }]);
  hold(w, 2, [{}], s, t); // on their way
  let nearest = Infinity;
  const seen = new Set(w.projectiles);
  for (let i = 0; i < 6 / w.dt; i++) {
    hold(w, w.dt, [{}], s, t);
    for (const d of w.drones) nearest = Math.min(nearest, w.arena.distance(d, t) - t.r);
    for (const p of w.projectiles) seen.add(p);
  }
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').count);
  assert.ok(nearest > 40, `came within ${nearest} of the hull`);
  assert.ok(seen.size > 12, `${seen.size} shots`);
  assert.ok(t.crew < t.cfg.crew);
});

test('a drone on its way home flies round the planet rather than into it', () => {
  for (const id of ['ravager_hulk', 'bastion_carrier'])
    for (const across of [0, 40, -40]) {
      const { w, s, t } = duel(id, 'dominion_wedge', { rules: weightless });
      const { centralBody: body } = w;
      w.arena.place(s, body.x - body.r - 200, body.y);
      t.x = 1500;
      t.y = 1000;
      w.useAbility(s, 'secondary');
      for (const d of w.drones) {
        w.arena.place(d, body.x + body.r + 150, body.y + across);
        d.returning = true;
        d.vx = -d.ab.speed;
        d.vy = 0;
      }
      hold(w, 6, [{}], s, t);
      assert.equal(s.crew, s.crewMax, `${id}, ${across} to the side: everyone is home`);
    }
});

test('a drone comes home to a ship right beside the planet', () => {
  for (const place of [0, 90, 180]) {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
    const { centralBody: body } = w;
    w.arena.placeFrom(s, body, fromDegrees(place), body.r + s.r + 1);
    t.x = 1500;
    t.y = 1000;
    w.useAbility(s, 'secondary');
    for (const d of w.drones) {
      w.arena.place(d, body.x + body.r + 300, body.y);
      d.returning = true;
      d.vx = -d.ab.speed;
      d.vy = 0;
    }
    hold(w, 8, [{}], s, t);
    assert.equal(s.crew, s.crewMax, `ship at ${place} degrees`);
  }
});

test('a drone beside the planet turns straight for a ship on its own side', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  const { centralBody: body } = w;
  w.useAbility(s, 'secondary');
  const [d] = w.drones;
  w.drones.length = 1;
  w.arena.place(s, body.x + 400, body.y);
  t.x = 1500;
  t.y = 1000;
  w.arena.place(d, body.x + 118, body.y - 1);
  Object.assign(d, { returning: true, vx: cos(fromDegrees(230)) * 330, vy: sin(fromDegrees(230)) * 330 });
  const { crew } = s;
  hold(w, 3, [{}], s, t);
  assert.ok(s.crew > crew, 'it docked');
});

test('a drone goes round the planet by the shorter side, and one bigger than its ship does not cut the corner', () => {
  for (const aside of [30, -30]) {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
    const { centralBody: body } = w;
    w.useAbility(s, 'secondary');
    const [d] = w.drones;
    w.arena.place(s, body.x - 600, body.y);
    t.x = 1500;
    t.y = 1000;
    w.drones.length = 1;
    w.arena.place(d, body.x + 400, body.y + aside);
    Object.assign(d, { returning: true, vx: -330, vy: 0 });
    hold(w, 1.2, [{}], s, t);
    assert.ok((d.y - body.y) * aside > 0 && Math.abs(d.y - body.y) > body.r, `${d.y - body.y}, from ${aside}`);
  }
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', {
    aCfg: withAbility('ravager_hulk', 'secondary', { droneRadius: 60 }),
    rules: weightless,
  });
  const { centralBody: body } = w;
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones,
    { crew } = s;
  w.arena.place(s, body.x, body.y + body.r + s.r + 1);
  t.x = 1500;
  t.y = 1000;
  w.arena.place(d, body.x + 500, body.y);
  Object.assign(d, { returning: true, vx: -330, vy: 0 });
  hold(w, 4, [{}], s, t);
  assert.ok(s.crew > crew, 'the big one docked');
});

test('a boarder let go by a ship beside the planet gets home, wherever on the hull it was', () => {
  for (const enemy of ['dominion_wedge', 'grid_lightjet'])
    for (const gap of [1, 15, 40])
      for (const side of [0, 90, 180, 270]) {
        const { w, s, t } = duel('ravager_hulk', enemy, { rules: weightless });
        const { centralBody: body } = w;
        w.useAbility(s, 'secondary');
        w.drones.length = 1;
        const [d] = w.drones,
          { crew } = s;
        w.arena.place(s, body.x - 900, body.y);
        w.arena.place(t, body.x - body.r - t.r - gap, body.y);
        Object.assign(d, {
          attached: t,
          offX: cos(fromDegrees(side)) * t.r,
          offY: sin(fromDegrees(side)) * t.r,
          life: 0,
        });
        hold(w, 5, [{}], s, t);
        assert.ok(s.crew > crew, `${enemy} ${gap} from the planet, at ${side} degrees`);
      }
});

test('a boarder leaving a ship that touches the planet is not put inside it', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  w.useAbility(s, 'secondary');
  const { centralBody: body } = w,
    [d] = w.drones;
  w.arena.place(t, body.x + body.r + t.r, body.y);
  Object.assign(d, { attached: t, offX: -t.r, offY: 0, life: 0 });
  w.step([{}]);
  assert.ok(d.alive && !d.attached && !w.arena.touching(d, body));
});

test('a fighter holds its fire while its bolt would fall short', () => {
  const fires = (speed: number, distance: number, away: number) => {
    const { w, s, t } = duel('bastion_carrier', 'iron_swarm', {
      aCfg: withAbility('bastion_carrier', 'secondary', { speed, count: 1 }),
      rules: weightless,
    });
    w.useAbility(s, 'secondary');
    const [d] = w.drones;
    w.arena.place(d, 0, 600);
    d.vx = -speed;
    d.vy = 0; // flying away from it
    w.arena.place(t, distance, 600);
    t.vx = away;
    d.fireCd = 0;
    w.step([{}]);
    return w.projectiles.length > 0;
  };
  assert.deepEqual([fires(260, 150, 0), fires(260, 300, 0)], [true, false], 'flying away from it');
  assert.equal(fires(260, 215, 0), true, 'the edge of the ship is in reach, though its middle is not');
  assert.deepEqual([fires(260, 150, 250), fires(260, 180, 0)], [false, true], 'and it from the fighter');
  assert.equal(fires(550, 150, 0), false, 'a fast fighter');
});

test('drones leave by the sides of their ship in turn, or beside its nose, set off that way, and find the enemy', () => {
  const ways = {
    mire_leech: [180],
    bastion_carrier: [90, -90],
    ravager_hulk: [90, -90],
    hive_kraken: [90, -90, 180],
    shard_lattice: [0],
  };
  for (const [id, sides] of Object.entries(ways))
    for (const facing of [0, 90, 180, 270]) {
      const { w, s, t } = duel(id, 'talon_interceptor', { rules: weightless });
      s.y = 1100;
      s.angle = fromDegrees(facing);
      w.arena.placeFrom(t, s, s.angle, 300);
      s.energy = 99;
      assert.ok(w.useAbility(s, 'secondary'));
      assert.deepEqual(
        w.drones.map((d) => (Math.round(toDegrees(normAngle(courseOf(d) - s.angle))) + 360) % 360),
        sides.map((a) => (a + 360) % 360),
        `${id} facing ${facing}`,
      );
      for (const d of w.drones)
        assert.ok(w.arena.dx(s, d) * d.vx + w.arena.dy(s, d) * d.vy > 0, `${id} facing ${facing}: on that side of it`);
      const crew = t.crew,
        landed = () => t.limpets || t.crew < crew || w.drones.some((d) => d.attached);
      for (let i = 0; i < 4 / w.dt && !landed(); i++) w.step([{}, {}]);
      assert.ok(landed(), `${id} facing ${facing} gets there`);
    }
});

test('drones launched one by one take turns at the sides, and more than there are sides leave next to each other', () => {
  const [one, five] = [1, 5].map((count) =>
    duel('mire_leech', 'talon_interceptor', {
      rules: weightless,
      aCfg: withAbility('ravager_hulk', 'secondary', { count, maxActive: 5 }),
    }),
  );
  for (let i = 0; i < 3; i++) {
    one.s.energy = 99;
    one.s.cd.secondary = 0;
    assert.ok(one.w.useAbility(one.s, 'secondary'));
  }
  assert.deepEqual(
    one.w.drones.map((d) => Math.sign(d.vy)),
    [1, -1, 1],
  );
  five.s.energy = 99;
  assert.ok(five.w.useAbility(five.s, 'secondary'));
  const ds = five.w.drones;
  assert.equal(ds.length, 5);
  ds.forEach((d, i) => ds.slice(0, i).forEach((e) => assert.ok(five.w.arena.distance(d, e) >= d.r + e.r)));
});

test('boarders that let go of a ship at rest set off away from its hull', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  s.y = t.y = 1100;
  w.arena.placeFrom(t, s, radians(0), 500);
  s.energy = 99;
  assert.ok(w.useAbility(s, 'secondary'));
  const [d] = w.drones;
  for (let i = 0; i < 20 / w.dt && !d.returning; i++) {
    Object.assign(t, { vx: 0, vy: 0 });
    w.step([{}, {}]);
  }
  assert.ok(d.returning && d.alive);
  const off = w.arena.distance(t, d);
  run(w, 0.1);
  assert.ok(w.arena.distance(t, d) > off + 10, `${w.arena.distance(t, d)}, from ${off}`);
});

/** A Leech whose limpets are put right beside the enemy, `n` of them one after another, and where they are on it then. */
function clamp(n: number, setup: (t: Ship) => void = () => {}) {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { rules: weightless });
  setup(t);
  for (let i = 0; i < n; i++) {
    Object.assign(s, { energy: 22 });
    s.cd.secondary = 0;
    assert.ok(w.useAbility(s, 'secondary'));
    Object.assign(w.drones.at(-1)!, { x: t.x - t.r, y: t.y });
    w.step([{}, {}]);
  }
  return { w, s, t };
}

test('a limpet flies to the enemy and clamps on, harming no crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { rules: weightless });
  t.x = 700;
  w.step([{ secondary: true }]);
  hold(w, 4, [{}], s, t);
  assert.deepEqual([t.limpets?.length, w.drones.length, t.crew, s.limpets], [1, 0, t.cfg.crew, undefined]);
});

test('each limpet takes a share of what is left of the turning, thrust and top speed, for as long as the ship lasts, whatever becomes of the Leech', () => {
  const { limpet } = ability(byId('mire_leech'), 'secondary', 'summon');
  for (const n of [1, 3]) {
    const { w, s, t } = clamp(n),
      free = clamp(0);
    s.crew = 1;
    damage(w, s, 5, s.x, s.y);
    assert.equal(s.alive, false);
    const flown = ({ w, t }: { w: World; t: Ship }, key: string) => {
      t.angle = radians(0);
      t.vx = t.vy = 0;
      w.step([{}, { [key]: true }]);
      return key === 'left' ? t.angle : t.vx;
    };
    for (const [key, each] of [
      ['left', limpet!.turnMultiplier],
      ['thrust', limpet!.thrustMultiplier],
    ] as const) {
      const share = flown({ w, t }, key) / flown(free, key);
      assert.ok(Math.abs(share - each ** n) < 1e-6, `${key} with ${n}: ${share}`);
    }
    assert.ok(Math.abs(statMultiplier(t, 'maxSpeedMultiplier') - limpet!.maxSpeedMultiplier ** n) < 1e-9);
    assert.equal(statMultiplier(t, 'damageMultiplier'), 1);
    assert.equal(t.limpets!.length, n);
  }
});

test('a hull has room for only so many limpets, and a shield throws them off', () => {
  const { most } = ability(byId('mire_leech'), 'secondary', 'summon').limpet!,
    full = clamp(most + 2);
  assert.deepEqual([full.t.limpets!.length, full.w.drones.length], [most, 0]);
  const shielded = clamp(1, (t) => {
    t.shield = 5;
  });
  assert.deepEqual([shielded.t.limpets, shielded.w.drones.length], [undefined, 0]);
});

/** A ship with a limpet in its right side, seen from its nose up. */
const limpeted = () =>
  clamp(1, (s) => {
    s.angle = radians(Math.PI / 2);
  });
/** A copy of that world, loaded from a save of it. */
function savedAndLoaded() {
  const one = limpeted(),
    { w } = one;
  const copy = new World(
    weightless,
    w.ships.map((s) => s.cfg),
    { seed: 2 },
  );
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  return { ...one, copy };
}

/** A leech, a boarder or a limpet on the left of the enemy's hull, with no other rocks about. */
const ON_HULL = {
  leech: () => latched('shard_lattice'),
  boarder: () => latched('ravager_hulk'),
  limpet: () => clamp(1),
};
/** A big rock that runs into this ship at `speed`, from the left (-1) or the right (1). */
const rockAt = (w: World, t: Ship, side: number, speed = 400, r = 30) =>
  w.spawnAsteroid({ x: t.x + side * (t.r + r - 2), y: t.y, vx: -side * speed, vy: 0, r });
/** What a big rock does that runs into that ship at `speed` from the left (-1) or the right (1): whether the drone is still on it, and the crew it costs. */
function rockHits(kind: keyof typeof ON_HULL, side: number, speed: number, turnedBy = 0) {
  const { w, t } = ON_HULL[kind]();
  t.angle = turned(t.angle, radians(turnedBy));
  w.step([{}, {}]); // (it settles in its place on the hull)
  t.vx = t.vy = 0;
  const crew = t.crew;
  w.asteroids = [];
  const rock = rockAt(w, t, side, speed),
    hp = rock.hp;
  w.collide();
  return {
    on: !!t.limpets || w.drones.some((d) => d.alive && d.attached === t),
    lost: crew - t.crew,
    rockHurt: !rock.alive || rock.hp < hp,
  };
}
for (const kind of ['leech', 'boarder', 'limpet'] as const) {
  test(`a rock that hits a ${kind} on a hull destroys it, and the ship is not hurt`, () => {
    assert.deepEqual(rockHits(kind, -1, 400), { on: false, lost: 0, rockHurt: true });
  });
  test(`a rock that hits the other side of the hull hurts the ship, and leaves the ${kind} on`, () => {
    const { on, lost } = rockHits(kind, 1, 400);
    assert.ok(on && lost > 0, `${on}, ${lost}`);
  });
  test(`a rock has to hit a ${kind} on a hull at the speed where knocks start to hurt`, () => {
    const { minDamageSpeed } = config.collisions;
    assert.deepEqual(
      [minDamageSpeed - 1, minDamageSpeed].map((speed) => rockHits(kind, -1, speed).on),
      [true, false],
    );
  });
  test(`a ship that turns round brings a ${kind} on its hull to the other side, for a rock to hit`, () => {
    assert.deepEqual(
      [-1, 1].map((side) => rockHits(kind, side, 400, Math.PI).on),
      [true, false],
    );
  });
}

test('a leech keeps its nose to the hull as the ship turns round', () => {
  const { w, t, d } = latched();
  t.angle = turned(t.angle, radians(Math.PI));
  w.step([{}, {}]);
  assert.ok(
    within(normAngle(turned(d.angle, times(w.arena.bearing(d, t), -1))), radians(0.1)),
    `${toDegrees(d.angle)}`,
  );
});

/** `n` leeches in one place on the left of a hull. */
function leeches(n: number) {
  const { w, s, t, d } = latched();
  for (let i = 1; i < n; i++) w.drones.push({ ...d, id: w.nextId++ });
  w.asteroids = [];
  t.vx = t.vy = 0;
  return { w, s, t };
}

test('a rock destroys every drone on the hull that it touches', () => {
  const { w, t } = leeches(2);
  rockAt(w, t, -1);
  w.collide();
  assert.deepEqual(
    w.drones.map((d) => d.alive),
    [false, false],
  );
});

test('a rock that hits a leech and a limpet at once destroys both', () => {
  const { w, t } = leeches(1),
    [limpet] = clamp(1).t.limpets!;
  t.limpets = [{ ...limpet, x: -t.r, y: 0 }];
  t.angle = radians(0);
  rockAt(w, t, -1);
  w.collide();
  assert.deepEqual([w.drones[0].alive, t.limpets], [false, undefined]);
});

test('a drone takes the blow of one rock only', () => {
  const { w, t } = leeches(1),
    crew = t.crew;
  const hit = () => {
    t.vx = t.vy = 0;
    w.asteroids = [];
    rockAt(w, t, -1);
    w.collide();
    return crew - t.crew;
  };
  assert.equal(hit(), 0);
  assert.ok(hit() > 0);
});

test("a rock leaves alone what is on another ship's hull", () => {
  const { w, s, t } = leeches(1),
    crew = s.crew;
  w.arena.place(s, t.x - t.r - s.r - 1, t.y);
  s.vx = s.vy = 0;
  // (The other ship's leech is where the rock hits this one.)
  w.arena.place(w.drones[0], s.x, s.y + s.r);
  w.spawnAsteroid({ x: s.x, y: s.y + s.r + 28, vx: 0, vy: -400, r: 30 });
  w.collide();
  assert.deepEqual([w.drones[0].alive, s.crew < crew], [true, true]);
});

test('a leech that a rock destroys goes up in an explosion', () => {
  const { w, t } = leeches(1);
  rockAt(w, t, -1);
  w.collide();
  assert.ok(w.events.some((e) => e.type === 'explosion' && e.what === 'drone'));
});

test('a rock takes only the limpets that it touches off a hull', () => {
  const { w, t } = clamp(1);
  t.limpets!.push({ ...t.limpets![0], id: 999, x: -t.limpets![0].x });
  rockAt(w, t, -1);
  w.collide();
  assert.deepEqual(
    t.limpets!.map((l) => l.id),
    [999],
  );
});

test('limpets keep their place on a hull that turns', () => {
  const [on] = limpeted().t.limpets!;
  assert.ok(Math.abs(on.x) < 5 && on.y > limpeted().t.r / 2, `${on.x}, ${on.y}`);
});

test('limpets are in a saved world', () => {
  const { t, copy } = savedAndLoaded();
  assert.deepEqual(copy.ships[1].limpets, t.limpets);
});

test("limpets are in a world's fingerprint", () => {
  const { w, copy } = savedAndLoaded();
  assert.equal(hashWorld(copy), hashWorld(w));
  copy.ships[1].limpets = [];
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

test('a limpet an effector turns goes for the ship that sent it', () => {
  const { w, s, t } = duel('mire_leech', 'polite_disagreement', { rules: weightless });
  w.step([{ secondary: true }]);
  const [d] = w.drones;
  Object.assign(d, { owner: t, launcher: s, x: s.x + s.r, y: s.y });
  w.step([{}, {}]);
  assert.deepEqual([s.limpets?.length, s.limpets?.[0].player, s.limpets?.[0].hull], [1, 1, s.cfg.model.color]);
});
