// When the computer pilot lets go of a shot that it steers with its key.
import { both, checkRow, enemyAt, enemyRising, rowName, scene, think, type Scene } from './ai.set-up.ts';
import { type Skill } from '../../../src/config/types.ts';
import { byId } from '../sim/arena.ts';
import { HELD_SHOT_ROWS, whirlingRock } from './held-shots.set-up.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/** Lets go of the rock on the claw, and plays on: is it still held, and how near it came to the enemy (0 once they bump). */
function letFly({ w, t }: Scene, seconds: number) {
  const [rock] = w.asteroids;
  let gap = Infinity;
  w.onEvent = (e) => {
    if (e.type === 'bump') gap = 0;
  };
  w.step([{ secondary: true }]);
  const { held } = rock;
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([{}]);
    gap = Math.min(gap, w.arena.distance(rock, t) - rock.r - t.r);
  }
  return { held, gap };
}

/** The pilot of this skill whirls the rock until it lets go (or the claw does): did the rock fly? */
function whirlsUntilItLetsFly(skill: Skill, distance: number, off: number): boolean {
  const at = scene(byId('scrap_krusha'));
  both(enemyAt(distance, 40), whirlingRock(off))(at);
  const { w, s } = at,
    [rock] = w.asteroids,
    claw = w.projectiles[0],
    pilot = new AIPilot(w, s, skill);
  Object.assign(s, { vx: 0, vy: 0 });
  pilot.thinkTimer = (off / 360) * 0.1;
  while (claw.whirl && rock.held) w.step([{ secondary: pilot.update().secondary }]);
  return !rock.held && rock.alive;
}

for (const row of HELD_SHOT_ROWS) test(rowName(row), () => checkRow(row));

/** A rock on the claw this far round from our nose, with an enemy flying past at this speed. */
function enemyFlyingPast(off: number, vy: number) {
  const at = scene(byId('scrap_krusha'));
  both(enemyAt(500), enemyRising(vy), whirlingRock(off))(at);
  return { at, what: `let go at ${off}, ${vy}` };
}

test('a rock that the pilot lets fly hits an enemy that flies past, though it goes no faster than anything may once it is loose', () => {
  const everyOtherDegree = Array.from({ length: 80 }, (_, i) => 200 + 2 * i);
  const thrown = everyOtherDegree
    .flatMap((off) => [enemyFlyingPast(off, -350), enemyFlyingPast(off, 350)])
    .filter(({ at }) => think(at).secondary);
  assert.ok(thrown.length > 4, `${thrown.length}`);
  for (const { at, what } of thrown) {
    const { held, gap } = letFly(at, 1.3);
    assert.equal(held, undefined);
    assert.ok(gap <= 1, `${what}: ${gap} wide`);
    assert.ok(at.s.alive);
  }
});

test('a pilot of any skill thinks often enough to find the moment to let a rock fly', () => {
  for (const [skill, share] of [
    ['easy', 0.5],
    ['normal', 0.8],
    ['hard', 0.8],
  ] as const) {
    let thrown = 0,
      whirls = 0;
    for (const distance of [300, 400, 500])
      for (let off = 0; off < 360; off += 15) {
        if (whirlsUntilItLetsFly(skill, distance, off)) thrown++;
        whirls++;
      }
    assert.ok(thrown / whirls >= share, `${skill}: ${thrown} of ${whirls}`);
  }
});

test('a pilot does not steer clear of a rock that hangs on a claw, which bumps into nothing', () => {
  const dodges = (held: boolean) => {
    const { w, s, t } = scene(byId('red_marlin'));
    const rock = w.spawnAsteroid({ x: s.x + 90, y: s.y + 5, r: 20, vx: -300, vy: 0 });
    if (held) rock.held = { by: 1, side: t.side, x: 0, y: 0 };
    const { left, right } = new AIPilot(w, s).think();
    return left || right;
  };
  assert.deepEqual([dodges(false), dodges(true)], [true, false]);
});
