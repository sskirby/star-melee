import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../support/no-network.ts';
import { parseShipRecords } from '../../../src/gauntlet/ship-records.ts';

test('the record of a ship that was renamed since is still its record', () =>
  assert.deepEqual(parseShipRecords('{"psion_arbiter":{"points":7,"cleared":true}}'), {
    storm_herald: { points: 7, cleared: true },
  }));

test('of records by the old and the new id of a ship, the better of each counts', () =>
  assert.deepEqual(
    parseShipRecords('{"storm_herald":{"points":9,"cleared":false},"psion_arbiter":{"points":7,"cleared":true}}'),
    { storm_herald: { points: 9, cleared: true } },
  ));
