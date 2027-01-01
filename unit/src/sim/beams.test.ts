// Beams and held channels: tractors, siphons, klaws, arcs and light walls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { ability } from '../../support/helpers.ts';
import { still, weightless, byId, duel, run, hold, withAbility, seated } from './arena.ts';
import { beamReach } from '../../../src/sim/beam-shape.ts';
import { attachTether } from '../../../src/sim/ships.ts';
import { together } from '../../../src/sim/damage.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import { arcsOnTo, trackedTarget } from '../../../src/sim/beams.ts';
import type { Drone, SimEvent } from '../../../src/sim/sim.ts';
import type { HitBy } from '../../../src/sim/entities.ts';
import type { Ability, Input } from '../../../src/config/types.ts';
import { radians, degrees, fromDegrees, toRadians } from '../../../src/maths/angles.ts';

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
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
    for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
    assert.ok(w.arena.distance(s, t) < d0 - 10, `pulled while facing ${facing}`);
  }
});

test('siphon beam steals crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.equal(s.crew, 11);
});

test('a siphon tendril hits what its writhing band touches, not just its centre line', () => {
  const beam = ability(byId('mire_leech'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width, 120, beam.range);
  assert.ok(reach > 20, `reach ${reach}`);
  for (const [off, hit] of [
    [reach - 4, true],
    [reach + 8, false],
  ] as const) {
    const { w, s, t } = duel('mire_leech', 'dominion_wedge');
    t.x = s.r + 120;
    t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
  // A plain beam of the same width only reaches as far as its bright glow.
  const laser = withAbility('mire_leech', 'primary', { look: 'laser' });
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { aCfg: laser });
  t.x = s.r + 120;
  t.y = 400 + t.r + beamReach('laser', beam.width, 120, beam.range) + 2;
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew);
});

test('a beam hurts what its glow touches, as wide as it is drawn', () => {
  const beam = ability(byId('ragnarok_ark'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width!, 120, beam.range);
  assert.ok(reach > 4, `reach ${reach}`);
  for (const [off, hit] of [
    [reach - 1, true],
    [reach + 1, false],
  ] as const) {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
    t.x = s.r + 120;
    t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
});

test('a beam stops at the hull it hits, not at the edge of its glow', () => {
  for (const look of ['phaser', 'ion', 'slice']) {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge', {
      aCfg: withAbility('ragnarok_ark', 'primary', { look }),
    });
    t.x = s.r + 200;
    const stop = w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    assert.ok(Math.abs(stop - (200 - t.r)) < 1e-6, `${look} stopped at ${stop}, hull at ${200 - t.r}`);
  }
  // One it only grazes stops it level with the target's centre.
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  const beam = ability(s.cfg, 'primary', 'beam');
  t.x = s.r + 200;
  t.y = 400 + t.r + beamReach(beam.look, beam.width!, 200, beam.range) - 1;
  const stop = w.fireBeam(s, beam, s.angle);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(Math.abs(stop - 200) < 1, `stopped at ${stop}`);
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
  torp.y = 400 + torp.r + beamReach(beam.look, beam.width!, 150, beam.range) - 1;
  torp.vx = torp.vy = 0;
  t.x = 300;
  w.fireBeam(s, beam, s.angle);
  assert.equal(torp.alive, false);
  assert.equal(t.crew, t.cfg.crew, 'the torpedo stopped the beam');

  const w2 = new World(still, [byId('ragnarok_ark'), byId('bastion_carrier')], { seed: 3 });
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
  d.y = g.y + d.r + beamReach(beam.look, beam.width!, 100, beam.range) - 1;
  d.vx = d.vy = 0;
  d.crew = beam.damage;
  w2.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
});

test('the grabba klaw hooks the enemy and reels it in', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.equal(s.tether?.target, t);
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 60; i++) w.step([{}]);
  assert.ok(w.arena.distance(s, t) < d0 - 50, `${w.arena.distance(s, t)} vs ${d0}`);
  for (let i = 0; i < ability(s.cfg, 'secondary', 'projectile').tether!.duration / w.dt; i++) w.step([{}]);
  assert.equal(s.tether, null);
});

test('a grapple without a reel speed holds the enemy where it is', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  attachTether(w, s, t, { duration: 1 });
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{}]);
  assert.ok(Math.abs(w.arena.distance(s, t) - d0) < 50, `${w.arena.distance(s, t)} vs ${d0}`);
});

test('a held energy projector burns crew over time and costs energy', () => {
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge');
  for (let i = 0; i < 1 / w.dt; i++) {
    t.x = 250;
    t.y = 400;
    t.vx = t.vy = 0;
    w.step([{ secondary: true }]);
  }
  const lost = t.cfg.crew - t.crew;
  const ab = ability(s.cfg, 'secondary', 'channel');
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.ok(s.energy < s.cfg.energy.max - ab.drainPerSecond * 0.5);
});

/** A Concord Explorer (at 0, 800, facing right) with enemies this far off, this many degrees round from its nose, after a step with its beam on. */
function tracking(...foes: { id?: string; at: number; degreesOff: number; cloaked?: boolean }[]) {
  const w = new World(
    weightless,
    seated([byId('concord_explorer'), ...foes.map((f) => byId(f.id ?? 'dominion_wedge'))], {
      sides: [0, ...foes.map(() => 1)],
    }),
    { seed: 2 },
  );
  const [s, ...ts] = w.ships;
  Object.assign(s, { x: 0, y: 800, vx: 0, vy: 0, angle: radians(0) });
  ts.forEach((t, i) => {
    w.arena.placeFrom(t, s, fromDegrees(foes[i].degreesOff), foes[i].at);
    t.vx = t.vy = 0;
    if (foes[i].cloaked) t.cloak = 9;
  });
  w.step([{ primary: true }]);
  return { w, s, ts, aim: s.channelAim / fromDegrees(1) };
}

test('a held beam that tracks swings to stay on an enemy in its arc, and no further', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a}, not ${b}`);
  near(tracking({ at: 300, degreesOff: 9 }).aim, 9);
  near(tracking({ at: 300, degreesOff: -9 }).aim, -9);
  near(tracking({ at: 300, degreesOff: 14 }).aim, 11.25); // only its hull is in the arc: the beam stops at the arc's edge
  near(tracking({ at: 300, degreesOff: 40 }).aim, 0);
  near(tracking({ at: 700, degreesOff: 9 }).aim, 0); // out of range
  near(tracking({ at: 300, degreesOff: 9, cloaked: true }).aim, 0);
  // Over the arc the beam reaches the hull it points at.
  const { s, ts } = tracking({ at: 300, degreesOff: 9 });
  near(s.channelLength, 300 - s.r - ts[0].r);
});

test('a held beam that tracks goes for the nearest ship in its arc, whatever is nearer outside it or is only a drone', () => {
  const { aim } = tracking({ at: 400, degreesOff: 8 }, { at: 250, degreesOff: -8 }, { at: 150, degreesOff: 90 });
  assert.ok(Math.abs(aim + 8) < 1e-6, String(aim));
  const { w, s, ts } = tracking({ id: 'bastion_carrier', at: 400, degreesOff: 8 });
  w.useAbility(ts[0], 'secondary');
  for (const [i, d] of w.drones.entries()) {
    d.vx = d.vy = 0;
    w.arena.placeFrom(d, s, fromDegrees(i ? 180 : -8), 200);
  }
  const ab = ability(s.cfg, 'primary', 'channel');
  assert.equal(trackedTarget(w, s, ab)?.target, ts[0]);
  w.arena.placeFrom(ts[0], s, fromDegrees(90), 400);
  assert.equal(trackedTarget(w, s, ab)?.target, w.drones[0], 'the drone, with no ship there');
  assert.equal(trackedTarget(w, s, { ...ab, trackArc: degrees(0) }), null);
});

test('a held beam that tracks swings to whatever it could hit from the edge of its arc, and to the limit of its range', () => {
  for (const at of [92, 110, 200, 450])
    for (let degreesOff = 0; degreesOff < 70; degreesOff++) {
      const {
        w,
        s,
        ts: [t],
      } = tracking({ at, degreesOff });
      const ab = ability(s.cfg, 'primary', 'channel');
      const edge = Math.min(degreesOff, ab.trackArc / 2),
        { crew } = t;
      w.fireBeam(s, { ...ab, damage: 1 }, fromDegrees(edge));
      assert.equal(!!trackedTarget(w, s, ab), t.crew < crew, `${at} off at ${degreesOff}`);
    }
  const reach = (gap: number) => {
    const w = tracking({ at: 300, degreesOff: 9 }),
      [t] = w.ts,
      ab = ability(w.s.cfg, 'primary', 'channel');
    w.w.arena.placeFrom(t, w.s, fromDegrees(9), w.s.r + t.r + ab.range + gap);
    return !!trackedTarget(w.w, w.s, ab);
  };
  assert.deepEqual([reach(-2), reach(12)], [true, false]);
});

test('a held beam that tracks takes a decoy for a ship: the nearer of the two, before any other drone', () => {
  const w = new World(weightless, [byId('concord_explorer'), byId('red_marlin')], { seed: 2 }),
    [s, t] = w.ships;
  Object.assign(s, { x: 0, y: 800, angle: radians(0) });
  w.useAbility(t, 'secondary');
  const [decoy] = w.drones,
    ab = ability(s.cfg, 'primary', 'channel');
  const fighter = { ...decoy, id: w.nextId++, type: 'fighter' as const, r: 7 };
  w.drones.push(fighter);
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

test('a held beam that tracks burns an enemy flying across its arc all the while, and a rock in between stops it', () => {
  const burnt = (rock: boolean) => {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
    const ab = ability(s.cfg, 'primary', 'channel');
    if (rock) Object.assign(w.spawnAsteroid({ x: 90, y: 400, r: 30, vx: 0, vy: 0 }), { hp: 1e6 });
    for (let i = 0; i < 1 / w.dt; i++) {
      w.arena.placeFrom(t, s, fromDegrees(-10 + 20 * i * w.dt), 300);
      t.vx = t.vy = 0;
      w.step([{ primary: true }]);
    }
    return { lost: t.cfg.crew - t.crew, ab };
  };
  const { lost, ab } = burnt(false);
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.equal(burnt(true).lost, 0);
});

/** An enemy's shot of each kind, a Bastion Carrier's fighter and a boarder in a row in front of a ship, `gap` apart, and the enemy behind them all. */
function rowOfShots(id: string, gap = 25) {
  const { w, s, t } = duel(id, 'bastion_carrier', { rules: weightless });
  const shots = (['talon_interceptor', 'teardrop_probe', 'singularity_frigate', 'grid_lightjet'] as const).map((from) =>
    spawnProjectile(w, t, {
      x: 0,
      y: 900,
      angle: radians(0),
      speed: 0,
      ab: { ...ability(byId(from), 'primary', 'projectile'), returns: undefined },
    }),
  );
  t.energy = 99;
  w.useAbility(t, 'secondary');
  const drones = w.drones.slice(0, 2);
  w.drones = drones;
  drones[1].type = 'boarder';
  drones[1].crew = 3;
  const row = [...shots, ...drones];
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  row.forEach((e, i) => Object.assign(e, { x: s.x + s.r + 20 + i * gap, y: s.y, vx: 0, vy: 0 }));
  Object.assign(t, { x: s.x + s.r + 30 + row.length * gap + t.r, y: s.y, vx: 0, vy: 0 });
  assert.ok(row.length === 6 && row.every((e) => e.alive));
  return { w, s, t, row };
}

test('a beam destroys the enemy shot or drone it hits, of any kind and however weak the beam is, and ends there', () => {
  for (const id of ['ragnarok_ark', 'formic_breaker', 'golden_improbability', 'wraithsong_corsair']) {
    const { w, s, t, row } = rowOfShots(id);
    const { crew } = t;
    row.forEach((e, i) => {
      w.drainEvents();
      w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
      assert.deepEqual(
        row.map((r) => r.alive),
        row.map((_, j) => j > i),
        id,
      );
      assert.equal(w.drainEvents().find((v) => v.type === 'beam')?.on?.id, e.id, 'where it ends');
    });
    assert.equal(t.crew, crew);
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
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
      row.map((e) => e.alive),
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
      assert.deepEqual(
        row.map((r) => r.alive),
        row.map((_, j) => j > i),
        id,
      );
    });
  }
});

test("a beam leaves its own side's shots and drones alone", () => {
  const { w, s, t, row } = rowOfShots('ragnarok_ark');
  for (const e of row) e.owner = s;
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.ok(row.every((e) => e.alive));
  assert.ok(t.crew < t.cfg.crew);
});

test('a bomb that a beam destroys goes off', () => {
  const { w, s, t } = duel('ragnarok_ark', 'chrome_raider', { rules: weightless });
  const shell = spawnProjectile(w, t, {
    x: s.x + 200,
    y: s.y,
    angle: radians(0),
    speed: 0,
    ab: ability(t.cfg, 'primary', 'projectile'),
  });
  t.y += 600;
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.equal(shell.alive, false);
  assert.ok(w.drainEvents().some((e) => e.type === 'explosion' && e.what === 'blast'));
});

test('a psionic arc leaps from the enemy to nearby targets', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const rocks = [
    w.spawnAsteroid({ r: 15, x: 250, y: 520, vx: 0, vy: 0 }),
    w.spawnAsteroid({ r: 15, x: 320, y: 600, vx: 0, vy: 0 }),
  ];
  const hp = rocks.map((a) => a.hp);
  let arcs = 0;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'beam' && e.arc) arcs++;
  };
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'beam').damage);
  assert.equal(arcs, 2);
  rocks.forEach((a, i) => assert.ok(!a.alive || a.hp < hp[i]));
});

/** A Psion Arbiter's beam fired at a line-up: `gaps` apart from hull to hull, going up from a rock that it hits first, 200 ahead. Says which rocks were hit. */
function lightningUp(gaps: number[], patch: object = {}): boolean[] {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge', { aCfg: withAbility('psion_arbiter', 'primary', patch) });
  t.x = -900;
  const r = 15;
  let y = 400;
  const rocks = [0, ...gaps.map((gap) => gap + 2 * r)].map((up) =>
    w.spawnAsteroid({ r, x: 200, y: (y += up), vx: 0, vy: 0 }),
  );
  for (const a of rocks) a.hp = a.maxHp = 99;
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  return rocks.map((a) => a.hp < 99);
}

test("each arc of the Psion Arbiter's lightning leaps half as far as the one before, from hull to hull, and the first half as far as the beam", () => {
  const beam = ability(byId('psion_arbiter'), 'primary', 'beam');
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

test("the Psion Arbiter's lightning arcs at most 5 times", () => {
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
  const { w, s, t } = duel('psion_arbiter', 'talon_interceptor');
  t.x = 600;
  t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles.find((p) => p.shootable)!;
  Object.assign(torp, { x: 200, y: 400, vx: 0, vy: 0 });
  Object.assign(t, { x: 200, y: 500 });
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.equal(torp.alive, false);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'beam').damage);
});

test('arcsOnTo passes over what the beams before it hit', () => {
  const { w, s, t } = duel('psion_arbiter', 'talon_interceptor', { rules: weightless });
  const ab = { ...ability(s.cfg, 'primary', 'beam'), chain: { jumps: 1, range: 100 } };
  const [near] = [240, 300].map((x) =>
    spawnProjectile(w, t, { x, y: 400, angle: radians(0), speed: 0, ab: ability(t.cfg, 'primary', 'projectile') }),
  );
  Object.assign(t, { x: 300, y: 480 });
  assert.equal(arcsOnTo(w, s, ab, s.angle, ab.width, t), false, 'it arcs from the nearer bolt to the further one');
  assert.equal(
    arcsOnTo(w, s, ab, s.angle, ab.width, t, new Set([near.id])),
    true,
    'gone by then, so from the further one',
  );
  w.fireBeam(s, ab, s.angle, { hitSet: new Set([near.id]) });
  assert.ok(t.crew < t.cfg.crew);
});

test('a drone that two beams hit in one step blows up once, and so does one that two arcs reach', () => {
  for (const arc of [false, true]) {
    const { w, s, t } = duel('psion_arbiter', 'bastion_carrier', { rules: weightless });
    t.energy = 99;
    w.useAbility(t, 'secondary');
    const [drone] = w.drones;
    w.drones = [drone];
    Object.assign(t, { x: 900, y: 900 });
    Object.assign(drone, { x: 200, y: arc ? 460 : 400 });
    if (arc) Object.assign(w.spawnAsteroid({ x: 200, y: 400, r: 20, vx: 0, vy: 0 }), { hp: 99 });
    w.drainEvents();
    together(w, () => {
      for (let i = 0; i < 2; i++) w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    });
    assert.equal(drone.alive, false);
    assert.equal(w.drainEvents().filter((e) => e.type === 'explosion' && e.what === 'drone').length, 1);
  }
});

test('lightning arcs on to any shot, and destroys any drone it arcs to', () => {
  const { w, s, t } = duel('psion_arbiter', 'bastion_carrier', { rules: weightless });
  const bolt = spawnProjectile(w, t, {
    x: 0,
    y: 900,
    angle: radians(0),
    speed: 0,
    ab: ability(byId('talon_interceptor'), 'primary', 'projectile'),
  });
  t.energy = 99;
  w.useAbility(t, 'secondary');
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  const [drone] = w.drones;
  drone.crew = 9;
  w.drones = [drone];
  Object.assign(bolt, { x: t.x, y: t.y + t.r + 40, vx: 0, vy: 0 });
  Object.assign(drone, { x: t.x, y: t.y + t.r + 80 });
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.deepEqual([bolt.alive, drone.alive], [false, false]);
});

test('lightning arcs on from where it strikes the central body, but not through it', () => {
  const struck = (x: number, y: number) => {
    const { w, s, t } = duel('psion_arbiter', 'talon_interceptor');
    const { r } = w.centralBody;
    Object.assign(s, { x: -r - 200, y: 0 });
    Object.assign(t, { x: x * (r + t.r + 5), y: y * (r + t.r + 5) });
    const arcs: { x: number; y: number }[] = [];
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'beam' && e.arc) arcs.push(e);
    };
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    for (const a of arcs) assert.ok(Math.hypot(a.x + r, a.y) < 1e-6, 'it leaves from the surface');
    assert.equal(arcs.length, t.crew < t.cfg.crew ? 1 : 0);
    return arcs.length > 0;
  };
  assert.equal(struck(-0.9, 0.44), true, 'on the near side');
  assert.equal(struck(0, 1), false, 'round the side');
});

test('lightning does not go through the central body from a rock either', () => {
  const hit = (degreesRound: number) => {
    const { w, s, t } = duel('psion_arbiter', 'talon_interceptor');
    const { r } = w.centralBody,
      rock = 10;
    Object.assign(s, { x: -r - 300, y: 0 });
    Object.assign(w.spawnAsteroid({ r: rock, x: -r - rock - 20, y: 0, vx: 0, vy: 0 }), { hp: 99 });
    const out = r + t.r + 5,
      way = toRadians(degrees(degreesRound));
    Object.assign(t, { x: Math.cos(way) * out, y: Math.sin(way) * out });
    // Far enough for any place round the body.
    w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), chain: { jumps: 5, range: 999 } }, s.angle);
    return t.crew < t.cfg.crew;
  };
  assert.deepEqual([140, 90, 0, -90, -140].map(hit), [true, false, false, false, true]);
});

test('a piercing beam does not hit a ship again with the arc from what it went through first', () => {
  const beam = ability(byId('psion_arbiter'), 'primary', 'beam');
  const { w, s, t } = duel('psion_arbiter', 'talon_interceptor', {
    aCfg: withAbility('psion_arbiter', 'primary', { pierces: true }),
  });
  w.spawnAsteroid({ r: 15, x: 130, y: 400, vx: 0, vy: 0 });
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.equal(t.crew, t.cfg.crew - beam.damage);
});

test('arcsOnTo foresees that a piercing beam does not arc to what it goes through', () => {
  for (const second of [210, 160]) {
    // where the second rock is: on the beam's line, or 40 above it
    const { w, s, t } = duel('psion_arbiter', 'talon_interceptor', {
      aCfg: withAbility('psion_arbiter', 'primary', { pierces: true, chain: { jumps: 5, range: 110 } }),
      rules: weightless,
    });
    Object.assign(t, { x: 270, y: 470 });
    for (const [x, y] of [
      [90, 400],
      [second, second === 210 ? 400 : 440],
    ])
      Object.assign(w.spawnAsteroid({ r: 10, x, y, vx: 0, vy: 0 }), { hp: 99 });
    const beam = ability(s.cfg, 'primary', 'beam'),
      foreseen = arcsOnTo(w, s, beam, s.angle, beam.width, t);
    w.fireBeam(s, beam, s.angle);
    assert.equal(t.crew < t.cfg.crew, foreseen);
    assert.equal(foreseen, second === 160);
  }
});

test('lightning reaches a ship that is in front of the central body', () => {
  const { w, s, t } = duel('psion_arbiter', 'talon_interceptor');
  const { r } = w.centralBody;
  Object.assign(s, { x: -r - 400, y: 0 });
  Object.assign(w.spawnAsteroid({ r: 10, x: -r - 200, y: 0, vx: 0, vy: 0 }), { hp: 99 });
  Object.assign(t, { x: -r - 60, y: 20 });
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.ok(t.crew < t.cfg.crew);
});

test('a sweeping beam arcs on from the central body once, not at every step', () => {
  const { w, s, t } = duel('psion_arbiter', 'talon_interceptor', {
    aCfg: withAbility('psion_arbiter', 'primary', { sweepArc: degrees(10), sweepTime: 0.5 }),
    rules: weightless,
  });
  const { r } = w.centralBody;
  Object.assign(s, { x: -r - s.r - 150, y: 0 });
  t.x = 1500;
  const rocks = Array.from({ length: 16 }, (_, i) =>
    w.spawnAsteroid({
      r: 6,
      x: -r - 10 - 14 * (i % 4),
      y: (i < 8 ? 1 : -1) * (60 + 14 * (Math.floor(i / 4) % 2)),
      vx: 0,
      vy: 0,
    }),
  );
  for (const a of rocks) a.hp = a.maxHp = 99;
  let arcs = 0;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'beam' && e.arc) arcs++;
  };
  w.step([{ primary: true }]);
  hold(w, 0.6, [{}], s, t, ...rocks);
  assert.equal(arcs, 5);
});

test('a light wall burns a ship that flies through it and stops shots', () => {
  const { w, s, t } = duel('grid_lightjet', 'talon_interceptor');
  s.y = 600;
  s.vx = 300;
  for (let i = 0; i < 1 / w.dt; i++) {
    w.step([{ secondary: true }]);
    s.vy = 0;
    s.y = 600;
  }
  assert.ok(w.walls.length > 10);
  const crew = t.crew;
  // The enemy fires up through the wall, then flies through it.
  t.x = s.x - 150;
  t.y = 450;
  t.angle = radians(Math.PI / 2);
  t.vx = 0;
  t.vy = 0;
  w.step([{}, { primary: true }]);
  const shot = w.projectiles.find((p) => p.owner === t);
  run(w, 0.4);
  assert.equal(shot?.alive, false);
  assert.equal(t.crew, crew, 'the shot died on the wall');
  t.vy = 300;
  run(w, 0.6);
  assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'channel').trail!.damage);
});

test('a ship that one light wall burnt can be burnt by the next a moment later', () => {
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge', { rules: weightless }),
    { damage } = ability(s.cfg, 'secondary', 'channel').trail!;
  const through = () => {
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
  };
  const first = through();
  run(w, 1);
  assert.deepEqual([first, through()], [damage, damage]);
});

test('a beam says what it ended on, for drawing it up to that', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge'),
    beam = ability(s.cfg, 'primary', 'beam');
  const on = (ab = beam) => {
    w.drainEvents();
    w.fireBeam(s, ab, s.angle);
    return w.drainEvents().flatMap((e) => (e.type === 'beam' ? [e.on?.id] : []));
  };
  assert.deepEqual(on(), [t.id]);
  assert.deepEqual(on({ ...beam, pierces: true }), [undefined], 'it goes on through');
  const rock = w.spawnAsteroid({ x: (s.x + t.x) / 2, y: s.y, vx: 0, vy: 0, r: 20 });
  rock.hp = 1e6;
  assert.deepEqual(on(), [rock.id]);
  rock.alive = false;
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
  let by: HitBy | undefined;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'hit') by = e.by;
  };
  w.step([{ primary: true }]);
  const { beam, ...rest } = by!;
  assert.deepEqual(rest, { look: 'beam', kinetic: false });
  assert.equal(beam!.on!.id, w.ships[1].id); // (and where it went, for its sparks)
});

test('a shield or invulnerability stops a beam stealing crew or draining energy', () => {
  for (const guard of ['shield', 'invuln', null] as const) {
    const { w, s, t } = duel('mire_leech', 'tomb_scythe');
    t.x = 120;
    s.crew = 10;
    if (guard) t[guard] = 2;
    w.step([{ primary: true }]);
    assert.equal(s.crew > 10, !guard, `crew stolen, ${guard}`);

    const { w: w2, t: prey } = duel('tomb_scythe', 'dominion_wedge');
    prey.x = 120;
    prey.energy = 10;
    if (guard) prey[guard] = 2;
    w2.step([{ primary: true }]);
    assert.equal(prey.energy < 10, !guard, `energy drained, ${guard}`);
  }
});

test('the hit that destroys a ship still steals its crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  t.crew = 1;
  w.step([{ primary: true }]);
  assert.equal(t.alive, false);
  assert.equal(s.crew, 11);
});

test('a holo-field lets psionic arcs pass too, and they leap on from there', () => {
  let hits = 0,
    rockHits = 0;
  const tries = 200;
  for (let seed = 0; seed < tries; seed++) {
    const w = new World(still, [byId('psion_arbiter'), byId('wraithsong_corsair')], { seed });
    const [s, t] = w.ships;
    s.x = 0;
    s.y = 600;
    s.vx = s.vy = 0;
    s.angle = radians(0);
    // off the beam's line
    t.x = 200;
    t.y = 720;
    t.vx = t.vy = 0;
    t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 3 };
    w.spawnAsteroid({ r: 15, x: 200, y: 600, vx: 0, vy: 0 }); // what the beam hits
    const beyond = w.spawnAsteroid({ r: 15, x: 200, y: 830, vx: 0, vy: 0 }); // nearer to the ship than to the first rock
    const hp = beyond.hp;
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    if (t.crew < t.cfg.crew) hits++;
    if (!beyond.alive || beyond.hp < hp) rockHits++;
  }
  // evadeChance is 0.6, so about 80 of 200 get through.
  assert.ok(hits > 50 && hits < 110, `${hits} of ${tries} hit`);
  assert.equal(rockHits, tries);
});

test('a ship that dodges a psionic beam is not hit by the arc of the same beam', () => {
  let dodged = 0;
  for (let seed = 0; seed < 50; seed++) {
    const w = new World(still, [byId('psion_arbiter'), byId('wraithsong_corsair')], { seed });
    const [s, t] = w.ships;
    s.x = 0;
    s.y = 600;
    s.vx = s.vy = 0;
    s.angle = radians(0);
    t.x = 200;
    t.y = 600;
    t.vx = t.vy = 0;
    t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 3 };
    w.spawnAsteroid({ r: 15, x: 280, y: 600, vx: 0, vy: 0 }); // right behind it, for the arc to leap back from
    let phased = false;
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'phase') phased = true;
    };
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    if (!phased) continue;
    dodged++;
    assert.equal(t.crew, t.cfg.crew, `seed ${seed}`);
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
    return t.cfg.crew - t.crew;
  };
  const plain = lost(false);
  assert.ok(plain > 0);
  assert.equal(lost(true), plain * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier);
});

test('a ship that jumps while laying a light wall starts a new one where it lands', () => {
  /** The longest stretch of wall seen while the Lightjet lays one and `jump` moves it. */
  const longest = (w: World, input: (step: number) => Partial<Input>[]) => {
    let most = 0;
    for (let i = 0; i < 1 / w.dt; i++) {
      w.step(input(i));
      for (const wall of w.walls) most = Math.max(most, Math.hypot(wall.dx, wall.dy));
    }
    assert.ok(w.walls.length > 0);
    return most;
  };
  const swapper = withAbility('golden_improbability', 'secondary', { effects: [{ kind: 'swap', weight: 1 }] });
  const { w, s, t } = duel('golden_improbability', 'grid_lightjet', { aCfg: swapper });
  s.x = -600;
  t.x = 600;
  t.vx = 200;
  const wall = longest(w, (i) => [{ secondary: i === 30 }, { secondary: true, thrust: true }]);
  assert.ok(t.x < 0, 'they swapped');
  assert.ok(wall < 30, `swapped: ${wall}`);

  // Modded Lightjets that can blink, fold in behind the enemy, jump away at random or go back in time.
  const fold = byId('fold_navigator').secondary as object;
  const jumps: Record<string, object> = {
    blink: byId('umbral_weaver').secondary!,
    fold: { ...fold, spoolTime: 0 },
    'random jump': { ...fold, spoolTime: 0, destination: 'random' },
    rewind: { ...byId('paradox_box').secondary!, seconds: 0.4 },
  };
  for (const [name, primary] of Object.entries(jumps)) {
    const {
      w: w2,
      s: jet,
      t: other,
    } = duel('grid_lightjet', 'dominion_wedge', { aCfg: { ...byId('grid_lightjet'), primary: primary as Ability } });
    jet.y = 900;
    jet.vx = 300;
    other.x = -900;
    other.y = 900;
    other.angle = radians(Math.PI / 2); // facing across, so a wall stretched to behind it wouldn't be used up by hitting it
    let blinks = 0;
    w2.onEvent = (e: SimEvent) => {
      if (e.type === 'blink') blinks++;
    };
    const blinked = longest(w2, (i) => [{ primary: i === 60, secondary: true }]);
    assert.equal(blinks, 1, name);
    assert.ok(blinked < 30, `${name}: ${blinked}`);
  }
});

test('a beam stops at the central body, even one that pierces', () => {
  for (const pierces of [false, true]) {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
    s.x = -200;
    t.x = 200;
    s.y = t.y = 0; // the planet in between
    const reach = w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), pierces }, s.angle);
    assert.ok(Math.abs(reach - (200 - s.r - w.centralBody.r)) < 1e-6, `reached ${reach}`);
    assert.equal(t.crew, t.cfg.crew);
    s.y = t.y = 400;
    w.fireBeam(s, { ...ability(s.cfg, 'primary', 'beam'), pierces }, s.angle);
    assert.ok(t.crew < t.cfg.crew, 'in range once the planet is out of the way');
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
  const angles: number[] = [];
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'beam') angles.push(e.angle);
  };
  t.x = 200;
  w.step([{ primary: true }]);
  hold(w, ab.sweepTime + 0.1, [{}], s, t);
  assert.equal(t.crew, t.cfg.crew - ab.damage);
  const half = toRadians(ab.sweepArc) / 2;
  assert.ok(angles.length > 10);
  assert.ok(angles[0] > half * 0.9, `starts at ${angles[0]}`);
  assert.ok(Math.abs(angles[angles.length - 1] + half) < 1e-6, `ends at ${angles[angles.length - 1]}`);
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
    assert.ok(Math.abs(s.vx * s.mass + t.vx * t.mass) < 1e-6, 'equal and opposite');
  }
});

/** Two ships that a klaw's line has just joined. */
const onTheLine = () => {
  const d = duel('scrap_krusha', 'zealot_lantern', { rules: weightless });
  d.t.x = 300;
  d.w.step([{ secondary: true }]);
  for (let i = 0; i < 1 / d.w.dt && !d.s.tether; i++) d.w.step([{}]);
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

test("a stretched klaw's line eases back to its length, reeling both ships together", () => {
  const { w, s, t } = stretchedLine();
  assert.ok(w.arena.distance(s, t) < s.tether!.length + 5);
  assert.ok(s.vx > 20 && t.vx < -20, `(${s.vx}, ${t.vx})`);
});

test("a klaw's line tugs both ships equally, so that the lighter one moves further", () => {
  const { w, s, t, momentum, middle, before, stretched, since } = stretchedLine();
  const drift = before / (s.mass + t.mass);
  assert.ok(Math.abs(middle() - stretched - drift * (w.time - since)) < 1e-6, 'their middle flew on undisturbed');
  assert.ok(Math.abs(momentum() - before) < 1e-6, 'equal and opposite');
});

for (const [dies, who] of [
  ['s', 'its owner'],
  ['t', 'its target'],
] as const) {
  test(`a klaw's line snaps when ${who} dies`, () => {
    const d = onTheLine();
    d.w.damageShip(d[dies], 999);
    d.w.step([{}]);
    assert.equal(d.s.tether, null);
  });
}

test('a holo-field dodges beams by its chance', () => {
  for (const evadeChance of [0, 1]) {
    const { w, s, t } = duel('ragnarok_ark', 'wraithsong_corsair');
    t.buff = { ab: { ...ability(t.cfg, 'secondary', 'buff'), evadeChance }, t: 3 };
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    assert.equal(t.crew < t.cfg.crew, evadeChance === 0, `chance ${evadeChance}`);
  }
});

test('a light wall is not used up by a drone that has latched on to a hull', () => {
  const lightjet = byId('grid_lightjet'),
    { w, s, t } = duel('grid_lightjet', 'ravager_hulk', { aCfg: lightjet });
  s.y = 900;
  s.vx = 300;
  run(w, 0.5, [{ secondary: true }]);
  const wall = w.walls[5],
    count = w.walls.length;
  w.useAbility(t, 'secondary');
  w.drones.length = 1;
  Object.assign(w.drones[0], { x: wall.x + wall.dx / 2, y: wall.y, r: 2, crew: 10, attached: s });
  w.collide();
  assert.deepEqual([w.drones[0].crew, w.walls.filter((x) => x.alive).length], [10, count]);
});

test("a light wall hurts an enemy drone that flies into it, and not its own side's", () => {
  for (const [launcher, hurt] of [
    [1, true],
    [0, false],
  ] as const) {
    const lightjet = { ...byId('grid_lightjet'), primary: byId('bastion_carrier').secondary };
    const { w, s } = duel('grid_lightjet', 'bastion_carrier', { aCfg: lightjet });
    s.y = 900;
    s.vx = 300;
    run(w, 0.5, [{ secondary: true }]);
    const wall = w.walls[5],
      count = w.walls.length;
    w.useAbility(w.ships[launcher], launcher ? 'secondary' : 'primary');
    const d = w.drones[0];
    Object.assign(d, { x: wall.x + wall.dx / 2, y: wall.y, r: 2, crew: 10 }); // on that one stretch only
    w.collide();
    assert.equal(d.crew, hurt ? 10 - wall.damage : 10);
    assert.equal(w.walls.filter((x) => x.alive).length, hurt ? count - 1 : count, 'the stretch it hit is used up');
  }
});
