// How often each file changed, as read from git's log (tools/code-stats/changes.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesIn, nameNow, SWEEP } from '../../../tools/code-stats/changes.ts';

/** What git prints of these commits, newest first. */
const log = (...commits: string[][]) => commits.map((lines) => `\0\n\n${lines.join('\n')}\n`).join('');
const NOTHING_MOVED_SINCE = new Map();

test('a file counts once for each commit that changed it', () => {
  const { times } = changesIn(log(['M\tsrc/a.ts', 'M\tsrc/b.ts'], ['A\tsrc/a.ts']), NOTHING_MOVED_SINCE);
  assert.deepEqual(
    [...times],
    [
      ['src/a.ts', 2],
      ['src/b.ts', 1],
    ],
  );
});

test('what changed before a file moved counts for where it is now', () => {
  const { times } = changesIn(
    log(['R090\tsrc/b.ts\tsrc/c.ts'], ['R095\tsrc/a.ts\tsrc/b.ts'], ['M\tsrc/a.ts']),
    NOTHING_MOVED_SINCE,
  );
  assert.deepEqual([...times], [['src/c.ts', 3]]);
});

test('the name of a file that moved twice is the last one', () => {
  const { names } = changesIn(log(['R100\tsrc/b.ts\tsrc/c.ts'], ['R100\tsrc/a.ts\tsrc/b.ts']), NOTHING_MOVED_SINCE);
  assert.equal(nameNow(names, 'src/a.ts'), 'src/c.ts');
});

test('a move alone is no change', () => {
  assert.equal(changesIn(log(['R100\tsrc/a.ts\tsrc/b.ts']), NOTHING_MOVED_SINCE).times.size, 0);
});

test('a commit that changes very many files counts for none of them', () => {
  const all = Array.from({ length: SWEEP + 1 }, (_, i) => `M\tsrc/${i}.ts`);
  const { times, sweeps } = changesIn(log(all, ['M\tsrc/0.ts']), NOTHING_MOVED_SINCE);
  assert.equal(sweeps, 1);
  assert.deepEqual([...times], [['src/0.ts', 1]]);
});

test('commits that leave src/ alone are not among those counted', () => {
  assert.deepEqual(
    changesIn(log(['M\tREADME.md'], ['M\tsrc/a.ts', 'M\tREADME.md']), NOTHING_MOVED_SINCE).filesPerCommit,
    [1],
  );
});

test('a file that moved after the last of these commits has the name that it got then', () => {
  const { times } = changesIn(log(['M\tsrc/a.ts']), new Map([['src/a.ts', 'src/b.ts']]));
  assert.deepEqual([...times], [['src/b.ts', 1]]);
});

test('the code of the services counts too', () => {
  const { times } = changesIn(log(['M\tservices/usage/worker.ts']), NOTHING_MOVED_SINCE);
  assert.equal(times.get('services/usage/worker.ts'), 1);
});
