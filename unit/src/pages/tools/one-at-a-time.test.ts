// Which sound the sound board plays when its buttons are pressed (src/pages/tools/one-at-a-time.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { OneAtATime, type Ready } from '../../../../src/pages/tools/one-at-a-time.ts';

/** A board whose sounds last until they are stopped or `end` is called. */
function board() {
  const player = new OneAtATime();
  const started: string[] = [];
  const lit = new Set<string>();
  /** The sounds that are heard, and how each comes to its end. */
  const heard = new Map<string, () => void>();
  const sound =
    (name: string, rendered: Promise<void> = Promise.resolve()): Ready =>
    async () => {
      await rendered;
      return () => {
        started.push(name);
        const { promise: ended, resolve } = Promise.withResolvers<void>();
        const end = () => {
          heard.delete(name);
          resolve();
        };
        heard.set(name, end);
        return {
          stop: end,
          ended,
          highlight: (on) => (on ? lit.add(name) : lit.delete(name)),
        };
      };
    };
  return {
    started,
    lit,
    heard: () => [...heard.keys()],
    /** Presses a button that plays these, and waits until the first is heard. */
    async press(...names: string[]) {
      void player.play(...names.map((name) => sound(name)));
      await setImmediate();
    },
    /** As `press`, for a sound that takes until `rendered` to get ready. */
    async pressSlow(name: string, rendered: Promise<void>) {
      void player.play(sound(name, rendered));
      await setImmediate();
    },
    /** Presses a button whose first sound doesn't exist, and then plays these. */
    async pressMissing(...names: string[]) {
      void player.play(async () => undefined, ...names.map((name) => sound(name)));
      await setImmediate();
    },
    /** The sound that is heard comes to its end. */
    async end() {
      for (const end of heard.values()) end();
      await setImmediate();
    },
  };
}

test('sounds that are asked for together are played one after another', async () => {
  const b = board();
  await b.press('a', 'b');
  assert.deepEqual(b.started, ['a']);
  await b.end();
  assert.deepEqual(b.started, ['a', 'b']);
});

test('a sound of its own stops the one that is heard', async () => {
  const b = board();
  await b.press('a');
  await b.press('b');
  assert.deepEqual(b.heard(), ['b']);
});

test('a sound of its own during Play all is not cut off by the next', async () => {
  const b = board();
  await b.press('a', 'b', 'c');
  await b.press('z');
  assert.deepEqual(b.heard(), ['z']);
  assert.deepEqual(b.started, ['a', 'z']);
});

test('Play all does not go on after a sound of its own', async () => {
  const b = board();
  await b.press('a', 'b', 'c');
  await b.press('z');
  await b.end();
  assert.deepEqual(b.started, ['a', 'z']);
});

test('a sound that is ready only after another was asked for is not played', async () => {
  const b = board();
  const { promise: rendered, resolve } = Promise.withResolvers<void>();
  await b.pressSlow('slow', rendered);
  await b.press('z');
  resolve();
  await setImmediate();
  assert.deepEqual(b.started, ['z']);
});

test('the card of a sound is lit while it is heard', async () => {
  const b = board();
  await b.press('a');
  assert.deepEqual([...b.lit], ['a']);
  await b.end();
  assert.deepEqual([...b.lit], []);
});

test('a card stays lit when its sound is played again before it ended', async () => {
  const b = board();
  await b.press('a');
  await b.press('a');
  assert.deepEqual([...b.lit], ['a']);
});

test('only the card of the new sound is lit when it takes the place of another', async () => {
  const b = board();
  await b.press('a');
  await b.press('b');
  assert.deepEqual([...b.lit], ['b']);
});

test('what is heard goes on until the next sound is ready', async () => {
  const b = board();
  await b.press('a');
  await b.pressSlow('slow', new Promise(() => {}));
  assert.deepEqual(b.heard(), ['a']);
});

test('a sound that does not exist is passed over', async () => {
  const b = board();
  await b.pressMissing('b');
  assert.deepEqual(b.started, ['b']);
});

test('asking for a sound that does not exist does not end Play all', async () => {
  const b = board();
  await b.press('a', 'b');
  await b.pressMissing();
  await b.end();
  assert.deepEqual(b.started, ['a', 'b']);
});
