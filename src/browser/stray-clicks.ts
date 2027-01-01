// A button that acts while it is still pressed (HoldButton) may be gone by the time it is let go. Safari on a phone then gives the
// click of that press to whatever has come up under the finger, which nobody can have meant.

/** As this button begins to be held: the click that comes of this press is for nothing else on the page. */
export function keepClickOn(button: Pick<Element, 'contains'>, page: Pick<Window, 'addEventListener'> = window): void {
  const until = new AbortController(),
    { signal } = until;
  // (The next press has a click of its own.)
  page.addEventListener('pointerdown', () => until.abort(), { signal, capture: true });
  page.addEventListener(
    'click',
    (e) => {
      if (!e.detail) return; // a key
      until.abort();
      if (button.contains(e.target as Node | null)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    { signal, capture: true },
  );
}
