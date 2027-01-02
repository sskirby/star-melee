// What a mission is about, in one word, and its tasks with what a mode has in place of their numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { changedTasks, kindOf } from '../../../src/config/mission-rules.ts';
import { readJson } from '../../support/helpers.ts';

const { list } = loadConfig(readJson).missions;
const mission = (id: string) => list.find((m) => m.id === id)!;

for (const [id, kind] of [
  ['flagship', 'flagship'],
  ['kraken', 'monster'],
  ['jump-ship', 'protect'],
  ['hold-out', 'holdOut'],
  ['storm', 'storm'],
  ['tug', 'tugOfWar'],
  ['convoy', 'convoy'],
  ['tow', 'towJob'],
])
  test(`the mission ${id} is about: ${kind}`, () => assert.equal(kindOf(mission(id)), kind));

test('a convoy in a storm is about the convoy', () => {
  assert.equal(kindOf({ ...mission('convoy'), arena: mission('storm').arena }), 'convoy');
});

test('lasting for some time against the flagship is about lasting', () => {
  assert.equal(kindOf({ ...mission('hold-out'), flagship: true }), 'holdOut');
});

test('a storm with no time to last is about the enemies', () => {
  assert.equal(kindOf({ ...mission('storm'), tasks: {} }), 'fight');
});

test('numbers for a task that the mission has not got count for nothing', () => {
  const { tasks } = mission('tug');
  assert.deepEqual(changedTasks(tasks, { convoy: { stop: 1 } }), tasks);
});
