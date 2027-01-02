// The Settings page: what it sets, and that it is remembered. (Its layout, and clicks on it: e2e/settings/settings.spec.ts. What is drawn: integration/render/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, savedKeys, type BareGame, paused } from '../support/bare-game.ts';
import { changedSettings, setSetting, settings } from '../../src/settings/settings.ts';
import type { ControlsConfig, TweakFiles } from '../../src/config/types.ts';
import { PLAYER_2 } from '../../src/config/players.ts';
import { rulesetOf } from '../../src/match/ruleset.ts';

/** The buttons of a setting that are pressed. */
const pressed = (p: BareGame, label: string): string[] =>
  [...p.html(`aria-label="${label}"`).matchAll(/<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g)].map(
    ([, word]) => word,
  );

/** The menu with the settings over it. */
async function settingsOverMenu() {
  const p = await openGame();
  p.game.openSidePage('settings');
  return p;
}
/** What the gear's tooltip says. */
const gearTitle = (p: BareGame) => /title="(Settings[^"]*)"/.exec(p.html('id="btn-settings"'))?.[1];

test('the page opens over the menu, and says what it is', async () => {
  const p = await settingsOverMenu();
  assert.deepEqual([p.shows('settings'), p.shows('menu'), p.shows('btn-settings')], [true, false, true]);
  p.assertSays('announcer', 'Settings.');
  assert.ok(p.buttons('settings').includes('Back to the menu (Esc)'));
});

test('no key reaches the menu behind the settings', async () => {
  const p = await settingsOverMenu(),
    { ship } = p.game.picks[0];
  p.press('KeyS');
  assert.equal(p.game.picks[0].ship, ship);
});

test('Esc goes back from the settings to the menu', async () => {
  const p = await settingsOverMenu();
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('menu')], [false, true]);
});

test('the settings do not open over a fight that goes on', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  p.game.openSidePage('settings');
  assert.equal(p.game.sidePage, null);
});

for (const back of ['Escape', 'Enter']) {
  test(`the settings open from a pause, and ${back} goes back to it`, async () => {
    const p = await paused();
    p.game.openSidePage('settings');
    assert.deepEqual([p.shows('settings'), p.shows('pause')], [true, false]);
    p.press(back);
    assert.deepEqual([p.shows('settings'), p.shows('pause'), p.game.state], [false, true, 'paused']);
  });
}

test('the camera shake switch has moved from the pause screen to the settings', async () => {
  const p = await paused();
  p.assertNeverSays('pause', 'Camera shake');
});

test('the gear names F10', async () => {
  assert.equal(gearTitle(await openGame()), 'Settings (F10)');
});

/** F10 opens the settings over this screen, and closes them again. */
function assertToggles(p: BareGame, screen: string): void {
  assert.ok(p.shows('btn-settings'), screen);
  assert.ok(p.down('F10').defaultPrevented, 'the browser does nothing with it');
  p.up('F10');
  p.tick();
  assert.deepEqual([p.game.sidePage, p.shows('settings')], ['settings', true]);
  p.press('F10');
  assert.deepEqual([p.game.sidePage, p.shows(screen)], [null, true]);
}
/** A fight of two players. */
async function inAFight() {
  const p = await openGame();
  p.startDuelOfTwo();
  return p;
}
for (const [screen, there] of [
  ['menu', () => openGame()],
  [
    'online',
    async () => {
      const p = await openGame();
      p.game.lobby.open();
      return p;
    },
  ],
  [
    'pause',
    async () => {
      const p = await inAFight();
      p.press('Escape');
      return p;
    },
  ],
  [
    'over',
    async () => {
      const p = await inAFight();
      p.destroy(0);
      return p;
    },
  ],
] as const) {
  test(`F10 opens and closes the settings on the screen "${screen}"`, async () => {
    const p = await there(),
      { state } = p.game;
    assertToggles(p, screen);
    assert.equal(p.game.state, state);
  });
}

for (const page of ['howToPlay', 'keys'] as const) {
  test(`F10 goes from the page "${page}" to the settings`, async () => {
    const p = await openGame();
    p.game.openSidePage(page);
    p.press('F10');
    assert.equal(p.game.sidePage, 'settings');
  });
}

test('F10 does nothing in a fight, which has no gear', async () => {
  const p = await inAFight();
  p.press('F10');
  assert.deepEqual([p.shows('btn-settings'), p.game.sidePage, p.game.state], [false, null, 'playing']);
});

test('F10 does not open the settings over the config editor', async () => {
  const p = await openGame();
  p.game.setOverlay('tweaks');
  p.press('F10');
  assert.equal(p.game.sidePage, null);
});

test('the settings can have another key than F10', async () => {
  const p = await openGame(),
    { game } = p;
  game.openSidePage('keys');
  game.askForKey({ use: 'settings' });
  p.press('KeyO');
  assert.equal(p.text('key-note'), 'Settings: now O.');
  game.openSidePage(null);
  p.press('F10');
  assert.equal(game.sidePage, null);
  p.press('KeyO');
  assert.equal(game.sidePage, 'settings');
});

for (const [why, taken] of [
  ['does something else', () => ({ mute: 'KeyO' })],
  [
    'a player flies with',
    (players: ControlsConfig['players']) => ({ players: [{ ...players[0], primary: 'KeyO' }, ...players.slice(1)] }),
  ],
] as const) {
  test(`the settings go without a key that ${why}`, async () => {
    const { players } = (await openGame()).game.config.controls;
    const p = await openGame({ saved: savedKeys({ settings: 'KeyO', ...taken(players) }) });
    assert.equal(p.game.settingsKey, undefined);
    p.press('KeyO');
    assert.equal(p.game.sidePage, null);
    assert.equal(gearTitle(p), 'Settings');
  });
}

for (const held of ['ShiftLeft', 'AltLeft']) {
  test(`F10 with ${held} held stays the browser's`, async () => {
    const p = await openGame();
    p.down(held);
    assert.ok(!p.down('F10').defaultPrevented, held);
    for (const code of ['F10', held]) p.up(code);
    p.tick();
    assert.equal(p.game.sidePage, null);
  });
}

test("an F10 that an input method takes stays the browser's", async () => {
  const p = await openGame();
  for (const typing of [{ isComposing: true }, { keyCode: 229 }])
    assert.ok(!p.page.window.send('keydown', { code: 'F10', ...typing }).defaultPrevented);
  p.tick();
  assert.equal(p.game.sidePage, null);
});

/** A fight in which player 1 thrusts with Shift and fires with F10, both held. F9 pauses. */
async function flyingWithF10(): Promise<BareGame> {
  const [one, ...others] = (await openGame()).game.config.controls.players;
  const p = await openGame({
    saved: savedKeys({ pause: 'F9', players: [{ ...one, thrust: 'ShiftLeft', primary: 'F10' }, ...others] }),
  });
  p.startDuelOfTwo();
  for (const code of ['ShiftLeft', 'F10']) p.down(code);
  return p;
}

test('a player who flies with F10 fires with it while Shift is held', async () => {
  assert.ok((await flyingWithF10()).game.keys.player(0).primary);
});

test('so does one whose tweaks give F10 to the settings too', async () => {
  const [one, ...others] = (await openGame()).game.config.controls.players,
    players = [{ ...one, thrust: 'ShiftLeft', primary: 'F10' }, ...others],
    p = await openGame({ tweaks: { 'config/controls.json': { settings: 'F10', players } } });
  p.startDuelOfTwo();
  for (const code of ['ShiftLeft', 'F10']) p.down(code);
  assert.ok(p.game.keys.player(0).primary);
});

test('another function key works while Shift thrusts', async () => {
  const p = await flyingWithF10();
  p.press('F9');
  assert.equal(p.game.state, 'paused');
});

test('what a key or a button is held for does not happen behind the settings', async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  p.destroy(1);
  assert.equal(game.state, 'between');
  p.down('Escape');
  p.tick(20);
  assert.equal(game.hold?.action, 'leave');
  p.press('F10');
  p.tick(90);
  assert.deepEqual([game.sidePage, game.state, game.hold], ['settings', 'between', null]);
});

test('the range steps no ships with a key that opens the settings', async () => {
  const { game } = await openGame();
  game.config.controls.settings = 'KeyN';
  assert.equal(game.practice.stepKeys.next, undefined);
});

test('a key that opens the settings moves no highlight', async () => {
  const { game } = await openGame();
  game.config.controls.settings = 'ArrowLeft';
  assert.ok(!('left' in game.steering.at(-1)!));
});

/** The result of a fight, with H for the settings. */
async function resultWithH() {
  const p = await openGame(),
    { game } = p;
  game.config.controls.settings = 'KeyH';
  p.startDuelOfTwo();
  p.destroy(0);
  return p;
}

test('the gear names its key on a result', async () => {
  assert.equal(gearTitle(await resultWithH()), 'Settings (H)');
});

/** Ask for the replay, and play on until it is on the screen. */
function watchReplay(p: BareGame, most: number): void {
  p.game.rewatch.watch();
  p.tickUntil(() => p.shows('replay'), most);
}

test('the gear names no key on a replay, which uses H itself', async () => {
  const p = await resultWithH();
  watchReplay(p, 300);
  assert.equal(gearTitle(p), 'Settings');
});

test("the settings go without a key that acts on the campaign's map, but only there", async () => {
  const { game } = await openGame();
  game.config.controls.settings = 'Space';
  game.setMode('campaign');
  assert.equal(game.settingsKey, 'Space');
  game.startMatch();
  assert.ok(game.campaign.run && game.choosing);
  assert.equal(game.settingsKey, undefined);
});

test('the gear names no key on a touch screen', async () => {
  assert.equal(gearTitle(await openGame({ touch: true })), 'Settings');
});

const SWITCHES = [
  'Music',
  'Camera shake',
  'Detail',
  'Show frame rate',
  'Crew and energy around ships',
  'Ship markers',
  'Rings showing gravity',
  'Arrow out of deep gravity',
  'Jokes',
  'Highlights afterwards',
];
const switches = (p: BareGame) => SWITCHES.map((label) => pressed(p, label));
const CHANGED = [['Off'], ['Off'], ['High'], ['On'], ['Off'], ['Off'], ['Off'], ['Off'], ['Off'], ['Off']];
/** The settings, after every one of them was changed. */
async function allChanged() {
  const p = await settingsOverMenu(),
    { game } = p;
  for (const key of ['music', 'cameraShake', 'shipGauges', 'gravityRings', 'wayOut', 'jokes', 'highlights'] as const)
    game.changeSetting(key, false);
  game.changeSetting('frameRate', true);
  game.changeSetting('detail', 'high');
  game.changeSetting('shipMarks', 'off');
  return p;
}
/** The settings at the next visit after that, on a phone. */
async function nextVisit() {
  const before = await allChanged();
  const p = await before.nextVisit({ touch: true });
  p.game.openSidePage('settings');
  return p;
}

test('the switches start out as the defaults are', async () => {
  const p = await settingsOverMenu();
  assert.deepEqual(switches(p), [['On'], ['On'], ['Auto'], ['Off'], ['On'], ['Auto'], ['On'], ['On'], ['On'], ['On']]);
  assert.equal(p.shows('fps'), false);
});

for (const [saved, now] of [
  [true, 'On'],
  [false, 'Off'],
  ['on', 'On'],
  ['off', 'Off'],
  ['auto', 'Auto'],
  ['junk', 'Auto'],
] as const) {
  test(`ship markers saved as ${JSON.stringify(saved)} are ${now}`, async () => {
    const p = await openGame({ saved: { 'starMelee.settings': JSON.stringify({ shipMarks: saved }) } });
    p.game.openSidePage('settings');
    assert.deepEqual(pressed(p, 'Ship markers'), [now]);
  });
}

test('a switch shows what is set', async () => {
  const p = await allChanged();
  assert.deepEqual(switches(p), CHANGED);
  assert.equal(p.shows('fps'), true);
});

test('the next visit has what the switches were set to', async () => {
  assert.deepEqual(switches(await nextVisit()), CHANGED);
});

test('high detail that was set by hand counts on a phone too', async () => {
  assert.equal((await nextVisit()).game.renderer.lowPower, false);
});

test('Save battery is a detail of its own, drawn as low and kept for the next visit', async () => {
  const p = await openGame(),
    { game } = p;
  game.openSidePage('settings');
  game.changeSetting('detail', 'battery');
  assert.deepEqual([pressed(p, 'Detail'), game.renderer.lowPower], [['Save battery'], true]);
  p.assertSays('settings', 'Detail', '30 fps, less sharp');
  const next = await p.nextVisit();
  assert.equal(next.game.renderer.lowPower, true);
  assert.equal(settings().detail, 'battery');
});

test('the camera shake picked before there was a Settings page still counts, until it is set here', async () => {
  await openGame({ saved: { 'starMelee.cameraShake': 'off' } });
  assert.equal(settings().cameraShake, false);
  setSetting('cameraShake', true);
  assert.equal(settings().cameraShake, true);
});

test('a saved setting that makes no sense is left as it comes', async () => {
  await openGame({ saved: { 'starMelee.settings': '{"detail":"ultra","jokes":"no","wayOut":false}' } });
  assert.deepEqual([settings().detail, settings().jokes, settings().wayOut], ['auto', true, false]);
});

test("saved settings that can't be read count as none", async () => {
  await openGame({ saved: { 'starMelee.settings': '{' } });
  assert.equal(settings().jokes, true);
});

/** The settings as the browser keeps them. */
const savedSettings = (p: BareGame) => JSON.parse(p.page.localStorage.getItem('starMelee.settings')!);

test('jokes switched off when they were called roasts stay off, until the player switches them on', async () => {
  const p = await openGame({ saved: { 'starMelee.settings': '{"roasts":false}' } });
  assert.equal(settings().jokes, false);
  p.game.changeSetting('jokes', true);
  assert.deepEqual(savedSettings(p), { jokes: true });
});

test('the address can ask for a detail and the frame rate for one visit, until the player sets them', async () => {
  const p = await openGame({ query: '?quality=low&fps', saved: { 'starMelee.settings': '{"detail":"high"}' } });
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['low', true, true]);
  p.game.changeSetting('jokes', false);
  assert.deepEqual(savedSettings(p), { detail: 'high', jokes: false }, 'it is not saved');
  p.game.changeSetting('detail', 'high');
  p.game.changeSetting('frameRate', false);
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['high', false, false]);
});

test('a setting changed here leaves alone what another tab has saved since', async () => {
  const p = await openGame();
  p.page.localStorage.setItem('starMelee.settings', '{"detail":"low","jokes":false}');
  p.game.changeSetting('frameRate', true);
  assert.deepEqual(savedSettings(p), { detail: 'low', jokes: false, frameRate: true });
  p.page.localStorage.setItem('starMelee.settings', '{"frameRate":false}');
  p.game.changeSetting('wayOut', false);
  assert.equal(settings().frameRate, false, 'nor is an older choice of this one put back');
});

/** From here on the browser takes nothing more to keep. */
function fillTheStorage(p: BareGame): void {
  p.page.localStorage.setItem = () => {
    throw new Error('full');
  };
}

test("what can't be saved still counts until the page closes", async () => {
  const p = await openGame({ saved: { 'starMelee.settings': '{"jokes":true}' } });
  fillTheStorage(p);
  p.game.changeSetting('jokes', false);
  p.game.changeSetting('wayOut', false);
  assert.deepEqual([settings().jokes, settings().wayOut], [false, false]);
});

/** A visit whose address asks for the frame rate. */
const withFrameRate = () => openGame({ query: '?fps' });

test('the frame rate does not show over the menu', async () => {
  assert.equal((await withFrameRate()).shows('fps'), false);
});

test('the frame rate shows beside its switch in the settings', async () => {
  const p = await withFrameRate();
  p.game.openSidePage('settings');
  assert.equal(p.shows('fps'), true);
});

test('the frame rate shows over a fight', async () => {
  const p = await withFrameRate();
  p.game.startMatch({ seed: 1 });
  assert.equal(p.shows('fps'), true);
});

test('the frame rate does not show over a pause', async () => {
  const p = await withFrameRate();
  p.game.startMatch({ seed: 1 });
  p.game.togglePause();
  assert.equal(p.shows('fps'), false);
});

test('over a replay the frame rate shows once: not also over the settings, which have their own', async () => {
  const p = await withFrameRate();
  p.game.startMatch({ seed: 1 });
  p.destroy(1);
  watchReplay(p, 600);
  assert.equal(p.all('id="fps"').length, 1, 'replay');
  p.game.openSidePage('settings');
  assert.equal(p.all('id="fps"').length, 1, 'settings');
});

for (const [screen, there, gear] of [
  ['the menu', () => {}, true],
  ['the online dialog', (p: BareGame) => p.game.lobby.open(), true],
  ['a fight', (p: BareGame) => p.game.startMatch({ seed: 1 }), false],
  [
    'the pause screen',
    (p: BareGame) => {
      p.game.startMatch({ seed: 1 });
      p.press('Escape');
    },
    true,
  ],
  ['the config editor', (p: BareGame) => p.game.setOverlay('tweaks'), false],
] as const) {
  test(`${screen} ${gear ? 'has' : 'has not'} the gear`, async () => {
    const p = await openGame();
    there(p);
    assert.equal(p.shows('btn-settings'), gear);
  });
}

/** The result of a fight. */
async function lost() {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  p.destroy(0);
  return p;
}

test('a result has the gear', async () => {
  const p = await lost();
  assert.deepEqual([p.game.overlay, p.shows('btn-settings')], ['over', true]);
});

test('Enter on the settings over a result starts no rematch', async () => {
  const p = await lost();
  p.game.openSidePage('settings');
  p.press('Enter');
  assert.deepEqual([p.shows('settings'), p.shows('over'), p.game.state], [false, true, 'over']);
});

test('Esc closes only the settings over the online dialog', async () => {
  const p = await openGame();
  p.game.lobby.open();
  p.game.openSidePage('settings');
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('online')], [false, true]);
});

test('a replay stands still behind the settings', async () => {
  const p = await openGame(),
    { game } = p;
  game.startMatch({ seed: 1 });
  p.tick(120);
  p.destroy(0);
  game.rewatch.watch();
  p.tickUntil(() => game.overlay === 'replay', 600);
  p.tick(10);
  assert.equal(p.shows('btn-settings'), true);
  game.openSidePage('settings');
  const at = game.rewatch.replay!.position;
  p.tick(60);
  assert.equal(game.rewatch.replay!.position, at);
  p.press('Escape');
  p.tick(10);
  assert.deepEqual([game.overlay, game.rewatch.replay!.position > at], ['replay', true], 'Esc does not end it');
});

// ---------------------------------------------------------------- the way to the tweaks

const TWEAKS = { 'config/game.json': { arena: { width: 4700 } } };
/** What the gear is called, whether it has its wrench, and whether it is gold. */
const gear = (p: BareGame) => {
  const html = p.html('id="btn-settings"');
  return [/aria-label="([^"]*)"/.exec(html)?.[1], html.includes('wrench'), html.includes('text-gold')];
};
const PLAIN = ['Settings', false, false],
  TWEAKED = ['Settings, tweaks are on', true, true];
/** In a room as its guest, with nobody at the other end, who plays with these tweaks. */
function asGuest(p: BareGame, files: TweakFiles) {
  const { game } = p;
  p.goOnline(PLAYER_2);
  game.online!.sameGame.playWith(rulesetOf(structuredClone(game.config), files, 'host'), { changed: false });
  game.render();
}

test('the gear is gold with a wrench while the game is tweaked', async () => {
  assert.deepEqual(gear(await openGame({ tweaks: TWEAKS })), TWEAKED);
});

test('the gear is plain without tweaks', async () => {
  assert.deepEqual(gear(await openGame()), PLAIN);
});

test('the gear is plain while tweaks are off for a visit', async () => {
  const p = await openGame();
  p.game.tweaks = { files: {}, tweaked: 0, tweaksOff: true, saved: 2 }; // as after ?notweaks
  p.game.render();
  assert.deepEqual(gear(p), PLAIN);
});

test("a guest's gear has a wrench while the host's tweaks are played with", async () => {
  const p = await openGame();
  asGuest(p, TWEAKS);
  assert.deepEqual(gear(p), TWEAKED);
});

test("a guest's gear has a wrench while the host has tweaks to nothing but the missions", async () => {
  const p = await openGame();
  asGuest(p, { 'config/missions.json': { wards: {} } });
  assert.deepEqual(gear(p), TWEAKED);
});

test("a guest's own ships and rules, which are not in use, give the gear no wrench", async () => {
  const p = await openGame({ tweaks: TWEAKS });
  asGuest(p, {});
  assert.deepEqual(gear(p), PLAIN);
});

for (const [what, kept] of [
  ['sounds', { 'config/sound.json': { masterVolume: 0.3 } }],
  ['connection settings', { 'config/net.json': { hashCheckSeconds: 3 } }],
] as const)
  test(`a guest's own ${what}, which stay in use, give the gear a wrench`, async () => {
    const p = await openGame({ tweaks: { ...TWEAKS, ...kept } });
    asGuest(p, {});
    assert.deepEqual(gear(p), TWEAKED);
  });

test("the settings tell a guest with tweaks that the ships and rules are the host's", async () => {
  const p = await openGame({ tweaks: TWEAKS });
  asGuest(p, {});
  p.game.openSidePage('settings');
  assert.equal(p.text('tweaks-note'), "The ships and rules are the host's, not your own.");
});

test('the settings say how many files are tweaked', async () => {
  const p = await openGame({ tweaks: TWEAKS });
  p.game.openSidePage('settings');
  assert.equal(p.text('tweaks-note'), '1 file changed.');
});

test('the menu has no button for the config editor', async () => {
  assert.equal((await openGame()).shows('btn-tweaks'), false);
});

test('the settings over the menu have the way to the config editor', async () => {
  assert.equal((await settingsOverMenu()).shows('btn-tweaks'), true);
});

/** The settings over a paused fight of a tweaked game. */
async function pausedWithTweaks() {
  const p = await paused({ tweaks: TWEAKS });
  p.game.openSidePage('settings');
  return p;
}

test('the settings over a pause have no way to the config editor, which would end the fight', async () => {
  const p = await pausedWithTweaks();
  assert.deepEqual([p.shows('settings'), p.shows('btn-tweaks')], [true, false]);
});

test('the settings over a pause say that tweaks are on, and where to change them', async () => {
  assert.equal((await pausedWithTweaks()).text('tweaks-on'), 'Your tweaks are on: change them from the main menu.');
});

test('the settings over the menu, which have the way to the tweaks, do not say where it is', async () => {
  const p = await openGame({ tweaks: { 'config/sound.json': { masterVolume: 0.3 } } });
  p.game.openSidePage('settings');
  p.assertNeverSays('settings', 'Your tweaks are on');
});

test('the settings do not send a guest with sounds of their own to an editor that only the host has', async () => {
  const p = await openGame({ tweaks: { 'config/sound.json': { masterVolume: 0.3 } } });
  asGuest(p, {});
  p.game.setOverlay('over');
  p.game.openSidePage('settings');
  assert.equal(p.text('tweaks-on'), 'Your tweaks are on.');
});

test('closing the config editor goes back to the settings it was opened from', async () => {
  const p = await settingsOverMenu();
  p.game.openEditor();
  p.game.closeEditor();
  assert.deepEqual([p.game.overlay, p.game.sidePage], ['menu', 'settings']);
});

test('of the settings, those that are otherwise than they come are told, by name and value', async () => {
  await openGame();
  assert.deepEqual(changedSettings(), {});
  setSetting('detail', 'low');
  setSetting('jokes', false);
  assert.deepEqual(changedSettings(), { detail: 'low', jokes: false });
});

test("keys of a player's own are told of, but not which", async () => {
  await openGame();
  setSetting('customKeys', {});
  setSetting('keyLayout', 'custom');
  assert.deepEqual(changedSettings(), { keyLayout: 'custom' });
});

test('of the camera shake, only that a player set it themselves otherwise is told', async () => {
  await openGame();
  setSetting('cameraShake', false);
  assert.deepEqual(changedSettings(), { cameraShake: false });
});

/** Which of the pages with models and sounds the settings link to. */
const pagesLinked = (p: BareGame) =>
  ['tools/model-gallery.html', 'tools/sound-board.html'].filter((page) =>
    p.html('id="settings"').includes(`href="${page}"`),
  );

test('the settings over the menu lead to the model gallery and the sound board', async () => {
  assert.deepEqual(pagesLinked(await settingsOverMenu()), ['tools/model-gallery.html', 'tools/sound-board.html']);
});

test('the ways to the models and sounds have a section of their own, apart from what is said of the settings', async () => {
  const p = await settingsOverMenu();
  p.assertSays('settings', 'every player has their own.', 'Models and sounds', 'Model gallery', 'Sound board');
});

test('the settings over a paused fight do not lead to the models and sounds, which would end it', async () => {
  const p = await paused();
  p.game.openSidePage('settings');
  assert.deepEqual(pagesLinked(p), []);
});

test('the settings of someone online do not lead to the models and sounds, which would end the connection', async () => {
  const p = await openGame();
  p.goOnline();
  p.game.openSidePage('settings');
  assert.ok(p.shows('settings'));
  assert.deepEqual(pagesLinked(p), []);
});
