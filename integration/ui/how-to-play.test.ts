// What the How to play screen says of the power-ups. (Its layout, and the pictures on it: e2e/ui/how-to-play.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { emblemOf } from '../../src/render/fx/power-up.ts';
import { goalIntro, LAST_TEAM } from '../../src/melee/goals.ts';
import { powerUpEffect } from '../../src/ui/kit/power-up-words.ts';
import type { PowerUpKind } from '../../src/config/types.ts';
import { ORANGE_TEAM } from '../../src/sim/world/sides.ts';

/** With ordinary spaces. */
const plain = (s: string): string => s.replaceAll('\u00a0', ' ');
/** What a power-up with these effects is said to do. */
const said = (effects: Partial<PowerUpKind>): string =>
  plain(powerUpEffect({ name: 'x', weight: 1, color: '#fff', ...effects }));

for (const [name, effects, words] of [
  ['crew', { crewShare: 0.25 }, 'Gives back 25% of a full crew.'],
  [
    'a full battery that refills faster',
    { energyShare: 1, seconds: 16, regenMultiplier: 2 },
    'Fills your battery. 2× energy refill for 16 seconds.',
  ],
  ['part of a battery', { energyShare: 0.5 }, 'Gives 50% of a full battery.'],
  ['a shield', { shieldSeconds: 10 }, 'Stops all damage and solar flares for 10 seconds.'],
  ['more damage', { damageMultiplier: 2, seconds: 1 }, '2× damage from shots and beams (not drones) for 1 second.'],
  [
    'faster flight',
    { thrustMultiplier: 2, maxSpeedMultiplier: 1.5, turnMultiplier: 1.5, seconds: 16 },
    '2× thrust, 1.5× top speed and 1.5× turning for 16 seconds.',
  ],
] as const) {
  test(`a power-up that gives ${name} is told exactly`, () => assert.equal(said(effects), words));
}

test('what does nothing is left out, and multipliers without a time of their own last as long as the shield', () => {
  assert.equal(said({ thrustMultiplier: 2 }), 'Does nothing.');
  assert.equal(
    said({ crewShare: 0, thrustMultiplier: 1, turnMultiplier: 1 / 3, seconds: 5 }),
    '0.33× turning for 5 seconds.',
  );
  assert.equal(said({ thrustMultiplier: 1.001, turnMultiplier: 2, seconds: 1.004 }), '2× turning for 1 second.');
  assert.equal(
    said({ shieldSeconds: 4, thrustMultiplier: 2 }),
    'Stops all damage and solar flares for 4 seconds. 2× thrust for 4 seconds.',
  );
});

/** The How to play screen. */
async function howToPlay() {
  const p = await openGame();
  p.game.openSidePage('howToPlay');
  return { p, powerUps: p.game.config.game.powerUps };
}
const canvases = (html: string) => html.split('<canvas').length - 1;

test('How to play lists every power-up the game has, with its effects and its icon', async () => {
  const { p, powerUps } = await howToPlay();
  assert.equal(powerUps.kinds.length, 5);
  for (const k of powerUps.kinds) {
    assert.ok(p.text('how-to-play').includes(k.name), k.name);
    assert.ok(p.text('how-to-play').includes(plain(powerUpEffect(k))), k.name);
    assert.ok(p.html('id="how-to-play"').includes(`data-emblem="${emblemOf(k)}"`), k.name);
  }
});

test('How to play shows a little fight with each hazard', async () => {
  const { p } = await howToPlay();
  assert.equal(canvases(p.html('id="how-to-play"')), 2);
});

test('How to play shows no fight with a hazard that this game does not have', async () => {
  const { p } = await howToPlay();
  delete p.game.config.game.centralBody.solarFlares;
  p.game.render();
  assert.equal(canvases(p.html('data-hazard="flare"')), 0);
  assert.equal(canvases(p.html('data-hazard="jets"')), 1);
});

test('How to play leaves out a power-up that never comes', async () => {
  const { p, powerUps } = await howToPlay();
  powerUps.kinds[0].weight = 0;
  p.game.render();
  assert.ok(!p.text('how-to-play').includes(powerUps.kinds[0].name));
});

test('How to play says so when power-ups are turned off, and lists none', async () => {
  const { p, powerUps } = await howToPlay();
  powerUps.enabled = false;
  p.game.render();
  assert.ok(!p.text('how-to-play').includes(powerUps.kinds[1].name));
  p.assertSays('how-to-play', 'have them turned off');
});

test('How to play opens on the basics from the duel menu', async () => {
  const { p } = await howToPlay();
  assert.equal(p.game.howTab, 'basics');
  p.assertSays('how-to-play', 'Energy', 'Gravity');
  p.assertNeverSays('how-to-play', 'Lead an ark ship', 'balance score');
});

for (const mode of ['melee', 'gauntlet', 'campaign'] as const) {
  test(`How to play opens on the modes from the ${mode} menu`, async () => {
    const p = await openGame();
    p.game.setMode(mode);
    p.game.openSidePage('howToPlay');
    assert.equal(p.game.howTab, 'modes');
  });
}

test('How to play opens on the basics over a paused gauntlet fight', async () => {
  const p = await openGame();
  p.game.setMode('gauntlet');
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  p.game.openSidePage('howToPlay');
  assert.equal(p.game.howTab, 'basics');
});

/** The Modes tab of How to play. */
async function modes() {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.openSidePage('howToPlay');
  return p;
}

test("the modes tab explains a melee's sides", async () => {
  (await modes()).assertSays('how-to-play', 'Melee', 'Sides', 'a duel', 'free for all, in two teams', 'PvE');
});

test('the modes tab says what each goal of two teams is', async () => {
  (await modes()).assertSays('how-to-play', 'first team to tow', 'transport', 'falling wreck');
});

test('the modes tab promises two teams nothing else to fight for if there is nothing', async () => {
  const p = await modes(),
    { missions } = p.game.config;
  missions.list = missions.list.filter((m) => m.playedBy !== 'teams');
  p.game.render();
  p.assertNeverSays('how-to-play', 'something else instead');
});

test('the modes tab does not call an ordinary melee another goal', async () => {
  const p = await modes();
  p.assertNeverSays('how-to-play', goalIntro(p.game.config.missions, LAST_TEAM));
});

test('How to play marks the tab that is up', async () => {
  const p = await modes();
  assert.deepEqual([p.pressed('data-tab="basics"'), p.pressed('data-tab="modes"')], [false, true]);
});

test('the modes tab explains the balance score, the budget and keeping ships', async () => {
  const p = await modes();
  p.assertSays(
    'how-to-play',
    'balance score',
    'budget',
    `${p.game.config.teams.defaultBudget} a player to start with`,
    'larger one',
    'Keep',
    'New',
  );
});

test('the modes tab says how a campaign is won and lost', async () => {
  (await modes()).assertSays(
    'how-to-play',
    'Campaign',
    'Winning',
    'Destroy the Dominion',
    'alarm',
    'Fights',
    'the campaign goes on',
    'only if the flagship, once it hunts you, beats your last ship or finds you with none',
  );
});

test('the modes tab says what lasts from one fight of a campaign to the next', async () => {
  (await modes()).assertSays(
    'how-to-play',
    'Your fleet',
    'Crew lost in a fight stays lost',
    'A destroyed ship is lost',
  );
});

test('the modes tab names the team that attacks, after they are swapped', async () => {
  const p = await modes();
  p.game.seating.setSides('teams');
  p.game.seating.setGoal({ attackers: ORANGE_TEAM });
  p.game.render();
  p.assertSays('how-to-play', 'Blue team brings 5 transports through');
});
