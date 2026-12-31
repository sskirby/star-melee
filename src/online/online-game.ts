// The game that an online session is played in: the rules of the menu and of matches (MatchFlow), with the session itself and what is told of it.

import type { MatchFlow } from '../match/match-flow.ts';
import type { OnlineLog } from './online-log.ts';
import type { OnlineSession } from './online.ts';

export interface OnlineGame extends MatchFlow {
  online: OnlineSession | null;
  /** What this browser tells of its online games. */
  readonly onlineLog: OnlineLog;
}
