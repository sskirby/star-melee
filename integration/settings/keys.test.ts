// The Keys page: picking a layout, changing one key, and what keys are called. (Clicks on it, and that it fits: e2e/settings/keys.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, savedKeys, type BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { controlsFor } from '../../src/settings/key-layouts.ts';
import { keyLabel } from '../../src/settings/key-letters.ts';
import { setSetting, settings, saveSettings } from '../../src/settings/settings.ts';
import type { ControlsConfig } from '../../src/config/types.ts';
import { checkKeys } from '../../src/config/key-names.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

const { boardFor } = await import('../../src/ui/keys-ui.tsx'); // (once bare-game.ts can read it)

const controls = readJson('config/controls.json') as ControlsConfig;
const [one, two] = controls.players;

/** The game with its Keys page up. */
async function keysPage(options: Parameters<typeof openGame>[0] = {}): Promise<BareGame> {
  const p = await openGame(options);
  p.game.openSidePage('settings');
  p.game.openSidePage('keys');
  return p;
}
const keys = (p: BareGame) => p.game.config.controls;
/** Ask for a new key for this use, and press it. */
function give(p: BareGame, slot: Parameters<BareGame['game']['askForKey']>[0], code: string): string {
  p.game.askForKey(slot);
  p.press(code);
  return p.text('key-note');
}

/** Where this key is on the keyboard: how far along its row, and in which row of the letters. */
function placeOf(code: string): [number, number] {
  const rows = ['QWERTYUIOP', "ASDFGHJKL;'", 'ZXCVBNM,./'],
    sign: Record<string, string> = { Semicolon: ';', Quote: "'" },
    c = sign[code] ?? code.slice(3),
    y = rows.findIndex((r) => r.includes(c));
  return [rows[y].indexOf(c), y];
}

test('both players fly with the left hand and fire with the right, with keys in the same places', () => {
  for (const use of ['thrust', 'down', 'left', 'right', 'primary', 'secondary'] as const) {
    const [x, y] = placeOf(one[use]!);
    assert.deepEqual(placeOf(two[use]!), [x + 6, y], use);
  }
});

/** The Keys page, after the number pad layout was picked on it. */
async function numpad(): Promise<BareGame> {
  const p = await keysPage();
  p.game.pickKeyLayout('numpad');
  return p;
}
/** The menu again, with that layout. */
async function menuWithNumpad(): Promise<BareGame> {
  const p = await numpad();
  p.game.leaveSidePage();
  p.game.leaveSidePage();
  return p;
}
/** The next visit after that. */
async function nextVisit(): Promise<BareGame> {
  return (await numpad()).nextVisit();
}

test('a layout picked on the page counts at once', async () => {
  assert.deepEqual(keys(await numpad()).players, [
    one,
    {
      thrust: 'ArrowUp',
      down: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight',
      primary: 'Numpad1',
      secondary: 'Numpad2',
    },
  ]);
});

test('leaving the keys goes back to the settings', async () => {
  const p = await numpad();
  p.game.leaveSidePage();
  assert.equal(p.game.sidePage, 'settings');
});

test('the picker names the keys of the layout picked', async () => {
  const p = await menuWithNumpad();
  p.assertSays('players', '↑ up, ↓ down · pad 2 human');
});

test('the picker goes by the keys of the layout picked, and no more by the old ones', async () => {
  const p = await menuWithNumpad(),
    { ship } = p.game.picks[1];
  p.press('KeyK');
  assert.equal(p.game.picks[1].ship, ship);
  p.press('ArrowDown');
  assert.notEqual(p.game.picks[1].ship, ship);
});

test('a fight goes by the keys of the layout picked', async () => {
  const p = await menuWithNumpad();
  p.startDuelOfTwo();
  for (const code of ['ArrowLeft', 'Numpad1']) p.down(code);
  assert.deepEqual(p.game.keys.player(1), { thrust: false, left: true, right: false, primary: true, secondary: false });
});

test('the next visit has the layout picked', async () => {
  assert.equal(keys(await nextVisit()).players[1].primary, 'Numpad1');
});

test('picking the first layout again brings its keys back', async () => {
  const p = await nextVisit();
  p.game.pickKeyLayout('any');
  assert.deepEqual(keys(p), controls);
});

/** The game with the layout that keeps the players far apart, and no page up. */
async function farApart(): Promise<BareGame> {
  const p = await keysPage();
  p.game.pickKeyLayout('apart');
  p.game.openSidePage(null);
  return p;
}

test('far apart, player 1 has the back left of the keyboard and player 2 the front right', async () => {
  assert.deepEqual(keys(await farApart()).players, [
    { thrust: 'Digit2', down: 'KeyW', left: 'KeyQ', right: 'KeyE', primary: 'KeyR', secondary: 'KeyT' },
    { thrust: 'KeyL', down: 'Period', left: 'Comma', right: 'Slash', primary: 'ArrowDown', secondary: 'ArrowRight' },
  ]);
});

test('far apart, the shortcuts whose keys the players took have others, and the rest stay', async () => {
  const { pause, mute, mode, replay, ark, retreat, settings: settingsKey } = keys(await farApart());
  assert.deepEqual(
    { pause, mute, mode, replay, ark, retreat, settingsKey },
    { pause: 'Escape', mute: 'KeyM', mode: 'KeyY', replay: 'KeyV', ark: 'KeyA', retreat: 'KeyB', settingsKey: 'F10' },
  );
});

test('far apart, both ships fly and fire at once', async () => {
  const p = await farApart(),
    { game } = p;
  p.startDuelOfTwo();
  for (const code of ['Digit2', 'KeyQ', 'KeyR', 'KeyL', 'Slash', 'ArrowDown']) p.down(code);
  assert.deepEqual(game.keys.player(0), { thrust: true, left: true, right: false, primary: true, secondary: false });
  assert.deepEqual(game.keys.player(1), { thrust: true, left: false, right: true, primary: true, secondary: false });
});

/** Far apart, with the game paused. */
async function pausedApart(): Promise<BareGame> {
  const p = await farApart();
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  return p;
}

test('far apart, the arrow that fires moves no highlight', async () => {
  const p = await pausedApart();
  p.press('ArrowDown');
  assert.equal(p.game.pauseChoice, 0);
});

test('far apart, an arrow that nobody uses still moves the highlight', async () => {
  const p = await pausedApart();
  p.press('Period');
  assert.equal(p.game.pauseChoice, 1);
  p.press('ArrowUp');
  assert.equal(p.game.pauseChoice, 0);
});

test('a layout moves no shortcut onto a key that a mod uses for something else', () => {
  const { mute, mode } = controlsFor({ keyLayout: 'apart', customKeys: null }, { ...controls, mute: 'KeyY' });
  assert.deepEqual([mute, mode], ['KeyY', controls.mode]);
});

test('a layout leaves a shortcut that a mod moved or took away as it is', () => {
  const { mode: _, ...noMode } = controls,
    { mode, ark } = controlsFor({ keyLayout: 'apart', customKeys: null }, { ...noMode, ark: 'KeyZ' });
  assert.deepEqual([mode, ark], [undefined, 'KeyZ']);
});

test("a layout leaves the keys of a mod's third player alone", () => {
  const third = { thrust: 'F1', left: 'F2', right: 'F3', primary: 'F4', secondary: 'F6' };
  assert.deepEqual(
    controlsFor({ keyLayout: 'apart', customKeys: null }, { ...controls, players: [one, two, third] }).players[2],
    third,
  );
});

test("a layout moves no shortcut onto a key that a mod's third player flies with", () => {
  const third = { thrust: 'KeyY', left: 'F2', right: 'F3', primary: 'F4', secondary: 'F6' };
  assert.equal(
    controlsFor({ keyLayout: 'apart', customKeys: null }, { ...controls, players: [one, two, third] }).mode,
    controls.mode,
  );
});

test('far apart, the menu and the result screen go by the moved shortcuts', async () => {
  const { game } = await farApart();
  assert.deepEqual([game.modeKey, game.replayKey], ['KeyY', 'KeyV']);
});

/** The keys that How to play draws a box around. */
const boxed = (p: BareGame): string[] =>
  [...p.html('id="how-to-play"').matchAll(/<b class="[^"]*border[^"]*">([^<]+)</g)].map(([, name]) => name);

test('How to play puts a box around a key that is a sign, so that / is told from the line between two keys', async () => {
  const p = await farApart();
  p.game.openSidePage('howToPlay');
  assert.deepEqual(boxed(p), [',', '/']);
});

test('a key pressed while the page waits for one is the new key', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: PLAYER_1, use: 'primary' }, 'KeyX'), 'Player 1, primary: now X.');
  assert.deepEqual([keys(p).players[0].primary, settings().keyLayout], ['KeyX', 'custom']);
});

test('Enter can be the new key, and does not leave the page', async () => {
  const p = await keysPage();
  give(p, { player: PLAYER_1, use: 'primary' }, 'Enter');
  assert.deepEqual([keys(p).players[0].primary, p.game.sidePage], ['Enter', 'keys']);
});

test('Esc can be the key for pause, and does not leave the page', async () => {
  const p = await keysPage();
  give(p, { use: 'pause' }, 'KeyP');
  assert.equal(give(p, { use: 'pause' }, 'Escape'), 'Pause: now Esc.');
  assert.equal(p.game.sidePage, 'keys');
});

test('the key for sound mutes nothing while it is given to something else', async () => {
  const p = await keysPage(),
    { muted } = p.game.sound;
  give(p, { player: PLAYER_2, use: 'thrust' }, 'KeyM');
  assert.equal(p.game.sound.muted, muted);
});

/** Back on the first layout, after two keys were changed. */
async function backFromCustom() {
  const p = await keysPage();
  give(p, { player: PLAYER_1, use: 'primary' }, 'Enter');
  give(p, { player: PLAYER_2, use: 'thrust' }, 'KeyM');
  p.game.pickKeyLayout('any');
  return p;
}

test('a layout brings back the keys that were changed', async () => {
  assert.deepEqual(keys(await backFromCustom()), controls);
});

test('changed keys are kept while a layout is in use', async () => {
  const p = await backFromCustom();
  p.game.pickKeyLayout('custom');
  assert.deepEqual([keys(p).players[0].primary, keys(p).players[1].thrust], ['Enter', 'KeyM']);
});

test('a key that is taken swaps with the one it replaces', async () => {
  const p = await keysPage();
  assert.equal(
    give(p, { player: PLAYER_2, use: 'primary' }, 'KeyF'),
    'Player 2, primary: now F. Player 1, primary: now ;.',
  );
  assert.deepEqual(
    keys(p).players.map((k) => k.primary),
    ['Semicolon', 'KeyF'],
  );
  give(p, { player: PLAYER_1, use: 'left' }, 'KeyM');
  assert.deepEqual([keys(p).players[0].left, keys(p).mute], ['KeyM', 'KeyA']);
  p.game.changeSetting('letters', 'azerty');
  assert.equal(p.text('key-note'), '', 'it would name keys as they were');
});

test('Esc cancels the wait for a key, and does not leave the page', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: PLAYER_1, use: 'left' }, 'Escape'), '');
  assert.equal(p.game.sidePage, 'keys');
  assert.deepEqual(keys(p), controls);
});

for (const [refused, slot, code, why] of [
  ['Tab', { player: PLAYER_1, use: 'left' }, 'Tab', 'Nothing changed'],
  ["the system's key", { player: PLAYER_1, use: 'left' }, 'MetaLeft', 'Nothing changed'],
  ['Ctrl to fire with', { player: PLAYER_1, use: 'primary' }, 'ControlLeft', "can't have Ctrl"], // or firing while thrusting is Ctrl+W, which closes the tab
  ['Enter for sound', { use: 'mute' }, 'Enter', "can't have Enter"], // which starts the match
  ['Enter to go down', { player: PLAYER_2, use: 'down' }, 'Enter', "can't have Enter"],
  ['a key that flies a ship, for pause', { use: 'pause' }, 'KeyW', 'W is taken (Player 1, thrust)'], // or the ship would thrust with Esc
] as const) {
  test(`${refused} is refused, and nothing changes`, async () => {
    const p = await keysPage(),
      note = give(p, slot, code);
    assert.ok(note.includes(why), note);
    assert.deepEqual(keys(p), controls);
    assert.equal(settings().keyLayout, 'any');
  });
}

test('a page that is left waits for no key', async () => {
  const p = await keysPage();
  p.game.askForKey({ player: PLAYER_1, use: 'left' });
  p.game.openSidePage(null);
  p.press('KeyQ');
  assert.deepEqual(keys(p), controls);
});

/** The Keys page was asked for player 1's key to fire with, and Space is held down since. */
async function holdingSpace() {
  const p = await keysPage(),
    seen: string[] = [];
  p.page.window.addEventListener('keydown', () => seen.push('page')); // as the page's own scrolling
  p.game.askForKey({ player: PLAYER_1, use: 'primary' });
  for (let i = 0; i < 3; i++) assert.ok(p.down('Space').defaultPrevented);
  return Object.assign(p, { seen });
}

test('a key held while the page takes it scrolls and clicks nothing', async () => {
  assert.deepEqual((await holdingSpace()).seen, []);
});

test('a key just taken does not fire before it is let go', async () => {
  const p = await holdingSpace();
  p.game.openSidePage(null);
  p.startDuelOfTwo();
  p.down('Space');
  assert.ok(!p.game.keys.player(0).primary);
  p.up('Space');
  p.down('Space');
  assert.ok(p.game.keys.player(0).primary);
});

const primary = (p: BareGame) => keys(p).players[0].primary;
/** Ask for player 1's key to fire with, and press AltGr as Windows does: with Ctrl. */
function giveAltGr(p: BareGame): void {
  p.game.askForKey({ player: PLAYER_1, use: 'primary' });
  for (const code of ['ControlLeft', 'AltRight']) p.down(code);
  for (const code of ['ControlLeft', 'AltRight']) p.up(code);
}
/** A fight in which player 1 fires with AltGr, and holds it, as player 2 thrusts. Windows says that Ctrl is down too. */
async function firingWithAltGr(): Promise<BareGame> {
  const p = await keysPage();
  giveAltGr(p);
  p.game.openSidePage(null);
  p.startDuelOfTwo();
  for (const code of ['ControlLeft', 'AltRight', 'KeyI']) p.down(code);
  return p;
}
const firesAndThrusts = ({ game }: BareGame) => [game.keys.player(0).primary, game.keys.player(1).thrust];

test('a modifier can be a new key, and is taken as it comes up', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: PLAYER_1, use: 'primary' }, 'ShiftLeft'), 'Player 1, primary: now left Shift.');
});

test('AltGr can be a new key, though Windows presses Ctrl with it', async () => {
  const p = await keysPage();
  giveAltGr(p);
  assert.equal(primary(p), 'AltRight');
});

test('a modifier held as the player looks away is not taken', async () => {
  const p = await keysPage();
  p.game.askForKey({ player: PLAYER_1, use: 'primary' });
  p.down('AltLeft');
  p.blur();
  p.up('AltLeft');
  assert.deepEqual([primary(p), p.game.rebinding?.use], [one.primary, 'primary']);
});

test('with AltGr to fire, both players still fly', async () => {
  assert.deepEqual(firesAndThrusts(await firingWithAltGr()), [true, true]);
});

test('AltGr held on from a screen where it settled something fires no more until let go, and the other player flies', async () => {
  const p = await firingWithAltGr();
  p.up('KeyI');
  p.up('AltRight');
  p.down('AltRight');
  assert.ok(p.game.keys.consumeForScreen('AltRight'));
  p.down('KeyI');
  assert.deepEqual(firesAndThrusts(p), [false, true]);
});

test('AltGr let go fires no more', async () => {
  const p = await firingWithAltGr();
  for (const code of ['ControlLeft', 'AltRight', 'KeyI']) p.up(code);
  assert.ok(!p.game.keys.player(0).primary);
});

test("the browser's shortcuts stay its own while the page waits for a key", async () => {
  const p = await keysPage();
  p.game.askForKey({ player: PLAYER_1, use: 'primary' });
  p.down('ControlLeft');
  assert.ok(!p.down('KeyR').defaultPrevented);
  for (const code of ['KeyR', 'ControlLeft']) p.up(code);
  assert.deepEqual([primary(p), p.game.rebinding?.use], [one.primary, 'primary']);
});

/** The Keys page, waiting for player 1's key to turn left. */
async function asking(): Promise<BareGame> {
  const p = await keysPage();
  p.game.askForKey({ player: PLAYER_1, use: 'left' });
  return p;
}

test('leaving the keys page forgets the key that was asked for', async () => {
  const p = await asking();
  p.game.leaveSidePage();
  p.game.openSidePage('keys');
  assert.equal(p.game.rebinding, null);
});

test('a page closed for a match that goes on takes no key', async () => {
  const p = await asking();
  p.game.sidePage = null; // not by the player, as when the host resumes the match
  p.press('KeyQ');
  assert.deepEqual(keys(p), controls);
});

test('picking a layout forgets the key that was asked for', async () => {
  const p = await asking();
  p.game.pickKeyLayout('numpad');
  assert.equal(p.game.rebinding, null);
});

test('changing the letters does not forget the key that was asked for', async () => {
  const p = await asking();
  p.game.changeSetting('letters', 'azerty');
  p.assertSays('key-note', 'press the new key');
});

test('what replaces earlier custom keys says so, once', async () => {
  const p = await keysPage();
  give(p, { player: PLAYER_1, use: 'primary' }, 'KeyQ');
  p.game.pickKeyLayout('numpad');
  assert.equal(
    give(p, { player: PLAYER_1, use: 'left' }, 'KeyZ'),
    'Player 1, turn left: now Z. These replace your earlier custom keys.',
  );
  give(p, { player: PLAYER_1, use: 'left' }, 'KeyX');
  p.assertNeverSays('key-note', 'replace');
});

/** Keys saved without one to go down with for player 1, who is then given the key for sound. */
async function soundTaken() {
  const { down: _, ...noDown } = one;
  const p = await openGame({ saved: savedKeys({ players: [noDown, two] }) });
  p.game.openSidePage('keys');
  assert.equal(give(p, { player: PLAYER_1, use: 'down' }, 'KeyM'), 'Player 1, menu down: now M. Sound: now none.');
  return p;
}

test('a use whose key is taken, with none to swap, stays without', async () => {
  assert.equal(keys(await soundTaken()).mute, undefined);
});

test('a use without a key is still without at the next visit', async () => {
  const p = await soundTaken();
  assert.equal(keys(await p.nextVisit()).mute, undefined);
});

test('keys that another tab saves come along with the next change here, all of them', async () => {
  const p = await keysPage(),
    { game } = p;
  saveSettings({ keyLayout: 'numpad' });
  game.changeSetting('jokes', false);
  assert.deepEqual([settings().keyLayout, keys(p).players[1].primary], ['numpad', 'Numpad1']);
  saveSettings({ keyLayout: 'any', customKeys: { pause: 'KeyP' } });
  game.pickKeyLayout('custom');
  assert.equal(keys(p).pause, 'KeyP', 'not written over');
});

test('the letters printed on the keyboard are remembered', async () => {
  const p = await keysPage();
  p.game.changeSetting('letters', 'azerty');
  await p.nextVisit();
  assert.equal(settings().letters, 'azerty');
});

/** Whether the settings, opened now, have the way to the keys. */
function settingsOfferKeys(p: BareGame): boolean {
  p.game.openSidePage('settings');
  return p.buttons('settings').includes('Change keys');
}

test('Settings leads to the keys, except on a phone without a keyboard', async () => {
  const laptop = await openGame();
  laptop.game.touchUi = true; // its screen was touched
  assert.ok(settingsOfferKeys(laptop));
  const phone = await openGame({ touch: true });
  assert.ok(!settingsOfferKeys(phone));
  phone.press('KeyW');
  assert.ok(settingsOfferKeys(phone));
});

test('the arrows move the highlight of a screen that has one, but for those with another use', async () => {
  const p = await openGame(),
    { game } = p;
  game.startMatch({ seed: 1 });
  p.press('Escape');
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 1);
  p.press('KeyI');
  assert.equal(game.pauseChoice, 0);
  game.openSidePage('keys');
  give(p, { player: PLAYER_1, use: 'primary' }, 'ArrowDown');
  game.openSidePage(null);
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 0);
  p.press('KeyS');
  p.press('ArrowUp');
  assert.equal(game.pauseChoice, 0, 'the other arrows still do');
  assert.ok(p.down('ArrowLeft').defaultPrevented, 'and the browser scrolls with none of them');
});

/** Whether each of these keys is on the keyboard that is drawn while player 1 fires with `primary`. No key is on it twice. */
function drawnKeys(primary: string, ...codes: string[]): boolean[] {
  const drawn = boardFor({ players: [{ ...one, primary }, two] }).map(([code]) => code);
  assert.equal(new Set(drawn).size, drawn.length);
  return codes.map((c) => drawn.includes(c));
}

test('the drawn keyboard has the keys in use: a number pad, a bigger one or a European one if need be', () => {
  assert.deepEqual(drawnKeys('KeyF', 'Fn', 'Home', 'Numpad1', 'IntlBackslash'), [true, false, false, false]);
  assert.deepEqual(drawnKeys('Home', 'Fn', 'Home', 'Numpad1'), [false, true, false]);
  assert.deepEqual(drawnKeys('Numpad0', 'Home', 'Numpad1'), [true, true]);
  assert.deepEqual(drawnKeys('IntlBackslash', 'ShiftLeft', 'IntlBackslash'), [true, true]);
});

test('saved keys that make no sense are left out', async () => {
  for (const bad of [
    null,
    7,
    {},
    { players: [one] },
    { players: [one, { ...two, thrust: 'Up' }] },
    { players: [one, null] },
    { mute: 7 },
  ])
    assert.equal(checkKeys(bad), null, JSON.stringify(bad));
  const { down: _, ...noDown } = one;
  assert.deepEqual(checkKeys({ players: [noDown, two], junk: 1 }), { players: [noDown, two] });
  const p = await openGame({ saved: { 'starMelee.settings': '{"keyLayout":"custom","letters":"dvorak"}' } });
  assert.deepEqual([settings().keyLayout, settings().letters], ['any', 'auto']);
  assert.deepEqual(keys(p), controls);
});

const names = () =>
  [
    'KeyW',
    'KeyA',
    'Semicolon',
    'Quote',
    'Digit1',
    'ArrowUp',
    'Numpad1',
    'NumpadAdd',
    'ShiftLeft',
    'PageUp',
    'Escape',
  ].map(keyLabel);
/** What is called the same whatever the letters are. */
const OTHERS = ['1', '↑', 'pad 1', 'pad +', 'left Shift', 'Page Up', 'Esc'];
for (const [letters, called] of [
  ['auto', ['W', 'A', ';', "'"]],
  ['azerty', ['Z', 'Q', 'M', 'Ù']],
] as const) {
  test(`keys are called what is printed on them, with the letters "${letters}"`, async () => {
    await openGame();
    if (letters !== 'auto') setSetting('letters', letters);
    assert.deepEqual(names(), [...called, ...OTHERS]);
  });
}

test("a German keyboard's keys are called by their letters", async () => {
  await openGame();
  setSetting('letters', 'qwertz');
  assert.deepEqual([...names().slice(0, 4), keyLabel('KeyY'), keyLabel('Minus')], ['W', 'A', 'Ö', 'Ä', 'Z', 'ß']);
});

/** A browser that says itself what is printed on some keys, as Chrome and Edge do. */
async function saysItself(): Promise<BareGame> {
  const p = await openGame({ printed: { KeyW: 'z', IntlBackslash: '<', Semicolon: 'm', Digit1: '&' } });
  await new Promise(setImmediate);
  return p;
}

test('keys are called what the browser says is printed on them', async () => {
  const p = await saysItself();
  assert.deepEqual(
    [keyLabel('KeyW'), keyLabel('KeyA'), keyLabel('Semicolon'), keyLabel('Digit1'), keyLabel('IntlBackslash')],
    ['Z', 'A', 'M', '1', '<'],
  );
  p.assertSays('players', 'Pick: Z up');
});

test('the letters that the player picks count over what the browser says', async () => {
  await saysItself();
  setSetting('letters', 'qwerty');
  assert.equal(keyLabel('KeyW'), 'W');
});
