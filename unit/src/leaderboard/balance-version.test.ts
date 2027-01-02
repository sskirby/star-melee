// The balance version that the leaderboard shows (src/leaderboard/balance-version.ts), counted in a repository made for it.
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { balanceOf } from '../../../src/leaderboard/balance-version.ts';
import { gitIn } from '../../support/git.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'star-balance-')),
  repo = path.join(root, 'repo');
after(() => rmSync(root, { recursive: true, force: true }));
const git = (...args: string[]) => gitIn(repo, ...args);
function commit(files: Record<string, unknown>): string {
  for (const [file, holds] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), typeof holds === 'string' ? holds : JSON.stringify(holds));
  }
  git('add', '-A');
  git('commit', '-qm', 'x');
  return git('rev-parse', 'HEAD');
}
const SHIP = 'config/ships/a.json',
  GAME = 'config/game.json',
  FIGHTS = 'unit/golden/replays.json';
const ship = { name: 'A', crew: 5, primary: { damage: 1, color: '#fff' } },
  game = { arena: { width: 5 }, render: { bloom: 1 } };
mkdirSync(repo);
git('init', '-q', '-b', 'main');
const first = commit({ [SHIP]: ship, [GAME]: game, 'config/gauntlet.json': { choices: 3 }, [FIGHTS]: '1' });
const version = (at = 'HEAD') => balanceOf(repo, at, first);
/** What this commit adds to the version. */
const adds = (files: Record<string, unknown>) => {
  const was = version()!;
  commit(files);
  return version()! - was;
};

// One test for them all: counting the version runs git over the whole history, for a second or more at a time.
test('the balance version goes up with each commit that changes the fights or the points, and with no other', () => {
  assert.equal(version(), 1);
  const shown = commit({ [FIGHTS]: '2' });
  assert.equal(version(), 1, 'the first change is the one that brought the version');
  assert.equal(adds({ 'src/ui/ui.tsx': 'x' }), 0);
  assert.equal(
    adds({ [SHIP]: { ...ship, primary: { damage: 2, color: '#fff' } }, [FIGHTS]: '3' }),
    1,
    'one commit, one version',
  );
  const later = git('rev-parse', 'HEAD');
  assert.equal(adds({ [GAME]: { ...game, arena: { width: 6 } } }), 1);
  assert.equal(adds({ 'config/gauntlet.json': { choices: 4 } }), 1);
  assert.equal(adds({ 'src/gauntlet/gauntlet.ts': 'x' }), 1);
  assert.equal(adds({ 'config/ships/b.json': ship }), 1, 'a new ship');
  git('mv', 'config/ships/b.json', 'config/ships/c.json');
  assert.equal(adds({}), 1, 'another id');
  git('rm', '-q', 'config/ships/c.json');
  assert.equal(adds({}), 1, 'a ship gone');
  assert.deepEqual([version(first), version(shown), version(later)], [1, 1, 2], 'older releases keep their own');
});

test('what is only seen, heard or read is no change of the balance', () => {
  const looks = [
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
    'towedCrew',
  ];
  const all = (value: number) => ({
    [GAME]: { ...game, variety: { types: [Object.fromEntries(looks.map((key) => [key, value]))] } },
  });
  assert.equal(adds(all(1)), 1, 'there is a kind of body');
  assert.equal(adds(all(2)), 0);
});

test('a setting that only got a new name is no change of the balance', () => {
  const named = (name: string, on: boolean) => ({ [GAME]: { ...game, combat: { [name]: on } } });
  assert.equal(adds(named('friendlyFire', true)), 1, 'there is a setting to rename');
  assert.equal(adds(named('ownShotsHurt', true)), 0);
  assert.equal(adds(named('ownShotsHurt', false)), 1, 'its value still counts');
});

test('a beam look that only got a new name is no change of the balance', () => {
  const looking = (look: string) => ({ 'config/ships/beamer.json': `{ "primary": { "look": "${look}" } }` });
  assert.equal(adds(looking('phaser')), 1, 'there is a look to rename');
  assert.equal(adds(looking('sheathed')), 0);
});

test('effects of a gamble that only got new names are no change of the balance', () => {
  const gambling = (...kinds: string[]) => ({
    'config/ships/gambler.json': `{ "effects": [${kinds.map((kind) => `{ "kind": "${kind}" }`).join(', ')}] }`,
  });
  assert.equal(adds(gambling('petunias', 'whale', 'tea')), 1, 'there are effects to rename');
  assert.equal(adds(gambling('vanish', 'asteroid', 'refill')), 0);
});

// One test for these too: every count runs git over the whole history.
test('a signature counts once a gauntlet can offer it, and the rest of the campaign never does', () => {
  const campaign = (damage: number, rest = 1) => ({
    'config/campaign.json': { signatures: [{ ship: 'a', name: `A${rest}`, change: { damage } }], places: rest },
  });
  assert.equal(adds(campaign(1)), 0);
  assert.equal(adds(campaign(2)), 0, 'no gauntlet has it yet');
  assert.equal(adds({ 'src/fight-setup/improvements.ts': 'x' }), 0);
  assert.equal(adds({ 'src/improvements.ts': 'x' }), 0, 'where it was before src/ had directories');
  assert.equal(adds({ 'config/gauntlet.json': { choices: 4, signature: 0.3 } }), 1);
  assert.equal(adds(campaign(3)), 1);
  assert.equal(adds(campaign(3, 2)), 0, "its name, and the galaxy's places");
  assert.equal(adds({ 'src/fight-setup/improvements.ts': 'y' }), 1);
});

// (One test, as above.)
test('a mission counts once a gauntlet has a map, and so do the flagship and the gate of the campaign', () => {
  const missions = (seconds: number, name = 'A', tow = 1) => ({
    'config/missions.json': {
      list: [{ id: 'storm', name, text: name, foe: name, playedBy: name, seconds }],
      goals: { tow },
    },
  });
  const campaign = (hp: number, places = 1) => ({ 'config/campaign.json': { flagship: { hp }, places } });
  commit({ ...missions(1), ...campaign(1) });
  assert.equal(
    adds({ ...missions(2), ...campaign(2), 'src/gauntlet/gauntlet-map.ts': 'x', 'src/gauntlet-map.ts': 'x' }),
    0,
    'no gauntlet has them yet',
  );
  assert.equal(adds({ 'config/gauntlet.json': { choices: 4, signature: 0.3, missions: [] } }), 1);
  assert.equal(adds(missions(3)), 1);
  assert.equal(adds(missions(3, 'B')), 0, 'its name, its words and who can pick it');
  assert.equal(adds(missions(3, 'B', 2)), 0, 'the goals of a melee');
  assert.equal(adds(campaign(3)), 1);
  assert.equal(adds(campaign(3, 2)), 0, "the galaxy's places");
  assert.equal(adds({ 'src/gauntlet/gauntlet-map.ts': 'y' }), 1);
  assert.equal(adds({ 'src/fight-setup/mission-plans.ts': 'x' }), 1, 'what makes a fight of a mission');
});

/** The files of code that count, at their places before src/ had directories, and now. */
const MOVED = [
  ['src/gauntlet.ts', 'src/gauntlet/gauntlet.ts'],
  ['src/gauntlet-map.ts', 'src/gauntlet/gauntlet-map.ts'],
  ['src/gauntlet-fights.ts', 'src/gauntlet/gauntlet-fights.ts'],
  ['src/upgrades.ts', 'src/fight-setup/upgrades.ts'],
  ['src/improvements.ts', 'src/fight-setup/improvements.ts'],
];
/** Moves them all in one commit, from holding `was` to holding `is`, with `more` files changed, and gives what that adds. */
function addedByMove(was: string, is: string, more: Record<string, string> = {}): number {
  git('rm', '-qr', '--ignore-unmatch', ...MOVED.flat());
  commit(Object.fromEntries(MOVED.map(([old]) => [old, was])));
  const before = version()!;
  git('rm', '-q', ...MOVED.map(([old]) => old));
  commit({ ...Object.fromEntries(MOVED.map(([, now]) => [now, is])), ...more });
  return version()! - before;
}
const CODE = "// See src/a.ts.\nimport { a } from './a.ts';\nconst rule = 1;\nconst id = 2;\n",
  ELSEWHERE = "// See src/b/a.ts.\nimport { a } from '../b/a.ts';\nconst rule = 1;\nconst id = 2;\n";

// (One test, as above.)
test('code that moves to a directory is a change of the balance only if a rule in it changes too', () => {
  assert.equal(addedByMove(CODE, ELSEWHERE), 0, 'only its imports and comments change');
  assert.equal(addedByMove(CODE, ELSEWHERE.replace('rule = 1', 'rule = 3')), 1, 'another rule');
  assert.equal(addedByMove(CODE, `${ELSEWHERE}const more = 4;\n`), 1, 'one more');
  const without = ELSEWHERE.replace('const id = 2;\n', '');
  assert.equal(addedByMove(CODE, without, { 'src/ids.ts': 'const id = 2;\n' }), 0, 'a line that goes to another file');
  assert.equal(addedByMove(CODE, without), 1, 'one that is gone, though that file has the same');
});

const STARTS = "import { World } from '../sim/sim.ts';\nconst start = () => new World(1);\n",
  RENAMED = "import {\n  Fight,\n} from '../sim/fight.ts';\nconst start = () => new Fight(1);\n";

test('code that only gets other imports and the new name of a class is no change of the balance', () =>
  assert.equal(addedByCode(STARTS, RENAMED), 0));

test('another rule that is imported by the same name counts', () =>
  assert.equal(
    addedByCode("import { low as odds } from './odds.ts';\n", "import { high as odds } from './odds.ts';\n"),
    1,
  ));

test('a rule that changes along with the name of a class counts', () =>
  assert.equal(addedByCode(STARTS, RENAMED.replace('(1)', '(2)')), 1));

/** The formatter's settings and version, and another library's, before the commit that is looked at. */
const ALONG = {
  'biome.json': '{ "lineWidth": 100 }',
  'package.json': '{\n"@biomejs/biome": "1.0.0",\n"three": "1.0.0"\n}',
};
const NEW_SETTINGS = { 'biome.json': '{ "lineWidth": 120 }' };
const NEW_FORMATTER = { 'package.json': ALONG['package.json'].replace('biome": "1', 'biome": "2') },
  NEW_LIBRARY = { 'package.json': ALONG['package.json'].replace('three": "1', 'three": "2') };
/** What a commit adds to the version that takes a rule's code from `was` to `is`, along with these other files. */
function addedByCode(was: string, is: string, along: Record<string, unknown> = {}): number {
  const RULES = 'src/gauntlet/gauntlet.ts';
  git('rm', '-qr', '--ignore-unmatch', RULES, ...Object.keys(ALONG));
  const before = commit({ [RULES]: was, ...ALONG }); // (counting from here saves going through all the commits of the other tests)
  commit({ [FIGHTS]: before }); // the first change, which makes no version 2
  commit({ [RULES]: is, ...along });
  return balanceOf(repo, 'HEAD', before)! - 1;
}
const PACKED = 'type A = 1 | 2;\nconst worth = (n) => { return n && f(1, 2) };\n';
const LAID_OUT =
  'type A =\n  | 1\n  | 2;\nconst worth = (n) => {\n  return (\n    n &&\n    f(\n      1,\n      2,\n    )\n  );\n};\n';

test('code laid out anew by other settings of the formatter is no change of the balance', () =>
  assert.equal(addedByCode(PACKED, LAID_OUT, NEW_SETTINGS), 0));

test('code laid out anew by another version of the formatter is no change of the balance', () =>
  assert.equal(addedByCode(PACKED, LAID_OUT, NEW_FORMATTER), 0));

test('a rule that changes along with the formatter counts', () =>
  assert.equal(addedByCode(PACKED, LAID_OUT.replace('1,', '3,'), NEW_SETTINGS), 1));

const SUM = 'const sum = (a + b) * c;\n',
  OTHER_SUM = 'const sum = a + b * c;\n';

test('brackets that change a sum count while the formatter stays the same', () =>
  assert.equal(addedByCode(SUM, OTHER_SUM), 1));

test('brackets that change a sum count when only another library is new', () =>
  assert.equal(addedByCode(SUM, OTHER_SUM, NEW_LIBRARY), 1));

test('a branch merged with all its commits is one change', () => {
  const was = version()!;
  git('switch', '-qc', 'branch');
  for (const n of [4, 5]) commit({ [FIGHTS]: String(n) });
  git('switch', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'branch');
  assert.equal(version(), was + 1);
});

test('without the whole history there is no version, rather than a wrong one', () => {
  const shallow = path.join(root, 'shallow');
  // (It has the first commit, but not all that came after it on the way here.)
  execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(repo).href, shallow], { stdio: 'ignore' });
  const only = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: shallow, encoding: 'utf8' }).trim();
  assert.equal(balanceOf(shallow, 'HEAD', only), null);
  assert.equal(balanceOf(repo, 'HEAD', 'f'.repeat(40)), null, 'another repository');
  assert.equal(balanceOf(root, 'HEAD', first), null, 'no repository');
});

/** For the rest of the test, the only `git` there is runs this script. Returns its file. */
function onlyGit(t: TestContext, script: string): string {
  const bin = path.join(root, 'bin'),
    fake = path.join(bin, 'git'),
    { PATH } = process.env;
  mkdirSync(bin);
  writeFileSync(fake, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  process.env.PATH = bin;
  t.after(() => {
    process.env.PATH = PATH;
  });
  return fake;
}

test("a git that doesn't get to answer gives no verdict, rather than no version", (t) => {
  const git = onlyGit(t, 'kill -9 $$');
  assert.throws(() => version(), { signal: 'SIGKILL' }, 'stopped');
  chmodSync(git, 0o644);
  assert.throws(() => version(), /EACCES/, "it couldn't start");
  rmSync(git);
  assert.equal(version(), null, 'without git there is nothing to ask again');
});

/** src/browser/release.ts as a build with this balance version has it. */
async function builtWith(balance: number): Promise<typeof import('../../../src/browser/release.ts')> {
  Object.assign(globalThis, { __BALANCE__: balance });
  const built = (await import(
    `../../../src/browser/release.ts?${'built'}`
  )) as typeof import('../../../src/browser/release.ts');
  delete (globalThis as { __BALANCE__?: number }).__BALANCE__;
  return built;
}

test('a copy of the game knows the version it was built with', async () =>
  assert.equal((await builtWith(7)).BALANCE, 7));
