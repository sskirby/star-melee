// What online play has to know of every kind of thing in a fight (src/things.ts). That none is forgotten is for the type check.
import './chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel } from './arena.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { bodiesIn, LISTS, SAVED } from '../src/things.ts';

const { w: world } = duel('talon_interceptor', 'hive_kraken');

for (const list of LISTS) {
  test(`${list} count among the things in a world`, () => {
    assert.ok(bodiesIn({ ...saveWorld(world), [list]: Array(10).fill({}) } as never) > bodiesIn({ ...saveWorld(world), [list]: [] } as never));
  });

  test(`a saved world without its ${list} is refused`, () => {
    const saved = saveWorld(world);
    delete saved[list];
    assert.throws(() => loadWorld(duel('talon_interceptor', 'hive_kraken').w, saved), /without its lists/);
  });
}

test('a saved world has every field that changes during a match', () => {
  const saved = saveWorld(world);
  assert.deepEqual(SAVED.filter((name) => !(name in saved)), []);
});

test('two worlds that differ only in what their hazard is up to have other fingerprints', () => {
  const at = (t: number) => { const { w } = duel('talon_interceptor', 'hive_kraken'); w.hazards = [{ kind: 'hazard', phase: 'calm', t, angle: 0, front: 0, caught: [] } as never]; return hashWorld(w); };
  assert.notEqual(at(1), at(2));
});
