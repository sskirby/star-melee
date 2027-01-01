// The pieces of music on the sound board, and where the game plays each, by the `music` of config/sound.json with a player's tweaks.

import type { MusicSettings } from '../../config/sound-recipe.ts';
import { PIECES, type MusicPlace } from '../../sound/music.ts';

const WHERE: Readonly<Record<MusicPlace, string>> = {
  menu: 'On the menu.',
  map: "On a campaign's map, and between the fights of a gauntlet.",
  fight: 'In a fight.',
};

/** A piece of music. `name`: as config/sound.json has it. */
export interface MusicPiece {
  name: string;
  title: string;
  when: string;
}

/** The game's own pieces, and then those that a player's tweaks add. */
export function musicPieces(music: MusicSettings): MusicPiece[] {
  const places = Object.keys(WHERE) as MusicPlace[];
  const names = new Set([...Object.keys(PIECES), ...places.flatMap((place) => music[place] || [])]);
  return [...names].map((name) => ({
    name,
    title: PIECES[name]?.title ?? 'Your own',
    when:
      places
        .filter((place) => music[place] === name)
        .map((place) => WHERE[place])
        .join(' ') || 'Nothing plays it at the moment.',
  }));
}
