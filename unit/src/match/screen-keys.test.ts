// Which key a button's label names, from what the keys do on a screen.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, keyFor, type Act } from '../../../src/match/screen-keys.ts';

const resume = act(() => {}),
  quit = act(() => {});
const is = (wanted: Act) => (one: Act) => one === wanted;

test('a button has the key that does the same', () => {
  const uses = [
    { key: 'Escape', act: quit },
    { key: 'Enter', act: resume },
  ];
  assert.equal(keyFor(uses, is(resume)), 'Enter');
});

test('of two keys that do it, the label has the first', () => {
  const uses = [
    { key: 'Escape', act: resume },
    { key: 'Enter', act: resume },
  ];
  assert.equal(keyFor(uses, is(resume)), 'Escape');
});

test('a button has no key that does something else first', () => {
  const uses = [
    { key: 'Escape', act: quit },
    { key: 'Escape', act: resume },
  ];
  assert.equal(keyFor(uses, is(resume)), undefined);
});

test('a button has the key that does it when tapped, though held it does something else', () => {
  assert.equal(keyFor([{ key: 'Escape', act: quit, tap: resume }], is(resume)), 'Escape');
});

test('a button has no key if the one for it is not bound', () => {
  assert.equal(keyFor([{ key: undefined, act: resume }], is(resume)), undefined);
});
