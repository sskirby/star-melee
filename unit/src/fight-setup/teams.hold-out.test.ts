// Who has won a battle that is won by lasting (src/fight-setup/teams.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import { put, run } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';
import { beat, wayOutOpen } from '../sim/missions/hold-out.set-up.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;
/** Ends the fight's last moments. */
const end = (w: Fight) => run(w, w.game.match.endDelay + 0.1);
/** Holds this ship at the gate of the way out until it has left through it. */
function flyOut(w: Fight, i: number): void {
  for (let n = 0; n < 600 && !w.ships[i].left; n++) {
    const [gate] = w.gates.filter((g) => g.exit);
    put(w.ships[i], gate.x, gate.y);
    w.step([]);
  }
  assert.ok(w.ships[i].left);
}

test('whoever reaches the way out has won, with the crew it has', () => {
  const w = wayOutOpen(),
    { crew } = w.ships[0];
  flyOut(w, 0);
  beat(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, resultOf(w).crew.slice(0, 2)], [true, 0, [crew, 0]]);
});

test('a shower comes from outside, whatever the arena would have had', () => {
  for (let seed = 1; seed < 9; seed++)
    assert.equal(battleTheme(game, 'normal', seed, { shower: true })?.asteroidField.layout, 'shower');
});

test('a battle with no shower and no more rocks than usual has no theme of its own', () => {
  assert.equal(battleTheme(game, 'normal', 1, { shower: false, asteroids: 1 }), undefined);
});
