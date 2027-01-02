// A stand-in for the config editor (src/editor/editor.ts) without its page, for the real Game under plain Node: the
// real ConfigEdits does the work, and a test calls that as the buttons do.
import { ConfigEdits } from '../../../src/editor/config-edits.ts';
import type { ConfigEditor, ConfigEditorOptions } from '../../../src/editor/editor.ts';

class FakeEditor {
  /** How often it has loaded the page afresh. */
  reloads = 0;
  edits: ConfigEdits;

  constructor({ onChange, ...options }: ConfigEditorOptions) {
    this.edits = new ConfigEdits({
      ...options,
      view: { showFile() {}, showFiles: () => onChange?.(), showStatus() {}, showConflicts() {}, hideConflicts() {} },
      reload: () => {
        this.reloads++;
      },
    });
  }

  saveFor(live: boolean): void {
    this.edits.live = live;
  }

  open(): void {
    this.edits.open();
  }
}

export const fakeEditor = (options: ConfigEditorOptions): ConfigEditor =>
  new FakeEditor(options) as unknown as ConfigEditor;
