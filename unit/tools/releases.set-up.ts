// A repository with releases of the game, for the tests of what plays the leaderboard's runs again (tools/leaderboard.ts).
import { after } from 'node:test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DAY = 24 * 60 * 60 * 1000;
/** When the first of its commits was made. */
export const START = Date.UTC(2026, 11, 23);

/** A repository to stand in for ours, with a commit each day from `START` on. */
export const repo = mkdtempSync(path.join(os.tmpdir(), 'star-releases-'));
after(() => rmSync(repo, { recursive: true, force: true }));
export const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
function commit(day: number, message: string): string {
  git('add', '-A');
  const date = new Date(START + day * DAY).toISOString();
  execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      message,
      '--allow-empty',
    ],
    { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } },
  );
  return git('rev-parse', 'HEAD');
}
git('init', '-q', '-b', 'main');
export const bare = commit(0, 'before the leaderboard');
for (const folder of ['src', 'config', 'schemas'])
  cpSync(new URL(`../../${folder}`, import.meta.url), path.join(repo, folder), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), '{ "type": "module" }');
export const first = commit(1, 'first release');
git('switch', '-qc', 'branch');
export const branch = commit(2, 'on a branch');
git('switch', '-q', 'main');
const FIGHTS = path.join(repo, 'config/gauntlet.json'),
  rules = readFileSync(FIGHTS, 'utf8');
writeFileSync(FIGHTS, rules.replace('"choices"', '"unused": 1, "choices"'));
export const second = commit(3, 'the next balance');
writeFileSync(path.join(repo, 'src/leaderboard/gauntlet-replay.ts'), 'import "nowhere";');
export const broken = commit(3, 'a release that does not load');
rmSync(path.join(repo, 'src/leaderboard/day.ts'));
export const beforeDaily = commit(3, 'as before there were daily runs');
// Plays no fights, which take most of the time of a replay: for the tests of what the check makes of an answer, or of none.
writeFileSync(path.join(repo, 'src/config/config.ts'), 'export const loadConfig = async () => ({});');
writeFileSync(
  path.join(repo, 'src/leaderboard/gauntlet-replay.ts'),
  `export function playRun(_, { picks }) {
  if (!picks.length) throw new Error('a choice that was not offered');
  return { season: 1, points: 7, won: 2, of: 8, upgrades: [], repairs: 0 };
}`,
);
export const quick = commit(3, 'a stand-in for a release');
for (const [now, then] of [
  ['src/config/config.ts', 'src/config.ts'],
  ['src/leaderboard/gauntlet-replay.ts', 'src/gauntlet-replay.ts'],
])
  renameSync(path.join(repo, now), path.join(repo, then));
writeFileSync(path.join(repo, 'src/day.ts'), '');
export const inOneFolder = commit(3, 'a stand-in for one from before src/ had directories');
git('merge', '-q', '--no-ff', '-m', 'merge', 'branch');
