// What a fight has in it for a mission, by the numbers that the mission gives its tasks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import type { MissionArena, MissionTasks } from '../../../src/config/mission-types.ts';
import { missionPlans } from '../../../src/fight-setup/mission-plans.ts';
import { missionRules } from '../../../src/fight-setup/missions.ts';
import { BLUE_TEAM } from '../../../src/sim/world/sides.ts';
import { readJson } from '../../support/helpers.ts';

const config = loadConfig(readJson),
  rules = missionRules(config);
const plansOf = (tasks: MissionTasks, arena?: MissionArena) =>
  missionPlans({ tasks, arena }, rules, config.ships, { attackers: BLUE_TEAM, attacking: 1 });

for (const [what, tasks] of [
  ['tug of war', { tugOfWar: { wrecks: 1, wreck: { mass: 7 } } }],
  ['tow job', { towJob: { wrecks: 3, burned: 2, wreck: { mass: 7 } } }],
] as const)
  test(`the wreck of a ${what} has what the mission says, and is as usual otherwise`, () => {
    assert.deepEqual(plansOf(tasks).tug!.spec, { ...rules.tugs, mass: 7 });
  });

test('a transport has what the mission says, and is as usual otherwise', () => {
  const convoy = { transports: 3, stop: 2, hp: { one: 8, more: 8 }, transport: { speed: 7 } };
  assert.deepEqual(plansOf({ convoy }).convoy!.spec, { ...rules.convoys, speed: 7, hp: 8 });
});

test('a transport has the hull of any convoy where the mission says nothing of it', () => {
  assert.deepEqual(plansOf({ convoy: { transports: 3, stop: 2 } }).convoy!.spec, rules.convoys);
});

test('the ship to protect has what the mission says', () => {
  assert.equal(plansOf({ ward: { hp: 7 } }).ward!.spec.hp, 7);
});

test('the arena is as the mission says', () => {
  assert.deepEqual(plansOf({}, { body: 'planet' }).setting, { body: 'planet' });
});
