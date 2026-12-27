// A list kept in this browser (localStorage), such as the runs waiting to be sent (src/unsent-runs.ts). Other tabs may
// change it too, so it is read afresh before every change.

import { browserStorage, keep } from './storage.ts';

export class SavedList<T> {
  /** The list as this page last knew it. */
  all: readonly T[] = [];
  /** What the browser's storage, blocked or full, didn't take: it lasts until the page closes. */
  private loose: readonly T[] = [];
  private readonly key: string;
  private readonly parse: (text: string | null) => T[];
  private readonly same: (a: T, b: T) => boolean;

  /** `parse`: what is in the saved text, without anything that makes no sense. `same`: are these the same thing? */
  constructor(key: string, parse: (text: string | null) => T[], same: (a: T, b: T) => boolean) {
    this.key = key;
    this.parse = parse;
    this.same = same;
    this.read();
  }

  /** Is all of it kept for the next visit? */
  get kept(): boolean { return !this.loose.length; }

  /** The list as it is now, with what other tabs did to it. */
  read(): readonly T[] {
    let stored: T[] = [];
    try { stored = this.parse(localStorage.getItem(this.key)); } catch { /* blocked */ }
    return this.all = [...stored.filter((s) => !this.loose.some((l) => this.same(l, s))), ...this.loose];
  }

  write(all: readonly T[]): void {
    this.all = all;
    if (all.length) this.loose = keep(this.key, JSON.stringify(all)) ? [] : all;
    else {
      browserStorage()?.removeItem(this.key); // (which even a full storage does)
      this.loose = [];
    }
  }
}

/** The list in what was saved, or an empty one if it holds none. */
export function parseList(text: string | null): unknown[] {
  try {
    const saved: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
