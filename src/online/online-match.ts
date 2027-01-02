// An online match: what is only true of one of the matches that a session plays. The next one starts afresh, with
// nothing left over from the last. How each of its fights is played, tick by tick: HostTicks (src/online/host-ticks.ts).

import type { PlayerNumber } from '../config/players.ts';
import type { DuelResult } from '../fight-setup/teams.ts';
import { NO_TALLY, type Tally } from '../match/tally.ts';
import type { Difference } from '../replay/fight-report.ts';
import type { Recording } from '../replay/replay.ts';
import type { NetMessage, StartInfo } from './protocol.ts';

export class OnlineMatch {
  /** How it began, as the host said. */
  start: StartInfo;
  /** Who we are in it: our seat as it began. */
  readonly flies: PlayerNumber;
  /** Gauntlets: how each of its fights ended so far. */
  readonly results: DuelResult[];
  /** The running score as it began, so without its result. */
  tallyBefore: Tally = NO_TALLY;
  /** What it is played with (OnlineSession.termsNow). */
  terms = '';
  /** Its players still have their seats, so a new name is for the fight on screen too. */
  samePlayers: boolean;
  /** Guest and spectators, if it has one fight: how it ended for the host, until this screen reaches that tick. */
  final: { n: number; s: object } | null = null;
  /** It goes on after a guest was lost, and nobody has resumed it yet. */
  resumed = false;
  /** Whether each player's page has been out of sight since it last ran. */
  wentAway: boolean[] = [false, false];
  /** Where our world was first no longer the host's, and in which fight, if it ever was: a bug. */
  differed: { fight: Recording | null; difference: Difference } | null = null;
  /** Host: every player's inputs of this fight that spectators have yet to be sent, tick by tick, from tick feedStart. */
  private feed: number[] = [];
  private feedStart = 0;

  constructor(
    start: StartInfo,
    { flies, results, samePlayers }: { flies: PlayerNumber; results: readonly DuelResult[]; samePlayers: boolean },
  ) {
    this.start = start;
    this.flies = flies;
    this.results = results.slice();
    this.samePlayers = samePlayers;
  }

  /** What every browser calls it, and the usage service. */
  get sharedId(): string {
    return String(this.start.seed);
  }

  /** This player looks elsewhere, which counts until the match next goes on. */
  noteAway(who: PlayerNumber): void {
    this.wentAway[who] = true;
  }

  /** Host: another fight of it begins, whose ticks start from 0. */
  startFeed(): void {
    this.feed = [];
  }

  /** Host: tick `t` is played with these inputs, which spectators are to be sent. */
  addToFeed(t: number, keys: number[]): void {
    if (!this.feed.length) this.feedStart = t;
    this.feed.push(...keys);
  }

  /** Host: what spectators have yet to be sent of its fight, which counts as sent from now on. Null if there is nothing. */
  takeFeed(): NetMessage | null {
    if (!this.feed.length) return null;
    const feed: NetMessage = { type: 'feed', t: this.feedStart, b: this.feed };
    this.feed = [];
    return feed;
  }
}
