// A melee between two teams, each with one fleet that its players take turns to fly: where they start, who flies the next ship,
// and who has won (src/sim/world/sides.ts, src/sim/gates/gates.ts). Who is a friend: unit/src/sim/world/sides.test.ts. The menu around it: integration/melee/teams.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { shipAfter } from '../../../src/sim/gates/gates.ts';
import { shipsToCome } from '../../../src/sim/world/fleets.ts';
import { BLUE_TEAM, fightColors, NO_SIDE, ORANGE_TEAM, TEAMS } from '../../../src/sim/world/sides.ts';
import { byId, config, run, lose } from './arena.ts';
import { teams } from './team-fight.set-up.ts';

const { waitSeconds } = config.match.gate;
const [A, B, C, D, E] = ['chrome_raider', 'red_marlin', 'talon_interceptor', 'kharr_raptor', 'iron_swarm'].map(byId);
const flying = (w: Fight) => w.ships.map((s) => (s.alive ? s.cfg.id : ''));
/** Whether a ship is out from the middle of the arena in the same direction as this place. */
const inLineWith = (s: Ship, at: { x: number; y: number }) => Math.abs(s.x * at.y - s.y * at.x) < 1 && s.x * at.x > 0;

test('partners start in the first ships of their team, on its side of the arena', () => {
  const w = teams([BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C], [D, E, C]);
  assert.deepEqual(
    flying(w),
    [A, D, B, E].map((s) => s.id),
  );
  assert.deepEqual(
    w.ships.map((s) => [s.side, s.nth]),
    [
      [BLUE_TEAM, 0],
      [ORANGE_TEAM, 0],
      [BLUE_TEAM, 1],
      [ORANGE_TEAM, 1],
    ],
  );
  // (Further out the same way, if a belt of asteroids is there.)
  for (const s of w.ships) {
    const at = config.match.teamStartPositions[TEAMS[s.side]][s.nth];
    assert.ok(inLineWith(s, at), `${s.player} at ${s.x}, ${s.y}`);
  }
  assert.deepEqual(
    w.ships.map((s) => s.x < 0),
    [true, false, true, false],
  );
});

test('three against one start apart from each other, whoever they are', () => {
  for (const sides of [
    [BLUE_TEAM, BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM],
    [ORANGE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM],
  ]) {
    const w = teams(sides, [A, B, C, D], [E, D, C, B]);
    for (const s of w.ships)
      for (const o of w.ships) if (s !== o) assert.ok(w.arena.distance(s, o) > 300, `${s.player} and ${o.player}`);
  }
});

test('whoever loses a ship flies the next that nobody of their team has flown', () => {
  const w = teams([BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C, D, E], [A, B]);
  lose(w, 1);
  assert.equal(shipAfter(w, w.ships[1]), C);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(
    flying(w),
    [A, C, A].map((s) => s.id),
  );
  lose(w, 1);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(
    flying(w),
    [A, D, A].map((s) => s.id),
  );
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(
    flying(w),
    [E, D, A].map((s) => s.id),
  );
  assert.equal(shipsToCome(w, w.ships[0]), 0);
});

test('of two partners who wait at once the first to lose theirs has the first ship, or player 1 if it was in the same moment', () => {
  const w = teams([BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C, D], [A, B]);
  lose(w, 1);
  run(w, 0.5);
  lose(w, 0);
  assert.deepEqual(
    [0, 1].map((i) => shipAfter(w, w.ships[i])),
    [D, C],
  );
  assert.deepEqual(
    [0, 1].map((i) => shipsToCome(w, w.ships[i])),
    [1, 2],
  );
  run(w, waitSeconds + 0.1);
  assert.deepEqual(
    flying(w),
    [D, C, A].map((s) => s.id),
  );
  const both = teams([BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C, D], [A, B]);
  lose(both, 1, 0);
  run(both, waitSeconds + 0.1);
  assert.deepEqual(
    flying(both),
    [C, D, A].map((s) => s.id),
  );
});

test('with one ship left for two who wait, the other partner is out, and the fight goes on', () => {
  const w = teams([BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C], [A, B]);
  lose(w, 0, 1);
  run(w, waitSeconds + config.match.endDelay + 1);
  assert.deepEqual(flying(w), [C.id, '', A.id]);
  assert.equal(w.winner, null);
  lose(w, 0);
  run(w, config.match.endDelay + 0.1);
  assert.equal(w.winner, ORANGE_TEAM);
  assert.deepEqual(w.winners(), [2]);
});

test('the whole team wins, also who lost their last ship', () => {
  const w = teams([ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM], [A, B], [C, D]);
  lose(w, 0);
  run(w, waitSeconds + 1);
  assert.deepEqual(w.winners(), []);
  lose(w, 1, 3);
  run(w, config.match.endDelay + 0.1);
  assert.deepEqual([w.winner, w.winners()], [ORANGE_TEAM, [0, 2]]);
});

test('a fight that both teams lose at once is a draw, which nobody wins', () => {
  const w = teams([BLUE_TEAM, ORANGE_TEAM], [A], [B]);
  lose(w, 0, 1);
  run(w, config.match.endDelay + 0.1);
  assert.deepEqual([w.winner, w.winners()], [NO_SIDE, []]);
});

test("each player has a colour of their team's, as in the config", () => {
  const {
    teamColors: { blue, orange },
    playerColors,
  } = config.render;
  assert.deepEqual(fightColors(teams([ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM], [A], [B, C, D])), [
    orange[0],
    blue[0],
    orange[1],
    orange[2],
  ]);
  assert.equal(new Set([...blue, ...orange]).size, 9);
  assert.equal(fightColors(new Fight(config, [A, B], { seed: 1 })), playerColors);
});
