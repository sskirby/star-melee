// What a match has to know of playing online: the room that we are in (OnlineSession does what it says) and the host / join dialog
// (OnlineLobby). Both are in src/online/, which imports from here and never the other way round. The Game (src/app/main.ts) puts them together.

import type { SeatingRoom } from '../melee/melee-seating.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import type { CoopRun } from '../gauntlet/coop.ts';
import type { Input } from '../config/types.ts';
import type { SimEvent } from '../sim/world/entities.ts';
import type { Fight } from '../sim/fight.ts';
import type { RoomToReopen } from './choices.ts';
import type { PlayerNumber } from '../config/players.ts';

/** How the host's link to the matchmaking server is doing: down ('lost'), back, or not coming back so the room code is dead ('gone'). */
export type BrokerState = 'lost' | 'back' | 'gone';

/** How long Esc does nothing after the online dialog comes up in the middle of something else (MatchFlow.dialogGrace). */
export const DIALOG_GRACE_SECONDS = 1;

/** The connection to the other browser (Channel, src/online/net.ts). Here it is only passed on. */
export interface Link {
  send(msg: never): void;
  close(): void;
  onMessage(msg: never): void;
  onClose(): void;
}

/** The ticks of the fight, the same on every screen (HostTicks). */
interface FightTicks {
  request: 'pause' | 'resume' | null;
  readonly ready: ReadonlySet<number>;
  flush(): void;
}

/** An online game that we are in. What each of these is: OnlineSession (src/online/online.ts). */
export interface OnlineRoom extends SeatingRoom {
  readonly link: Link;
  readonly code: string;
  readonly melee: (SeatingRoom['melee'] & { readonly seatIds: string[] }) | null;
  readonly gauntlet: {
    readonly alone: boolean;
    readonly wingman: number | null;
    readonly guestName: string;
    share(secret: string): Promise<boolean>;
    choose(index: number): void;
    inputsAlone(): Input[];
    fightOver(run: CoopRun): void;
  };
  readonly work: { run<T>(part: () => T): T; check(): void };
  readonly fight: {
    readonly pace: { readonly waitShown: number };
    readonly paused: boolean;
    hostTicks: FightTicks | null;
    ahead: {
      readonly truth: Fight;
      readonly world: Fight;
      coast(dt: number, check: () => void): void;
      confirmed(ev: SimEvent): void;
    } | null;
    localInput(): Input;
    step(hostTicks: FightTicks, dt: number): void;
  };
  readonly reload: {
    readonly restoring: boolean;
    meleeNext: boolean;
    restore(game: unknown, token?: string): boolean;
    waitAgain(game: unknown, picked: string, token?: string): void;
  };
  readonly flies: PlayerNumber;
  readonly match: {
    readonly start: { readonly countdown: number; readonly pilots?: readonly { readonly human: boolean }[] };
  } | null;
  readonly sharedMatchId: string | null;
  readonly sameAgain: boolean;
  readonly theirAway: boolean;
  readonly awaited: 'lost' | 'back' | null;
  readonly waiting: boolean;
  readonly isOver: boolean;
  readonly closed: boolean;
  begin(): void;
  close(): void;
  playable(part: () => void): boolean;
  note(step: 'left'): void;
  sendPick(): void;
  unready(): void;
  setReady(): void;
  settingChanged(what: 'mode' | 'arena'): void;
  menuKeys(pick: PlayerPick): boolean;
}

/** What a match does with the host / join dialog. What each of these does: OnlineLobby (src/online/online-lobby.ts). */
export interface Lobby {
  cancel(): void;
  reopen(link: Link, code: string, reason: string, broker: BrokerState): void;
  askReload(room: RoomToReopen, why: string): void;
  waitForHost(code: string, reason: string): void;
}
