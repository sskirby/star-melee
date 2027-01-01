// Runs played in the real game, and played again by the job that checks them (services/leaderboard/github-actions/runs.ts), each with its own release.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, type Checked } from '../../services/leaderboard/github-actions/runs.ts';
import { goodRun } from '../support/gauntlet-player.ts';
import {
  bare,
  beforeDaily,
  broken,
  first,
  git,
  quick,
  repo,
  second,
  DAY,
  START,
} from '../../unit/services/leaderboard/github-actions/releases.set-up.ts';

const AT = START + 4 * DAY;
type Job = Parameters<typeof check>[1][number];
type Options = NonNullable<Parameters<typeof check>[2]>;

/** A run that was flown in the game on the first release. */
async function flownRun() {
  const { game } = await goodRun(),
    sent = { ...game.gauntlet.toSend!, release: first },
    { points, won, opponents } = game.gauntlet.run!;
  return { sent, points, won, opponents: opponents.map((s) => s.id) };
}
/** The same fights as a daily run, whose own seed only tells it from other tries. */
function asDailyRun({ sent, opponents }: Awaited<ReturnType<typeof flownRun>>) {
  const of = { day: 5, seed: sent.seed, ship: sent.ship, opponents };
  return { ...sent, seed: 999, day: 5, of };
}

/** A worktree that a developer added to the repository, whose folder is not there just now. */
function addWorktreeWhoseFolderIsGone(): void {
  const away = path.join(repo, '.git', 'away');
  git('worktree', 'add', '--detach', away, 'main');
  rmSync(away, { recursive: true });
}

/** What the check makes of these runs, with `good` as the run that is known to be good. */
const checked = (runs: Omit<Job, 'sentAt'>[], good: Options['good'], options: Partial<Options> = {}): Checked[] =>
  check(
    repo,
    runs.map((run) => ({ ...run, sentAt: AT }) as Job),
    { main: 'main', first: bare, good, ...options },
  );

/** The check fails as a whole, and says this of why. */
function assertCheckGoesWrong(run: () => unknown, why = ''): void {
  assert.throws(run, (e: Error) => {
    const at = e.message.indexOf('the check itself goes wrong');
    assert.ok(at >= 0 && e.message.indexOf(why, at) >= 0, e.message);
    return true;
  });
}

/**
 * Does this while the `git` command of this name is killed the first time it runs. (While it adds a worktree, it leaves
 * half a release and a lock behind.)
 */
function killingGitOnce<T>(command: string, act: () => T): T {
  const bin = path.join(repo, '.git', 'bin'),
    once = path.join(bin, command),
    { PATH } = process.env;
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\nPATH='${PATH}'\nif [ "$1" = ${command} ] && [ ! -e '${once}' ]; then\n  touch '${once}'\n  [ "$2" = add ] && git "$@" --lock && rm -r "$6/src"\n  kill -9 $$\nfi\nexec git "$@"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}:${PATH}`;
  try {
    return act();
  } finally {
    process.env.PATH = PATH;
  }
}

/** Two runs are checked while this git command is killed once: the first breaks down, and it works again for the next. */
function assertKilledGitBreaksOnlyOneCheck(command: string, short: Omit<Job, 'id' | 'sentAt'>): void {
  const both = killingGitOnce(command, () =>
    checked(
      [
        { ...short, id: 1 },
        { ...short, id: 2 },
      ],
      short,
    ),
  );
  assert.deepEqual(both[0], { id: 1, problem: 'its check breaks down', broken: true }, command);
  assert.ok('played' in both[1], `${command}: ${JSON.stringify(both[1])}`);
}

/** The verdict says that the run came to what it came to in the game. */
function assertPlayedTheSame(verdict: Checked, { points, won }: { points: number; won: number }): void {
  assert.ok('played' in verdict, JSON.stringify(verdict));
  assert.deepEqual([verdict.played.points, verdict.played.won], [points, won], JSON.stringify(verdict));
}

type Flown = Awaited<ReturnType<typeof flownRun>>;
/** A run of the quick release, whose replay takes no time. */
const shortRun = (sent: Flown['sent']) => ({ ...sent, release: quick, points: 7 });

/** One run of each kind that the check has something else to say of. The first is the one that was flown. */
function oneOfEachKind(flown: Flown): Omit<Job, 'sentAt'>[] {
  const { sent } = flown,
    daily = asDailyRun(flown);
  return [
    { ...sent, id: 1 },
    { ...sent, id: 2, release: broken },
    { ...sent, id: 3, release: bare },
    { ...sent, id: 4, release: 'b'.repeat(40) },
    { ...sent, id: 5, keys: '?' },
    { ...sent, id: 6, picks: [] },
    { ...sent, id: 7, release: second },
    { ...daily, id: 8 },
    { ...daily, id: 9, release: beforeDaily },
    { ...daily, id: 10, of: undefined },
  ];
}

/** What the check makes of `oneOfEachKind`. */
function assertVerdicts(verdicts: Checked[], flown: Flown): void {
  assertPlayedTheSame(verdicts[0], flown);
  assert.equal((verdicts[0] as { balance: number }).balance, 1);
  assert.deepEqual(verdicts.slice(1, 6), [
    { id: 2, problem: 'its replay breaks down', broken: true },
    { id: 3, problem: 'a release from before there was a leaderboard' },
    { id: 4, problem: 'no such release' },
    { id: 5, problem: 'not a run' },
    { id: 6, problem: 'a choice that was not offered' },
  ]);
  assert.equal((verdicts[6] as { balance: number }).balance, 2, 'the version of its own release');
  const [today, old, lost] = verdicts.slice(7);
  assertPlayedTheSame(today, flown);
  assert.deepEqual(old, { id: 9, problem: 'a release from before there were daily runs' });
  assert.ok('problem' in lost && /not the run of that day/.test(lost.problem), JSON.stringify(lost));
}

/** What breaks down for a run that is known to be good too says nothing about any run, and fails the check. */
function assertFailsAsAWhole(sent: Flown['sent']): void {
  const alone = (options: Partial<Options>) => () => checked([{ ...sent, id: 1 }], sent, options);
  assertCheckGoesWrong(alone({ main: 'nowhere' }), 'its check breaks down');
  assertCheckGoesWrong(alone({ replaySeconds: 0.01 }), 'its replay takes too long');
  // So does one whose replays only come to something else, as after an update of Node.
  const short = shortRun(sent);
  const unlikeGood = (odd: Partial<Job>) => () => checked([{ ...short, id: 1, ...odd }], { ...short, points: 2 });
  assertCheckGoesWrong(unlikeGood({ release: broken }));
  assertCheckGoesWrong(unlikeGood({ picks: [] }));
  assertCheckGoesWrong(unlikeGood({ points: 1 }));
}

function assertNothingLeftBehind(): void {
  const worktrees = git('worktree', 'list').split('\n');
  assert.equal(worktrees.length, 2, 'nothing is left behind');
  assert.ok(
    worktrees[1].includes('/.git/away '),
    'and a worktree of the developer, whose folder is not there just now, is not forgotten',
  );
}

const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {}); // (what broke down, for the job's log)

test('each run is played again with the release it was played on, which needs no packages installed', async (t) => {
  // (one test: flying a run, and playing it again from a real git repository, take many seconds)
  const flown = await flownRun(),
    { sent } = flown;
  quiet(t);
  addWorktreeWhoseFolderIsGone();
  assertVerdicts(checked(oneOfEachKind(flown), sent), flown);
  assertFailsAsAWhole(sent);
  // A git that is killed once is not the run's doing either.
  const short = shortRun(sent);
  assertKilledGitBreaksOnlyOneCheck('cat-file', short);
  assertKilledGitBreaksOnlyOneCheck('worktree', short);
  assertKilledGitBreaksOnlyOneCheck('rev-parse', short);

  const noTime = checked([{ ...sent, id: 1 }], sent, { minutes: 0 });
  assert.deepEqual(noTime, [{ id: 1, late: true }], 'the rest wait for the next job');
  assertNothingLeftBehind();
});
