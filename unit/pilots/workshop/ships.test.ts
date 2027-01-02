// Which ships are for practice, for checks and held back (pilots/workshop/ships.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/read-json.ts';
import { brief } from '../../../pilots/workshop/brief.ts';
import { CHECK_SHIPS, HELD_BACK_SHIPS, PRACTICE_SHIPS } from '../../../pilots/workshop/ships.ts';
import '../../support/chance.ts';

// ---------------------------------------------------------------- the ships

test('no ship is both for practice, for checks or held back', () => {
  assert.deepEqual(
    [PRACTICE_SHIPS.length, new Set([...PRACTICE_SHIPS, ...CHECK_SHIPS, ...HELD_BACK_SHIPS]).size],
    [18, 36],
  );
});

test('every kind of ability of the ships held back and those for checks can be practised, and so can keys that have to be let go', async () => {
  const { ships } = loadConfig(readJson),
    kinds = (ids: readonly string[]) =>
      new Set(
        ids.flatMap((id) => {
          const { primary, secondary } = ships.find((s) => s.id === id)!;
          return [primary, secondary].flatMap((a) =>
            a ? [a.type, ...('burstOnRelease' in a && a.burstOnRelease ? ['let go'] : [])] : [],
          );
        }),
      );
  const practised = kinds(PRACTICE_SHIPS);
  for (const kind of kinds([...HELD_BACK_SHIPS, ...CHECK_SHIPS])) assert.ok(practised.has(kind), kind);
});

test('an author is told of the practice ships, but not which ships are held back or for checks', async () => {
  const text = await brief(5);
  for (const id of PRACTICE_SHIPS) assert.ok(text.includes(`"id":"${id}"`), id);
  for (const id of [...HELD_BACK_SHIPS, ...CHECK_SHIPS]) assert.ok(!text.includes(id), id);
});
