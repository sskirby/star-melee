// What the computer pilot decides about a shot that it steers with its key: crystal, storm, claw and singularity.
import {
  both,
  cloaked,
  crystalShortOfEnemyBy,
  droneAt,
  enemyAt,
  enemyDrifting,
  enemyRising,
  facing,
  rockAt,
  stormAt,
  stormShortOfEnemyBy,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { degrees, fromDegrees, toRadians } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';
import { cos, sin } from '../../../src/maths/trig.ts';
import { byId, withAbility } from '../sim/arena.ts';

/** The enemy's decoy is this far ahead of us, and our storm this far short of it. */
function stormBefore(decoyAt: number, gap: number): Setup {
  return both(droneAt(decoyAt, 'decoy'), ({ w, s, t }) =>
    stormAt(() => ({ x: w.drones[0].x - gap, y: s.y }))({ w, s, t }),
  );
}

/** Our storm is flying past the enemy, too far to the side to reach it, and has come this much further than it. */
function stormBeside(further: number): Setup {
  return stormAt((t) => ({ x: t.x + further, y: t.y + 300 }));
}

/** Our claw whirls a rock round us, this many degrees round from our nose: it goes left round, so let go at 287 it flies at an enemy 400 ahead. */
export function whirlingRock(degreesOff: number): Setup {
  return (at) => {
    rockAt(120, degreesOff)(at);
    const { w, s } = at,
      rock = w.asteroids[0];
    w.useAbility(s, 'secondary');
    Object.assign(w.projectiles[0], {
      whirl: { turned: 0, at: fromDegrees(degreesOff), radius: 90 },
      returning: true,
      spun: true,
    });
    rock.carried = { by: w.projectiles[0].id, side: s.side, x: 30, y: 0 };
    const speed = 120 * toRadians(ability(s.cfg, 'secondary', 'projectile').tether!.spin!.degPerSecond),
      off = toRadians(degrees(degreesOff));
    Object.assign(rock, { vx: -speed * sin(off), vy: speed * cos(off) });
  };
}

function hooked({ s, t }: Scene): void {
  s.tether = { target: t, t: 2, reel: 0, minLength: 60, length: 300 };
}

export const HELD_SHOT_ROWS: Row[] = [
  {
    ship: byId('shard_lattice'),
    slot: 'primary',
    type: 'projectile',
    decision: 'holds its crystal in flight, and bursts it beside the enemy',
    press: both(enemyAt(600), crystalShortOfEnemyBy(300)),
    leave: both(enemyAt(600), crystalShortOfEnemyBy(80)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds its storm in flight, and opens it over the enemy',
    press: both(enemyAt(600), stormShortOfEnemyBy(200)),
    leave: both(enemyAt(600), stormShortOfEnemyBy(110)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'flies its storm at the decoy it fired at, though the enemy is behind it',
    press: both(enemyAt(-500), stormBefore(400, 300)),
    leave: both(enemyAt(-500), stormBefore(400, 60)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets its storm fly on when the enemy cloaks',
    press: both(enemyAt(600), stormShortOfEnemyBy(300), cloaked),
    leave: both(enemyAt(600), stormShortOfEnemyBy(110)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'opens a storm that has missed once it is past the enemy',
    press: both(enemyAt(400), stormBeside(-50)),
    leave: both(enemyAt(400), stormBeside(50)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws its storm ahead of an enemy flying across',
    press: both(enemyAt(500), enemyRising(200), facing(25)),
    leave: both(enemyAt(500), enemyRising(200), facing(-5)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'judges its storm by its own aim while its nose is on the enemy for its beam',
    press: both(enemyAt(340), enemyRising(100)),
    leave: both(enemyAt(340), enemyRising(300)),
  },
  {
    ship: withAbility('psion_arbiter', 'secondary', { homing: { turnRate: 200, acceleration: 100, maxSpeed: 400 } }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a homing storm while the enemy is roughly ahead',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 60),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'counts how far its storm reaches when it judges its aim',
    press: enemyAt(500, 10),
    leave: enemyAt(500, 25),
  },
  {
    ship: byId('scrap_krusha'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws its claw, but not while it has the enemy hooked',
    press: enemyAt(300),
    leave: both(enemyAt(300), hooked),
  },
  {
    ship: byId('scrap_krusha'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets a rock on its claw fly when it would hit the enemy',
    press: both(enemyAt(400), whirlingRock(287)),
    leave: both(enemyAt(400), whirlingRock(90)),
  },
  {
    ship: byId('scrap_krusha'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not let a rock fly at a cloaked enemy',
    press: both(enemyAt(400), whirlingRock(287)),
    leave: both(enemyAt(400), whirlingRock(287), cloaked),
  },
  {
    ship: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true, lifetime: 2 }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds its singularity until it hits, and lets go of one that has missed',
    press: both(enemyAt(600), stormShortOfEnemyBy(60)),
    leave: both(enemyAt(600), stormBeside(20)),
  },
  {
    ship: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true, lifetime: 2 }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not open its singularity on its own nose because the enemy draws away',
    press: both(enemyAt(600), stormShortOfEnemyBy(300), enemyDrifting(900)),
    leave: both(enemyAt(600), stormBeside(20)),
  },
];
