// The config editor's work (src/editor/config-edits.ts), without its page: what is drafted, checked, saved and said.
// Its text box, buttons, keys and marks are tested in e2e/editor/editor.spec.ts.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import type { Conflict, Side } from '../../../src/config/add-tweaks.ts';
import type { WaitingImport } from '../../../src/editor/import-conflicts.ts';
import { ConfigEdits, type ListedFile } from '../../../src/editor/config-edits.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { CONFIG_VERSION, FIRST_VERSION } from '../../../src/config/migrations.ts';
import { SHIP_LIST, TWEAKS_KEY, TweakStore, exportTweaks, tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { Config, Json, TweakFiles } from '../../../src/config/types.ts';
import { readJson, memoryStorage } from '../../support/helpers.ts';
import { assertSays } from '../../support/says.ts';

const TALON = 'config/ships/talon_interceptor.json',
  TEAMS = 'config/teams.json',
  SOUND = 'config/sound.json';

/** The game's files, each read from the disk once. */
const texts = new Map<string, string>();
const shipped = (path: string): Json => {
  if (!texts.has(path)) texts.set(path, JSON.stringify(readJson(path)));
  return JSON.parse(texts.get(path)!);
};

/** A player's browser: what it has saved, and its tabs. */
class Browser {
  saved = new Map<string, string>();
  storage = memoryStorage(this.saved);
  /** Some of the game's files as another release has them, in place of the real ones. */
  server: Record<string, () => Json> = {};

  constructor(tweaks?: TweakFiles) {
    if (tweaks) this.put(tweaks);
  }

  /** Save these tweaks, as another tab does. */
  put(tweaks: TweakFiles, configVersion = CONFIG_VERSION): void {
    this.saved.set(TWEAKS_KEY, exported(tweaks, configVersion));
  }

  tweaks(): TweakFiles | null {
    return JSON.parse(this.saved.get(TWEAKS_KEY) ?? 'null')?.files ?? null;
  }

  /** The config that a page loaded now plays with. */
  config(): Config {
    return loadConfig(tweakedReadJson((path) => this.read(path), new TweakStore(this.storage).load()));
  }

  read(path: string): Json {
    return path in this.server ? this.server[path]() : shipped(path);
  }

  /** A tab with the editor open on this file. */
  edit(path?: string): Tab {
    const tab = new Tab(this);
    tab.edits.open(path);
    return tab;
  }
}

type TabStorage = Pick<Storage, 'getItem' | 'setItem'>;

class Tab {
  edits: ConfigEdits;
  reloads = 0;
  files: ListedFile[] = [];
  /** The new ships that the game has been told of. */
  newShips: string[] = [];
  /** What the text box was last given. */
  shown = '';
  /** What the dialog about an import asks. Null while it is closed. */
  asked: WaitingImport | null = null;
  /** What that says is wrong, as it was last shown. */
  problemShown = '';

  private readonly browser: Browser;
  /** What the browser keeps for this tab alone. */
  readonly storage: TabStorage;

  constructor(browser: Browser, storage: TabStorage = memoryStorage(new Map())) {
    this.browser = browser;
    this.storage = storage;
    this.edits = new ConfigEdits({
      view: {
        showFile: () => {
          this.shown = this.text;
        },
        showStatus() {},
        showConflicts: (waiting) => {
          this.asked = waiting;
          this.problemShown = waiting.problem;
        },
        hideConflicts: () => {
          this.asked = null;
        },
        showFiles: (files) => {
          this.files = files;
        },
      },
      readJson: (path) => browser.read(path),
      ships: [],
      apply: () => 'Sent to your opponent and anyone watching.',
      reload: () => {
        this.reloads++;
      },
      onNewShip: (id) => this.newShips.push(id),
      store: new TweakStore(browser.storage),
      tab: this.storage,
    });
  }

  get text(): string {
    return this.edits.text;
  }
  get said(): string {
    return this.edits.said.text;
  }

  /** Write the file on show anew, with these settings in place of its own. */
  set(settings: object): void {
    this.edits.edit(JSON.stringify({ ...JSON.parse(this.text), ...settings }));
  }

  change(from: string | RegExp, to: string): void {
    const text = this.text.replace(from, to);
    assert.notEqual(text, this.text, `no ${from}`);
    this.edits.edit(text);
  }

  crew(n: number): void {
    this.change(/"crew": \d+/, `"crew": ${n}`);
  }
  mass(n: number): void {
    this.change(/"mass": [\d.]+/, `"mass": ${n}`);
  }

  /** The conflicts that the dialog lists. */
  get conflicts(): Conflict[] {
    return this.asked!.conflicts.map(({ conflict }) => conflict);
  }

  /** Pick this side in the conflict over this field. */
  pick(field: string, side: Side): void {
    this.edits.pick(this.conflicts.find((conflict) => conflict.field === field)!, side);
  }

  /** Pick this side in all conflicts, and make the import. */
  importAs(side: Side): void {
    this.edits.pickAll(side);
    this.edits.finishImport();
  }

  save(accepted?: string[]): void {
    this.edits.save(accepted);
  }

  /** Save, which must load the page afresh: this tab's editor is gone. */
  saveAndReload(): void {
    this.save();
    assert.equal(this.said, 'Saved. Reloading...');
    assert.equal(this.reloads, 1);
  }

  /** The same tab once the page has loaded afresh, with the editor opened again. */
  reloaded(): Tab {
    const tab = new Tab(this.browser, this.storage);
    tab.edits.open();
    return tab;
  }

  async import(text: string): Promise<void> {
    await this.edits.import(new Blob([text]));
  }
}

const exported = (files: TweakFiles, configVersion = CONFIG_VERSION): string =>
  JSON.stringify(exportTweaks(files, configVersion));
const ship = (config: Config, id: string) => config.ships.find((s) => s.id === id);
/** The editor's line of news says each of these, in this order. */
const assertSaid = (tab: { said: string }, ...parts: string[]) => assertSays(tab.said, ...parts);
/** Whatever the tab now saves can't be applied, as when an opponent is gone. */
const failToApply = (tab: Tab, why: string) => {
  tab.edits.apply = () => {
    throw new Error(why);
  };
};

test('the editor lists every config file but the keys, which are on the Settings page', () => {
  const tab = new Browser().edit(TALON),
    listed = new Set(tab.edits.fileList().map((f) => f.path));
  const files = readdirSync('config')
    .filter((name) => name.endsWith('.json'))
    .map((name) => `config/${name}`);
  assert.deepEqual(
    files.filter((path) => !listed.has(path)),
    ['config/controls.json'],
  );
});

test('a file that is not valid JSON is not saved', () => {
  const b = new Browser(),
    tab = b.edit('config/game.json');
  tab.change('"width": 4800', '"width": 4800,,');
  tab.save();
  assert.ok(tab.said.includes('not valid JSON'), tab.said);
  assert.ok(tab.edits.said.isError);
  assert.equal(b.tweaks(), null);
});

test('a config the game cannot load is not saved, though the file on show is fine', () => {
  const b = new Browser(),
    tab = b.edit('config/game.json'),
    { text } = tab;
  tab.edits.select(TALON);
  tab.change('"type": "projectile"', '"type": "bogus"');
  tab.edits.select('config/game.json');
  tab.edits.edit(text);
  tab.save();
  assertSaid(tab, "couldn't load this config", 'primary.type must be "projectile", ', ', not "bogus"');
  assert.equal(b.tweaks(), null);
});

test('a null, which would be read as a removed field, is not saved', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.change(/"crew": \d+/, '"crew": null');
  tab.save();
  assert.ok(tab.said.includes("null values can't be saved (at crew)"), tab.said);
  assert.equal(b.tweaks(), null);
});

test('saving or importing a config with a section that is none is refused', async () => {
  const b = new Browser(),
    tab = b.edit('config/game.json');
  await tab.import(exported({ 'config/game.json': { render: 5 } }));
  assert.ok(tab.said.includes('render must be an object, not 5'), tab.said);
  tab.set({ match: [] });
  tab.save();
  assert.ok(tab.said.includes('match must be an object, not a list of 0'), tab.said);
  assert.equal(b.tweaks(), null);
});

test('saving numbers too big to fight with is refused', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.set({ radius: 1e308 });
  tab.save();
  assert.ok(tab.said.includes('radius is too big a number for the game'), tab.said);
  assert.equal(b.tweaks(), null);
});

/** A cloak for a special, for which the Talon's signature is not made. */
const CLOAK = { secondary: { type: 'cloak', name: 'Cloak', energyCost: 6, color: '#88ffcc' } };

test("a ship's special can be changed to another type without a question about its signature", () => {
  const tab = new Browser().edit(TALON);
  tab.set(CLOAK);
  tab.saveAndReload();
});

test("a signature of the player's own that doesn't go with the ship is asked about", () => {
  const tab = new Browser().edit(TALON);
  tab.change('Rock drill', 'Mine');
  tab.set(CLOAK);
  tab.save();
  assert.ok(
    tab.said.startsWith('Not saved yet.') && tab.said.includes('signature is for an ability of the type "projectile"'),
    tab.said,
  );
});

test('an import whose file has been read only after the editor closed changes nothing', async () => {
  const b = new Browser(),
    tab = b.edit(TALON),
    imported = tab.import(exported({ [TALON]: { crew: 31 } }));
  tab.edits.discard();
  await imported;
  assert.equal(b.tweaks(), null);
  assert.equal(tab.reloads, 0);
});

test('an edit is unsaved until it is saved', () => {
  const tab = new Browser().edit(TALON);
  assert.equal(tab.edits.unsaved, false);
  tab.crew(30);
  assert.equal(tab.edits.unsaved, true);
  tab.save();
  assert.equal(tab.edits.unsaved, false);
});

test('an edit undone by hand leaves nothing unsaved', () => {
  const tab = new Browser().edit(TALON),
    before = tab.text;
  tab.crew(30);
  tab.edits.edit(before);
  assert.equal(tab.edits.unsaved, false);
});

test('an edit to a file that is no longer shown is still unsaved', () => {
  const tab = new Browser().edit(TALON);
  tab.crew(30);
  tab.edits.select('config/game.json');
  assert.equal(tab.edits.unsaved, true);
});

test('a copied ship is unsaved', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  assert.equal(tab.edits.unsaved, true);
});

test('an editor that opens again has the file as it is saved, not the edits it closed on', () => {
  const tab = new Browser().edit(TALON),
    before = tab.text;
  tab.crew(30);
  tab.edits.discard();
  tab.edits.open();
  assert.equal(tab.text, before);
});

test('a reset drops the edits made before it', () => {
  const tab = new Browser({ [TALON]: { crew: 31 } }).edit(TALON);
  tab.edits.live = true;
  tab.crew(32);
  tab.edits.reset();
  assert.ok(tab.said.startsWith('All tweaks removed'), tab.said);
  assert.ok(tab.text.includes('"crew": 12'), tab.text);
  assert.equal(tab.edits.drafts.size, 0);
});

test("an import adds a friend's ship to the player's own", async () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.edits.copyShip('mine');
  tab.save();
  await tab.import(ownShip('theirs', 20));
  assert.equal(tab.said, 'Imported. Reloading...');
  assert.equal(ship(b.config(), 'mine')?.crew, 12);
  assert.equal(ship(b.config(), 'theirs')?.crew, 20);
});

test('an import is refused while there are edits that are not saved, which stay', async () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.crew(30);
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assertSaid(tab, 'Not imported', 'not saved yet. Save & reload, then import it again');
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
  assert.equal(b.tweaks(), null);
});

test('what is saved in another tab meanwhile is still there after an import', async () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  b.put({ [TALON]: { crew: 30 } });
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { budgetStep: 10 } });
});

/** The export of a friend who made this ship, a Talon with this crew, and nothing else. */
function ownShip(id: string, crew: number): string {
  return exported({
    [`config/ships/${id}.json`]: { ...shipped(TALON), id, crew },
    [SHIP_LIST]: { ships: { entries: { [id]: id } } },
  });
}

/** The player has a Talon of their own, and picked a friend's file with another one and another budget step. */
async function conflicting() {
  const b = new Browser({ [TALON]: { crew: 30, mass: 8 } }),
    tab = b.edit(TALON);
  await tab.import(exported({ [TALON]: { crew: 31, mass: 9 }, [TEAMS]: { budgetStep: 10 } }));
  return { b, tab };
}

test('an import that changes what the player changed too asks about each conflict, and saves nothing yet', async () => {
  const { b, tab } = await conflicting();
  assert.deepEqual(
    tab.conflicts.map(({ field, mine, theirs }) => [field, mine, theirs]),
    [
      ['crew', 30, 31],
      ['mass', 8, 9],
    ],
  );
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 8 } });
  assert.equal(tab.reloads, 0);
});

test('a conflict says what the list of files calls its file', async () => {
  const tab = new Browser({ [TEAMS]: { budgetStep: 20 } }).edit(TALON);
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.equal(tab.asked!.conflicts[0].fileName, 'Melee teams');
});

test('each conflict goes to the side picked in it, and the rest of the file is added', async () => {
  const { b, tab } = await conflicting();
  tab.pick('crew', 'theirs');
  tab.pick('mass', 'mine');
  tab.edits.finishImport();
  assert.equal(tab.said, 'Imported. Reloading...');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31, mass: 8 }, [TEAMS]: { budgetStep: 10 } });
  assert.equal(tab.asked, null);
});

test('the last pick in a conflict counts', async () => {
  const { b, tab } = await conflicting();
  tab.edits.pickAll('mine');
  tab.pick('crew', 'theirs');
  tab.edits.finishImport();
  assert.deepEqual(b.tweaks()?.[TALON], { crew: 31, mass: 8 });
});

test('nothing is imported until a side is picked in every conflict', async () => {
  const { b, tab } = await conflicting();
  tab.pick('crew', 'theirs');
  tab.edits.finishImport();
  assert.equal(tab.asked!.picked, 1);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 8 } });
});

test('a cancelled import changes nothing, and says so', async () => {
  const { b, tab } = await conflicting();
  tab.edits.pickAll('theirs');
  tab.edits.cancelImport();
  assert.equal(tab.asked, null);
  assertSaid(tab, 'The import was cancelled. Nothing from the file was added.');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 8 } });
});

test('a ship of the same id as one of the player is asked about as a whole', async () => {
  const tab = new Browser(JSON.parse(ownShip('mine', 20)).files).edit(TALON);
  await tab.import(ownShip('mine', 25));
  assert.deepEqual(
    tab.asked!.conflicts.map(({ fileName, conflict }) => [fileName, conflict.field]),
    [['mine', '']],
  );
});

test('a save while the conflicts are asked about does nothing, as its reload would lose them', async () => {
  const { tab } = await conflicting();
  tab.save();
  assert.equal(tab.reloads, 0);
  assert.ok(tab.asked);
});

test('a conflict that came up since the question was asked is asked about too, and the picks in the others stay', async () => {
  const { b, tab } = await conflicting();
  b.put({ [TALON]: { crew: 30, mass: 8 }, [TEAMS]: { budgetStep: 20 } });
  tab.importAs('theirs');
  assertSays(tab.problemShown, 'changed meanwhile');
  assert.deepEqual([tab.asked!.picked, tab.conflicts.length], [2, 3]);
  assert.equal(b.tweaks()?.[TEAMS].budgetStep, 20);
});

test('a side has to be picked anew where the player has saved something else since', async () => {
  const { b, tab } = await conflicting();
  tab.edits.pickAll('theirs');
  b.put({ [TALON]: { crew: 29, mass: 8 } });
  tab.edits.finishImport();
  assert.deepEqual(
    tab.conflicts.map((conflict) => [conflict.mine, tab.asked!.sideIn(conflict)]),
    [
      [29, undefined],
      [8, 'theirs'],
    ],
  );
});

test('a conflict that is gone since the question was asked is not asked about again', async () => {
  const { b, tab } = await conflicting();
  b.put({ [TALON]: { crew: 31, mass: 8 } });
  tab.importAs('mine');
  assert.equal(tab.said, 'Imported. Reloading...');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31, mass: 8 }, [TEAMS]: { budgetStep: 10 } });
});

/** The player took theirs in every conflict, but the browser's storage was full at that moment. */
async function importNotSaved(t: TestContext) {
  const { b, tab } = await conflicting(),
    { conflicts } = tab.asked!;
  const full = () => {
    throw new Error('The quota has been exceeded.');
  };
  t.mock.method(b.storage, 'setItem', full, { times: 1 });
  tab.importAs('theirs');
  return { b, tab, listedBefore: conflicts };
}

test('an import that could not be saved says why', async (t) => {
  const { tab } = await importNotSaved(t);
  assertSays(tab.problemShown, 'quota', 'still pick otherwise');
});

test('an import that could not be saved can be tried again', async (t) => {
  const { b, tab } = await importNotSaved(t);
  tab.edits.finishImport();
  assert.equal(b.tweaks()?.[TALON].crew, 31);
});

test('the conflicts are not listed afresh after an import that could not be saved, which would lose the place in the list', async (t) => {
  const { tab, listedBefore } = await importNotSaved(t);
  assert.equal(tab.asked!.conflicts, listedBefore);
});

test('another pick takes away what was wrong with the last ones', async (t) => {
  const { tab } = await importNotSaved(t);
  tab.pick('crew', 'mine');
  assert.equal(tab.problemShown, '');
});

test('closing the editor would lose an import that waits for the player', async () => {
  const { tab } = await conflicting();
  assert.equal(tab.edits.unsaved, true);
});

test('with the import cancelled there is nothing to lose any more', async () => {
  const { tab } = await conflicting();
  tab.edits.cancelImport();
  assert.equal(tab.edits.unsaved, false);
});

test('picking another file to import calls off the question about the first', async () => {
  const { b, tab } = await conflicting();
  const { read } = importing(40, { b, tab });
  assert.equal(tab.asked, null);
  await read();
  assert.deepEqual(
    tab.conflicts.map(({ theirs }) => theirs),
    [40],
  );
});

test('an import says which entries it changes that the game does not have', async () => {
  const tab = new Browser().edit(TALON);
  await tab.import(exported({ 'config/gauntlet.json': { upgrades: { entries: { reactorr: { limit: 3 } } } } }));
  assertSaid(tab, 'Imported.', "The game doesn't have these", 'Gauntlet, upgrades: reactorr');
});

test('an import that only fails together with the saved tweaks says so, and what to do', async () => {
  const ships: string[] = shipped(SHIP_LIST).ships;
  const without = (ids: string[]) => ({
    [SHIP_LIST]: { ships: { entries: Object.fromEntries(ids.map((id) => [id, null])) } },
  });
  const mine = without(ships.slice(0, 3)),
    b = new Browser(mine),
    tab = b.edit(TALON);
  await tab.import(exported(without(ships.slice(3))));
  assertSaid(tab, "your saved tweaks and this file don't work together. Change yours", 'at least 1 in its list');
  assert.deepEqual(b.tweaks(), mine);
});

test('an import that makes the tweaks more than an online guest takes is refused', async () => {
  const many = (name: string) =>
    Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`config/ships/${name}${i}.json`, { crew: 1 }]));
  const b = new Browser(many('mine')),
    tab = b.edit(TALON);
  await tab.import(exported(many('theirs')));
  assertSaid(tab, 'Not imported', 'more than 400 files');
  assert.deepEqual(b.tweaks(), many('mine'));
});

test('an import takes the place of an edit that was undone by hand', async () => {
  const tab = new Browser().edit(TALON),
    before = tab.text;
  tab.edits.live = true;
  tab.crew(30);
  tab.edits.edit(before);
  await tab.import(exported({ [TALON]: { crew: 31 } }));
  assert.ok(tab.text.includes('"crew": 31'), tab.text);
  assert.equal(tab.edits.unsaved, false);
});

test('an editor that closes calls off an import that waits for an answer', async () => {
  const { b, tab } = await conflicting();
  tab.edits.discard();
  assert.equal(tab.asked, null);
  tab.importAs('theirs');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 8 } });
});

test("an import doesn't bring up what was wrong with the player's own tweaks before", async () => {
  const b = new Browser(MISSPELT),
    tab = b.edit(TEAMS);
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.equal(tab.said, 'Imported. Reloading...');
});

test('saving again before the page has reloaded adds to what was just saved', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.crew(30);
  tab.save();
  assert.ok(tab.said.includes('Reloading'), tab.said);
  tab.edits.select(TEAMS);
  tab.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  tab.save();
  assert.ok(tab.said.includes('Reloading'), tab.said);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

test('a save the browser has no room for says so, and the next one still works', (t) => {
  const b = new Browser(),
    tab = b.edit(TALON);
  t.mock.method(
    b.storage,
    'setItem',
    () => {
      throw new Error('The quota has been exceeded.');
    },
    { times: 1 },
  );
  tab.crew(30);
  tab.save();
  assert.ok(tab.said.includes('quota'), tab.said);
  tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
});

const MISSPELT = { [TALON]: { thurst: 300 } };
const SAYS_MISSPELT = 'talon_interceptor.json: thurst is not a setting the game knows (did you mean "thrust"?)';
/** A friend's tweaks with a misspelt setting were imported. */
async function misspeltImported() {
  const b = new Browser(),
    tab = b.edit(TALON);
  await tab.import(exported(MISSPELT));
  return { b, tab };
}

test('a misspelt setting is asked about before it is saved', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.set(MISSPELT[TALON]);
  tab.save();
  assert.ok(tab.said.includes(SAYS_MISSPELT), tab.said);
  assert.equal(tab.edits.said.offersSave, true);
  assert.equal(b.tweaks(), null);
});

test('a misspelt setting is let in on import, and pointed out', async () => {
  // A friend's tweaks can't be edited before they are in, so those are let in.
  const { tab } = await misspeltImported();
  assert.ok(tab.said.startsWith('Imported. ') && tab.said.includes(SAYS_MISSPELT), tab.said);
});

test('a misspelt setting does not get in the way of saving another file', async () => {
  const { b } = await misspeltImported(),
    next = b.edit(TEAMS);
  next.change('"budgetStep": 5', '"budgetStep": 10');
  next.saveAndReload();
  assert.deepEqual(b.tweaks(), { ...MISSPELT, [TEAMS]: { budgetStep: 10 } });
});

const CONTROLS = 'config/controls.json';
/** A save was asked for with one mistake that the game can live with: a key that does not exist. */
function oneMistake() {
  const b = new Browser(),
    tab = b.edit(CONTROLS);
  tab.change('"Escape"', '"Esc"');
  tab.save();
  return { b, tab };
}
/** And again with a second: the same key twice. */
function twoMistakes() {
  const all = oneMistake();
  all.tab.change('"KeyM"', '"KeyT"');
  all.tab.save();
  return all;
}
/** Those two were accepted, with a third made since. */
function threeMistakes() {
  const all = twoMistakes(),
    { tab } = all;
  tab.change('"KeyW"', '"KeyA"');
  tab.save(tab.edits.doubts);
  return all;
}

test('a mistake that the game can live with is asked about before it is saved', () => {
  const { b, tab } = oneMistake();
  assert.ok(tab.said.includes('pause is "Esc", which is not the name of a key (did you mean "Escape"?)'), tab.said);
  assert.equal(tab.edits.said.offersSave, true);
  assert.equal(b.tweaks(), null);
});

test('another edit takes the offer back, as it was made for the text as it was', () => {
  const { tab } = oneMistake();
  tab.change('"KeyM"', '"KeyT"');
  assert.ok(!tab.edits.said.offersSave);
});

test('every mistake is asked about at once', () => {
  const { tab } = twoMistakes();
  assertSaid(tab, 'pause is "Esc"', 'mode is "KeyT", the same key as mute');
});

test('accepting the mistakes shown does not cover one made since, which is asked about alone', () => {
  const { b, tab } = threeMistakes();
  assert.ok(tab.said.includes('players[0].left is "KeyA", the same key as players[0].thrust'), tab.said);
  assert.ok(!tab.said.includes('Esc'), tab.said);
  assert.equal(b.tweaks(), null);
});

test('accepting the last mistake too saves them all', () => {
  const { b, tab } = threeMistakes();
  tab.save(tab.edits.doubts);
  assert.ok(tab.said.startsWith('Saved.'), tab.said);
  assert.equal(b.tweaks()?.[CONTROLS].pause, 'Esc');
});

test('a save keeps what another tab saved since the editor opened', () => {
  const b = new Browser(),
    tab = b.edit(TALON),
    other = b.edit(TEAMS);
  other.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  other.saveAndReload();
  tab.crew(30);
  tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

/** The editor is open, and then another tab, with a newer version of the game, saves. `newer`: what it saved. */
function newerSaved() {
  const b = new Browser({ [TALON]: { crew: 20 } }),
    tab = b.edit(TALON);
  b.put({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1);
  return { b, tab, newer: b.saved.get(TWEAKS_KEY) };
}

test('tweaks made for a newer version of the game are not imported, and those saved stay', async () => {
  const b = new Browser({ [TALON]: { crew: 20 } }),
    tab = b.edit(TALON);
  await tab.import(exported({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1));
  assert.ok(tab.said.includes('made for a newer version'), tab.said);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 20 } });
});

test('tweaks that a newer version of the game saved are not saved over', () => {
  const { b, tab, newer } = newerSaved();
  tab.crew(30);
  tab.save();
  assert.ok(tab.said.includes('come from a newer version of the game, and this would overwrite them'), tab.said);
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('tweaks that a newer version of the game saved are not imported over', async () => {
  const { b, tab, newer } = newerSaved();
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.ok(tab.said.includes('this would overwrite them'), tab.said);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test("tweaks that a newer version of the game saved can't be exported here", () => {
  const { b, tab, newer } = newerSaved();
  assert.equal(tab.edits.export(), null);
  assert.ok(tab.said.includes('only that version can export them'), tab.said);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('importing tweaks with keys in them says that those are left out, before playing with the rest', async () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  await tab.import(exported({ 'config/controls.json': { pause: 'KeyP' }, [TALON]: { crew: 30 } }));
  assert.ok(tab.said.startsWith('Imported. The keys are picked on the Settings page now'), tab.said);
  assertSaid(tab, 'Press Save & reload to play with them.');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
  assert.ok(tab.shown.includes('"crew": 30'), tab.shown);
  tab.saveAndReload();
  assert.equal(ship(b.config(), 'talon_interceptor')?.crew, 30);
});

test('tweaks that are too old to update are not imported', async () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  await tab.import(exported({ [TALON]: { crew: 30 } }, FIRST_VERSION - 1));
  assertSaid(tab, 'an older version of the game');
  assert.deepEqual(b.tweaks(), null);
});

function opened() {
  const b = new Browser();
  return { b, tab: b.edit(TALON) };
}
/** An import whose file has yet to be read, as one that a cloud drive still has to fetch. `read` is the end of that. */
function importing(crew = 30, { b, tab } = opened()) {
  const file = new Blob([exported({ [TALON]: { crew } })]);
  let come = () => {};
  const text = new Promise<string>((resolve) => {
    come = () => {
      void Blob.prototype.text.call(file).then(resolve);
    };
  });
  file.text = () => text;
  const done = tab.edits.import(file);
  return {
    b,
    tab,
    read: () => {
      come();
      return done;
    },
  };
}

test('what is typed while an import is being read is kept, and the import is not made', async () => {
  const { b, tab, read } = importing();
  tab.mass(9.5);
  await read();
  assertSaid(tab, 'Not imported', 'import it again');
  assert.ok(tab.text.includes('"mass": 9.5'), tab.text);
  assert.deepEqual([b.tweaks(), tab.reloads], [null, 0]);
});

test('a save has to wait for an import that is being read, which its reload would lose', async () => {
  const { b, tab, read } = importing();
  tab.save();
  assertSaid(tab, 'Still reading the file');
  assert.equal(tab.reloads, 0);
  await read();
  assert.deepEqual([b.tweaks(), tab.said], [{ [TALON]: { crew: 30 } }, 'Imported. Reloading...']);
});

test('of two imports being read at once the last one picked counts, whichever is read first', async () => {
  const first = importing(30),
    last = importing(31, first);
  await last.read();
  await first.read();
  assert.deepEqual(first.b.tweaks(), { [TALON]: { crew: 31 } });
});

test('a save still waits for the second of two imports once the first has been read', async () => {
  const first = importing(30),
    last = importing(31, first);
  await first.read();
  first.tab.save();
  assertSaid(first.tab, 'Still reading the file');
  await last.read();
  assert.deepEqual(first.b.tweaks(), { [TALON]: { crew: 31 } });
});

test('a reset while an import is being read calls the import off', async () => {
  const { b, tab, read } = importing();
  tab.edits.live = true;
  tab.edits.reset();
  await read();
  assert.equal(b.tweaks(), null);
});

test("a file that can't be read is not imported, and saving works again", async () => {
  const tab = new Browser().edit(TALON),
    file = new Blob();
  file.text = () => Promise.reject(new Error('The file is gone.'));
  await tab.edits.import(file);
  assert.equal(tab.said, 'The file is gone.');
  tab.crew(30);
  tab.saveAndReload();
});

test('a setting the game needs comes back when it is deleted, and one it can do without stays out', () => {
  const b = new Browser(),
    tab = b.edit('config/game.json');
  const {
    render: { starCount },
    ...game
  } = JSON.parse(tab.text);
  tab.edits.edit(JSON.stringify({ ...game, centralBody: { ...game.centralBody, solarFlares: undefined }, render: {} }));
  tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { 'config/game.json': { centralBody: { solarFlares: null } } });
  const now = b.config().game;
  assert.equal(now.render.starCount, starCount);
  assert.equal(now.centralBody.solarFlares, undefined);
});

const LATER = 'zealot_lantern';
/** A player copied a ship, in a version of the game that did not have `LATER` yet. */
function copiedEarlier() {
  const all = shipped(SHIP_LIST),
    b = new Browser();
  b.server[SHIP_LIST] = () => ({ ships: all.ships.filter((id: string) => id !== LATER) });
  const tab = b.edit(TALON);
  assert.ok(tab.edits.copyShip('mine'));
  tab.saveAndReload();
  return b;
}

test('a copied ship is saved as one added to the ship list', () => {
  const b = copiedEarlier();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { entries: { mine: 'mine' } } });
  assert.equal(ship(b.config(), LATER), undefined);
});

test('a ship the game gets later shows up for a player who copied one', () => {
  const b = copiedEarlier();
  b.server = {};
  const config = b.config();
  assert.ok(ship(config, LATER));
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
});

test('in the editor the ship list with a copied ship is a list like any other', () => {
  const b = copiedEarlier();
  b.server = {};
  assert.deepEqual(JSON.parse(b.edit(SHIP_LIST).text).ships.slice(-2), [LATER, 'mine']);
});

test('ships added in two tabs are both kept in the ship list', () => {
  const b = new Browser(),
    tab = b.edit(TALON),
    other = b.edit(TALON);
  tab.edits.copyShip('mine'); // one tab's list is drafted before the other saves, and then saved after
  other.edits.copyShip('theirs');
  other.saveAndReload();
  tab.saveAndReload();
  const config = b.config();
  assert.equal(ship(config, 'theirs')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
});

test('a ship taken off the list by hand stays off after a save that could not be applied', () => {
  const b = new Browser(),
    tab = b.edit(TALON),
    { apply } = tab.edits;
  tab.edits.live = true;
  tab.edits.copyShip('mine');
  tab.edits.select(SHIP_LIST);
  failToApply(tab, 'It could not be sent.');
  tab.save();
  assert.equal(tab.said, 'It could not be sent.');
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { entries: { mine: 'mine' } } });
  tab.edits.apply = apply;
  tab.change(/,\s*"mine"/, '');
  tab.save();
  assert.equal(b.tweaks()?.[SHIP_LIST], undefined);
});

test("a ship another tab added and took away again doesn't stop this one saving", () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.edits.copyShip('mine');
  const other = b.edit(TALON);
  other.edits.copyShip('theirs');
  other.saveAndReload();
  tab.edits.open(); // the editor reads what is saved again as it opens
  const again = b.edit('config/ships/theirs.json');
  again.edits.restoreDefault();
  again.saveAndReload();
  tab.saveAndReload();
  const config = b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

test("another tab's ship can be deleted here", () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.edits.copyShip('mine');
  const other = b.edit(TALON);
  other.edits.copyShip('theirs');
  other.saveAndReload();
  tab.edits.open('config/ships/theirs.json');
  tab.edits.restoreDefault();
  tab.saveAndReload();
  const config = b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

for (const [what, list, says] of [
  ['that is empty', '', 'it has no "ships" list'],
  ['without a list of ships', '{}', 'it has no "ships" list'],
  ['that is not JSON', '{,', 'JSON'],
] as const) {
  test(`a ship list ${what} is pointed out by Copy ship and Delete ship, which change nothing`, () => {
    const b = new Browser(),
      tab = b.edit(TALON);
    tab.edits.copyShip('mine');
    const mine = tab.text;
    tab.edits.select(SHIP_LIST);
    tab.edits.edit(list);
    tab.edits.select('config/ships/mine.json');
    assert.equal(tab.edits.copyShip('another'), false);
    assertSaid(tab, 'ship list first: ', says);
    tab.edits.status('');
    tab.edits.restoreDefault();
    assertSaid(tab, 'ship list first: ', says);
    assert.equal(tab.text, mine);
    assert.ok(!tab.files.some((f) => f.path === 'config/ships/another.json'));
  });
}

const MINE = 'config/ships/my_talon.json';
/** Copying under this id is refused, as there is such a ship. */
function assertTaken(tab: Tab, id: string): void {
  tab.edits.status('');
  assert.equal(tab.edits.copyShip(id), false);
  assert.equal(tab.said, `There is already a ship called "${id}".`);
}
/** A ship was copied as "my_talon" and changed, but not saved. */
function copiedMine() {
  const b = new Browser(),
    tab = b.edit(TALON);
  assert.ok(tab.edits.copyShip('my_talon'));
  assert.equal(tab.edits.current, MINE);
  tab.crew(30);
  tab.edits.select(TALON);
  return { b, tab };
}
/** It was saved, and then left the ship list: its file is all that is left of it. */
function unlisted() {
  const { b, tab } = copiedMine();
  tab.edits.select(SHIP_LIST);
  tab.save();
  assert.equal(b.tweaks()?.[MINE].crew, 30);
  tab.edits.restoreDefault();
  tab.edits.select(TALON);
  return { b, tab };
}

for (const text of ['null', '5', '"x"', '[]']) {
  test(`Copy ship refuses a file that holds ${text} for a ship, and says why`, () => {
    const tab = new Browser().edit(TALON);
    tab.edits.edit(text);
    assert.equal(tab.edits.copyShip('mine'), false);
    assertSaid(tab, 'Fix this file first: a ship is an object');
    assert.deepEqual([...tab.edits.drafts.keys()], [TALON]);
  });
}

test('after Delete ship the editor shows the ship list', () => {
  const { tab } = copiedMine();
  tab.edits.select(MINE);
  tab.edits.restoreDefault();
  assert.equal(tab.edits.current, SHIP_LIST);
});

for (const [what, text, says] of [
  ['a null', '{ "budgetStep": null }', "null values can't be saved"],
  ['nothing', '', "can't be empty. Use Restore default instead."],
] as const) {
  test(`a file of the game's own with ${what} in it is not saved, and the editor goes to it`, () => {
    const b = new Browser(),
      tab = b.edit(TEAMS);
    tab.edits.edit(text);
    tab.edits.select(TALON);
    tab.save();
    assertSaid(tab, TEAMS, says);
    assert.equal(tab.edits.current, TEAMS);
    assert.equal(b.tweaks(), null);
  });
}

test("the editor still lists the game's files when the saved ship list is no list, so that it can be mended", () => {
  const b = new Browser();
  b.put({ [SHIP_LIST]: { ships: 5 } });
  const tab = b.edit(TEAMS);
  assert.ok(tab.files.some((f) => f.path === SHIP_LIST));
});

test('a ship cannot be copied under the id of one there is', () => {
  const tab = new Browser().edit(TALON);
  assertTaken(tab, 'bastion_carrier');
  assertTaken(tab, 'index'); // a file there is, though it is no ship in the list
  assert.equal(tab.edits.drafts.size, 0);
});

test('a ship cannot be copied under the id of one copied a moment ago and not saved yet', () => {
  const { tab } = copiedMine();
  assertTaken(tab, 'my_talon');
});

test('a saved ship that has gone from the ship list keeps its id', () => {
  const { tab } = unlisted();
  assertTaken(tab, 'my_talon');
});

test('a saved ship that has gone from the ship list is still there to pick', () => {
  const { tab } = unlisted();
  assert.ok(tab.files.some((f) => f.path === MINE && f.unlisted));
  tab.edits.select(MINE);
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
});

test('once a ship is deleted, its id is free', () => {
  const { tab } = unlisted();
  tab.edits.select(MINE);
  tab.edits.restoreDefault();
  tab.edits.select(TALON);
  assert.ok(tab.edits.copyShip('my_talon'));
});

test('a ship cannot be copied under the id of one another tab has saved since the editor opened', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  b.put({ 'config/ships/theirs.json': { id: 'theirs' } });
  assertTaken(tab, 'theirs');
});

test('Copy ship and the field help go by the text that is shown, also when what was saved could not be applied', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.edits.live = true;
  failToApply(tab, 'No answer.');
  tab.change('{', '{\n  "note": "a line more, so that every field moves down",');
  tab.crew(30);
  tab.save(); // (which asks about the note)
  tab.save(tab.edits.doubts);
  assert.equal(tab.said, 'No answer.');
  assert.equal(b.tweaks()?.[TALON].crew, 30);
  assert.equal(tab.edits.helpAt(tab.text.indexOf('"energyCost"') + 1)?.field, 'primary.energyCost');
  assert.ok(tab.edits.copyShip('mine'));
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
});

test('the editor explains the field under the cursor, in every kind of file', () => {
  const tab = new Browser().edit(TALON);
  const explains = (needle: string, field: string, doc: string) => {
    const help = tab.edits.helpAt(tab.text.indexOf(needle) + 1);
    assert.equal(help?.field, field);
    assert.ok(help!.doc.includes(doc), help!.doc);
  };
  explains('"energyCost"', 'primary.energyCost', 'Energy each use takes');
  tab.change('{', '{,'); // half-typed: what an ability's field is for hangs on its type
  explains('"energyCost"', 'primary.energyCost', 'Energy each use takes');
  tab.edits.select(TEAMS);
  explains('"defaultBudget"', 'defaultBudget', 'The budget each player starts with');
  tab.edits.select('config/game.json');
  explains('"gravitySoftening"', 'physics.gravitySoftening', 'Softens gravity');
  tab.change('{', '{,'); // half-typed
  explains('"gravitySoftening"', 'physics.gravitySoftening', 'Softens gravity');
});

/** The player has saved a copy of the Talon as a ship of their own, which is on show, and another change. */
function ownShipSaved() {
  const b = new Browser({ [TEAMS]: { budgetStep: 10 } }),
    tab = b.edit(TALON);
  tab.edits.copyShip('mine');
  tab.save();
  return { b, tab };
}

test('a ship exported alone is added beside the ships of whoever imports it, and the other tweaks are not', async () => {
  const { tab } = ownShipSaved(),
    friend = new Browser(JSON.parse(ownShip('theirs', 20)).files);
  await friend.edit(TALON).import(tab.edits.exportShip()!);
  assert.equal(ship(friend.config(), 'mine')?.name, `${shipped(TALON).name} II`);
  assert.equal(ship(friend.config(), 'theirs')?.crew, 20);
  assert.equal(friend.tweaks()?.[TEAMS], undefined);
});

test('a ship is exported as it is saved, which the editor says if it has been edited since', () => {
  const { tab } = ownShipSaved();
  tab.crew(40);
  assert.equal(JSON.parse(tab.edits.exportShip()!).files['config/ships/mine.json'].crew, 12);
  assertSaid(tab, 'Exported mine as it is saved (unsaved edits are not included)');
});

test('a copied ship has to be saved before it can be exported', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'Save mine first');
});

test("a ship of the game's that was not changed has nothing to export", () => {
  const tab = new Browser().edit(TALON);
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'as the game ships it', 'Change it or copy it first');
});

test("a ship can't be exported here from tweaks that a newer version of the game saved", () => {
  const { tab } = newerSaved();
  assert.equal(tab.edits.exportShip(), null);
  assert.ok(tab.said.includes('only that version can export them'), tab.said);
});

/** An own ship that no crew can be made for is saved, which the game lets be as long as it is off the ship list. */
function brokenShipOffTheList() {
  const broken = { ...shipped(TALON), id: 'mine', crew: -5 };
  return new Browser({ 'config/ships/mine.json': broken }).edit('config/ships/mine.json');
}

test('a ship that is off the ship list with a mistake in it is not exported, as nobody could import it', () => {
  const tab = brokenShipOffTheList();
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'Not exported: nobody could import mine', 'crew must be more than 0');
});

test('a ship that another tab has saved since is exported without a word of unsaved edits', () => {
  const b = new Browser({ [TALON]: { crew: 20 } }),
    tab = b.edit(TALON);
  b.put({ [TALON]: { crew: 30 } });
  assert.equal(JSON.parse(tab.edits.exportShip()!).files[TALON].crew, 30);
  assertSaid(tab, 'A friend can add it');
});

test('a ship whose tweak another tab has removed is not said to need saving', () => {
  const b = new Browser({ [TALON]: { crew: 20 } }),
    tab = b.edit(TALON);
  b.put({ [TEAMS]: { budgetStep: 10 } });
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'as the game ships it');
});

test('a copied ship that was deleted before it was saved is not said to be one of the game', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  tab.edits.restoreDefault();
  tab.edits.select('config/ships/mine.json');
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'mine is not saved');
});

test("a ship is not said to need saving if only its file's layout has changed", () => {
  const tab = new Browser().edit(TALON);
  tab.edits.edit(`${tab.text}\n`);
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'as the game ships it');
});

test('a ship is not said to need saving because of a half-typed edit of the sounds', () => {
  const tab = new Browser().edit(SOUND);
  tab.change('{', '{,');
  tab.edits.select(TALON);
  assert.equal(tab.edits.exportShip(), null);
  assertSaid(tab, 'as the game ships it');
});

/** The player has saved a Talon that plays a sound of their own, and has the sounds on show. */
function ownSoundSaved() {
  const zap = { ...Object.values<Json>(shipped(SOUND).sounds)[0], start: 'before' },
    primary = { ...shipped(TALON).primary, sound: 'zap' };
  return new Browser({ [TALON]: { primary }, [SOUND]: { sounds: { zap } } }).edit(SOUND);
}

test('a ship exported with a sound that has been edited since says that the edits are not included', () => {
  const tab = ownSoundSaved();
  tab.change('"start": "before"', '"start": "after"');
  tab.edits.select(TALON);
  assert.ok(tab.edits.exportShip()!.includes('"before"'));
  assertSaid(tab, 'unsaved edits are not included');
});

test('an edit of the sounds that is not about the ship is not mentioned when it is exported', () => {
  const tab = ownSoundSaved();
  tab.change('"masterVolume": 0.8', '"masterVolume": 0.5');
  tab.edits.select(TALON);
  assert.ok(tab.edits.exportShip());
  assertSaid(tab, 'A friend can add it');
});

test('exporting all tweaks says so', () => {
  const tab = new Browser({ [TALON]: { crew: 20 } }).edit(TALON);
  tab.edits.export();
  assert.equal(tab.said, 'Exported your saved tweaks.');
});

test('exporting all tweaks says that unsaved edits are left out', () => {
  const tab = new Browser({ [TALON]: { crew: 20 } }).edit(TALON);
  tab.crew(40);
  tab.edits.export();
  assert.equal(tab.said, 'Exported your saved tweaks (unsaved edits are not included).');
});

test('exporting all tweaks says nothing of an edit that was undone by hand', () => {
  const tab = new Browser({ [TALON]: { crew: 20 } }).edit(TALON),
    before = tab.text;
  tab.crew(40);
  tab.edits.edit(before);
  tab.edits.export();
  assert.equal(tab.said, 'Exported your saved tweaks.');
});

test('with no saved tweaks there is nothing to export', () => {
  const tab = new Browser().edit(TALON);
  assert.equal(tab.edits.export(), null);
  assert.equal(tab.said, 'You have no saved tweaks to export yet.');
});

test('the editor opens on the file that was open when a save loaded the page afresh', () => {
  const tab = new Browser().edit(TALON);
  tab.crew(30);
  tab.saveAndReload();
  assert.equal(tab.reloaded().edits.current, TALON);
});

test("another tab's editor opens on its own first file", () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.crew(30);
  tab.saveAndReload();
  assert.equal(b.edit().edits.current, 'config/game.json');
});

test('the editor opens on the first file if the ship that was open is gone with all the tweaks', () => {
  const { tab } = ownShipSaved();
  tab.edits.reset();
  assert.equal(tab.reloaded().edits.current, 'config/game.json');
});

test('a copied ship is a new ship for the game once it is saved', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  assert.deepEqual(tab.newShips, []);
  tab.save();
  assert.deepEqual(tab.newShips, ['mine']);
});

test('a later save of a ship that was copied before is no new ship', () => {
  const { tab } = ownShipSaved();
  tab.crew(40);
  tab.save();
  assert.deepEqual(tab.newShips, ['mine']);
});

test('a copied ship that was deleted again before the save is no new ship', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  tab.edits.restoreDefault();
  tab.save();
  assert.deepEqual(tab.newShips, []);
});

test('a copied ship that was left unsaved is not taken for one that is saved later', () => {
  const b = new Browser(),
    tab = b.edit(TALON);
  tab.edits.copyShip('mine');
  tab.edits.discard();
  b.put(JSON.parse(ownShip('mine', 20)).files);
  tab.edits.open(TALON);
  tab.crew(30);
  tab.save();
  assert.deepEqual(tab.newShips, []);
});

test('a new ship is not told of while the game can not play with it, but once it can', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.live = true;
  const { apply } = tab.edits;
  failToApply(tab, 'Your opponent is gone.');
  tab.edits.copyShip('mine');
  tab.save();
  assert.deepEqual(tab.newShips, []);
  tab.edits.apply = apply;
  tab.save();
  assert.deepEqual(tab.newShips, ['mine']);
});

test('of several copied ships the last that is still there is the new ship', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  tab.edits.copyShip('second');
  tab.edits.copyShip('third');
  tab.edits.restoreDefault();
  tab.save();
  assert.deepEqual(tab.newShips, ['second']);
});

test('a copied ship that was taken off the ship list is no new ship', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  tab.edits.select(SHIP_LIST);
  tab.edits.restoreDefault();
  tab.save();
  assert.deepEqual(tab.newShips, []);
});

test('a copied ship that was given another id in its file is the new ship by that id', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.copyShip('mine');
  tab.change('"id": "mine"', '"id": "other"');
  tab.save();
  assert.deepEqual(tab.newShips, ['other']);
});

test('the editor opens on the file that was open last, also if it was not saved', () => {
  const tab = new Browser().edit(TALON);
  tab.edits.select(SOUND);
  assert.equal(tab.reloaded().edits.current, SOUND);
});

test('the editor opens on the first file if what the browser kept is no file', () => {
  const tab = new Browser().edit(TALON);
  tab.storage.setItem('starMelee.tweakedFile', 'constructor');
  assert.equal(tab.reloaded().edits.current, 'config/game.json');
});

/** What a tab has to keep things in, in a browser that refuses to. */
const refusing: TabStorage = {
  getItem() {
    throw new Error('refused');
  },
  setItem() {
    throw new Error('refused');
  },
};

test('tweaks are saved and played with in a browser that refuses to remember which file was open', () => {
  const b = new Browser(),
    tab = new Tab(b, refusing);
  tab.edits.open();
  tab.edits.select(TALON);
  tab.crew(30);
  tab.saveAndReload();
  assert.equal(b.tweaks()?.[TALON].crew, 30);
});
