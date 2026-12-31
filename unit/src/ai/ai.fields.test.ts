// What computer pilots do with fields and crystals (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel, weightless } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';

test('letting go of the fire key bursts the ship\'s own crystal, not one it turned with the effector', () => {
  const cfg = { ...byId('shard_lattice'), secondary: byId('polite_disagreement').secondary };
  const { w, s, t } = duel(cfg.id, cfg.id, { aCfg: cfg, bCfg: cfg, rules: weightless });
  w.step([{}, { primary: true }]); // the other ship's first, so that is the one found first
  w.step([{ primary: true }, { primary: true }]);
  const [stolen, own] = w.projectiles;
  assert.deepEqual([own.owner, stolen.owner], [s, t]);
  Object.assign(stolen, { x: s.x, y: s.y + 100 });
  s.energy = s.cfg.energy.max;
  w.useAbility(s, 'secondary');
  assert.equal(stolen.owner, s);
  const pilot = new AIPilot(w, s);
  Object.assign(own, { x: -1000, y: 400 });
  Object.assign(stolen, { x: t.x, y: t.y + 60 }); // only a pilot that takes it for its own would let go now
  assert.equal(pilot.update().primary, true);
  w.step([{}, { primary: true }]);
  assert.deepEqual([own.alive, stolen.alive], [false, true]);
});
