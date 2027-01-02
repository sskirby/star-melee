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
  savedBeforeLoad,
  savedTweaks,
  pickedShip,
  scrollTo,
  stopDrawing,
  tick,
  fillStorage,
  toEditor,
} from '../support/fixtures.ts';
import { holdBack } from '../support/fakes/held-download.ts';
import { noWebGl } from '../support/fakes/no-webgl.ts';
import { readFile } from 'node:fs/promises';
import { CONFIG_VERSION, FIRST_VERSION } from '../../src/config/migrations.ts';
import type { Browser, Locator, Page } from '@playwright/test';
import { readJson } from '../../unit/support/read-json.ts';

const TALON = 'config/ships/talon_interceptor.json';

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
  expect(await pickedShip(page)).toBe('my_talon');
  // The new ship, on which the editor opens again, can be removed.
  await openEditor(page);
  await expect(page.locator('#tweaks .path')).toHaveText('config/ships/my_talon.json');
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

/** What this button downloads. */
async function downloaded(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') };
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
  const { text: exported } = await downloaded(page, 'Export tweaks');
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

test('a ship exported alone joins the ships of whoever imports it', async ({ page, browser }) => {
  const mine = { ...readJson(TALON), id: 'mine', name: 'Mine' };
  await openGame(page, {
    tweaks: { 'config/ships/mine.json': mine, 'config/ships/index.json': { ships: { entries: { mine: 'mine' } } } },
  });
  await openEditor(page);
  await expect(page.getByRole('button', { name: 'Export this ship' }), 'not beside the rules').toBeHidden();
  await selectFile(page, 'config/ships/mine.json');
  const { name, text: exported } = await downloaded(page, 'Export this ship');
  expect(name).toBe('star-melee-mine.json');

  const other = await freshEditor(browser);
  await reloadBy(other, () => importFile(other, jsonFile(exported)));
  expect((await shipCfg(other, 'mine'))?.name).toBe('Mine');
  await other.context().close();
});

/** The player has a Talon of their own, and the dialog asks about a friend's. */
async function importConflicting(page: Page) {
  await openGame(page, { tweaks: { [TALON]: { crew: 30, mass: 8 } } });
  await openEditor(page);
  await importFile(page, tweaksFile({ [TALON]: { crew: 31, mass: 9, radius: 15 } }));
  const dialog = page.getByRole('dialog', { name: '2 conflicts in this import' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('each conflict of an import is settled by itself in a dialog', async ({ page }) => {
  const dialog = await importConflicting(page),
    finish = dialog.getByRole('button', { name: 'Import & reload' });
  await dialog.getByRole('button', { name: 'All mine' }).click();
  await dialog
    .getByRole('group', { name: 'Talon Interceptor, crew' })
    .getByRole('button', { name: 'Theirs 31' })
    .click();
  await expect(dialog.getByRole('button', { pressed: true })).toHaveText(['Theirs 31', 'Mine 8']);
  await expect(dialog.locator('.passed-over')).toHaveText(['Mine 30', 'Theirs 9']);
  await reloadBy(page, () => finish.click());
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 31, mass: 8, radius: 15 } });
});

test('an import cannot be made before a side is picked in each conflict', async ({ page }) => {
  const dialog = await importConflicting(page),
    finish = dialog.getByRole('button', { name: 'Import & reload' });
  await dialog.getByRole('button', { name: 'Theirs 31' }).click();
  await expect(dialog.getByRole('status')).toHaveText('1 of 2 picked');
  await expect(finish).toBeDisabled();
  await dialog.getByRole('button', { name: 'Mine 8' }).click();
  await expect(finish).toBeEnabled();
});

test('Esc cancels an import with conflicts and leaves the editor open', async ({ page }) => {
  const dialog = await importConflicting(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await tick(page, 3);
  await expect(page.locator('#tweaks .status')).toHaveText(
    'The import was cancelled. Nothing from the file was added.',
  );
  await expect(page.locator('#tweaks .cm-content')).toBeVisible();
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 30, mass: 8 } });
});

test('all conflicts of an import can go to the file at once', async ({ page }) => {
  const dialog = await importConflicting(page);
  await dialog.getByRole('button', { name: 'All theirs' }).click();
  await reloadBy(page, () => dialog.getByRole('button', { name: 'Import & reload' }).click());
  expect(await savedTweaks(page)).toEqual({ [TALON]: { crew: 31, mass: 9, radius: 15 } });
});

test("the dialog about an import says which file each conflict is in, and the game's default", async ({ page }) => {
  const dialog = await importConflicting(page),
    { crew, mass } = readJson(TALON);
  await expect(dialog.locator('h3')).toHaveText('Talon Interceptor');
  await expect(dialog.locator('.default')).toHaveText([`Game default: ${crew}`, `Game default: ${mass}`]);
});

test('Close has to be held while an import waits, and no longer once it is cancelled', async ({ page }) => {
  const dialog = await importConflicting(page),
    close = page.locator('#tweaks .btn-close');
  await expect(close).toContainText('hold');
  await dialog.getByRole('button', { name: 'Cancel import' }).click();
  await expect(close).not.toContainText('hold');
});

test('the way back of a phone cancels an import with conflicts', async ({ page }) => {
  const dialog = await importConflicting(page);
  await dialog.evaluate((el) => el.dispatchEvent(new Event('cancel', { cancelable: true }))); // (as its browser does)
  await expect(dialog).toBeHidden();
  await expect(page.locator('#tweaks .status')).toHaveText(/The import was cancelled/);
});

test("Ctrl+S in the dialog about an import doesn't open the browser's own box to save the page", async ({ page }) => {
  await importConflicting(page);
  const pressed = await page.evaluateHandle(() => {
    const events: KeyboardEvent[] = [];
    window.addEventListener('keydown', (e) => events.push(e), { capture: true });
    return events;
  });
  await page.keyboard.press('Control+s');
  expect(await pressed.evaluate((events) => events.map((e) => [e.key, e.defaultPrevented]))).toEqual([
    ['Control', false],
    ['s', true],
  ]);
});

test('an import that could not be saved says why in the dialog', async ({ page }) => {
  const dialog = await importConflicting(page);
  await fillStorage(page);
  await dialog.getByRole('button', { name: 'All theirs' }).click();
  await dialog.getByRole('button', { name: 'Import & reload' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(/You can still pick otherwise, or cancel the import/);
});

test('Enter held on "Cancel import" does not ask for another file', async ({ page }) => {
  const dialog = await importConflicting(page);
  let asked = 0;
  page.on('filechooser', () => asked++);
  await dialog.getByRole('button', { name: 'Cancel import' }).focus();
  await page.keyboard.down('Enter');
  await expect(dialog).toBeHidden();
  await page.locator('#tweaks .btn-import').focus(); // (where it goes by itself for somebody who pressed that)
  await page.keyboard.down('Enter'); // (again without letting go: as the keyboard repeats it)
  await page.keyboard.up('Enter');
  await tick(page, 3);
  expect(asked).toBe(0);
});

test('an online host is told that an import is applied, and no longer once the room has ended', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { crew: 30 } } });
  await openEditor(page);
  await importFile(page, tweaksFile({ [TALON]: { crew: 31 } }));
  await expect(page.locator('#tweaks .conflicts')).toBeVisible();
  await page.evaluate(() => window.starMelee.editor!.saveFor(true));
  await expect(page.locator('#tweaks .btn-finish')).toHaveText('Import & apply');
  await page.evaluate(() => window.starMelee.editor!.saveFor(false));
  await expect(page.locator('#tweaks .btn-finish')).toHaveText('Import & reload');
});

/** A conflict that takes more than a few words to tell. */
async function importOtherModel(page: Page, theirs: object) {
  await openGame(page, { tweaks: { [TALON]: { model: { type: 'dart', scale: 2 } } } });
  await openEditor(page);
  await importFile(page, tweaksFile({ [TALON]: { model: theirs } }));
}

test('where both versions read the same, what differs is listed from the start', async ({ page }) => {
  await importOtherModel(page, { type: 'saucer' });
  await expect(page.locator('#tweaks .differences p')).toHaveText([/type.*"dart".*"saucer"/, /scale.*2.*1/]);
});

test('what differs is listed once, however often it is opened', async ({ page }) => {
  await importOtherModel(page, { type: 'saucer' });
  const lines = page.locator('#tweaks .differences p'),
    summary = page.getByText('Show what differs');
  await summary.click();
  await expect(lines.first()).toBeHidden();
  await summary.click();
  await expect(lines.first()).toBeVisible();
  await expect(lines).toHaveCount(2);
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
      k.useRuleset({ ...k.ruleset, rules: { ...k.ruleset.rules, game: structuredClone(k.config.game) } });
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

test('a message says what is wrong with the saved tweaks', async ({ page }) => {
  await openGame(page, { tweaks: { [TALON]: { thurst: 3 } } });
  await expect(page.locator('#toast')).toContainText('thurst is not a setting');
});

test('a message says that saved tweaks are too old to count', async ({ page }) => {
  await savedBeforeLoad(page, { [TALON]: { crew: 30 } }, FIRST_VERSION - 1);
  await openGame(page);
  await expect(page.locator('#toast')).toContainText('an older version of the game');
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
  await stopDrawing(page);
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
  const importEvil = (files: object) => importFile(page, tweaksFile(files, { name: 'evil.json' }));
  await importEvil({ [TALON]: { score: XSS } });
  await expect(page.locator('#tweaks .status')).toHaveText(/score must be a number/);
  await importEvil({ 'config/game.json': { render: { playerColors: ['red;}</style><script>', '#fff'] } } });
  await expect(page.locator('#tweaks .status')).toHaveText(/playerColors\[0\] must be a color/);
  expect(await savedTweaks(page)).toBeNull();

  // A name with HTML in it is fine, and shows up literally.
  const named = tweaksFile({ [TALON]: { name: XSS } }, { name: 'named.json' });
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

test('a ship file links to the model gallery, which shows the saved tweaks', async ({ page, context }) => {
  await noPixels(context);
  await openGame(page, { tweaks: { [TALON]: { name: 'My Talon' } } });
  await openEditor(page, TALON);
  const [gallery] = await Promise.all([context.waitForEvent('page'), page.click('#tweaks .preview')]);
  await expect(gallery.locator('.model-name', { hasText: 'My Talon' })).toBeVisible({ timeout: 60_000 });
  await expect(gallery.locator('#note')).toHaveText('With your saved config tweaks.');
});

test('the sound file links to the sound board, which plays the recipes', async ({ page, context }) => {
  await openGame(page);
  await openEditor(page, 'config/sound.json');
  const [board] = await Promise.all([context.waitForEvent('page'), page.click('#tweaks .preview')]);
  await board.locator('#board .card button').first().click();
  await expect(board.locator('#board .card .stats').first()).toContainText('peak');
  await selectFile(page, 'config/game.json');
  await expect(page.locator('#tweaks .preview')).toBeHidden();
});
