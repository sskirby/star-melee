// What a fight of the campaign is about (src/config/campaign-missions.ts), by the mission that its guards name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../support/no-network.ts';
import { missionAtPlace, missionInQuest } from '../../../src/config/campaign-missions.ts';
import type { MissionConfig } from '../../../src/config/mission-types.ts';

const holdOut = { seconds: 60, toTheEnd: true },
  ward = {},
  convoy = { transports: 5, stop: 3, transport: { speed: 90 } },
  towJob = { wrecks: 3, burned: 2 };
const mission = (id: string, more: Partial<MissionConfig>): MissionConfig =>
  ({ id, name: id, text: '', ...more }) as MissionConfig;
const rules = {
  missions: [
    mission('last', { tasks: { holdOut }, arena: { shower: true }, first: 6, every: 7 }),
    mission('guard', { tasks: { ward, holdOut } }),
    mission('convoy', { tasks: { convoy } }),
    mission('tow', { tasks: { towJob } }),
  ],
};

test('guards who name no mission are only to be beaten', () => {
  assert.equal(missionAtPlace(rules, {}), null);
});

test('a fight without guards has no mission', () => {
  assert.equal(missionInQuest(rules, undefined), null);
});

test('a mission that is gone leaves guards to beat', () => {
  assert.equal(missionAtPlace(rules, { mission: { id: 'gone' } }), null);
});

test('what the campaign does not say is as in the mission', () => {
  assert.deepEqual(missionAtPlace(rules, { mission: { id: 'last' } }), {
    tasks: { holdOut },
    arena: { shower: true },
    first: 6,
    every: 7,
  });
});

test('the campaign has its own numbers in place of those of the mission', () => {
  const own = { id: 'convoy', tasks: { convoy: { transports: 2, transport: { aside: 9 } } } };
  assert.deepEqual(missionAtPlace(rules, { mission: own })!.tasks.convoy, {
    transports: 2,
    stop: 3,
    transport: { speed: 90, aside: 9 },
  });
});

test('the numbers of the campaign leave the mission as it is for the others', () => {
  missionAtPlace(rules, { mission: { id: 'convoy', tasks: { convoy: { transports: 2 } } } });
  assert.equal(rules.missions[2].tasks.convoy!.transports, 5);
});

test('the campaign has its own times for the guards to come', () => {
  const { first, every } = missionAtPlace(rules, { mission: { id: 'last', first: 0, every: 12 } })!;
  assert.deepEqual([first, every], [0, 12]);
});

test('where nothing says when the guards come, they are there from the start', () => {
  const { first, every } = missionAtPlace(rules, { mission: { id: 'convoy' } })!;
  assert.deepEqual([first, every], [0, 0]);
});

for (const [what, id, atPlace, inQuest] of [
  ['a convoy is only met at a place', 'convoy', ['convoy'], []],
  ['a wreck that falls is only towed in a quest', 'tow', [], ['towJob']],
  ['a ship is only protected in a quest', 'guard', ['holdOut'], ['ward', 'holdOut']],
] as [string, string, string[], string[]][])
  test(what, () => {
    const named = { mission: { id } };
    assert.deepEqual(Object.keys(missionAtPlace(rules, named)!.tasks), atPlace);
    assert.deepEqual(Object.keys(missionInQuest(rules, named)!.tasks), inQuest);
  });

test('no ship is protected in a quest whose fight can be won before the time is up', () => {
  const own = { id: 'guard', tasks: { holdOut: { toTheEnd: false } } };
  assert.equal(missionInQuest(rules, { mission: own })!.tasks.ward, undefined);
});

for (const [what, tasks, inQuest] of [
  ['a tow job', { towJob, holdOut }, ['towJob']],
  ['a ship to protect', { ward, towJob, holdOut }, ['ward', 'holdOut']],
] as [string, MissionConfig['tasks'], string[]][])
  test(`a fight of several tasks is about ${what} before the time to hold out`, () => {
    const both = { missions: [mission('both', { tasks })] };
    assert.deepEqual(Object.keys(missionInQuest(both, { mission: { id: 'both' } })!.tasks), inQuest);
  });
