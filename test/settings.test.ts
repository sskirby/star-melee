// The Settings page: what it sets, and that it is remembered. (Its layout, and clicks on it: e2e/settings.spec.ts. What is drawn: test/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { roasts } from '../src/roast.ts';
import { adoptSettings, setSetting, settings } from '../src/settings.ts';

/** The buttons of a setting that are pressed. */
const pressed = (p: BareGame, label: string): string[] => [...p.html(`aria-label="${label}"`).matchAll(/<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g)].map(([, word]) => word);

test('the page opens from the menu and from a pause, and Esc or Enter goes back to where it was', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('settings');
  assert.deepEqual([p.shows('settings'), p.shows('menu'), p.shows('btn-settings')], [true, false, true]);
  assert.match(p.text('announcer'), /Settings\./);
  assert.ok(p.buttons('settings').includes('Back to the menu (Esc)'));
  const { ship } = game.picks[0];
  p.press('KeyS');
  assert.equal(game.picks[0].ship, ship, 'no key reaches the menu behind it');
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('menu')], [false, true]);
  game.startMatch({ seed: 1 });
  game.openSidePage('settings');
  assert.equal(game.sidePage, null, 'not over a fight that goes on');
  p.press('Escape');
  for (const back of ['Escape', 'Enter']) {
    game.openSidePage('settings');
    assert.deepEqual([p.shows('settings'), p.shows('pause')], [true, false]);
    p.press(back);
    assert.deepEqual([p.shows('settings'), p.shows('pause'), game.state], [false, true, 'paused'], back);
  }
  assert.doesNotMatch(p.text('pause'), /Camera shake/, 'which has moved there');
});

test('F10 does what the gear does: it opens the page from every screen that has one, and closes it', async () => {
  const p = await openGame(), { game } = p;
  assert.match(p.html('id="btn-settings"'), /title="Settings \(F10\)"/);
  const toggles = (screen: string) => {
    assert.ok(p.shows('btn-settings'), screen);
    assert.ok(p.down('F10').defaultPrevented, 'the browser does nothing with it');
    p.up('F10');
    p.tick();
    assert.deepEqual([game.sidePage, p.shows('settings')], ['settings', true], screen);
    p.press('F10');
    assert.deepEqual([game.sidePage, p.shows(screen)], [null, true], screen);
  };
  toggles('menu');
  for (const page of ['howToPlay', 'keys'] as const) {
    game.openSidePage(page);
    p.press('F10');
    assert.equal(game.sidePage, 'settings', `from ${page}`);
  }
  p.press('F10');
  game.lobby.open();
  toggles('online');
  game.leaveOnline();
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  p.press('F10');
  assert.deepEqual([p.shows('btn-settings'), game.sidePage, game.state], [false, null, 'playing'], 'not in a fight');
  p.press('Escape');
  toggles('pause');
  assert.equal(game.state, 'paused');
  p.press('Escape');
  game.startsIn = 0; // (past the countdown)
  game.world!.damageShip(game.world!.ships[0], 999, 0, 0);
  p.tickUntil(() => game.state === 'over', 300);
  toggles('over');
  game.showMenu();
  game.setOverlay('tweaks');
  p.press('F10');
  assert.equal(game.sidePage, null, 'nor over the config editor');
});

test('the settings can have another key, and go without one that a player flies with or that does something else', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('keys');
  game.askForKey({ use: 'settings' });
  p.press('KeyO');
  assert.equal(p.text('key-note'), 'Settings: now O.');
  game.openSidePage(null);
  p.press('F10');
  assert.equal(game.sidePage, null);
  p.press('KeyO');
  assert.equal(game.sidePage, 'settings');
  const [one, ...others] = game.config.controls.players;
  for (const other of [{ mute: 'KeyO' }, { players: [{ ...one, primary: 'KeyO' }, ...others] }]) {
    const with2 = await openGame({ saved: { 'kirbyMelee.settings': JSON.stringify({ keyLayout: 'custom', customKeys: { settings: 'KeyO', ...other } }) } });
    assert.equal(with2.game.settingsKey, undefined);
    with2.press('KeyO');
    assert.equal(with2.game.sidePage, null);
    assert.match(with2.html('id="btn-settings"'), /title="Settings"/);
  }
});

test('Shift+F10 and Alt+F10 stay the browser\'s, as does an F10 that an input method takes, unless a player flies with F10', async () => {
  const p = await openGame(), { game } = p;
  for (const held of ['ShiftLeft', 'AltLeft']) {
    p.down(held);
    assert.ok(!p.down('F10').defaultPrevented, held);
    for (const code of ['F10', held]) p.up(code);
  }
  for (const typing of [{ isComposing: true }, { keyCode: 229 }]) assert.ok(!p.page.window.send('keydown', { code: 'F10', ...typing }).defaultPrevented);
  p.tick();
  assert.equal(game.sidePage, null);
  const [one, ...others] = game.config.controls.players;
  const flown = await openGame({ saved: { 'kirbyMelee.settings': JSON.stringify({ keyLayout: 'custom', customKeys: { pause: 'F9', players: [{ ...one, thrust: 'ShiftLeft', primary: 'F10' }, ...others] } }) } });
  flown.game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  for (const code of ['ShiftLeft', 'F10']) flown.down(code);
  assert.ok(flown.game.keys.player(0).primary);
  flown.press('F9');
  assert.equal(flown.game.state, 'paused', 'another function key works while Shift thrusts');
});

test('what a key or a button is held for does not happen behind the settings', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  game.startMatch({ seed: 1 });
  p.tickUntil(() => { const s = game.world!.ships[0]; if (game.state === 'playing') game.world!.damageShip(s, 999, s.x, s.y); return game.state === 'between'; }, 600);
  p.down('Escape');
  p.tick(20);
  assert.equal(game.hold?.action, 'leave');
  p.press('F10');
  p.tick(90);
  assert.deepEqual([game.sidePage, game.state, game.hold], ['settings', 'between', null]);
});

test('the gear names no key that the screen uses for something else', async () => {
  const p = await openGame(), { game } = p, controls = game.config.controls;
  const title = () => /title="(Settings[^"]*)"/.exec(p.html('id="btn-settings"'))?.[1];
  controls.settings = 'KeyN';
  assert.equal(game.practice.stepKeys.next, undefined);
  controls.settings = 'ArrowLeft';
  assert.ok(!('left' in game.steering.at(-1)!), 'nor does it move a highlight');
  controls.settings = 'KeyH';
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  game.startsIn = 0; // (past the countdown)
  const { world } = game;
  world!.damageShip(world!.ships[0], 999, 0, 0);
  p.tickUntil(() => game.state === 'over', 300);
  assert.equal(title(), 'Settings (H)');
  game.watchReplay();
  p.tickUntil(() => p.shows('replay'), 300);
  assert.equal(title(), 'Settings');
  const map = await openGame();
  map.game.config.controls.settings = 'Space';
  map.game.setMode('campaign');
  assert.equal(map.game.settingsKey, 'Space');
  map.game.startMatch();
  assert.ok(map.game.campaign.run && map.game.choosing);
  assert.equal(map.game.settingsKey, undefined, 'which acts on the campaign\'s map');
  const touch = await openGame({ touch: true });
  assert.match(touch.html('id="btn-settings"'), /title="Settings"/, 'nor one on a touch screen');
});

test('a switch shows what is set, and the next visit has it', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('settings');
  const all = ['Camera shake', 'Detail', 'Show frame rate', 'Crew and energy around ships', 'Rings showing gravity', 'Arrow out of deep gravity', 'Jokes about crashes'];
  assert.deepEqual(all.map((label) => pressed(p, label)), [['On'], ['Auto'], ['Off'], ['On'], ['On'], ['On'], ['On']]);
  assert.equal(p.shows('fps'), false);
  for (const key of ['cameraShake', 'shipGauges', 'gravityRings', 'wayOut', 'roasts'] as const) game.changeSetting(key, false);
  game.changeSetting('frameRate', true);
  game.changeSetting('detail', 'high');
  const now = [['Off'], ['High'], ['On'], ['Off'], ['Off'], ['Off'], ['Off']];
  assert.deepEqual(all.map((label) => pressed(p, label)), now);
  assert.equal(p.shows('fps'), true);
  const next = await openGame({ saved: p.page.localStorage.all(), touch: true });
  next.game.openSidePage('settings');
  assert.deepEqual(all.map((label) => pressed(next, label)), now);
  assert.equal(next.game.renderer.lowPower, false, 'high, on a phone too');
});

test('Save battery is a detail of its own, drawn as low and kept for the next visit', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('settings');
  game.changeSetting('detail', 'battery');
  assert.deepEqual([pressed(p, 'Detail'), game.renderer.lowPower], [['Save battery'], true]);
  p.assertSays('settings', 'Detail', '30 fps, less sharp');
  const next = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(next.game.renderer.lowPower, true);
  assert.equal(settings().detail, 'battery');
});

test('the camera shake picked before there was a Settings page still counts, and nonsense does not', async () => {
  await openGame({ saved: { 'kirbyMelee.cameraShake': 'off' } });
  assert.equal(settings().cameraShake, false);
  setSetting('cameraShake', true);
  assert.equal(settings().cameraShake, true);
  await openGame({ saved: { 'kirbyMelee.settings': '{"detail":"ultra","roasts":"no","wayOut":false}' } });
  assert.deepEqual([settings().detail, settings().roasts, settings().wayOut], ['auto', true, false]);
  await openGame({ saved: { 'kirbyMelee.settings': '{' } });
  assert.equal(settings().roasts, true);
});

test('the address can ask for a detail and the frame rate for one visit, until the player sets them', async () => {
  const p = await openGame({ query: '?quality=low&fps', saved: { 'kirbyMelee.settings': '{"detail":"high"}' } });
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['low', true, true]);
  p.game.changeSetting('roasts', false);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { detail: 'high', roasts: false }, 'it is not saved');
  p.game.changeSetting('detail', 'high');
  p.game.changeSetting('frameRate', false);
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['high', false, false]);
});

test('what old tweaks had set is taken over, but for what the player has set since', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"wayOut":true}' } });
  adoptSettings({ wayOut: false, roasts: false });
  assert.deepEqual([settings().wayOut, settings().roasts], [true, false]);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { roasts: false, wayOut: true });
});

test('no joke is told to a player who wants none', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
  game.startsIn = 0; // (past the countdown)
  const w = game.world!, [s] = w.ships;
  w.damageShip(s, 999, s.x, s.y, { what: 'centralBody', speed: 9999 });
  p.tickUntil(() => game.state === 'over', 300);
  const [joke] = roasts(w, game.config.game.roasts), told = () => p.text('announcer').includes(joke);
  assert.equal(told(), true);
  game.changeSetting('roasts', false);
  assert.equal(told(), false);
});

test('a setting changed here leaves alone what another tab has saved since', async () => {
  const p = await openGame();
  p.page.localStorage.setItem('kirbyMelee.settings', '{"detail":"low","roasts":false}');
  p.game.changeSetting('frameRate', true);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { detail: 'low', roasts: false, frameRate: true });
  p.page.localStorage.setItem('kirbyMelee.settings', '{"frameRate":false}');
  p.game.changeSetting('wayOut', false);
  assert.equal(settings().frameRate, false, 'nor is an older choice of this one put back');
});

test('what can\'t be saved still counts until the page closes', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"roasts":true}' } });
  p.page.localStorage.setItem = () => { throw new Error('full'); };
  p.game.changeSetting('roasts', false);
  p.game.changeSetting('wayOut', false);
  assert.deepEqual([settings().roasts, settings().wayOut], [false, false]);
});

test('the frame rate shows over a fight and beside its switch, and not over a menu', async () => {
  const p = await openGame({ query: '?fps' }), { game } = p;
  assert.equal(p.shows('fps'), false, 'menu');
  game.openSidePage('settings');
  assert.equal(p.shows('fps'), true, 'settings');
  game.openSidePage(null);
  game.startMatch({ seed: 1 });
  assert.equal(p.shows('fps'), true, 'fight');
  game.togglePause();
  assert.equal(p.shows('fps'), false, 'pause');
});

test('the gear is on every screen but a fight and the config editor', async () => {
  const p = await openGame(), { game } = p, gear = () => p.shows('btn-settings');
  assert.equal(gear(), true, 'menu');
  game.lobby.open();
  assert.equal(gear(), true, 'online dialog');
  game.openSidePage('settings');
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('online')], [false, true], 'Esc closes only the page');
  game.leaveOnline();
  game.startMatch({ seed: 1 });
  assert.equal(gear(), false, 'fight');
  p.press('Escape');
  assert.equal(gear(), true, 'pause');
  p.press('Escape');
  p.destroy(0);
  assert.deepEqual([game.overlay, gear()], ['over', true]);
  game.openSidePage('settings');
  p.press('Enter');
  assert.deepEqual([p.shows('settings'), p.shows('over'), game.state], [false, true, 'over'], 'no rematch');
  game.setOverlay('tweaks');
  assert.equal(gear(), false, 'config editor');
});

test('the countdown between two duels waits for someone at the settings', async () => {
  const p = await openGame(), { game } = p, [a, b] = game.config.ships.map((s) => s.id);
  game.startMatch({ teams: [[a, b], [a, b]], humans: [true, true], seed: 1 });
  p.destroy(0);
  assert.equal(game.state, 'between');
  game.openSidePage('settings');
  for (let i = 0; i < 60 * (game.config.teams.intermissionSeconds + 2); i++) game.tick(1 / 60);
  assert.deepEqual([game.state, p.shows('settings')], ['between', true]);
  p.press('Escape');
  p.tickUntil(() => game.state === 'playing', 60 * (game.config.teams.intermissionSeconds + 1));
});

test('a replay stands still behind the settings', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 1 });
  for (let i = 0; i < 120; i++) game.tick(1 / 60);
  p.destroy(0);
  game.watchReplay();
  p.tickUntil(() => game.overlay === 'replay', 600);
  for (let i = 0; i < 10; i++) game.tick(1 / 60);
  assert.equal(p.shows('btn-settings'), true);
  game.openSidePage('settings');
  const at = game.replay!.position;
  for (let i = 0; i < 60; i++) game.tick(1 / 60);
  assert.equal(game.replay!.position, at);
  p.press('Escape');
  for (let i = 0; i < 10; i++) game.tick(1 / 60);
  assert.deepEqual([game.overlay, game.replay!.position > at], ['replay', true], 'Esc does not end it');
});
