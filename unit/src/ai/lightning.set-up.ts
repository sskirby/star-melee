// What the computer pilot decides about lightning that arcs on, one row per decision.
import { byId } from '../sim/arena.ts';
import {
  both,
  droneAt,
  enemyAt,
  enemyShield,
  leechOnUs,
  rockAt,
  shotAhead,
  shotAt,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { fromDegrees, radians } from '../../../src/maths/angles.ts';

/** One of the enemy's decoys, well off our nose and nearer than the enemy. */
function decoyAside(at: Scene): void {
  droneAt(0, 'decoy')(at);
  at.w.arena.placeFrom(at.w.drones[0], at.s, fromDegrees(-60), 240);
}

/** We are 200 off the central body's surface and face it; the enemy is 130 from where our beam strikes, in this direction. */
function byWhereWeStrike(degreesRound: number): Setup {
  return ({ w, s, t }) => {
    const { centralBody } = w;
    w.arena.placeFrom(s, centralBody, fromDegrees(180), centralBody.r + 200);
    const strikes = w.arena.pointFrom(centralBody, fromDegrees(180), centralBody.r);
    w.arena.placeFrom(t, strikes, fromDegrees(degreesRound), 130);
  };
}

const beforeTheBody = byWhereWeStrike(120),
  behindTheBody = byWhereWeStrike(60);

/** One of the enemy's drones beyond it, with this much room between their hulls. */
function besideEnemy(gap: number): Setup {
  return (at) => {
    droneAt(0, 'fighter')(at);
    const { w, t } = at,
      [d] = w.drones;
    w.arena.placeFrom(d, t, radians(0), t.r + gap + d.r);
  };
}

export const LIGHTNING_ROWS: Row[] = [
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not count on its lightning arcing from a shielded enemy to a leech on its hull',
    press: both(enemyAt(180), droneAt(60, 'leech'), enemyShield(3)),
    leave: both(enemyAt(180), leechOnUs, enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shielded enemy when it would arc on to a drone',
    press: both(enemyAt(300), droneAt(200, 'fighter'), enemyShield(3)),
    leave: both(enemyAt(300), enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'knows how far lightning arcs on from a shielded enemy, from hull to hull',
    press: both(enemyAt(300), besideEnemy(179), enemyShield(3)),
    leave: both(enemyAt(300), besideEnemy(181), enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at an asteroid that it would arc on to the enemy from',
    press: both(enemyAt(330, 40), rockAt(250)),
    leave: enemyAt(330, 40),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire its lightning at an asteroid when it would only arc on to a shield',
    press: both(enemyAt(330, 40), rockAt(250)),
    leave: both(enemyAt(330, 40), rockAt(250), enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision:
      'does not count a drone that its lightning would reach only straight from a shielded enemy, not by way of an asteroid',
    press: both(enemyAt(330, 40), rockAt(250), besideEnemy(110)),
    leave: both(enemyAt(330, 40), rockAt(250), besideEnemy(110), enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire its lightning by way of an asteroid at a shield while it is after a decoy',
    press: both(enemyAt(330, 40), rockAt(250), decoyAside),
    leave: both(enemyAt(330, 40), rockAt(250), decoyAside, enemyShield(3)),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shot that it would arc on to the enemy from',
    press: both(enemyAt(330, 40), shotAhead(250, 0)),
    leave: enemyAt(330, 40),
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at the central body when it would arc on to the enemy from there',
    press: beforeTheBody,
    leave: behindTheBody,
  },
  {
    ship: byId('psion_arbiter'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shielded enemy with a shot near it that it would arc on to',
    press: both(enemyAt(150), shotAt(100), enemyShield(3)),
    leave: both(enemyAt(150), enemyShield(3)),
  },
];
