import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../support/no-network.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { RENAMED_SHIPS, shipIdOfNow, withShipIdsOfNow } from '../../../src/config/old-ship-ids.ts';
import { readJson } from '../../support/helpers.ts';

const ids = loadConfig(readJson).ships.map((s) => s.id);

for (const [was, is] of Object.entries(RENAMED_SHIPS)) {
  test(`the game has a ship ${is}`, () => assert.ok(ids.includes(is)));
  test(`no ship of the game is called ${was} any more`, () => assert.ok(!ids.includes(was)));
}

test('an old id is the id of now', () => assert.equal(shipIdOfNow('scrap_krusha'), 'scrap_crusher'));

for (const id of ['nova_ascendant', 'constructor', ''])
  test(`the id "${id}", which was never changed, stays`, () => assert.equal(shipIdOfNow(id), id));

const SAVED: [what: string, saved: unknown, now: unknown][] = [
  ['as a value', { ship: 'grid_lightjet' }, { ship: 'grid_racer' }],
  ['as a key', { scans: { psion_arbiter: 2 } }, { scans: { storm_herald: 2 } }],
  ['in a list', ['formic_breaker', 'nova_ascendant'], ['chain_breaker', 'nova_ascendant']],
  ['as a signature', ['signature:golden_improbability'], ['signature:golden_longshot']],
  ['as a graft', ['graft:scrap_krusha'], ['graft:scrap_crusher']],
];
for (const [what, saved, now] of SAVED)
  test(`an old id ${what} in saved JSON is the id of now`, () =>
    assert.deepEqual(JSON.parse(withShipIdsOfNow(JSON.stringify(saved))), now));

test('a longer id that begins with an old one stays', () =>
  assert.equal(withShipIdsOfNow('"scrap_krusha_2"'), '"scrap_krusha_2"'));
