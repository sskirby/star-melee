// The config editor on its page: the text box, its marks, buttons and keys, one trip through each thing it does, and
// what the page says when the game can't start. What is drafted, checked and saved is tested in unit/src/editor/config-edits.test.ts.
import {
  test,
  expect,
  frames,
  hold,
  noPixels,
  openGame,
  waitForGame,
  editorText,
  setEditorText,
  savedTweaks,
  TWEAKS_KEY,
  toEditor,
} from '../support/fixtures.ts';
import { holdBack } from '../support/fakes/held-download.ts';
import { noWebGl } from '../support/fakes/no-webgl.ts';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../../src/config/config.ts';
import { CONFIG_VERSION } from '../../src/config/migrations.ts';
import { readShipped } from '../../src/config/shipped-config.ts';
import { exportTweaks } from '../../src/config/tweaks.ts';
import type { Page } from '@playwright/test';

const TALON = 'config/ships/talon_interceptor.json';
const SHIPS = loadConfig(readShipped).ships;

// Each Save & reload starts the game again (planet textures, ship models), which takes
// several seconds on CI's software GL; some tests here reload three times.
test.setTimeout(150_000);

async function openEditor(page: Page, path?: string) {
  await toEditor(page);
  await expect(page.locator('#tweaks')).toBeVisible();
  if (path) await selectFile(page, path);
}

async function selectFile(page: Page, path: string) {
  await page.locator(`#tweaks .files button[title^="${path}"]`).click();
  await expect(page.locator('#tweaks .path')).toHaveText(path);
}

const shipCfg = (page: Page, id: string) => page.evaluate((i) => window.starMelee.shipById(i), id);

/** Change the text in the editor, as if pasted over all there is. */
const editText = async (page: Page, edit: (text: string) => string) =>
  setEditorText(page, edit(await editorText(page)));
const withCrew = (text: string, crew: number) => text.replace(/"crew": \d+/, `"crew": ${crew}`);
const scrolled = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.scrollTop);

/** From every page load: these tweaks are saved in the browser. */
const savedBeforeLoad = (page: Page, files: object) =>
  page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    TWEAKS_KEY,
    JSON.stringify(exportTweaks(files as Parameters<typeof exportTweaks>[0])),
  ] as const);

/** This text as a file of JSON, as a file input takes it. */
const jsonFile = (text: string, name = 'tweaks.json') => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(text),
});
/** A file of tweaks. */
const tweaksFile = (files: object, { name = 'tweaks.json', configVersion = CONFIG_VERSION } = {}) =>
  jsonFile(JSON.stringify({ format: 'star-melee-tweaks', version: 1, configVersion, files }), name);
/** Choose this file in the editor's Import. */
const importFile = (page: Page, file: ReturnType<typeof jsonFile>) => page.setInputFiles('#tweaks .import-file', file);

async function saveAndReload(page: Page) {
  await Promise.all([page.waitForEvent('load'), page.click('#tweaks .btn-save')]);
  await waitForGame(page);
}

test('the first time, the editor is fetched: Close goes back to the settings meanwhile', async ({ page }) => {
  const come = await holdBack(page, '**/assets/editor-*.js');
  await openGame(page);
  await toEditor(page);
  await expect(page.locator('#tweaks-loading')).toContainText('Loading the tweaks editor');
  await page.click('#tweaks-loading button');
  await page.click('#btn-tweaks');
  come();
  await expect(page.locator('#tweaks .path')).toHaveText('config/game.json');
  await expect(page.locator('#tweaks-loading')).toHaveCount(0);
});

test('a saved edit changes the game, survives a reload and is highlighted', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await editText(page, (text) => withCrew(text, 77));
  // Unsaved: blue in the gutter and on the ruler, pencil on the file.
  await expect(page.locator('#tweaks .numbers .unsaved')).toHaveCount(1);
  await expect(page.locator('#tweaks .ruler .marks .unsaved')).toHaveCount(1);
  await expect(page.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toBeVisible();

  await saveAndReload(page);
  expect((await shipCfg(page, 'talon_interceptor'))?.crew).toBe(77);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 77 } });
  await expect(page.locator('#btn-settings')).toHaveAccessibleName('Settings, tweaks are on');

  // Saved: yellow, with a count on the file and the default on hover.
  await openEditor(page, TALON);
  await expect(page.locator(`#tweaks .files button.tweaked[title^="${TALON}"] .count`)).toHaveText('1');
  const line = page.locator('#tweaks .numbers .tweak');
  await expect(line).toHaveCount(1);
  await expect(page.locator('#tweaks .ruler .marks .tweak')).toHaveCount(1);
  await line.hover();
  const tip = page.locator('#tweaks .tip');
  await expect(tip).toContainText('"crew": 12');
  // It goes when the text scrolls, and when the mouse does.
  await page.locator('#tweaks .cm-scroller').evaluate((t) => {
    t.scrollTop = 2; /* the mouse is still on the same line */
  });
  await expect(tip).toBeHidden();
  await page.locator('#tweaks .path').hover();
  await line.hover();
  await expect(tip).toBeVisible();
  await page.locator('#tweaks .path').hover();
  await expect(tip).toBeHidden();
});

/** Put the change of the crew back, and type a space right after, in the same go. */
const putTheCrewBackAndType = (page: Page) =>
  page.evaluate(() => {
    const { text } = window.starMelee.editor!,
      { view } = text;
    text.restore([...text.marks.values()].find((m) => m.hunk?.old[0].includes('crew'))!.hunk!);
    view.dispatch({ ...view.state.replaceSelection(' '), userEvent: 'input.type' });
  });

test('one change can be put back without touching the others', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30, thrust: 999 } } });
  await openEditor(page, TALON);
  const crewLine = page.locator('#tweaks .numbers .tweak', { has: page.locator('.undo') }).filter({ hasText: /./ });
  await expect(crewLine).toHaveCount(2);
  const first = crewLine.first();
  await first.hover();
  await first.locator('.undo').click();
  expect(await editorText(page)).toMatch(/"crew": 12,/);
  expect(await editorText(page)).toMatch(/"thrust": 999,/);
  // Undo brings it back.
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toMatch(/"crew": 30,/);
  // It is an edit of its own: what is typed right after it is undone without it.
  await putTheCrewBackAndType(page);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toMatch(/"crew": 12,/);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toMatch(/"crew": 30,/);
  await first.hover();
  await first.locator('.undo').click();
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { thrust: 999 } });
});

test('restore default and reset all', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 }, 'config/game.json': { arena: { width: 3000 } } } });
  await openEditor(page, TALON);
  await expect(page.locator('#tweaks .btn-default')).toHaveText('Restore default');
  await page.click('#tweaks .btn-default');
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ 'config/game.json': { arena: { width: 3000 } } });

  await openEditor(page);
  const reset = page.locator('#tweaks .btn-reset');
  await page.evaluate(() => window.starMelee.setRendering(false)); // (or each step below draws a frame)
  await reset.dblclick();
  await expect(reset).toHaveText('Reset all tweaks (hold)');
  // By the keyboard, let go too soon: the editor keeps its keys from the game, but not that one.
  await reset.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await frames(page, 90);
  expect(await savedTweaks(page)).not.toBeNull();
  await Promise.all([page.waitForEvent('load'), hold(page, reset)]);
  await waitForGame(page);
  expect(await savedTweaks(page)).toBeNull();
  expect(await page.evaluate(() => window.starMelee.config.game.arena.width)).toBe(4800);
});

test('copy a ship into a new one that can be picked', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const id = page.locator('#tweaks .new-id');
  await id.fill('not an id');
  await page.click('#tweaks .btn-copy');
  await expect(id, 'kept, to be mended').toHaveValue('not an id');
  await id.fill('my_talon');
  await page.click('#tweaks .btn-copy');
  await expect(id).toHaveValue('');
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/my_talon.json');
  await saveAndReload(page);
  expect((await shipCfg(page, 'my_talon'))?.name).toBe('Talon Interceptor II');
  await expect(page.locator('#players .ships li[data-id="my_talon"]').first()).toBeVisible();
  // The new ship can be removed again.
  await openEditor(page, 'config/ships/my_talon.json');
  await expect(page.locator('#tweaks .btn-default')).toHaveText('Delete ship');
  await page.click('#tweaks .btn-default');
  await saveAndReload(page);
  expect(await shipCfg(page, 'my_talon')).toBeUndefined();
});

test('the ruler jumps to a change far down the file', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/sound.json': { masterVolume: 0.3 } } });
  await openEditor(page, 'config/sound.json');
  const lines = (await editorText(page)).split('\n');
  const far = lines.length - 20;
  lines[far] += ' ';
  await setEditorText(page, lines.join('\n'));
  const textScrolled = () => scrolled(page, '#tweaks .cm-scroller');
  expect(await textScrolled()).toBe(0);
  await page.locator('#tweaks .ruler .marks .unsaved').last().click({ force: true });
  await expect.poll(textScrolled).toBeGreaterThan(1000);
  // Its number is next to it.
  await expect(page.locator('#tweaks .numbers .unsaved')).toHaveText(`↺${far + 1}`);
  await expect(page.locator('#tweaks .numbers .unsaved')).toBeInViewport();
});

test('export, then import into a fresh browser', async ({ page, browser }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 55 } } });
  await openEditor(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#tweaks .btn-export')]);
  const exported = await readFile(await download.path(), 'utf8');
  expect(JSON.parse(exported)).toMatchObject({
    format: 'star-melee-tweaks',
    configVersion: CONFIG_VERSION,
    files: { [TALON]: { crew: 55 } },
  });

  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await openGame(other);
  await toEditor(other);
  await Promise.all([other.waitForEvent('load'), importFile(other, jsonFile(exported))]);
  await waitForGame(other);
  expect((await shipCfg(other, 'talon_interceptor'))?.crew).toBe(55);
  await ctx.close();
});

test('a tweak that breaks startup offers a way out', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { type: 'bogus' } } }, wait: false });
  await expect(page.locator('#fatal')).toBeVisible();
  await expect(page.locator('#fatal pre')).toHaveText(/primary\.type must be .*, not "bogus"/);
  await Promise.all([page.waitForEvent('load'), page.click('#btn-fatal-notweaks')]);
  await waitForGame(page);
  expect(page.url()).toContain('notweaks');
  await expect(page.locator('#btn-settings')).toHaveAccessibleName('Settings');

  await page.goto('/');
  await expect(page.locator('#fatal')).toBeVisible();
  await Promise.all([page.waitForEvent('load'), page.click('#btn-fatal-reset')]);
  await waitForGame(page);
  expect(await savedTweaks(page)).toBeNull();
});

/** As for an online host, whose page doesn't reload as it saves. */
const saveWithoutAReload = (page: Page) =>
  page.evaluate(() => {
    Object.assign(window.starMelee.editor!.edits, { live: true, apply: () => '' });
  });

test('Save anyway is there while it is offered, and pressing it leaves the keyboard in the editor', async ({
  page,
}) => {
  const status = page.locator('#tweaks').getByRole('status'),
    anyway = page.locator('#tweaks .btn-anyway');
  await openGame(page);
  await openEditor(page, 'config/teams.json');
  await expect(anyway).toBeHidden();
  const wrong = (await editorText(page)).replace('"budgetStep"', '"budgetStop"');
  await setEditorText(page, wrong);
  await page.click('#tweaks .btn-save');
  await expect(status, 'read out by a screen reader').toHaveText(/budgetStop is not a setting the game knows/);
  await expect(anyway).toBeVisible();
  await setEditorText(page, wrong.replace('"drawSlack": 2', '"drawSlack": 3'));
  await expect(anyway).toBeHidden();
  await page.click('#tweaks .btn-save');
  await expect(anyway).toBeVisible();
  await saveWithoutAReload(page);
  await anyway.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText(/^Saved\./);
  await expect(page.locator('#tweaks .btn-save')).toBeFocused();
  expect(await savedTweaks(page)).toEqual({ 'config/teams.json': { budgetStop: 5, drawSlack: 3 } });
});

test('a mistake in the config that the game can live with is noted in the console, for whoever edits the files', async ({
  page,
}) => {
  const noted = page.waitForEvent('console', (m) => m.type() === 'warning' && m.text().includes('budgetStop'));
  await openGame(page, { tweaks: { 'config/teams.json': { budgetStop: 5 } } });
  await noted;
});

test('an error after the menu is up offers a way out in its place, which the keyboard can press', async ({ page }) => {
  // boot() waits for a frame with the menu showing, then starts the game: make that throw, the first time the page loads.
  await page.addInitScript(() => {
    if (location.search.includes('notweaks')) return;
    window.requestAnimationFrame = () => {
      throw new Error('startup test error');
    };
  });
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText('startup test error');
  await expect(page.locator('#menu')).toHaveCount(0);
  // The menu's game hears of a touch and would draw itself again, but its UI is gone. (An error here fails the test.)
  await page.locator('#fatal').dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(page.locator('#fatal')).toBeVisible();
  await page.locator('#btn-fatal-notweaks').focus();
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await waitForGame(page);
  expect(page.url()).toContain('notweaks');
});

test.describe('an error in a frame', () => {
  test.use({ allowedErrors: /first frame test error/ });

  test('says the game stopped and offers a way out', async ({ page }) => {
    // Not with openGame, which stops the loop before its first frame.
    await savedBeforeLoad(page, { 'config/game.json': { render: { starCount: 100 } } });
    await page.addInitScript(() => {
      WebGL2RenderingContext.prototype.clear = () => {
        throw new Error('first frame test error');
      };
    });
    await page.goto('/');
    await expect(page.locator('#fatal')).toContainText('The game stopped', { timeout: 30_000 });
    await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
  });
});

test.describe('an error in a later frame', () => {
  test.use({ allowedErrors: /later test error/ });

  /** Let the loop run, without drawing, into a step that throws. */
  const breakLoop = (page: Page) =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.world!.step = () => {
        throw new Error('later test error');
      };
      k.setManual(false);
    });

  test('waits for the config editor to close, whose keys still work', async ({ page }) => {
    await openGame(page);
    await openEditor(page, TALON);
    await breakLoop(page);
    await page.waitForFunction(() => window.starMelee.stoppedBehindEditor); // (after several frames)
    await expect(page.locator('#fatal')).toHaveCount(0);
    await page.locator('#tweaks .cm-content').press('Escape');
    await expect(page.locator('#tweaks')).toBeHidden();
    await expect(page.locator('#fatal')).toContainText('later test error');
  });

  test("does not blame a guest's own tweaks while it plays with the host's", async ({ page }) => {
    await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
    await page.evaluate(() => {
      const k = window.starMelee;
      k.useGameConfig({ ...k.ownConfig, game: structuredClone(k.ownConfig.game) });
      k.startDemo();
    });
    await breakLoop(page);
    await expect(page.locator('#fatal')).toContainText('later test error');
    await expect(page.locator('#fatal button')).toHaveText(['Reload']);
  });
});

test('a config with only one render quality draws with that one', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { quality: { high: null } } } } });
  expect(await page.evaluate(() => window.starMelee.renderer.gl.getPixelRatio())).toBe(1);
});

test('an error in drawing the menu shows the way out, not a blank page', async ({ page }) => {
  // The menu names Player 1's keys with String.slice: make that throw. React keeps such errors to itself unless told otherwise.
  await page.addInitScript(() => {
    const slice = String.prototype.slice;
    String.prototype.slice = function (this: string, ...args: Parameters<typeof slice>) {
      if (String(this) === 'KeyW') throw new Error('drawing test error');
      return slice.apply(this, args);
    } as typeof slice;
  });
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText('drawing test error');
  await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
});

test('a message says what an update of old saved tweaks had to drop', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { cooldown: 3 }, thurst: 3 } } }); // (saved as version 1)
  await expect(page.locator('#toast')).toContainText(/cooldown/i);
  await expect(page.locator('#toast')).toContainText('thurst is not a setting'); // what is wrong with the rest is said too
});

test('a browser without WebGL is told so, and its tweaks are not blamed', async ({ page }) => {
  await noWebGl(page);
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/can't show 3D graphics.*hardware acceleration.*another browser/);
  await expect(page.locator('#fatal button')).toHaveText(['Reload']);
});

test('a browser that blocks saved data still starts the game, and saving tweaks says why it cannot', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });
  });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await openEditor(page, TALON);
  const edited = withCrew(await editorText(page), 30);
  await setEditorText(page, edited);
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/block saved data/);
  expect(await editorText(page)).toBe(edited);
  await expect(page.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toBeVisible(); // still there to save
});

/** Press Ctrl+S on what has the focus, and keep the page as it is. Returns whether the browser would go on to save the page. */
const pressCtrlSWithoutAReload = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.editor!.edits.reload = () => {};
    const e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    return document.activeElement!.dispatchEvent(e);
  });

test('Ctrl+S saves, also after picking another file', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, withCrew(await editorText(page), 30));
  // Picking a file draws the list again, with the button that was clicked.
  await selectFile(page, 'config/teams.json');
  await expect(page.locator('#tweaks .files button.sel')).toBeFocused();
  const browserSaves = await pressCtrlSWithoutAReload(page);
  expect(browserSaves, "the browser's own Save dialog").toBe(false);
  await expect.poll(() => savedTweaks(page)).toEqual({ [TALON]: { crew: 30 } });
});

test('the keyboard gets out of the text box both ways, and Tab still indents in it', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const box = page.getByRole('textbox', { name: `Text of ${TALON}` }),
    text = await editorText(page);
  await box.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  expect(await editorText(page)).toBe(`  ${text}`);
  // Back to the buttons before it...
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#tweaks .btn-default')).toBeFocused();
  // ...and through it to those after, leaving the text alone.
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  await page.keyboard.press('Control');
  await page.keyboard.press('Tab');
  await expect(page.locator('#tweaks .new-id')).toBeFocused();
  expect(await editorText(page)).toBe(`  ${text}`);
  // Someone who came by keyboard and moves the cursor is there to edit.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  expect(await editorText(page)).toBe(`    ${text}`);
  // So is someone who clicks in it.
  await page.keyboard.press('Shift+Tab');
  await box.click();
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
});

test('a long list of mistakes fits a short window, and leaves the text and the buttons in reach', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openGame(page);
  await openEditor(page, 'config/teams.json');
  await editText(page, (text) => text.replace(/"(\w+)":/g, '"wrong$1":')); // (every setting misnamed)
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .btn-anyway')).toBeInViewport({ ratio: 0.95 });
  const box = async (sel: string) => (await page.locator(`#tweaks ${sel}`).boundingBox())!;
  const status = await box('.status'),
    button = await box('.btn-anyway'),
    footer = await box('footer');
  expect(status.height).toBeGreaterThanOrEqual(80);
  expect(status.y + status.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height).toBeLessThanOrEqual(footer.y);
  expect(await page.locator('#tweaks .status').evaluate((e) => getComputedStyle(e).overflowY)).toBe('auto');
  expect((await box('.code')).height).toBeGreaterThanOrEqual(100);
  // Any other message comes into view too.
  await page.locator('#tweaks .path').scrollIntoViewIfNeeded();
  await setEditorText(page, '{');
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .status')).toHaveText(/not valid JSON/);
  await expect(page.locator('#tweaks .status')).toBeInViewport({ ratio: 0.95 });
  // Another file starts at its top, and good news doesn't scroll it away.
  await selectFile(page, TALON);
  await page.click('#tweaks .btn-default');
  await expect(page.locator('#tweaks .status')).toHaveText(/Back to the default/);
  expect(await scrolled(page, '#tweaks .file')).toBe(0);
});

test('Ctrl+F searches the text, and Esc closes the search before the editor', async ({ page }) => {
  await openGame(page);
  await openEditor(page, 'config/sound.json');
  await page.locator('#tweaks .cm-content').click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('masterVolume');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tweaks .cm-searchMatch-selected')).toHaveText('masterVolume');
  await page.keyboard.press('Escape');
  await expect(page.locator('#tweaks .cm-search')).toHaveCount(0);
  await expect(page.locator('#tweaks')).toBeVisible();
  // Tab indents again, whatever it did in the search. (The match is selected: its line is indented.)
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(page.locator('#tweaks .cm-content')).toBeFocused();
  expect(await editorText(page)).toContain('\n    "masterVolume": ');
  await page.keyboard.press('Escape');
  await expect(page.locator('#tweaks')).toBeHidden();
});

test('the search opens from anywhere in the editor, fits a short window, and leaves the keyboard in the editor when it goes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openGame(page);
  await openEditor(page, TALON);
  await setEditorText(page, '{ broken');
  await selectFile(page, 'config/teams.json');
  await expect(page.locator('#tweaks .cm-content')).toHaveCSS('tab-size', '2');
  for (const from of ['the list of files', 'beside everything', 'the editor as it opens']) {
    if (from === 'beside everything') await page.locator('#tweaks header .sub').click();
    if (from === 'the editor as it opens') {
      await page.click('#tweaks .btn-close');
      await page.click('#btn-tweaks');
    }
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.locator('#tweaks .cm-search'), from).toBeVisible();
    if (from !== 'the editor as it opens') {
      await page.keyboard.press('Escape');
      await expect(page.locator('#tweaks .cm-search')).toHaveCount(0);
    }
  }
  await page.keyboard.type('budget');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tweaks .cm-searchMatch-selected')).toBeInViewport();
  expect((await page.locator('#tweaks .cm-scroller').boundingBox())!.height).toBeGreaterThan(75);
  // A click beside things leaves the page keys to what was clicked: they scroll the column.
  await page.keyboard.press('Escape');
  const column = page.locator('#tweaks .file');
  await column.evaluate((e) => {
    e.scrollTop = 0;
  });
  await page.locator('#tweaks .path').click();
  await page.keyboard.press('PageDown');
  await expect.poll(() => scrolled(page, '#tweaks .file')).toBeGreaterThan(0);
  await page.keyboard.press('ControlOrMeta+f');
  // Saving goes to the file that is broken, without the search.
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.locator('#tweaks .path')).toHaveText(TALON);
  await expect(page.locator('#tweaks .cm-content')).toBeFocused();
});

/** Go to the fifth line, and show the file's text again: where the cursor was before, and is after. */
const showTheFileAgain = (page: Page) =>
  page.evaluate(() => {
    const e = window.starMelee.editor!;
    e.text.goToLine(5);
    const at = e.text.cursor;
    e.showFile();
    return [at, e.text.cursor];
  });

test('Undo takes back Restore default, but not the opening of a file', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
  await openEditor(page, TALON);
  const tweaked = await editorText(page),
    undo = async () => {
      await page.locator('#tweaks .cm-content').click();
      await page.keyboard.press('ControlOrMeta+z');
    };
  await undo();
  expect(await editorText(page)).toBe(tweaked);
  await page.keyboard.press('Control+Home');
  await page.keyboard.type(' '); // (just before, but an edit of its own)
  await page.click('#tweaks .btn-default');
  await expect.poll(() => editorText(page)).toContain('"crew": 12,');
  await undo();
  expect(await editorText(page)).toBe(` ${tweaked}`);
  await expect(page.locator('#tweaks .numbers .tweak')).toHaveCount(2);
  // The same text shown again (it was saved, say) keeps the cursor, and what can be undone.
  const cursor = await showTheFileAgain(page);
  expect(cursor[1]).toBe(cursor[0]);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await editorText(page)).toBe(tweaked);
});

test('typing in the editor does not drive the menu, and Esc closes it', async ({ page }) => {
  await openGame(page);
  const before = await page.evaluate(() => {
    window.starMelee.setRendering(false);
    return window.starMelee.picks[0].ship;
  });
  await openEditor(page, 'config/game.json');
  await page.locator('#tweaks .cm-content').press('KeyS');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  expect(await page.evaluate(() => window.starMelee.picks[0].ship)).toBe(before);
  await page.locator('#tweaks .cm-content').press('Escape');
  await expect(page.locator('#tweaks')).toBeHidden();
  await expect(page.locator('#settings')).toBeVisible();
});

const XSS = '<img src=x onerror="window.__pwned=1">';

/** The picker names a ship with these words, and has made nothing else of them. */
async function expectShownAsText(page: Page, words: string) {
  await expect(page.locator('#players .ship-card img')).toHaveCount(0);
  await expect(page.locator('#players .ship-card .name').filter({ hasText: words }).first()).toBeAttached();
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
}

test('an imported file with script in it is refused, and text is shown as text', async ({ page }) => {
  await openGame(page);
  await toEditor(page);
  const importEvil = (files: object) => importFile(page, tweaksFile(files, { name: 'evil.json', configVersion: 1 }));
  await importEvil({ [TALON]: { score: XSS } });
  await expect(page.locator('#tweaks .status')).toHaveText(/score must be a number/);
  await importEvil({ 'config/game.json': { render: { playerColors: ['red;}</style><script>', '#fff'] } } });
  await expect(page.locator('#tweaks .status')).toHaveText(/playerColors\[0\] must be a color/);
  expect(await savedTweaks(page)).toBeNull();

  // A name with HTML in it is fine, and shows up literally.
  await Promise.all([
    page.waitForEvent('load'),
    importFile(page, tweaksFile({ [TALON]: { name: XSS } }, { name: 'named.json', configVersion: 1 })),
  ]);
  await waitForGame(page);
  await expectShownAsText(page, XSS);
});

test('a saved tweak with script in a number field does not start the game', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: XSS } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/crew must be a number/);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('the editor explains the field under the cursor', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const help = page.locator('#tweaks .help');
  await page.locator('#tweaks .cm-line', { hasText: '"turnRate"' }).first().locator('.tok-propertyName').click();
  await expect(help.locator('.field')).toHaveText('turnRate');
  await expect(help.locator('.doc')).toContainText('degrees per second');
});

test('a ship file links to the hull gallery, which shows the saved tweaks', async ({ page, context }) => {
  await noPixels(context);
  await openGame(page, { tweaks: { [TALON]: { name: 'My Talon' } } });
  await openEditor(page, TALON);
  const [gallery] = await Promise.all([context.waitForEvent('page'), page.click('#tweaks .preview')]);
  await expect(gallery.locator('#labels')).toContainText('My Talon', { timeout: 60_000 });
  await expect(gallery.locator('#note')).toHaveText('With your saved config tweaks.');
});

test('the sound file links to the sound board, which plays the recipes', async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, 'config/sound.json');
  const [board] = await Promise.all([context.waitForEvent('page'), page.click('#tweaks .preview')]);
  await board.locator('.card button').first().click();
  await expect(board.locator('.card .stats').first()).toContainText('peak');
  await selectFile(page, 'config/game.json');
  await expect(page.locator('#tweaks .preview')).toBeHidden();
});

/** The hull gallery with one ship alone. */
async function oneHull(page: Page, id: string) {
  await noPixels(page);
  await page.goto(`tools/ship-gallery.html?spin=0&only=${id}`);
  await showsHull(page, id);
}

async function showsHull(page: Page, id: string) {
  await expect(page.locator('#labels')).toContainText(SHIPS.find((s) => s.id === id)!.name, { timeout: 60_000 });
  await expect(page).toHaveURL((url) => url.searchParams.get('only') === id); // (what a reload, or a shared link, shows)
}

const shipAfter = (id: string) => SHIPS[(SHIPS.findIndex((s) => s.id === id) + 1) % SHIPS.length].id;

/** Every ship's name in the hull gallery, with where it stands. */
const hullLabels = (page: Page) =>
  page
    .locator('#labels div')
    .evaluateAll((all) => all.map((l) => ({ name: l.textContent, ...l.getBoundingClientRect().toJSON() })));

// (With saved tweaks, so that the note has a line under the ships; and an address that names a ship that is gone, which shows them all.)
for (const [width, height] of [
  [1024, 650],
  [667, 311],
]) {
  test(`every name in the hull gallery is on screen, above the note, at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await savedBeforeLoad(page, { [TALON]: { crew: 31 } });
    await noPixels(page);
    await page.goto('tools/ship-gallery.html?spin=0&only=gone');
    await expect(page.locator('#labels div').last()).toHaveAttribute('style', /left/, { timeout: 60_000 });
    const floor = (await page.locator('#note').boundingBox())!.y;
    const labels = await hullLabels(page);
    expect(labels.length).toBeGreaterThan(30);
    expect(
      labels.filter((r) => r.left < 0 || r.right > width || r.top < 0 || r.bottom > floor).map((r) => r.name),
    ).toEqual([]);
  });
}

test.describe('the hull gallery on a phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  test('buttons show the next ship and the previous one', async ({ page }) => {
    await oneHull(page, 'talon_interceptor');
    await page.getByRole('button', { name: 'Next ship' }).tap();
    await showsHull(page, shipAfter('talon_interceptor'));
    await page.getByRole('button', { name: 'Previous ship' }).tap();
    await showsHull(page, 'talon_interceptor');
  });
});

test('the right and left keys show the next ship and the previous one in the hull gallery', async ({ page }) => {
  await oneHull(page, 'talon_interceptor');
  await page.keyboard.press('ArrowRight');
  await showsHull(page, shipAfter('talon_interceptor'));
  await page.keyboard.press('ArrowLeft');
  await showsHull(page, 'talon_interceptor');
});

test('the sound board compares with the default only a sound of the game that a tweak changes', async ({ page }) => {
  await savedBeforeLoad(page, {
    'config/sound.json': {
      sounds: { blaster: { volume: 0.2 }, mine_own: { layers: [{ wave: 'sine', freq: 440, duration: 0.1 }] } },
    },
  });
  await page.goto('tools/sound-board.html');
  const compare = (name: string) =>
    page.locator(`.card[data-name="${name}"] button`, { hasText: 'Compare with default' });
  await expect(compare('blaster')).toHaveCount(1);
  await expect(page.locator('.card[data-name="mine_own"]')).toHaveCount(1);
  await expect(compare('mine_own')).toHaveCount(0);
  await expect(compare('railgun')).toHaveCount(0);
});

test('the sound board says when each sound plays', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  await expect(page.locator('.card[data-name="shellThump"] .when')).toHaveText(
    "Fired: the Chrome Raider's Blast Shells.",
  );
});
