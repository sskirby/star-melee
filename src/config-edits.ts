// The config editor's work without its looks (those are in editor.ts): which file is being edited, the
// edits not saved yet, and checking, saving, importing and resetting tweaks. It needs no page, so
// test/config-edits.test.ts runs it in Node.
//
// Saving reloads the page so the whole game restarts from the tweaked config, unless that would interrupt
// something (see `use`), such as an online host's connection: then the game applies the tweaks in place,
// and an online host sends them on.

import { fromTweaks, loadConfig } from './config.ts';
import { describeProblems, problemText, type Problem } from './schema.ts';
import { TweakStore, applyTweak, tweakedReadJson, tweakFor, findNull, exportTweaks, parseTweaks } from './tweaks.ts';
import { jsonPathAt } from './jsonpath.ts';
import { fieldHelp } from './config-docs.ts';
import type { Json, ReadJson, ShipConfig, TweakFiles } from './types.ts';

const FIXED_FILES: [path: string, label: string][] = [
  ['config/game.json', 'Game rules'],
  ['config/sound.json', 'Sound'],
  ['config/net.json', 'Online play'],
  ['config/teams.json', 'Team battles'],
  ['config/gauntlet.json', 'Gauntlet'],
  ['config/campaign.json', 'Campaign'],
  ['config/missions.json', 'Missions and goals'],
  ['config/ships/index.json', 'Ship list'],
];
export const SHIP_LIST = 'config/ships/index.json';
const shipPath = (id: string) => `config/ships/${id}.json`;
const pretty = (value: Json) => (value === null || value === undefined ? '' : `${JSON.stringify(value, null, 2)}\n`);

/** The ships of a ship list's text. None if it is broken. */
function shipsIn(text: string | undefined): string[] {
  try {
    const ships = JSON.parse(text || 'null')?.ships;
    return Array.isArray(ships) ? ships : [];
  } catch { return []; }
}

/** The most mistakes to list under the text box. */
const MOST_PROBLEMS_LISTED = 8;

/** The game can be played with these drafts, but something in them is not right: the player decides. */
class Doubts extends Error {
  readonly problems: Problem[];
  /** What the player has let through already (problemText). */
  readonly accepted: string[];
  constructor(problems: Problem[], accepted: string[]) { super(describeProblems(problems)); this.problems = problems; this.accepted = accepted; }
}

/** A file the player can pick. `unlisted`: a ship that is not in the ship list. */
export interface ListedFile { path: string; label: string; ship?: boolean; unlisted?: boolean }

export interface Said { text: string; isError: boolean; offer: boolean }

/** What draws the edits. */
export interface EditsView {
  /** Another file is shown, or the same one again: draw its text and its marks. */
  showFile(): void;
  /** `loading` has changed. */
  showLoading(): void;
  showFiles(files: ListedFile[]): void;
  showStatus(said: Said): void;
}

export interface ConfigEditsOptions {
  view: EditsView;
  /** Reads the server's untweaked files. */
  readJson: ReadJson;
  /** The loaded ships (for names in the file list). */
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  /** Play with these tweaks without reloading the page. Returns what happened, for the editor to say. */
  apply: (files: TweakFiles) => Promise<string>;
  /** Whether reloading the page now would interrupt nothing (a match, or playing online). */
  mayReload: () => boolean;
  reload: () => void;
  /** A save was refused or could not be loaded, for this reason. */
  onFailed?: (reason: string) => void;
  /** No save is under way any more: its tweaks apply now, or could not be used. */
  onSettled?: () => void;
  store?: TweakStore;
}

export class ConfigEdits {
  view: EditsView;
  readJson: ReadJson;
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  apply: (files: TweakFiles) => Promise<string>;
  mayReload: () => boolean;
  reload: () => void;
  onFailed?: (reason: string) => void;
  onSettled?: () => void;
  store: TweakStore;
  /** Opened while hosting online: saved tweaks are applied without reloading, which would drop the connection. */
  live = false;
  /** Saves (or imports, or resets) still being checked or applied. They go on when the editor closes. */
  savesUnderWay = 0;
  /** Settles once the latest of them is done: they run one after another, so the last one made is the one that stays. */
  lastSave: Promise<void> = Promise.resolve();
  /** Path -> server file (or null if the server has none). */
  base = new Map<string, Json>();
  /** Path -> unsaved text. */
  drafts = new Map<string, string>();
  /** The ships the drafted ship list has had to choose from: any other that turns up saved is another tab's. */
  listSeen: string[] = [];
  /** The file being edited. */
  current: string | null = null;
  /** The file in the text box: the one before `current` while that loads. */
  shown: string | null = null;
  /** What is in the text box. It outlives its draft, which goes as soon as it is saved. */
  text = '';
  /** `current` is loading: nothing can be edited. */
  loading = false;
  /** The saved tweaks, as of the last open(). */
  saved: TweakFiles = {};
  /** The text of the file shown as the game ships it ('' if it doesn't), and as saved. */
  defaultText = '';
  savedText = '';
  /** What the status line says. */
  said: Said = { text: '', isError: false, offer: false };
  /** The mistakes that Save anyway accepts (problemText): those it was offered for, and those it accepted before. */
  doubts: string[] = [];

  constructor({ view, readJson, ships, apply, mayReload, reload, onFailed, onSettled, store = new TweakStore() }: ConfigEditsOptions) {
    this.view = view;
    this.readJson = readJson;
    this.ships = ships;
    this.apply = apply;
    this.mayReload = mayReload;
    this.reload = reload;
    this.onFailed = onFailed;
    this.onSettled = onSettled;
    this.store = store;
  }

  async open(path: string = this.current ?? FIXED_FILES[0][0]): Promise<void> {
    this.saved = this.store.load();
    await this.select(path);
  }

  async select(path: string): Promise<void> {
    this.current = path;
    // Nothing can be typed while the file loads: the box still shows the previous file,
    // and an edit now would be saved as this file's draft.
    this.setLoading(true);
    let base: Json, saved: string;
    try {
      base = await this.serverFile(path);
      saved = pretty(await this.effective(path));
    } catch (e) {
      if (this.current !== path) return;
      // Stay on the file in the box, if there is one.
      if (this.shown) { this.current = this.shown; this.setLoading(false); }
      this.status(`${(e as Error).message}. Pick the file again to retry.`, true);
      await this.listFiles(); // (on the first load there is no list yet to pick from)
      return;
    }
    if (this.current !== path) return; // another file was picked while this one loaded
    // Switch everything over at once, so the markers never compare one file with another.
    this.shown = path;
    this.defaultText = pretty(base);
    this.savedText = saved;
    this.text = this.drafts.get(path) ?? saved;
    this.setLoading(false);
    this.view.showFile();
    this.status('');
    await this.listFiles();
  }

  setLoading(loading: boolean): void {
    this.loading = loading;
    this.view.showLoading();
  }

  /** The player changed the text to this. */
  edit(text: string): void {
    if (this.current === SHIP_LIST) this.startList(this.text); // (what the player sees, saved or not: `savedText` is behind while a save can't be applied)
    this.text = text;
    this.drafts.set(this.current!, text);
    this.status('');
    void this.listFiles();
  }

  async listFiles(): Promise<void> { this.view.showFiles(await this.fileList()); }

  /** What the field at this place in the text is for. */
  helpAt(at: number): { field: string; doc: string } | null {
    if (!this.current) return null;
    const { text } = this;
    let value: Json;
    try { value = JSON.parse(text); } catch { value = this.base.get(this.current); } // half-typed: go by the server's file
    return fieldHelp(this.current, jsonPathAt(text, at), value);
  }

  /** Files to list: the fixed ones, then every ship in the (draft, saved or shipped) ship list. */
  async fileList(): Promise<ListedFile[]> {
    const ids: string[] = [];
    try { ids.push(...JSON.parse(this.drafts.get(SHIP_LIST) ?? 'null').ships); } catch { /* bad draft: fall back */ }
    if (!ids.length) ids.push(...((await this.effective(SHIP_LIST).catch(() => null))?.ships ?? []));
    const names = new Map(this.ships.map((s) => [s.id, s.name]));
    // Ship files that are tweaked or drafted but not listed still show, so they can be fixed or removed.
    const extra = [...new Set([...Object.keys(this.saved), ...this.drafts.keys()])]
      .filter((p) => p.startsWith('config/ships/') && p !== SHIP_LIST).map((p) => p.slice(13, -5));
    return [
      ...FIXED_FILES.map(([path, label]) => ({ path, label })),
      ...[...new Set([...ids, ...extra])].map((id) => ({ path: shipPath(id), label: names.get(id) ?? id, ship: true, unlisted: !ids.includes(id) })),
    ];
  }

  async serverFile(path: string): Promise<Json> {
    if (!this.base.has(path)) {
      let v = null;
      // Only a 404 says the game has no such file. Anything else may work next time, so don't remember it.
      try { v = await this.readJson(path); } catch (e) { if (!/\(404\)/.test((e as Error).message)) throw e; }
      this.base.set(path, v);
    }
    return structuredClone(this.base.get(path));
  }

  /** The file as the game loads it with the saved tweaks. */
  async effective(path: string, files: TweakFiles = this.saved): Promise<Json> {
    const base = await this.serverFile(path);
    if (!(path in files)) return base;
    return tweakedReadJson(async () => { if (base === null) throw new Error('missing'); return base; }, files)(path);
  }

  /** What the save button is called: online, saving applies the tweaks without reloading. */
  get saveName(): string { return this.live ? 'Save & apply' : 'Save & reload'; }

  /** Say this. `offer`: it is about mistakes that Save anyway would accept (`doubts`). */
  status(text: string, isError = false, offer = false): void {
    this.said = { text, isError, offer };
    this.view.showStatus(this.said);
  }

  /** About to draft the ship list, which reads `from` until then: note its ships, unless it is drafted already. */
  startList(from: string | undefined): void {
    if (!this.drafts.has(SHIP_LIST)) this.listSeen = shipsIn(from);
  }

  setDraft(path: string, value: Json): void {
    if (path === SHIP_LIST) this.startList(pretty(this.savedList(this.saved)));
    this.drafts.set(path, value === null ? '' : `${JSON.stringify(value, null, 2)}\n`);
  }

  async restoreDefault(): Promise<void> {
    const path = this.current!;
    const base = await this.serverFile(path);
    if (base === null) {
      // A ship that only exists as a tweak: remove it and take it off the ship list.
      const index = await this.shipList(); // before anything changes
      if (!index) return;
      this.setDraft(path, null);
      index.ships = index.ships.filter((id: string) => shipPath(id) !== path);
      this.setDraft(SHIP_LIST, index);
      await this.select(SHIP_LIST);
      this.status(`Ship removed. ${this.saveName} to keep it that way.`);
      return;
    }
    this.setDraft(path, base);
    await this.select(path);
    this.status(`Back to the default. ${this.saveName} to keep it.`);
  }

  /** The current draft of a file, parsed, or its effective value. */
  async draftValue(path: string): Promise<Json> {
    const draft = this.drafts.get(path);
    if (draft !== undefined) return draft.trim() ? JSON.parse(draft) : null;
    return this.effective(path);
  }

  /** The ship list as drafted or saved, to add a ship to or take one off. Null if it is broken, which the status then says. */
  async shipList(): Promise<Json> {
    let wrong = 'it has no "ships" list';
    try {
      const index = await this.draftValue(SHIP_LIST);
      if (Array.isArray(index?.ships)) return index;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      wrong = e.message;
    }
    this.status(`Fix the ship list first: ${wrong}.`, true);
    return null;
  }

  /** The ship list as these tweaks save it. */
  savedList(files: TweakFiles): { ships?: string[] } {
    const base = this.base.get(SHIP_LIST);
    return SHIP_LIST in files ? applyTweak(SHIP_LIST, base, files[SHIP_LIST]) : { ships: base?.ships };
  }

  /**
   * A drafted ship list is saved whole. So that it doesn't drop ships another tab has saved meanwhile, these
   * drafts with those added, given the tweaks `now` in the browser. Only what is saved gets them, not the draft:
   * the other tab may yet remove them again.
   */
  withNewShips(now: TweakFiles, drafts: Map<string, string>): Map<string, string> {
    const text = drafts.get(SHIP_LIST);
    const ships = shipsIn(text);
    const added = (this.savedList(now).ships ?? []).filter((id) => !this.listSeen.includes(id) && !ships.includes(id)
      && drafts.get(shipPath(id)) !== ''); // (not one deleted here)
    if (!text || !ships.length || !added.length) return drafts;
    return new Map(drafts).set(SHIP_LIST, pretty({ ...JSON.parse(text), ships: [...ships, ...added] }));
  }

  /** Draft the file being edited as a new ship. Whether it could. */
  async copyShip(id: string): Promise<boolean> {
    if (!/^[a-z0-9_-]+$/i.test(id)) { this.status('Give the new ship an id made of letters, digits, _ or -.', true); return false; }
    let ship: Json;
    try {
      ship = JSON.parse(this.text);
    } catch (e) { this.status(`Fix this file first: ${(e as Error).message}`, true); return false; }
    const index = await this.shipList();
    if (!index) return false;
    // A ship of the player's own may be missing from the list, or saved by another tab. (One just deleted has an empty draft.)
    const draft = this.drafts.get(shipPath(id)), own = draft === undefined ? shipPath(id) in this.store.load() : !!draft.trim();
    if (own || index.ships.includes(id) || (await this.serverFile(shipPath(id))) !== null) { this.status(`There is already a ship called "${id}".`, true); return false; }
    ship.id = id;
    ship.name = `${ship.name ?? id} II`;
    this.setDraft(shipPath(id), ship);
    index.ships = [...index.ships, id];
    this.setDraft(SHIP_LIST, index);
    await this.select(shipPath(id));
    this.status(`New ship "${id}" added to the ship list. Change it, then ${this.saveName}.`);
    return true;
  }

  /** These saved tweaks plus these drafts, checked the way the game will load them. Throws a readable error, but not for the mistakes `accepted`. */
  async candidate(saved: TweakFiles, drafts: Map<string, string>, accepted: string[]): Promise<TweakFiles> {
    const files = structuredClone(saved);
    for (const [path, text] of drafts) {
      let value: Json = null;
      if (text.trim()) {
        try { value = JSON.parse(text); } catch (e) { await this.select(path); throw new Error(`${path} is not valid JSON: ${(e as Error).message}`); }
        const nul = findNull(value);
        if (nul) { await this.select(path); throw new Error(`${path}: null values can't be saved (at ${nul}). Remove the field instead.`); }
      }
      const base = await this.serverFile(path);
      if (value === null && base !== null) { await this.select(path); throw new Error(`${path} can't be empty. Use Restore default instead.`); }
      const patch = value === null ? undefined : base === null ? value : tweakFor(path, base, value);
      if (patch === undefined) delete files[path];
      else files[path] = patch;
    }
    // What the game can live with is asked about, but only in the files being saved: not for a tweak saved long ago, nor
    // for the game's own signature of a ship, which no longer fits once the player has changed the ability it is for.
    const doubts = (await this.check(files)).filter((p) => !accepted.includes(problemText(p))
      && [...drafts.keys()].some((path) => p.where.startsWith(`${path}:`) && (p.where !== `${path}: signature` || files[path]?.signature !== undefined)));
    if (doubts.length) throw new Doubts(doubts, accepted);
    return files;
  }

  /** Throws a readable error if the game can't be played with these tweaks. Returns whatever else is wrong with them (but not with the game's own files). */
  async check(files: TweakFiles): Promise<Problem[]> {
    let harmless: Problem[] = [];
    try {
      await loadConfig(tweakedReadJson(this.readJson, files), (problems) => { harmless = problems; });
    } catch (e) {
      throw new Error(`The game couldn't load this config: ${(e as Error).message}`);
    }
    return fromTweaks(harmless, this.readJson);
  }

  /** Tweaks are being saved: what the game plays with may be about to change, even if the editor has closed. */
  get saving(): boolean { return this.savesUnderWay > 0; }

  failed(e: Error): void {
    if (e instanceof Doubts) {
      this.doubts = [...e.accepted, ...e.problems.map(problemText)];
      this.status(`Not saved yet. This would have no effect, or not the one you want:\n${describeProblems(e.problems, MOST_PROBLEMS_LISTED)}`, true, true);
    } else this.status(e.message, true);
    this.onFailed?.(e.message);
  }

  /** Do this save once the ones before it are done. */
  async whileSaving(work: () => Promise<void>): Promise<void> {
    this.savesUnderWay++;
    const mine = this.lastSave.then(work);
    this.lastSave = mine.catch(() => {});
    try {
      await mine;
    } finally {
      this.savesUnderWay--;
      if (!this.saving) this.onSettled?.();
    }
  }

  /** Save the drafts as they are now: what is typed while this one is under way stays a draft. `accepted`: mistakes to save all the same. */
  save(accepted: string[] = []): void {
    const drafts = new Map(this.drafts), live = this.live;
    void this.whileSaving(() => this.saveDrafts(drafts, live, accepted));
  }

  /** These drafts are saved: they are drafts no more, except any edited since. */
  forget(drafts: Map<string, string>): void {
    for (const [path, text] of drafts) if (this.drafts.get(path) === text) this.drafts.delete(path);
  }

  /** The tweaks saved in this browser at this moment, to save others on top of. Throws if that would lose some. */
  stored(): TweakFiles {
    const files = this.store.load();
    if (this.store.newer) throw new Error('Your saved tweaks come from a newer version of the game, and this would overwrite them. To do without them, copy any edits you want to keep, then use Reset all tweaks.');
    return files;
  }

  async saveDrafts(drafts: Map<string, string>, live: boolean, accepted: string[]): Promise<void> {
    let files: TweakFiles;
    try {
      // On top of what is saved now, not when the editor opened: another tab may have saved some since.
      // Checking takes a while, so if another tab saves meanwhile, start again from that.
      for (let saved = this.stored(), now; ; saved = now) {
        files = await this.candidate(saved, this.withNewShips(saved, drafts), accepted);
        now = this.stored();
        if (JSON.stringify(now) === JSON.stringify(saved)) break;
      }
      this.store.save(files);
    } catch (e) {
      this.failed(e as Error);
      return;
    }
    // A list drafted on from this one has had its ships too: one taken off since stays off.
    this.listSeen = [...this.listSeen, ...shipsIn(drafts.get(SHIP_LIST))];
    this.forget(drafts);
    await this.use(files, 'Saved', live);
  }

  /**
   * Saved tweaks take effect: reload the page, or hand them to the game if a reload would lose something. That is
   * when they were saved while hosting (`live`) or the player has started playing since, when another save waits
   * for this one, and when something was edited meanwhile. `done` says what was done.
   */
  async use(files: TweakFiles, done: string, live: boolean): Promise<void> {
    this.saved = files;
    if (!live && this.mayReload() && this.savesUnderWay === 1 && !this.drafts.size) {
      this.status(`${done}. Reloading...`);
      this.reload();
      return;
    }
    try {
      const said = await this.apply(files);
      await this.select(this.current!); // the marks now show the saved file
      this.status(`${done}. ${said}`);
    } catch (e) {
      this.failed(e as Error);
    }
  }

  /** Play with the tweaks in this file, in place of the saved ones and the drafts as they are now. */
  import(file: Blob): void {
    const drafts = new Map(this.drafts), live = this.live;
    void this.whileSaving(() => this.importTweaks(file, drafts, live));
  }

  async importTweaks(file: Blob, drafts: Map<string, string>, live: boolean): Promise<void> {
    let files: TweakFiles;
    const notes: string[] = [];
    try {
      const parsed = parseTweaks(await file.text());
      files = parsed.files;
      if (parsed.warnings.length) notes.push(`These were made for an older config format: ${parsed.warnings.join(' ')}`);
      const harmless = await this.check(files);
      if (harmless.length) notes.push(`Something in them is not right: ${describeProblems(harmless)}`);
      this.stored(); // the saved ones are replaced, but not if they come from a newer version
      this.store.save(files);
    } catch (e) {
      this.failed(e as Error);
      return;
    }
    this.forget(drafts);
    if (notes.length) {
      // Show what an older export lost, or what has no effect, before reloading away from it.
      this.saved = files;
      await this.select(this.current!);
      this.status(`Imported. ${notes.join('\n')}\nPress ${this.saveName} to play with them.`, true);
      return;
    }
    await this.use(files, 'Imported', live);
  }

  /** The saved tweaks as a file's text, to share or keep. Null if there are none it can give, which the status then says. */
  export(): string | null {
    const files = this.store.load();
    if (this.store.newer) { this.status('Your saved tweaks come from a newer version of the game, so only that version can export them.', true); return null; }
    if (!Object.keys(files).length) { this.status('You have no saved tweaks to export yet.', true); return null; }
    this.status(this.drafts.size ? 'Exported your saved tweaks (unsaved edits are not included).' : 'Exported your saved tweaks.');
    return `${JSON.stringify(exportTweaks(files), null, 2)}\n`;
  }

  /** Drop the drafts and every saved tweak. */
  reset(): void {
    const { live } = this;
    this.drafts.clear();
    this.store.clear(); // at once, whatever is still loading...
    void this.whileSaving(async () => {
      this.store.clear(); // ...and again, as an earlier save may have stored its tweaks meanwhile
      await this.use({}, 'All tweaks removed', live);
    });
  }
}
