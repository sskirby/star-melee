// Big messages in parts: PeerJS refuses any message of 16,300 bytes or more on
// the kind of connection we open ('json'), and a saved world or the host's
// tweaks are often bigger. So net.ts sends those as several 'part' messages,
// and the other side joins them into the message they were cut from.
//
// The connection keeps order and a message's parts are sent in one go, so a
// message's parts always arrive in a row. The other browser could send
// anything, so the joiner limits how much it keeps, and what it has joined is
// checked like any message that came whole (isReceived).

import type { NetMessage } from './protocol.ts';

/** One piece of a message's JSON; `last` on its last one. */
interface Part {
  type: 'part';
  s: string;
  last: boolean;
}

/**
 * Characters of JSON in a part; a message no longer than this goes whole. One
 * character takes at most 3 bytes to send (a quote or backslash in a part takes
 * 2, for its escape; half of an emoji cut in two takes 6, but only at a part's
 * two ends), so a part never reaches PeerJS's 16,300.
 */
export const PART_CHARS = 5000;

/**
 * The longest message joined, in characters: more than a browser stores for a page
 * (about 5 million), so any tweaks a host has saved arrive. A guest that can't use them
 * (MAX_TWEAKS_BYTES in tweaks.ts) is told why, where a message dropped here would
 * leave it waiting.
 */
export const MAX_JOINED_CHARS = 6_000_000;

/** What to send for `msg`, in order: itself, or its parts if it is too long. */
export function inParts(msg: NetMessage): (NetMessage | Part)[] {
  const text = JSON.stringify(msg);
  if (text.length <= PART_CHARS) return [msg];
  const parts: Part[] = [];
  for (let i = 0; i < text.length; i += PART_CHARS)
    parts.push({ type: 'part', s: text.slice(i, i + PART_CHARS), last: i + PART_CHARS >= text.length });
  return parts;
}

/** Joins the parts that come in on one connection. */
export class PartJoiner {
  #text = '';
  /** The message under way is broken or too long: skip the rest of its parts. */
  #skipping = false;

  /** Take in what arrived. Returns the message it is or completes (still unchecked), or undefined if there is none yet. */
  take(data: unknown): unknown {
    if (typeof data !== 'object' || data === null || (data as { type?: unknown }).type !== 'part') return data;
    const { s, last } = data as { s?: unknown; last?: unknown };
    // Every part but the last is full, so a flood of tiny ones can't pile up either.
    if (
      typeof s !== 'string' ||
      s.length > PART_CHARS ||
      (last !== true && s.length !== PART_CHARS) ||
      this.#text.length + s.length > MAX_JOINED_CHARS
    )
      this.#skipping = true;
    this.#text = this.#skipping ? '' : this.#text + (s as string);
    if (last !== true) return undefined;
    const text = this.#text;
    const broken = this.#skipping;
    this.#text = '';
    this.#skipping = false;
    if (broken) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
}
