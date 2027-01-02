// The dialog that asks whose version counts, for each thing that both the player and the file they import have changed (import-conflicts.ts).
// It is modal: nothing else in the editor can be used until the import is made or cancelled.

import { counted } from '../maths/util.ts';
import type { Conflict, Side } from '../config/add-tweaks.ts';
import {
  defaultText,
  differencesIn,
  isCutShort,
  readTheSame,
  versionText,
  type ConflictAt,
  type WaitingImport,
} from './import-conflicts.ts';

/** What its buttons do. */
interface ConflictActions {
  pick: (conflict: Conflict, side: Side) => void;
  pickAll: (side: Side) => void;
  finish: () => void;
  cancel: () => void;
}

const SIDES: [side: Side, label: string][] = [
  ['mine', 'Mine'],
  ['theirs', 'Theirs'],
];

export class ConflictDialog {
  private readonly el = document.createElement('dialog');
  private readonly actions: ConflictActions;
  /** The conflicts that are listed. */
  private listed: readonly ConflictAt[] = [];
  /** Shows which side is picked in each of them. */
  private marks: ((waiting: WaitingImport) => void)[] = [];

  constructor(parent: HTMLElement, actions: ConflictActions) {
    this.actions = actions;
    this.build();
    parent.append(this.el);
  }

  private build(): void {
    const { el, actions } = this;
    el.className = 'conflicts';
    el.setAttribute('aria-labelledby', 'conflicts-title');
    el.innerHTML = `
      <div class="top">
        <h2 id="conflicts-title"></h2>
        <span class="grow"></span>
        <button class="btn-all-mine">All mine</button>
        <button class="btn-all-theirs">All theirs</button>
      </div>
      <p class="why">You and this file both changed these. Pick one of each. Everything else in the file is added.</p>
      <div class="list"></div>
      <p class="problem" role="alert"></p>
      <div class="end">
        <button class="btn-finish big"></button>
        <button class="btn-cancel">Cancel import</button>
        <span class="grow"></span>
        <span class="picked" role="status"></span>
      </div>`;
    this.button('.btn-all-mine').addEventListener('click', () => actions.pickAll('mine'));
    this.button('.btn-all-theirs').addEventListener('click', () => actions.pickAll('theirs'));
    this.button('.btn-finish').addEventListener('click', () => actions.finish());
    this.button('.btn-cancel').addEventListener('click', () => actions.cancel());
    // (The way back of a phone's browser. Esc comes to the editor's own keys first.)
    el.addEventListener('cancel', (e) => {
      e.preventDefault();
      actions.cancel();
    });
  }

  get isOpen(): boolean {
    return this.el.open;
  }

  /** Ask about the conflicts of this import, with the picks as they are. */
  show(waiting: WaitingImport): void {
    if (waiting.conflicts !== this.listed) this.list(waiting.conflicts);
    for (const mark of this.marks) mark(waiting);
    this.part('.problem').textContent = waiting.problem;
    this.part('.picked').textContent = `${waiting.picked} of ${waiting.conflicts.length} picked`;
    this.button('.btn-finish').disabled = !waiting.allPicked;
    if (!this.isOpen) this.el.showModal();
  }

  /** What the button that makes the import says. */
  nameFinish(name: string): void {
    this.button('.btn-finish').textContent = name;
  }

  close(): void {
    this.el.close();
    this.listed = [];
    this.marks = [];
    this.part('.list').replaceChildren();
  }

  private list(conflicts: readonly ConflictAt[]): void {
    this.listed = conflicts;
    this.marks = [];
    this.part('#conflicts-title').textContent = `${counted(conflicts.length, 'conflict')} in this import`;
    const list = this.part('.list');
    list.replaceChildren();
    conflicts.forEach((at, i) => {
      if (at.conflict.path !== conflicts[i - 1]?.conflict.path) list.append(element('h3', '', at.fileName));
      list.append(this.row(at));
    });
  }

  /** One conflict: where it is, and its two versions to pick from. */
  private row({ conflict, fileName }: ConflictAt): HTMLElement {
    const row = element('div', 'conflict'),
      what = element('div', 'what'),
      name = conflict.field || 'All of it',
      shipped = defaultText(conflict);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `${fileName}, ${name}`);
    what.append(element('div', 'field', name));
    if (conflict.field && shipped) what.append(element('div', 'default', `Game default: ${shipped}`));
    if (isCutShort(conflict)) what.append(differencesBox(conflict));
    row.append(what, ...SIDES.map(([side, label]) => this.sideButton(conflict, side, label)));
    return row;
  }

  private sideButton(conflict: Conflict, side: Side, label: string): HTMLButtonElement {
    const button = element('button', 'side');
    button.append(element('span', '', `${label} `), element('b', '', versionText(conflict, side)));
    button.addEventListener('click', () => this.actions.pick(conflict, side));
    this.marks.push((waiting) => {
      const picked = waiting.sideIn(conflict);
      button.setAttribute('aria-pressed', String(picked === side));
      button.classList.toggle('passed-over', !!picked && picked !== side);
    });
    return button;
  }

  private part(selector: string): HTMLElement {
    return this.el.querySelector(selector) as HTMLElement;
  }

  private button(selector: string): HTMLButtonElement {
    return this.part(selector) as HTMLButtonElement;
  }
}

/** Opens to list what differs, which is worked out only then. Open from the start where nothing else tells the two versions apart. */
function differencesBox(conflict: Conflict): HTMLElement {
  const box = element('details', 'differences');
  box.append(element('summary', '', 'Show what differs'));
  box.addEventListener(
    'toggle',
    () => {
      for (const { field, mine, theirs } of differencesIn(conflict)) {
        const line = element('p', '');
        if (field) line.append(element('span', 'field', field));
        line.append(element('span', '', `Mine: ${mine}`), element('span', '', `Theirs: ${theirs}`));
        box.append(line);
      }
    },
    { once: true },
  );
  box.open = readTheSame(conflict);
  return box;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}
