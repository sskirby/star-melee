// The ark's probes: how many it has, where one would fly, and sending one.

import type { Campaign, Outcome } from './campaign.ts';
import { isSolid } from '../config/campaign-rules.ts';
import { type Hex, hexToward, sameHex, wayTo } from '../maths/hex.ts';
import { nothing } from './outcome.ts';

export function probesAboard(c: Campaign): { left: number; next: number; extra?: number } {
  return c.state.probes ?? { left: c.ark.probes, next: c.state.turn };
}

export function canProbe(c: Campaign): boolean {
  return c.free && probesAboard(c).left > 0;
}

/** The hexes that a probe crosses on one of the six ways, as far as the player can know: up to something that is on the map already, or to the edge of the map. */
export function probeWay(c: Campaign, way: number): Hex[] {
  return flight(
    c,
    way,
    (h) => c.isSeen(h) || sameHex(h, c.state.flagship) || c.state.places.some((p) => sameHex(p, h) && c.isNoticed(p)),
  );
}

/** Which way goes closest to a hex, of those that a probe can take: at the edge of the map not all do. */
export function probeWayToward(c: Campaign, at: Hex): number {
  return wayTo(c.state.ark, at, (way) => probeWay(c, way).length > 0);
}

/** Send a probe on one of the six ways. It uncovers every hex it crosses, until it runs into something. That takes none of the ark's time. */
export function sendProbe(c: Campaign, way: number): Outcome | null {
  if (!canProbe(c)) return null;
  const { state } = c,
    line = flight(c, way, () => true);
  if (!line.length) return null;
  spendProbe(c);
  for (const h of line) c.explore(h);
  state.probed = [...new Set([...(state.probed ?? []), ...line.map((h) => c.indexOf(h))])];
  return { ...nothing(), probe: inTheWay(c, line.at(-1)!) };
}

/** The hexes on a way up to the first that is known to stop a probe. */
function flight(c: Campaign, way: number, knows: (h: Hex) => boolean): Hex[] {
  const line: Hex[] = [];
  for (let n = 1; ; n++) {
    const at = c.hexes.find((h) => sameHex(h, hexToward(c.state.ark, way, n)));
    if (at) line.push(at);
    if (!at || (inTheWay(c, at) !== null && knows(at))) return line;
  }
}

/** The name of what a probe runs into at this hex. Null if it flies through. */
function inTheWay(c: Campaign, at: Hex): string | null {
  return sameHex(at, c.state.flagship)
    ? 'the flagship'
    : (c.placeAt(at)?.name ?? c.terrainAt(at).find((t) => isSolid(t) || t.stops)?.name ?? null);
}

/** One probe less. The extra ones go first. */
function spendProbe(c: Campaign): void {
  const { left, next, extra = 0 } = probesAboard(c),
    { turn } = c.state,
    isUnderWay = left < c.ark.probes; // (the next one, if one was out before)
  c.state.probes = extra
    ? { left: left - 1, next, extra: extra - 1 }
    : { left: left - 1, next: isUnderWay ? next : turn + c.rules.probes.every };
}
