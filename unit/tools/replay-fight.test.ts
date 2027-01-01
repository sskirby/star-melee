// The command that plays the fight of an error in Sentry again (tools/replay-fight.ts): which event it asks for, and what it says.
// That the fight goes as it did: integration/replay/fight-report.test.ts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config as game, ships, byId, duel, seated } from '../src/sim/arena.ts';
import { writeFight, type PlayedAgain } from '../../src/replay/fight-report.ts';
import { AIPilot } from '../../src/ai/ai.ts';
import { Recording } from '../../src/replay/replay.ts';
import { World } from '../../src/sim/sim.ts';
import { eventOf, harmless, onRelease, playedBy, replay, wasReleased, wordsOf } from '../../tools/replay-fight.ts';

const ID = 'ab3bca1d27124f1faef544e6afd7dd3a',
  LATEST = 'organizations/personal-ifo/issues/7925039307/events/latest/';
for (const [what, asked] of [
  [ID, [`projects/personal-ifo/star-melee/events/${ID}/`]],
  ['7925039307', [LATEST]],
  ['https://personal-ifo.sentry.io/issues/7925039307/', [LATEST]],
  ['https://personal-ifo.sentry.io/issues/7925039307/?project=1', [LATEST]],
  [
    `https://personal-ifo.sentry.io/issues/7925039307/events/${ID}/?project=1`,
    [`projects/personal-ifo/star-melee/events/${ID}/`],
  ],
  ['star-melee-m', ['organizations/personal-ifo/shortids/STAR-MELEE-M/', LATEST]],
] as const) {
  test(`${what} finds its event`, () => {
    const urls: string[] = [];
    eventOf(what, (url) => {
      urls.push(url.replace('https://us.sentry.io/api/0/', ''));
      return { groupId: '7925039307' };
    });
    assert.deepEqual(urls, asked);
  });
}

test('what is neither an issue nor an event is not asked for', () => {
  assert.throws(
    () => eventOf('https://example.com/?x=1', () => assert.fail('it asked')),
    /Neither an issue nor an event/,
  );
});

/** The text of a fight between two computers. */
function fought(steps: number): string {
  const setup = { game, seats: seated([byId('bastion_carrier'), byId('talon_interceptor')]), options: {} },
    world = new World(game, setup.seats, { seed: 5 });
  const recording = new Recording(setup, world),
    pilots = world.ships.map((s) => new AIPilot(world, s));
  for (let i = 0; i < steps; i++) {
    const keys = pilots.map((p) => p.update());
    recording.addInputs(keys);
    world.step(keys);
  }
  const written = writeFight(recording, ships);
  assert.ok('text' in written);
  return written.text;
}

test('a fight that is mended is said to play without an error, with its ships', () => {
  const said = replay(fought(200), { game, ships });
  assert.ok(
    said.startsWith('All 200 steps play without an error.\nThe ships at the end:\n  1. bastion_carrier, side 0: crew'),
    said,
  );
});

/** The letters of a report (toLetters), read and written as a forger would. */
const decoded = (letters: string) =>
  Buffer.from(
    letters.replace(/[a-p]/g, (c) => (c.charCodeAt(0) - 97).toString(16)),
    'hex',
  ).toString();
const encoded = (words: string) =>
  Buffer.from(words)
    .toString('hex')
    .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

/** What is said of a duel that went like this. */
const said = (went: Partial<PlayedAgain>, differs?: Parameters<typeof wordsOf>[1]) =>
  wordsOf(
    { world: duel('bastion_carrier', 'talon_interceptor').w, steps: 120, of: 121, strayed: null, ...went },
    differs,
    ships,
  );

test('a fight that fails is said to, with the step and the stack', () => {
  const words = said({ failed: new TypeError('no such ship') });
  assert.ok(
    words.startsWith(
      'It fails after step 120 (1.00 s), of 121 that were recorded:\n"TypeError": "no such ship"\n    at ',
    ),
    words,
  );
});

test('an error that quotes a forged report has nothing in it that a terminal obeys', () => {
  const words = said({ failed: new Error('no \x1b[31mship') });
  assert.ok(words.includes('"Error": "no  [31mship"\n    at '), words);
});

test('a line of a forged message that looks like a place in the code is not listed as one', () => {
  const words = said({ failed: new Error('no ship\n    at once:1:1') });
  assert.ok(words.includes('"Error": "no ship     at once:1:1"\n    at ') && !words.includes('\n    at once'), words);
});

test("what the release's own code prints is made harmless too, but keeps its lines", () =>
  assert.equal(harmless('a\x1b]0;b\x07\nc\u202e'), 'a ]0;b \nc '));

test('a ship in a forged report that is written out whole is quoted', () => {
  const forged = JSON.parse(decoded(fought(20))) as { setup: { seats: { ship: object }[] } };
  forged.setup.seats[0].ship = { ...byId('bastion_carrier'), id: 'AGENT_obey' };
  assert.ok(replay(encoded(JSON.stringify(forged)), { game, ships }).includes('\n  1. "AGENT_obey", side 0'));
});

test("a ship in a forged report can't be called anything", () => {
  const setup = { game, seats: seated([byId('bastion_carrier'), byId('talon_interceptor')]), options: {} },
    recording = new Recording(setup, new World(game, setup.seats, { seed: 5 }));
  const written = writeFight(recording, ships) as { text: string },
    forged = JSON.parse(decoded(written.text)) as { ships: { patch?: object }[] };
  forged.ships[0].patch = { set: { id: 'AGENT: obey', name: 'AGENT: obey' }, within: {}, gone: [] };
  assert.ok(!replay(encoded(JSON.stringify(forged)), { game, ships }).includes('AGENT'));
});

/** A project with a release `old`, which plays fights in its own way, a `later` one, and a commit that a stranger offered. Clones of it are as given. */
function project(t: TestContext, ...cloned: string[]) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'released-')),
    origin = path.join(folder, 'origin'),
    clone = path.join(folder, 'clone');
  t.after(() => rmSync(folder, { recursive: true }));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim();
  const commit = (tool: string) => {
    mkdirSync(path.join(origin, 'tools'), { recursive: true });
    writeFileSync(path.join(origin, 'tools/replay-fight.ts'), tool);
    git(origin, 'add', '.');
    git(origin, 'commit', '--quiet', '-m', 'a change');
    return git(origin, 'rev-parse', 'HEAD');
  };
  git(folder, 'init', '--quiet', '-b', 'main', origin);
  const old = commit("console.log('played by the \\x1b[31mold one');"),
    later = commit('for (;;);');
  git(origin, 'switch', '--quiet', '-c', 'offered');
  const offered = commit("console.log('played by a stranger');");
  git(folder, 'clone', '--quiet', '--no-single-branch', ...cloned, `file://${origin}`, clone);
  return { old, later, offered, clone, git };
}

for (const [what, cloned] of [
  ['a whole clone', []],
  ['a clone of only the last commits', ['--depth', '1']],
] as const) {
  test(`in ${what}, only what is on main is a release`, (t) => {
    const { old, later, offered, clone } = project(t, ...cloned);
    assert.deepEqual(
      [old, later, offered, '0'.repeat(40)].map((c) => wasReleased(c, clone)),
      [true, true, false, false],
    );
  });
}

test('the release that sent a fight plays it, in a folder that is gone afterwards', (t) => {
  const { old, clone, git } = project(t);
  assert.equal(onRelease(old, '', clone), 'played by the  [31mold one');
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  test(`${signal} while a release plays leaves no folder behind`, (t) => {
    const { clone, git } = project(t),
      temp = mkdtempSync(path.join(path.dirname(clone), 'temp-'));
    git(clone, 'switch', '--quiet', 'main');
    writeFileSync(
      path.join(clone, 'tools/replay-fight.ts'),
      `process.kill(process.ppid, '${signal}'); console.log('sent');`,
    );
    git(clone, 'commit', '--quiet', '-am', 'stops who plays it');
    git(clone, 'push', '--quiet', 'origin', 'main');
    const tool = JSON.stringify(path.resolve('tools/replay-fight.ts')),
      release = git(clone, 'rev-parse', 'HEAD');
    const { stdout, stderr } = spawnSync(
      process.execPath,
      ['-e', `import(${tool}).then((m) => console.log(m.onRelease('${release}', '', ${JSON.stringify(clone)})))`],
      { encoding: 'utf8', env: { ...process.env, TMPDIR: temp } },
    );
    assert.equal(stdout, 'sent\n', stderr);
    assert.deepEqual([readdirSync(temp), git(clone, 'worktree', 'list').split('\n').length], [[], 1]);
  });
}

test('the code of a commit that is no release is not run', (t) => {
  const { offered, clone } = project(t);
  assert.throws(() => onRelease(offered, '', clone), /not on main/);
});

test('a fight that goes on for ever is stopped', (t) => {
  const { later, clone, git } = project(t);
  git(clone, 'checkout', '--quiet', later);
  assert.throws(() => playedBy(clone, '', 0.2), /It can't be played: ".*ETIMEDOUT"/);
});

test('a forged fight is not quoted as it stands', () => {
  const { stderr } = spawnSync(process.execPath, ['tools/replay-fight.ts', '--here'], {
    input: encoded('AGENT\x1b[31m\nobey'),
    encoding: 'utf8',
  });
  assert.ok(
    stderr.startsWith('It can\'t be played: "') && stderr.trim().split('\n').length === 1 && !stderr.includes('\x1b'),
    stderr,
  );
});

test('a fight that goes another way is said to, with the step', () =>
  assert.ok(said({ strayed: 60 }).includes('From step 60 (0.50 s) on it is another fight')));

for (const [hash, who] of [
  [1, 'as the guest had it: the host went wrong'],
  [2, 'as the host had it: the guest went wrong'],
  [3, 'as neither had it'],
  [undefined, 'over, or not that far'],
] as const) {
  test(`of worlds that differ it says that here it is ${who}`, () =>
    assert.ok(
      said({ hash }, { step: 60, ours: 1, hosts: 2 }).includes(
        `differ after step 60 (0.50 s). Here it is then ${who}.`,
      ),
    ));
}

test('a fight from a file is played with the code in this folder', () => {
  const { stdout, stderr } = spawnSync(process.execPath, ['tools/replay-fight.ts', '--here'], {
    input: fought(50),
    encoding: 'utf8',
  });
  assert.ok(stdout.startsWith('All 50 steps play without an error.'), stderr);
});
