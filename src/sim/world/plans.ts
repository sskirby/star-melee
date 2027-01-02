// What a fight can be set up with besides its ships (WorldOptions): platforms, mines, a convoy, a wreck to tow, a ship to protect... Each is carried
// out by a file in gates/, hazards/ or tasks/: the TugPlan by tug-of-war.ts or tow-job.ts.

import type {
  AmbushConfig,
  ConvoyConfig,
  MineConfig,
  PlatformConfig,
  TugConfig,
  WardConfig,
} from '../../config/mission-types.ts';
import type { Ward } from './entities.ts';
import type { Theme } from './theme.ts';
import type { Side } from './sides.ts';

/** The side that lies in wait. */
export interface AmbushPlan {
  side: Side;
  spec: AmbushConfig;
}

/** The transports of one side. `wins`: how many of them the others have to stop to win (default: as many as they can, src/campaign/campaign-fight.ts). */
export interface ConvoyPlan {
  side: Side;
  count: number;
  spec: ConvoyConfig;
  wins?: number;
}

/** Which side has to last, and for how many seconds: also with no enemy left, if it goes on `toTheEnd`. `exit`: when the time is up its way out opens (WorldOptions.wayOut), which it still has to reach. */
export interface HoldOut {
  side: Side;
  seconds: number;
  toTheEnd?: boolean;
  exit?: boolean;
}

/** How many mines there are. */
export interface Minefield {
  count: number;
  spec: MineConfig;
}

/** One body on its way to becoming another. */
export interface BodyChange {
  from: Theme['centralBody'];
  to: Theme['centralBody'];
  /** Seconds since it started: below 0 while it has yet to. */
  since: number;
  /** The old body has begun to go. */
  started: boolean;
}

/** Whose first lost ship comes back, and with how much of a full crew: 0.5 is half. */
export interface PhoenixPlan {
  side: Side;
  crewShare: number;
}

/** Platforms for one side of a fight. */
export interface PlatformGuard {
  side: Side;
  count: number;
  spec: PlatformConfig;
}

/**
 * `falls`: it is a tow job, and not a tug of war. `side`: whose job that is. `wins`: how many wrecks a side has to bring in (default: one). `burns`: in a job for two
 * teams, how many have to burn up for the others to win, who also win and lose by who is left.
 */
export interface TugPlan {
  side: Side;
  spec: TugConfig;
  falls?: boolean;
  wins?: number;
  burns?: number;
}

/** `look`: the ship that it is. */
export interface WardPlan {
  side: Side;
  spec: WardConfig;
  look: Ward['look'];
}
