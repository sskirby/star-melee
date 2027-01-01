// What the computer pilot takes for a shot that is coming.
import { byId, duel, put, useAgain } from '../sim/arena.ts';
import assert from 'node:assert/strict';
import { incoming } from '../../../src/ai/threats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';

const OURS = 'formic_breaker';

/**
 * One enemy shot `ahead` to our right, flying left at 400 a second (from 200, half a second away), passing `clear` beyond our hull:
 * does the pilot take it for one that is coming?
 */
function threatens(clear: number, extra: Record<string, unknown> = {}, ahead = 200): boolean {
  const { w, s, t } = duel(OURS, 'starwing_brawler'); // Starwing Brawler's gun fires one plain shot
  useAgain(w, t, 'primary');
  assert.equal(w.projectiles.length, 1);
  put(w.projectiles[0], s.x + ahead, s.y + s.r + clear, { ...PLAIN, vx: -400, ...extra });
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
/** (Things that can hurt from further off, or can still turn in, count although they would pass 100 clear.) */
const COMING: [string, Parameters<typeof threatens>][] = [
  ['a shot dead on', [-byId(OURS).radius]],
  ['a shot that clips its hull', [0]],
  ['a mine with a 150 trigger', [100, { triggerRadius: 150 }]],
  ['a bomb with a 150 blast', [100, bomb(150)]],
  ['a bomb whose trigger it reaches sooner than its hull', [200, bomb(240, 220), 550]],
  ["a bomb with a mine's trigger too, of which the wider counts", [200, { ...bomb(240, 220), triggerRadius: 40 }, 550]],
  ['a shot that leaves a storm', [100, { zone: { radius: 150 } }]],
  ['a shot that leaves a gravity well', [100, { well: { radius: 150 } }]],
  ['a homing shot', [100, { homing: { turnRate: 90 } }]],
  ['a drifting shot', [100, { drift: { acceleration: 100 } }]],
  ['an orbiting shot', [100, { orbit: { radius: 50 } }]],
  ['a disc that comes back', [100, { returns: { after: 1 } }]],
];

const NOT_COMING: [string, Parameters<typeof threatens>][] = [
  ['a plain shot passing 100 clear', [100]],
  ['a shot flying away', [100, { vx: 400 }]],
  ['a bomb whose blast falls short', [100, bomb(60)]],
  ['a bomb still too far off to touch it', [200, bomb(240), 900]],
  ['the same bomb with no trigger', [200, bomb(240), 550]],
];

for (const [what, shot] of COMING) {
  test(`the computer pilot reacts to ${what}`, () => assert.equal(threatens(...shot), true));
}

for (const [what, shot] of NOT_COMING) {
  test(`the computer pilot takes no notice of ${what}`, () => assert.equal(threatens(...shot), false));
}
