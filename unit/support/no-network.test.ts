// That `fetch` in a test reaches no other computer (unit/support/no-network.ts).
import './no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { filesWith, reached, ROOT } from './imports.ts';
import { TEST_FILES } from '../../tools/testing/unit-part.ts';

// (".invalid" is no real place, so that a broken guard sends nothing to anybody)
const ELSEWHERE = 'https://elsewhere.invalid/runs';
const REFUSED = { message: 'A test may not reach https://elsewhere.invalid: give it a stand-in for fetch' };

test('a test that asks another computer is refused', () => assert.rejects(fetch(ELSEWHERE), REFUSED));
test('so is one that asks with a Request', () => assert.rejects(fetch(new Request(ELSEWHERE)), REFUSED));

test('a test may ask a server of its own', async (t) => {
  const server = createServer((_, response) => response.end('hello'));
  t.after(() => server.close());
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  assert.equal(await answer.text(), 'hello');
});

// (not every machine has IPv6 for a server of its own, so this asks a port that `fetch` itself refuses: the guard let it through)
for (const name of ['localhost', '[::1]'])
  test(`${name} is this computer too`, () => assert.rejects(fetch(`http://${name}:1/`), { message: 'fetch failed' }));

test('every test file with code that speaks of fetch has unit/support/no-network.ts', () => {
  const asks = new Set(
    filesWith(
      globSync('{src,services,tools,pilots,unit,integration}/**/*.{ts,tsx}', {
        cwd: ROOT,
        exclude: ['**/node_modules/**'],
      }),
      /\bfetch\b/,
    ),
  );
  const without = globSync(TEST_FILES, { cwd: ROOT }).filter((f) => {
    const all = reached(f);
    return !all.has('unit/support/no-network.ts') && [...all].some((x) => asks.has(x));
  });
  assert.deepEqual(without, [], 'import unit/support/no-network.ts in these');
});
