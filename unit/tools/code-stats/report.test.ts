// The tables of the code stats (tools/code-stats/report.ts), of a game of a few files.
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertSays } from '../../support/says.ts';
import type { Changes } from '../../../tools/code-stats/changes.ts';
import { codeFile } from '../../../tools/code-stats/files.ts';
import { report } from '../../../tools/code-stats/report.ts';
import { snapshotOf } from '../../../tools/code-stats/snapshot.ts';

const file = (name: string, source: string) => codeFile(name, name, source);
const SHIP = file('src/sim/ship.ts', 'function fly(a, b) {\n  go();\n}'),
  MENU = file('src/ui/menu.ts', 'function choose() {\n  go();\n}'),
  HULL = file('src/render/models/hull.ts', 'function hull() {\n  go();\n}'),
  TEST = file('unit/src/sim/ship.test.ts', 'fly();\nfly();\nfly();');

const then = { commit: 'aaa', day: '2026-12-25', ...snapshotOf([SHIP], [{ file: SHIP, line: 1, points: 20 }]) };
const now = {
  commit: 'bbb',
  day: '2027-01-01',
  ...snapshotOf(
    [SHIP, MENU, HULL, TEST],
    [
      { file: SHIP, line: 1, points: 30 },
      { file: MENU, line: 1, points: 20 },
      { file: HULL, line: 1, points: 90 },
    ],
  ),
};
const changes: Changes = {
  times: new Map([
    ['src/sim/ship.ts', 1],
    ['src/ui/menu.ts', 2],
  ]),
  filesPerCommit: [1, 1, 2],
  sweeps: 0,
  names: new Map(),
};
const said = report({ now, before: then, changes });
const part = (title: string) => said.split('## ').find((s) => s.startsWith(title))!;

test('the trend has the earlier commit before the later one', () => {
  assertSays(part('Trend'), '2026-12-25', '2027-01-01', '| Lines of implementation | 3 | 6 |');
});

test('the hard functions of 3D models are not counted, as they are long lists of parts', () => {
  assertSays(part('Trend'), '| Functions of more than 15 points of complexity | 1 (100.0%) | 2 (100.0%) |');
});

test('lines stand by language, and by what they are for', () => {
  assertSays(part('Lines of code'), '| TypeScript | 6 | 3 | 3 | 0 |');
});

test('a file that changes often comes before a harder one that changes less', () => {
  assertSays(part('Hot spots'), 'src/ui/menu.ts | 20 | 2 |', 'src/sim/ship.ts | 30 | 1 |');
});

test('the hardest functions are named, hardest first', () => {
  assertSays(part('Hardest functions'), '`fly` src/sim/ship.ts:1 | 30', '`choose` src/ui/menu.ts:1 | 20');
});

test('the functions with the most arguments come first', () => {
  assertSays(part('Functions with the most arguments'), '| 2: `fly` | 1 |', '| 0: `choose` | 1 |');
});

test('the largest files stand apart by what they are for', () => {
  assertSays(part('Largest files'), 'implementation', 'src/sim/ship.ts 3', '3D models', 'src/render/models/hull.ts 3');
});

test('a hard function without a name is told by the one around it', () => {
  const inner = file('src/ui/list.ts', 'function list() {\n  each(() => {\n    go();\n  });\n}');
  const snapshot = { commit: 'ccc', day: '2027-01-02', ...snapshotOf([inner], [{ file: inner, line: 2, points: 40 }]) };
  assertSays(
    report({ now: snapshot, before: snapshot, changes }),
    'one without a name in `list`, src/ui/list.ts:2 | 40',
  );
});

test('a hard function is named though its arguments take several lines', () => {
  const pick = file('src/ui/pick.ts', 'const pick = (\n  a,\n  b,\n) => {\n  go();\n};');
  const snapshot = { commit: 'ccc', day: '2027-01-02', ...snapshotOf([pick], [{ file: pick, line: 4, points: 40 }]) };
  assertSays(report({ now: snapshot, before: snapshot, changes }), '`pick` src/ui/pick.ts:4 | 40');
});

test('sizes are an average, a median, what 90% have at most and the largest', () => {
  const lines = (n: number) => `function f${n}() {\n${'  go();\n'.repeat(n - 2)}}`;
  const sizes = file('src/a.ts', [2, 2, 3, 13].map(lines).join('\n'));
  const snapshot = { commit: 'ccc', day: '2027-01-02', ...snapshotOf([sizes], []) };
  assertSays(
    report({ now: snapshot, before: snapshot, changes }),
    '| Lines of a function or method with a name | 4 | 5.0 | 2 | 13 | 13 |',
  );
});

test('the 3D models are not among the lines of an area, as their complexity is left out', () => {
  const areas = part('Areas');
  assert.ok(!areas.includes('render'), areas);
});

test('a file that nobody changed is no hot spot', () => {
  const quiet = { ...changes, times: new Map() };
  const spots = report({ now, before: then, changes: quiet }).split('## Hot spots')[1];
  assert.ok(!spots.includes('src/ui/menu.ts | 20'), spots);
});

test('the share of hard functions is of all functions, also those without a name', () => {
  const list = file('src/ui/list.ts', 'function list() {\n  each(() => 1);\n}');
  const snapshot = { commit: 'ccc', day: '2027-01-02', ...snapshotOf([list], [{ file: list, line: 1, points: 40 }]) };
  assertSays(report({ now: snapshot, before: snapshot, changes }), 'points of complexity | 1 (50.0%)');
});
