// The grade of a finished pilot (pilots/workshop/grade.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { grade, theField } from '../../../pilots/workshop/grade.ts';
import { CHECK_SHIPS, HELD_BACK_SHIPS, PRACTICE_SHIPS } from '../../../pilots/workshop/ships.ts';
import { RIVALS } from '../../../pilots/workshop/tools.ts';
import '../../support/chance.ts';
import { strengthOf, madeUp } from './bench.set-up.ts';

/** Programs for made-up fights (`madeUp`), which go by the strength alone. All others count as even. */
const EVEN = '// strength 1',
  WEAK = '// strength 0';

test('no rival is one of those that grade', async () => {
  const graders = (await theField()).map((f) => f.code);
  for (const r of RIVALS) assert.ok(!graders.includes(await readFile(`pilots/workshop/rivals/${r}.js`, 'utf8')), r);
});

test('pilots are graded in the ships held back and in the others, against each of the field', async () => {
  const [g] = await grade(
    [{ name: 'mine', code: EVEN }],
    [
      { name: 'weak', code: WEAK },
      { name: 'even', code: EVEN },
    ],
    { pairs: 2 },
    madeUp((e, _foe, { ship }) =>
      e.name === 'mine' && !(HELD_BACK_SHIPS as readonly string[]).includes(ship) ? 2 : strengthOf(e),
    ),
  );
  assert.deepEqual([g.heldBack!.share, g.practised!.share, g.against], [0.75, 1, { weak: 1, even: 0.5 }]);
});

test("the grade in the others is in all 24 ships that aren't held back, as before some were set aside", async () => {
  const ships = new Set<string>();
  await grade([{ name: 'mine', code: EVEN }], [{ name: 'even', code: EVEN }], {}, (entrants, bouts, limits) => {
    for (const b of bouts) ships.add(b.ship).add(b.otherShip!);
    return madeUp()(entrants, bouts, limits);
  });
  assert.deepEqual([...ships].sort(), [...PRACTICE_SHIPS, ...CHECK_SHIPS, ...HELD_BACK_SHIPS].sort());
});

test('no grade is given if one of the field ran for far too long', async () => {
  await assert.rejects(
    grade(
      [{ name: 'mine', code: EVEN }],
      [{ name: 'slow', code: EVEN }],
      { pairs: 1 },
      madeUp(strengthOf, (e) => e.name === 'slow'),
    ),
    /slow, of the field/,
  );
});
