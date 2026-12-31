// The game's balance version: 1 when it was first shown, and one more for each commit on main since then that changed how
// the gauntlet's fights go or what they are worth. The leaderboard shows which one each run was flown on.
// It is counted from git's history, so nobody has to raise it, and two pull requests can't take the same number.

import { execFileSync } from 'node:child_process';

/** The commit that opened the leaderboard to players (PR 287). */
const FIRST = 'e6b0ffb7e9a17036329b9ae9a452809a595f2a4a';
/** Had the signatures, among all that is only the campaign's, until each moved to its ship's own file. */
const CAMPAIGN = 'config/campaign.json', MISSIONS = 'config/missions.json';
/**
 * What decides a gauntlet's fights and points. The recorded fights, whole gauntlet runs among them, change with the code. They
 * can't have every upgrade on every ship, so src/gauntlet/gauntlet.ts counts whatever is changed in it: better a version too many than one too few.
 *
 * Careful with this and LOOKS: history is counted again each time, but the runs on the leaderboard keep the version they
 * were given. Only add a setting to LOOKS that no commit since FIRST has changed.
 */
const DECIDES = ['test/golden/replays.json', 'src/gauntlet/gauntlet.ts', 'src/fight-setup/upgrades.ts', 'config/gauntlet.json', 'config/game.json', 'config/ships'];
/** What decides them too since a win can offer a ship's signature or a graft. Changes from before that count for nothing. */
const SINCE_SIGNATURES = ['src/fight-setup/improvements.ts', CAMPAIGN];
/** ...and since a run goes over a map, with missions and bosses on it. */
const SINCE_MAP = ['src/gauntlet/gauntlet-map.ts', 'src/gauntlet/gauntlet-fights.ts', MISSIONS];
/** Where the code of these was until src/ was grouped into directories. */
const BEFORE: Record<string, string> = {
  'src/gauntlet/gauntlet.ts': 'src/gauntlet.ts', 'src/fight-setup/upgrades.ts': 'src/upgrades.ts', 'src/fight-setup/improvements.ts': 'src/improvements.ts',
  'src/gauntlet/gauntlet-map.ts': 'src/gauntlet-map.ts', 'src/gauntlet/gauntlet-fights.ts': 'src/gauntlet-fights.ts',
};
/**
 * What such a file held before and after a commit that changed no rule in it, only its place and its imports: no change of the balance.
 * By the names git has for what they held (`git rev-parse <commit>:<file>`), so that a rule that changes with them still counts.
 */
const SAME_RULES = new Map<string, string>([
  // Grouping src/ into directories.
  ['253b3b452b46d6ab9f736bc599f5c71745b6bd5f', 'beef21a313db0206525d65b0adf14be4d8613c9e'],
  ['0b50d4e2687dbb73ad54f195a56702410c448e55', '339016c435775b4995760762f831eb5d6c6e29be'],
  ['b0b048abf859d07859f0ca901cd0569b3a8287af', 'b7f2cdc0c3f3fb0fcd79cc2b28af88463bc51c83'],
  ['ffdfa69af5d2211721ab3bbb99ec9e1af7273f09', '9090c64c896811d6a7f141fbe9eca7c61c03ae57'],
  ['6823b584628dd7c49f70ef959a58169fb410034c', 'c4c0700fc46db81f3a1d2840151362fedc268e4b'],
]);
const ALL = [...DECIDES, ...SINCE_SIGNATURES, ...SINCE_MAP].flatMap((file) => (BEFORE[file] ? [file, BEFORE[file]] : [file]));
/** Settings that only change what is seen, heard or read, wherever they are in those config files, or that only count in a run for two, which is on no leaderboard. */
const LOOKS = new Set([
  '$schema', 'name', 'inspiration', 'role', 'description', 'icon', 'model', 'color', 'sound', 'shellScale', 'render', 'jokes', 'highlights', 'replaySeconds',
  // A central body's (variety, in config/game.json).
  'names', 'palettes', 'nebulaPalettes', 'atmosphereColors', 'asteroidColors', 'cloudColor', 'clouds', 'land', 'iceCaps', 'glow', 'rings', 'rotationSpeed',
  // The gauntlet's, for two players.
  'towedCrew',
]);

/** The same in config/missions.json, and what only a melee has. */
const MISSION_LOOKS = new Set(['text', 'foe', 'goals']);

/** Settings renamed with no change to any fight: history before the rename is read by the new name. */
const RENAMED = [['"friendlyFire":', '"ownShotsHurt":'], ['"roasts":', '"jokes":']];

/** A file's settings without the looks. Of the campaign's only those that a gauntlet has too: with `map`, also its flagship and gate. */
const rules = (file: string, json: string, map: boolean): string => {
  const read = JSON.parse(RENAMED.reduce((text, [was, is]) => text.replace(was, is), json)) as { signatures?: unknown; flagship?: unknown; retreat?: unknown };
  return JSON.stringify(file !== CAMPAIGN ? read : map ? [read.signatures, read.flagship, read.retreat] : read.signatures, (key, value: unknown) => (LOOKS.has(key) || (file === MISSIONS && MISSION_LOOKS.has(key)) ? undefined : value));
};

/** Did git not get to answer: it was stopped, or couldn't start? (Without git at all there is no history to count in, which is an answer.) */
const noAnswer = (e: unknown): boolean => {
  const { signal, syscall, code } = e as NodeJS.ErrnoException & { signal?: string | null };
  return !!signal || (!!syscall?.startsWith('spawnSync') && code !== 'ENOENT');
};

/** The balance version of a commit in the repository at `repo`. Null if its history isn't all there to count in, as in a shallow clone. Throws if git didn't get to answer, so that it is asked again. */
export function balanceOf(repo: string, commit = 'HEAD', first = FIRST, sameRules: ReadonlyMap<string, string> = SAME_RULES): number | null {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const lines = (...args: string[]): string[] => git(...args).split('\n').filter(Boolean);
  /** Did the gauntlet have this setting yet? */
  const had = (c: string, setting: 'signature' | 'missions'): boolean => lines('ls-tree', '--name-only', c, 'config/gauntlet.json').length > 0 && setting in (JSON.parse(git('show', `${c}:config/gauntlet.json`)) as object);
  const changedBy = (c: string): boolean => {
    const changes = lines('diff', '--raw', '--no-abbrev', '--no-renames', `${c}^1`, c, '--', ...ALL).map((line) => {
      const [about, file] = line.split('\t'), [, , was, is, how] = about.split(' ');
      return { was, is, how, file };
    });
    const moved = changes.filter(({ file, is }) => { const from = changes.find((o) => o.file === BEFORE[file]); return !!from && sameRules.get(from.was) === is; }).flatMap(({ file }) => [file, BEFORE[file]]);
    return changes.some(({ how, file }) => {
      if (moved.includes(file)) return false;
      if ([...SINCE_SIGNATURES, ...SINCE_SIGNATURES.map((f) => BEFORE[f])].includes(file) && !had(`${c}^1`, 'signature')) return false;
      if ([...SINCE_MAP, ...SINCE_MAP.map((f) => BEFORE[f])].includes(file) && !had(`${c}^1`, 'missions')) return false;
      if (how !== 'M' || !file.startsWith('config/')) return true;
      const map = file === CAMPAIGN && had(`${c}^1`, 'missions');
      return rules(file, git('show', `${c}^1:${file}`), map) !== rules(file, git('show', `${c}:${file}`), map);
    });
  };
  try {
    if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') return null;
    // (The commit that brought this file recorded more fights, which counts as the first change: it makes no version 2.)
    return Math.max(1, lines('rev-list', '--first-parent', `${first}..${commit}`, '--', ...ALL).filter(changedBy).length);
  } catch (e) {
    if (noAnswer(e)) throw e;
    return null; // (no git, or a copy with another history)
  }
}
