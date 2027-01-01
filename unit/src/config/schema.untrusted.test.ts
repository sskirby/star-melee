// Nothing smuggles HTML or other things in from outside (imported tweaks, an online host's tweaks), and the reports
// of what is wrong leave out what was typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeProblems, withoutTyped } from '../../../src/config/schema.ts';
import { parseTweaks, exportTweaks, checkTweakFiles } from '../../../src/config/tweaks.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { assertRefused, fsRead, GAME, load, TALON, XSS } from './schema.set-up.ts';
import { loadTweaked } from './tweaks.set-up.ts';

for (const [what, files, told] of [
  [
    "a setting the game doesn't know",
    { 'config/teams.json': { typedName: 1 } },
    'config/teams.json: (name) is not a setting the game knows',
  ],
  [
    'one of those further in',
    { 'config/game.json': { arena: { typedName: 1 } } },
    'config/game.json: arena.(name) is not a setting the game knows',
  ],
  [
    'one whose name begins as another does',
    { 'config/game.json': { arena: { a: 1 } } },
    'config/game.json: arena.(name) is not a setting the game knows',
  ],
  [
    'a key that does not exist',
    { 'config/controls.json': { pause: 'typedKey' } },
    'config/controls.json: pause is (typed text), which is not the name of a key',
  ],
  [
    'an id that there is not',
    { 'config/campaign.json': { raids: { by: 'typed", id' } } },
    'config/campaign.json: raids.by is (typed text), which is not a place with moves and guards, so no raiders come',
  ],
  [
    'a name',
    {
      'config/gauntlet.json': {
        upgrades: [{ id: 'nothing', name: 'typed ("name")', icon: 'M0 0', description: '', limit: 1 }],
      },
    },
    'config/gauntlet.json: upgrades[0] ((typed text)) does nothing, so it is never offered: it needs multiply or fit',
  ],
  [
    'a setting within something with a name of its own',
    { 'config/sound.json': { sounds: { typedName: { typedField: 1 } } } },
    'config/sound.json: sounds.(name).(name) is not a setting the game knows',
  ],
  [
    "missions of the player's own",
    {
      'config/missions.json': {
        list: [
          ...fsRead('config/missions.json').list,
          { ...fsRead('config/missions.json').list[0], id: 'typedMission' },
        ],
      },
      'config/gauntlet.json': { missions: [{ ...fsRead('config/gauntlet.json').missions[0], id: 'typo' }] },
    },
    'config/gauntlet.json: missions[0].id ((typed text)) is not a mission, so a plain fight comes in its place: one of (typed text)',
  ],
] as const) {
  test(`reports of ${what} leave out what was typed`, () => {
    assert.equal(describeProblems(loadTweaked(files as never).problems.map(withoutTyped)), told);
  });
}

for (const [files, says] of [
  [{ [TALON]: { score: XSS } }, 'talon_interceptor.json: score must be a number'],
  [{ [TALON]: { energy: { max: XSS } } }, 'energy.max must be a number'],
  [{ 'config/game.json': { arena: { width: XSS } } }, 'arena.width must be a number'],
  [{ 'config/teams.json': { maxBudget: XSS } }, 'maxBudget must be a whole number'],
] as [TweakFiles, string][]) {
  test(`a number field cannot become a string of HTML: ${says}`, () => assertRefused(files, says));
}

test('a new ship file is checked too', () => {
  const index = fsRead('config/ships/index.json');
  const ship = { ...fsRead(TALON), id: 'evil', crew: XSS };
  assertRefused(
    { 'config/ships/index.json': { ships: [...index.ships, 'evil'] }, 'config/ships/evil.json': ship },
    'evil.json: crew must be a number',
  );
  assertRefused(
    {
      'config/ships/evil.json': { ...ship, crew: 5, primary: { ...ship.primary, damage: XSS } },
      'config/ships/index.json': { ships: ['evil'] },
    },
    'primary.damage must be a number',
  );
});

test('colors lose their transparency, which the 3D scene cannot draw, wherever they are', () => {
  const { game, ships } = load({
    [GAME]: {
      render: { playerColors: ['#4fd1ff80', '#f75c'] },
      powerUps: { kinds: [{ name: '#beef', weight: 1, color: '#ff0000ff', shieldSeconds: 3 }] },
    },
    [TALON]: { model: { color: '#12345678' }, primary: { color: '#abcd' } },
  });
  assert.deepEqual(game.render.playerColors, ['#4fd1ff', '#f75']);
  assert.deepEqual(
    game.powerUps.kinds.map(({ name, color }) => [name, color]),
    [['#beef', '#ff0000']],
    'only colors',
  );
  const talon = ships.find((s) => s.id === 'talon_interceptor')!;
  assert.deepEqual([talon.model.color, talon.primary!.color], ['#123456', '#abc']);
});

test('colors must be #hex', () => {
  assertRefused(
    { 'config/game.json': { render: { playerColors: ['red;background:url(x)', '#fff'] } } },
    'playerColors[0] must be a color',
  );
  assertRefused({ [TALON]: { model: { color: '"><script>' } } }, 'model.color must be a color');
});

test('ship ids are plain words', () => {
  assertRefused(
    { 'config/ships/index.json': { ships: ['talon_interceptor', '../evil'] } },
    'ships[1] must be a ship id',
    'evil',
  );
  assertRefused(
    { 'config/ships/index.json': { ships: ['x" onmouseover="alert(1)'] } },
    'ships[0] must be a ship id made of letters, digits',
  );
});

test('key codes are plain words', () => {
  assertRefused({ 'config/controls.json': { pause: XSS } }, 'controls.json: pause must be a key code');
});

test('free text stays allowed (it is escaped when shown)', () => {
  const config = load({ [TALON]: { name: XSS } });
  assert.equal(config.ships.find((s) => s.id === 'talon_interceptor')?.name, XSS);
});

for (const [what, check, says] of [
  ['a file outside config/', () => checkTweakFiles({ 'config/../index.html': {} }), /Unexpected file/],
  ['a file of the code', () => checkTweakFiles({ 'src/app/main.ts': {} }), /Unexpected file/],
  ['a number for a file', () => checkTweakFiles({ 'config/game.json': 5 }), /must be an object/],
  ['a list for the files', () => checkTweakFiles([]), /must be an object/],
  [
    'more than a browser should keep',
    () => checkTweakFiles({ 'config/game.json': { pad: 'x'.repeat(600 * 1024) } }),
    /too big/,
  ],
  [
    'a word for a file in an export',
    () => parseTweaks(JSON.stringify(exportTweaks({ 'config/game.json': 'nope' }))),
    /must be an object/,
  ],
] as const) {
  test(`imported and online tweaks cannot have ${what}`, () => assert.throws(check, says));
}
