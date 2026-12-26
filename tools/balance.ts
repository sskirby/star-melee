// The game's balance version: 1 when it was first shown, and one more for each commit on main since then that changed how
// the gauntlet's fights go or what they are worth. The leaderboard shows which one each run was flown on.
// It is counted from git's history, so nobody has to raise it, and two pull requests can't take the same number.

import { execFileSync } from 'node:child_process';

/** The commit that opened the leaderboard to players (PR 287). */
const FIRST = 'e6b0ffb7e9a17036329b9ae9a452809a595f2a4a';
/**
 * What decides a gauntlet's fights and points. The recorded fights, whole gauntlet runs among them, change with the code. They
 * can't have every upgrade on every ship, so src/gauntlet.ts counts whatever is changed in it: better a version too many than one too few.
 *
 * Careful with this and LOOKS: history is counted again each time, but the runs on the leaderboard keep the version they
 * were given. Only add a setting to LOOKS that no commit since FIRST has changed.
 */
const DECIDES = ['test/golden/replays.json', 'src/gauntlet.ts', 'config/gauntlet.json', 'config/game.json', 'config/ships'];
/** Settings that only change what is seen, heard or read, wherever they are in those config files, or that only count in a run for two, which is on no leaderboard. */
const LOOKS = new Set([
  '$schema', 'name', 'inspiration', 'role', 'description', 'icon', 'model', 'color', 'sound', 'shellScale', 'render', 'roasts', 'replaySeconds',
  // A central body's (variety, in config/game.json).
  'names', 'palettes', 'nebulaPalettes', 'atmosphereColors', 'asteroidColors', 'cloudColor', 'clouds', 'land', 'iceCaps', 'glow', 'rings', 'rotationSpeed',
  // The gauntlet's, for two players.
  'towedCrew',
]);

/** A file's settings without the looks. */
const rules = (json: string): string => JSON.stringify(JSON.parse(json), (key, value: unknown) => (LOOKS.has(key) ? undefined : value));

/** Did git not get to answer: it was stopped, or couldn't start? (Without git at all there is no history to count in, which is an answer.) */
const noAnswer = (e: unknown): boolean => {
  const { signal, syscall, code } = e as NodeJS.ErrnoException & { signal?: string | null };
  return !!signal || (!!syscall?.startsWith('spawnSync') && code !== 'ENOENT');
};

/** The balance version of a commit in the repository at `repo`. Null if its history isn't all there to count in, as in a shallow clone. Throws if git didn't get to answer, so that it is asked again. */
export function balanceOf(repo: string, commit = 'HEAD', first = FIRST): number | null {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const lines = (...args: string[]): string[] => git(...args).split('\n').filter(Boolean);
  const changedBy = (c: string): boolean => lines('diff', '--name-status', '--no-renames', `${c}^1`, c, '--', ...DECIDES).some((line) => {
    const [how, file] = line.split('\t');
    return how !== 'M' || !file.startsWith('config/') || rules(git('show', `${c}^1:${file}`)) !== rules(git('show', `${c}:${file}`));
  });
  try {
    if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') return null;
    // (The commit that brought this file recorded more fights, which counts as the first change: it makes no version 2.)
    return Math.max(1, lines('rev-list', '--first-parent', `${first}..${commit}`, '--', ...DECIDES).filter(changedBy).length);
  } catch (e) {
    if (noAnswer(e)) throw e;
    return null; // (no git, or a copy with another history)
  }
}
