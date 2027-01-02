// How an online game goes, step by step, for the usage service (services/usage/README.md, `online_steps`): that a room was opened or
// joined, that a fight stands still, that the connection was lost, and so on. Both browsers tell of what they see, under
// the same id of the room, so that one can lay the two side by side. It changes nothing about the game, and never touches the page.
//
// The room's id is a random number that the host makes up and says in its hello. It is not the room code, which would let others in.

import type { Release } from '../browser/release.ts';
import { reportError } from '../telemetry/telemetry.ts';
import { isId, type OnlineStepRow } from '../telemetry/usage-rows.ts';
import { newId } from '../maths/util.ts';
import { HOST, type PlayerNumber, SPECTATOR } from '../config/players.ts';

/** A step that has yet to be sent, and when it happened (performance.now()). */
export interface NotedStep extends Omit<OnlineStepRow, 'seconds_ago'> {
  at: number;
}
export type StepName = OnlineStepRow['step_name'];
type Role = OnlineStepRow['browser_role'];

/** The most steps that a page tells of in an hour. A match takes one or two, so only a game that goes round in circles gets there, and it would fill the database. */
export const MOST_STEPS_AN_HOUR = 300;
const HOUR_MS = 3_600_000;
const NONE = 'not-applicable';
/** What the steps call the browser of player `me`. */
export function roleOf(me: PlayerNumber): Role {
  if (me === HOST) return 'host';
  return me === SPECTATOR ? 'spectator' : 'guest';
}

export class OnlineLog {
  /** The room we are in, if we know its id. */
  room: string | null = null;
  private readonly send: (step: NotedStep) => void;
  private count = 0;
  /** The hour that we are in, and how many steps we have told of in it. */
  private hour = { began: -Infinity, told: 0 };
  private saidTooMany = false;
  /** We are in a room, whose id its host is about to say: that we joined it is told once we know. */
  private joined: NotedStep | null = null;

  constructor(send: (step: NotedStep) => void) {
    this.send = send;
  }

  /** Host: a room opens: a new one, or the one from before a reload. */
  opens(room?: string): void {
    this.tellJoined();
    this.room = isId(room) ? room : newId();
  }

  /** Guest or spectator: on the way to a room. Which one, its host will say. */
  setsOut(): void {
    this.tellJoined();
    this.room = null;
  }

  /** The host has said which room this is (unchecked). */
  isIn(room: unknown): void {
    if (isId(room)) this.room = room; // (a host with an older copy of the game says nothing)
    this.tellJoined();
  }

  private tellJoined(): void {
    const { joined } = this;
    this.joined = null;
    if (joined) this.send({ ...joined, shared_online_room_id: this.room });
  }

  /** This has just happened. `reason`: how or why. `release`: the other browser's, as it says, where that matters. `match`: the online match that has begun. */
  note(
    browser_role: Role,
    step_name: StepName,
    { reason = NONE, release, match = null }: { reason?: string; release?: unknown; match?: string | null } = {},
  ): void {
    const step_number_in_visit = this.count++,
      now = performance.now(); // (counted also if it is left out, so that the numbers show the gap)
    if (!this.countInHour(now)) {
      this.tooMany(step_name);
      return;
    }
    const step: NotedStep = {
      step_number_in_visit,
      shared_online_room_id: this.room,
      shared_online_match_id: match,
      browser_role,
      step_name,
      step_reason: reason,
      other_game_version: release === undefined ? NONE : releaseId(release),
      at: now,
    };
    this.tellJoined();
    if (!this.room && step_name === 'joined') this.joined = step;
    else this.send(step);
  }

  /** One more step in this hour. Returns whether there was still room for it. */
  private countInHour(now: number): boolean {
    if (now - this.hour.began >= HOUR_MS) this.hour = { began: now, told: 0 };
    return this.hour.told++ < MOST_STEPS_AN_HOUR;
  }

  private tooMany(last: StepName): void {
    if (this.saidTooMany) return;
    this.saidTooMany = true;
    reportError(
      new Error('An online game goes round in circles: too many steps in an hour'),
      { online_step: last },
      'online-steps-too-many',
    );
  }
}

/** The id of another browser's release, as it says: the commit it was built from. Whatever else it sends is not kept. */
const releaseId = (theirs: unknown): string => {
  const id = (theirs as Partial<Release> | null | undefined)?.id;
  return typeof id === 'string' && /^([0-9a-f]{40}|dev)$/.test(id) ? id : 'unknown';
};
