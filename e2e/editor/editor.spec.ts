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
  pickedShip,
  scrollTo,
  stopDrawing,
  tick,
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
import type { Browser, Locator, Page } from '@playwright/test';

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

/** Do what makes the page load again, and wait for the game on it. */
async function reloadBy(page: Page, act: () => Promise<unknown>) {
  await Promise.all([page.waitForEvent('load'), act()]);
  await waitForGame(page);
}
const saveAndReload = (page: Page) => reloadBy(page, () => page.click('#tweaks .btn-save'));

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

/** Scroll the editor's text so little that the mouse is still on the same line. */
const scrollTextALittle = (page: Page) =>
  page.locator('#tweaks .cm-scroller').evaluate((t) => {
    t.scrollTop = 2;
  });
const moveMouseAway = (page: Page) => page.locator('#tweaks .path').hover();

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
  await scrollTextALittle(page);
  await expect(tip).toBeHidden();
  await moveMouseAway(page);
  await line.hover();
  await expect(tip).toBeVisible();
  await moveMouseAway(page);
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

/** The marks beside the tweaked lines that can be put back. */
const tweakedLines = (page: Page) =>
  page.locator('#tweaks .numbers .tweak', { has: page.locator('.undo') }).filter({ hasText: /./ });
/** Put back the change of this line. */
async function putBack(line: Locator) {
  await line.hover();
  await line.locator('.undo').click();
}
const undoKey = (page: Page) => page.keyboard.press('ControlOrMeta+z');

test('one change can be put back without touching the others', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30, thrust: 999 } } });
  await openEditor(page, TALON);
  const lines = tweakedLines(page);
  await expect(lines).toHaveCount(2);
  const crewLine = lines.first();
  await putBack(crewLine);
  expect(await editorText(page)).toMatch(/"crew": 12,/);
  expect(await editorText(page)).toMatch(/"thrust": 999,/);
  // Undo brings it back.
  await undoKey(page);
  expect(await editorText(page)).toMatch(/"crew": 30,/);
  // It is an edit of its own: what is typed right after it is undone without it.
  await putTheCrewBackAndType(page);
  await undoKey(page);
  expect(await editorText(page)).toMatch(/"crew": 12,/);
  await undoKey(page);
  expect(await editorText(page)).toMatch(/"crew": 30,/);
  await putBack(crewLine);
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ [TALON]: { thrust: 999 } });
});

/** Press Enter on what has the focus, and let go at once. */
async function tapEnter(page: Page) {
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
}
const arenaWidth = (page: Page) => page.evaluate(() => window.starMelee.config.game.arena.width);

test('restore default and reset all', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 }, 'config/game.json': { arena: { width: 3000 } } } });
  await openEditor(page, TALON);
  await expect(page.locator('#tweaks .btn-default')).toHaveText('Restore default');
  await page.click('#tweaks .btn-default');
  await saveAndReload(page);
  expect(await savedTweaks(page)).toEqual({ 'config/game.json': { arena: { width: 3000 } } });

  await openEditor(page);
  const reset = page.locator('#tweaks .btn-reset');
  await stopDrawing(page); // (or each step below draws a frame)
  await reset.dblclick();
  await expect(reset).toHaveText('Reset all tweaks (hold)');
  // By the keyboard, let go too soon: the editor keeps its keys from the game, but not that one.
  await reset.focus();
  await tapEnter(page);
  await frames(page, 90);
  expect(await savedTweaks(page)).not.toBeNull();
  await reloadBy(page, () => hold(page, reset));
  expect(await savedTweaks(page)).toBeNull();
  expect(await arenaWidth(page)).toBe(4800);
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

/** What the editor's Export downloads. */
async function exportedText(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#tweaks .btn-export')]);
  return readFile(await download.path(), 'utf8');
}
/** The game in a browser that has nothing saved, with the editor open. */
async function freshEditor(browser: Browser) {
  const context = await browser.newContext(),
    page = await context.newPage();
  await openGame(page);
  await toEditor(page);
  return page;
}

test('export, then import into a fresh browser', async ({ page, browser }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 55 } } });
  await openEditor(page);
  const exported = await exportedText(page);
  expect(JSON.parse(exported)).toMatchObject({
    format: 'star-melee-tweaks',
    configVersion: CONFIG_VERSION,
    files: { [TALON]: { crew: 55 } },
  });

  const other = await freshEditor(browser);
  await reloadBy(other, () => importFile(other, jsonFile(exported)));
  expect((await shipCfg(other, 'talon_interceptor'))?.crew).toBe(55);
  await other.context().close();
});

test('a tweak that breaks startup offers a way out', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { primary: { type: 'bogus' } } }, wait: false });
  await expect(page.locator('#fatal')).toBeVisible();
  await expect(page.locator('#fatal pre')).toHaveText(/primary\.type must be .*, not "bogus"/);
  await reloadBy(page, () => page.click('#btn-fatal-notweaks'));
  expect(page.url()).toContain('notweaks');
  await expect(page.locator('#btn-settings')).toHaveAccessibleName('Settings');

  await page.goto('/');
  await expect(page.locator('#fatal')).toBeVisible();
  await reloadBy(page, () => page.click('#btn-fatal-reset'));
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

/**
 * On the first load, the game throws as it starts: boot() waits for a frame with the menu showing, then starts the game.
 */
const breakTheStartAfterTheMenu = (page: Page) =>
  page.addInitScript(() => {
    if (location.search.includes('notweaks')) return;
    window.requestAnimationFrame = () => {
      throw new Error('startup test error');
    };
  });

test('an error after the menu is up offers a way out in its place, which the keyboard can press', async ({ page }) => {
  await breakTheStartAfterTheMenu(page);
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText('startup test error');
  await expect(page.locator('#menu')).toHaveCount(0);
  // The menu's game hears of a touch and would draw itself again, but its UI is gone. (An error here fails the test.)
  await page.locator('#fatal').dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(page.locator('#fatal')).toBeVisible();
  await page.locator('#btn-fatal-notweaks').focus();
  await reloadBy(page, () => page.keyboard.press('Enter'));
  expect(page.url()).toContain('notweaks');
});

test.describe('an error in a frame', () => {
  test.use({ allowedErrors: /first frame test error/ });

  const breakDrawing = (page: Page) =>
    page.addInitScript(() => {
      WebGL2RenderingContext.prototype.clear = () => {
        throw new Error('first frame test error');
      };
    });

  test('says the game stopped and offers a way out', async ({ page }) => {
    // Not with openGame, which stops the loop before its first frame.
    await savedBeforeLoad(page, { 'config/game.json': { render: { starCount: 100 } } });
    await breakDrawing(page);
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

  /** The game runs by a copy of its config, as a guest's does by the host's. */
  const playByAnothersConfig = (page: Page) =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.useGameConfig({ ...k.ownConfig, game: structuredClone(k.ownConfig.game) });
      k.startDemo();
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
    await playByAnothersConfig(page);
    await breakLoop(page);
    await expect(page.locator('#fatal')).toContainText('later test error');
    await expect(page.locator('#fatal button')).toHaveText(['Reload']);
  });
});

const pixelRatio = (page: Page) => page.evaluate(() => window.starMelee.renderer.gl.getPixelRatio());

test('a config with only one render quality draws with that one', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { quality: { high: null } } } } });
  expect(await pixelRatio(page)).toBe(1);
});

/** The menu names Player 1's keys with String.slice: that throws. */
const breakDrawingTheMenu = (page: Page) =>
  page.addInitScript(() => {
    const slice = String.prototype.slice;
    String.prototype.slice = function (this: string, ...args: Parameters<typeof slice>) {
      if (String(this) === 'KeyW') throw new Error('drawing test error');
      return slice.apply(this, args);
    } as typeof slice;
  });

test('an error in drawing the menu shows the way out, not a blank page', async ({ page }) => {
  await breakDrawingTheMenu(page); // (React keeps such errors to itself unless told otherwise)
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

const blockSavedData = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get: () => {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });
  });

test('a browser that blocks saved data still starts the game, and saving tweaks says why it cannot', async ({
  page,
}) => {
  await blockSavedData(page);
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

const misnameEverySetting = (page: Page) => editText(page, (text) => text.replace(/"(\w+)":/g, '"wrong$1":'));
/** Where these parts of the editor are, from its top to its bottom. */
async function editorBoxes(page: Page) {
  const box = async (sel: string) => (await page.locator(`#tweaks ${sel}`).boundingBox())!;
  return {
    code: await box('.code'),
    status: await box('.status'),
    button: await box('.btn-anyway'),
    footer: await box('footer'),
  };
}
const statusOverflow = (page: Page) => page.locator('#tweaks .status').evaluate((e) => getComputedStyle(e).overflowY);

test('a long list of mistakes fits a short window, and leaves the text and the buttons in reach', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openGame(page);
  await openEditor(page, 'config/teams.json');
  await misnameEverySetting(page);
  await page.click('#tweaks .btn-save');
  await expect(page.locator('#tweaks .btn-anyway')).toBeInViewport({ ratio: 0.95 });
  const { code, status, button, footer } = await editorBoxes(page);
  expect(status.height).toBeGreaterThanOrEqual(80);
  expect(status.y + status.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height).toBeLessThanOrEqual(footer.y);
  expect(await statusOverflow(page)).toBe('auto');
  expect(code.height).toBeGreaterThanOrEqual(100);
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
  await undoKey(page); // (or Esc would have to be held)
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#tweaks')).toBeHidden();
});

/** Ctrl+F, pressed wherever the keyboard is now, shows the search. */
async function expectSearchOpens(page: Page, from: string) {
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.locator('#tweaks .cm-search'), from).toBeVisible();
}
async function closeSearch(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('#tweaks .cm-search')).toHaveCount(0);
}
async function reopenEditor(page: Page) {
  await page.click('#tweaks .btn-close');
  await page.click('#btn-tweaks');
}

test('the search opens from anywhere in the editor, fits a short window, and leaves the keyboard in the editor when it goes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openGame(page);
  await openEditor(page, TALON);
  await selectFile(page, 'config/teams.json');
  await expect(page.locator('#tweaks .cm-content')).toHaveCSS('tab-size', '2');
  await expectSearchOpens(page, 'the list of files');
  await closeSearch(page);
  await page.locator('#tweaks header .sub').click();
  await expectSearchOpens(page, 'beside everything');
  await closeSearch(page);
  await reopenEditor(page);
  await expectSearchOpens(page, 'the editor as it opens');
  await closeSearch(page);
  await selectFile(page, TALON);
  await setEditorText(page, '{ broken');
  await selectFile(page, 'config/teams.json');
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('budget');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tweaks .cm-searchMatch-selected')).toBeInViewport();
  expect((await page.locator('#tweaks .cm-scroller').boundingBox())!.height).toBeGreaterThan(75);
  // A click beside things leaves the page keys to what was clicked: they scroll the column.
  await page.keyboard.press('Escape');
  await scrollTo(page.locator('#tweaks .file'), 0);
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

async function undoInText(page: Page) {
  await page.locator('#tweaks .cm-content').click();
  await undoKey(page);
}

test('Undo takes back Restore default, but not the opening of a file', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
  await openEditor(page, TALON);
  const tweaked = await editorText(page);
  await undoInText(page);
  expect(await editorText(page)).toBe(tweaked);
  await page.keyboard.press('Control+Home');
  await page.keyboard.type(' '); // (just before, but an edit of its own)
  await page.click('#tweaks .btn-default');
  await expect.poll(() => editorText(page)).toContain('"crew": 12,');
  await undoInText(page);
  expect(await editorText(page)).toBe(` ${tweaked}`);
  await expect(page.locator('#tweaks .numbers .tweak')).toHaveCount(2);
  // The same text shown again (it was saved, say) keeps the cursor, and what can be undone.
  const [before, after] = await showTheFileAgain(page);
  expect(after).toBe(before);
  await undoKey(page);
  expect(await editorText(page)).toBe(tweaked);
});

/** The editor is open on a file with a space typed into it. Returns its text before that, and the Close button. */
async function unsavedSpace(page: Page) {
  await openGame(page);
  await openEditor(page, TALON);
  const close = page.locator('#tweaks .btn-close'),
    before = await editorText(page);
  await expect(close).toHaveText('Close (Esc)');
  await page.locator('#tweaks .cm-content').click();
  await page.keyboard.type(' ');
  await expect(close).toHaveText('Close (hold Esc)');
  return { close, before };
}

test('a tap on Esc or Close keeps the editor open while it has unsaved changes', async ({ page }) => {
  const { close } = await unsavedSpace(page);
  await close.click();
  await page.keyboard.press('Escape');
  await tick(page, 70); // (longer than a hold takes)
  await expect(page.locator('#tweaks')).toBeVisible();
});

test('Undo does not bring back changes that the editor was closed on', async ({ page }) => {
  const { close, before } = await unsavedSpace(page);
  await hold(page, close);
  await expect(page.locator('#tweaks')).toBeHidden();
  await page.click('#btn-tweaks');
  await selectFile(page, TALON);
  await undoInText(page);
  expect(await editorText(page)).toBe(before);
  await expect(close).toHaveText('Close (Esc)');
});

test('Close is as wide with unsaved changes as without', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const close = page.locator('#tweaks .btn-close'),
    width = async () => (await close.boundingBox())!.width,
    before = await width();
  await page.locator('#tweaks .cm-content').click();
  await page.keyboard.type(' ');
  await expect(close).toHaveText('Close (hold Esc)');
  expect(await width()).toBe(before);
});

test('the browser asks before it leaves the page only with unsaved changes', async ({ page }) => {
  await openGame(page);
  await openEditor(page, TALON);
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await page.reload();
  expect(asked).toEqual([]);
  await openEditor(page, TALON);
  await page.locator('#tweaks .cm-content').click();
  await page.keyboard.type(' ');
  await page.reload();
  expect(asked).toEqual(['beforeunload']);
});

test('typing in the editor does not drive the menu, and Esc closes it', async ({ page }) => {
  await openGame(page);
  await stopDrawing(page);
  const before = await pickedShip(page);
  await openEditor(page, 'config/game.json');
  await page.locator('#tweaks .cm-content').press('KeyS');
  await tick(page);
  expect(await pickedShip(page)).toBe(before);
  await undoKey(page); // (or Esc would have to be held)
  await page.locator('#tweaks .cm-content').press('Escape');
  await tick(page);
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
  const named = tweaksFile({ [TALON]: { name: XSS } }, { name: 'named.json', configVersion: 1 });
  await reloadBy(page, () => importFile(page, named));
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

/** The names of the ships whose label is not all on the screen above `floor`. */
const namesOutOfSight = (labels: Awaited<ReturnType<typeof hullLabels>>, width: number, floor: number) =>
  labels.filter((r) => r.left < 0 || r.right > width || r.top < 0 || r.bottom > floor).map((r) => r.name);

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
    expect(namesOutOfSight(labels, width, floor)).toEqual([]);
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

  test('a second finger opens no ship', async ({ page }) => {
    const opened = await twoHulls(page);
    const [x, y] = await hullSpot(page, 'talon_interceptor');
    const wedge = await hullSpot(page, 'dominion_wedge');
    const resting = { x: 5, y: 150, id: 1 }; // (beside the ships, and lifted last, as the ids say)
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [resting] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [resting, { x, y, id: 0 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.touchscreen.tap(...wedge);
    await showsHull(page, 'dominion_wedge');
    expect(opened).toEqual(['dominion_wedge']);
  });
});

test('the right and left keys show the next ship and the previous one in the hull gallery', async ({ page }) => {
  await oneHull(page, 'talon_interceptor');
  await page.keyboard.press('ArrowRight');
  await showsHull(page, shipAfter('talon_interceptor'));
  await page.keyboard.press('ArrowLeft');
  await showsHull(page, 'talon_interceptor');
});

/** The hull gallery with a Talon Interceptor and a Dominion Wedge. Gives the ships that are opened alone from then on. */
async function twoHulls(page: Page): Promise<string[]> {
  await noPixels(page);
  await page.goto('tools/ship-gallery.html?spin=0&only=talon_interceptor,dominion_wedge');
  await expect(page.locator('#labels div').last()).toHaveAttribute('style', /left/, { timeout: 60_000 });
  const opened: string[] = [];
  page.on('request', (r) => {
    if (r.isNavigationRequest()) opened.push(new URL(r.url()).searchParams.get('only')!);
  });
  return opened;
}

/** Where a ship of the gallery is, by its name under it. */
async function hullSpot(page: Page, id: string) {
  const name = SHIPS.find((s) => s.id === id)!.name;
  const box = (await page.locator('#labels div', { hasText: name }).boundingBox())!;
  return [box.x + box.width / 2, box.y - 20] as const;
}

// (The gallery is slow to open, so these tests try all that should open nothing at once.)
test('only the left button, without a drag, opens a ship of the hull gallery alone', async ({ page }) => {
  const opened = await twoHulls(page);
  const talon = await hullSpot(page, 'talon_interceptor'),
    wedge = await hullSpot(page, 'dominion_wedge');
  await page.mouse.click(...talon, { button: 'right' });
  await page.mouse.click(...talon, { button: 'middle' });
  await page.mouse.move(talon[0] - 40, talon[1]);
  await page.mouse.down();
  await page.mouse.move(...talon);
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  await page.mouse.up({ button: 'right' });
  await page.mouse.click(...wedge);
  await showsHull(page, 'dominion_wedge');
  expect(opened).toEqual(['dominion_wedge']);
});

test('the hull gallery shows a planet type that a tweak adds without any colours', async ({ page }) => {
  await savedBeforeLoad(page, {
    'config/game.json': { variety: { centralBodyTypes: [{ type: 'mine_own' }] } },
  });
  await noPixels(page);
  await page.goto('tools/ship-gallery.html?planets');
  await expect(page.locator('#labels')).toHaveText('mine_own', { timeout: 60_000 });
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

test('a sound of the sound board plays on by itself when its button is pressed during Play all', async ({ page }) => {
  await page.goto('tools/sound-board.html');
  const playing = page.locator('.card.playing');
  await page.getByRole('button', { name: 'Play all' }).click();
  await expect(playing).toHaveCount(1);
  const card = page.locator('.card[data-name="shellThump"]');
  await card.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(playing).toHaveAttribute('data-name', 'shellThump');
  await expect(playing).toHaveCount(0);
  await page.waitForTimeout(400); // lint-ok sleep: the next sound of Play all
  await expect(playing).toHaveCount(0);
});

/** The sound board with this on top of the game's sounds. */
async function soundBoard(page: Page, tweak: object) {
  await savedBeforeLoad(page, { 'config/sound.json': tweak });
  await page.goto('tools/sound-board.html');
}

/** Presses a button of a sound's card, and gives what the card then says of how long and how loud it is. (How loud changes a little each time, by chance.) */
async function played(page: Page, name: string, button: string) {
  const card = page.locator(`.card[data-name="${name}"]`);
  await card.getByRole('button', { name: button, exact: true }).click();
  await expect(page.locator('.card.playing')).toHaveAttribute('data-name', name);
  const [, seconds, peak] = /^([\d.]+) s, peak ([\d.]+)$/.exec(await card.locator('.stats').innerText())!;
  return { seconds: Number(seconds), peak: Number(peak) };
}

const tone = (duration: number | 'time') => ({ layers: [{ wave: 'sine', freq: 440, duration }] });

test("the sound board's Compare button plays the game's own sound, and says so", async ({ page }) => {
  await soundBoard(page, { sounds: { blaster: tone(1.5) } });
  const mine = await played(page, 'blaster', 'Play');
  await expect(page.locator('.card.playing')).toHaveCount(0);
  const theirs = await played(page, 'blaster', 'Compare with default');
  expect(theirs.seconds).toBeLessThan(mine.seconds);
  await expect(page.locator('#status')).toHaveText('blaster: default');
});

test('the sound board charges for a second what lasts as long as the charge', async ({ page }) => {
  await soundBoard(page, { sounds: { charged: tone('time'), second: tone(1) } });
  const charged = await played(page, 'charged', 'Play');
  const second = await played(page, 'second', 'Play');
  expect(charged.seconds).toBe(second.seconds);
});

test("the sound board's sounds are heard at the master volume", async ({ page }) => {
  // What goes to the speakers passes a meter on its way.
  await page.addInitScript(() => {
    const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination')!;
    let meter: AnalyserNode | undefined;
    Object.defineProperty(AudioContext.prototype, 'destination', {
      get(this: AudioContext) {
        if (!meter) {
          meter = new AnalyserNode(this, { fftSize: 32768 });
          meter.connect(speakers.get!.call(this) as AudioNode);
        }
        return meter;
      },
    });
    Object.assign(window, {
      loudest: () => {
        const wave = new Float32Array(32768);
        meter!.getFloatTimeDomainData(wave);
        return Math.max(...wave);
      },
    });
  });
  // (As loud for seven seconds, however late the meter is read.)
  const long = { layers: [{ wave: 'sine', freq: 440, duration: 8, hold: 7 }] };
  await soundBoard(page, { masterVolume: 0.25, sounds: { long } });
  const { peak } = await played(page, 'long', 'Play');
  const heard = () => page.evaluate(() => (window as unknown as { loudest(): number }).loudest());
  await expect.poll(async () => (await heard()) / peak).toBeCloseTo(0.25, 1);
});
