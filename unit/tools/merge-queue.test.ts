import '../support/chance.ts';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bringIn, Conflict, nextVersion } from '../../tools/bring-in-main.ts';
import { LOST_AFTER_SECONDS, Place, sorted, ticketFor, ticketText } from '../../tools/merge-queue.ts';
import type { Ask, Ticket } from '../../tools/merge-queue.ts';
import { carried, hasStamp, stampedBefore, withStamp } from '../../tools/stamp.ts';
import { PROTOCOL_VERSION } from '../../src/online/protocol.ts';
import { runPr } from './fakes/gh.ts';

// ---- Taking turns ----

const NOW = Date.parse('2026-12-23T09:00:00Z');
const ticket = (id: number, body: string, secondsAgo = 0, author_association = 'OWNER'): Ticket => ({
  id,
  body,
  updated_at: new Date(NOW - secondsAgo * 1000).toISOString(),
  author_association,
});

test("the queue goes by the oldest ticket that is still renewed, and leaves out what isn't one", () => {
  const all = [
    ticket(5, ticketText(12)),
    ticket(3, ticketText(11), LOST_AFTER_SECONDS + 1),
    ticket(4, ticketText(10), LOST_AFTER_SECONDS),
    ticket(1, 'PR #300 is stuck here, can somebody look?'),
    ticket(2, ticketText(99), 0, 'NONE'),
  ];
  const { waiting, lost } = sorted(all);
  assert.deepEqual(
    [waiting, lost].map((l) => l.map(ticketFor)),
    [[10, 12], [11]],
  );
  assert.deepEqual(sorted([]), { waiting: [], lost: [] });
});

/** GitHub's side of the queue: the comments of its issue. */
function issue() {
  let id = 0;
  const comments: Ticket[] = [],
    at = { now: NOW, fails: '' };
  const ask = (async (method: string, url: string, fields?: Record<string, string>) => {
    if (method === at.fails) throw new Error('gh: Bad Gateway (HTTP 502)');
    if (method === 'GET') {
      const page = Number(/&page=(\d+)/.exec(url)![1]);
      return comments.slice(page * 100 - 100, page * 100).map((c) => ({ ...c }));
    }
    if (method === 'POST')
      return {
        ...comments[comments.push({ ...ticket(++id, fields!.body), updated_at: new Date(at.now).toISOString() }) - 1],
      };
    const i = comments.findIndex((c) => url === `issues/comments/${c.id}`);
    if (i < 0) throw new Error('gh: Not Found (HTTP 404)');
    if (method === 'DELETE') return void comments.splice(i, 1);
    return { ...Object.assign(comments[i], { body: fields!.body, updated_at: new Date(at.now).toISOString() }) };
  }) as Ask;
  return { ask, comments, at };
}

test('PRs are merged one at a time, in the order they came', async () => {
  const { ask, comments } = issue(),
    [a, b, c] = [1, 2, 3].map((n) => new Place(ask, n));
  for (const place of [a, b, c]) await place.join();
  assert.deepEqual(await Promise.all([a, b, c].map((p) => p.ahead())), [[], [1], [1, 2]]);
  await b.leave();
  assert.deepEqual(await c.ahead(), [1]);
  await a.leave();
  assert.deepEqual(await c.ahead(), []);
  await c.leave();
  assert.equal(comments.length, 0);
});

/** PRs 1 and 2 are in the queue, and a minute has passed. */
async function twoWaiting() {
  const queue = issue(),
    [stopped, next] = [1, 2].map((n) => new Place(queue.ask, n));
  await stopped.join();
  await next.join();
  queue.at.now += 60_000;
  return { ...queue, stopped, next };
}
/** Both of their commands have been silent for too long, and PR 3 comes. */
async function bothLapsed() {
  const queue = await twoWaiting(),
    late = new Place(queue.ask, 3); // (its new ticket tells the time)
  queue.at.now += LOST_AFTER_SECONDS * 1000;
  await late.resume();
  return { ...queue, late };
}

test('a command that was stopped, and started again in time, keeps its place', async () => {
  const { ask, comments } = await twoWaiting(),
    again = new Place(ask, 1);
  await again.resume();
  assert.deepEqual([await again.ahead(), comments.length], [[], 2]);
});

test('a command that was stopped for too long has no place to take up again', async () => {
  const { comments } = await bothLapsed();
  assert.equal(comments.length, 2, 'only the two old tickets');
});

test('a command that was stopped holds the queue up for some minutes at most', async () => {
  const { comments, late } = await bothLapsed();
  await late.join();
  assert.deepEqual(await late.ahead(), []);
  assert.equal(comments.length, 1);
});

test('a command that was not stopped after all finds its ticket gone, and joins again at the end', async () => {
  const { comments, stopped, next, late } = await bothLapsed();
  await late.join();
  await late.ahead();
  assert.equal(await next.ahead(), undefined);
  assert.deepEqual(await next.ahead(), [3]);
  for (const p of [stopped, next, late]) await p.leave();
  assert.equal(comments.length, 0);
});

test("a PR that lost its place doesn't take its turn, even if its ticket couldn't be deleted", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: NOW });
  const { ask, comments, at } = issue(),
    [asleep, next] = [1, 2].map((n) => new Place(ask, n));
  await asleep.join();
  at.now += (LOST_AFTER_SECONDS + 1) * 1000;
  await next.join();
  at.fails = 'DELETE';
  assert.deepEqual(await next.ahead(), []);
  assert.equal(await asleep.ahead(), undefined);
  assert.deepEqual(await asleep.ahead(), [2]);
  at.fails = '';
  // By its own clock it can tell too, before it renews a ticket that nobody has looked at since.
  for (const c of [...comments]) if (ticketFor(c) === 1) await ask('DELETE', `issues/comments/${c.id}`);
  const third = new Place(ask, 3);
  await third.join();
  const old = comments.at(-1)!.id;
  t.mock.timers.setTime(NOW + 2 * LOST_AFTER_SECONDS * 1000);
  t.mock.timers.tick(60_000);
  await new Promise((r) => setImmediate(r));
  assert.ok(!comments.some((c) => c.id === old));
  for (const p of [asleep, next, third]) await p.leave();
});

test('a PR never waits for its own old ticket, and leaves none behind', async () => {
  const { ask, comments, at } = issue(),
    stopped = new Place(ask, 7);
  await stopped.join();
  await ask('POST', 'issues/292/comments', { body: ticketText(7) }); // GitHub took it, but the answer was lost
  const place = new Place(ask, 7);
  at.fails = 'PATCH';
  await place.join();
  assert.equal(comments.length, 2);
  assert.deepEqual(await place.ahead(), []);
  at.fails = '';
  await place.leave();
  assert.equal(comments.length, 0);
  await stopped.leave();
});

test("a ticket that GitHub made twice doesn't stand in its own PR's way", async () => {
  const { ask, comments } = issue();
  // The answer to the first request was lost, so it was sent again.
  const twice = (async (method: 'POST', url: string, fields?: Record<string, string>) => {
    if (method === 'POST') await ask(method, url, fields);
    return ask(method, url, fields);
  }) as Ask;
  const place = new Place(twice, 7);
  await place.join();
  assert.deepEqual([await place.ahead(), comments.length], [[], 2]);
  await place.leave();
  assert.equal(comments.length, 0);
});

test('the queue sees every ticket, however much is written on its issue', async () => {
  const { ask, comments } = issue(),
    first = new Place(ask, 1),
    last = new Place(ask, 2);
  for (let i = 0; i < 120; i++) await ask('POST', 'issues/292/comments', { body: 'Hello' });
  await first.join();
  await last.join();
  assert.deepEqual(await last.ahead(), [1]);
  assert.equal(comments.length, 122);
  await first.leave();
  await last.leave();
});

test("a PR doesn't take its turn while GitHub isn't showing its ticket yet", async () => {
  const { ask, comments } = issue();
  let shown = false;
  const slow = (async (method: 'GET', url: string, fields?: Record<string, string>) =>
    method === 'GET' && !shown ? [] : ask(method, url, fields)) as Ask;
  const place = new Place(slow, 1);
  await place.join();
  assert.equal(await place.ahead(), undefined);
  shown = true;
  assert.deepEqual(await place.ahead(), []);
  assert.equal(comments.length, 1);
  await place.leave();
});

test('a ticket is renewed for as long as its PR waits', async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: NOW });
  const { ask, comments, at } = issue(),
    place = new Place(ask, 1);
  await place.join();
  at.now += 60_000;
  t.mock.timers.tick(60_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(Date.parse(comments[0].updated_at), at.now);
  await place.leave();
  t.mock.timers.tick(600_000);
  assert.equal(comments.length, 0);
});

// ---- Bringing in main ----

const version = (n: number, ...notes: string[]) =>
  `${['2: team battles', '3: random ship', ...notes].map((note) => `// ${note}\n`).join('')}export const PROTOCOL_VERSION = ${n};`;

/** The versions before either side touched it. */
const V3 = version(3);

for (const [what, ours, theirs, result] of [
  [
    "one version each: the PR's comes after main's",
    version(4, '4: mine'),
    version(4, '4: theirs'),
    version(5, '4: theirs', '5: mine'),
  ],
  [
    'two versions each, with notes of any kind',
    version(5, '4: mine', '5: my 3 ships; $&'),
    version(5, '4: theirs (one; two)', '5: $& theirs'),
    version(7, '4: theirs (one; two)', '5: $& theirs', '6: mine', '7: my 3 ships; $&'),
  ],
  // If only one raised it, or neither, git does it.
  ['only the PR raised it: left to git', version(4, '4: mine'), V3, null],
  ['only main raised it: left to git', V3, version(4, '4: theirs'), null],
  // What isn't understood is left to somebody.
  ["the PR's has no note of the new version: left to somebody", version(4), version(4, '4: theirs'), undefined],
  [
    'the PR changed an older note: left to somebody',
    version(4, '4: mine').replace('team', 'duel'),
    version(4, '4: theirs'),
    undefined,
  ],
  ["the PR's note has another number: left to somebody", version(4, '5: mine'), version(4, '4: theirs'), undefined],
  [
    "the PR's note takes two lines: left to somebody",
    version(4, '4: mine,\n// and more'),
    version(4, '4: theirs'),
    undefined,
  ],
  [
    "main's list is of another form: left to somebody",
    version(4, '4: mine'),
    'export const PROTOCOL_VERSION = 4; // 4: theirs',
    undefined,
  ],
  [
    'only main raised it, in a list of another form: left to git',
    V3,
    'export const PROTOCOL_VERSION = 4; // 4: theirs',
    null,
  ],
  ['the PR lowered it: left to somebody', version(2), version(4, '4: theirs'), undefined],
] as const)
  test(`the versions of online play, ${what}`, () => assert.equal(nextVersion(V3, ours, theirs), result));

const PROTOCOL = readFileSync(new URL('../../src/online/protocol.ts', import.meta.url), 'utf8');

test('the list of versions has a line for each, in order, up to the one of today', () => {
  const listed = [...PROTOCOL.matchAll(/^\/\/ (\d+): /gm)].map((m) => Number(m[1]));
  assert.deepEqual(
    listed,
    Array.from({ length: PROTOCOL_VERSION - 1 }, (_, i) => i + 2),
  );
});

test('a new version can be added to the list as it is in the game', () => {
  const next = PROTOCOL_VERSION + 1;
  const raised = (note: string) =>
    PROTOCOL.replace(
      /^export const PROTOCOL_VERSION = .*$/m,
      `// ${next}: ${note}\nexport const PROTOCOL_VERSION = ${next};`,
    );
  const settled = nextVersion(PROTOCOL, raised('mine'), raised('theirs'));
  assert.ok(
    settled?.endsWith(`\n// ${next}: theirs\n// ${next + 1}: mine\nexport const PROTOCOL_VERSION = ${next + 1};`),
    String(settled?.slice(-200)),
  );
});

type Files = Record<string, string>;
const VERSIONS = 'src/online/protocol.ts',
  FIGHTS = 'unit/golden/replays.json';
const BASE: Files = {
  [VERSIONS]: `// Messages\n\n\n${version(3)}\n\n\nexport type A = 1;\n`,
  [FIGHTS]: '{\n "a": 1,\n "b": 1\n}\n',
  'a.txt': 'one\ntwo\n',
};

const gitIn = (folder: string) => {
  const root = path.join(folder, 'clone'),
    env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(folder, 'config'), GIT_CONFIG_SYSTEM: '/dev/null' };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (files: Files, message: string) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    git('add', '-A');
    git('commit', '--quiet', '--allow-empty', '--author', 'Author <author@example.com>', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, origin: path.join(folder, 'origin'), env, git, commit };
};

/** A clone with nothing but BASE in it, and the "GitHub" it was cloned from. Every test gets a copy, which is much faster than making one. */
const TEMPLATE = mkdtempSync(path.join(tmpdir(), 'star-queue-'));
after(() => rmSync(TEMPLATE, { recursive: true, force: true }));
{
  const { root, env, git, commit } = gitIn(TEMPLATE);
  writeFileSync(
    env.GIT_CONFIG_GLOBAL,
    '[user]\n name = Committer\n email = committer@example.com\n[init]\n defaultBranch = main\n',
  );
  mkdirSync(root);
  git('init', '--quiet', '--bare', '../origin');
  git('init', '--quiet');
  git('remote', 'add', 'origin', '../origin'); // (so that a copy has its own)
  git('config', 'user.name', 'Committer'); // (for the commits that the tool makes)
  git('config', 'user.email', 'committer@example.com');
  git('config', 'commit.gpgsign', 'false'); // (whatever the machine's own settings say)
  commit(BASE, 'base');
}

/** A clone with a main and a PR's branch `flak` that both start from BASE, and the "GitHub" it was cloned from. */
function repo(t: TestContext, ours: Files, main: Files) {
  const folder = mkdtempSync(path.join(tmpdir(), 'star-queue-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(TEMPLATE, folder, { recursive: true });
  const at = gitIn(folder),
    { git, commit } = at;
  git('checkout', '--quiet', '-b', 'flak');
  const head = commit(ours, 'flak');
  git('checkout', '--quiet', 'main');
  const tip = commit(main, 'main moves');
  git('push', '--quiet', 'origin', 'main', 'flak');
  return { ...at, head, main: tip };
}

const recordNothing = () => Promise.reject(new Error('nothing to record'));

test('a PR is rebased onto main without touching the checkout, and in the name of its author', async (t) => {
  const { root, git, head, main } = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  const { commit, settled } = await bringIn(root, head, main, recordNothing);
  assert.deepEqual(settled, []);
  assert.deepEqual(git('log', '-1', '--format=%P|%an <%ae>', commit), `${main}|Author <author@example.com>`);
  assert.equal(git('ls-tree', '-r', '--name-only', commit), ['a.txt', 'b.txt', 'c.txt', VERSIONS, FIGHTS].join('\n'));
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('worktree', 'list').split('\n').length, 1);
});

/** The PR `flak` gets these commits too. Returns its last one. */
function more(r: ReturnType<typeof repo>, ...commits: Files[]): string {
  r.git('checkout', '--quiet', 'flak');
  const [last] = commits.map((files, i) => r.commit(files, `more ${i + 1}`)).reverse();
  r.git('push', '--quiet', 'origin', 'flak');
  r.git('checkout', '--quiet', 'main');
  return last;
}
/** The commits that a PR has on top of main, oldest first. */
const onTop = (r: ReturnType<typeof repo>, commit: string) =>
  r
    .git('log', '--reverse', '--format=%P|%s', `main..${commit}`)
    .split('\n')
    .map((l) => l.split('|')[1]);

test('a PR that is rebased keeps its commits', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  const { commit } = await bringIn(r.root, more(r, { 'd.txt': 'mine\n' }), r.main, recordNothing);
  assert.deepEqual(onTop(r, commit), ['flak', 'more 1']);
});

test('a PR whose older commit is in conflict with main, but not what came of it, becomes one commit with all their messages', async (t) => {
  const r = repo(t, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\ntwo\n' });
  const { commit } = await bringIn(
    r.root,
    more(r, { 'a.txt': BASE['a.txt'], 'd.txt': 'mine\n' }),
    r.main,
    recordNothing,
  );
  assert.equal(r.git('log', '-1', '--format=%P', commit), r.main);
  assert.equal(r.git('log', '-1', '--format=%B', commit), 'flak\n\nmore 1');
  assert.deepEqual([r.git('show', `${commit}:a.txt`), r.git('show', `${commit}:d.txt`)], ['theirs\ntwo', 'mine']);
});

test('merges in a PR are gone once it is rebased', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  r.git('checkout', '--quiet', 'flak');
  r.git('merge', '--quiet', '-m', 'Merge main', 'main');
  const head = r.git('rev-parse', 'HEAD');
  r.git('checkout', '--quiet', 'main');
  const { commit } = await bringIn(r.root, head, r.commit({ 'e.txt': 'theirs\n' }, 'main moves on'), recordNothing);
  assert.deepEqual(onTop(r, commit), ['flak']);
});

// (GitHub closes a PR whose branch is main itself.)
test('a PR that main has all the changes of still has a commit of its own once it is rebased', async (t) => {
  const r = repo(t, { 'b.txt': 'same\n' }, { 'b.txt': 'same\n', 'c.txt': 'theirs\n' });
  const { commit } = await bringIn(r.root, r.head, r.main, recordNothing);
  assert.deepEqual(onTop(r, commit), ['flak']);
});

test('merges in a PR are gone also for somebody whose git keeps them in a rebase', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  r.git('checkout', '--quiet', 'flak');
  r.git('merge', '--quiet', '-m', 'Merge main', 'main');
  r.git('push', '--quiet', 'origin', 'flak');
  const head = r.git('rev-parse', 'HEAD');
  r.git('checkout', '--quiet', 'main');
  r.commit({ 'e.txt': 'theirs\n' }, 'main moves on');
  r.git('push', '--quiet', 'origin', 'main');
  r.git('config', '--global', 'rebase.rebaseMerges', 'true');
  const done = await merge({ ...r, head });
  assert.ok(done.ok, done.said);
  assert.equal(
    execFileSync('git', ['log', '--merges', '--format=%s', 'flak'], { cwd: r.origin, encoding: 'utf8' }),
    '',
  );
});

test('a hook that refuses rebases does not stop the merge queue', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }),
    hooks = path.join(r.root, '../hooks');
  mkdirSync(hooks);
  writeFileSync(path.join(hooks, 'pre-rebase'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  r.git('config', '--global', 'core.hooksPath', hooks);
  const done = await merge(r);
  assert.ok(done.ok, done.said);
});

/** A PR of two authors, helped by these people (the first of them with both of its commits), that becomes one commit when it is rebased, by the committer `Committer`. */
function madeOne(t: TestContext, ...helped: string[]) {
  const trailers = (names: string[]) => names.map((name) => `--trailer=Co-Authored-By: ${name}`);
  const r = repo(t, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\ntwo\n' });
  r.git('checkout', '--quiet', 'flak');
  if (helped.length) r.git('commit', '--quiet', '--amend', '--no-edit', ...trailers(helped));
  writeFileSync(path.join(r.root, 'a.txt'), BASE['a.txt']);
  writeFileSync(path.join(r.root, 'd.txt'), 'mine\n');
  r.git('add', '-A');
  r.git('commit', '--quiet', '--author', 'Second <second@example.com>', '-m', 'more', ...trailers(helped.slice(0, 1)));
  const head = r.git('rev-parse', 'HEAD');
  r.git('push', '--quiet', '--force', 'origin', 'flak');
  r.git('checkout', '--quiet', 'main');
  return { ...r, head };
}

test('a PR that becomes one commit keeps all its authors', async (t) => {
  const r = madeOne(t),
    { commit } = await bringIn(r.root, r.head, r.main, recordNothing);
  assert.equal(
    r.git('log', '-1', '--format=%an|%cn|%(trailers:key=Co-authored-by,valueonly)', commit),
    'Second|Committer|Author <author@example.com>',
  );
});

test('a PR that becomes one commit names everybody who helped with its commits once', async (t) => {
  const r = madeOne(t, 'Claude <claude@example.com>', 'Helper <helper@example.com>'),
    { commit } = await bringIn(r.root, r.head, r.main, recordNothing);
  const names = r
    .git('log', '-1', '--format=%(trailers:key=Co-authored-by,valueonly)', commit)
    .split('\n')
    .map((l) => l.split(' ')[0]);
  assert.deepEqual(names.sort(), ['Author', 'Claude', 'Helper']);
});

test('a PR that becomes one commit still goes to main under its own title', async (t) => {
  assert.equal((await merge(madeOne(t))).title, 'Flak (#7)');
});

test('a PR whose only commit is a merge with changes of its own is rebased too', async (t) => {
  const r = repo(t, {}, { 'c.txt': 'theirs\n' });
  r.git('checkout', '--quiet', '--detach', 'main~1');
  r.git('merge', '--quiet', '--no-ff', '--no-commit', 'main');
  const merged = r.commit({ 'e.txt': 'mine\n' }, 'Merge main');
  r.git('checkout', '--quiet', 'main');
  const { commit } = await bringIn(r.root, merged, r.commit({ 'd.txt': 'theirs\n' }, 'main moves on'), recordNothing);
  assert.equal(r.git('show', `${commit}:e.txt`), 'mine');
  assert.equal(r.git('log', '-1', '--format=%P', commit), r.git('rev-parse', 'main'));
});

test('a version that both raised, and fights that both changed, are settled', async (t) => {
  const { root, git, head, main } = repo(
    t,
    {
      [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: mine')).replace('A = 1', 'A = 2'),
      [FIGHTS]: '{\n "a": 2,\n "b": 1\n}\n',
    },
    {
      [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: theirs')).replace('// Messages', '// The messages'),
      [FIGHTS]: '{\n "a": 3,\n "b": 1\n}\n',
    },
  );
  const { commit, settled } = await bringIn(root, head, main, async (folder) => {
    assert.match(
      readFileSync(path.join(folder, VERSIONS), 'utf8'),
      /VERSION = 5/,
      'recorded with everything else in place',
    );
    writeFileSync(path.join(folder, FIGHTS), 'both\n');
  });
  assert.deepEqual(settled, ['PROTOCOL_VERSION is 5', 'the fights are recorded again']);
  assert.equal(
    git('show', `${commit}:${VERSIONS}`),
    `// The messages\n\n\n${version(5, '4: theirs', '5: mine')}\n\n\nexport type A = 2;`,
  );
  assert.equal(git('show', `${commit}:${FIGHTS}`), 'both');
});

test('a version that both raised to the same line is told apart all the same, and fights are recorded again even if git sees no conflict', async (t) => {
  const four = { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: new messages')) };
  const { root, git, head, main } = repo(
    t,
    { ...four, [FIGHTS]: BASE[FIGHTS] + 'mine' },
    { ...four, [FIGHTS]: `theirs${BASE[FIGHTS]}` },
  );
  let recorded = 0;
  const { commit } = await bringIn(root, head, main, async () => {
    recorded++;
  });
  const protocol = git('show', `${commit}:${VERSIONS}`);
  assert.ok(protocol.includes(`\n${version(5, '4: new messages', '5: new messages')}\n`), protocol);
  assert.equal(recorded, 1);
});

test("an edit to the version's notes is kept, or left to somebody if the other side raised it", async (t) => {
  const fixed = { [VERSIONS]: BASE[VERSIONS].replace('random ship', 'a random ship') },
    raised = { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: more')) };
  const one = repo(t, fixed, { [VERSIONS]: BASE[VERSIONS].replace('A = 1', 'A = 2') }),
    done = await bringIn(one.root, one.head, one.main, recordNothing);
  assert.match(one.git('show', `${done.commit}:${VERSIONS}`), /3: a random ship$[^]*A = 2/m);
  for (const [ours, main] of [
    [fixed, raised],
    [raised, fixed],
  ]) {
    const r = repo(t, ours, main);
    await assert.rejects(bringIn(r.root, r.head, r.main, recordNothing), Conflict);
  }
  // It raised nothing, so nothing was settled.
  const none = repo(t, { [VERSIONS]: BASE[VERSIONS].replace('A = 1', 'A = 2') }, raised);
  assert.deepEqual((await bringIn(none.root, none.head, none.main, recordNothing)).settled, []);
  // Notes that say nothing of the new version can't be put in order.
  const unclear = repo(t, { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4)) }, raised);
  await assert.rejects(bringIn(unclear.root, unclear.head, unclear.main, recordNothing), /protocol\.ts/);
  const same = { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4)) },
    silent = repo(t, same, same); // git sees nothing wrong with this
  await assert.rejects(bringIn(silent.root, silent.head, silent.main, recordNothing), /protocol\.ts/);
});

test('a PR that has all of main stays as it is, and one that has nothing in common with it says so', async (t) => {
  const r = repo(t, {}, {});
  assert.deepEqual(await bringIn(r.root, r.main, r.main, recordNothing), { commit: r.main, settled: [] });
  const base = r.git('rev-parse', 'main~1');
  assert.deepEqual(await bringIn(r.root, r.head, base, recordNothing), { commit: r.head, settled: [] });
});

test("the fights are recorded by the PR's own tests with main in it, and what goes wrong with that is shown", async (t) => {
  const inside = process.env.NODE_TEST_CONTEXT; // (with it, node runs no tests inside a test)
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => {
    process.env.NODE_TEST_CONTEXT = inside;
  });
  const tool = Object.fromEntries(
    ['tools/test.ts', 'tools/unit-part.ts', 'tools/deal.ts'].map((f) => [
      f,
      readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'),
    ]),
  );
  const recorder = (body: string) => ({
    'unit/src/gauntlet/gauntlet-fights.replays.test.ts': `import { test } from 'node:test';\nimport { writeFileSync } from 'node:fs';\ntest('every fight', () => { ${body} });\n`,
  });
  const fights = (n: number) => ({ [FIGHTS]: `{ "a": ${n} }` });
  const good = repo(
    t,
    { ...tool, ...fights(2) },
    { ...recorder(`if (process.env.RECORD_REPLAYS) writeFileSync('${FIGHTS}', 'recorded');`), ...fights(3) },
  );
  const { commit } = await bringIn(good.root, good.head, good.main);
  assert.equal(good.git('show', `${commit}:${FIGHTS}`), 'recorded');
  const bad = repo(
    t,
    { ...tool, ...fights(2) },
    { ...recorder(`throw new Error('a ship is in two places');`), ...fights(3) },
  );
  await assert.rejects(bringIn(bad.root, bad.head, bad.main), (e) => {
    assert.ok(e instanceof Conflict);
    const at = e.message.indexOf("can't be recorded again");
    return at >= 0 && e.message.indexOf('a ship is in two places', at) >= 0;
  });
});

test('any other conflict is left to somebody, and named', async (t) => {
  const { root, git, head, main } = repo(
    t,
    { 'a.txt': 'mine\n', [VERSIONS]: BASE[VERSIONS].replace('A = 1', 'A = 2') },
    { 'a.txt': 'theirs\n', [VERSIONS]: BASE[VERSIONS].replace('A = 1', 'A = 3') },
  );
  await assert.rejects(
    bringIn(root, head, main, recordNothing),
    (e) => e instanceof Conflict && /a\.txt/.test(e.message) && /protocol\.ts/.test(e.message),
  );
  assert.equal(git('worktree', 'list').split('\n').length, 1);
});

// ---- The stamps ----

const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(40));
/** The description of a PR whose commit A has both stamps. */
const STAMPED_A = withStamp(withStamp('Fixes it.', 'review', A, '4 fixed (all of them)'), 'verify', A, 'Played it');
/** The same after main up to D was brought in, which made commit B. */
const movedOnce = () => carried(STAMPED_A, A, B, D, ['PROTOCOL_VERSION is 5']);
const assertALineEnds = (text: string, end: string) =>
  assert.ok(
    text.split('\n').some((line) => line.endsWith(end)),
    `a line that ends ${JSON.stringify(end)} in ${text}`,
  );
/** What a moved stamp says of where the work was done. */
const DONE_AT_A = '(Done at aaaaaaa; since then the merge queue brought in main, up to ddddddd;';

test('stamps move along when a PR is rebased', () => {
  const once = movedOnce();
  assert.ok(hasStamp(once, 'review', B) && hasStamp(once, 'verify', B) && !once.includes(A));
});

test('a stamp that moved says where the work was done, and what was settled', () => {
  assertALineEnds(movedOnce(), `: 4 fixed (all of them) ${DONE_AT_A} PROTOCOL_VERSION is 5.)`);
});

test('a stamp that moves again still says where the work was done, and what was settled', () => {
  assertALineEnds(carried(movedOnce(), B, C, D, []), `: Played it ${DONE_AT_A} PROTOCOL_VERSION is 5.)`);
});

test('what is settled again when a stamp moves again is said anew', () => {
  assertALineEnds(
    carried(movedOnce(), B, C, D, ['PROTOCOL_VERSION is 6', 'the fights are recorded again']),
    'up to ddddddd; PROTOCOL_VERSION is 6; the fights are recorded again.)',
  );
});

test('stamps that moved tell what the branch was before it was rebased', () => {
  assert.deepEqual(
    [STAMPED_A, movedOnce(), carried(movedOnce(), B, C, D, [])].map((body, i) => stampedBefore(body, [A, B, C][i])),
    [undefined, 'aaaaaaa', 'aaaaaaa'],
  );
});

test('stamps that moved to some other commit tell nothing of this one', () =>
  assert.equal(stampedBefore(movedOnce(), C), undefined));

test('stamps that move leave the rest of the description as it was', () =>
  assert.ok(carried(movedOnce(), B, C, D, []).endsWith('Fixes it.')));

test('a stamp for some other commit does not come along', () =>
  assert.equal(carried(STAMPED_A, B, C, D, []), STAMPED_A));

// ---- The whole of it, with git for real and a stand-in for GitHub ----

/** Runs `pr merge 7` in the clone. `more` is added to the stand-in, which knows the PR by what is on `origin`. Returns what it did. */
async function merge(r: ReturnType<typeof repo>, { ci = 'success', hook = '', more = {} as object, slow = 0 } = {}) {
  // `hook` runs before each answer, and can return one of its own. `s` is kept from one to the next.
  const at = path.join(r.root, '..'),
    state = path.join(at, 'state.json');
  const stamped = withStamp(withStamp('', 'review', r.head, 'fine'), 'verify', r.head, 'played');
  writeFileSync(state, JSON.stringify({ body: stamped, comments: [], merged: null, ...more }));
  const answers = path.join(at, 'answers.mjs');
  writeFileSync(
    answers,
    `import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const state = ${JSON.stringify(state)}, git = (...a) => execFileSync('git', ['--git-dir', ${JSON.stringify(r.origin)}, ...a], { encoding: 'utf8' }).trim();
export default (args) => {
  const s = JSON.parse(fs.readFileSync(state, 'utf8'));
  const url = args.find((a) => a.startsWith('repos/')).replace('repos/{owner}/{repo}/', ''), x = args.indexOf('-X'), method = x < 0 ? 'GET' : args[x + 1];
  const fields = Object.fromEntries(args.flatMap((a, i) => args[i - 1] === '-f' ? [[a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]] : []));
  const head = fs.readFileSync(${JSON.stringify(path.join(r.origin, 'refs/heads/flak'))}, 'utf8').trim(), first = ${JSON.stringify(r.head)}, now = new Date().toISOString(), us = 'OWNER';
  const check = (id, name, conclusion) => ({ id, name, status: 'completed', conclusion, html_url: '' });
  const fail = (why) => { throw new Error('gh: ' + why); };
  const answer = () => {
    let pull = {};
    ${hook}
    if (url === 'pulls/7' && method === 'PATCH') { s.body = fields.body; return {}; }
    if (url === 'pulls/7') return { number: 7, title: 'Flak', state: 'open', draft: false, merged: false, mergeable_state: 'clean', body: s.body, author_association: us, head: { sha: head, ref: 'flak', repo: { full_name: 'sskirby/any-name' } }, base: { ref: 'main', repo: { full_name: 'sskirby/any-name' } }, ...pull };
    if (url.startsWith('pulls/7/reviews')) return [{ body: 'Adversarial review: fine', author_association: us }];
    if (url.startsWith('pulls/7/files')) return [{ filename: 'src/ai/ai.ts' }];
    if (url === 'pulls/7/merge') { s.merged = fields.sha; s.title = fields.commit_title; return { sha: 'b'.repeat(40) }; }
    if (url.startsWith('compare/')) { const from = url.slice(8, 48), files = git('diff', '--name-only', from + '...main').split('\\n').filter(Boolean); return { ahead_by: Number(git('rev-list', '--count', from + '..main')), files: files.map((filename) => ({ filename })) }; }
    if (url.includes('/check-runs')) return { check_runs: [check(1, 'unit', head === first ? 'success' : ${JSON.stringify(ci)}), check(2, 'CI passed', head === first ? 'success' : ${JSON.stringify(ci)})] };
    if (url.includes('/statuses')) return [{ id: 1, context: 'Reviewed and verified', state: s.body.split(head).length === 3 ? 'success' : 'pending', description: 'x', target_url: null, creator: { login: 'github-actions[bot]' } }];
    if (url.startsWith('actions/workflows/pages.yml')) return { workflow_runs: [{ id: 5, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success', html_url: '' }] };
    if (url.startsWith('actions/jobs/')) return 'It broke';
    if (url === 'issues/292/comments') { const c = { id: 100, body: fields.body, updated_at: now, author_association: us }; s.comments.push(c); return c; }
    if (url.startsWith('issues/292/comments?')) return s.comments;
    const c = s.comments.find((c) => url === 'issues/comments/' + c.id);
    if (c && method === 'DELETE') { s.comments.splice(s.comments.indexOf(c), 1); return ''; }
    if (c) return Object.assign(c, { body: fields.body, updated_at: now });
    fail('Not Found (HTTP 404) ' + url);
  };
  try {
    const a = answer();
    return typeof a === 'string' ? a : JSON.stringify(a);
  } finally { fs.writeFileSync(state, JSON.stringify(s)); }
};
`,
  );
  // (It is another file each time, or the module of the last one would be used again.)
  const { default: answer } = (await import(`${pathToFileURL(answers).href}?${Math.random()}`)) as {
    default: (args: string[]) => string;
  };
  const { ok, said } = await runPr(at, answer, ['merge', '7'], { cwd: r.root, env: r.env, slow });
  return {
    ok,
    said,
    head: execFileSync('git', ['rev-parse', 'flak'], { cwd: r.origin, encoding: 'utf8' }).trim(),
    ...(JSON.parse(readFileSync(state, 'utf8')) as {
      body: string;
      comments: unknown[];
      merged: string | null;
      title?: string;
    }),
  };
}

/** A PR that lacks what main has got is merged. Done once, for the tests below: it takes seconds. */
let lacking: Promise<{ head: string; done: Awaited<ReturnType<typeof merge>>; pushed: string }> | undefined;
const mergedLacking = (t: TestContext) =>
  (lacking ??= (async () => {
    const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }),
      done = await merge(r, { slow: 500 });
    return { head: r.head, done, pushed: r.git('ls-remote', 'origin', 'flak').split('\t')[0] };
  })());

test('merge rebases a PR that lacks what main has got, and merges what was tested', async (t) => {
  const { head, done, pushed } = await mergedLacking(t);
  assert.ok(done.ok, done.said);
  assert.notEqual(done.merged, head);
  assert.deepEqual([done.merged, pushed], [done.head, done.head]);
});

test('merge says that it rebased the PR, and then that it merged', async (t) => {
  const { said } = (await mergedLacking(t)).done;
  assert.ok(said.startsWith('Rebased PR 7 onto main ') && said.includes('\nMerged PR 7 '), said);
});

test('merge moves the stamps to the rebased commit', async (t) => {
  const { done } = await mergedLacking(t);
  assert.ok(hasStamp(done.body, 'review', done.merged!) && hasStamp(done.body, 'verify', done.merged!), done.body);
});

test('a PR that has been merged leaves no ticket in the queue', async (t) =>
  assert.deepEqual((await mergedLacking(t)).done.comments, []));

test('merge takes a PR as it is when main only has new prose', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'README.md': 'theirs\n', '.claude/skills/x/SKILL.md': 'theirs\n' }),
    done = await merge(r);
  assert.ok(done.ok, done.said);
  assert.equal(done.merged, r.head);
});

test('merge waits for its turn, and brings in what main got meanwhile', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'PR 6\n' });
  r.git('push', '--quiet', '--force', 'origin', 'main~1:main');
  // PR 6 is before it, takes a while, and is then merged.
  const hook = `s.polls = (s.polls ?? 0) + (url.startsWith('issues/292/comments?') ? 1 : 0);
s.comments = s.comments.filter((c) => c.id !== 6);
if (s.polls < 6) s.comments.unshift({ id: 6, body: ${JSON.stringify(ticketText(6))}, updated_at: now, author_association: us });
else git('update-ref', 'refs/heads/main', '${r.main}');`;
  const done = await merge(r, { hook });
  assert.ok(done.ok, done.said);
  assert.ok(done.said.startsWith('Waiting for its turn, after PR 6.\nRebased PR 7 onto main '), done.said);
  assert.equal(execFileSync('git', ['show', `${done.merged}:c.txt`], { cwd: r.origin, encoding: 'utf8' }), 'PR 6\n');
});

/** A merge that stopped: nothing was merged, and its ticket is gone, so that the next PR has its turn. */
function assertStopped({ ok, merged, comments, said }: Awaited<ReturnType<typeof merge>>) {
  assert.deepEqual([ok, merged, comments], [false, null, []], said);
}

test('merge stops, and lets the next PR have its turn, if the tests fail with main', async (t) => {
  const red = await merge(repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }), { ci: 'failure' });
  assert.match(red.said, /Failed on [0-9a-f]{7} \(PR 7\)/);
  assertStopped(red);
});

test("merge stops, and lets the next PR have its turn, if the PR can't be rebased", async (t) => {
  const r = repo(t, { 'a.txt': 'mine\n' }, { 'a.txt': 'theirs\n' }),
    conflict = await merge(r);
  assert.match(conflict.said, /needs somebody to rebase it onto main: .*a\.txt/);
  assert.equal(conflict.head, r.head, 'nothing is pushed');
  assertStopped(conflict);
});

test('merge goes on when GitHub fails to answer now and then', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  // The first request of each kind fails.
  const done = await merge(r, {
    more: { failed: [] },
    hook: "const kind = method + url.replace(/[0-9a-f]{40}/, ''); if (!url.includes('/merge') && !s.failed.includes(kind)) { s.failed.push(kind); fail('Bad Gateway (HTTP 502)'); }",
  });
  assert.ok(done.ok, done.said);
  assert.deepEqual(done.comments, []);
});

/** GitHub turns the merge down this many times, because main has just moved. */
const refuse = (times: number) =>
  `if (url === 'pulls/7/merge' && (s.refused = (s.refused ?? 0) + 1) <= ${times}) fail('Base branch was modified. Review and try the merge again. (HTTP 405)');`;

test('merge tries again when main moved at the last moment', async (t) => {
  const twice = await merge(repo(t, {}, {}), { hook: refuse(2) });
  assert.ok(twice.ok && twice.merged, twice.said);
});

test('merge gives up in the end if main keeps moving at the last moment', async (t) => {
  const always = await merge(repo(t, {}, {}), { hook: refuse(99) });
  assert.ok(always.said.includes('Gave up on PR 7'), always.said);
  assert.deepEqual([always.ok, always.comments], [false, []]);
});

for (const why of ['Bad Gateway (HTTP 502)', 'unexpected EOF']) {
  test(`merge sees that GitHub merged it when only the answer was lost: ${why}`, async (t) => {
    const lost = await merge(repo(t, {}, {}), {
      hook: `if (url === 'pulls/7/merge') { s.merged = fields.sha; fail('${why}'); }
if (s.merged && url === 'pulls/7' && (s.asked = (s.asked ?? 0) + 1) > 1) pull = { state: 'closed', merged: true, merge_commit_sha: 'b'.repeat(40) };`,
    });
    assert.ok(lost.ok, lost.said);
    const [first, second] = lost.said.split('\n');
    assert.ok(first.startsWith('Merged PR 7 ') && second.startsWith('bbbbbbb is live'), lost.said);
  });
}

test('when main moves while the tests run, what is merged has been tested with that too', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  r.git('push', '--quiet', '--force', 'origin', 'main~1:main');
  const moved = await merge(r, {
    hook: `if (url.includes('/statuses') && (s.asked = (s.asked ?? 0) + 1) === 2) git('update-ref', 'refs/heads/main', '${r.main}');`,
  });
  assert.ok(moved.ok, moved.said);
  assert.equal(r.git('ls-remote', 'origin', 'flak').split('\t')[0], moved.merged);
  assert.equal(execFileSync('git', ['show', `${moved.merged}:c.txt`], { cwd: r.origin, encoding: 'utf8' }), 'theirs\n');
});

test("merge doesn't go ahead once it has lost its turn", async (t) => {
  // Its ticket is gone when the tests are over, and PR 6 has the turn for a while.
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  const hook = `if (head !== first && url.includes('/statuses') && !s.lost) { s.lost = 1; s.comments = [{ id: 6, body: ${JSON.stringify(ticketText(6))}, updated_at: now, author_association: us }]; }
if (s.lost && url.startsWith('issues/292/comments?') && ++s.lost > 6) s.comments = s.comments.filter((c) => c.id !== 6);
if (url === 'pulls/7/merge' && s.comments.some((c) => c.id === 6)) fail('merged out of turn');`;
  const done = await merge(r, { hook });
  assert.ok(done.ok, done.said);
  assert.ok(done.said.includes('Waiting for its turn, after PR 6'), done.said);
});

test('merge stops if the PR is closed, pushed to, made a draft or sent elsewhere while it waits', async (t) => {
  const changes: [RegExp, string][] = [
    [/is closed/, "pull = { state: 'closed' }"],
    [/is a draft/, 'pull = { draft: true }'],
    [/goes into other, not main/, "pull = { base: { ref: 'other' } }"],
    [
      /got a new commit/,
      "pull = { head: { sha: 'c'.repeat(40), ref: 'flak', repo: { full_name: 'sskirby/any-name' } } }",
    ],
  ];
  for (const when of ['s.comments.length', 'head !== first']) {
    await Promise.all(
      changes.map(async ([why, change]) => {
        const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }),
          done = await merge(r, { hook: `if (${when}) ${change};` });
        assert.match(done.said, why);
        assert.deepEqual([done.ok, done.merged, done.comments], [false, null, []], done.said);
        if (when === 's.comments.length') assert.equal(done.head, r.head, 'nothing is pushed');
      }),
    );
  }
});

test("merge doesn't bring back a commit that was taken out of the PR meanwhile", async (t) => {
  const r = repo(t, { 'secret.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }),
    before = r.git('rev-parse', 'flak~1');
  const done = await merge(r, {
    hook: `if (url.startsWith('compare/')) git('update-ref', 'refs/heads/flak', '${before}');`,
  });
  assert.deepEqual([done.ok, done.merged, done.head, done.comments], [false, null, before, []], done.said);
});

const NO_STAMP = 'Not ready to merge: no "Reviewed" stamp';

/** A merge was cut off after it had pushed the rebased PR, as GitHub would not let it move the stamps. */
async function cutOff(t: TestContext) {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  const cut = await merge(r, { hook: "if (url === 'pulls/7' && method === 'PATCH') fail('Forbidden (HTTP 403)');" });
  assert.ok(!cut.ok && cut.head !== r.head, cut.said);
  return { r, cut };
}

test('a merge that was cut off after it rebased the PR can be run again', async (t) => {
  const { r, cut } = await cutOff(t);
  const again = await merge(r, { more: { body: cut.body }, slow: 500 });
  assert.ok(again.ok, again.said);
  assert.equal(again.merged, cut.head);
  assert.ok(again.body.includes('played (Done at'), again.body);
});

test('what somebody has changed since a merge was cut off has no stamps', async (t) => {
  const { r, cut } = await cutOff(t);
  r.git('fetch', '--quiet', 'origin', 'flak');
  r.git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
  writeFileSync(path.join(r.root, 'more.txt'), 'more\n');
  r.git('add', '-A');
  r.git('commit', '--quiet', '--amend', '--no-edit');
  r.git('push', '--quiet', '--force', 'origin', 'HEAD:flak');
  const { said } = await merge(r, { more: { body: cut.body } });
  assert.ok(said.includes(NO_STAMP), said);
});

/** The PR is rebased onto main by its author, who may then amend it, and pushed. */
function rebasedByHand(r: ReturnType<typeof repo>, ...amend: string[]): void {
  r.git('checkout', '--quiet', 'flak');
  r.git('rebase', '--quiet', 'main');
  if (amend.length) r.git('commit', '--quiet', '--amend', ...amend);
  r.git('push', '--quiet', '--force', 'origin', 'flak');
  r.git('checkout', '--quiet', 'main');
}

test("somebody's own rebase onto main without a conflict keeps the stamps", async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  rebasedByHand(r);
  const { ok, said } = await merge(r);
  assert.ok(ok, said);
});

test('a message that was changed in a rebase has no stamps', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  rebasedByHand(r, '-m', 'Nobody has read this');
  const { said } = await merge(r);
  assert.ok(said.includes(NO_STAMP), said);
});

test('stamps are moved along also by a clone that never had the commit they were for', async (t) => {
  const { r, cut } = await cutOff(t),
    fresh = path.join(r.root, '../fresh');
  execFileSync('git', ['clone', '--quiet', r.origin, fresh], { env: r.env, stdio: 'ignore' });
  const again = await merge({ ...r, root: fresh }, { more: { body: cut.body } });
  assert.ok(again.ok, again.said);
});

test('stamps that are moved along after a cut-off say what was settled', async (t) => {
  const r = repo(
    t,
    { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: mine')) },
    { [VERSIONS]: BASE[VERSIONS].replace(version(3), version(4, '4: theirs')) },
  );
  const cut = await merge(r, { hook: "if (url === 'pulls/7' && method === 'PATCH') fail('Forbidden (HTTP 403)');" });
  const again = await merge(r, { more: { body: cut.body } });
  assert.ok(again.body.includes('PROTOCOL_VERSION is 5'), again.said + again.body);
});

test("a fork's PR whose stamps are for an older commit is said to lack them", async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  rebasedByHand(r);
  const { said } = await merge(r, {
    hook: "pull = { head: { sha: head, ref: 'theirs', repo: { full_name: 'someone/fork' } } };",
  });
  assert.ok(said.includes(NO_STAMP), said);
});

test('a commit that was pushed after the stamps has none', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, {});
  more(r, { 'unreviewed.txt': 'mine\n' });
  const { said } = await merge(r);
  assert.ok(said.includes(NO_STAMP), said);
});

test("somebody's own merge of main does not get the stamps like that", async (t) => {
  const own = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  own.git('checkout', '--quiet', 'flak');
  own.git('merge', '--quiet', '-m', 'Merge main', 'main');
  own.git('push', '--quiet', 'origin', 'flak');
  const { said } = await merge(own);
  assert.ok(said.includes(NO_STAMP), said);
});

test('nor does a merge of something else', async (t) => {
  const other = repo(t, { 'b.txt': 'mine\n' }, {});
  other.git('checkout', '--quiet', '-b', 'other', 'main');
  other.commit({ 'unreviewed.txt': 'other\n' }, 'other');
  other.git('checkout', '--quiet', 'flak');
  other.git('merge', '--quiet', '-m', 'Merge other', 'other');
  other.git('push', '--quiet', 'origin', 'flak');
  const { said } = await merge(other);
  assert.ok(said.includes(NO_STAMP), said);
});

test('merge asks for the stamps on the commit it merges', async (t) => {
  const r = repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' });
  const unstamped = await merge(r, { hook: "if (url.includes('/statuses') && head !== first) s.body = '';" });
  assert.ok(unstamped.said.includes('"Reviewed and verified" is still waiting'), unstamped.said);
  assert.equal(unstamped.merged, null);
});

test("merge asks for the PR's tests before it joins the queue", async (t) => {
  const red = await merge(repo(t, {}, {}), {
    hook: "if (url.includes('/check-runs')) { s.log = (s.log ?? 0) + s.comments.length; return { check_runs: [{ id: 2, name: 'unit', status: 'completed', conclusion: 'failure', html_url: '' }, { id: 3, name: 'CI passed', status: 'completed', conclusion: 'failure', html_url: '' }] }; }",
  });
  assert.ok(red.said.startsWith('Failed on'), red.said);
  assert.equal((red as unknown as { log: number }).log, 0, 'it had no ticket yet');
});

test('merge believes git, not GitHub, about a conflict', async (t) => {
  const done = await merge(repo(t, { 'b.txt': 'mine\n' }, {}), {
    hook: "if ((s.asked = (s.asked ?? 0) + 1) < 12) pull = { mergeable_state: 'dirty' };",
  });
  assert.ok(done.ok, done.said);
});

test('what main got counts as prose only if nothing else can have changed', async (t) => {
  const brought = async (hook: string) =>
    (
      await merge(repo(t, { 'b.txt': 'mine\n' }, { 'c.txt': 'theirs\n' }), {
        hook: `if (url.startsWith('compare/') && head === first) return { ahead_by: 1, files: ${hook} };`,
      })
    ).said.includes('Rebased');
  assert.deepEqual(
    await Promise.all(
      [
        "[{ filename: 'README.md' }]",
        "[{ filename: 'docs/config-reference.md' }]",
        "[{ filename: 'a.md', previous_filename: 'src/a.ts' }]",
        "Array(300).fill({ filename: 'README.md' })",
        'undefined',
      ].map(brought),
    ),
    [false, true, true, true, true],
  );
});
