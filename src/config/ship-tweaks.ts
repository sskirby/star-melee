// The part of a player's tweaks that is about one ship, to give to a friend, who adds it to their own (src/config/add-tweaks.ts).

import { SHIP_LIST } from './tweaks.ts';
import type { Json, ReadJson, TweakFiles } from './types.ts';
import { isObject } from '../maths/util.ts';

export const SOUNDS = 'config/sound.json';

/**
 * The tweak of the ship whose file is at `path`, with what it takes to play with it: its place on the ship list, if the game doesn't have the ship, and the
 * sounds of the player's own that it plays. Empty if the ship is as the game has it. `readJson`: the game's own files.
 */
export function shipTweaks(files: TweakFiles, path: string, id: string, readJson: ReadJson): TweakFiles {
  const ship = files[path];
  if (ship === undefined) return {};
  const sounds = ownSoundsPlayedBy(ship, files[SOUNDS]?.sounds ?? {}, readJson(SOUNDS).sounds);
  return {
    [path]: ship,
    ...(!isShipped(path, readJson) && { [SHIP_LIST]: { ships: { entries: { [id]: id } } } }),
    ...(Object.keys(sounds).length && { [SOUNDS]: { sounds } }),
  };
}

/** Those of the tweaked sounds that the game doesn't have and that the ship plays, also as the start of a looped one. */
function ownSoundsPlayedBy(ship: Json, tweakedSounds: Json, shippedSounds: Json): Record<string, Json> {
  const own: [string, Json][] = Object.entries(tweakedSounds).filter(([name]) => !Object.hasOwn(shippedSounds, name)),
    named = soundsIn(ship),
    starts = own.filter(([name]) => named.includes(name)).map(([, sound]) => sound?.start);
  return Object.fromEntries(own.filter(([name]) => named.includes(name) || starts.includes(name)));
}

/** The names of the sounds that its abilities play, however deep in it those are. */
function soundsIn(value: Json): string[] {
  if (!isObject(value) && !Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([key, inside]) =>
    key === 'sound' && typeof inside === 'string' ? [inside] : soundsIn(inside),
  );
}

function isShipped(path: string, readJson: ReadJson): boolean {
  try {
    return !!readJson(path);
  } catch {
    return false;
  }
}
