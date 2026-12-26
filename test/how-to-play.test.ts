// What the How to play screen says of the power-ups. (Its layout, and the pictures on it: e2e/how-to-play.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { emblemOf } from '../src/fx/power-up.ts';
import { powerUpEffect } from '../src/power-up-words.ts';
import type { PowerUpKind } from '../src/types.ts';

/** With ordinary spaces. */
const plain = (s: string): string => s.replaceAll('\u00a0', ' ');
/** What a power-up with these effects is said to do. */
const said = (effects: Partial<PowerUpKind>): string => plain(powerUpEffect({ name: 'x', weight: 1, color: '#fff', ...effects }));

test('each effect of a power-up is told exactly', () => {
  assert.equal(said({ crewShare: 0.25 }), 'Gives back 25% of a full crew.');
  assert.equal(said({ energyShare: 1, seconds: 16, regenMultiplier: 2 }), 'Fills your battery. 2× energy refill for 16 seconds.');
  assert.equal(said({ energyShare: 0.5 }), 'Gives 50% of a full battery.');
  assert.equal(said({ shieldSeconds: 10 }), 'Stops all damage and solar flares for 10 seconds.');
  assert.equal(said({ damageMultiplier: 2, seconds: 1 }), '2× damage from shots and beams (not drones) for 1 second.');
  assert.equal(said({ thrustMultiplier: 2, maxSpeedMultiplier: 1.5, turnMultiplier: 1.5, seconds: 16 }), '2× thrust, 1.5× top speed and 1.5× turning for 16 seconds.');
});

test('what does nothing is left out, and multipliers without a time of their own last as long as the shield', () => {
  assert.equal(said({ thrustMultiplier: 2 }), 'Does nothing.');
  assert.equal(said({ crewShare: 0, thrustMultiplier: 1, turnMultiplier: 1 / 3, seconds: 5 }), '0.33× turning for 5 seconds.');
  assert.equal(said({ thrustMultiplier: 1.001, turnMultiplier: 2, seconds: 1.004 }), '2× turning for 1 second.');
  assert.equal(said({ shieldSeconds: 4, thrustMultiplier: 2 }), 'Stops all damage and solar flares for 4 seconds. 2× thrust for 4 seconds.');
});

test('How to play lists every power-up the game has, with its icon, and shows the hazards it has', async () => {
  const p = await openGame(), { powerUps } = p.game.config.game;
  p.game.openSidePage('howToPlay');
  assert.equal(powerUps.kinds.length, 5);
  for (const k of powerUps.kinds) {
    assert.ok(p.text('how-to-play').includes(k.name), k.name);
    assert.ok(p.text('how-to-play').includes(plain(powerUpEffect(k))), k.name);
    assert.ok(p.html('id="how-to-play"').includes(`data-emblem="${emblemOf(k)}"`), k.name);
  }
  assert.equal(p.html('id="how-to-play"').split('<canvas').length - 1, 2, 'a little fight with each hazard');
  delete p.game.config.game.centralBody.solarFlares;
  p.game.render();
  assert.doesNotMatch(p.html('data-hazard="flare"'), /<canvas/, 'none with one that this game does not have');
  assert.match(p.html('data-hazard="jets"'), /<canvas/);
  powerUps.kinds[0].weight = 0;
  p.game.render();
  assert.ok(!p.text('how-to-play').includes(powerUps.kinds[0].name), 'one that never comes');
  powerUps.enabled = false;
  p.game.render();
  assert.ok(!p.text('how-to-play').includes(powerUps.kinds[1].name));
  assert.match(p.text('how-to-play'), /have them turned off/);
});
