// What the computer pilot decides about its beams, one row per decision.
import { type Projectile } from '../../../src/sim/world/world.ts';
import {
  both,
  cloaked,
  droneAt,
  enemyAt,
  enemyShield,
  energy,
  facing,
  holdingBeam,
  pastTheBody,
  rockAt,
  shotAt,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { byId, stillAsteroid, withAbility } from '../sim/arena.ts';
import { fromDegrees } from '../../../src/maths/angles.ts';

/** What makes a shot a bomb with a wide blast. */
const NOVA: Partial<Projectile> = { explode: { radius: 240, damage: 9, push: 0 } };

/** We drift at an asteroid close ahead, with the enemy far behind us. */
function rockAhead({ w, s, t }: Scene): void {
  s.vx = 200;
  stillAsteroid(w, s.x + 110, s.y, 20);
  t.x = s.x - 700;
}

/** We face the central body from 400 away, with the enemy on its far side. */
function atTheBody({ w, s, t }: Scene): void {
  w.arena.placeFrom(s, w.centralBody, fromDegrees(180), 400);
  w.arena.placeFrom(t, w.centralBody, fromDegrees(0), 160);
}

/** The enemy is far away, but a mine of its is 300 to our right, past the central body as above. */
function mineAcrossTheBody(room: number): Setup {
  return (at) => {
    pastTheBody(300, room)(at);
    shotAt(0, { vx: 0, vy: 0, triggerRadius: 40, x: at.t.x, y: at.t.y })(at);
    at.t.x = 1500;
  };
}

export const BEAM_ROWS: Row[] = [
  {
    ship: byId('ragnarok_ark'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam at an enemy in its sights',
    press: enemyAt(300),
    leave: enemyAt(300, 30),
  },
  {
    ship: byId('ragnarok_ark'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam within its range',
    press: enemyAt(400),
    leave: enemyAt(600),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'holds a beam that tracks on an enemy anywhere in its arc',
    press: enemyAt(400, 13),
    leave: enemyAt(400, 25),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'holds a beam that tracks only within its range',
    press: enemyAt(400),
    leave: enemyAt(600),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'burns no shield with a beam that tracks',
    press: enemyAt(300),
    leave: both(enemyAt(300), enemyShield(1)),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'burns a cloaked enemy that it can see close by, straight ahead',
    press: both(enemyAt(150), cloaked),
    leave: both(enemyAt(150, 60), cloaked),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'spends no energy on a fighter that its beam would track',
    press: both(enemyAt(600), droneAt(250, 'decoy')),
    leave: both(enemyAt(600), droneAt(250, 'fighter')),
  },
  {
    ship: byId('umbral_weaver'),
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps a beam across an enemy inside its arc',
    press: enemyAt(250, 25),
    leave: enemyAt(250, 40),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam that aims itself when anything is in range',
    press: enemyAt(300, 180),
    leave: enemyAt(500),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not spend its lasers on asteroids alone',
    press: both(enemyAt(300, 180), rockAt(200, 90)),
    leave: both(enemyAt(500), rockAt(200, 90)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at a shielded enemy for the sake of an asteroid',
    press: both(enemyAt(250), rockAt(200, 90)),
    leave: both(enemyAt(250), rockAt(200, 90), enemyShield(5)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'keeps its lasers for every shot until one is about to hit',
    press: shotAt(80),
    leave: shotAt(200),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not wait for a mine, which may never come nearer',
    press: shotAt(200, { triggerRadius: 30, vy: 0 }),
    leave: shotAt(200, { vy: 0 }),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'shoots a bomb down before its blast would reach',
    press: shotAt(250, NOVA),
    leave: shotAt(250),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'clears harmless shots away to get at a drone',
    press: both(shotAt(200), droneAt(100, 'fighter')),
    leave: both(shotAt(200), droneAt(500, 'fighter')),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at harmless shots for a bomb that its lasers do not reach yet',
    press: both(shotAt(200), shotAt(260, NOVA)),
    leave: both(shotAt(200), shotAt(330, NOVA)),
  },
  {
    ship: withAbility('nova_ascendant', 'primary', { everyShot: false }),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam for one shot at any in range',
    press: shotAt(200),
    leave: shotAt(400),
  },
  {
    ship: byId('dawnstar_battleship'),
    slot: 'secondary',
    type: 'beam',
    decision: 'saves its superweapon for a nearly full battery',
    press: both(enemyAt(600), energy(35)),
    leave: both(enemyAt(600), energy(28)),
  },
  ...(
    [
      ['ragnarok_ark', 'primary', 'beam', 440],
      ['nova_ascendant', 'primary', 'beam', 320],
      ['fold_navigator', 'primary', 'beam', 400],
      ['concord_explorer', 'primary', 'channel', 440],
      ['zealot_lantern', 'secondary', 'channel', 420],
    ] as const
  ).map(
    ([ship, slot, type, distance]): Row => ({
      ship: byId(ship),
      slot,
      type,
      decision: 'does not fire its beam into the central body at an enemy behind it',
      press: pastTheBody(distance, 20),
      leave: pastTheBody(distance, -20),
    }),
  ),
  ...(
    [
      ['ragnarok_ark', 'primary', 'beam'],
      ['umbral_weaver', 'primary', 'beam'],
      ['mire_leech', 'primary', 'beam'],
      ['concord_explorer', 'primary', 'channel'],
      ['zealot_lantern', 'secondary', 'channel'],
    ] as const
  ).map(
    ([ship, slot, type]): Row => ({
      ship: byId(ship),
      slot,
      type,
      decision: 'fires its beam at an asteroid in the way, which clears it',
      press: both(enemyAt(200), rockAt(110)),
      leave: both(enemyAt(900), rockAt(110)),
    }),
  ),
  {
    ship: byId('umbral_weaver'),
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps at an enemy whose hull sticks out past the central body, though its middle does not',
    press: pastTheBody(350, -25),
    leave: pastTheBody(350, -40),
  },
  {
    ship: byId('umbral_weaver'),
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps past the central body, though its nose points at that',
    press: both(pastTheBody(350, -25), facing(-20)),
    leave: both(pastTheBody(350, -40), facing(20)),
  },
  {
    ship: byId('ragnarok_ark'),
    slot: 'primary',
    type: 'beam',
    decision: 'judges by where its nose points whether the central body stops its beam',
    press: both(pastTheBody(400, -5), facing(5)),
    leave: both(pastTheBody(400, 5), facing(-5)),
  },
  {
    ship: byId('ragnarok_ark'),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam that only just grazes an enemy in front of the central body',
    press: both(atTheBody, enemyAt(200, 18)),
    leave: atTheBody,
  },
  {
    ship: byId('concord_explorer'),
    slot: 'primary',
    type: 'channel',
    decision: 'judges by where its tracking beam goes, not its nose, whether the central body stops it',
    press: both(pastTheBody(400, 5), facing(-10)),
    leave: both(pastTheBody(400, -5), facing(10)),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at a mine behind the central body',
    press: mineAcrossTheBody(20),
    leave: mineAcrossTheBody(-20),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'starts charging a beam it holds before it is lined up',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 80),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'keeps charging a beam until it is ready, and lets go once lined up',
    press: both(enemyAt(400), holdingBeam(0.1)),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'holds a charged beam until the enemy is in its sights',
    press: both(enemyAt(400, 30), holdingBeam(0)),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'holds a charged beam until the enemy is in range',
    press: both(enemyAt(700), holdingBeam(0)),
    leave: both(enemyAt(600), holdingBeam(0)),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'holds on to a charged beam while the enemy hides',
    press: both(enemyAt(400), holdingBeam(0), cloaked),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: byId('veiled_crescent'),
    slot: 'primary',
    type: 'beam',
    decision: 'charges its beam for a rock in its way, and lets go at it',
    press: rockAhead,
    leave: both(rockAhead, holdingBeam(0)),
  },
];
