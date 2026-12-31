// What the status line of an online game says: the room, how the connection is and who watches.

import type { OnlineSession } from './online.ts';

/** The round trip, in words. */
export const pingText = (rtt: number) => `${Math.round(rtt)} ms ping`;

/** What you are in the room: as its host, your browser runs it. */
const role = (o: OnlineSession): string => (o.watching ? 'Spectator' : o.me === 0 ? 'Host' : 'Guest');

/** Which room you are in, and as what. */
export const roomText = (o: OnlineSession): string => `${role(o)}${o.code && !(o.melee && o.codeGone) ? ` · room ${o.code}` : ''}`;

/** How the connection is, and who else is there. */
export function connectionText(o: OnlineSession): string {
  const parts: string[] = [];
  if (o.rtt != null) parts.push(pingText(o.rtt));
  // Host: how long after a key press it takes effect. A guest sees its own at once (src/online/foresight.ts).
  if (o.hostTicks && !o.hostTicks.watching && o.me === 0) parts.push(`${Math.round(o.hostTicks.delayTicks * o.hostTicks.world.dt * 1000)} ms delay`);
  const n = o.watcherCount;
  if (n) parts.push(`${n} watching`);
  if (o.hostTicks?.resyncs) parts.push(`resynced ${o.hostTicks.resyncs}×`);
  return parts.join(' · ');
}

/** Both. */
export const netInfoText = (o: OnlineSession): string => [roomText(o), connectionText(o)].filter(Boolean).join(' · ');
