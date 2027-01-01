// The config files that are bundled with the game (src/config/shipped-config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { loadConfig } from '../../../src/config/config.ts';
import { readShipped, SHIPPED_SHIPS } from '../../../src/config/shipped-config.ts';
import { readJson } from '../../support/helpers.ts';

for (const file of readdirSync('config', { recursive: true, encoding: 'utf8' }).filter((name) =>
  name.endsWith('.json'),
)) {
  test(`the game has config/${file}, as it is there`, () => {
    assert.deepEqual(readShipped(`config/${file}`), readJson(`config/${file}`));
  });
}

test('every ship file is on the ship list', () => {
  const files = readdirSync('config/ships')
    .map((name) => name.replace('.json', ''))
    .filter((id) => id !== 'index');
  assert.deepEqual([...SHIPPED_SHIPS].sort(), files.sort());
});

test('nothing is wrong with the config as it is shipped', () => {
  loadConfig(readShipped, (problems) => assert.fail(problems.map((p) => `${p.where} ${p.message}`).join('\n')));
});

test('whoever changes a file they read changes nothing for the next', () => {
  readShipped('config/net.json').pingSeconds = -1;
  assert.deepEqual(readShipped('config/net.json'), readJson('config/net.json'));
});

test("a file that the game doesn't have is named", () => {
  assert.throws(() => readShipped('config/ships/mine.json'), {
    message: 'The game has no file config/ships/mine.json',
  });
});
