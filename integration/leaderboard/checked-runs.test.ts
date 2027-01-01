// Runs played in the real game, and played again by the job that checks them (tools/leaderboard.ts), each with its own release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check } from '../../tools/leaderboard.ts';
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
} from '../../unit/tools/releases.set-up.ts';

test('each run is played again with the release it was played on, which needs no packages installed', async () => {
  // (one test: flying a run, and playing it again from a real git repository, take many seconds)
  const { game } = await goodRun(),
    sent = { ...game.gauntlet.toSend!, release: first };
  const at = START + 4 * DAY;
  // The same fights as a daily run, whose own seed only tells it from other tries.
  const of = { day: 5, seed: sent.seed, ship: sent.ship, opponents: game.gauntlet.run!.opponents.map((s) => s.id) },
    daily = { ...sent, seed: 999, day: 5, of };
  const { error } = console;
  console.error = () => {}; // (what broke down, for the job's log)
  const away = path.join(repo, '.git', 'away');
  git('worktree', 'add', '--detach', away, 'main');
  rmSync(away, { recursive: true });
  const verdicts = check(
    repo,
    [
      { ...sent, id: 1, sentAt: at },
      { ...sent, id: 2, sentAt: at, release: broken },
      { ...sent, id: 3, sentAt: at, release: bare },
      { ...sent, id: 4, sentAt: at, release: 'b'.repeat(40) },
      { ...sent, id: 5, sentAt: at, keys: '?' },
      { ...sent, id: 6, sentAt: at, picks: [] },
      { ...sent, id: 7, sentAt: at, release: second },
      { ...daily, id: 8, sentAt: at },
      { ...daily, id: 9, sentAt: at, release: beforeDaily },
      { ...daily, id: 10, sentAt: at, of: undefined },
    ],
    { main: 'main', first: bare, good: sent },
  );
  // What breaks down for a run that is known to be good too says nothing about any run, and fails the check.
  const alone = (options: Parameters<typeof check>[2]) =>
    check(repo, [{ ...sent, id: 1, sentAt: at }], { main: 'main', first: bare, good: sent, ...options });
  const goesWrong = (why: string) => (e: Error) => {
    const at = e.message.indexOf('the check itself goes wrong');
    assert.ok(at >= 0 && e.message.indexOf(why, at) >= 0, e.message);
    return true;
  };
  assert.throws(() => alone({ main: 'nowhere' }), goesWrong('its check breaks down'));
  assert.throws(() => alone({ replaySeconds: 0.01 }), goesWrong('its replay takes too long'));
  // So does one whose replays only come to something else, as after an update of Node.
  const short = { ...sent, release: quick, points: 7 };
  for (const odd of [{ release: broken }, { picks: [] }, { points: 1 }])
    assert.throws(
      () =>
        check(repo, [{ ...short, id: 1, sentAt: at, ...odd }], {
          main: 'main',
          first: bare,
          good: { ...short, points: 2 },
        }),
      /the check itself goes wrong/,
    );
  // A git that is killed once is not the run's doing either. (While it adds a worktree, it leaves half a release and a lock behind.) It works again for the next run.
  const bin = path.join(repo, '.git', 'bin'),
    { PATH } = process.env;
  mkdirSync(bin);
  for (const command of ['cat-file', 'worktree', 'rev-parse']) {
    const once = path.join(bin, command);
    writeFileSync(
      path.join(bin, 'git'),
      `#!/bin/sh\nPATH='${PATH}'\nif [ "$1" = ${command} ] && [ ! -e '${once}' ]; then\n  touch '${once}'\n  [ "$2" = add ] && git "$@" --lock && rm -r "$6/src"\n  kill -9 $$\nfi\nexec git "$@"\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}:${PATH}`;
    const both = check(
      repo,
      [1, 2].map((id) => ({ ...short, id, sentAt: at })),
      { main: 'main', first: bare, good: short },
    );
    process.env.PATH = PATH;
    assert.deepEqual(both[0], { id: 1, problem: 'its check breaks down', broken: true }, command);
    assert.ok('played' in both[1], `${command}: ${JSON.stringify(both[1])}`);
  }
  console.error = error;
  const { points, won } = game.gauntlet.run!;
  assert.ok(
    'played' in verdicts[0] &&
      verdicts[0].played.points === points &&
      verdicts[0].played.won === won &&
      verdicts[0].balance === 1,
    JSON.stringify(verdicts[0]),
  );
  const [today, old, lost] = verdicts.splice(7);
  assert.ok('played' in today && today.played.points === points && today.played.won === won, JSON.stringify(today));
  assert.deepEqual(old, { id: 9, problem: 'a release from before there were daily runs' });
  assert.ok('problem' in lost && /not the run of that day/.test(lost.problem), JSON.stringify(lost));
  const { balance } = verdicts.pop() as { balance?: number };
  assert.equal(balance, 2, 'the version of its own release');
  assert.deepEqual(verdicts.slice(1), [
    { id: 2, problem: 'its replay breaks down', broken: true },
    { id: 3, problem: 'a release from before there was a leaderboard' },
    { id: 4, problem: 'no such release' },
    { id: 5, problem: 'not a run' },
    { id: 6, problem: 'a choice that was not offered' },
  ]);
  assert.deepEqual(alone({ minutes: 0 }), [{ id: 1, late: true }], 'the rest wait for the next job');
  const worktrees = git('worktree', 'list').split('\n');
  assert.equal(worktrees.length, 2, 'nothing is left behind');
  assert.ok(
    worktrees[1].includes('/.git/away '),
    'and a worktree of the developer, whose folder is not there just now, is not forgotten',
  );
});
