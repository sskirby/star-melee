// The keys of a gauntlet run as text (src/replay/run-keys.ts), and what may be sent as a run (src/leaderboard/sent-run.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isKeyLog, KeyLog, readKeys } from '../../../src/replay/run-keys.ts';
import { asSentRun, MAX_KEYS_LENGTH, type SentRun } from '../../../src/leaderboard/sent-run.ts';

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

test('text that is no keys, or would take more steps than allowed, is refused', () => {
  assert.throws(() => readKeys(textOf([1, 1, 1]), 2), /more than 2 steps/);
  assert.throws(() => readKeys(btoa('\xff'.repeat(4000)), 1000), /more than 1000 steps/);
  assert.throws(() => readKeys(btoa('\x80'), 1000), /break off/);
  assert.throws(() => readKeys(btoa('\x80'.repeat(200) + '\x00\x01'), 1000), /no keys/, 'numbers past what a number holds');
  assert.throws(() => readKeys('?', 1000));
});

test('other texts that read as the same keys are told from what the game writes', () => {
  const text = textOf([...Array<number>(300).fill(9), 0, ...Array<number>(3).fill(1)]), bytes = atob(text);
  for (const good of [text, textOf([0]), textOf([31]), textOf(Array(128).fill(0))]) assert.ok(isKeyLog(good), good);
  const last = bytes.charCodeAt(bytes.length - 1), longer = btoa(bytes.slice(0, -1) + String.fromCharCode(last + 128, 0)), cut = btoa(`${bytes.slice(0, -1)}\x01${String.fromCharCode(last - 32)}`);
  assert.match(text, /=$/);
  for (const same of [longer, cut, text.replace(/=+$/, ''), ` ${text}`]) {
    assert.deepEqual(readKeys(same, 1000), readKeys(text, 1000));
    assert.equal(isKeyLog(same), false, same);
  }
  for (const none of ['?', btoa('\x80')]) assert.equal(isKeyLog(none), false);
});

const RUN: SentRun = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 7, picks: [0, 2], keys: 'AAAA', points: 120 };

test('a run is taken as sent, without anything else in it', () => {
  assert.deepEqual(asSentRun({ ...RUN, extra: 1 }), RUN);
});

test('what cannot be a run is refused', () => {
  const bad: Record<keyof SentRun, unknown[]> = {
    release: ['dev', 'A'.repeat(40), `${RUN.release}\n`, undefined, `--${'a'.repeat(38)}`],
    ship: ['', '../x', 'a b', 5],
    seed: [-1, 1.5, 2 ** 32, '7', null],
    picks: [null, [-1], ['0'], Array(51).fill(0), { length: 1 }],
    keys: ['', 'a b', 'x'.repeat(MAX_KEYS_LENGTH + 4), 5],
    points: [-1, 0.5, NaN, '5'],
    day: [-1, 0.5, '5', null, 1e7],
  };
  for (const [field, values] of Object.entries(bad)) for (const v of values) assert.equal(asSentRun({ ...RUN, [field]: v }), null, `${field}: ${v}`);
  for (const v of [null, undefined, 5, 'run', []]) assert.equal(asSentRun(v), null);
});
