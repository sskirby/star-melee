// What the status line of an online game says: the room, how the connection is and who watches.

import { roleOf } from './online-log.ts';
import type { OnlineSession } from './online.ts';

/** The round trip, in words. */
export const pingText = (rtt: number) => `${Math.round(rtt)} ms ping`;

const ROLE_NAMES = { host: 'Host', guest: 'Guest', spectator: 'Spectator' };

/** Which room you are in, and as what. */
export const roomText = (o: OnlineSession): string =>
  `${ROLE_NAMES[roleOf(o.me)]}${o.code && !(o.melee && o.codeDead) ? ` · room ${o.code}` : ''}`;

/** How the connection is, and who else is there. */
export function connectionText(o: OnlineSession): string {
  const parts: string[] = [];
  if (o.inTouch.rtt != null) parts.push(pingText(o.inTouch.rtt));
  // Host: how long after a key press it takes effect. A guest sees its own at once (src/online/foresight.ts).
  if (o.fight.hostTicks && !o.fight.hostTicks.watching && o.isHost)
    parts.push(`${Math.round(o.fight.hostTicks.delayMs)} ms delay`);
  const n = o.watcherCount;
  if (n) parts.push(`${n} watching`);
  if (o.fight.hostTicks?.resyncs) parts.push(`resynced ${o.fight.hostTicks.resyncs}×`);
  return parts.join(' · ');
}

/** Both. */
export const netInfoText = (o: OnlineSession): string => [roomText(o), connectionText(o)].filter(Boolean).join(' · ');
