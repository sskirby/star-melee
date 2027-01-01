// The elements that a page always has, and boxes on screen.

/** The one element matching `sel`; the page always has it (index.html, and those of tools/). */
export function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`the page has no ${sel}`);
  return el;
}

/** A box on screen in px, as getBoundingClientRect gives it. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
