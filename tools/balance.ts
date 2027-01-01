// The game's balance version: 1 when it was first shown, and one more for each commit on main since then that changed how
// the gauntlet's fights go or what they are worth. The leaderboard shows which one each run was flown on.
// It is counted from git's history, so nobody has to raise it, and two pull requests can't take the same number.

import { execFileSync } from 'node:child_process';

/** The commit that opened the leaderboard to players (PR 287). */
const FIRST = 'e6b0ffb7e9a17036329b9ae9a452809a595f2a4a';
/** Had the signatures, among all that is only the campaign's, until each moved to its ship's own file. */
const CAMPAIGN = 'config/campaign.json',
  MISSIONS = 'config/missions.json';
/**
 * What decides a gauntlet's fights and points. The recorded fights, whole gauntlet runs among them, change with the code. They
 * can't have every upgrade on every ship, so src/gauntlet/gauntlet.ts counts whatever is changed in it: better a version too many than one too few.
 *
 * Careful with this and LOOKS: history is counted again each time, but the runs on the leaderboard keep the version they
 * were given. Only add a setting to LOOKS that no commit since FIRST has changed.
 */
const DECIDES = [
  'unit/golden/replays.json',
  'src/gauntlet/gauntlet.ts',
  'src/fight-setup/upgrades.ts',
  'config/gauntlet.json',
  'config/game.json',
  'config/ships',
];
/** What decides them too since a win can offer a ship's signature or a graft. Changes from before that count for nothing. */
const SINCE_SIGNATURES = ['src/fight-setup/improvements.ts', CAMPAIGN];
/** ...and since a run goes over a map, with missions and bosses on it. */
const SINCE_MAP = ['src/gauntlet/gauntlet-map.ts', 'src/gauntlet/gauntlet-fights.ts', MISSIONS];
/** Where these were until src/ and the tests were grouped into directories. */
const BEFORE: Record<string, string> = {
  'unit/golden/replays.json': 'test/golden/replays.json',
  'src/gauntlet/gauntlet.ts': 'src/gauntlet.ts',
  'src/fight-setup/upgrades.ts': 'src/upgrades.ts',
  'src/fight-setup/improvements.ts': 'src/improvements.ts',
  'src/gauntlet/gauntlet-map.ts': 'src/gauntlet-map.ts',
  'src/gauntlet/gauntlet-fights.ts': 'src/gauntlet-fights.ts',
};
const ALL = [...DECIDES, ...SINCE_SIGNATURES, ...SINCE_MAP].flatMap((file) =>
  BEFORE[file] ? [file, BEFORE[file]] : [file],
);
/** Settings that only change what is seen, heard or read, wherever they are in those config files, or that only count in a run for two, which is on no leaderboard. */
const LOOKS = new Set([
  '$schema',
  'name',
  'inspiration',
  'role',
  'description',
  'icon',
  'model',
  'color',
  'sound',
  'shellScale',
  'render',
  'jokes',
  'highlights',
  'replaySeconds',
  // A central body's (variety, in config/game.json).
  'names',
  'palettes',
  'nebulaPalettes',
  'atmosphereColors',
  'asteroidColors',
  'cloudColor',
  'clouds',
  'land',
  'iceCaps',
  'glow',
  'rings',
  'rotationSpeed',
  // The gauntlet's, for two players.
  'towedCrew',
]);

/** The same in config/missions.json, and what only a melee has. */
const MISSION_LOOKS = new Set(['text', 'foe', 'goals']);

/** Settings renamed with no change to any fight: history before the rename is read by the new name. */
const RENAMED = [
  ['"friendlyFire":', '"ownShotsHurt":'],
  ['"roasts":', '"jokes":'],
];

/** Classes renamed with no change to any fight: [was, is]. A commit that only gives a file's code such a name, or other imports, changes no rule in it. */
const RENAMED_CLASSES = [['World', 'Fight']];
/** Code without its imports, by the newest names. (An import that gives a thing another name stays: that can swap one rule for another.) */
const byNewNames = (code: string): string =>
  RENAMED_CLASSES.reduce(
    (text, [was, is]) => text.replace(new RegExp(`\\b${was}\\b`, 'g'), is),
    code.replace(/^import\s(?![^;]*\sas\s)[^;]*;\n/gm, ''),
  );

/** A file's settings without the looks. Of the campaign's only those that a gauntlet has too: with `map`, also its flagship and gate. */
const rules = (file: string, json: string, map: boolean): string => {
  const read = JSON.parse(RENAMED.reduce((text, [was, is]) => text.replace(was, is), json)) as {
    signatures?: unknown;
    flagship?: unknown;
    retreat?: unknown;
  };
  const ofCampaign = map ? [read.signatures, read.flagship, read.retreat] : read.signatures;
  return JSON.stringify(file === CAMPAIGN ? ofCampaign : read, (key, value: unknown) =>
    LOOKS.has(key) || (file === MISSIONS && MISSION_LOOKS.has(key)) ? undefined : value,
  );
};

/** The formatter's settings, and its name on the line of package.json with its version: a commit that changes either may format all the code anew. */
const FORMAT = 'biome.json',
  FORMATTER = '@biomejs/biome';
/** Code without what a formatter adds or takes away: spaces, semicolons, brackets, and a comma or bar at the end or start of a list. */
const unformatted = (code: string): string =>
  code
    .replace(/,(?=\s*[)\]}>])/g, '')
    .replace(/([=:<(])\s*\|/g, '$1')
    .replace(/[\s;()]+/g, '');

/** Did git not get to answer: it was stopped, or couldn't start? (Without git at all there is no history to count in, which is an answer.) */
const noAnswer = (e: unknown): boolean => {
  const { signal, syscall, code } = e as NodeJS.ErrnoException & { signal?: string | null };
  return !!signal || (!!syscall?.startsWith('spawnSync') && code !== 'ENOENT');
};

/** The balance version of a commit in the repository at `repo`. Null if its history isn't all there to count in, as in a shallow clone. Throws if git didn't get to answer, so that it is asked again. */
export function balanceOf(repo: string, commit = 'HEAD', first = FIRST): number | null {
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  const lines = (...args: string[]): string[] =>
    git(...args)
      .split('\n')
      .filter(Boolean);
  /** Did the gauntlet have this setting yet? */
  const had = (c: string, setting: 'signature' | 'missions'): boolean =>
    lines('ls-tree', '--name-only', c, 'config/gauntlet.json').length > 0 &&
    setting in (JSON.parse(git('show', `${c}:config/gauntlet.json`)) as object);
  /** The lines that this commit brought to files of the game's code, but for those that only came along with a file that moved. */
  const broughtBy = (c: string): Set<string> =>
    new Set(
      lines('diff', '--no-color', '--no-ext-diff', '-M', '-l10000', '-U0', `${c}^1`, c, '--', 'src')
        .filter((line) => line.startsWith('+'))
        .map((line) => line.slice(1)),
    );
  /**
   * Did this commit only move the file: is its code as it was, and did the commit bring each line that it lost to another file?
   * (Imports and comments don't count, as moving a file always changes the paths in them.)
   */
  const sameCode = (c: string, from: string, to: string): boolean => {
    const code = (at: string) => lines('show', at).filter((line) => !/^\s*(import |\/\/|$)/.test(line));
    const was = code(`${c}^1:${from}`),
      is = code(`${c}:${to}`),
      kept = new Set(is);
    const lost = was.filter((line) => !kept.has(line)),
      brought = lost.length ? broughtBy(c) : new Set();
    return was.filter((line) => kept.has(line)).join('\n') === is.join('\n') && lost.every((line) => brought.has(line));
  };
  /**
   * Did this commit only format the file anew? It has to change the formatter for that, as `unformatted` doesn't see
   * brackets that change a sum.
   */
  const onlyFormatted = (c: string, file: string): boolean =>
    [
      ['--', FORMAT],
      [`-G${FORMATTER}`, '--', 'package.json'],
    ].some((what) => lines('diff', '--name-only', `${c}^1`, c, ...what).length > 0) &&
    unformatted(git('show', `${c}^1:${file}`)) === unformatted(git('show', `${c}:${file}`));
  /** Did this commit only change what the file imports, or the name of a class? */
  const onlyRenamed = (c: string, file: string): boolean =>
    byNewNames(git('show', `${c}^1:${file}`)) === byNewNames(git('show', `${c}:${file}`));
  const changedBy = (c: string): boolean => {
    const changes = lines('diff', '--name-status', '--no-renames', `${c}^1`, c, '--', ...ALL).map((line) =>
      line.split('\t'),
    );
    const gone = new Set(changes.filter(([how]) => how === 'D').map(([, file]) => file));
    const moved = changes
      .filter(([how, file]) => how === 'A' && gone.has(BEFORE[file]) && sameCode(c, BEFORE[file], file))
      .flatMap(([, file]) => [file, BEFORE[file]]);
    return changes.some(([how, file]) => {
      if (moved.includes(file)) return false;
      if (
        [...SINCE_SIGNATURES, ...SINCE_SIGNATURES.map((f) => BEFORE[f])].includes(file) &&
        !had(`${c}^1`, 'signature')
      )
        return false;
      if ([...SINCE_MAP, ...SINCE_MAP.map((f) => BEFORE[f])].includes(file) && !had(`${c}^1`, 'missions')) return false;
      if (how === 'M' && file.endsWith('.ts')) return !onlyFormatted(c, file) && !onlyRenamed(c, file);
      if (how !== 'M' || !file.startsWith('config/')) return true;
      const map = file === CAMPAIGN && had(`${c}^1`, 'missions');
      return rules(file, git('show', `${c}^1:${file}`), map) !== rules(file, git('show', `${c}:${file}`), map);
    });
  };
  try {
    if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') return null;
    // (The commit that brought this file recorded more fights, which counts as the first change: it makes no version 2.)
    return Math.max(
      1,
      lines('rev-list', '--first-parent', `${first}..${commit}`, '--', ...ALL).filter(changedBy).length,
    );
  } catch (e) {
    if (noAnswer(e)) throw e;
    return null; // (no git, or a copy with another history)
  }
}
