// How computer pilots deal with a central body that is to come (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, run } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { afterLoss } from '../sim/hazards/new-body.set-up.ts';

const { delaySeconds } = config.centralBody.change;

test('the computer keeps clear of the body that is coming, before it has grown', () => {
  const w = afterLoss(),
    pilot = new AIPilot(w, w.ships[1]);
  run(w, delaySeconds + 0.1);
  w.theme.centralBody.radius = 200;
  assert.ok(pilot.safeDistance(w.centralBody) > 200);
});
