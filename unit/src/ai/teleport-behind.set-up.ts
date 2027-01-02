// When the computer pilot teleports in behind an enemy, one row per decision.
import { byId } from '../sim/arena.ts';
import {
  both,
  drifting,
  enemyAt,
  enemyDrifting,
  enemyFacing,
  facing,
  type Row,
  type Scene,
  type Setup,
} from './ai.set-up.ts';
import { fromDegrees } from '../../../src/maths/angles.ts';

export const enemyTurning =
  (way: 'left' | 'right'): Setup =>
  ({ t }) => {
    t.prev = { [way]: true };
  };

/** The enemy is this far to the right of the central body's centre, its nose turned this way. */
const enemyBeside =
  (distance: number, facing: number): Setup =>
  ({ w, t }) => {
    w.arena.placeFrom(t, w.centralBody, fromDegrees(0), distance);
    t.angle = fromDegrees(facing);
  };

function startingOut({ w }: Scene): void {
  w.time = 1;
}

export const BEHIND_ROWS: Row[] = [
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'teleports in behind a distant enemy',
    press: enemyAt(800),
    leave: enemyAt(400),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not teleport in as the fight starts',
    press: enemyAt(800),
    leave: both(enemyAt(800), startingOut),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: "teleports in only if its own drift, which the teleport keeps, won't carry it off",
    press: both(enemyAt(800), drifting(60)),
    leave: both(enemyAt(800), drifting(-200)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how the enemy moves in that drift',
    press: both(enemyAt(800), drifting(-200), enemyDrifting(-200)),
    leave: both(enemyAt(800), enemyDrifting(200)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'teleports in to drift past an enemy, but not into its back',
    press: both(enemyAt(800), enemyFacing(90), facing(90), drifting(290)),
    leave: both(enemyAt(800), drifting(290)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not teleport in to fly right through an enemy',
    press: both(enemyAt(800), drifting(60)),
    leave: both(enemyAt(800), drifting(350)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how the enemy turns while the drive spools up',
    press: both(enemyAt(800), enemyFacing(40), facing(40), enemyTurning('left'), drifting(290)),
    leave: both(enemyAt(800), enemyFacing(40), facing(40), enemyTurning('right'), drifting(290)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not teleport in on a course into the central body',
    press: both(enemyBeside(700, 90), facing(90), drifting(200)),
    leave: both(enemyBeside(700, 90), facing(90), drifting(-200)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not teleport to a spot too near the central body, which would end somewhere random',
    press: both(enemyBeside(300, 180), facing(180)),
    leave: enemyBeside(300, 0),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision:
      "teleports in only if it can turn the way the enemy faces before it lands, as the teleport doesn't turn it",
    press: both(enemyAt(800), enemyFacing(80)),
    leave: both(enemyAt(800), enemyFacing(100)),
  },
  {
    ship: byId('fold_navigator'),
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how far the enemy gets while the drive spools up',
    press: both(enemyBeside(400, 0), drifting(100), enemyDrifting(200)),
    leave: both(enemyBeside(400, 0), drifting(100), enemyDrifting(-20)),
  },
];
