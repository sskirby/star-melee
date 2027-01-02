// What the computer pilot (src/ai/ai.ts) has worked out about this moment, which its rules for each ability read.

import { angularRadius, fromDegrees, HALF_TURN, radians, within, type Radians } from '../maths/angles.ts';
import type { Ship, Target } from '../sim/world/world.ts';
import type { Point } from '../sim/space/motion.ts';
import type { SolidBody, Ward } from '../sim/world/entities.ts';

/** Fighting distance for a ship whose config doesn't give one. */
export const DEFAULT_PREFERRED_RANGE = 250;

/** Thrust only when pointing this near the way we want to go. */
export const THRUST_CONE = fromDegrees(70);

/** Where the pilot wants to point, and whether it wants the engine on. */
export interface Steering {
  heading: Radians | null;
  thrust: boolean;
}

/**
 * What the pilot has worked out about this moment. think() fills it in as it
 * goes down its priorities, and the rules read it to decide on each ability.
 */
export class Situation {
  /** The enemy ship, or null when there is none we can see. */
  enemy: Ship | null;
  /** About to hit the central body or an asteroid: getting clear comes before fighting. */
  danger = false;
  /** The danger is an asteroid, not a body that we would crash into. */
  asteroid = false;
  /** The danger is the central body's flare or jets, not the body itself. */
  hazard = false;
  /** A solar flare's front is about to reach us. */
  flareArriving = false;
  /** The body to keep clear of: the central body, or a singularity that we are about to hit. */
  body!: SolidBody;
  /** The arrow from us to it, and its length. */
  bodyDx = 0;
  bodyDy = 0;
  bodyDistance = Infinity;
  /** Closer to its centre than this is too close. */
  bodySafeDistance = 0;
  /** What we are aiming at: the enemy or its decoy. */
  target: Target | null = null;
  /** Distance to what we are aiming at (the enemy or its decoy); Infinity with no enemy. */
  distance = Infinity;
  /** How far we'd have to turn to bring our weapon onto the aim point (which leads a moving target). */
  aimOff: Radians = HALF_TURN;
  /** How far we'd have to turn to throw our storm where the target will be when it gets there; unset without one, or if it is our main gun (then `aimOff` says so). */
  stormOff?: Radians;
  /** How far we'd have to turn to point our nose straight at the target; unset with no enemy. */
  noseOff?: Radians;
  /** How fast we close on the target (negative while drawing away); 0 with no enemy. */
  closingSpeed = 0;
  /** The distance we like to fight at. */
  preferredRange = DEFAULT_PREFERRED_RANGE;
  /** Where the power-up we are going for will be when we get there. */
  fetch: Point | null = null;
  /** The way out, if our side is leaving. */
  wayOut: Point | null = null;
  /** Where we have to go, if anywhere: that way out, home with a wreck, or to what we fetch. */
  destination: Point | null = null;
  /** The ship that we protect, and the rock on its way there that we have to stop. */
  ward: Ward | null = null;
  rockAtWard: Ship | null = null;
  /** Fire the main weapon at what is in our way: an asteroid, a mine, or a platform or transport that isn't ours. */
  shootObstacle = false;
  /** An ability wants the engine on whatever else is going on. */
  thrustOverride = false;
  /** Which way a ram wants our prow pointed; null while we aren't ramming. */
  ramHeading: Radians | null = null;

  constructor(enemy: Ship | null) {
    this.enemy = enemy;
  }

  /** Is our weapon within `tolerance` of the aim point? */
  aimedWithin(tolerance: number): boolean {
    return within(this.aimOff, tolerance);
  }

  /** Is our nose within `tolerance` of pointing straight at the target? */
  noseWithin(tolerance: number): boolean {
    return within(this.noseOff ?? radians(0), tolerance);
  }

  /** Would we have to turn more than `angle` to bring our weapon onto the aim point? */
  aimedBeyond(angle: number): boolean {
    return Math.abs(this.aimOff) > angle;
  }

  /** Is the target more than `angle` away from dead ahead? */
  noseBeyond(angle: number): boolean {
    return Math.abs(this.noseOff ?? 0) > angle;
  }

  /**
   * How far off the aim can be and still hit something of `radius` at the
   * target's distance, but never less than `least`.
   */
  hitTolerance(least: Radians, radius: number): number {
    return Math.max(least, angularRadius(radius, this.distance));
  }

  /** The danger of the central body or a singularity (not an asteroid), with us inside `share` of the safe distance. */
  fallingIntoBody(share: number): boolean {
    return this.fromBody() && this.bodyDistance < this.bodySafeDistance * share;
  }

  /** The danger is the central body itself, or a singularity: we are about to hit it. */
  fromBody(): boolean {
    return this.danger && !this.asteroid && !this.hazard;
  }
}
