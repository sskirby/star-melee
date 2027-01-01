// The tools of an author in the workshop (pilots/workshop/tools.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELD_BACK_SHIPS } from '../../../pilots/workshop/ships.ts';
import { CHECK_FIGHTS, wrongWith } from '../../../pilots/workshop/tools.ts';
import '../../support/chance.ts';
import { madeUp, use, withBench } from './bench.set-up.ts';

/** Programs for made-up fights (`madeUp`), which go by the strength alone. All others count as even. */
const EVEN = '// strength 1';

test('a check flies as many fights as it is said to cost', () => {
  let flown = 0;
  return withBench(
    async (b) => {
      b.state.code = EVEN;
      await use(b, ['check', {}]);
      assert.equal(flown, CHECK_FIGHTS);
    },
    (entrants, bouts, limits) => {
      flown += bouts.length;
      return madeUp()(entrants, bouts, limits);
    },
  );
});

const ASKS: [string, string, unknown, string][] = [
  ['an unknown tool', 'shell', {}, 'There is no tool called shell'],
  ['no input', 'fly', null, 'has to be an object'],
  ['a missing field', 'edit_program', { old: 'a' }, '`new` is missing'],
  ['an unknown field', 'fly', { arenas: 3 }, 'There is no `arenas` here'],
  ['a ship held back', 'fly', { ships: [HELD_BACK_SHIPS[0]] }, "can't have"],
  ['text for a number', 'fly', { fights: '48' }, 'has to be a number'],
  ['a number below 0', 'inspect_fight', { fight: -1 }, '0 or more'],
  ["an ability that isn't one", 'compare', { a: 'v1', b: 'v1', b_without: 'third' }, 'one of primary, secondary'],
];
for (const [what, tool, input, says] of ASKS)
  test(`a tool turns down ${what}`, () =>
    assert.ok(wrongWith(tool, input)?.includes(says), String(wrongWith(tool, input))));
