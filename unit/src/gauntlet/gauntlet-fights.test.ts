// What the gauntlet has in place of a mission's own numbers. (Its fights, played again: gauntlet-fights.replays.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { missionAt, stopFight } from '../../../src/gauntlet/gauntlet-fights.ts';
import { readJson } from '../../support/helpers.ts';

const config = loadConfig(readJson);
/** A mission as the config has it. */
const shared = (id: string) => config.missions.list.find((m) => m.id === id)!;

test('a mission has the numbers of the gauntlet, and its own where the gauntlet has none', () => {
  const { tasks } = missionAt(config, { id: 'convoy', worth: 1, tasks: { convoy: { stop: 1 } } })!;
  assert.deepEqual(tasks, { convoy: { ...shared('convoy').tasks.convoy, stop: 1 } });
});

test('a mission has the name that the gauntlet gives it', () => {
  assert.equal(missionAt(config, { id: 'convoy', worth: 1, name: 'Raid' })!.name, 'Raid');
});

test('the numbers of the gauntlet are for the gauntlet only', () => {
  const before = structuredClone(shared('storm'));
  missionAt(config, { id: 'storm', worth: 1, tasks: { holdOut: { seconds: 5 } }, rocks: { one: 9, more: 9 } });
  assert.deepEqual(shared('storm'), before);
});

test('a mission that is gone is none', () => {
  assert.equal(missionAt(config, { id: 'gone', worth: 1 }), undefined);
});

test("beating all the enemies wins the gauntlet's hold-out, which goes on to the end elsewhere", () => {
  const mission = config.gauntlet.missions.find((m) => m.id === 'hold-out')!,
    ours = [{ ship: config.ships[0], crew: 9 }];
  const { holdOut } = stopFight(
    config,
    { kind: 'mission', mission, y: 0, to: [] },
    { ours, foes: [], skill: 'easy', hazards: 'normal', seed: 1 },
  );
  assert.deepEqual([!!holdOut!.toTheEnd, shared('hold-out').tasks.holdOut!.toTheEnd], [false, true]);
});
