// When the computer pilot gets out of the way.
import { test } from 'node:test';
import { ESCAPE_ROWS } from './escapes.set-up.ts';
import { checkRow, rowName } from './ai.set-up.ts';
import { duel, withAbility } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';

for (const row of ESCAPE_ROWS) test(rowName(row), () => checkRow(row));

test('the computer brawler reverses course when rushing into a close enemy, not when drawing away', () => {
  const { w, s, t } = duel('starwing_brawler', 'iron_swarm');
  const pilot = new AIPilot(w, s);
  t.x = 180; // inside 0.6 of the brawler's preferred range
  s.energy = s.cfg.energy.max;
  s.vx = 300; // rushing in
  assert.equal(pilot.think().secondary, true);
  s.vx = -300; // drawing away
  assert.equal(pilot.think().secondary, false);
});

/** Does the pilot of this ship dive or blink with the middle of the central body this much further ahead than it teleports? */
function teleportsWithBodyBeyond(id: string, room: number) {
  const { w, s, t } = duel(id, 'dominion_wedge'),
    teleport = ability(s.cfg, 'secondary', 'blink').distance;
  s.y = t.y = 0;
  s.x = -(teleport + room);
  t.x = s.x + 200;
  // The Weaver blinks to dodge: give it something to dodge.
  w.useAbility(t, 'primary');
  Object.assign(w.projectiles[0], { x: s.x + s.r + 40, y: 0, vx: -400, vy: 0 });
  return new AIPilot(w, s).think().secondary;
}

for (const [id, what] of [
  ['teardrop_probe', 'dive'],
  ['umbral_weaver', 'blink'],
]) {
  test(`the computer pilot does not ${what} to inside the central body, to come out beside it`, () => {
    assert.equal(teleportsWithBodyBeyond(id, 40), false);
  });

  test(`the computer pilot does not ${what} to close in front of the central body`, () => {
    assert.equal(teleportsWithBodyBeyond(id, 180), false);
  });

  test(`the computer pilot does ${what} towards the central body with room to land`, () => {
    assert.equal(teleportsWithBodyBeyond(id, 800), true);
  });
}

test('the computer pilot still blinks out of a fall when the landing is close to the central body, but further out', () => {
  const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', {
    aCfg: withAbility('umbral_weaver', 'secondary', { distance: 100 }),
  });
  t.x = -2000;
  s.x = w.centralBody.r + s.r + 20;
  s.y = 0;
  s.vx = -100; // falling in, nose pointing straight out
  assert.equal(new AIPilot(w, s).think().secondary, true);
});
