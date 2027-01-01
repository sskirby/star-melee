// The game that an online session is played in: the rules of the menu and of matches (MatchFlow), with the session itself, its dialog and what is told of it.

import type { MatchFlow } from '../match/match-flow.ts';
import type { Lobby } from '../match/online-room.ts';
import type { OnlineLobby } from './online-lobby.ts';
import type { OnlineLog } from './online-log.ts';
import type { OnlineSession } from './online.ts';

export interface OnlineGame extends MatchFlow {
  online: OnlineSession | null;
  readonly lobby: Lobby &
    Pick<OnlineLobby, 'watched' | 'open' | 'seated' | 'comeBack' | 'comeBackBehind' | 'waitForReload'>;
  /** What this browser tells of its online games. */
  readonly onlineLog: OnlineLog;
}
