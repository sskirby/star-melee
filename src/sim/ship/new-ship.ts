// A new ship: whole, with everything it starts with, where its player starts.

import { abilityOfType } from '../../config/abilities/index.ts';
import type { FittedShip, Input } from '../../config/types.ts';
import { degrees, radians, toRadians } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import type { EveryField, Ship } from '../world/entities.ts';
import { ownSide, TEAMS } from '../world/sides.ts';
import type { World } from '../world/world.ts';
import { startClearOfBelt } from '../asteroid/supply.ts';
import type { ShipNumber } from '../world/seats.ts';

/** A new ship for this player, moving as ships start. `biggestHull`: the radius of the largest ship that starts with it, for which there has to be room as well. */
export function makeShip(
  world: World,
  cfg: FittedShip,
  player: ShipNumber,
  biggestHull = cfg.radius,
  side = ownSide(player),
): Ship {
  const { startPositions, teamStartPositions } = world.game.match;
  const [starts, place] = world.teamed
    ? [teamStartPositions[TEAMS[side]], world.placesInTeam[player]]
    : [startPositions, player];
  const start = starts[place % starts.length];
  // Moved just inside or outside the belt if it would start in it.
  const at = startClearOfBelt(world, start, biggestHull);
  const ship: EveryField<Ship> = {
    id: world.nextId++,
    kind: 'ship',
    player,
    nth: 0,
    side,
    cfg,
    x: at.x,
    y: at.y,
    vx: 0,
    vy: 0,
    angle: toRadians(start.angle ?? degrees(0)),
    r: cfg.radius,
    mass: cfg.mass,
    crew: cfg.aboard ?? cfg.crew,
    crewMax: cfg.crewMax ?? cfg.crew,
    energy: cfg.energy.max,
    cd: { primary: 0, secondary: 0 },
    gear: cfg.gear ? { mine: 0, fire: 0, shots: 0 } : undefined,
    ...nothingUnderWay(),
  };
  const rewind = abilityOfType(cfg, 'rewind');
  if (rewind) {
    ship.trail = [];
    ship.trailMax = Math.ceil(rewind.seconds / TRAIL_STEP) + 1;
  }
  setOff(world, ship);
  return ship;
}

/** What may be under way on a ship, or have happened to it, none of which has yet. */
const nothingUnderWay = () =>
  ({
    shield: 0,
    invuln: 0,
    arriving: 0,
    cloak: 0,
    buff: null,
    boost: null,
    charging: null,
    sweep: null,
    salvo: { primary: null, secondary: null },
    spool: null,
    channel: null,
    tractorTarget: null,
    ranDry: { primary: false, secondary: false },
    channelAcc: 0,
    channelLength: 0,
    channelAim: radians(0),
    channelOn: null,
    channelBounce: null,
    tether: null,
    // Invert swaps left and right, scramble the two abilities too, freeze locks the helm, shutdown kills every system.
    status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 },
    dots: [],
    mode: 0,
    holdCharge: null,
    wallLast: null,
    wallHitCooldown: 0,
    trail: null,
    trailTimer: 0,
    trailMax: 0,
    prev: EMPTY_INPUT,
    heldProjectile: { primary: false, secondary: false },
    centralBodyHitCooldown: 0,
    crashedInto: null,
    lostFor: 0,
    thrusting: false,
    alive: true,
    muzzleIndex: 0,
    towing: undefined,
    flagship: undefined,
    limpets: undefined,
    modeAb: undefined,
    sideShield: undefined,
    recalled: undefined,
    burnCooldown: undefined,
    heldOver: undefined,
    onCall: undefined,
    flewOff: undefined,
    changedSides: undefined,
    returns: undefined,
  }) satisfies Partial<EveryField<Ship>>;

/** Have a new ship move as ships start: on a circular counter-clockwise orbit so nobody falls straight in, or at rest. */
export function setOff(world: World, ship: Ship): void {
  ship.vx = ship.vy = 0;
  if (!world.game.match.startOrbiting) return;
  const dx = ship.x - world.centralBody.x,
    dy = ship.y - world.centralBody.y;
  const r = hypot(dx, dy);
  if (r > 0) {
    const v = Math.sqrt(world.GM / r);
    ship.vx = (-dy / r) * v;
    ship.vy = (dx / r) * v;
  }
}

export const EMPTY_INPUT: Readonly<Input> = Object.freeze({
  thrust: false,
  left: false,
  right: false,
  primary: false,
  secondary: false,
});

export const TRAIL_STEP = 0.05; // seconds between the position samples a rewind teleports back to
