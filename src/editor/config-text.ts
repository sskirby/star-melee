// The text box of the config editor: CodeMirror showing one file as JSON, with a mark on each line that differs from the
// game's own file or from what is saved. What the marks are for a text (`marksOf`) needs no page; the rest of the editor is in editor.ts.
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentMore,
  isolateHistory,
  redoSelection,
  undoSelection,
} from '@codemirror/commands';
import { json } from '@codemirror/lang-json';
import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { diffHunks, revertHunk, type Hunk } from './linediff.ts';

/** Yellow: the line differs from the game's default. Blue: it isn't saved yet. A red notch: default lines were removed above it. */
export const MARK_KINDS = ['tweak', 'unsaved', 'gone'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

/** What a file is compared with: its text as the game ships it ('' if it doesn't), and as saved. */
export interface Originals {
  shipped: string;
  saved: string;
}

export interface Mark {
  kinds: MarkKind[];
  /** What the default is, in words. '' for a line that is only unsaved. */
  tip: string;
  /** The change it belongs to, if that can be put back (not in files the game doesn't ship). */
  hunk?: Hunk;
}

/** What one change adds to the marks of its lines. */
type Change = { kind: MarkKind; tip: string; hunk?: Hunk };

/** The marks of a text, by line (the first is 0). */
export function marksOf(text: string, { shipped, saved }: Originals): Map<number, Mark> {
  const marks = new Map<number, Mark>(),
    last = text.split('\n').length - 1;
  for (const h of diffHunks(shipped, text)) {
    const change: Change = shipped ? fromDefault(h, last) : { kind: 'tweak', tip: "Not in the game's files (new)" };
    markLines(marks, h, change, last);
  }
  for (const h of diffHunks(saved, text)) markLines(marks, h, { kind: 'unsaved', tip: '' }, last);
  return marks;
}

/** The mark of a change from the game's default, which can be put back. */
const fromDefault = (hunk: Hunk, last: number): Change => ({
  kind: hunk.start === hunk.end ? 'gone' : 'tweak',
  tip: `${defaultWords(hunk, last)}\n\nClick ↺ to restore the default.`,
  hunk,
});

/** What the default was where a change is made, in words. `last`: the last line of the text. */
function defaultWords({ start, end, old }: Hunk, last: number): string {
  const lines = old.filter((l) => l.trim()).join('\n');
  if (start === end) return `Removed from the default ${start > last ? 'after' : 'above'} this line:\n${lines}`;
  return lines ? `Default:\n${lines}` : 'Added (not in the default)';
}

/** Mark the lines from `start` to `end` with a change, on top of the marks they have. */
function markLines(marks: Map<number, Mark>, { start, end }: Hunk, { kind, tip, hunk }: Change, last: number): void {
  // (Lines removed at the very end have none after them to mark.)
  const from = Math.min(start, last);
  for (let i = from; i < Math.max(end, from + 1); i++) {
    const m = marks.get(i) ?? { kinds: [], tip: '' };
    marks.set(i, { kinds: [...m.kinds, kind], tip: [m.tip, tip].filter(Boolean).join('\n\n'), hunk: hunk ?? m.hunk });
  }
}

/** From here on the text is compared with these. */
const setOriginals = StateEffect.define<Originals>();
/** The editor put this text there, not the player. */
const shown = Annotation.define<true>();

interface Marked {
  originals: Originals;
  marks: Map<number, Mark>;
  tints: DecorationSet;
}

function marked(state: EditorState, originals: Originals): Marked {
  const marks = marksOf(state.doc.toString(), originals);
  const tints = Decoration.set(
    [...marks]
      .sort(([a], [b]) => a - b)
      .map(([i, m]) => Decoration.line({ class: m.kinds.join(' ') }).range(state.doc.line(i + 1).from)),
  );
  return { originals, marks, tints };
}

const markedField = StateField.define<Marked>({
  create: (state) => marked(state, { shipped: '', saved: '' }),
  update(was, tr) {
    const set = tr.effects.find((e) => e.is(setOriginals));
    return set || tr.docChanged ? marked(tr.state, set ? set.value : was.originals) : was;
  },
  provide: (field) => EditorView.decorations.from(field, (m) => m.tints),
});

/** A line's number, its mark's colours, and the arrow that puts its change back. */
class LineNumber extends GutterMarker {
  readonly number: number;
  readonly mark: Mark | undefined;
  override elementClass: string;
  constructor(number: number, mark: Mark | undefined) {
    super();
    this.number = number;
    this.mark = mark;
    this.elementClass = mark ? mark.kinds.join(' ') : '';
  }
  override eq(other: LineNumber): boolean {
    return (
      this.number === other.number && this.elementClass === other.elementClass && !this.mark?.hunk === !other.mark?.hunk
    );
  }
  override toDOM(): Node {
    const el = document.createElement('div');
    if (this.mark?.hunk)
      el.append(Object.assign(document.createElement('span'), { className: 'undo', textContent: '↺' }));
    el.append(String(this.number));
    return el;
  }
}

/** Undo and redo, but not of where the cursor was: past the last such place that changes the text, even while it is read-only. */
const HISTORY_KEYS = historyKeymap.filter(({ run }) => run !== undoSelection && run !== redoSelection);

export interface ConfigTextOptions {
  parent: HTMLElement;
  /** The player changed the text. */
  onEdit: (text: string) => void;
  /** The cursor may have moved, or the box has the focus now. */
  onCursor: () => void;
  /** The marks may have changed. */
  onMarks: () => void;
  /** Another part of the text is on screen. */
  onScroll: () => void;
  /** The mouse is on this line's number, or (undefined) on none. */
  onHover: (el: Element | undefined, mark?: Mark) => void;
  /** The arrow at this change was pressed. */
  onRestore: (hunk: Hunk) => void;
}

export class ConfigText {
  readonly view: EditorView;
  /** What the box is called for a screen reader. */
  private label = '';
  private readonly on: ConfigTextOptions;

  constructor(options: ConfigTextOptions) {
    this.on = options;
    this.view = new EditorView({ parent: options.parent, state: this.stateOf('') });
    this.view.scrollDOM.addEventListener('scroll', () => options.onScroll());
  }

  /** A text just opened: nothing to undo yet. */
  private stateOf(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        json(),
        syntaxHighlighting(classHighlighter),
        bracketMatching(),
        history(),
        search({ top: true }),
        EditorState.tabSize.of(2),
        // (Esc closes the editor, whatever is selected, but the search first.)
        keymap.of([...searchKeymap, ...HISTORY_KEYS, ...defaultKeymap.filter((k) => k.key !== 'Escape')]),
        markedField,
        this.lineNumbers(),
        EditorView.darkTheme.of(true),
        EditorView.contentAttributes.of(() => ({ 'aria-label': this.label })),
        EditorView.updateListener.of((u) => this.tellWhatChanged(u)),
      ],
    });
  }

  /** The numbers of the lines, with their marks. */
  private lineNumbers(): Extension {
    const { on } = this;
    const markAt = (view: EditorView, at: number) =>
      view.state.field(markedField).marks.get(view.state.doc.lineAt(at).number - 1);
    return gutter({
      class: 'numbers',
      lineMarker: (view, line) => new LineNumber(view.state.doc.lineAt(line.from).number, markAt(view, line.from)),
      lineMarkerChange: marksChanged,
      domEventHandlers: {
        mouseover: (view, line, e) => {
          on.onHover((e.target as Element).closest('.cm-gutterElement') ?? undefined, markAt(view, line.from));
          return false;
        },
        mouseleave: () => {
          on.onHover(undefined);
          return false;
        },
        click: (view, line, e) => {
          const hunk = (e.target as Element).closest('.undo') && markAt(view, line.from)?.hunk;
          if (hunk) on.onRestore(hunk);
          return !!hunk;
        },
      },
    });
  }

  private tellWhatChanged(u: ViewUpdate): void {
    const { on } = this;
    if (u.docChanged && !u.transactions.some((tr) => tr.annotation(shown))) on.onEdit(this.text);
    if (marksChanged(u)) on.onMarks();
    if (u.docChanged || u.selectionSet || (u.focusChanged && u.view.hasFocus)) on.onCursor();
    if (u.geometryChanged) on.onScroll();
  }

  get text(): string {
    return this.view.state.doc.toString();
  }
  /** How many lines it has. */
  get lines(): number {
    return this.view.state.doc.lines;
  }
  get marks(): ReadonlyMap<number, Mark> {
    return this.view.state.field(markedField).marks;
  }
  /** Where the cursor is: characters before it. */
  get cursor(): number {
    return this.view.state.selection.main.head;
  }

  /** Whether this is the element that is typed in. */
  is(el: EventTarget | null): boolean {
    return el === this.view.contentDOM;
  }

  /** Show a file. `afresh`: another one than before, so Undo doesn't go back past this. */
  show(text: string, { label, originals, afresh }: { label: string; originals: Originals; afresh: boolean }): void {
    this.label = label;
    const { view } = this,
      same = this.text === text;
    if (afresh) {
      const focused = view.dom.contains(document.activeElement); // (perhaps in the search, which goes)
      view.setState(this.stateOf(text));
      if (focused) view.focus();
    }
    // (An edit of its own for Undo.)
    view.dispatch({
      effects: setOriginals.of(originals),
      annotations: [shown.of(true), isolateHistory.of('full')],
      changes: same || afresh ? undefined : { from: 0, to: view.state.doc.length, insert: text },
    });
    // (The same text again, saved while it is being edited, stays where it was scrolled to.)
    if (afresh || !same) view.scrollDOM.scrollTop = 0;
  }

  /** Search the text. */
  search(): void {
    openSearchPanel(this.view);
  }

  /** Indent, as Tab does: the lines selected, or the text after the cursor. */
  indent(): void {
    const { view } = this,
      { state } = view;
    if (state.selection.ranges.some((r) => !r.empty)) indentMore(view);
    else view.dispatch(state.replaceSelection('  '), { userEvent: 'input', scrollIntoView: true });
  }

  /** Put one change back to the game's default, as an edit the player can undo on its own. */
  restore(hunk: Hunk): void {
    const before = this.text,
      after = revertHunk(before, hunk);
    // Only the part that differs, so that the cursor and the scroll position stay.
    const { start: from, end } = sharedEnds(before, after);
    this.view.dispatch({
      changes: { from, to: before.length - end, insert: after.slice(from, after.length - end) },
      selection: { anchor: after.length - end },
      annotations: isolateHistory.of('full'),
      userEvent: 'input.restore',
    });
    this.view.focus();
  }

  /** Put the cursor on this line (the first is 0) and bring it into view. */
  goToLine(line: number): void {
    const { view } = this,
      at = view.state.doc.line(Math.min(line + 1, this.lines)).from;
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    view.focus();
  }
}

const marksChanged = (u: ViewUpdate): boolean => u.startState.field(markedField) !== u.state.field(markedField);

/** How many characters two texts share at their start and, in what is left, at their end. */
function sharedEnds(a: string, b: string): { start: number; end: number } {
  let start = 0,
    end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return { start, end };
}
