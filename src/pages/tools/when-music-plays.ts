// The pieces of music on the sound board, and where the game plays each, by the `music` of config/sound.json with a player's tweaks.

import type { MusicSettings } from '../../config/sound-recipe.ts';
import { PIECES, type MusicPlace } from '../../sound/music.ts';

const WHERE: Readonly<Record<MusicPlace, string>> = {
  menu: 'On the menu.',
  map: "On a campaign's map, and between the fights of a gauntlet.",
  fight: 'In a fight.',
};

/** A piece of music. `name`: as config/sound.json has it. */
export interface PieceOnBoard {
  name: string;
  title: string;
  when: string;
}

/** The game's own pieces, and then those that a player's tweaks add. */
export function musicPieces(music: MusicSettings): PieceOnBoard[] {
  const places = Object.keys(WHERE) as MusicPlace[];
  const names = new Set([...Object.keys(PIECES), ...places.flatMap((place) => music[place] || [])]);
  return [...names].map((name) => ({
    name,
    title: PIECES[name]?.title ?? fileOf(name),
    when:
      places
        .filter((place) => music[place] === name)
        .map((place) => WHERE[place])
        .join(' ') || 'Nothing plays it at the moment.',
  }));
}

/** The name of the file at the end of an address, or all of what isn't one, such as a misspelt name. */
const fileOf = (address: string): string =>
  address
    .split(/[?#]/)[0]
    .split('/')
    .findLast((part) => part) ?? address;
