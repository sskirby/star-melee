// The Keys page: picking a layout, changing one key, and what keys are called. (Clicks on it, and that it fits: e2e/keys.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { readJson } from './helpers.ts';
import { checkKeys, controlsFor } from '../src/key-layouts.ts';
import { keyLabel } from '../src/key-letters.ts';
import { saveSettings } from '../src/choices.ts';
import { setSetting, settings } from '../src/settings.ts';
import type { ControlsConfig } from '../src/types.ts';

const controls = await readJson('config/controls.json') as ControlsConfig;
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

test('both players fly with the left hand and fire with the right, with keys in the same places', () => {
  const rows = ['QWERTYUIOP', 'ASDFGHJKL;\'', 'ZXCVBNM,./'], sign: Record<string, string> = { Semicolon: ';', Quote: '\'' };
  const place = (code: string) => { const c = sign[code] ?? code.slice(3), y = rows.findIndex((r) => r.includes(c)); return [rows[y].indexOf(c), y]; };
  for (const use of ['thrust', 'down', 'left', 'right', 'primary', 'secondary'] as const) {
    const [x, y] = place(one[use]!);
    assert.deepEqual(place(two[use]!), [x + 6, y], use);
  }
});

test('a layout counts at once, in the picker and in a fight, and the next visit has it', async () => {
  const p = await keysPage(), { game } = p;
  game.pickKeyLayout('numpad');
  assert.deepEqual(keys(p).players, [one, { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Numpad1', secondary: 'Numpad2' }]);
  game.leaveSidePage();
  assert.equal(game.sidePage, 'settings');
  game.leaveSidePage();
  assert.match(p.text('players'), /↑ up, ↓ down · pad 2 human/);
  const { ship } = game.picks[1];
  p.press('KeyK');
  assert.equal(game.picks[1].ship, ship);
  p.press('ArrowDown');
  assert.notEqual(game.picks[1].ship, ship);
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  for (const code of ['ArrowLeft', 'Numpad1']) p.down(code);
  assert.deepEqual(game.keys.player(1), { thrust: false, left: true, right: false, primary: true, secondary: false });
  const next = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(keys(next).players[1].primary, 'Numpad1');
  next.game.pickKeyLayout('any');
  assert.deepEqual(keys(next), controls);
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
  assert.deepEqual({ pause, mute, mode, replay, ark, retreat, settingsKey }, { pause: 'Escape', mute: 'KeyM', mode: 'KeyY', replay: 'KeyV', ark: 'KeyA', retreat: 'KeyB', settingsKey: 'F10' });
});

test('far apart, both ships fly and fire at once', async () => {
  const p = await farApart(), { game } = p;
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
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
  const { mode: _, ...noMode } = controls, { mode, ark } = controlsFor({ keyLayout: 'apart', customKeys: null }, { ...noMode, ark: 'KeyZ' });
  assert.deepEqual([mode, ark], [undefined, 'KeyZ']);
});

test('a layout leaves the keys of a mod\'s third player alone', () => {
  const third = { thrust: 'F1', left: 'F2', right: 'F3', primary: 'F4', secondary: 'F6' };
  assert.deepEqual(controlsFor({ keyLayout: 'apart', customKeys: null }, { ...controls, players: [one, two, third] }).players[2], third);
});

test('a layout moves no shortcut onto a key that a mod\'s third player flies with', () => {
  const third = { thrust: 'KeyY', left: 'F2', right: 'F3', primary: 'F4', secondary: 'F6' };
  assert.equal(controlsFor({ keyLayout: 'apart', customKeys: null }, { ...controls, players: [one, two, third] }).mode, controls.mode);
});

test('far apart, the menu and the result screen go by the moved shortcuts', async () => {
  const { game } = await farApart();
  assert.deepEqual([game.modeKey, game.replayKey], ['KeyY', 'KeyV']);
});

/** The keys that How to play draws a box around. */
const boxed = (p: BareGame): string[] => [...p.html('id="how-to-play"').matchAll(/<b class="[^"]*border[^"]*">([^<]+)</g)].map(([, name]) => name);

test('How to play puts a box around a key that is a sign, so that / is told from the line between two keys', async () => {
  const p = await farApart();
  p.game.openSidePage('howToPlay');
  assert.deepEqual(boxed(p), [',', '/']);
});

test('a key pressed while the page waits for one is the new key, and does nothing else', async () => {
  const p = await keysPage(), { game } = p, { muted } = game.sound;
  assert.equal(give(p, { player: 0, use: 'primary' }, 'KeyX'), 'Player 1, primary: now X.');
  assert.deepEqual([keys(p).players[0].primary, settings().keyLayout], ['KeyX', 'custom']);
  give(p, { player: 0, use: 'primary' }, 'Enter');
  assert.deepEqual([keys(p).players[0].primary, game.sidePage], ['Enter', 'keys'], 'Enter does not leave the page');
  give(p, { use: 'pause' }, 'KeyP');
  assert.equal(give(p, { use: 'pause' }, 'Escape'), 'Pause: now Esc.');
  assert.equal(game.sidePage, 'keys');
  give(p, { player: 1, use: 'thrust' }, 'KeyM');
  assert.equal(game.sound.muted, muted);
  // The keys it had are back with the layout, and the custom ones are kept.
  game.pickKeyLayout('any');
  assert.deepEqual(keys(p), controls);
  game.pickKeyLayout('custom');
  assert.deepEqual([keys(p).players[0].primary, keys(p).players[1].thrust], ['Enter', 'KeyM']);
});

test('a key that is taken swaps with the one it replaces', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: 1, use: 'primary' }, 'KeyF'), 'Player 2, primary: now F. Player 1, primary: now ;.');
  assert.deepEqual(keys(p).players.map((k) => k.primary), ['Semicolon', 'KeyF']);
  give(p, { player: 0, use: 'left' }, 'KeyM');
  assert.deepEqual([keys(p).players[0].left, keys(p).mute], ['KeyM', 'KeyA']);
  p.game.changeSetting('letters', 'azerty');
  assert.equal(p.text('key-note'), '', 'it would name keys as they were');
});

test('Esc cancels, and a key that would break something is refused', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: 0, use: 'left' }, 'Escape'), '');
  assert.equal(p.game.sidePage, 'keys', 'Esc only cancels');
  assert.match(give(p, { player: 0, use: 'left' }, 'Tab'), /Nothing changed/);
  assert.match(give(p, { player: 0, use: 'left' }, 'MetaLeft'), /Nothing changed/);
  assert.match(give(p, { player: 0, use: 'primary' }, 'ControlLeft'), /can't have Ctrl/, 'or firing while thrusting is Ctrl+W, which closes the tab');
  for (const slot of [{ use: 'mute' }, { player: 1, use: 'down' }] as const) assert.match(give(p, slot, 'Enter'), /can't have Enter/, 'which starts the match');
  assert.match(give(p, { use: 'pause' }, 'KeyW'), /W is taken \(Player 1, thrust\)/, 'or the ship would thrust with Esc');
  assert.deepEqual(keys(p), controls);
  assert.equal(settings().keyLayout, 'any');
  // A page that is left waits for nothing.
  p.game.askForKey({ player: 0, use: 'left' });
  p.game.openSidePage(null);
  p.press('KeyQ');
  assert.deepEqual(keys(p), controls);
});

test('a key is taken once, however long it is held, and scrolls and clicks nothing', async () => {
  const p = await keysPage(), seen: string[] = [];
  p.page.window.addEventListener('keydown', () => seen.push('page')); // as the page's own scrolling
  p.game.askForKey({ player: 0, use: 'primary' });
  for (let i = 0; i < 3; i++) assert.ok(p.down('Space').defaultPrevented);
  assert.deepEqual(seen, []);
  p.game.openSidePage(null);
  p.game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  p.down('Space');
  assert.ok(!p.game.keys.player(0).primary, 'nor does it fire before it is let go');
  p.up('Space');
  p.down('Space');
  assert.ok(p.game.keys.player(0).primary);
});

test('a modifier is taken as it comes up, so AltGr can be, and leaving the page with one takes none', async () => {
  const p = await keysPage(), { game } = p, primary = () => keys(p).players[0].primary;
  assert.equal(give(p, { player: 0, use: 'primary' }, 'ShiftLeft'), 'Player 1, primary: now left Shift.');
  game.askForKey({ player: 0, use: 'primary' });
  for (const code of ['ControlLeft', 'AltRight']) p.down(code); // as Windows does for AltGr
  for (const code of ['ControlLeft', 'AltRight']) p.up(code);
  assert.equal(primary(), 'AltRight');
  game.askForKey({ player: 0, use: 'primary' });
  p.down('AltLeft');
  p.blur();
  p.up('AltLeft');
  assert.deepEqual([primary(), game.rebinding?.use], ['AltRight', 'primary']);
  // Windows says Ctrl is down with AltGr. It still fires, and the other player still flies.
  game.openSidePage(null);
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  for (const code of ['ControlLeft', 'AltRight', 'KeyI']) p.down(code);
  assert.deepEqual([game.keys.player(0).primary, game.keys.player(1).thrust], [true, true]);
  // As well while AltGr is held on from a screen where it settled something.
  p.up('KeyI');
  p.up('AltRight');
  p.down('AltRight');
  assert.ok(game.keys.consumeForScreen('AltRight'));
  p.down('KeyI');
  assert.deepEqual([game.keys.player(0).primary, game.keys.player(1).thrust], [false, true]);
  for (const code of ['ControlLeft', 'AltRight', 'KeyI']) p.up(code);
  assert.ok(!game.keys.player(0).primary);
  p.press('Escape');
  game.openSidePage('keys');
  game.askForKey({ player: 0, use: 'primary' });
  // The browser's shortcuts stay its own.
  p.down('ControlLeft');
  assert.ok(!p.down('KeyR').defaultPrevented);
  for (const code of ['KeyR', 'ControlLeft']) p.up(code);
  assert.deepEqual([primary(), game.rebinding?.use], ['AltRight', 'primary']);
});

test('leaving the page, or picking a layout, forgets the key that was asked for; changing the letters does not', async () => {
  const p = await keysPage(), { game } = p, slot = { player: 0, use: 'left' } as const;
  const ask = () => game.askForKey(slot);
  ask();
  game.leaveSidePage();
  game.openSidePage('keys');
  assert.equal(game.rebinding, null);
  // Not by the player: the match goes on, as when the host resumes it.
  ask();
  game.sidePage = null;
  p.press('KeyQ');
  assert.deepEqual(keys(p), controls);
  game.openSidePage('keys');
  ask();
  game.pickKeyLayout('numpad');
  assert.equal(game.rebinding, null);
  ask();
  game.changeSetting('letters', 'azerty');
  assert.match(p.text('key-note'), /press the new key/);
});

test('what replaces earlier custom keys says so, and a use without a key stays without', async () => {
  const p = await keysPage();
  give(p, { player: 0, use: 'primary' }, 'KeyQ');
  p.game.pickKeyLayout('numpad');
  assert.equal(give(p, { player: 0, use: 'left' }, 'KeyZ'), 'Player 1, turn left: now Z. These replace your earlier custom keys.');
  assert.doesNotMatch(give(p, { player: 0, use: 'left' }, 'KeyX'), /replace/);
  const { down: _, ...noDown } = one;
  const q = await openGame({ saved: { 'kirbyMelee.settings': JSON.stringify({ keyLayout: 'custom', customKeys: { players: [noDown, two] } }) } });
  q.game.openSidePage('keys');
  assert.equal(give(q, { player: 0, use: 'down' }, 'KeyM'), 'Player 1, menu down: now M. Sound: now none.');
  assert.equal(keys(q).mute, undefined);
  assert.equal(keys(await openGame({ saved: q.page.localStorage.all() })).mute, undefined);
});

test('keys that another tab saves come along with the next change here, all of them', async () => {
  const p = await keysPage(), { game } = p;
  saveSettings({ keyLayout: 'numpad' });
  game.changeSetting('roasts', false);
  assert.deepEqual([settings().keyLayout, keys(p).players[1].primary], ['numpad', 'Numpad1']);
  saveSettings({ keyLayout: 'any', customKeys: { pause: 'KeyP' } });
  game.pickKeyLayout('custom');
  assert.equal(keys(p).pause, 'KeyP', 'not written over');
});

test('Settings leads to the keys, except on a phone without a keyboard', async () => {
  const leads = (p: BareGame) => { p.game.openSidePage('settings'); return p.buttons('settings').includes('Change keys'); };
  const laptop = await openGame();
  laptop.game.touchUi = true; // its screen was touched
  assert.ok(leads(laptop));
  const phone = await openGame({ touch: true });
  assert.ok(!leads(phone));
  phone.press('KeyW');
  assert.ok(leads(phone));
});

test('the arrows move the highlight of a screen that has one, but for those with another use', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 1 });
  p.press('Escape');
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 1);
  p.press('KeyI');
  assert.equal(game.pauseChoice, 0);
  game.openSidePage('keys');
  give(p, { player: 0, use: 'primary' }, 'ArrowDown');
  game.openSidePage(null);
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 0);
  p.press('KeyS');
  p.press('ArrowUp');
  assert.equal(game.pauseChoice, 0, 'the other arrows still do');
  assert.ok(p.down('ArrowLeft').defaultPrevented, 'and the browser scrolls with none of them');
});

test('the drawn keyboard has the keys in use: a number pad, a bigger one or a European one if need be', async () => {
  const { boardFor } = await import('../src/keys-ui.tsx');
  const has = (primary: string, ...codes: string[]) => { const drawn = boardFor({ players: [{ ...one, primary }, two] }).map(([code]) => code); assert.equal(new Set(drawn).size, drawn.length); return codes.map((c) => drawn.includes(c)); };
  assert.deepEqual(has('KeyF', 'Fn', 'Home', 'Numpad1', 'IntlBackslash'), [true, false, false, false]);
  assert.deepEqual(has('Home', 'Fn', 'Home', 'Numpad1'), [false, true, false]);
  assert.deepEqual(has('Numpad0', 'Home', 'Numpad1'), [true, true]);
  assert.deepEqual(has('IntlBackslash', 'ShiftLeft', 'IntlBackslash'), [true, true]);
});

test('saved keys that make no sense are left out', async () => {
  for (const bad of [null, 7, {}, { players: [one] }, { players: [one, { ...two, thrust: 'Up' }] }, { players: [one, null] }, { mute: 7 }]) assert.equal(checkKeys(bad), null, JSON.stringify(bad));
  const { down: _, ...noDown } = one;
  assert.deepEqual(checkKeys({ players: [noDown, two], junk: 1 }), { players: [noDown, two] });
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"keyLayout":"custom","letters":"dvorak"}' } });
  assert.deepEqual([settings().keyLayout, settings().letters], ['any', 'auto']);
  assert.deepEqual(keys(p), controls);
});

test('keys are called what is printed on them', async () => {
  await openGame();
  const names = () => ['KeyW', 'KeyA', 'Semicolon', 'Quote', 'Digit1', 'ArrowUp', 'Numpad1', 'NumpadAdd', 'ShiftLeft', 'PageUp', 'Escape'].map(keyLabel);
  const others = ['1', '↑', 'pad 1', 'pad +', 'left Shift', 'Page Up', 'Esc'];
  assert.deepEqual(names(), ['W', 'A', ';', '\'', ...others]);
  setSetting('letters', 'azerty');
  assert.deepEqual(names(), ['Z', 'Q', 'M', 'Ù', ...others]);
  setSetting('letters', 'qwertz');
  assert.deepEqual([...names().slice(0, 4), keyLabel('KeyY'), keyLabel('Minus')], ['W', 'A', 'Ö', 'Ä', 'Z', 'ß']);
  // Chrome and Edge say it themselves.
  const p = await openGame({ printed: { KeyW: 'z', IntlBackslash: '<', Semicolon: 'm', Digit1: '&' } });
  await new Promise(setImmediate);
  assert.deepEqual([keyLabel('KeyW'), keyLabel('KeyA'), keyLabel('Semicolon'), keyLabel('Digit1'), keyLabel('IntlBackslash')], ['Z', 'A', 'M', '1', '<']);
  assert.match(p.text('players'), /Pick: Z up/);
  setSetting('letters', 'qwerty');
  assert.equal(keyLabel('KeyW'), 'W', 'the player knows better');
});
