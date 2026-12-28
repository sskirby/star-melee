// The config files that are bundled with the game (src/shipped-config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { loadConfig } from '../src/config.ts';
import { readShipped, SHIPPED_SHIPS } from '../src/shipped-config.ts';
import { readJson } from './helpers.ts';

for (const file of readdirSync('config', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json'))) {
  test(`the game has config/${file}, as it is there`, async () => {
    assert.deepEqual(await readShipped(`config/${file}`), await readJson(`config/${file}`));
  });
}

test('every ship file is on the ship list', () => {
  const files = readdirSync('config/ships').map((name) => name.replace('.json', '')).filter((id) => id !== 'index');
  assert.deepEqual([...SHIPPED_SHIPS].sort(), files.sort());
});

test('nothing is wrong with the config as it is shipped', async () => {
  await loadConfig(readShipped, (problems) => assert.fail(problems.map((p) => `${p.where} ${p.message}`).join('\n')));
});

test('whoever changes a file they read changes nothing for the next', async () => {
  (await readShipped('config/net.json')).pingSeconds = -1;
  assert.deepEqual(await readShipped('config/net.json'), await readJson('config/net.json'));
});

test('a file that the game doesn\'t have is named', async () => {
  await assert.rejects(readShipped('config/ships/mine.json'), { message: 'The game has no file config/ships/mine.json' });
});
