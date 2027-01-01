// When the computer pilot shields itself against what is coming, one row per decision.
import {
  beamBears,
  both,
  charge,
  enemyArmedAs,
  enemyAt,
  enemyShutDown,
  holds,
  mineComing,
  pastTheBody,
  shotAt,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { type Projectile } from '../../../src/sim/world/world.ts';
import { degrees, fromDegrees, radians, turned } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';
import { byId, put, stillRock, withAbility } from '../sim/arena.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';

const enemyEnergy =
  (amount: number): Setup =>
  ({ t }) => {
    t.energy = amount;
  };

const enemyReloading =
  (seconds: number): Setup =>
  ({ t }) => {
    t.cd.primary = seconds;
  };

/** What makes a shot hang in the air. */
const STILL = { vx: 0, vy: 0 };

/** One of our own shots, coming down at us from this far above. */
const ourShotComing =
  (gap: number, extra: Partial<Projectile> = {}): Setup =>
  ({ w, s }) =>
    shotAt(gap, extra)({ w, s, t: s });

/** One of our own shots this far from the enemy, so many degrees round from its right. */
const ourShotRoundEnemy =
  (round: number, distance: number, extra: Partial<Projectile> = {}): Setup =>
  (at) => {
    ourShotComing(0, extra)(at);
    at.w.arena.placeFrom(at.w.projectiles.at(-1)!, at.t, fromDegrees(round), distance);
  };

/** A bomb that a Ragnarok Ark beamed in, drifting level with us this far above our hull, with this long left on its fuse. (Its gun is out of energy.) */
const arkBomb =
  (gap: number, left: number, vy = 0): Setup =>
  ({ w, s, t }) => {
    const bomb = ability(byId('ragnarok_ark'), 'secondary', 'projectile');
    spawnProjectile(w, t, {
      x: s.x,
      y: s.y + s.r + gap,
      angle: radians(0),
      speed: 0,
      vx: s.vx,
      vy: s.vy + vy,
      ab: bomb,
      ability: bomb,
    }).age = bomb.lifetime - left;
    t.energy = 0;
  };

/** We are just above the central body, and such a bomb beside us, with most of its fuse left, is about to fly into it from this far above it. */
const bombLanding =
  (above: number): Setup =>
  (scene) => {
    const { w, s } = scene,
      bodyR = w.centralBody.r;
    put(s, 0, bodyR + s.r + 40);
    arkBomb(20, 2)(scene);
    const bomb = w.projectiles.at(-1)!;
    Object.assign(bomb, { x: 0, y: bodyR + bomb.r + above, vy: -100 });
  };

/** We are 200 from a Nova Ascendant that has two of our shots to fire at: one close to it on its other side, and one further off, this many degrees round from behind us. */
const betweenNovaAndShot = (degreesOff: number): Setup =>
  both(
    enemyArmedAs('nova_ascendant'),
    enemyAt(200),
    ourShotRoundEnemy(0, 100, STILL),
    ourShotRoundEnemy(180 + degreesOff, 290, STILL),
  );

function enemyAboutToJump({ t }: Scene): void {
  t.spool = { ab: ability(byId('fold_navigator'), 'secondary', 'teleport'), t: 0.5 };
}

function enemyStartingASweep({ t }: Scene): void {
  t.energy = 0;
  t.sweep = { ab: ability(t.cfg, 'primary', 'beam'), t: 0, hit: new Set(), mult: 1 };
}

/** The enemy is charging a lance in its other slot. */
function enemyChargingItsOtherBeam({ t }: Scene): void {
  t.charging = { ab: ability(byId('veiled_crescent'), 'primary', 'beam'), slot: 'secondary', t: 0.5 };
}

/** A Veiled Crescent on the far side of the central body from us, facing us. */
function lanceFromBehindTheBody({ w, s, t }: Scene): void {
  t.cfg = byId('veiled_crescent');
  w.arena.placeFrom(s, w.centralBody, fromDegrees(180), 200);
  w.arena.placeFrom(t, w.centralBody, fromDegrees(0), 200);
  t.angle = fromDegrees(180);
}

/** The enemy's lightning goes where it likes, not only where its nose points. */
function lightningAimsItself({ t }: Scene): void {
  t.cfg = withAbility('psion_arbiter', 'primary', { autoAim: true });
}

function enemyCharging(left: number): Setup {
  return ({ t }) => holds(t, left);
}

function facingUs({ t }: Scene): void {
  t.angle = fromDegrees(180);
}

/** A Psion Arbiter 250 to our right, its nose 60 degrees off us, and an asteroid this far ahead of it (at 180, 223 from us), with this many more in a row beside that one, as far from us. */
function lightningAt(distance: number, more = 0): Setup {
  return both(beamBears(180 - 60, 'psion_arbiter', 250), ({ w, s, t }) => {
    const rock = () => stillRock(w, 0, 0, 20),
      first = rock();
    w.arena.placeFrom(first, t, fromDegrees(180 - 60), distance);
    for (let i = 1; i <= more; i++)
      w.arena.placeFrom(rock(), s, turned(w.arena.bearing(s, first), fromDegrees(12 * i)), w.arena.distance(s, first));
  });
}

/** The same enemy and asteroid, but its lightning goes for every shot of ours: one close to it and one further off, in these directions (the asteroid is at 120, between the two distances). Each arcs once, to whatever is nearest. */
function lightningForShots(near: number, far: number): Setup {
  const forEveryShot: Setup = ({ t }) => {
    const chain = { jumps: 1, range: 300 };
    t.cfg = withAbility('psion_arbiter', 'primary', { autoAim: true, everyShot: true, chain });
  };
  return both(lightningAt(180), forEveryShot, ourShotRoundEnemy(near, 100, STILL), ourShotRoundEnemy(far, 240, STILL));
}

/** An enemy whose lightning goes for every asteroid, with asteroids this far from it on the line to us. We are 100 beyond the edge of one at 400. */
function lightningForRocks(...distances: number[]): Setup {
  return ({ w, s, t }) => {
    beamBears(90, 'psion_arbiter', 520 + s.r)({ w, s, t });
    t.cfg = withAbility('psion_arbiter', 'primary', {
      autoAim: true,
      everyAsteroid: true,
      range: 400,
      chain: { jumps: 1, range: 140 },
    });
    for (const d of distances) w.arena.placeFrom(stillRock(w, 0, 0, 20), t, fromDegrees(180), d);
  };
}

/** An Umbral Weaver in the middle of its sweep, which has not hit us yet, with this much energy left. */
function sweeping(left: number): Setup {
  return both(beamBears(180, 'umbral_weaver'), ({ t }) => {
    t.energy = left;
    t.sweep = { ab: ability(t.cfg, 'primary', 'beam'), t: 0.2, hit: new Set(), mult: 1 };
  });
}

/** The same, once its sweep has hit us. */
function sweptUs(left: number): Setup {
  return both(sweeping(left), ({ s, t }) => t.sweep!.hit.add(s.id));
}

/** A Dawnstar Battleship 200 to our right, its nose 15 degrees off us, charging its cannon to this many times its damage. */
function waveCannon(mult: number): Setup {
  return both(beamBears(180 - 15, 'dawnstar_battleship', 200), ({ t }) => {
    t.charging = { ab: ability(t.cfg, 'secondary', 'beam'), slot: 'secondary', t: 0.5, mult };
  });
}

/** An enemy whose beam sweeps a mere 2 degrees. */
function tinySweep(degreesOff: number): Setup {
  return both(beamBears(degreesOff), ({ t }) => {
    t.cfg = withAbility('ragnarok_ark', 'primary', { sweepArc: degrees(2) });
  });
}

/** A Nova Ascendant 200 to our right, facing away, and a shot of ours a little further from it than we are, this far round from behind us. */
function aimedAtOurShot(degreesRound: number): Setup {
  return both(beamBears(0, 'nova_ascendant', 200), ourShotRoundEnemy(180 - degreesRound, 270));
}

/** An enemy whose sweeping beam that aims itself has to charge first, so that it fires straight ahead. */
function chargesFirst(degreesOff: number): Setup {
  return both(beamBears(degreesOff), ({ t }) => {
    t.cfg = withAbility('ragnarok_ark', 'primary', { chargeTime: 0.5, sweepArc: degrees(60), autoAim: true });
  });
}

/** A Ragnarok Ark there, facing us. */
function acrossTheBody(room: number): Setup {
  return both(pastTheBody(400, room), enemyArmedAs('ragnarok_ark'), facingUs);
}

export const SHIELD_ROWS: Row[] = [
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that tracks anywhere in its arc, or clips its hull',
    press: beamBears(180 - 14, 'concord_explorer'),
    leave: beamBears(180 - 21, 'concord_explorer'),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a shot about to hit',
    press: shotAt(80),
    leave: shotAt(400),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a bomb drifting level with it just before its fuse runs out',
    press: arkBomb(20, 0.2),
    leave: arkBomb(20, 1),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield early against a bomb on a timer that it is closing on',
    press: arkBomb(20, 0.2, -100),
    leave: arkBomb(20, 2.4, -100),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a bomb whose blast will not reach it',
    press: arkBomb(80, 0.2),
    leave: arkBomb(110, 0.2),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a bomb about to go off on the central body, before its fuse runs out',
    press: bombLanding(20),
    leave: bombLanding(60),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields when an enemy beam bears on it',
    press: beamBears(180),
    leave: beamBears(0),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam the enemy has no energy for',
    press: beamBears(180),
    leave: both(beamBears(180), enemyEnergy(1)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: "does not shield against a beam that has just fired, though the enemy's other ability is ready",
    press: beamBears(180),
    leave: both(beamBears(180), enemyReloading(0.3)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is charging, with no energy left for another',
    press: both(beamBears(180), enemyCharging(0.2)),
    leave: both(beamBears(180), enemyEnergy(0)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam of a ship that is shut down',
    press: beamBears(180),
    leave: both(beamBears(180), enemyShutDown(1)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam of a ship about to jump, which cannot fire it',
    press: beamBears(180),
    leave: both(beamBears(180), enemyAboutToJump),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam in the middle of its sweep, not against one while another charges',
    press: both(beamBears(180), enemyStartingASweep),
    leave: both(beamBears(180), enemyChargingItsOtherBeam),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: "shields against a beam that aims itself, wherever the enemy's nose points, once it is in range",
    press: beamBears(0, 'nova_ascendant'),
    leave: both(beamBears(0, 'nova_ascendant'), enemyAt(400)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam that aims itself while it has one of our shots to fire at',
    press: beamBears(0, 'nova_ascendant'),
    leave: both(beamBears(0, 'nova_ascendant'), ourShotComing(20)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that sweeps anywhere in its arc, or clips its hull',
    press: beamBears(180 - 37, 'umbral_weaver'),
    leave: beamBears(180 - 40, 'umbral_weaver'),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a sweep that has hit it already',
    press: sweeping(0),
    leave: sweptUs(0),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields after a sweep has hit it if the enemy has the energy for the next',
    press: sweptUs(7),
    leave: sweptUs(6),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: "shields against a beam it is only just in reach of, which starts at the enemy's nose",
    press: beamBears(180, 'ragnarok_ark', 545),
    leave: beamBears(180, 'ragnarok_ark', 565),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that would clip its hull from right beside it',
    press: beamBears(180 - 35, 'ragnarok_ark', 60),
    leave: beamBears(180 - 45, 'ragnarok_ark', 60),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is wider for charging with a whole battery',
    press: waveCannon(4),
    leave: waveCannon(1),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'counts a beam with a tiny sweep like a straight one',
    press: tinySweep(171),
    leave: tinySweep(169),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that aims itself at one of our shots, when we are in the way',
    press: aimedAtOurShot(0),
    leave: aimedAtOurShot(90),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'counts a beam that charges first as going straight ahead, though it would sweep or aim itself',
    press: chargesFirst(180),
    leave: chargesFirst(160),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a mine before it goes off',
    press: mineComing(150),
    leave: mineComing(300),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against beams for every shot when it is in front of a shot that is not the nearest',
    press: betweenNovaAndShot(0),
    leave: betweenNovaAndShot(90),
  },
  {
    ship: byId('wraithsong_corsair'),
    slot: 'secondary',
    type: 'buff',
    decision: 'raises its holo-field against a shot about to hit',
    press: shotAt(100),
    leave: shotAt(500),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning that would arc to it from an asteroid',
    press: lightningAt(180),
    leave: lightningAt(500),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning for every asteroid that would arc to it from one behind another',
    press: lightningForRocks(400),
    leave: lightningForRocks(300, 400),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning that is spent on another asteroid first',
    press: lightningAt(180),
    leave: lightningAt(180, 1),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a plain beam that hits an asteroid beside it',
    press: lightningAt(180),
    leave: both(lightningAt(180), enemyArmedAs('concord_explorer')),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning from a beam that will aim itself elsewhere',
    press: lightningAt(180),
    leave: both(lightningAt(180), lightningAimsItself, ourShotRoundEnemy(0, 100)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning from a beam that its own shot will stop',
    press: lightningAt(180),
    // (Its nose is 60 degrees off the way to us.)
    leave: both(lightningAt(180), lightningAimsItself, ourShotRoundEnemy(180 - 60, 100)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning for every shot, one of which it will arc on to us from',
    press: lightningForShots(0, 150),
    leave: lightningForShots(0, 90),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning for a shot behind another, which other lightning takes',
    press: lightningForShots(150, 150),
    leave: lightningForShots(90, 90),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam that the central body stops',
    press: acrossTheBody(-10),
    leave: acrossTheBody(-40),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is charging behind the central body, which may come round it first',
    press: both(acrossTheBody(-40), ({ t }) => charge(t, 0.2)),
    leave: acrossTheBody(-40),
  },
  {
    ship: byId('wraithsong_corsair'),
    slot: 'secondary',
    type: 'buff',
    decision: 'raises its holo-field when an enemy beam bears on it',
    press: beamBears(180),
    leave: beamBears(0),
  },
  {
    ship: byId('wraithsong_corsair'),
    slot: 'secondary',
    type: 'buff',
    decision: "raises its holo-field against a beam that aims itself, wherever the enemy's nose points",
    press: beamBears(0, 'nova_ascendant'),
    leave: beamBears(0),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is held once it is all but charged, not one only pointed at it',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0.1)),
    leave: beamBears(180, 'veiled_crescent'),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a held beam from behind the central body',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0)),
    leave: both(lanceFromBehindTheBody, enemyCharging(0)),
  },
  {
    ship: byId('tomb_scythe'),
    slot: 'secondary',
    type: 'shield',
    decision: 'waits for a beam that is held to charge',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0)),
    leave: both(beamBears(180, 'veiled_crescent'), enemyCharging(0.4)),
  },
];
