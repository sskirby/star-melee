// In-browser config editor: players change any config file as JSON, and the
// changes are saved in this browser as tweaks (see tweaks.ts) that apply on
// top of the game's own files. This is the page's side of it: the list of files, the buttons,
// the keys and what is said. The text box is in config-text.ts; what is edited, checked and saved, in config-edits.ts.

import { counted, isObject } from '../maths/util.ts';
import {
  ConfigEdits,
  isInShips,
  type ConfigEditsOptions,
  type EditsView,
  type ListedFile,
  type Said,
} from './config-edits.ts';
import { ConflictDialog } from './conflict-dialog.ts';
import type { WaitingImport } from './import-conflicts.ts';
import { ConfigText, MARK_KINDS, type Mark, type MarkKind } from './config-text.ts';
import type { Hunk } from './linediff.ts';
import { SHIP_LIST } from '../config/tweaks.ts';
import type { Json } from '../config/types.ts';

/** Keys that do nothing on their own, such as those a screen reader's shortcuts start with. */
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'];

/** There Ctrl+F moves the cursor, and Cmd+F searches. */
const ON_MAC = /Mac/.test(navigator.platform);

export interface ConfigEditorOptions extends Omit<ConfigEditsOptions, 'view' | 'reload'> {
  /** The #tweaks overlay. */
  root: HTMLElement;
  /** What is in the editor has changed, or how it stands. */
  onChange?: () => void;
}

export class ConfigEditor implements EditsView {
  root: HTMLElement;
  edits: ConfigEdits;
  private readonly onChange?: () => void;
  /** Where the game puts "Reset all tweaks" and Close, its buttons as they may have to be held (App in ui.tsx). */
  resetPlace!: HTMLElement;
  closePlace!: HTMLElement;
  text!: ConfigText;
  private conflictDialog!: ConflictDialog;
  /** Tab was pressed outside the text box last, so if the box has the focus, it came by Tab: another Tab moves on. */
  tabbing = false;
  /** The line number that the mouse is on, and the wait before its tooltip. */
  private tipFor: Element | undefined;
  private tipTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({ root, onChange, ...options }: ConfigEditorOptions) {
    this.root = root;
    this.onChange = onChange;
    this.edits = new ConfigEdits({ ...options, view: this, reload });
    this.build();
  }

  build(): void {
    const r = this.root;
    r.innerHTML = `
      <div class="panel">
        <header>
          <h1>Config tweaks</h1>
          <p class="sub">Change anything, then <b class="save-name">Save &amp; reload</b>. Tweaks are saved in this browser only and apply on top of the game's own <code>config/</code> files.</p>
        </header>
        <div class="body">
          <nav class="files"></nav>
          <section class="file">
            <div class="bar">
              <span class="path"></span>
              <span class="grow"></span>
              <a class="preview" target="_blank" title="Opens in a new tab, with your saved tweaks" hidden></a>
              <button class="btn-default" title="Put this file back the way the game ships it">Restore default</button>
            </div>
            <div class="code">
              <div class="area"></div>
              <div class="ruler" title="Changes in this file: click to jump"><div class="view"></div><div class="marks"></div></div>
            </div>
            <p class="help" aria-live="polite"><b class="field"></b> <span class="doc">Put the cursor on a field to see what it does.</span></p>
            <p class="legend"><span class="key tweak"></span> changed from the default <span class="key unsaved"></span> not saved yet <span class="key gone"></span> removed here (hover the gutter for the default)</p>
            <div class="newship">
              <label>Copy this ship as a new one, id <input class="new-id" placeholder="my_ship" spellcheck="false" autocomplete="off"></label>
              <button class="btn-copy">Copy ship</button>
              <span class="grow"></span>
              <button class="btn-export-ship" title="Download this ship alone, to share">Export this ship</button>
            </div>
            <details class="mine"><summary>Your saved changes to this file</summary><pre></pre></details>
            <p class="status" role="status"></p>
            <button class="btn-anyway" hidden>Save anyway</button>
          </section>
        </div>
        <div class="tip" hidden></div>
        <footer>
          <button class="btn-save big"><span class="save-name">Save &amp; reload</span> <small>(Ctrl+S)</small></button>
          <span class="close"></span>
          <span class="grow"></span>
          <button class="btn-export" title="Download your saved tweaks to share or keep">Export tweaks</button>
          <button class="btn-import" title="Add the tweaks of an exported file to yours">Import tweaks</button>
          <input class="import-file" type="file" accept=".json,application/json" hidden>
          <span class="reset"></span>
        </footer>
      </div>`;
    // Explains the field under the cursor (src/config/config-docs.ts), and what a line's default is, where the mouse is on its number.
    this.text = new ConfigText({
      parent: $(r, '.area'),
      onEdit: (text) => this.edits.edit(text),
      onCursor: () => this.showHelp(),
      onMarks: () => this.renderRuler(),
      onScroll: () => {
        this.showTip();
        this.shadeRuler();
      },
      onHover: (el, mark) => this.showTip(el, mark),
      onRestore: (hunk) => this.restoreHunk(hunk),
    });
    // The game listens for keys on window: typing here must not fly ships or drive the picker. Esc is for the game, which closes the editor.
    r.addEventListener('keyup', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });
    r.addEventListener('keydown', (e) => this.onKey(e));
    // Nothing has the focus as the editor opens, nor after a click beside its buttons and boxes: the keys are for it all the same.
    document.addEventListener('keydown', (e) => {
      if (!r.hidden && e.target === document.body) this.onKey(e);
    });
    // The browser asks whoever closes or reloads the page then ("Leave site?").
    window.addEventListener('beforeunload', (e) => {
      if (this.edits.unsaved) e.preventDefault();
    });
    r.addEventListener('pointerdown', () => {
      this.tabbing = false;
    });
    $(r, '.ruler').addEventListener('click', (e) => this.rulerClick(e));
    $(r, '.btn-save').addEventListener('click', () => this.edits.save());
    $(r, '.btn-anyway').addEventListener('click', () => this.edits.save(this.edits.doubts));
    $(r, '.btn-default').addEventListener('click', () => this.edits.restoreDefault());
    $(r, '.btn-copy').addEventListener('click', () => this.copyShip());
    $(r, '.btn-export').addEventListener('click', () => this.exportFile());
    $(r, '.btn-export-ship').addEventListener('click', () => this.exportShip());
    $(r, '.btn-import').addEventListener('click', () => $(r, '.import-file').click());
    $(r, '.import-file').addEventListener('change', (e) => this.importFile(e.target as HTMLInputElement));
    this.conflictDialog = new ConflictDialog(r, {
      pick: (conflict, side) => this.edits.pick(conflict, side),
      pickAll: (side) => this.edits.pickAll(side),
      finish: () => this.edits.finishImport(),
      cancel: () => this.edits.cancelImport(),
    });
    this.resetPlace = $(r, '.reset');
    this.closePlace = $(r, '.close');
  }

  onKey(e: KeyboardEvent): void {
    if (this.conflictDialog.isOpen) {
      this.onDialogKey(e);
      return;
    }
    if (e.repeat && e.target === $(this.root, '.btn-import')) e.preventDefault(); // (Enter, held since it pressed "Cancel import", doesn't ask for another file)
    if (e.key === 'Escape' && !e.defaultPrevented) return;
    e.stopPropagation();
    if (e.key === 'Escape')
      this.tabbing = false; // (it closed the search in the text box, which has the focus again)
    else if (isSaveKey(e)) {
      e.preventDefault();
      this.edits.save();
    } else if (isSearchKey(e) && !e.defaultPrevented) {
      e.preventDefault();
      this.text.search();
    } // (the browser's own finds only the lines on screen)
    else if (e.key === 'Tab') this.onTab(e);
    else if (!MODIFIERS.includes(e.key)) this.tabbing = false;
  }

  /** Esc cancels the import, not the whole editor, and Ctrl+S has nothing to save. */
  private onDialogKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key !== 'Escape' && !isSaveKey(e)) return;
    e.preventDefault();
    if (e.key === 'Escape') this.edits.cancelImport();
  }

  /** Tab types an indent, but not for someone on their way through with the keyboard, who has done nothing here yet. */
  private onTab(e: KeyboardEvent): void {
    if (e.shiftKey || !this.text.is(e.target)) {
      this.tabbing = true; // (the browser moves the focus)
      return;
    }
    if (this.tabbing) return;
    e.preventDefault();
    this.text.indent();
  }

  open(): void {
    this.root.hidden = false;
    $(this.root, '.path').textContent = ''; // (the text comes afresh: undo doesn't bring back what was discarded)
    this.edits.open();
  }

  /** Saving applies the tweaks right away (`live`, for an online host), or reloads the page. */
  saveFor(live: boolean): void {
    if (this.edits.live === live) return;
    this.edits.live = live;
    for (const el of this.root.querySelectorAll('.save-name')) el.textContent = this.edits.saveName;
    this.conflictDialog.nameFinish(this.finishName);
  }

  showFiles(files: ListedFile[]): void {
    this.onChange?.();
    const nav = $(this.root, '.files');
    const focused = nav.contains(document.activeElement);
    nav.innerHTML = '';
    files.forEach((file, i) => {
      if (file.ship && !files[i - 1].ship) nav.insertAdjacentHTML('beforeend', '<h3>Ships</h3>');
      nav.appendChild(this.fileButton(file));
    });
    // The button that was clicked is gone, and with nothing in the editor focused its keys (Ctrl+S, Esc) wouldn't work.
    if (focused) nav.querySelector<HTMLElement>('.sel')?.focus({ preventScroll: true });
  }

  /** A file's button in the list, marked with how it stands. */
  private fileButton({ path, label, unlisted }: ListedFile): HTMLButtonElement {
    const { saved, current, drafts } = this.edits;
    const b = document.createElement('button');
    b.textContent = label;
    const n = path in saved ? countChanges(saved[path]) : 0;
    if (n) b.insertAdjacentHTML('beforeend', ` <span class="count" title="${tweakedValues(n)}">${n}</span>`);
    b.title = path + (unlisted ? ' (not in the ship list)' : '') + (n ? ` (${tweakedValues(n)})` : '');
    b.classList.toggle('sel', path === current);
    b.classList.toggle('tweaked', path in saved);
    b.classList.toggle('draft', drafts.has(path));
    b.classList.toggle('unlisted', !!unlisted);
    b.addEventListener('click', () => this.edits.select(path));
    return b;
  }

  showFile(): void {
    const { edits } = this,
      path = edits.current!,
      was = $(this.root, '.path'),
      another = was.textContent !== path;
    this.text.show(edits.text, {
      label: `Text of ${path}`,
      originals: { shipped: edits.defaultText, saved: edits.savedText },
      afresh: another,
    });
    if (another) $(this.root, '.file').scrollTop = 0;
    was.textContent = path;
    this.showPreviewLink(path);
    $(this.root, '.newship').hidden = !isInShips(path) || path === SHIP_LIST;
    this.showHelp();
    $(this.root, '.btn-default').textContent = edits.defaultText ? 'Restore default' : 'Delete ship';
    this.showSavedChanges(path);
  }

  private showPreviewLink(path: string): void {
    const preview = previewOf(path),
      link = $<HTMLAnchorElement>(this.root, '.preview');
    link.hidden = !preview;
    if (preview) {
      link.textContent = preview.label;
      link.href = preview.href;
    }
  }

  private showSavedChanges(path: string): void {
    const mine = this.edits.saved[path];
    $(this.root, '.mine').hidden = mine === undefined;
    $(this.root, '.mine pre').textContent = mine === undefined ? '' : JSON.stringify(mine, null, 2);
  }

  /** Show what the field under the cursor is for. */
  showHelp(): void {
    if (!this.edits.current) return;
    const help = this.edits.helpAt(this.text.cursor);
    $(this.root, '.help .field').textContent = help ? help.field : '';
    $(this.root, '.help .doc').textContent = help ? help.doc : 'Put the cursor on a field to see what it does.';
  }

  showStatus({ text, isError, offersSave }: Said): void {
    const el = $(this.root, '.status');
    el.textContent = text;
    el.classList.toggle('error', isError);
    if (isError) el.scrollIntoView({ block: 'nearest' }); // (In a short window the column scrolls: styles.css. Good news is no reason to move the text away.)
    this.offerSave(!!offersSave);
  }

  /** Show or hide "Save anyway". If it goes and has the focus, that must stay in the editor, or its keys (Ctrl+S) wouldn't work. */
  private offerSave(offered: boolean): void {
    const anyway = $(this.root, '.btn-anyway');
    if (!offered && anyway === document.activeElement) $(this.root, '.btn-save').focus({ preventScroll: true });
    anyway.hidden = !offered;
    if (offered) anyway.scrollIntoView({ block: 'nearest' });
  }

  showConflicts(waiting: WaitingImport): void {
    this.conflictDialog.nameFinish(this.finishName);
    this.conflictDialog.show(waiting);
  }

  private get finishName(): string {
    return this.edits.live ? 'Import & apply' : 'Import & reload';
  }

  hideConflicts(): void {
    this.conflictDialog.close();
  }

  copyShip(): void {
    const id = $<HTMLInputElement>(this.root, '.new-id');
    if (this.edits.copyShip(id.value.trim())) id.value = '';
  }

  /** Put one change back to the game's default, as an edit the player can undo (Ctrl/Cmd+Z) or save. */
  restoreHunk(hunk: Hunk): void {
    this.text.restore(hunk);
    this.showTip();
    this.edits.status(`Line ${hunk.start + 1} is back to the default. ${this.edits.saveName} to keep it.`);
  }

  /** Overview ruler down the right edge: one lane each for tweaked, unsaved and removed lines. */
  renderRuler(): void {
    const { marks, lines } = this.text;
    $(this.root, '.ruler .marks').innerHTML = MARK_KINDS.flatMap((kind) => {
      const marked = [...marks.keys()].filter((i) => marks.get(i)!.kinds.includes(kind));
      return runsOf(marked).map((run) => rulerBlock(kind, run, lines));
    }).join('');
  }

  rulerClick(e: MouseEvent): void {
    const mark = (e.target as Element).closest<HTMLElement>('[data-line]');
    const box = $(this.root, '.ruler').getBoundingClientRect();
    this.text.goToLine(
      mark ? Number(mark.dataset.line) : Math.floor(((e.clientY - box.top) / box.height) * this.text.lines),
    );
  }

  /** Shade the part of the ruler that's on screen. */
  shadeRuler(): void {
    const { scrollTop, clientHeight, scrollHeight } = this.text.view.scrollDOM,
      view = $(this.root, '.ruler .view');
    view.style.top = `${(scrollTop / (scrollHeight || 1)) * 100}%`;
    view.style.height = `${(clientHeight / (scrollHeight || 1)) * 100}%`;
  }

  /** What `el`'s line was by default, under it, quicker than the browser's own tooltips (200 ms). None: no line, or no default to tell. */
  showTip(el?: Element, mark?: Mark): void {
    if (el && el === this.tipFor) return;
    this.tipFor = el;
    clearTimeout(this.tipTimer);
    const tip = $(this.root, '.tip');
    tip.hidden = true;
    if (!el || !mark?.tip) return;
    this.tipTimer = setTimeout(() => {
      tip.textContent = mark.tip;
      showUnder(tip, el, $(this.root, '.panel'));
    }, 200);
  }

  exportFile(): void {
    const text = this.edits.export();
    if (text !== null) offerAsFile('star-melee-tweaks.json', text);
  }

  private exportShip(): void {
    const text = this.edits.exportShip();
    if (text !== null) offerAsFile(`star-melee-${this.edits.current!.split('/').at(-1)}`, text);
  }

  importFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.edits.import(file);
  }
}

/** Load the page afresh, with the saved tweaks on and no invite to join. */
function reload(): void {
  const url = new URL(location.href);
  url.searchParams.delete('notweaks');
  url.searchParams.delete('join');
  location.assign(url.href);
}

/** An element the editor built itself, so it is always there. */
const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

const isSaveKey = (e: KeyboardEvent): boolean => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';

const isSearchKey = (e: KeyboardEvent): boolean => (e.metaKey || (e.ctrlKey && !ON_MAC)) && e.key.toLowerCase() === 'f';

/** How many values a merge patch changes (each leaf counts once). */
function countChanges(patch: Json): number {
  if (!isObject(patch)) return 1;
  return Object.values(patch).reduce((n: number, v) => n + countChanges(v), 0);
}

const tweakedValues = (n: number): string => counted(n, 'tweaked value');

/** The page beside the game that shows or plays what a file holds. */
function previewOf(path: string): { label: string; href: string } | undefined {
  if (isInShips(path)) return { label: 'Model gallery ↗', href: 'tools/model-gallery.html' };
  if (path === 'config/sound.json') return { label: 'Sound board ↗', href: 'tools/sound-board.html' };
}

/** The runs of neighbouring numbers among these, from the lowest. */
function runsOf(numbers: number[]): [start: number, end: number][] {
  const runs: [start: number, end: number][] = [];
  for (const i of numbers.sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last?.[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs;
}

const MARK_LABELS = { tweak: 'Changed from the default', unsaved: 'Not saved yet', gone: 'Removed from the default' };

/** A block of the overview ruler, over lines `start` to `end` of a file of `lines`. */
function rulerBlock(kind: MarkKind, [start, end]: [start: number, end: number], lines: number): string {
  return `<div class="${kind}" data-line="${start}" style="top:${(start / lines) * 100}%;height:${((end - start + 1) / lines) * 100}%" title="${MARK_LABELS[kind]}: line ${start + 1}${end > start ? `-${end + 1}` : ''}"></div>`;
}

/** Put the tooltip just under `el`. It is placed within `panel`. */
function showUnder(tip: HTMLElement, el: Element, panel: Element): void {
  const r = el.getBoundingClientRect(),
    box = panel.getBoundingClientRect();
  tip.style.left = `${r.left - box.left + 4}px`;
  tip.style.top = `${r.bottom - box.top + 2}px`;
  tip.hidden = false;
}

/** Have the browser save this text as a file. */
function offerAsFile(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
