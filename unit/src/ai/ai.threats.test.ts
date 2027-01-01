// What the computer pilot takes for a shot that is coming.
import { duel, put, useAgain } from '../sim/arena.ts';
import assert from 'node:assert/strict';
import { incoming } from '../../../src/ai/threats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';

/**
 * One enemy shot `ahead` to our right, flying left at 400 a second (from 200, half a second away), passing `clear` beyond our hull:
 * does the pilot take it for one that is coming?
 */
function threatens(clear: number | 'dead on', extra: Record<string, unknown> = {}, ahead = 200): boolean {
  const { w, s, t } = duel('formic_breaker', 'starwing_brawler'); // Starwing Brawler's gun fires one plain shot
  useAgain(w, t, 'primary');
  assert.equal(w.projectiles.length, 1);
  const beyond = clear === 'dead on' ? 0 : s.r + clear;
  put(w.projectiles[0], s.x + ahead, s.y + beyond, { ...PLAIN, vx: -400, ...extra });
  return incoming(new AIPilot(w, s), 1);
}

/** A shot that does nothing but fly and hit. */
const PLAIN = {
  homing: null,
  drift: null,
  orbit: null,
  returns: null,
  explode: null,
  zone: null,
  well: null,
  triggerRadius: 0,
};

const bomb = (radius: number, proximity?: number) => ({ explode: { radius, damage: 5, proximity } });
/** Things that can hurt from further off, or can still turn in, count although they would pass 100 clear. */
const SHOTS: [string, boolean, Parameters<typeof threatens>][] = [
  ['a shot dead on', true, ['dead on']],
  ['a shot that clips its hull', true, [0]],
  ['a plain shot passing 100 clear', false, [100]],
  ['a shot flying away', false, [100, { vx: 400 }]],
  ['a mine with a 150 trigger', true, [100, { triggerRadius: 150 }]],
  ['a bomb with a 150 blast', true, [100, bomb(150)]],
  ['a bomb whose blast falls short', false, [100, bomb(60)]],
  ['a bomb still too far off to touch it', false, [200, bomb(240), 900]],
  ['a bomb whose trigger it reaches sooner than its hull', true, [200, bomb(240, 220), 550]],
  ['the same bomb with no trigger', false, [200, bomb(240), 550]],
  [
    "a bomb with a mine's trigger too, of which the wider counts",
    true,
    [200, { ...bomb(240, 220), triggerRadius: 40 }, 550],
  ],
  ['a shot that leaves a storm', true, [100, { zone: { radius: 150 } }]],
  ['a shot that leaves a gravity well', true, [100, { well: { radius: 150 } }]],
  ['a homing shot', true, [100, { homing: { turnRate: 90 } }]],
  ['a drifting shot', true, [100, { drift: { acceleration: 100 } }]],
  ['an orbiting shot', true, [100, { orbit: { radius: 50 } }]],
  ['a disc that comes back', true, [100, { returns: { after: 1 } }]],
];

for (const [what, coming, shot] of SHOTS) {
  test(`the computer pilot ${coming ? 'reacts to' : 'takes no notice of'} ${what}`, () =>
    assert.equal(threatens(...shot), coming));
}
