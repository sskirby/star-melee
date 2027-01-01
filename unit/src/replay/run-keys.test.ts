// The keys of a gauntlet run as text (src/replay/run-keys.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isKeyLog, KeyLog, readKeys } from '../../../src/replay/run-keys.ts';

function textOf(keys: Iterable<number>): string {
  const log = new KeyLog();
  for (const k of keys) log.add(k);
  return log.text();
}

test('the keys of every step come back, however long they are held', () => {
  for (const lengths of [[1], [4, 5, 1], [128, 1, 40_000, 3], [1, 1, 1, 1]]) {
    const keys = lengths.flatMap((n, i) => Array<number>(n).fill([31, 0, 16, 1][i]));
    assert.deepEqual([...readKeys(textOf(keys), keys.length)], keys, String(lengths));
  }
  assert.deepEqual([...readKeys(new KeyLog().text(), 10)], []);
});

test('the text can be read out while the run goes on', () => {
  const log = new KeyLog();
  log.add(3);
  log.text();
  log.add(3);
  assert.deepEqual([...readKeys(log.text(), 10)], [3, 3]);
});

test('text that would take more steps than allowed is refused', () => {
  assert.throws(() => readKeys(textOf([1, 1, 1]), 2), /more than 2 steps/);
  assert.throws(() => readKeys(btoa('\xff'.repeat(4000)), 1000), /more than 1000 steps/);
});

test('text that is no keys is refused', () => {
  assert.throws(() => readKeys(btoa('\x80'), 1000), /break off/);
  assert.throws(
    () => readKeys(btoa('\x80'.repeat(200) + '\x00\x01'), 1000),
    /no keys/,
    'numbers past what a number holds',
  );
  assert.throws(() => readKeys('?', 1000));
});

test('other texts that read as the same keys are told from what the game writes', () => {
  const text = textOf([...Array<number>(300).fill(9), 0, ...Array<number>(3).fill(1)]),
    bytes = atob(text);
  for (const good of [text, textOf([0]), textOf([31]), textOf(Array(128).fill(0))]) assert.ok(isKeyLog(good), good);
  const last = bytes.charCodeAt(bytes.length - 1),
    longer = btoa(bytes.slice(0, -1) + String.fromCharCode(last + 128, 0)),
    cut = btoa(`${bytes.slice(0, -1)}\x01${String.fromCharCode(last - 32)}`);
  assert.match(text, /=$/);
  for (const same of [longer, cut, text.replace(/=+$/, ''), ` ${text}`]) {
    assert.deepEqual(readKeys(same, 1000), readKeys(text, 1000));
    assert.equal(isKeyLog(same), false, same);
  }
  for (const none of ['?', btoa('\x80')]) assert.equal(isKeyLog(none), false);
});
