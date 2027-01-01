// What the gauntlet's own missions ask for. (Its fights, played again: gauntlet-fights.replays.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { ownRulesOf } from '../../../src/gauntlet/gauntlet-fights.ts';
import { readJson } from '../../support/helpers.ts';

test('a convoy raid asks for no more transports than there are', () => {
  const { gauntlet } = loadConfig(readJson),
    raid = gauntlet.missions.find((m) => m.id === 'convoy')!;
  Object.assign(gauntlet.convoy, { stop: 5, transports: 3 });
  assert.equal(ownRulesOf(raid)!.what({ gauntlet }), 'Stop 3 of 3 transports');
});
