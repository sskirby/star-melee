// Who has won a battle that is won by lasting (src/fight-setup/teams.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import { run } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';
import { beat, wayOutOpen } from '../sim/hold-out.set-up.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);
/** Puts this ship in front of the gate, flying into it. */
function fliesIn(w: World, i: number): void {
  const [gate] = w.gates.filter((g) => g.exit);
  Object.assign(w.ships[i], { x: gate.x, y: gate.y, vx: 0, vy: 0 });
}

test('whoever reaches the way out has won, with the crew it has', () => {
  const w = wayOutOpen(),
    { crew } = w.ships[0];
  for (let i = 0; i < 600 && !w.ships[0].left; i++) {
    fliesIn(w, 0);
    w.step([]);
  }
  assert.ok(w.ships[0].left);
  beat(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, resultOf(w).crew.slice(0, 2)], [true, 0, [crew, 0]]);
});

test('a shower comes from outside, whatever the arena would have had', () => {
  for (let seed = 1; seed < 9; seed++)
    assert.equal(battleTheme(game, 'normal', seed, { shower: true })?.asteroidField.layout, 'shower');
  assert.equal(battleTheme(game, 'normal', 1, { shower: false, asteroids: 1 }), undefined);
});
