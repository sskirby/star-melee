// A stand-in for the config editor (src/editor.ts) without its page, for the real Game under plain Node: the
// real ConfigEdits does the work, and a test calls that as the buttons do.
import { ConfigEdits } from '../../src/config-edits.ts';
import type { ConfigEditor, ConfigEditorOptions } from '../../src/editor.ts';

class FakeEditor {
  /** How often it has loaded the page afresh. */
  reloads = 0;
  edits: ConfigEdits;
  private readonly onClose?: () => void;

  constructor({ onClose, ...options }: ConfigEditorOptions) {
    this.onClose = onClose;
    this.edits = new ConfigEdits({ ...options, view: { showFile() {}, showLoading() {}, showFiles() {}, showStatus() {} }, reload: () => { this.reloads++; } });
  }

  get saving(): boolean { return this.edits.saving; }

  open(): Promise<void> {
    return this.edits.open();
  }

  close(): void {
    this.onClose?.();
  }
}

export const fakeEditor = (options: ConfigEditorOptions): ConfigEditor => new FakeEditor(options) as unknown as ConfigEditor;
