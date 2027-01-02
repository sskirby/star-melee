// Beams and held channels: tractors, siphons, claws, arcs and light walls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { ability, near } from '../../../support/helpers.ts';
import {
  still,
  weightless,
  byId,
  duel,
  run,
  hold,
  until,
  put,
  crewLost,
  eventsOf,
  destroy,
  stillShot,
  withAbility,
  seated,
  stillAsteroid,
  steps,
} from '../arena.ts';
import { beamHalfWidth } from '../../../../src/sim/space/beam-shape.ts';
import { attachTether } from '../../../../src/sim/ship/tether.ts';
import { together } from '../../../../src/sim/world/turns.ts';
import { arcsOnTo, trackedTarget } from '../../../../src/sim/beam/targets.ts';
import type { Asteroid, Drone, Projectile, Ship, Wall } from '../../../../src/sim/world/entities.ts';
import type { Ability, Input } from '../../../../src/config/types.ts';
import { radians, degrees, fromDegrees, toRadians } from '../../../../src/maths/angles.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

type Duel = ReturnType<typeof duel>;

/** Fires `s`'s main weapon, a beam, the way the ship faces: how far it reached. */
const fireMain = (w: Fight, s: Ship) => w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);

/** Puts `t` 120 along the line of `s`'s beam, its hull `off` to the side of it. */
function putBeside({ s, t }: Duel, off: number) {
  t.x = s.r + 120;
  t.y = 400 + t.r + off;
}

/** Puts something at rest `ahead` of `s`'s nose, its edge one unit inside the reach of the glow of `s`'s beam. */
function putGrazing(thing: Ship | Projectile | Drone, s: Ship, ahead: number) {
  const beam = ability(s.cfg, 'primary', 'beam');
  put(thing, s.x + s.r + ahead, s.y + thing.r + beamHalfWidth(beam.look, beam.width!, ahead, beam.range) - 1);
}

/** The seeker torpedo that `t`, 600 ahead and facing back, has just launched. */
function incomingTorpedo(w: Fight, t: Ship): Projectile {
  t.x = 600;
  t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  return w.projectiles.find((p) => p.shootable)!;
}

/** `owner` launches its drones, which are its secondary. */
function launch(w: Fight, owner: Ship) {
  owner.energy = 99;
  w.useAbility(owner, 'secondary');
}

/** Takes all drones but the first out of the world, and gives that one. */
function onlyDrone(w: Fight): Drone {
  const [drone] = w.drones;
  w.drones = [drone];
  return drone;
}

/** These asteroids can take many hits, and show each by the health they have lost. */
function toughen(asteroids: Asteroid[]) {
  for (const a of asteroids) a.hp = a.maxHp = 99;
}

/** The arcs that lightning has leapt so far. */
const arcsSeen = (w: Fight) => eventsOf(w, 'beam').filter((e) => e.arc);

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.arena.distance(s, t);
  steps(w, 30, [{ secondary: true }]);
  assert.ok(w.arena.distance(s, t) < d0 - 10);
  assert.ok(s.energy < s.cfg.energy.max);
});

test('the Dominion Wedge tractor reaches 800 and locks on whichever way the ship faces', () => {
  assert.equal(ability(byId('dominion_wedge'), 'secondary', 'channel').range, 800);
  // The enemy stays dead ahead at 750 while the Wedge faces each way in turn.
  for (const facing of [0, 90, 180, 270]) {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.angle = toRadians(degrees(facing));
    t.x = 750;
    const d0 = w.arena.distance(s, t);
    w.step([{ secondary: true }]);
    assert.equal(s.tractorTarget, t, `facing ${facing}`);
    steps(w, 30, [{ secondary: true }]);
    assert.ok(w.arena.distance(s, t) < d0 - 10, `pulled while facing ${facing}`);
  }
});

test('siphon beam steals crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  w.step([{ primary: true }]);
  assert.ok(crewLost(t) > 0);
  assert.equal(s.crew, 11);
});

test('a siphon tendril hits what its writhing band touches, not just its centre line', () => {
  const beam = ability(byId('mire_leech'), 'primary', 'beam');
  const halfWidth = beamHalfWidth(beam.look, beam.width, 120, beam.range);
  assert.ok(halfWidth > 20, `halfWidth ${halfWidth}`);
  for (const [off, hit] of [
    [halfWidth - 4, true],
    [halfWidth + 8, false],
  ] as const) {
    const d = duel('mire_leech', 'dominion_wedge');
    putBeside(d, off);
    d.w.step([{ primary: true }]);
    assert.equal(crewLost(d.t) > 0, hit, `${off} beside the line`);
  }
});

test('a plain beam of the width of a siphon tendril reaches only as far as its bright glow', () => {
  const beam = ability(byId('mire_leech'), 'primary', 'beam');
  const laser = withAbility('mire_leech', 'primary', { look: 'laser' });
  const d = duel('mire_leech', 'dominion_wedge', { aCfg: laser });
  putBeside(d, beamHalfWidth('laser', beam.width, 120, beam.range) + 2);
  d.w.step([{ primary: true }]);
  assert.equal(crewLost(d.t), 0);
});

test('a beam hurts what its glow touches, as wide as it is drawn', () => {
  const beam = ability(byId('ragnarok_ark'), 'primary', 'beam');
  const halfWidth = beamHalfWidth(beam.look, beam.width!, 120, beam.range);
  assert.ok(halfWidth > 4, `halfWidth ${halfWidth}`);
  for (const [off, hit] of [
    [halfWidth - 1, true],
    [halfWidth + 1, false],
  ] as const) {
    const d = duel('ragnarok_ark', 'dominion_wedge');
    putBeside(d, off);
    d.w.step([{ primary: true }]);
    assert.equal(crewLost(d.t) > 0, hit, `${off} beside the line`);
  }
});

test('a beam stops at the hull it hits, not at the edge of its glow', () => {
  for (const look of ['sheathed', 'ion', 'slice']) {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge', {
      aCfg: withAbility('ragnarok_ark', 'primary', { look }),
    });
    t.x = s.r + 200;
    near(fireMain(w, s), 200 - t.r, 1e-6, `where ${look} stopped, and the hull`);
  }
});

test('a beam that only grazes a ship stops level with its centre', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  putGrazing(t, s, 200);
  const stop = fireMain(w, s);
  assert.ok(crewLost(t) > 0);
  near(stop, 200, 1, 'where it stopped');
});

test('a beam that grazes a missile takes it down, and is stopped by it', () => {
  const { w, s, t } = duel('ragnarok_ark', 'talon_interceptor');
  const torp = incomingTorpedo(w, t); // radius 5
  putGrazing(torp, s, 150);
  t.x = 300;
  fireMain(w, s);
  assert.equal(torp.alive, false);
  assert.equal(crewLost(t), 0, 'the torpedo stopped the beam');
});

test('a beam that grazes a drone takes it down', () => {
  const w = new Fight(still, [byId('ragnarok_ark'), byId('bastion_carrier')], { seed: 3 });
  const [s, t] = w.ships;
  put(s, -1200, 800, { angle: radians(0) });
  put(t, 1200, -800);
  launch(w, t);
  const drone = onlyDrone(w);
  putGrazing(drone, s, 100);
  drone.crew = ability(s.cfg, 'primary', 'beam').damage;
  fireMain(w, s);
  assert.equal(drone.alive, false);
});

test('a beam that grazes a missile or a drone takes it down', () => {
  // A seeker torpedo (radius 5) passing just off the lance's line.
  const { w, s, t } = duel('ragnarok_ark', 'talon_interceptor');
  t.x = 600;
  t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles.find((p) => p.shootable)!;
  const beam = ability(s.cfg, 'primary', 'beam');
  torp.x = s.r + 150;
  torp.y = 400 + torp.r + beamHalfWidth(beam.look, beam.width!, 150, beam.range) - 1;
  torp.vx = torp.vy = 0;
  t.x = 300;
  w.fireBeam(s, beam, s.angle);
  assert.equal(torp.alive, false);
  assert.equal(t.crew, t.cfg.crew, 'the torpedo stopped the beam');

  const w2 = new Fight(still, [byId('ragnarok_ark'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w2.ships;
  g.x = -1200;
  g.y = 800;
  g.vx = g.vy = 0;
  g.angle = radians(0);
  c.x = 1200;
  c.y = -800;
  c.vx = c.vy = 0;
  c.energy = 99;
  w2.useAbility(c, 'secondary');
  const [d, ...rest] = w2.drones as [Drone, ...Drone[]];
  for (const r of rest) r.alive = false;
  d.x = g.x + g.r + 100;
  d.y = g.y + d.r + beamHalfWidth(beam.look, beam.width!, 100, beam.range) - 1;
  d.vx = d.vy = 0;
  d.crew = beam.damage;
  w2.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
});

test('the grabber claw hooks the enemy and reels it in', () => {
  const { w, s, t } = duel('scrap_crusher', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  until(w, () => !!s.tether, 0.33);
  assert.equal(s.tether?.target, t);
  const d0 = w.arena.distance(s, t);
  steps(w, 60);
  assert.ok(w.arena.distance(s, t) < d0 - 50, `${w.arena.distance(s, t)} vs ${d0}`);
  run(w, ability(s.cfg, 'secondary', 'projectile').tether!.duration);
  assert.equal(s.tether, null);
});

test('a grapple without a reel speed holds the enemy where it is', () => {
  const { w, s, t } = duel('scrap_crusher', 'zealot_lantern');
  attachTether(w, s, t, { duration: 1 });
  const d0 = w.arena.distance(s, t);
  steps(w, 30);
  near(w.arena.distance(s, t), d0, 50, 'how far apart they are, and were');
});

test('a held searing beam burns crew over time and costs energy', () => {
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge');
  hold(w, 1, [{ secondary: true }], t);
  const lost = crewLost(t);
  const ab = ability(s.cfg, 'secondary', 'channel');
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.ok(s.energy < s.cfg.energy.max - ab.drainPerSecond * 0.5);
});

/** A Concord Explorer (at 0, 800, facing right) with enemies this far off, this many degrees round from its nose, after a step with its beam on. */
function tracking(...enemies: { id?: string; at: number; degreesOff: number; cloaked?: boolean }[]) {
  const w = new Fight(
    weightless,
    seated([byId('concord_explorer'), ...enemies.map((f) => byId(f.id ?? 'dominion_wedge'))], {
      sides: [OURS, ...enemies.map(() => THEIRS)],
    }),
    { seed: 2 },
  );
  const [s, ...ts] = w.ships;
  put(s, 0, 800, { angle: radians(0) });
  ts.forEach((t, i) => {
    w.arena.placeFrom(t, s, fromDegrees(enemies[i].degreesOff), enemies[i].at);
    t.vx = t.vy = 0;
    if (enemies[i].cloaked) t.cloak = 9;
  });
  w.step([{ primary: true }]);
  return { w, s, ts, aim: s.channelAim / fromDegrees(1) };
}

test('a held beam that tracks swings to stay on an enemy in its arc, and no further', () => {
  near(tracking({ at: 300, degreesOff: 9 }).aim, 9, 1e-6);
  near(tracking({ at: 300, degreesOff: -9 }).aim, -9, 1e-6);
  near(tracking({ at: 300, degreesOff: 14 }).aim, 11.25, 1e-6); // only its hull is in the arc: the beam stops at the arc's edge
  near(tracking({ at: 300, degreesOff: 40 }).aim, 0, 1e-6);
  near(tracking({ at: 700, degreesOff: 9 }).aim, 0, 1e-6); // out of range
  near(tracking({ at: 300, degreesOff: 9, cloaked: true }).aim, 0, 1e-6);
  // Over the arc the beam reaches the hull it points at.
  const { s, ts } = tracking({ at: 300, degreesOff: 9 });
  near(s.channelLength, 300 - s.r - ts[0].r, 1e-6);
});

test('a held beam that tracks goes for the nearest ship in its arc, whatever is nearer outside it', () => {
  const { aim } = tracking({ at: 400, degreesOff: 8 }, { at: 250, degreesOff: -8 }, { at: 150, degreesOff: 90 });
  near(aim, -8, 1e-6, 'the aim');
});

/** A Concord Explorer tracking a Bastion Carrier 400 off in its arc, whose fighters are out: the first in the arc too, at 200, the rest behind. */
function trackingPastFighters() {
  const tracked = tracking({ id: 'bastion_carrier', at: 400, degreesOff: 8 }),
    { w, s, ts } = tracked;
  w.useAbility(ts[0], 'secondary');
  for (const [i, d] of w.drones.entries()) {
    d.vx = d.vy = 0;
    w.arena.placeFrom(d, s, fromDegrees(i ? 180 : -8), 200);
  }
  return { ...tracked, ab: ability(s.cfg, 'primary', 'channel') };
}

test('a held beam that tracks goes for a ship in its arc before a nearer drone', () => {
  const { w, s, ts, ab } = trackingPastFighters();
  assert.equal(trackedTarget(w, s, ab)?.target, ts[0]);
});

test('a held beam that tracks goes for a drone with no ship in its arc', () => {
  const { w, s, ts, ab } = trackingPastFighters();
  w.arena.placeFrom(ts[0], s, fromDegrees(90), 400);
  assert.equal(trackedTarget(w, s, ab)?.target, w.drones[0]);
});

test('a held beam with no arc to track in goes for nothing', () => {
  const { w, s, ts, ab } = trackingPastFighters();
  w.arena.placeFrom(ts[0], s, fromDegrees(90), 400);
  assert.equal(trackedTarget(w, s, { ...ab, trackArc: degrees(0) }), null);
});

/** Whether `s`'s beam hurts `t`, `degreesOff` its nose, when fired as near to that as its arc goes. */
function hitFromArc(w: Fight, s: Ship, t: Ship, degreesOff: number): boolean {
  const ab = ability(s.cfg, 'primary', 'channel');
  const { crew } = t;
  w.fireBeam(s, { ...ab, damage: 1 }, fromDegrees(Math.min(degreesOff, ab.trackArc / 2)));
  return t.crew < crew;
}

test('a held beam that tracks swings to whatever it could hit from the edge of its arc', () => {
  for (const at of [92, 110, 200, 450])
    for (let degreesOff = 0; degreesOff < 70; degreesOff++) {
      const {
        w,
        s,
        ts: [t],
      } = tracking({ at, degreesOff });
      const hit = hitFromArc(w, s, t, degreesOff);
      assert.equal(!!trackedTarget(w, s, ability(s.cfg, 'primary', 'channel')), hit, `${at} off at ${degreesOff}`);
    }
});

test('a held beam that tracks swings to the limit of its range and no further', () => {
  const tracks = (gap: number) => {
    const {
      w,
      s,
      ts: [t],
    } = tracking({ at: 300, degreesOff: 9 });
    const ab = ability(s.cfg, 'primary', 'channel');
    w.arena.placeFrom(t, s, fromDegrees(9), s.r + t.r + ab.range + gap);
    return !!trackedTarget(w, s, ab);
  };
  assert.deepEqual([tracks(-2), tracks(12)], [true, false]);
});

/** A Concord Explorer, a Red Marlin's decoy and a fighter, with the Marlin itself. */
function decoyAndFighter() {
  const w = new Fight(weightless, [byId('concord_explorer'), byId('red_marlin')], { seed: 2 }),
    [s, t] = w.ships;
  put(s, 0, 800, { angle: radians(0) });
  w.useAbility(t, 'secondary');
  const [decoy] = w.drones;
  const fighter = { ...decoy, id: w.nextId++, type: 'fighter' as const, r: 7 };
  w.drones.push(fighter);
  return { w, s, t, decoy, fighter };
}

test('a held beam that tracks takes a decoy for a ship: the nearer of the two, before any other drone', () => {
  const { w, s, t, decoy, fighter } = decoyAndFighter(),
    ab = ability(s.cfg, 'primary', 'channel');
  const goesFor = (ship: number, lure: number) => {
    w.arena.placeFrom(t, s, fromDegrees(5), ship);
    w.arena.placeFrom(decoy, s, fromDegrees(-5), lure);
    w.arena.placeFrom(fighter, s, radians(0), 100);
    return trackedTarget(w, s, ab)?.target;
  };
  assert.equal(goesFor(400, 300), decoy);
  assert.equal(goesFor(300, 400), t);
  assert.equal(goesFor(900, 300), decoy);
});

/** Holds the beam for a second while the enemy flies across its arc, 300 out. */
function burnAcrossArc({ w, s, t }: Duel) {
  for (let i = 0; i < 1 / w.dt; i++) {
    w.arena.placeFrom(t, s, fromDegrees(-10 + 20 * i * w.dt), 300);
    t.vx = t.vy = 0;
    w.step([{ primary: true }]);
  }
}

test('a held beam that tracks burns an enemy flying across its arc all the while, and an asteroid in between stops it', () => {
  const burnt = (asteroid: boolean) => {
    const d = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
    if (asteroid) stillAsteroid(d.w, 90, 400, 30).hp = 1e6;
    burnAcrossArc(d);
    return { lost: crewLost(d.t), ab: ability(d.s.cfg, 'primary', 'channel') };
  };
  const { lost, ab } = burnt(false);
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.equal(burnt(true).lost, 0);
});

/** An enemy's shot of each kind, a Bastion Carrier's fighter and a boarder in a row in front of a ship, `gap` apart, and the enemy behind them all. */
function rowOfShots(id: string, gap = 25) {
  const { w, s, t } = duel(id, 'bastion_carrier', { rules: weightless });
  const shots = (['talon_interceptor', 'teardrop_probe', 'singularity_frigate', 'grid_racer'] as const).map((from) =>
    stillShot(w, t, { x: 0, y: 900 }, { ...ability(byId(from), 'primary', 'projectile'), returns: undefined }),
  );
  launch(w, t);
  const drones = w.drones.slice(0, 2);
  w.drones = drones;
  drones[1].type = 'boarder';
  drones[1].crew = 3;
  const row = [...shots, ...drones];
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  row.forEach((e, i) => put(e, s.x + s.r + 20 + i * gap, s.y));
  put(t, s.x + s.r + 30 + row.length * gap + t.r, s.y);
  assert.ok(row.length === 6 && row.every((e) => e.alive));
  return { w, s, t, row };
}

/** Which of the row are still there. */
const alive = (row: readonly { alive: boolean }[]) => row.map((e) => e.alive);
/** What `alive` says when the row is gone up to this place. */
const goneUpTo = (row: readonly unknown[], last: number) => row.map((_, i) => i > last);

test('a beam destroys the enemy shot or drone it hits, of any kind and however weak the beam is, and ends there', () => {
  for (const id of ['ragnarok_ark', 'chain_breaker', 'golden_longshot', 'wraithsong_corsair']) {
    const { w, s, t, row } = rowOfShots(id);
    const { crew } = t;
    row.forEach((e, i) => {
      w.drainEvents();
      fireMain(w, s);
      assert.deepEqual(alive(row), goneUpTo(row, i), id);
      assert.equal(eventsOf(w, 'beam')[0]?.on?.id, e.id, 'where it ends');
    });
    assert.equal(t.crew, crew);
    fireMain(w, s);
    assert.ok(t.crew < crew, 'with nothing left in the way');
  }
});

test('a piercing beam destroys every enemy shot and drone along its line and hits the ship behind them', () => {
  for (const [id, slot] of [
    ['fold_navigator', 'primary'],
    ['veiled_crescent', 'primary'],
    ['dawnstar_battleship', 'secondary'],
  ] as const) {
    const { w, s, t, row } = rowOfShots(id);
    const { crew } = t,
      beam = ability(s.cfg, slot, 'beam');
    w.fireBeam(s, beam, s.angle);
    assert.deepEqual(
      alive(row),
      row.map(() => false),
      id,
    );
    assert.equal(t.crew, crew - beam.damage, id);
  }
});

test('a held beam destroys what it meets at once, not only when its damage is due', () => {
  for (const [id, slot] of [
    ['concord_explorer', 'primary'],
    ['zealot_lantern', 'secondary'],
  ] as const) {
    const { w, s, row } = rowOfShots(id);
    row.forEach((e, i) => {
      w.step([{ [slot]: true }]);
      assert.equal(s.channelOn, e.id);
      assert.deepEqual(alive(row), goneUpTo(row, i), id);
    });
  }
});

test("a beam leaves its own side's shots and drones alone", () => {
  const { w, s, t, row } = rowOfShots('ragnarok_ark');
  for (const e of row) e.owner = s;
  fireMain(w, s);
  assert.ok(row.every((e) => e.alive));
  assert.ok(crewLost(t) > 0);
});

test('a bomb that a beam destroys goes off', () => {
  const { w, s, t } = duel('ragnarok_ark', 'chrome_raider', { rules: weightless });
  const shell = stillShot(w, t, { x: s.x + 200, y: s.y }, ability(t.cfg, 'primary', 'projectile'));
  t.y += 600;
  fireMain(w, s);
  assert.equal(shell.alive, false);
  assert.ok(eventsOf(w, 'explosion').some((e) => e.what === 'blast'));
});

/** A large projectile that takes `hitPoints` hits, just met by the ark's beam, and the spark that this made. */
function largeOneMetByBeam(hitPoints: number) {
  const { w, s, t } = duel('ragnarok_ark', 'chrome_raider', { rules: weightless });
  const large = {
    ...ability(t.cfg, 'primary', 'projectile'),
    flak: undefined,
    explode: undefined,
    hitPoints,
    radius: 20,
  };
  const shell = stillShot(w, t, { x: s.x + 200, y: s.y }, large);
  t.y += 600;
  fireMain(w, s);
  return { shell, spark: eventsOf(w, 'impact')[0] };
}

test('a projectile that a beam destroys sparks where the beam meets it, not at its middle', () => {
  const { shell, spark } = largeOneMetByBeam(1);
  assert.equal(shell.alive, false);
  assert.ok(spark.x < shell.x - 10, `the spark is at ${spark.x}, the middle at ${shell.x}`);
});

test('a projectile that a beam only wears down sparks there too', () => {
  const { shell, spark } = largeOneMetByBeam(99);
  assert.equal(shell.alive, true);
  assert.ok(spark.x < shell.x - 10, `the spark is at ${spark.x}, the middle at ${shell.x}`);
});

test('a psychic arc leaps from the enemy to nearby targets', () => {
  const { w, s, t } = duel('storm_herald', 'dominion_wedge');
  const asteroids = [stillAsteroid(w, 250, 520, 15), stillAsteroid(w, 320, 600, 15)];
  const hp = asteroids.map((a) => a.hp);
  w.step([{ primary: true }]);
  assert.equal(crewLost(t), ability(s.cfg, 'primary', 'beam').damage);
  assert.equal(arcsSeen(w).length, 2);
  asteroids.forEach((a, i) => assert.ok(!a.alive || a.hp < hp[i]));
});

/** A Storm Herald's beam fired at a line-up: `gaps` apart from hull to hull, going up from an asteroid that it hits first, 200 ahead. Says which asteroids were hit. */
function lightningUp(gaps: number[], patch: object = {}): boolean[] {
  const { w, s, t } = duel('storm_herald', 'dominion_wedge', { aCfg: withAbility('storm_herald', 'primary', patch) });
  t.x = -900;
  const r = 15;
  let y = 400;
  const asteroids = [0, ...gaps.map((gap) => gap + 2 * r)].map((up) => stillAsteroid(w, 200, (y += up), r));
  toughen(asteroids);
  fireMain(w, s);
  return asteroids.map((a) => a.hp < 99);
}

test("each arc of the Storm Herald's lightning leaps half as far as the one before, from hull to hull, and the first half as far as the beam", () => {
  const beam = ability(byId('storm_herald'), 'primary', 'beam');
  const reach = [1, 2, 3, 4, 5].map((n) => beam.range / 2 ** n);
  assert.deepEqual(lightningUp(reach.map((d) => d - 1)), [true, true, true, true, true, true]);
  reach.forEach((_, i) => {
    const hit = lightningUp(reach.map((d, k) => (k === i ? d + 1 : d - 1)));
    assert.deepEqual(
      hit,
      hit.map((_, k) => k <= i),
      `arc ${i + 1} falls short`,
    );
  });
});

test("the Storm Herald's lightning arcs at most 5 times", () => {
  assert.deepEqual(lightningUp([1, 1, 1, 1, 1, 1, 1]), [true, true, true, true, true, true, false, false]);
});

test('lightning without a rangeFactor leaps as far every time', () => {
  assert.deepEqual(lightningUp([90, 90, 90, 110], { chain: { jumps: 5, range: 100 } }), [
    true,
    true,
    true,
    true,
    false,
  ]);
});

test('lightning arcs on from a missile that it shoots down', () => {
  const { w, s, t } = duel('storm_herald', 'talon_interceptor');
  const torp = incomingTorpedo(w, t);
  put(torp, 200, 400);
  Object.assign(t, { x: 200, y: 500 });
  fireMain(w, s);
  assert.equal(torp.alive, false);
  assert.equal(crewLost(t), ability(s.cfg, 'primary', 'beam').damage);
});

test('arcsOnTo passes over what the beams before it hit', () => {
  const { w, s, t } = duel('storm_herald', 'talon_interceptor', { rules: weightless });
  const ab = { ...ability(s.cfg, 'primary', 'beam'), chain: { jumps: 1, range: 100 } };
  const [nearer] = [240, 300].map((x) => stillShot(w, t, { x, y: 400 }, ability(t.cfg, 'primary', 'projectile')));
  Object.assign(t, { x: 300, y: 480 });
  const gone = () => new Set([nearer.id]);
  assert.equal(arcsOnTo(w, s, t, ab, s.angle), false, 'it arcs from the nearer bolt to the further one');
  assert.equal(arcsOnTo(w, s, t, ab, s.angle, gone()), true, 'gone by then, so from the further one');
  w.fireBeam(s, ab, s.angle, { hitSet: gone() });
  assert.ok(crewLost(t) > 0);
});

for (const [beams, arc] of [
  ['two beams hit', false],
  ['two arcs reach', true],
] as const)
  test(`a drone that ${beams} in one step blows up once`, () => {
    const { w, s, t } = duel('storm_herald', 'bastion_carrier', { rules: weightless });
    launch(w, t);
    const drone = onlyDrone(w);
    Object.assign(t, { x: 900, y: 900 });
    Object.assign(drone, { x: 200, y: arc ? 460 : 400 });
    if (arc) stillAsteroid(w, 200, 400, 20).hp = 99;
    w.drainEvents();
    together(w, () => {
      for (let i = 0; i < 2; i++) fireMain(w, s);
    });
    assert.equal(drone.alive, false);
    assert.equal(eventsOf(w, 'explosion').filter((e) => e.what === 'drone').length, 1);
  });

test('lightning arcs on to any shot, and destroys any drone it arcs to', () => {
  const { w, s, t } = duel('storm_herald', 'bastion_carrier', { rules: weightless });
  const bolt = stillShot(w, t, { x: 0, y: 900 }, ability(byId('talon_interceptor'), 'primary', 'projectile'));
  launch(w, t);
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  const drone = onlyDrone(w);
  drone.crew = 9;
  put(bolt, t.x, t.y + t.r + 40);
  Object.assign(drone, { x: t.x, y: t.y + t.r + 80 });
  fireMain(w, s);
  assert.deepEqual([bolt.alive, drone.alive], [false, false]);
});

/** Puts `t` just off the central body, `x` and `y` saying which way from its middle. */
function justOffBody(w: Fight, t: Ship, x: number, y: number) {
  const out = w.centralBody.r + t.r + 5;
  Object.assign(t, { x: x * out, y: y * out });
}

test('lightning arcs on from where it strikes the central body, but not through it', () => {
  const struck = (x: number, y: number) => {
    const { w, s, t } = duel('storm_herald', 'talon_interceptor');
    const { r } = w.centralBody;
    Object.assign(s, { x: -r - 200, y: 0 });
    justOffBody(w, t, x, y);
    fireMain(w, s);
    const arcs = arcsSeen(w);
    for (const a of arcs) assert.ok(Math.hypot(a.x + r, a.y) < 1e-6, 'it leaves from the surface');
    assert.equal(arcs.length, crewLost(t) > 0 ? 1 : 0);
    return arcs.length > 0;
  };
  assert.equal(struck(-0.9, 0.44), true, 'on the near side');
  assert.equal(struck(0, 1), false, 'round the side');
});

test('lightning does not go through the central body from an asteroid either', () => {
  const hit = (degreesRound: number) => {
    const { w, s, t } = duel('storm_herald', 'talon_interceptor');
    const { r } = w.centralBody,
      asteroid = 10;
    Object.assign(s, { x: -r - 300, y: 0 });
    stillAsteroid(w, -r - asteroid - 20, 0, asteroid).hp = 99;
    const way = toRadians(degrees(degreesRound));
    justOffBody(w, t, Math.cos(way), Math.sin(way));
    // Far enough for any place round the body.
    w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), chain: { jumps: 5, range: 999 } }, s.angle);
    return crewLost(t) > 0;
  };
  assert.deepEqual([140, 90, 0, -90, -140].map(hit), [true, false, false, false, true]);
});

test('a piercing beam does not hit a ship again with the arc from what it went through first', () => {
  const beam = ability(byId('storm_herald'), 'primary', 'beam');
  const { w, s, t } = duel('storm_herald', 'talon_interceptor', {
    aCfg: withAbility('storm_herald', 'primary', { pierces: true }),
  });
  stillAsteroid(w, 130, 400, 15);
  fireMain(w, s);
  assert.equal(crewLost(t), beam.damage);
});

for (const [where, x, y, arcs] of [
  ["on the beam's line", 210, 400, false],
  ['40 above it', 160, 440, true],
] as const)
  test(`arcsOnTo foresees that a piercing beam does not arc to what it goes through: a second asteroid ${where}`, () => {
    const { w, s, t } = duel('storm_herald', 'talon_interceptor', {
      aCfg: withAbility('storm_herald', 'primary', { pierces: true, chain: { jumps: 5, range: 110 } }),
      rules: weightless,
    });
    Object.assign(t, { x: 270, y: 470 });
    stillAsteroid(w, 90, 400, 10).hp = 99;
    stillAsteroid(w, x, y, 10).hp = 99;
    const beam = ability(s.cfg, 'primary', 'beam'),
      foreseen = arcsOnTo(w, s, t, beam, s.angle);
    fireMain(w, s);
    assert.equal(crewLost(t) > 0, foreseen);
    assert.equal(foreseen, arcs);
  });

test('lightning reaches a ship that is in front of the central body', () => {
  const { w, s, t } = duel('storm_herald', 'talon_interceptor');
  const { r } = w.centralBody;
  Object.assign(s, { x: -r - 400, y: 0 });
  stillAsteroid(w, -r - 200, 0, 10).hp = 99;
  Object.assign(t, { x: -r - 60, y: 20 });
  fireMain(w, s);
  assert.ok(crewLost(t) > 0);
});

/** Two rows of four small tough asteroids just left of the central body, above its middle and below. */
function asteroidsByBody(w: Fight): Asteroid[] {
  const { r } = w.centralBody;
  const asteroids = Array.from({ length: 16 }, (_, i) =>
    stillAsteroid(w, -r - 10 - 14 * (i % 4), (i < 8 ? 1 : -1) * (60 + 14 * (Math.floor(i / 4) % 2)), 6),
  );
  toughen(asteroids);
  return asteroids;
}

test('a sweeping beam arcs on from the central body once, not at every step', () => {
  const { w, s, t } = duel('storm_herald', 'talon_interceptor', {
    aCfg: withAbility('storm_herald', 'primary', { sweepArc: degrees(10), sweepTime: 0.5 }),
    rules: weightless,
  });
  Object.assign(s, { x: -w.centralBody.r - s.r - 150, y: 0 });
  t.x = 1500;
  const asteroids = asteroidsByBody(w);
  w.step([{ primary: true }]);
  hold(w, 0.6, [{}], s, t, ...asteroids);
  assert.equal(arcsSeen(w).length, 5);
});

/** `s` lays a light wall for a second, flying straight to the right at a height of 600. */
function layStraightWall(w: Fight, s: Ship) {
  s.y = 600;
  s.vx = 300;
  for (let i = 0; i < 1 / w.dt; i++) {
    w.step([{ secondary: true }]);
    s.vy = 0;
    s.y = 600;
  }
}

test('a light wall burns a ship that flies through it and stops shots', () => {
  const { w, s, t } = duel('grid_racer', 'talon_interceptor');
  layStraightWall(w, s);
  assert.ok(w.walls.length > 10);
  const crew = t.crew;
  // The enemy fires up through the wall, then flies through it.
  put(t, s.x - 150, 450, { angle: radians(Math.PI / 2) });
  w.step([{}, { primary: true }]);
  const shot = w.projectiles.find((p) => p.owner === t);
  run(w, 0.4);
  assert.equal(shot?.alive, false);
  assert.equal(t.crew, crew, 'the shot died on the wall');
  t.vy = 300;
  run(w, 0.6);
  assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'channel').trail!.damage);
});

/** Lays a fresh stretch of wall, has the enemy in it for a step and takes them far away again: the crew it cost. */
function throughFreshWall({ w, s, t }: Duel): number {
  w.walls = [];
  w.step([{ secondary: true }]);
  s.x += 60;
  w.step([{ secondary: true }]);
  const crew = t.crew,
    [wall] = w.walls.slice(-1);
  t.x = wall.x;
  t.y = wall.y;
  w.step([{}]);
  t.x = s.x;
  t.y = s.y + 800;
  return crew - t.crew;
}

test('a ship that one light wall burnt can be burnt by the next a moment later', () => {
  const d = duel('grid_racer', 'dominion_wedge', { rules: weightless }),
    { damage } = ability(d.s.cfg, 'secondary', 'channel').trail!;
  const first = throughFreshWall(d);
  run(d.w, 1);
  assert.deepEqual([first, throughFreshWall(d)], [damage, damage]);
});

test('a beam says what it ended on, for drawing it up to that', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge'),
    beam = ability(s.cfg, 'primary', 'beam');
  const on = (ab = beam) => {
    w.drainEvents();
    w.fireBeam(s, ab, s.angle);
    return eventsOf(w, 'beam').map((e) => e.on?.id);
  };
  assert.deepEqual(on(), [t.id]);
  assert.deepEqual(on({ ...beam, pierces: true }), [undefined], 'it goes on through');
  const asteroid = stillAsteroid(w, (s.x + t.x) / 2, s.y, 20);
  asteroid.hp = 1e6;
  assert.deepEqual(on(), [asteroid.id]);
  asteroid.alive = false;
  t.y += 500;
  assert.deepEqual(on(), [undefined], 'nothing there');
});

test('a held beam knows what it ends on', () => {
  const { w, s, t } = duel('concord_explorer', 'dominion_wedge');
  w.step([{ primary: true }]);
  assert.equal(s.channelOn, t.id);
  t.y += 1000;
  w.step([{ primary: true }]);
  assert.equal(s.channelOn, null);
});

test('a beam hit is marked as a beam, so it can sound like one', () => {
  const { w } = duel('mire_leech', 'dominion_wedge');
  w.step([{ primary: true }]);
  const { beam, ...rest } = eventsOf(w, 'hit').at(-1)!.by!;
  assert.deepEqual(rest, { look: 'beam', kinetic: false });
  assert.equal(beam!.on!.id, w.ships[1].id); // (and where it went, for its sparks)
});

for (const [what, guard] of [
  ['a shield', 'shield'],
  ['invulnerability', 'invuln'],
  ['no guard', null],
] as const) {
  test(`with ${what}, a ship ${guard ? 'keeps its crew from' : 'loses crew to'} a siphon beam`, () => {
    const { w, s, t } = duel('mire_leech', 'tomb_scythe');
    t.x = 120;
    s.crew = 10;
    if (guard) t[guard] = 2;
    w.step([{ primary: true }]);
    assert.equal(s.crew > 10, !guard, `crew stolen, ${guard}`);
  });

  test(`with ${what}, a ship ${guard ? 'keeps its energy from' : 'loses energy to'} a draining beam`, () => {
    const { w, t } = duel('tomb_scythe', 'dominion_wedge');
    t.x = 120;
    t.energy = 10;
    if (guard) t[guard] = 2;
    w.step([{ primary: true }]);
    assert.equal(t.energy < 10, !guard, `energy drained, ${guard}`);
  });
}

test('the hit that destroys a ship still steals its crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  t.crew = 1;
  w.step([{ primary: true }]);
  assert.equal(t.alive, false);
  assert.equal(s.crew, 11);
});

/** A Storm Herald at (0, 600) and a Wraithsong Corsair at (x, y) with its mirage field up. */
function mirageDuel(seed: number, x: number, y: number) {
  const w = new Fight(still, [byId('storm_herald'), byId('wraithsong_corsair')], { seed });
  const [s, t] = w.ships;
  put(s, 0, 600, { angle: radians(0) });
  put(t, x, y);
  t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 3 };
  return { w, s, t };
}

test('a mirage field lets psychic arcs pass too, and they leap on from there', () => {
  let hits = 0,
    asteroidHits = 0;
  const tries = 200;
  for (let seed = 0; seed < tries; seed++) {
    const { w, s, t } = mirageDuel(seed, 200, 720); // off the beam's line
    stillAsteroid(w, 200, 600, 15); // what the beam hits
    const beyond = stillAsteroid(w, 200, 830, 15); // nearer to the ship than to the first asteroid
    const hp = beyond.hp;
    fireMain(w, s);
    if (crewLost(t) > 0) hits++;
    if (!beyond.alive || beyond.hp < hp) asteroidHits++;
  }
  // evadeChance is 0.6, so about 80 of 200 get through.
  assert.ok(hits > 50 && hits < 110, `${hits} of ${tries} hit`);
  assert.equal(asteroidHits, tries);
});

test('a ship that dodges a psychic beam is not hit by the arc of the same beam', () => {
  let dodged = 0;
  for (let seed = 0; seed < 50; seed++) {
    const { w, s, t } = mirageDuel(seed, 200, 600);
    stillAsteroid(w, 280, 600, 15); // right behind it, for the arc to leap back from
    fireMain(w, s);
    if (!eventsOf(w, 'phase').length) continue;
    dodged++;
    assert.equal(crewLost(t), 0, `seed ${seed}`);
  }
  assert.ok(dodged > 10, `${dodged} dodged`);
});

test('a sweeping beam keeps the damage bonus it was fired with', () => {
  const lost = (cloaked: boolean) => {
    const cfg = { ...byId('umbral_weaver'), secondary: byId('kharr_raptor').secondary };
    const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', { aCfg: cfg });
    t.x = 200;
    if (cloaked) s.cloak = 5;
    w.step([{ primary: true }]);
    hold(w, 0.6, [{}], s, t);
    return crewLost(t);
  };
  const plain = lost(false);
  assert.ok(plain > 0);
  assert.equal(lost(true), plain * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier);
});

/** The longest stretch of wall seen in a second of the Racer laying one while `input` moves it. */
function longestWall(w: Fight, input: (step: number) => Partial<Input>[]): number {
  let most = 0;
  for (let i = 0; i < 1 / w.dt; i++) {
    w.step(input(i));
    for (const wall of w.walls) most = Math.max(most, Math.hypot(wall.dx, wall.dy));
  }
  assert.ok(w.walls.length > 0);
  return most;
}

test('a ship that is swapped while laying a light wall starts a new one where it lands', () => {
  const swapper = withAbility('golden_longshot', 'secondary', { effects: [{ kind: 'swap', weight: 1 }] });
  const { w, s, t } = duel('golden_longshot', 'grid_racer', { aCfg: swapper });
  s.x = -600;
  t.x = 600;
  t.vx = 200;
  const wall = longestWall(w, (i) => [{ secondary: i === 30 }, { secondary: true, thrust: true }]);
  assert.ok(t.x < 0, 'they swapped');
  assert.ok(wall < 30, `swapped: ${wall}`);
});

const teleport = byId('fold_navigator').secondary as object;
/** Ways to teleport for a modded Racer: to blink, teleport in behind the enemy, teleport away at random or go back in time. */
const WAYS_TO_TELEPORT: Record<string, object> = {
  blink: byId('umbral_weaver').secondary!,
  teleport: { ...teleport, spoolTime: 0 },
  'random teleport': { ...teleport, spoolTime: 0, destination: 'random' },
  rewind: { ...byId('paradox_box').secondary!, seconds: 0.4 },
};

/** A Racer with this as its primary, flying right at a height of 900, the enemy far behind it. */
function teleportingRacer(primary: object) {
  const { w, s, t } = duel('grid_racer', 'dominion_wedge', {
    aCfg: { ...byId('grid_racer'), primary: primary as Ability },
  });
  s.y = 900;
  s.vx = 300;
  t.x = -900;
  t.y = 900;
  t.angle = radians(Math.PI / 2); // facing across, so a wall stretched to behind it wouldn't be used up by hitting it
  return w;
}

for (const [name, teleport] of Object.entries(WAYS_TO_TELEPORT))
  test(`a ship that teleports by ${name} while laying a light wall starts a new one where it lands`, () => {
    const w = teleportingRacer(teleport);
    const wall = longestWall(w, (i) => [{ primary: i === 60, secondary: true }]);
    assert.equal(eventsOf(w, 'teleport').length, 1, name);
    assert.ok(wall < 30, `${name}: ${wall}`);
  });

test('a beam stops at the central body, even one that pierces', () => {
  for (const pierces of [false, true]) {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
    s.x = -200;
    t.x = 200;
    s.y = t.y = 0; // the planet in between
    const reach = w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), pierces }, s.angle);
    near(reach, 200 - s.r - w.centralBody.r, 1e-6, 'how far it reached');
    assert.equal(crewLost(t), 0);
    s.y = t.y = 400;
    w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), pierces }, s.angle);
    assert.ok(crewLost(t) > 0, 'in range once the planet is out of the way');
  }
});

test('a siphon beam never fills a ship past its crew limit', () => {
  const { w, s } = duel('mire_leech', 'dominion_wedge', {
    aCfg: withAbility('mire_leech', 'primary', { crewStolen: 3 }),
  });
  s.crew = s.crewMax - 1;
  w.step([{ primary: true }]);
  assert.equal(s.crew, s.crewMax);
});

test("a sweeping beam swings from its ship's left to its right and hits what it crosses once", () => {
  const { w, s, t } = duel('umbral_weaver', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'beam');
  t.x = 200;
  w.step([{ primary: true }]);
  hold(w, ab.sweepTime + 0.1, [{}], s, t);
  const angles = eventsOf(w, 'beam').map((e) => e.angle);
  assert.equal(crewLost(t), ab.damage);
  const half = toRadians(ab.sweepArc) / 2;
  assert.ok(angles.length > 10);
  assert.ok(angles[0] > half * 0.9, `starts at ${angles[0]}`);
  near(angles.at(-1)!, -half, 1e-6, 'where it ends');
});

test('a tractor beam reaches as far as its range and tugs its own ship back just as hard', () => {
  const range = ability(byId('dominion_wedge'), 'secondary', 'channel').range;
  for (const [gap, locks] of [
    [range - 5, true],
    [range + 5, false],
  ] as const) {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
    t.x = s.x + gap;
    w.step([{ secondary: true }]);
    assert.equal(s.tractorTarget, locks ? t : null, `${gap} away`);
    assert.equal(t.vx < 0, locks);
    assert.equal(s.vx > 0, locks);
    near(s.vx * s.mass + t.vx * t.mass, 0, 1e-6, 'equal and opposite');
  }
});

/** Two ships that a claw's line has just joined. */
const onTheLine = () => {
  const d = duel('scrap_crusher', 'zealot_lantern', { rules: weightless });
  d.t.x = 300;
  d.w.step([{ secondary: true }]);
  until(d.w, () => !!d.s.tether, 1);
  assert.equal(d.s.tether?.target, d.t);
  return d;
};
/** The same, stretched and then left a moment, with where their middle and momentum were as it was stretched. */
const stretchedLine = () => {
  const d = onTheLine(),
    { w, s, t } = d;
  const momentum = () => s.vx * s.mass + t.vx * t.mass;
  const middle = () => (s.x * s.mass + t.x * t.mass) / (s.mass + t.mass);
  const before = momentum(); // the claw's own push
  t.x += 40;
  const stretched = middle(),
    since = w.time;
  run(w, 0.3);
  return { ...d, momentum, middle, before, stretched, since };
};

test("a stretched claw's line eases back to its length, reeling both ships together", () => {
  const { w, s, t } = stretchedLine();
  assert.ok(w.arena.distance(s, t) < s.tether!.length + 5);
  assert.ok(s.vx > 20 && t.vx < -20, `(${s.vx}, ${t.vx})`);
});

test("a claw's line tugs both ships equally, so that the lighter one moves further", () => {
  const { w, s, t, momentum, middle, before, stretched, since } = stretchedLine();
  const drift = before / (s.mass + t.mass);
  near(middle() - stretched, drift * (w.time - since), 1e-6, 'their middle flew on undisturbed');
  near(momentum(), before, 1e-6, 'equal and opposite');
});

for (const [dies, who] of [
  ['s', 'its owner'],
  ['t', 'its target'],
] as const) {
  test(`a claw's line snaps when ${who} dies`, () => {
    const d = onTheLine();
    destroy(d.w, d[dies]);
    d.w.step([{}]);
    assert.equal(d.s.tether, null);
  });
}

test('a mirage field dodges beams by its chance', () => {
  for (const evadeChance of [0, 1]) {
    const { w, s, t } = duel('ragnarok_ark', 'wraithsong_corsair');
    t.buff = { ab: { ...ability(t.cfg, 'secondary', 'buff'), evadeChance }, t: 3 };
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    assert.equal(t.crew < t.cfg.crew, evadeChance === 0, `chance ${evadeChance}`);
  }
});

/** `s` has laid half a second of wall, flying right at a height of 900: one stretch of it, and how many there are. */
function wallLaid(w: Fight, s: Ship) {
  s.y = 900;
  s.vx = 300;
  run(w, 0.5, [{ secondary: true }]);
  return { wall: w.walls[5], count: w.walls.length };
}

/** Makes this drone small and tough and puts it on that one stretch only. */
function onStretch(drone: Drone, wall: Wall, more: Partial<Drone> = {}) {
  Object.assign(drone, { x: wall.x + wall.dx / 2, y: wall.y, r: 2, crew: 10 }, more);
}

/** How many stretches of wall are left. */
const standing = (w: Fight) => w.walls.filter((wall) => wall.alive).length;

test('a light wall is not used up by a drone that has latched on to a hull', () => {
  const racer = byId('grid_racer'),
    { w, s, t } = duel('grid_racer', 'ravager_hulk', { aCfg: racer });
  const { wall, count } = wallLaid(w, s);
  w.useAbility(t, 'secondary');
  const drone = onlyDrone(w);
  onStretch(drone, wall, { attached: s });
  w.collide();
  assert.deepEqual([drone.crew, standing(w)], [10, count]);
});

/** A drone of the ship in `launcher`'s place meets a stretch of the light wall of ship 1. */
function droneMeetsWall(launcher: 0 | 1) {
  const racer = { ...byId('grid_racer'), primary: byId('bastion_carrier').secondary };
  const { w, s } = duel('grid_racer', 'bastion_carrier', { aCfg: racer });
  const { wall, count } = wallLaid(w, s);
  w.useAbility(w.ships[launcher], launcher ? 'secondary' : 'primary');
  const drone = w.drones[0];
  onStretch(drone, wall);
  w.collide();
  return { w, wall, drone, count };
}

test('a light wall hurts an enemy drone that flies into it, and the stretch is used up', () => {
  const { w, wall, drone, count } = droneMeetsWall(1);
  assert.equal(drone.crew, 10 - wall.damage);
  assert.equal(standing(w), count - 1);
});

test("a light wall lets a drone of its own side's through", () => {
  const { w, drone, count } = droneMeetsWall(0);
  assert.equal(drone.crew, 10);
  assert.equal(standing(w), count);
});
