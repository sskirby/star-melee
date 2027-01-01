// What the computer pilot decides about the bomb of a Nova Ascendant, one row per decision.
import {
  HOMING,
  SLOW_NOVA,
  both,
  drifting,
  droneAt,
  enemyArmedAs,
  enemyAt,
  rockAt,
  shotAhead,
  shotAt,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { fromDegrees } from '../../../src/maths/angles.ts';
import { burstFlak } from '../../../src/sim/projectile/payloads.ts';
import { byId, wallAt, withAbility } from '../sim/arena.ts';

/** The enemy is heading straight at us (to our left) at this speed, whichever way its nose points. */
function comingAtUs(speed: number): Setup {
  return ({ t }) => {
    t.vx = -speed;
  };
}

/** The enemy's nose is this far round from pointing at us. */
function turnedFromUs(degreesOff: number): Setup {
  return ({ t }) => {
    t.angle = fromDegrees(180 - degreesOff);
  };
}

function shredding({ w }: Scene): void {
  w.projectiles[0].destroysProjectiles = true;
}

function shotDown({ w }: Scene): void {
  w.projectiles[0].stoppedByShots = true;
}

/** One of our own shots, hanging this far ahead. */
function ourShotAt(distance: number): Setup {
  return (at) => {
    shotAhead(distance, 0)(at);
    at.w.projectiles[0].owner = at.s;
  };
}

/** An enemy flak cloud this far ahead, with this long left. */
function flakAt(distance: number, left: number): Setup {
  return (at) => {
    shotAhead(distance, 0)(at);
    burstFlak(at.w, Object.assign(at.w.projectiles[0], { flak: { radius: 40, damage: 1, duration: left } }));
    at.w.projectiles.length = 0;
  };
}

/** An enemy light wall across our path this far ahead, with this long left. */
function enemyWallAt(distance: number, left: number): Setup {
  return ({ w, s, t }) => {
    const across = { dx: 0, dy: 200, t: left, duration: left, damage: 1, color: '#ffffff' };
    wallAt(w, t, { x: s.x + distance, y: s.y - 100 }, across);
  };
}

/** Our nose points left, and so does the enemy's. */
function facingLeft({ s, t }: Scene): void {
  s.angle = t.angle = fromDegrees(180);
}

/** The central body is to our left, near enough to stop a shot soon. */
function besideBody({ w, s }: Scene): void {
  Object.assign(s, { x: w.centralBody.r + 230, y: 0, vx: 60 });
}

function movingAt(speed: number): Setup {
  return ({ s }) => {
    s.vx = speed;
  };
}

export const NOVA_ROWS: Row[] = [
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova that would catch itself',
    press: enemyAt(420),
    leave: enemyAt(300),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy rushing in, which it would meet close by',
    press: enemyAt(420),
    leave: both(enemyAt(420), comingAtUs(150)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova that will pass near enough to trip on the enemy, not one that will pass wide',
    press: enemyAt(420, 18),
    leave: enemyAt(420, 35),
  },
  {
    ship: SLOW_NOVA,
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova that will pass the enemy while its trigger still waits for us to get clear',
    press: enemyAt(350, 24),
    leave: both(enemyAt(350, 24), drifting(210)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', {
      explode: { radius: 240, damage: 9, push: 300, hurtsOwner: true },
    }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'aims a nova with no trigger to touch',
    press: enemyAt(420, 3),
    leave: enemyAt(420, 18),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with a rock in the way close by',
    press: both(enemyAt(420), rockAt(200, 90)),
    leave: both(enemyAt(420), rockAt(200)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into an enemy shot',
    press: both(enemyAt(420), shotAt(100)),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy that faces it and would shoot it down',
    press: both(enemyAt(420), turnedFromUs(60)),
    leave: both(enemyAt(420), turnedFromUs(30)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy whose broadside, not its nose, points at it',
    press: both(enemyAt(420), enemyArmedAs('basilica_dreadnought')),
    leave: both(enemyAt(420), enemyArmedAs('basilica_dreadnought'), turnedFromUs(90)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy whose guns fire every way',
    press: enemyAt(420),
    leave: both(enemyAt(420), enemyArmedAs('bastion_carrier')),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy with a beam that aims itself',
    press: enemyAt(420),
    leave: both(enemyAt(420), enemyArmedAs('nova_ascendant')),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy that could turn it round',
    press: enemyAt(420),
    leave: both(enemyAt(420), enemyArmedAs('polite_disagreement')),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with a missile on its way to it',
    press: both(enemyAt(420), shotAt(300)),
    leave: both(enemyAt(420), shotAt(300, HOMING)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a shot so fast that it is past it between two steps',
    press: enemyAt(420),
    leave: both(enemyAt(420), shotAhead(265, 900)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova at a shot that will be gone before they meet',
    press: both(enemyAt(420), shotAhead(150, 0, 0.05)),
    leave: both(enemyAt(420), shotAhead(150, 0)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a flak cloud',
    press: both(enemyAt(420), flakAt(200, 0.05)),
    leave: both(enemyAt(420), flakAt(200, 2)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a light wall',
    press: both(enemyAt(420), enemyWallAt(150, 0.05)),
    leave: both(enemyAt(420), enemyWallAt(150, 2)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a drone, but may throw one past its own shot',
    press: both(enemyAt(420), ourShotAt(150)),
    leave: both(enemyAt(420), droneAt(150, 'fighter')),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with the central body in the way',
    press: both(enemyAt(420, 180), facingLeft),
    leave: both(besideBody, enemyAt(420, 180), facingLeft),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { inheritVelocity: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'counts how it moves itself: following its nova, it is nearer when that goes off',
    press: both(enemyAt(420), rockAt(400), movingAt(-60)),
    leave: both(enemyAt(420), rockAt(400), movingAt(100)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { fuse: true }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets a nova on a timer fly on through a rock, not into a shot',
    press: both(enemyAt(420), rockAt(200)),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down only for a shot that destroys others',
    press: both(enemyAt(420), shotAhead(300)),
    leave: both(enemyAt(420), shotAhead(300), shredding),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down for a needle, which sets it off',
    press: both(enemyAt(420), shotAhead(300)),
    leave: both(enemyAt(420), shotAhead(300), shotDown),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down for a beam, which destroys any shot',
    press: both(enemyAt(420), enemyArmedAs('ragnarok_ark'), turnedFromUs(90)),
    leave: both(enemyAt(420), enemyArmedAs('ragnarok_ark'), turnedFromUs(0)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false, stoppedByShots: true }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that only shots can destroy for a shot',
    press: enemyAt(420),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova that cannot be shot down at an enemy that faces it, but not at one too close',
    press: both(enemyAt(420), turnedFromUs(0)),
    leave: both(enemyAt(300), turnedFromUs(0)),
  },
];
