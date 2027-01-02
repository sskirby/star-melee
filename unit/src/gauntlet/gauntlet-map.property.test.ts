// The rules of a gauntlet's map (src/gauntlet/gauntlet-map.ts) that hold for any map that a mod may ask for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { readJson } from '../../support/helpers.ts';
import { check } from '../../support/property.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { rollMap, reachable } from '../../../src/gauntlet/gauntlet-map.ts';
import type { StopKind } from '../../../src/config/types.ts';

const { gauntlet } = loadConfig(readJson);

const KINDS: StopKind[] = ['ship', 'ace', 'mission', 'dock', 'boss'];
/** Any map that a mod may ask for: up to eight columns of up to four stops. */
const anyMap = fc
  .record({
    columns: fc.array(fc.array(fc.constantFrom(...KINDS), { minLength: 1, maxLength: 4 }), {
      minLength: 1,
      maxLength: 8,
    }),
    seed: fc.nat(),
  })
  .map(({ columns, seed }) =>
    rollMap({ fights: columns.map((stops) => ({ ...gauntlet.fights[3], stops })), missions: gauntlet.missions }, seed),
  );

test('every stop of a map has a way to it, and one that leads on', () =>
  check(anyMap, (map) => {
    map.forEach((column, i) => {
      assert.deepEqual(
        reachable(map, 0, 0, i).sort(),
        column.map((_, k) => k),
        `column ${i + 1}`,
      );
      if (i < map.length - 1) for (const { to } of column) assert.ok(to.length, `from column ${i + 1}`);
    });
  }));

test('no two ways of a map cross', () =>
  check(anyMap, (map) => {
    for (const column of map)
      column.forEach(({ to }, i) =>
        column.slice(i + 1).forEach((below) => {
          for (const a of to) for (const b of below.to) assert.ok(a <= b);
        }),
      );
  }));

test('a map can be finished: its last stop is no dock', () =>
  check(anyMap, (map) => {
    assert.ok(map.at(-1)!.every((stop) => stop.kind !== 'dock'));
  }));
