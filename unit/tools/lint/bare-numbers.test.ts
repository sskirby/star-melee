// Where the linter finds a side or a player compared with a bare number (tools/lint/bare-numbers.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../../../tools/lint/lint.ts';

/** What is said of the bare numbers in a file, by default one of src/. */
const said = (source: string, file = 'src/x.ts') =>
  lint(file, source, new Map())
    .filter((f) => f.rule === 'bare-number')
    .map((f) => f.message);

const FOUND: Record<string, string> = {
  'a side compared with 0': 'if (side === 0) f();',
  'the side of a ship': 'const ours = ship.side !== 1;',
  'who won, as -1 for nobody': 'const draw = world.winner === -1;',
  'who this browser is': 'const host = online.me === 0;',
  'who this browser is, if it is online': 'const guest = online?.me === 1;',
  'the number first': 'const second = 1 === player;',
  'one that is above a number': 'const guest = this.me > 0;',
  'the other of two': 'const other = names[1 - me];',
  'a side asked for its truth': 'if (side) f();',
  'a side that is not': 'const ours = !ship.side;',
  'a side that chooses': "const word = side ? 'them' : 'us';",
  'a side before &&': 'const late = side && waves;',
  'a side at the end of a condition': 'if (late && side) f();',
  'a side at the end of a condition in brackets': "const word = !(late || side) ? 'a' : 'b';",
  'a side that a loop goes by': 'while (side) f();',
};
for (const [what, source] of Object.entries(FOUND))
  test(`the linter finds ${what}`, () => assert.equal(said(source).length, 1));

const LET_BE: Record<string, string> = {
  'a side compared with its name': 'const ours = ship.side === OURS;',
  'two sides compared': 'const friends = a.side === b.side;',
  'a side that may be missing': 'const own = seat.side ?? OURS;',
  'a count of players': 'const alone = players === 1;',
  'a side that is given after &&': 'const own = ship && ship.side;',
  'another number': 'const many = player > 3;',
  'something that is kept for a side': 'const first = ships[side];',
};
for (const [what, source] of Object.entries(LET_BE))
  test(`the linter lets be ${what}`, () => assert.deepEqual(said(source), []));

test('the linter says what to write instead', () =>
  assert.equal(
    said('if (online.me === 0) f();')[0],
    'say which me it is: isHost, isGuest or watching, or HOST, PLAYER_2 or otherPlayer(me) (src/config/players.ts). If it is no number, call it something else',
  ));

test('the linter finds a bare number in a unit test', () =>
  assert.equal(said('const ours = side === 0;', 'unit/src/x.test.ts').length, 1));

test('the linter leaves a browser test alone, as the names are not in the page', () =>
  assert.deepEqual(said('const ours = side === 0;', 'e2e/x.spec.ts'), []));

test('the linter leaves the side of a shape alone', () =>
  assert.deepEqual(said('const x = side > 0 ? 1 : 2;', 'src/render/models/x.ts'), []));
