// Area pulses, gravity wells and storms, and the status effects that shots and
// fields leave on a ship.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { byId, duel, run, hold, weightless } from './arena.ts';
import type { Ship, SimEvent } from '../../../src/sim/sim.ts';
import type { Ability, Input, ShipConfig } from '../../../src/config/types.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ABILITIES } from '../../../src/config/abilities/index.ts';
import { radians } from '../../../src/maths/angles.ts';
import { fireProjectiles, shootDown } from '../../../src/sim/projectiles.ts';

test('a singularity opens a gravity well that pulls ships in', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge');
  t.x = 2000; t.y = 900; // well out of the way
  s.angle = radians(Math.PI / 2);
  w.step([{ secondary: true }]);
  for (let i = 0; i < 1.2 / w.dt && !w.wells.length; i++) w.step([{}]);
  assert.equal(w.wells.length, 1);
  const well = w.wells[0];
  t.x = well.x + 200; t.y = well.y; t.vx = t.vy = 0;
  for (let i = 0; i < 30; i++) w.step([{}]);
  assert.ok(t.vx < -20, `vx ${t.vx}`);
  for (let i = 0; i < well.duration / w.dt; i++) w.step([{}]);
  assert.equal(w.wells.length, 0);
});

test('a stasis web bleeds off the target\'s speed', () => {
  const { w, t } = duel('stasis_warden', 'iron_swarm');
  t.vy = 300;
  for (let i = 0; i < 0.5 / w.dt; i++) { t.x = 250; t.y = 400; w.step([{ secondary: true }]); }
  assert.ok(Math.abs(t.vy) < 300 * 0.6, `vy ${t.vy}`);
});

test('the point-of-view gun swaps the target\'s left and right', () => {
  const { w, s, t } = duel('golden_improbability', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.invert > 0);
  const a0 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle < a0, 'pressing left turned it right');
  run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
  const a1 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle > a1, 'back to normal');
});

/** An enemy just caught in a shutdown field. */
function caughtInAField() {
  const { w, s, t } = duel('hex_bloom', 'talon_interceptor');
  w.step([{ secondary: true }, {}]);
  assert.ok(t.status.shutdown > 0);
  return { w, s, t };
}

test('a shutdown field leaves the enemy drifting with no controls', () => {
  const { w, t } = caughtInAField(), e = t.energy;
  w.step([{}, { thrust: true, left: true, primary: true }]);
  assert.ok(t.vx <= 0, 'no thrust (only the planet pulling)');
  assert.equal(t.angle, 0);
  assert.equal(w.projectiles.length, 0);
  assert.ok(t.energy >= e);
});

test('a shutdown ends, and the ship\'s systems come back up', () => {
  const { w, s, t } = caughtInAField();
  run(w, ability(s.cfg, 'secondary', 'area').status!.duration);
  const v0 = t.vx;
  w.step([{}, { thrust: true }]);
  assert.ok(t.vx > v0 + 1);
});

test('the effector turns enemy missiles and drones on their owner', () => {
  const { w, s, t } = duel('polite_disagreement', 'talon_interceptor');
  t.x = 600; t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  for (let i = 0; i < 2 / w.dt && w.arena.distance(torp, s) > 150; i++) w.step([{}]);
  w.step([{ secondary: true }]);
  assert.equal(torp.owner, s);
  const crew = t.crew;
  for (let i = 0; i < 4 / w.dt && torp.alive; i++) w.step([{}]);
  assert.ok(t.crew < crew, 'its own torpedo came back for it');
  assert.equal(s.crew, s.cfg.crew);
});

test('a turned shot or drone takes the colour of the effector, in whichever slot it is', () => {
  const polite = byId('polite_disagreement');
  for (const [cfg, slot] of [[polite, 'secondary'], [{ ...polite, primary: polite.secondary, secondary: polite.primary }, 'primary']] as const) {
    const { w, s, t } = duel('polite_disagreement', 'bastion_carrier', { aCfg: cfg });
    w.useAbility(t, 'primary'); w.useAbility(t, 'secondary');
    const things = [...w.projectiles, ...w.drones];
    for (const e of things) { e.x = s.x + 60; e.y = s.y; }
    w.useAbility(s, slot);
    assert.ok(w.drones.length && w.projectiles.length);
    for (const e of things) { assert.equal(e.owner, s); assert.equal(e.color, polite.secondary!.color, `${e.kind}, ${slot}`); }
  }
});

test('shots and drones turned by the effector do not use up the limit of a ship of the same kind, unless it launched them', () => {
  const launches = (cfg: ShipConfig, steal: 'nobody' | 'thief' | 'and back') => {
    const { w, s, t } = duel(cfg.id, cfg.id, { aCfg: cfg, bCfg: cfg, rules: weightless });
    const { maxActive } = cfg.primary as { maxActive: number };
    t.x = 2000;
    const fill = (i: number, ship: Ship) => {
      const input: Partial<Input>[] = [{}, {}];
      input[i] = { primary: true };
      for (let k = 0; k < 2 / w.dt; k++) { ship.energy = ship.cfg.energy.max; w.step(input); }
    };
    const out = () => [...w.projectiles, ...w.drones].filter((e) => e.alive);
    fill(1, t);
    const theirs = out();
    assert.equal(theirs.length, maxActive);
    const turn = (thief: Ship) => {
      for (const e of theirs) { e.x = thief.x + 50; e.y = thief.y; }
      thief.energy = thief.cfg.energy.max;
      w.useAbility(thief, 'secondary');
      assert.ok(theirs.every((e) => e.owner === thief), 'all turned');
    };
    if (steal !== 'nobody') turn(s);
    if (steal === 'and back') turn(t);
    const shooter = steal === 'and back' ? t : s;
    let launched = 0;
    while (launched <= maxActive) {
      shooter.energy = shooter.cfg.energy.max;
      shooter.cd.primary = 0;
      if (!w.useAbility(shooter, 'primary')) break;
      launched++;
    }
    assert.equal(launched, steal === 'and back' ? 0 : maxActive, `${cfg.primary!.type}, stolen by ${steal}`);
  };
  const knives = byId('polite_disagreement');
  const drones: ShipConfig = { ...knives, primary: { ...ABILITIES.summon.defaults, name: 'Drones', type: 'summon', crewFromShip: false } as Ability };
  for (const cfg of [knives, drones]) for (const steal of ['nobody', 'thief', 'and back'] as const) launches(cfg, steal);
});

test('letting go of the fire key bursts the ship\'s own crystal, not one it turned with the effector', () => {
  const cfg = { ...byId('shard_lattice'), secondary: byId('polite_disagreement').secondary };
  const { w, s, t } = duel(cfg.id, cfg.id, { aCfg: cfg, bCfg: cfg, rules: weightless });
  w.step([{}, { primary: true }]); // the other ship's first, so that is the one found first
  w.step([{ primary: true }, { primary: true }]);
  const [stolen, own] = w.projectiles;
  assert.deepEqual([own.owner, stolen.owner], [s, t]);
  Object.assign(stolen, { x: s.x, y: s.y + 100 });
  s.energy = s.cfg.energy.max;
  w.useAbility(s, 'secondary');
  assert.equal(stolen.owner, s);
  const pilot = new AIPilot(w, s);
  Object.assign(own, { x: -1000, y: 400 });
  Object.assign(stolen, { x: t.x, y: t.y + 60 }); // only a pilot that takes it for its own would let go now
  assert.equal(pilot.update().primary, true);
  w.step([{}, { primary: true }]);
  assert.deepEqual([own.alive, stolen.alive], [false, true]);
});

test('a pulse catches a shot whose edge is inside it, as it does a ship', () => {
  const caught = (clear: number) => {
    const { w, s, t } = duel('concord_explorer', 'talon_interceptor');
    const reach = ability(s.cfg, 'secondary', 'area').radius;
    t.x = s.x + 1500; t.y = s.y; // out of the pulse itself
    w.step([{}, { primary: true }]);
    const shot = w.projectiles[0];
    // Park the shot beside the ship with its edge `clear` units outside the pulse.
    shot.r = 20;
    shot.x = s.x; shot.y = s.y + reach + shot.r + clear;
    shot.vx = s.vx; shot.vy = s.vy;
    w.step([{ secondary: true }]);
    return !shot.alive;
  };
  assert.equal(caught(-5), true, 'edge 5 inside, centre 15 outside');
  assert.equal(caught(5), false, 'edge 5 outside');
});

test('a psionic storm lingers and burns whoever stays in it', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const zone = ability(s.cfg, 'secondary', 'projectile').zone!;
  t.x = 300;
  while (!w.zones.length && w.time < 1) w.step([{ secondary: true }]); // (until it hits)
  assert.equal(w.zones.length, 1);
  const crew = t.crew;
  hold(w, 2, [{}], t);
  assert.ok(Math.abs(crew - t.crew - zone.damagePerSecond * 2) <= 1, `lost ${crew - t.crew}`);
  run(w, zone.duration);
  assert.equal(w.zones.length, 0);
});

test('the flash rifle locks the target\'s helm', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.freeze > 0);
  w.step([{}, { left: true, thrust: true }]);
  assert.equal(t.angle, 0);
  assert.ok(t.vx > 0, 'engines still work');
});

test('each area pulse is drawn the way it works, unless its config picks a look', () => {
  const lookOf = (id: string, cfg = byId(id)) => {
    const { w } = duel(id, 'talon_interceptor', { aCfg: cfg });
    w.drainEvents();
    w.step([{ secondary: true }, {}]);
    const e = w.drainEvents().find((x: SimEvent) => x.type === 'pulse');
    return e?.type === 'pulse' ? e.look : undefined;
  };
  assert.equal(lookOf('concord_explorer'), 'deflector');
  assert.equal(lookOf('hex_bloom'), 'emp');
  assert.equal(lookOf('polite_disagreement'), 'glyphs');
  const cfg = byId('concord_explorer');
  assert.equal(lookOf('concord_explorer', { ...cfg, secondary: { ...cfg.secondary, look: 'plain' } as Ability }), 'plain');
});

/** The Bastion Carrier fires its flak ring with the dominion wedge `at` this far to its right, and steps until the first shells burst. */
function flakVolley(at: number) {
  const d = duel('bastion_carrier', 'dominion_wedge');
  const { w, t } = d;
  t.x = at;
  w.step([{ primary: true }]);
  for (let i = 0; i < 1 / w.dt && !w.zones.length; i++) w.step([{}]);
  return { ...d, flak: ability(d.s.cfg, 'primary', 'projectile').flak! };
}

test('a flak shell bursts at the end of its life into a cloud that hits each enemy once', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const shells = ability(s.cfg, 'primary', 'projectile');
  assert.equal(w.zones.length, shells.count, 'every shell of the ring burst');
  assert.ok(w.zones.every((z) => z.look === 'flak' && z.radius === flak.radius));
  assert.ok(Math.abs(w.time - shells.lifetime) < 2 * w.dt, `burst at ${w.time}`);
  const cloud = w.zones[0];
  const crew = t.crew;
  t.x = cloud.x; t.y = cloud.y;
  hold(w, flak.duration / 2, [{}], t);
  assert.equal(crew - t.crew, flak.damage, 'hit once however long it stays');
  run(w, flak.duration);
  assert.equal(w.zones.length, 0, 'the clouds clear');
});

test('a flak shell that touches an enemy bursts there, without hitting it twice', () => {
  const { w, s, t, flak } = flakVolley(250);
  assert.ok(w.time < ability(s.cfg, 'primary', 'projectile').lifetime - 0.1, `burst at ${w.time}`);
  assert.equal(w.zones.length, 1);
  hold(w, flak.duration, [{}], t);
  assert.equal(t.cfg.crew - t.crew, flak.damage);
});

test('a flak cloud shreds the enemy shots that fly into it and spares its own side', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const [home, target] = w.zones;
  // The enemy fires from outside the ring straight in through one cloud...
  const ox = s.x, oy = s.y;
  const out = Math.hypot(target.x - ox, target.y - oy);
  const ux = (target.x - ox) / out, uy = (target.y - oy) / out;
  t.x = target.x + ux * (flak.radius + 120); t.y = target.y + uy * (flak.radius + 120);
  t.angle = radians(Math.atan2(-uy, -ux)); t.vx = t.vy = 0;
  // ...while the carrier sits in another of its own.
  s.x = home.x; s.y = home.y; s.vx = s.vy = 0;
  const crew = s.crew;
  w.step([{}, { primary: true }]);
  const incoming = w.projectiles.filter((p) => p.owner === t);
  assert.ok(incoming.length > 0);
  hold(w, 0.4, [{}], s);
  assert.ok(incoming.every((p) => !p.alive), 'the enemy shots were shot down');
  assert.ok(incoming.every((p) => Math.hypot(p.x - target.x, p.y - target.y) <= flak.radius + p.r + 20), 'in the cloud');
  assert.equal(s.crew, crew, 'the carrier is not hurt by its own flak');
});

test('a flak shell that is shot down bursts', () => {
  const { w, s } = duel('bastion_carrier', 'dominion_wedge');
  w.step([{ primary: true }]);
  const shell = w.projectiles.find((p) => p.owner === s)!;
  shootDown(w, shell);
  assert.equal(w.zones.length, 1);
  assert.equal(w.zones[0].look, 'flak');
  assert.equal(w.zones[0].x, shell.x);
});

test('a singularity charge that hits a drone opens its well there', () => {
  const { w, t } = duel('singularity_frigate', 'red_marlin');
  t.x = 300;
  w.useAbility(t, 'secondary');
  const decoy = w.drones[0];
  Object.assign(decoy, { x: 150, y: 400, vx: 0, vy: 0 });
  t.y = 1000; // only the decoy is in the way
  w.step([{ secondary: true }]);
  const charge = w.projectiles[0];
  while (charge.alive) w.step([{}]);
  assert.ok(charge.age < charge.lifetime, 'it hit something');
  assert.equal(w.wells.length, 1);
  assert.ok(w.arena.distance(w.wells[0], decoy) < decoy.r + charge.r + 10);
});

test('a gravity well pulls nothing beyond its radius', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge', { rules: weightless });
  t.x = 2000; t.y = 900;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 2 / w.dt && !w.wells.length; i++) w.step([{}]);
  const well = w.wells[0];
  for (const [gap, pulled] of [[-10, true], [10, false]] as const) {
    Object.assign(t, { x: well.x, y: well.y + well.radius + gap, vx: 0, vy: 0 });
    Object.assign(s, { x: well.x - 1000, vx: 0, vy: 0 });
    w.step([{}]);
    assert.equal(t.vy < 0, pulled, `${gap} from its edge`);
  }
});

/** Shuts down a ship that has been holding its primary (or has used its secondary) for a moment. */
function shutDownWhile(cfg: ShipConfig, slot: 'primary' | 'secondary') {
  const d = duel('hex_bloom', cfg.id, { bCfg: cfg });
  run(d.w, 0.2, [{}, { [slot]: true }]);
  return { ...d, shutdown: () => { d.w.useAbility(d.s, 'secondary'); assert.ok(d.t.status.shutdown > 0); } };
}

const CUT_SHORT = [['veiled_crescent', 'primary', 'charging', 'a charge'], ['umbral_weaver', 'primary', 'sweep', 'a sweep'], ['chrome_raider', 'secondary', 'spool', 'a jump spooling up'],
  ['dominion_wedge', 'secondary', 'channel', 'a held ability'], ['red_marlin', 'primary', 'holdCharge', 'a held charge']] as const;
for (const [id, slot, what, doing] of CUT_SHORT) {
  /** A ship shut down as it was using its ability, and what it then finishes. */
  const shutDown = () => {
    const { w, s, t, shutdown } = shutDownWhile(byId(id), slot);
    assert.ok(t[what], `${id} is using it`);
    shutdown();
    let done = 0;
    w.onEvent = (e: SimEvent) => { if (e.type === 'beam' || e.type === 'blink' || e.type === 'ability') done++; };
    return { w, s, t, finished: () => done };
  };

  test(`a shutdown cuts short ${doing}`, () => {
    const { w, t } = shutDown();
    if (what !== 'holdCharge') assert.equal(t[what], null, 'at once'); // a held charge drains away on the next step
    assert.equal(t.tractorTarget, null);
    w.step([{}, {}]);
    assert.equal(t[what], null);
  });

  test(`${doing} cut short by a shutdown is not finished afterwards`, () => {
    const { w, s, finished } = shutDown();
    w.step([{}, {}]);
    run(w, ability(s.cfg, 'secondary', 'area').status!.duration + 1);
    assert.equal(finished(), 0);
    assert.equal(w.projectiles.length, 0);
  });
}

/** A pulse just set off among an enemy ship, both sides' drones and shots, a rock in reach and one out of it. */
function pulsed() {
  const carrier = { ...byId('concord_explorer'), primary: byId('hive_kraken').secondary }; // with drones of its own
  const { w, s, t } = duel('concord_explorer', 'bastion_carrier', { aCfg: carrier, rules: weightless });
  const ab = ability(s.cfg, 'secondary', 'area');
  t.x = s.x + 150;
  w.useAbility(t, 'secondary');
  const enemyDrone = w.drones[0];
  w.useAbility(s, 'primary');
  const ownDrone = w.drones.find((d) => d.owner === s)!;
  const shot = (owner: typeof s, x: number, gravity: boolean) => {
    fireProjectiles(w, owner, ability(byId('talon_interceptor'), 'primary', 'projectile'));
    return Object.assign(w.projectiles[w.projectiles.length - 1], { x: s.x + x, y: s.y, vx: 0, vy: 0, gravity });
  };
  const kinetic = shot(t, -100, true), energy = shot(t, -100, false), own = shot(s, -100, true), ownEnergy = shot(s, -100, false);
  Object.assign(enemyDrone, { x: s.x, y: s.y + 120, vx: 0, vy: 0 });
  Object.assign(ownDrone, { x: s.x, y: s.y + 120, vx: 0, vy: 0 });
  const rock = w.spawnAsteroid({ x: s.x, y: s.y - 120, vx: 0, vy: 0, r: 20 });
  const farRock = w.spawnAsteroid({ x: s.x, y: s.y - ab.radius - 25, vx: 0, vy: 0, r: 20 });
  assert.ok(w.useAbility(s, 'secondary'));
  return { ab, t, enemyDrone, ownDrone, kinetic, energy, own, ownEnergy, rock, farRock };
}
const velocity = (e: { vx: number; vy: number }) => [Math.round(e.vx) + 0, Math.round(e.vy) + 0];

test('a pulse pushes enemy ships and drones away', () => {
  const { ab, t, enemyDrone } = pulsed();
  assert.deepEqual(velocity(t), [ab.push, 0]);
  assert.deepEqual(velocity(enemyDrone), [0, ab.push]);
});

test('a pulse pushes rocks away, half as hard', () => {
  const { ab, rock } = pulsed();
  assert.deepEqual(velocity(rock), [0, -ab.push / 2]);
});

test('a pulse pushes kinetic shots away', () => {
  const { ab, kinetic } = pulsed();
  assert.deepEqual(velocity(kinetic), [-ab.push, 0]);
  assert.ok(kinetic.alive);
});

test('a pulse wipes out energy shots', () => assert.equal(pulsed().energy.alive, false));

test('a pulse spares its own side\'s drones and shots', () => {
  const { ownDrone, own, ownEnergy } = pulsed();
  assert.deepEqual([velocity(ownDrone), velocity(own), ownEnergy.alive], [[0, 0], [0, 0], true]);
});

test('a pulse does not reach a rock beyond its radius', () => assert.deepEqual(velocity(pulsed().farRock), [0, 0]));

test('a flak cloud hits a rock once however long it stays', () => {
  const { w, flak } = flakVolley(1500);
  const rock = w.spawnAsteroid({ x: w.zones[0].x, y: w.zones[0].y, vx: 0, vy: 0, r: 30 });
  const hp = rock.hp;
  assert.ok(hp > flak.damage * 2);
  hold(w, flak.duration / 2, [{}], rock);
  assert.equal(rock.hp, hp - flak.damage);
});
