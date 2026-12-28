// The config editor's work (src/config-edits.ts), without its page: what is drafted, checked, saved and said.
// Its text box, buttons, keys and marks are tested in e2e/editor.spec.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { ConfigEdits, SHIP_LIST, type ListedFile } from '../src/config-edits.ts';
import { loadConfig } from '../src/config.ts';
import { CONFIG_VERSION } from '../src/migrations.ts';
import { TWEAKS_KEY, TweakStore, exportTweaks, tweakedReadJson } from '../src/tweaks.ts';
import type { Config, Json, TweakFiles } from '../src/types.ts';
import { readJson, memoryStorage } from './helpers.ts';

const TALON = 'config/ships/talon_interceptor.json', WEDGE = 'config/ships/dominion_wedge.json', TEAMS = 'config/teams.json';

/** The game's files, each read from the disk once. */
const texts = new Map<string, Promise<string>>();
const shipped = async (path: string): Promise<Json> => {
  if (!texts.has(path)) texts.set(path, readJson(path).then((v) => JSON.stringify(v), () => { throw new Error(`Could not load ${path} (404)`); }));
  return JSON.parse(await texts.get(path)!);
};

/** A player's browser: what it has saved, and its tabs. */
class Browser {
  saved = new Map<string, string>();
  storage = memoryStorage(this.saved);
  /** Answers for some of the server's files, in place of the real ones. */
  server: Record<string, () => Json> = {};

  constructor(tweaks?: TweakFiles) { if (tweaks) this.put(tweaks); }

  /** Save these tweaks, as another tab does. */
  put(tweaks: TweakFiles, configVersion = CONFIG_VERSION): void { this.saved.set(TWEAKS_KEY, exported(tweaks, configVersion)); }

  tweaks(): TweakFiles | null { return JSON.parse(this.saved.get(TWEAKS_KEY) ?? 'null')?.files ?? null; }

  /** The config that a page loaded now plays with. */
  async config(): Promise<Config> { return loadConfig(tweakedReadJson((path) => this.read(path), new TweakStore(this.storage).load())); }

  async read(path: string): Promise<Json> { return path in this.server ? this.server[path]() : shipped(path); }

  /** A tab with the editor open on this file. */
  async edit(path?: string): Promise<Tab> {
    const tab = new Tab(this);
    await tab.edits.open(path);
    return tab;
  }
}

class Tab {
  edits: ConfigEdits;
  reloads = 0;
  /** Whether a save may reload the page. */
  mayReload = true;
  failures: string[] = [];
  files: ListedFile[] = [];
  /** Files are answered once this is done. */
  gate: Promise<void> = Promise.resolve();

  constructor(browser: Browser) {
    this.edits = new ConfigEdits({
      view: { showFile() {}, showLoading() {}, showStatus() {}, showFiles: (files) => { this.files = files; } },
      readJson: async (path) => { await this.gate; return browser.read(path); },
      ships: [],
      apply: async () => 'They apply from the next match.',
      mayReload: () => this.mayReload,
      reload: () => { this.reloads++; },
      onFailed: (reason) => { this.failures.push(reason); },
      store: new TweakStore(browser.storage),
    });
  }

  get text(): string { return this.edits.text; }
  get said(): string { return this.edits.said.text; }

  change(from: string | RegExp, to: string): void {
    const text = this.text.replace(from, to);
    assert.notEqual(text, this.text, `no ${from}`);
    this.edits.edit(text);
  }

  crew(n: number): void { this.change(/"crew": \d+/, `"crew": ${n}`); }
  mass(n: number): void { this.change(/"mass": [\d.]+/, `"mass": ${n}`); }

  /** Wait until every save is done. */
  async done(): Promise<void> { while (this.edits.saving) await turn(); }

  async save(accepted?: string[]): Promise<void> { this.edits.save(accepted); await this.done(); }

  /** Save, which must load the page afresh: this tab's editor is gone. */
  async saveAndReload(): Promise<void> {
    await this.save();
    assert.equal(this.said, 'Saved. Reloading...');
    assert.equal(this.reloads, 1);
  }

  /** Save, and come back while that waits for the files held back. */
  async startSave(): Promise<void> { this.edits.save(); await turn(); }

  async import(text: string): Promise<void> { this.edits.import(new Blob([text])); await this.done(); }

  /** Hold back the config files asked for from now on, until the returned function is called, which waits for the saves too. */
  hold(): () => Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.gate = promise;
    return async () => { resolve(); await this.done(); };
  }
}

/** Let everything that can go on now do so. */
const turn = () => new Promise<void>((r) => { setImmediate(r); });
const exported = (files: TweakFiles, configVersion = CONFIG_VERSION): string => JSON.stringify(exportTweaks(files, configVersion));
const busy = (path: string) => () => { throw new Error(`Could not download ${path} (503)`); };
const ship = (config: Config, id: string) => config.ships.find((s) => s.id === id);
/** The editor's line of news says each of these, in this order. */
function assertSaid(tab: { said: string }, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = tab.said.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not in: ${tab.said}`);
    from = at + part.length;
  }
}

test('the editor lists every config file but the keys, which are on the Settings page', async () => {
  const tab = await new Browser().edit(TALON), listed = new Set((await tab.edits.fileList()).map((f) => f.path));
  const files = readdirSync('config').filter((name) => name.endsWith('.json')).map((name) => `config/${name}`);
  assert.deepEqual(files.filter((path) => !listed.has(path)), ['config/controls.json']);
});

test('invalid JSON and configs the game cannot load are refused', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json'), { text } = tab;
  tab.change('"width": 4800', '"width": 4800,,');
  await tab.save();
  assert.ok(tab.said.includes('not valid JSON'), tab.said);
  assert.ok(tab.edits.said.isError);

  await tab.edits.select(TALON);
  tab.change('"type": "projectile"', '"type": "bogus"');
  await tab.edits.select('config/game.json');
  tab.edits.edit(text);
  await tab.save();
  assertSaid(tab, 'couldn\'t load this config', 'primary.type must be "projectile", ', ', not "bogus"');
  assert.equal(b.tweaks(), null);
});

test('a null, which would be read as a removed field, is not saved', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.change(/"crew": \d+/, '"crew": null');
  await tab.save();
  assert.ok(tab.said.includes('null values can\'t be saved (at crew)'), tab.said);
  assert.equal(b.tweaks(), null);
});

test('saving or importing a config with a section that is none is refused', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json');
  await tab.import(exported({ 'config/game.json': { render: 5 } }));
  assert.ok(tab.said.includes('render must be an object, not 5'), tab.said);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), match: [] }));
  await tab.save();
  assert.ok(tab.said.includes('match must be an object, not a list of 0'), tab.said);
  assert.equal(b.tweaks(), null);
});

test('saving numbers too big to fight with is refused', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), radius: 1e308 }));
  await tab.save();
  assert.ok(tab.said.includes('radius is too big a number for the game'), tab.said);
  assert.equal(b.tweaks(), null);
});

/** The Talon has a cloak for a special, for which its signature is not made. */
const cloaked = (text: string): string => JSON.stringify({ ...JSON.parse(text), secondary: { type: 'cloak', name: 'Cloak', energyCost: 6, color: '#88ffcc' } });

test('a ship\'s special can be changed to another type without a question about its signature', async () => {
  const tab = await new Browser().edit(TALON);
  tab.edits.edit(cloaked(tab.text));
  await tab.saveAndReload();
});

test('a signature of the player\'s own that doesn\'t go with the ship is asked about', async () => {
  const tab = await new Browser().edit(TALON);
  tab.edits.edit(cloaked(tab.text.replace('Rock drill', 'Mine')));
  await tab.save();
  assert.ok(tab.said.startsWith('Not saved yet.') && tab.said.includes('signature is for an ability of the type "projectile"'), tab.said);
});

test('two saves in quick succession are both kept', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.mass(9.5);
  await tab.startSave();
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30, mass: 9.5 } });
  assert.equal(tab.reloads, 1, 'only the last one loads the page afresh');
  assert.equal(ship(await b.config(), 'talon_interceptor')?.mass, 9.5);
});

test('an import while a save is loading replaces it, but not what was typed after', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.edits.import(new Blob([exported({ [TALON]: { crew: 31 } })]));
  await turn();
  tab.mass(9.5);
  const typed = tab.text;
  await release();
  assert.ok(tab.said.startsWith('Imported'), tab.said);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31 } });
  assert.equal(tab.text, typed);
  assert.equal(tab.reloads, 0);
});

test('an import that waits for a save is not lost to its reload', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.edits.import(new Blob([exported({ [TALON]: { crew: 31 } })]));
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 31 } });
  assert.equal(tab.reloads, 1);
});

test('an import and a reset both drop the edits made before them', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.mayReload = false;
  tab.crew(30);
  await tab.import(exported({ [TALON]: { crew: 31 } }));
  assert.ok(tab.said.startsWith('Imported'), tab.said);
  assert.ok(tab.text.includes('"crew": 31'), tab.text);
  tab.crew(32);
  tab.edits.reset();
  await tab.done();
  assert.ok(tab.said.startsWith('All tweaks removed'), tab.said);
  assert.ok(tab.text.includes('"crew": 12'), tab.text);
  assert.equal(tab.edits.drafts.size, 0);
});

/** A setting was changed while the save of an earlier change was loading. `typed`: the text then. */
async function typedWhileSaving() {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  tab.mass(9.5);
  const typed = tab.text;
  await release();
  return { b, tab, typed };
}

test('edits typed while a save is loading are not lost to a reload', async () => {
  const { b, tab, typed } = await typedWhileSaving();
  assert.ok(tab.said.startsWith('Saved. They apply from the next match'), tab.said);
  assert.equal(tab.reloads, 0);
  assert.equal(tab.text, typed);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
});

test('a reset works at once, also while a save is under way', async () => {
  const { b, tab } = await typedWhileSaving(), release = tab.hold();
  await tab.startSave();
  tab.edits.reset();
  assert.equal(b.tweaks(), null, 'before the save under way gets its answer');
  await release();
  assert.equal(b.tweaks(), null, 'and after');
});

test('saving again before the page has reloaded adds to what was just saved', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.crew(30);
  await tab.save();
  assert.ok(tab.said.includes('Reloading'), tab.said);
  await tab.edits.select(TEAMS);
  tab.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  await tab.save();
  assert.ok(tab.said.includes('Reloading'), tab.said);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

test('a save the browser has no room for says so, and the next one still works', async (t) => {
  const b = new Browser(), tab = await b.edit(TALON);
  t.mock.method(b.storage, 'setItem', () => { throw new Error('The quota has been exceeded.'); }, { times: 1 });
  tab.crew(30);
  await tab.save();
  assert.ok(tab.said.includes('quota'), tab.said);
  assert.ok(tab.failures[0].includes('quota'), tab.failures[0]);
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
});

const MISSPELT = { [TALON]: { thurst: 300 } };
const SAYS_MISSPELT = 'talon_interceptor.json: thurst is not a setting the game knows (did you mean "thrust"?)';
/** A friend's tweaks with a misspelt setting were imported. */
async function misspeltImported() {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.import(exported(MISSPELT));
  return { b, tab };
}

test('a misspelt setting is asked about before it is saved', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.edits.edit(JSON.stringify({ ...JSON.parse(tab.text), ...MISSPELT[TALON] }));
  await tab.save();
  assert.ok(tab.said.includes(SAYS_MISSPELT), tab.said);
  assert.ok(tab.edits.said.offer);
  assert.equal(b.tweaks(), null);
});

test('a misspelt setting is let in on import, and pointed out', async () => {
  // A friend's tweaks can't be edited before they are in, so those are let in.
  const { tab } = await misspeltImported();
  assert.ok(tab.said.startsWith('Imported. ') && tab.said.includes(SAYS_MISSPELT), tab.said);
});

test('a misspelt setting does not get in the way of saving another file', async () => {
  const { b } = await misspeltImported(), next = await b.edit(TEAMS);
  next.change('"budgetStep": 5', '"budgetStep": 10');
  await next.saveAndReload();
  assert.deepEqual(b.tweaks(), { ...MISSPELT, [TEAMS]: { budgetStep: 10 } });
});

const CONTROLS = 'config/controls.json';
/** A save was asked for with one mistake that the game can live with: a key that does not exist. */
async function oneMistake() {
  const b = new Browser(), tab = await b.edit(CONTROLS);
  tab.change('"Escape"', '"Esc"');
  await tab.save();
  return { b, tab };
}
/** And again with a second: the same key twice. */
async function twoMistakes() {
  const all = await oneMistake();
  all.tab.change('"KeyM"', '"KeyT"');
  await all.tab.save();
  return all;
}
/** Those two were accepted, with a third made since. */
async function threeMistakes() {
  const all = await twoMistakes(), { tab } = all;
  tab.change('"KeyW"', '"KeyA"');
  await tab.save(tab.edits.doubts);
  return all;
}

test('a mistake that the game can live with is asked about before it is saved', async () => {
  const { b, tab } = await oneMistake();
  assert.ok(tab.said.includes('pause is "Esc", which is not the name of a key (did you mean "Escape"?)'), tab.said);
  assert.ok(tab.edits.said.offer);
  assert.equal(b.tweaks(), null);
});

test('another edit takes the offer back, as it was made for the text as it was', async () => {
  const { tab } = await oneMistake();
  tab.change('"KeyM"', '"KeyT"');
  assert.ok(!tab.edits.said.offer);
});

test('every mistake is asked about at once', async () => {
  const { tab } = await twoMistakes();
  assertSaid(tab, 'pause is "Esc"', 'mode is "KeyT", the same key as mute');
});

test('accepting the mistakes shown does not cover one made since, which is asked about alone', async () => {
  const { b, tab } = await threeMistakes();
  assert.ok(tab.said.includes('players[0].left is "KeyA", the same key as players[0].thrust'), tab.said);
  assert.ok(!tab.said.includes('Esc'), tab.said);
  assert.equal(b.tweaks(), null);
});

test('accepting the last mistake too saves them all', async () => {
  const { b, tab } = await threeMistakes();
  await tab.save(tab.edits.doubts);
  assert.ok(tab.said.startsWith('Saved.'), tab.said);
  assert.equal(b.tweaks()?.[CONTROLS].pause, 'Esc');
});

test('a save keeps what another tab saved since the editor opened', async () => {
  const b = new Browser(), tab = await b.edit(TALON), other = await b.edit(TEAMS);
  other.change(/"defaultBudget": \d+/, '"defaultBudget": 41');
  await other.saveAndReload();
  tab.crew(30);
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });
});

test('a save starts again from what another tab saved while it was being checked', async () => {
  const b = new Browser(), tab = await b.edit(TALON), release = tab.hold();
  tab.crew(30);
  await tab.startSave();
  b.put({ [TEAMS]: { defaultBudget: 41 } });
  await release();
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 }, [TEAMS]: { defaultBudget: 41 } });

  // Nor does it write over tweaks a newer version of the game has saved.
  const releaseAgain = tab.hold();
  tab.crew(31);
  await tab.startSave();
  b.put({ 'config/game.json': {} }, CONFIG_VERSION + 1);
  const newer = b.saved.get(TWEAKS_KEY);
  await releaseAgain();
  assert.ok(tab.failures[0].includes('newer version of the game'), tab.failures[0]);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

/** The editor is open, and then another tab, with a newer version of the game, saves. `newer`: what it saved. */
async function newerSaved() {
  const b = new Browser({ [TALON]: { crew: 20 } }), tab = await b.edit(TALON);
  b.put({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1);
  return { b, tab, newer: b.saved.get(TWEAKS_KEY) };
}

test('tweaks made for a newer version of the game are not imported, and those saved stay', async () => {
  const b = new Browser({ [TALON]: { crew: 20 } }), tab = await b.edit(TALON);
  await tab.import(exported({ [TALON]: { crew: 40 } }, CONFIG_VERSION + 1));
  assert.ok(tab.said.includes('made for a newer version'), tab.said);
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 20 } });
});

test('tweaks that a newer version of the game saved are not saved over', async () => {
  const { b, tab, newer } = await newerSaved();
  tab.crew(30);
  await tab.save();
  assert.ok(tab.said.includes('come from a newer version of the game, and this would overwrite them'), tab.said);
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('tweaks that a newer version of the game saved are not imported over', async () => {
  const { b, tab, newer } = await newerSaved();
  await tab.import(exported({ [TEAMS]: { budgetStep: 10 } }));
  assert.ok(tab.said.includes('this would overwrite them'), tab.said);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('tweaks that a newer version of the game saved can\'t be exported here', async () => {
  const { b, tab, newer } = await newerSaved();
  assert.equal(tab.edits.export(), null);
  assert.ok(tab.said.includes('only that version can export them'), tab.said);
  assert.equal(b.saved.get(TWEAKS_KEY), newer);
});

test('importing tweaks from an older version says what they lost, before playing with the rest', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.crew(99); // the import takes the place of this too
  // (Version 2 dropped roasts.minSpeed.)
  await tab.import(exported({ 'config/game.json': { roasts: { minSpeed: 5 } }, [TALON]: { crew: 30 } }, 1));
  assert.ok(tab.said.startsWith('Imported. These were made for an older config format: '), tab.said);
  assertSaid(tab, 'minSpeed', 'Press Save & reload to play with them.');
  assert.deepEqual(b.tweaks(), { [TALON]: { crew: 30 } });
  await tab.saveAndReload();
  assert.equal(ship(await b.config(), 'talon_interceptor')?.crew, 30);
});

test('a setting the game needs comes back when it is deleted, and one it can do without stays out', async () => {
  const b = new Browser(), tab = await b.edit('config/game.json');
  const { render: { starCount }, ...game } = JSON.parse(tab.text);
  tab.edits.edit(JSON.stringify({ ...game, centralBody: { ...game.centralBody, solarFlares: undefined }, render: {} }));
  await tab.saveAndReload();
  assert.deepEqual(b.tweaks(), { 'config/game.json': { centralBody: { solarFlares: null } } });
  const now = (await b.config()).game;
  assert.equal(now.render.starCount, starCount);
  assert.equal(now.centralBody.solarFlares, undefined);
});

const LATER = 'zealot_lantern';
/** A player copied a ship, in a version of the game that did not have `LATER` yet. */
async function copiedEarlier() {
  const all = await shipped(SHIP_LIST), b = new Browser();
  b.server[SHIP_LIST] = () => ({ ships: all.ships.filter((id: string) => id !== LATER) });
  const tab = await b.edit(TALON);
  assert.ok(await tab.edits.copyShip('mine'));
  await tab.saveAndReload();
  return b;
}

test('a copied ship is saved as one added to the ship list', async () => {
  const b = await copiedEarlier();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'] } });
  assert.equal(ship(await b.config(), LATER), undefined);
});

test('a ship the game gets later shows up for a player who copied one', async () => {
  const b = await copiedEarlier();
  b.server = {};
  const config = await b.config();
  assert.ok(ship(config, LATER));
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
});

test('in the editor the ship list with a copied ship is a list like any other', async () => {
  const b = await copiedEarlier();
  b.server = {};
  assert.deepEqual(JSON.parse((await b.edit(SHIP_LIST)).text).ships.slice(-2), [LATER, 'mine']);
});

test('ships added in two tabs are both kept in the ship list', async () => {
  const b = new Browser(), tab = await b.edit(TALON), other = await b.edit(TALON);
  await tab.edits.copyShip('mine'); // one tab's list is drafted before the other saves, and then saved after
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'theirs')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
});

test('a ship deleted while its save is under way stays deleted', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  tab.mayReload = false;
  const release = tab.hold();
  await tab.startSave();
  await tab.edits.restoreDefault(); // Delete ship
  await release();
  assert.ok(tab.said.startsWith('Saved'), tab.said);
  await tab.save();
  assert.equal(b.tweaks(), null, 'nothing left that differs from the game');
});

test('a ship taken off the list by hand stays off, even one that a save under way puts there', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  await tab.edits.select(SHIP_LIST);
  tab.change('"iron_swarm",', '');
  tab.mayReload = false;
  const release = tab.hold();
  await tab.startSave();
  tab.change(/,\s*"mine"/, '');
  await release();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'], removed: ['iron_swarm'] } });
  await tab.save();
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { removed: ['iron_swarm'] } });
});

test('a ship taken off the list by hand stays off after a save that could not be applied', async () => {
  const b = new Browser(), tab = await b.edit(TALON), { apply } = tab.edits;
  tab.mayReload = false;
  await tab.edits.copyShip('mine');
  await tab.edits.select(SHIP_LIST);
  tab.edits.apply = async () => { throw new Error('Could not download config/game.json'); };
  await tab.save();
  assert.equal(tab.said, 'Could not download config/game.json');
  assert.deepEqual(b.tweaks()?.[SHIP_LIST], { ships: { added: ['mine'] } });
  tab.edits.apply = apply;
  tab.change(/,\s*"mine"/, '');
  await tab.save();
  assert.equal(b.tweaks()?.[SHIP_LIST], undefined);
});

test("a ship another tab added and took away again doesn't stop this one saving", async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  const other = await b.edit(TALON);
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.edits.open(); // the editor reads what is saved again as it opens
  const again = await b.edit('config/ships/theirs.json');
  await again.edits.restoreDefault();
  await again.saveAndReload();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

test("another tab's ship can be deleted here", async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  await tab.edits.copyShip('mine');
  const other = await b.edit(TALON);
  await other.edits.copyShip('theirs');
  await other.saveAndReload();
  await tab.edits.open('config/ships/theirs.json');
  await tab.edits.restoreDefault();
  await tab.saveAndReload();
  const config = await b.config();
  assert.equal(ship(config, 'mine')?.name, 'Talon Interceptor II');
  assert.equal(ship(config, 'theirs'), undefined);
});

test('a first load that fails still lists the files to pick from', async () => {
  const b = new Browser(), PATH = 'config/game.json';
  b.server[PATH] = busy(PATH);
  const tab = await b.edit();
  assert.ok(tab.said.includes('game.json (503)'), tab.said);
  assert.ok(tab.files.some((f) => f.path === PATH));
  b.server = {};
  await tab.edits.select(PATH);
  assert.equal(tab.edits.shown, PATH);
  assert.ok(tab.text.includes('"arena"'), tab.text);
});

/** Another ship was picked, and its file failed to load. `before`: the text shown when it was. */
async function failedToLoad() {
  const b = new Browser(), tab = await b.edit(TALON), before = tab.text;
  b.server[WEDGE] = busy(WEDGE);
  const picked = tab.edits.select(WEDGE);
  assert.ok(tab.edits.loading);
  await picked;
  return { b, tab, before };
}

test('a file that fails to load is said so, and the one that was open stays', async () => {
  const { tab, before } = await failedToLoad();
  assertSaid(tab, 'dominion_wedge.json (503)', 'retry');
  assert.equal(tab.edits.current, TALON);
  assert.equal(tab.text, before);
  assert.ok(!tab.edits.loading);
});

test('a file that fails to load once is not taken for a ship of your own', async () => {
  const { b, tab } = await failedToLoad();
  b.server = {};
  await tab.edits.select(WEDGE);
  assert.equal(tab.edits.shown, WEDGE);
  assert.ok(tab.edits.defaultText.includes('"crew"'), 'Restore default, not Delete ship');
});

for (const [what, list, says] of [['that is empty', '', 'it has no "ships" list'], ['without a list of ships', '{}', 'it has no "ships" list'], ['that is not JSON', '{,', 'JSON']] as const) {
  test(`a ship list ${what} is pointed out by Copy ship and Delete ship, which change nothing`, async () => {
    const b = new Browser(), tab = await b.edit(TALON);
    await tab.edits.copyShip('mine');
    const mine = tab.text;
    await tab.edits.select(SHIP_LIST);
    tab.edits.edit(list);
    await tab.edits.select('config/ships/mine.json');
    assert.equal(await tab.edits.copyShip('another'), false);
    assertSaid(tab, 'ship list first: ', says);
    tab.edits.status('');
    await tab.edits.restoreDefault();
    assertSaid(tab, 'ship list first: ', says);
    assert.equal(tab.text, mine);
    assert.ok(!tab.files.some((f) => f.path === 'config/ships/another.json'));
  });
}

const MINE = 'config/ships/my_talon.json';
/** Copying under this id is refused, as there is such a ship. */
async function assertTaken(tab: Tab, id: string): Promise<void> {
  tab.edits.status('');
  assert.equal(await tab.edits.copyShip(id), false);
  assert.equal(tab.said, `There is already a ship called "${id}".`);
}
/** A ship was copied as "my_talon" and changed, but not saved. */
async function copiedMine() {
  const b = new Browser(), tab = await b.edit(TALON);
  assert.ok(await tab.edits.copyShip('my_talon'));
  assert.equal(tab.edits.shown, MINE);
  tab.crew(30);
  await tab.edits.select(TALON);
  return { b, tab };
}
/** It was saved, and then left the ship list: its file is all that is left of it. */
async function unlisted() {
  const { b, tab } = await copiedMine();
  await tab.edits.select(SHIP_LIST);
  await tab.save();
  assert.equal(b.tweaks()?.[MINE].crew, 30);
  await tab.edits.restoreDefault();
  await tab.edits.select(TALON);
  return { b, tab };
}

test('a ship cannot be copied under the id of one there is', async () => {
  const tab = await new Browser().edit(TALON);
  await assertTaken(tab, 'bastion_carrier');
  await assertTaken(tab, 'index'); // a file there is, though it is no ship in the list
  assert.equal(tab.edits.drafts.size, 0);
});

test('a ship cannot be copied under the id of one copied a moment ago and not saved yet', async () => {
  const { tab } = await copiedMine();
  await assertTaken(tab, 'my_talon');
});

test('a saved ship that has gone from the ship list keeps its id', async () => {
  const { tab } = await unlisted();
  await assertTaken(tab, 'my_talon');
});

test('a saved ship that has gone from the ship list is still there to pick', async () => {
  const { tab } = await unlisted();
  assert.ok(tab.files.some((f) => f.path === MINE && f.unlisted));
  await tab.edits.select(MINE);
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
});

test('once a ship is deleted, its id is free', async () => {
  const { tab } = await unlisted();
  await tab.edits.select(MINE);
  await tab.edits.restoreDefault();
  await tab.edits.select(TALON);
  assert.ok(await tab.edits.copyShip('my_talon'));
});

test('a ship cannot be copied under the id of one another tab has saved since the editor opened', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  b.put({ 'config/ships/theirs.json': { id: 'theirs' } });
  await assertTaken(tab, 'theirs');
});

test('Copy ship and the field help go by the text that is shown, also when what was saved could not be applied', async () => {
  const b = new Browser(), tab = await b.edit(TALON);
  tab.mayReload = false;
  tab.edits.apply = async () => { throw new Error('No answer.'); };
  tab.change('{', '{\n  "note": "a line more, so that every field moves down",');
  tab.crew(30);
  await tab.save(); // (which asks about the note)
  await tab.save(tab.edits.doubts);
  assert.equal(tab.said, 'No answer.');
  assert.equal(b.tweaks()?.[TALON].crew, 30);
  assert.equal(tab.edits.helpAt(tab.text.indexOf('"energyCost"') + 1)?.field, 'primary.energyCost');
  assert.ok(await tab.edits.copyShip('mine'));
  assert.ok(tab.text.includes('"crew": 30'), tab.text);
});

test('the editor explains the field under the cursor, in every kind of file', async () => {
  const tab = await new Browser().edit(TALON);
  const explains = (needle: string, field: string, doc: string) => {
    const help = tab.edits.helpAt(tab.text.indexOf(needle) + 1);
    assert.equal(help?.field, field);
    assert.ok(help!.doc.includes(doc), help!.doc);
  };
  explains('"energyCost"', 'primary.energyCost', 'Energy each use takes');
  await tab.edits.select(TEAMS);
  explains('"defaultBudget"', 'defaultBudget', 'The budget each player starts with');
  await tab.edits.select('config/game.json');
  explains('"gravitySoftening"', 'physics.gravitySoftening', 'Softens gravity');
  tab.change('{', '{,'); // half-typed
  explains('"gravitySoftening"', 'physics.gravitySoftening', 'Softens gravity');
});
