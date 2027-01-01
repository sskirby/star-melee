// Where a release has the files that the check of a leaderboard run needs (tools/leaderboard.ts, tools/replay-run.ts): it plays the run
// again by the release it was flown on, which may be from before src/ was grouped into directories (at the end of December 2026).

import { existsSync } from 'node:fs';
import path from 'node:path';

const PLACES = {
  config: ['src/config/config.ts', 'src/config.ts'],
  replay: ['src/leaderboard/gauntlet-replay.ts', 'src/gauntlet-replay.ts'],
  two: ['src/leaderboard/coop-replay.ts'],
  day: ['src/leaderboard/day.ts', 'src/day.ts'],
};

/** This file of the game in the folder `game`, or undefined if that release has none. */
export const fileOf = (game: string, file: keyof typeof PLACES): string | undefined =>
  PLACES[file].map((place) => path.join(game, place)).find((place) => existsSync(place));
