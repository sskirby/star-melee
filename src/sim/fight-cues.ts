// Moments of a fight that players should hear about but that the simulation has
// no event for: a shield running out, crew getting low, and what the end of a
// duel means to whoever sits at this screen. Pure TypeScript, so the tests run it in Node.

import type { Ship } from './world/entities.ts';

/** The alarm sounds when a ship's crew falls below this share of its full crew... */
const LOW_CREW = 0.25;
/** ...and not again until it has been back to this share, so drones that leave and dock don't set it off over and over. */
const LOW_CREW_OVER = 0.5;

/** The config/sound.json event for what happened to a ship. */
export type ShipCue = 'shieldDown' | 'lowCrew';

/** Is a ship with this share of its crew left nearly lost? The alarm sounds as it first is, and its HUD bar turns red. */
export const isLowCrew = (share: number): boolean => share < LOW_CREW;

/** Compares each ship's shield and crew with the last time it looked. */
export class ShipWatch {
  private seen = new Map<number, { shielded: boolean; low: boolean }>();

  /**
   * What has happened to these ships since the last look. A ship seen for the first time has had nothing happen to it.
   * `told`: the same ships with the crews to go by, if those on screen are only a guess (src/online/foresight.ts).
   */
  look(ships: readonly Ship[], told = ships): { cue: ShipCue; ship: Ship }[] {
    const cues: { cue: ShipCue; ship: Ship }[] = [];
    for (const ship of ships) {
      if (!ship.alive) {
        this.seen.delete(ship.id);
        continue;
      }
      const was = this.seen.get(ship.id);
      const crew = (told.find((s) => s.id === ship.id) ?? ship).crew / ship.cfg.crew;
      const now = { shielded: ship.shield > 0, low: was?.low ? crew < LOW_CREW_OVER : isLowCrew(crew) };
      if (was?.shielded && !now.shielded) cues.push({ cue: 'shieldDown', ship });
      if (was && !was.low && now.low) cues.push({ cue: 'lowCrew', ship });
      this.seen.set(ship.id, now);
    }
    return cues;
  }

  /** Start afresh: another world, whose ships may have the same ids. */
  reset(): void {
    this.seen.clear();
  }
}

/** The config/sound.json event for the end of a match, or of one of its fights. */
export type ResultCue = 'over' | 'over.draw' | 'over.loss' | 'over.duel';

/**
 * What the end sounds like. `winners`: the players who won (World.winners), none for a draw.
 * `here`: the players flying from this screen (none for a spectator, or when
 * the computer flies both). `moreToCome`: one of several fights of a match that goes on.
 */
export function resultCue(
  winners: readonly number[],
  here: readonly number[],
  { moreToCome = false }: { moreToCome?: boolean } = {},
): ResultCue {
  if (moreToCome) return 'over.duel';
  if (!winners.length) return 'over.draw';
  return here.length && !here.some((p) => winners.includes(p)) ? 'over.loss' : 'over';
}
