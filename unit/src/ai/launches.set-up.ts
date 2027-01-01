// When the computer pilot launches drones, decoys and limpets, one row per decision.
import {
  HOMING,
  both,
  droneAt,
  enemyAt,
  enemyShield,
  latchedOn,
  limpetsOn,
  mineComing,
  shotAt,
  type Row,
  type Setup,
} from './ai.set-up.ts';
import assert from 'node:assert/strict';
import { byId } from '../sim/arena.ts';

/** One of our own limpets, on its way. */
const limpetFlying: Setup = ({ w, s }) => {
  s.energy = 99;
  assert.ok(w.useAbility(s, 'secondary'));
  s.cd.secondary = 0;
};

function crewOf(most: number): Setup {
  return ({ s }) => {
    s.crew = s.crewMax = most;
  };
}

export const LAUNCH_ROWS: Row[] = [
  {
    ship: { ...byId('talon_interceptor'), secondary: byId('ravager_hulk').secondary },
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no boarders that would take more than a quarter of its crew',
    press: both(enemyAt(500), crewOf(24)),
    leave: both(enemyAt(500), crewOf(23)),
  },
  {
    ship: byId('mire_leech'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches limpets while there is room for more on the enemy',
    press: both(enemyAt(500), limpetsOn(4)),
    leave: both(enemyAt(500), limpetsOn(5)),
  },
  {
    ship: byId('mire_leech'),
    slot: 'secondary',
    type: 'summon',
    decision: 'counts the limpets on their way as on the enemy',
    press: both(enemyAt(500), limpetsOn(3), limpetFlying),
    leave: both(enemyAt(500), limpetsOn(4), limpetFlying),
  },
  {
    ship: byId('mire_leech'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no limpet at a decoy of a shielded enemy',
    press: both(enemyAt(500), droneAt(200, 'decoy')),
    leave: both(enemyAt(500), droneAt(200, 'decoy'), enemyShield(5)),
  },
  {
    ship: byId('mire_leech'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no limpet that would get to a shield',
    press: both(enemyAt(500), enemyShield(1)),
    leave: both(enemyAt(500), enemyShield(3)),
  },
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when the enemy is close',
    press: enemyAt(200),
    leave: enemyAt(500),
  },
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when a homing shot hunts it',
    press: both(enemyAt(700), shotAt(300, HOMING)),
    leave: both(enemyAt(700), shotAt(300)),
  },
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when a mine drifts after it',
    press: both(enemyAt(700), mineComing(400)),
    leave: enemyAt(700),
  },
  ...(['fighter', 'swarmer', 'boarder', 'limpet'] as const).map(
    (type): Row => ({
      ship: byId('red_marlin'),
      slot: 'secondary',
      type: 'summon',
      decision: `launches a decoy against a ${type}, not a leech, which isn't worth one`,
      press: both(enemyAt(700), droneAt(300, type)),
      leave: both(enemyAt(700), droneAt(300, 'leech')),
    }),
  ),
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: "launches no decoy because of the enemy's",
    press: both(enemyAt(700), droneAt(400, 'fighter')),
    leave: both(enemyAt(700), droneAt(400, 'decoy')),
  },
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no decoy against a boarder that is on it already',
    press: both(enemyAt(700), droneAt(300, 'boarder')),
    leave: both(enemyAt(700), droneAt(300, 'boarder'), latchedOn(0)),
  },
  {
    ship: byId('red_marlin'),
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no decoy against a fighter on its way home',
    press: both(enemyAt(700), droneAt(300, 'fighter')),
    leave: both(enemyAt(700), droneAt(300, 'fighter', true)),
  },
  ...['bastion_carrier', 'hive_kraken', 'ravager_hulk', 'shard_lattice'].map(
    (ship): Row => ({
      ship: byId(ship),
      slot: 'secondary',
      type: 'summon',
      decision: 'launches its drones at an enemy they can reach',
      press: enemyAt(800),
      leave: enemyAt(1100),
    }),
  ),
];
