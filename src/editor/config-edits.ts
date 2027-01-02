// The config editor's work without its looks (those are in editor.ts): which file is being edited, the
// edits not saved yet, and checking, saving, importing and resetting tweaks. It needs no page, so
// unit/src/editor/config-edits.test.ts runs it in Node.
//
// Saving reloads the page so the whole game restarts from the tweaked config, unless the player hosts online, whose
// connection that would drop: then the game applies the tweaks in place, and sends them on (see `use`).

import { loadConfig } from '../config/config.ts';
import { addTweaks, type Clash, type Side } from '../config/add-tweaks.ts';
import { describeProblems, problemText, show, type Problem } from '../config/schema.ts';
import {
  SHIP_LIST,
  TweakStore,
  applyTweak,
  tweakedReadJson,
  tweakFor,
  findNull,
  exportTweaks,
  parseTweaks,
  checkTweakFiles,
} from '../config/tweaks.ts';
import { shipTweaks, SOUNDS } from '../config/ship-tweaks.ts';
import { browserStorage, keepIn } from '../browser/storage.ts';
import { jsonPathAt } from './jsonpath.ts';
import { fieldHelp } from '../config/config-docs.ts';
import type { Json, ReadJson, ShipConfig, TweakFiles } from '../config/types.ts';
import { unknownEntries } from '../config/list-tweaks.ts';
import { sameJson } from '../config/merge-patch.ts';
import { isObject } from '../maths/util.ts';

const FIXED_FILES: [path: string, label: string][] = [
  ['config/game.json', 'Game rules'],
  [SOUNDS, 'Sound'],
  ['config/net.json', 'Online play'],
  ['config/teams.json', 'Melee teams'],
  ['config/gauntlet.json', 'Gauntlet'],
  ['config/campaign.json', 'Campaign'],
  ['config/missions.json', 'Missions and goals'],
  [SHIP_LIST, 'Ship list'],
];
const SHIPS_FOLDER = 'config/ships/';
/** Is it in the ships' folder, as every ship's file is, and the ship list? */
export const isInShips = (path: string): boolean => path.startsWith(SHIPS_FOLDER);

/** What the file that was open is kept under. */
const FILE_KEY = 'starMelee.tweakedFile';

/** The most mistakes, or clashes of an import, to list under the text box. */
const MOST_PROBLEMS_LISTED = 8;

/** The game can be played with these drafts, but something in them is not right: the player decides. */
class Doubts extends Error {
  readonly problems: Problem[];
  /** What the player has let through already (problemText). */
  readonly accepted: string[];
  constructor(problems: Problem[], accepted: string[]) {
    super(describeProblems(problems));
    this.problems = problems;
    this.accepted = accepted;
  }
}

/** A file of tweaks that was read. */
type Imported = ReturnType<typeof parseTweaks>;

/** A file the player can pick. `unlisted`: a ship that is not in the ship list. */
export interface ListedFile {
  path: string;
  label: string;
  ship?: boolean;
  unlisted?: boolean;
}

/** What a message has buttons for: saving despite mistakes, or whose tweaks count where an import clashes. */
export type Offer = 'saveAnyway' | 'pickSide';

export interface Said {
  text: string;
  isError: boolean;
  offer?: Offer;
}

/** What draws the edits. */
export interface EditsView {
  /** Another file is shown, or the same one again: draw its text and its marks. */
  showFile(): void;
  showFiles(files: ListedFile[]): void;
  showStatus(said: Said): void;
}

export interface ConfigEditsOptions {
  view: EditsView;
  /** Reads the game's own files, without tweaks. */
  readJson: ReadJson;
  /** The loaded ships (for names in the file list). */
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  /** Play with these tweaks without reloading the page. Returns what happened, for the editor to say. */
  apply: (files: TweakFiles) => string;
  reload: () => void;
  /** This new ship, the last one that was copied, is saved and on the ship list, and the page is about to load afresh, or plays with it already. */
  onNewShip: (id: string) => void;
  store?: TweakStore;
  /** Keeps which file was open over a reload, for this tab alone. */
  tab?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export class ConfigEdits {
  view: EditsView;
  readJson: ReadJson;
  ships: Pick<ShipConfig, 'id' | 'name'>[];
  apply: (files: TweakFiles) => string;
  reload: () => void;
  onNewShip: (id: string) => void;
  store: TweakStore;
  private readonly tab: ConfigEditsOptions['tab'];
  /** Opened while hosting online: saved tweaks are applied without reloading, which would drop the connection. */
  live = false;
  /** Path -> the game's own file (or null if it has none). */
  base = new Map<string, Json>();
  /** Path -> unsaved text. */
  drafts = new Map<string, string>();
  /** The ships the drafted ship list has had to choose from: any other that turns up saved is another tab's. */
  listSeen: string[] = [];
  /** The file to import that is being read: the last one picked. */
  private reading: Blob | null = null;
  /** The file being edited. */
  current: string | null = null;
  /** What is in the text box. It outlives its draft, which goes as soon as it is saved. */
  text = '';
  /** The saved tweaks, as of the last open(). */
  saved: TweakFiles = {};
  /** The text of the file shown as the game ships it ('' if it doesn't), and as saved. */
  defaultText = '';
  savedText = '';
  /** What the status line says. */
  said: Said = { text: '', isError: false };
  /** The mistakes that Save anyway accepts (problemText): those it was offered for, and those it accepted before. */
  doubts: string[] = [];
  /** The files of the ships that were copied since the last save, in that order. */
  private copies: string[] = [];
  /** The import that waits for the player to pick a side, for as long as the message that asks is there. */
  private clashing: { imported: Imported; clashes: Clash[]; question: string } | null = null;

  constructor({
    view,
    readJson,
    ships,
    apply,
    reload,
    onNewShip,
    store = new TweakStore(),
    tab = browserStorage('sessionStorage'),
  }: ConfigEditsOptions) {
    this.view = view;
    this.readJson = readJson;
    this.ships = ships;
    this.apply = apply;
    this.reload = reload;
    this.onNewShip = onNewShip;
    this.store = store;
    this.tab = tab;
  }

  /** Open this file, or the one that was open last, also before the page loaded afresh. */
  open(path?: string): void {
    this.saved = this.store.load();
    this.select(path ?? this.fileToOpen());
  }

  /** The one that was open last, or the first if that is not there, as a ship that is gone with its tweak. */
  private fileToOpen(): string {
    const last = this.current ?? this.fileBeforeReload(),
      files = this.fileList().map(({ path }) => path);
    return last !== null && files.includes(last) ? last : files[0];
  }

  private fileBeforeReload(): string | null {
    try {
      return this.tab?.getItem(FILE_KEY) ?? null;
    } catch {
      return null;
    }
  }

  /** The editor closes: whatever isn't saved goes, and so does a file still being read for an import, as a match may be on by then. */
  discard(): void {
    this.reading = null;
    this.clashing = null;
    this.copies = [];
    this.drafts.clear();
  }

  /** Would closing the editor lose anything? (Not a change that was undone by hand.) */
  get unsaved(): boolean {
    return [...this.drafts].some(([path, text]) => text !== pretty(this.effective(path)));
  }

  select(path: string): void {
    this.current = path;
    this.rememberFile(path);
    this.defaultText = pretty(this.shippedFile(path));
    this.savedText = pretty(this.effective(path));
    this.text = this.drafts.get(path) ?? this.savedText;
    this.view.showFile();
    this.status('');
    this.listFiles();
  }

  /** For when the page has loaded afresh. */
  private rememberFile(path: string): void {
    try {
      keepIn(this.tab ?? null, FILE_KEY, path, 'sessionStorage');
    } catch {
      /* then the editor opens on its first file */
    }
  }

  /** The player changed the text to this. */
  edit(text: string): void {
    if (this.current === SHIP_LIST) this.startList(this.text); // (what the player sees, saved or not: `savedText` is behind while a save can't be applied)
    this.text = text;
    this.drafts.set(this.current!, text);
    this.status('');
    this.listFiles();
  }

  listFiles(): void {
    this.view.showFiles(this.fileList());
  }

  /** What the field at this place in the text is for. */
  helpAt(at: number): { field: string; doc: string } | null {
    if (!this.current) return null;
    const { text } = this;
    let value: Json;
    try {
      value = JSON.parse(text);
    } catch {
      value = this.base.get(this.current);
    } // half-typed: go by the game's own file
    return fieldHelp(this.current, jsonPathAt(text, at), value);
  }

  /** Files to list: the fixed ones, then every ship in the (draft, saved or shipped) ship list. */
  fileList(): ListedFile[] {
    const ids = this.listedShips();
    const names = new Map(this.ships.map((s) => [s.id, s.name]));
    return [
      ...FIXED_FILES.map(([path, label]) => ({ path, label })),
      ...[...new Set([...ids, ...this.editedShips()])].map((id) => ({
        path: shipPath(id),
        label: names.get(id) ?? id,
        ship: true,
        unlisted: !ids.includes(id),
      })),
    ];
  }

  /** The ships of the drafted ship list, or else of the one the game loads. */
  private listedShips(): string[] {
    const ids: string[] = [];
    try {
      ids.push(...JSON.parse(this.drafts.get(SHIP_LIST) ?? 'null').ships);
    } catch {
      /* bad draft: fall back */
    }
    if (!ids.length)
      try {
        ids.push(...this.effective(SHIP_LIST).ships);
      } catch {
        /* saved as something else: none */
      }
    return ids;
  }

  /** The ships whose files are tweaked or drafted. One that is not listed still shows, so it can be fixed or removed. */
  private editedShips(): string[] {
    return [...new Set([...Object.keys(this.saved), ...this.drafts.keys()])]
      .filter((p) => isInShips(p) && p !== SHIP_LIST)
      .map(idInShipPath);
  }

  shippedFile(path: string): Json {
    if (!this.base.has(path)) {
      let file: Json = null;
      try {
        file = this.readJson(path);
      } catch {
        /* the game has none */
      }
      this.base.set(path, file);
    }
    return structuredClone(this.base.get(path));
  }

  /** The file as the game loads it with the saved tweaks. */
  effective(path: string, files: TweakFiles = this.saved): Json {
    const base = this.shippedFile(path);
    if (!(path in files)) return base;
    return tweakedReadJson(() => {
      if (base === null) throw new Error('missing');
      return base;
    }, files)(path);
  }

  /** What the save button is called: online, saving applies the tweaks without reloading. */
  get saveName(): string {
    return this.live ? 'Save & apply' : 'Save & reload';
  }

  /** Say this, and offer this with it. What the last message offered is off. */
  status(text: string, { isError = false, offer }: { isError?: boolean; offer?: Offer } = {}): void {
    if (offer !== 'pickSide') this.clashing = null;
    this.said = { text, isError, offer };
    this.view.showStatus(this.said);
  }

  /** About to draft the ship list, which reads `from` until then: note its ships, unless it is drafted already. */
  startList(from: string | undefined): void {
    if (!this.drafts.has(SHIP_LIST)) this.listSeen = shipsIn(from);
  }

  setDraft(path: string, value: Json): void {
    if (path === SHIP_LIST) this.startList(pretty(this.savedList(this.saved)));
    this.drafts.set(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  restoreDefault(): void {
    const path = this.current!;
    const base = this.shippedFile(path);
    if (base === null) {
      this.deleteShip(path);
      return;
    }
    this.setDraft(path, base);
    this.select(path);
    this.status(`Back to the default. ${this.saveName} to keep it.`);
  }

  /** A ship that only exists as a tweak has no default: remove it and take it off the ship list. */
  private deleteShip(path: string): void {
    const index = this.shipList(); // before anything changes
    if (!index) return;
    this.draftRemoval(path);
    index.ships = index.ships.filter((id: string) => shipPath(id) !== path);
    this.setDraft(SHIP_LIST, index);
    this.select(SHIP_LIST);
    this.status(`Ship removed. ${this.saveName} to keep it that way.`);
  }

  /** An empty draft takes the file away. */
  private draftRemoval(path: string): void {
    this.drafts.set(path, '');
  }

  /** The current draft of a file, parsed, or its effective value. */
  draftValue(path: string): Json {
    const draft = this.drafts.get(path);
    if (draft !== undefined) return draft.trim() ? JSON.parse(draft) : null;
    return this.effective(path);
  }

  /** The ship list as drafted or saved, to add a ship to or take one off. Null if it is broken, which the status then says. */
  shipList(): Json {
    let wrong = 'it has no "ships" list';
    try {
      const index = this.draftValue(SHIP_LIST);
      if (Array.isArray(index?.ships)) return index;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      wrong = e.message;
    }
    this.status(`Fix the ship list first: ${wrong}.`, { isError: true });
    return null;
  }

  /** The ship list as these tweaks save it. */
  savedList(files: TweakFiles): { ships?: string[] } {
    const base = this.shippedFile(SHIP_LIST);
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
    const added = (this.savedList(now).ships ?? []).filter(
      (id) => !this.listSeen.includes(id) && !ships.includes(id) && drafts.get(shipPath(id)) !== '',
    ); // (not one deleted here)
    if (!text || !ships.length || !added.length) return drafts;
    return new Map(drafts).set(SHIP_LIST, pretty({ ...JSON.parse(text), ships: [...ships, ...added] }));
  }

  /** Draft the file being edited as a new ship. Whether it could. */
  copyShip(id: string): boolean {
    if (!/^[a-z0-9_-]+$/i.test(id)) {
      this.status('Give the new ship an id made of letters, digits, _ or -.', { isError: true });
      return false;
    }
    const ship = this.shipToCopy();
    if (!ship) return false;
    const index = this.shipList();
    if (!index) return false;
    if (this.isTaken(id, index.ships)) {
      this.status(`There is already a ship called "${id}".`, { isError: true });
      return false;
    }
    this.addShip(id, ship, index);
    return true;
  }

  /** The ship in the text box. Null if it holds none, which the status then says. */
  private shipToCopy(): Json {
    let ship: Json;
    try {
      ship = JSON.parse(this.text);
    } catch (e) {
      this.status(`Fix this file first: ${(e as Error).message}`, { isError: true });
      return null;
    }
    if (!isObject(ship)) {
      this.status('Fix this file first: a ship is an object, in { }.', { isError: true });
      return null;
    }
    return ship;
  }

  /** Is there a ship of this id? One of the player's own may be missing from the list, or saved by another tab. (One just deleted has an empty draft.) */
  private isTaken(id: string, listed: string[]): boolean {
    const draft = this.drafts.get(shipPath(id)),
      own = draft === undefined ? shipPath(id) in this.store.load() : !!draft.trim();
    return own || listed.includes(id) || this.shippedFile(shipPath(id)) !== null;
  }

  /** Draft this copy of a ship as a new one with this id, put it on the ship list, and show it. */
  private addShip(id: string, ship: Json, index: Json): void {
    ship.id = id;
    ship.name = `${ship.name ?? id} II`;
    this.setDraft(shipPath(id), ship);
    index.ships = [...index.ships, id];
    this.setDraft(SHIP_LIST, index);
    this.copies.push(shipPath(id));
    this.select(shipPath(id));
    this.status(`New ship "${id}" added to the ship list. Change it, then ${this.saveName}.`);
  }

  /** These saved tweaks plus these drafts, checked the way the game will load them. Throws a readable error, but not for the mistakes `accepted`. */
  candidate(saved: TweakFiles, drafts: Map<string, string>, accepted: string[]): TweakFiles {
    const files = structuredClone(saved);
    for (const [path, text] of drafts) this.addDraft(files, path, text);
    const doubts = this.doubtsAbout(files, drafts, accepted);
    if (doubts.length) throw new Doubts(doubts, accepted);
    return files;
  }

  /** Put what this draft changes into the tweaks, or take the file's tweak out if it changes nothing. */
  private addDraft(files: TweakFiles, path: string, text: string): void {
    const value = this.valueToSave(path, text);
    const base = this.shippedFile(path);
    if (value === null && base !== null) this.refuse(path, `${path} can't be empty. Use Restore default instead.`);
    const patch = tweakOf(path, base, value);
    if (patch === undefined) delete files[path];
    else files[path] = patch;
  }

  /** What a draft's text says, null if it is empty. Refuses what can't be saved. */
  private valueToSave(path: string, text: string): Json {
    if (!text.trim()) return null;
    let value: Json;
    try {
      value = JSON.parse(text);
    } catch (e) {
      this.refuse(path, `${path} is not valid JSON: ${(e as Error).message}`);
    }
    const nul = findNull(value);
    if (nul) this.refuse(path, `${path}: null values can't be saved (at ${nul}). Remove the field instead.`);
    return value;
  }

  /** Show the file that can't be saved, and say why. */
  private refuse(path: string, why: string): never {
    this.select(path);
    throw new Error(why);
  }

  /**
   * What the game can live with is asked about, but only in the files being saved, not for a tweak saved long ago.
   * `accepted`: what the player has let through already.
   */
  private doubtsAbout(files: TweakFiles, drafts: Map<string, string>, accepted: string[]): Problem[] {
    return this.check(files).filter(
      (p) => !accepted.includes(problemText(p)) && [...drafts.keys()].some((path) => isOfDraft(p, path, files[path])),
    );
  }

  /** Throws a readable error if the game can't be played with these tweaks. Returns whatever else is wrong with them. */
  check(files: TweakFiles): Problem[] {
    let harmless: Problem[] = [];
    try {
      loadConfig(tweakedReadJson(this.readJson, files), (problems) => {
        harmless = problems;
      });
    } catch (e) {
      throw new Error(`The game couldn't load this config: ${(e as Error).message}`);
    }
    return harmless;
  }

  failed(e: Error): void {
    if (e instanceof Doubts) {
      this.doubts = [...e.accepted, ...e.problems.map(problemText)];
      this.status(
        `Not saved yet. This would have no effect, or not the one you want:\n${describeProblems(e.problems, MOST_PROBLEMS_LISTED)}`,
        { isError: true, offer: 'saveAnyway' },
      );
    } else this.status(e.message, { isError: true });
  }

  /** The tweaks saved in this browser at this moment, to save others on top of. Throws if that would lose some. */
  stored(): TweakFiles {
    const files = this.store.load();
    if (this.store.newer)
      throw new Error(
        'Your saved tweaks come from a newer version of the game, and this would overwrite them. To do without them, copy any edits you want to keep, then use Reset all tweaks.',
      );
    return files;
  }

  /** Save the drafts, and play with them. `accepted`: mistakes to save all the same. */
  save(accepted: string[] = []): void {
    if (this.reading) {
      this.status('Still reading the file to import. Save once it is in.', { isError: true });
      return;
    } // (the reload would lose it)
    if (this.clashing) {
      this.view.showStatus(this.said); // (it would lose that too: the question comes into view again)
      return;
    }
    let files: TweakFiles;
    try {
      const saved = this.stored(); // (another tab may have saved some since the editor opened)
      files = this.candidate(saved, this.withNewShips(saved, this.drafts), accepted);
      this.store.save(files);
    } catch (e) {
      this.failed(e as Error);
      return;
    }
    this.drafts.clear();
    this.use(files, 'Saved');
  }

  /** Saved tweaks take effect: reload the page, or hand them to the game when hosting online (`live`). `done` says what was done. */
  use(files: TweakFiles, done: string): void {
    this.saved = files;
    if (!this.live) {
      this.status(`${done}. Reloading...`);
      this.tellOfNewShip();
      this.reload();
      return;
    }
    try {
      const said = this.apply(files);
      this.tellOfNewShip();
      this.select(this.current!); // the marks now show the saved file
      this.status(`${done}. ${said}`);
    } catch (e) {
      this.failed(e as Error);
    }
  }

  private tellOfNewShip(): void {
    const listed = (this.savedList(this.saved).ships ?? []).map(shipPath),
      last = this.copies.findLast((path) => listed.includes(path)); // (not one that was deleted again)
    this.copies = [];
    if (last) this.onNewShip(this.effective(last).id); // (the player may have given it another id than its file's)
  }

  /** Add the tweaks in this file to the saved ones, and play with them. */
  async import(file: Blob): Promise<void> {
    this.status(''); // (a question about another import is off)
    this.reading = file;
    try {
      const text = await file.text();
      if (this.reading !== file) return; // (another was picked since, all tweaks reset, or the editor closed)
      if (this.unsaved)
        throw new Error(
          `Not imported, as you have changes that are not saved yet. ${this.saveName}, then import it again.`,
        );
      this.addOrAsk(parseTweaks(text));
    } catch (e) {
      if (this.reading === file) this.failed(e as Error);
    } finally {
      if (this.reading === file) this.reading = null;
    }
  }

  /** Add imported tweaks to the saved ones and play with them, or ask whose count where both changed the same. Throws a readable error if they can't be added. */
  private addOrAsk(imported: Imported): void {
    this.check(imported.files);
    const { files, clashes } = this.withSaved(imported, 'mine');
    if (clashes.length) this.askForSide(imported, clashes);
    else this.playWithImport(imported, files);
  }

  /** The player has picked whose tweaks count where the import clashes with the saved ones. */
  settle(side: Side): void {
    if (!this.clashing) return;
    const { imported, clashes: asked } = this.clashing;
    try {
      const { files, clashes } = this.withSaved(imported, side);
      if (!clashes.length || sameJson(clashes, asked)) this.playWithImport(imported, files);
      else this.askForSide(imported, clashes); // (another tab has saved something meanwhile)
    } catch (e) {
      this.status(`${(e as Error).message}\nYou can still pick the other one.`, { isError: true, offer: 'pickSide' });
    }
  }

  /** The saved tweaks with the imported ones added. */
  private withSaved({ files }: Imported, winner: Side): ReturnType<typeof addTweaks> {
    return addTweaks(this.stored(), files, { winner, shippedFile: (path) => this.shippedFile(path) });
  }

  /** Save `files`, the saved tweaks with the imported ones added, and play with them. Throws a readable error if that can't be. */
  private playWithImport(imported: Imported, files: TweakFiles): void {
    const notes = this.importNotes(imported, files);
    this.store.save(files);
    this.drafts.clear(); // (they change nothing, or the import would have been refused)
    if (!notes.length) {
      this.use(files, 'Imported');
      return;
    }
    // Show what an older export lost, or what has no effect, before reloading away from it.
    this.saved = files;
    this.select(this.current!);
    this.status(`Imported. ${notes.join('\n')}\nPress ${this.saveName} to play with them.`, { isError: true });
  }

  private askForSide(imported: Imported, clashes: Clash[]): void {
    const listed = firstOf(clashes.map((clash) => this.clashText(clash)));
    const question = `Not imported yet. You and this file both changed what is listed here: whose should count? The rest is added either way.\n${listed.join('\n')}`;
    this.clashing = { imported, clashes, question };
    this.status(question, { isError: true, offer: 'pickSide' });
  }

  /** What both changed, such as "Game rules, physics.gravity: yours 5, theirs 8". */
  private clashText({ path, field, mine, theirs }: Clash): string {
    const file = this.nameOf(path);
    if (!field) return `${file}: two different versions`;
    const isPlain = (value: Json) => value === null || typeof value !== 'object',
      say = (value: Json) => (value === null ? 'removed' : show(value));
    return `${file}, ${field}${isPlain(mine) && isPlain(theirs) ? `: yours ${say(mine)}, theirs ${say(theirs)}` : ''}`;
  }

  /** What the list calls this file. */
  private nameOf(path: string): string {
    const fixed = FIXED_FILES.find(([fixedPath]) => fixedPath === path);
    return fixed?.[1] ?? this.ships.find(({ id }) => shipPath(id) === path)?.name ?? idInShipPath(path);
  }

  /** What the player should know of an import before playing with it, `files` being the saved tweaks with it added. */
  private importNotes(imported: Imported, files: TweakFiles): string[] {
    const notes: string[] = [];
    if (imported.warnings.length) notes.push(imported.warnings.join(' '));
    const unknown = Object.entries(imported.files).flatMap(([path, tweak]) =>
      unknownEntries(path, this.shippedFile(path), tweak).map((entry) => `${this.nameOf(path)}, ${entry}`),
    );
    if (unknown.length)
      notes.push(
        `The game doesn't have these, so what the file changes in them is left out:\n${firstOf(unknown).join('\n')}`,
      );
    const before = this.problemsKnown(this.stored()),
      harmless = this.checkTogether(files).filter((problem) => !before.includes(problemText(problem)));
    if (harmless.length) notes.push(`Something in them is not right: ${describeProblems(harmless)}`);
    return notes;
  }

  /** As `check`, for an import that is fine by itself, with the saved tweaks. */
  private checkTogether(files: TweakFiles): Problem[] {
    try {
      checkTweakFiles(files);
      return this.check(files);
    } catch (e) {
      throw new Error(
        `Not imported: your saved tweaks and this file don't work together. Change yours, or export and then reset them, and import it again.\n${(e as Error).message}`,
      );
    }
  }

  /** What is wrong with these saved tweaks. Nothing that is known, if the game can't be played with them at all. */
  private problemsKnown(files: TweakFiles): string[] {
    try {
      return this.check(files).map(problemText);
    } catch {
      return [];
    }
  }

  /** The saved tweaks as a file's text, to share or keep. Null if there are none it can give, which the status then says. */
  export(): string | null {
    const saved = this.savedToExport();
    if (!saved) return null;
    if (!Object.keys(saved).length) return this.refuseExport('You have no saved tweaks to export yet.');
    this.sayExported(
      this.unsaved ? 'Exported your saved tweaks (unsaved edits are not included).' : 'Exported your saved tweaks.',
    );
    return exportText(saved);
  }

  /** The ship on show as a file's text, to share: as saved, with what it takes to play with it. Null if a friend could do nothing with that, which the status then says. */
  exportShip(): string | null {
    const path = this.current!,
      name = this.nameOf(path),
      saved = this.savedToExport();
    if (!saved) return null;
    const part = this.shipPart(saved, path),
      wouldChange = this.wouldSavingChange(part, saved, path);
    if (!Object.keys(part).length)
      return this.refuseExport(
        wouldChange && this.drafts.has(path) ? `Save ${name} first, then export it.` : this.whyNoShip(path),
      );
    const wrong = this.whyUnplayable(part);
    if (wrong) return this.refuseExport(`Not exported: nobody could import ${name} as it is saved. ${wrong}`);
    this.sayExported(
      wouldChange
        ? `Exported ${name} as it is saved (unsaved edits are not included).`
        : `Exported ${name}. A friend can add it with Import tweaks.`,
    );
    return exportText(part);
  }

  /** The tweaks saved at this moment. Null if only a newer game can export them, which the status then says. */
  private savedToExport(): TweakFiles | null {
    const saved = this.store.load();
    return this.store.newer
      ? this.refuseExport(
          'Your saved tweaks come from a newer version of the game, so only that version can export them.',
        )
      : saved;
  }

  /** Say why there is no file, over the question about an import if there is one: that stays. */
  private refuseExport(why: string): null {
    if (this.clashing) this.status(`${why}\n\n${this.clashing.question}`, { isError: true, offer: 'pickSide' });
    else this.status(why, { isError: true });
    return null;
  }

  private shipPart(files: TweakFiles, path: string): TweakFiles {
    return shipTweaks(files, path, idInShipPath(path), this.readJson);
  }

  /** Would this part of the saved tweaks, a ship's, be another if the player saved first? */
  private wouldSavingChange(part: TweakFiles, saved: TweakFiles, path: string): boolean {
    const files = { ...saved };
    try {
      for (const edited of [path, SOUNDS].filter((file) => this.drafts.has(file)))
        files[edited] = tweakOf(edited, this.shippedFile(edited), this.draftValue(edited));
      return !sameJson(this.shipPart(files, path), part);
    } catch {
      return true; // (half-typed)
    }
  }

  /** Why there is nothing of this ship to export, nor would be if the player saved first. */
  private whyNoShip(path: string): string {
    const name = this.nameOf(path);
    return this.shippedFile(path) === null
      ? `${name} is not saved, so there is nothing to export.`
      : `${name} is as the game ships it, so there is nothing to export. Change it or copy it first.`;
  }

  /** What keeps the game from being played with these tweaks alone. Null if nothing does. */
  private whyUnplayable(files: TweakFiles): string | null {
    try {
      this.check(files);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** Say this, unless the player is being asked about an import: that question stays. */
  private sayExported(text: string): void {
    if (!this.clashing) this.status(text);
  }

  /** Drop the drafts and every saved tweak. */
  reset(): void {
    this.discard();
    this.store.clear();
    this.use({}, 'All tweaks removed');
  }
}

const exportText = (files: TweakFiles): string => pretty(exportTweaks(files));

const pretty = (value: Json) => (value === null || value === undefined ? '' : `${JSON.stringify(value, null, 2)}\n`);

const shipPath = (id: string) => `${SHIPS_FOLDER}${id}.json`;

const idInShipPath = (path: string) => path.slice(SHIPS_FOLDER.length, -'.json'.length);

/** The ships of a ship list's text. None if it is broken. */
function shipsIn(text: string | undefined): string[] {
  try {
    const ships = JSON.parse(text || 'null')?.ships;
    return Array.isArray(ships) ? ships : [];
  } catch {
    return [];
  }
}

/** The tweak that makes `value` of the game's own file: all of it if the game has none. None for an empty file. */
function tweakOf(path: string, base: Json, value: Json): Json | undefined {
  if (value === null) return undefined;
  return base === null ? value : tweakFor(path, base, value);
}

/** As many of these lines as a message under the text box lists, with how many more there are. */
function firstOf(lines: string[]): string[] {
  const more = lines.length - MOST_PROBLEMS_LISTED;
  return [...lines.slice(0, MOST_PROBLEMS_LISTED), ...(more > 0 ? [`(and ${more} more)`] : [])];
}

/** Is this problem one of this draft's doing? Not the game's own signature of a ship, which no longer fits once the player has changed the ability it is for. */
function isOfDraft(problem: Problem, path: string, patch: Json): boolean {
  return (
    problem.where.startsWith(`${path}:`) && (problem.where !== `${path}: signature` || patch?.signature !== undefined)
  );
}
