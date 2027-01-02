// When the computer pilot uses a field around its ship, and what it does about a drone on its hull, one row per decision.
import { type Projectile } from '../../../src/sim/world/world.ts';
import { ability } from '../../support/helpers.ts';
import { byId, withAbility } from '../sim/arena.ts';
import {
  both,
  droneAt,
  enemyAt,
  enemyShield,
  enemyShutDown,
  energy,
  leechOnUs,
  shotAt,
  type Row,
} from './ai.set-up.ts';

/** What makes a shot a claw on a chain: the Crusher's own, and a plain one. */
const CLAW: Partial<Projectile> = { tether: ability(byId('scrap_crusher'), 'secondary', 'projectile').tether };

export const AREA_ROWS: Row[] = [
  {
    ship: byId('concord_explorer'),
    slot: 'secondary',
    type: 'area',
    decision: 'keeps enough energy for a burn with its beam when it pushes',
    press: both(enemyAt(120), energy(17)),
    leave: both(enemyAt(120), energy(16)),
  },
  {
    ship: byId('hex_bloom'),
    slot: 'secondary',
    type: 'area',
    decision: 'shuts down an enemy inside the field',
    press: enemyAt(300),
    leave: enemyAt(500),
  },
  {
    ship: byId('hex_bloom'),
    slot: 'secondary',
    type: 'area',
    decision: 'shuts an enemy down without keeping energy for a missile',
    press: both(enemyAt(250), energy(5)),
    leave: both(enemyAt(250), energy(4)),
  },
  {
    ship: byId('hex_bloom'),
    slot: 'secondary',
    type: 'area',
    decision: 'shuts an enemy down again only once the last time has ended',
    press: enemyAt(250),
    leave: both(enemyAt(250), enemyShutDown(0.1)),
  },
  {
    ship: byId('hex_bloom'),
    slot: 'secondary',
    type: 'area',
    decision: 'shuts down the enemy itself, not its decoy',
    press: both(enemyAt(250), droneAt(200, 'decoy')),
    leave: both(enemyAt(600), droneAt(200, 'decoy')),
  },
  {
    ship: byId('polite_disagreement'),
    slot: 'secondary',
    type: 'area',
    decision: 'turns a single shot around as soon as it has the energy',
    press: both(energy(6), shotAt(80)),
    leave: both(energy(5), shotAt(80)),
  },
  {
    ship: byId('polite_disagreement'),
    slot: 'secondary',
    type: 'area',
    decision: 'does not try to turn a claw on a chain',
    press: shotAt(80),
    leave: shotAt(80, CLAW),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away a close enemy',
    press: enemyAt(120),
    leave: enemyAt(300),
  },
  {
    ship: withAbility('concord_explorer', 'secondary', { subvert: true }),
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away a close enemy with a pulse that turns shots around too',
    press: enemyAt(120),
    leave: enemyAt(300),
  },
  {
    ship: byId('polite_disagreement'),
    slot: 'secondary',
    type: 'area',
    decision: 'does not try to push with one that only turns shots',
    press: shotAt(80),
    leave: enemyAt(120),
  },
  {
    ship: byId('concord_explorer'),
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away two shots',
    press: both(shotAt(80), shotAt(120)),
    leave: shotAt(80),
  },
  // A drone on our hull, which nothing we fire can touch
  {
    ship: byId('polite_disagreement'),
    slot: 'secondary',
    type: 'area',
    decision: 'turns a leech on its way, not one on its hull',
    press: droneAt(80, 'leech'),
    leave: leechOnUs,
  },
  {
    ship: byId('bastion_carrier'),
    slot: 'primary',
    type: 'projectile',
    decision: 'bursts its flak for a leech on its way, not for one on its hull',
    press: both(enemyAt(200), enemyShield(5), droneAt(80, 'leech')),
    leave: both(enemyAt(200), enemyShield(5), leechOnUs),
  },
  {
    ship: byId('nova_ascendant'),
    slot: 'primary',
    type: 'beam',
    decision: 'does not clear harmless shots away for a leech on its hull',
    press: both(shotAt(200), droneAt(100, 'leech')),
    leave: both(shotAt(200), leechOnUs),
  },
];
