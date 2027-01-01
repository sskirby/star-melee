// A button that acts while it is still pressed (HoldButton) may be gone by the time it is let go. Browsers on phones then give the
// click of that press to whatever has come up under the finger, which nobody can have meant.

/** As a press of this button ends: the click that the browser makes of it is for nothing else on the page. */
export function keepClickOn(button: Pick<Element, 'contains'>, page: Pick<Window, 'addEventListener'> = window): void {
  const until = new AbortController(),
    options = { signal: until.signal, capture: true };
  // That click comes before any other finger lands or lifts, so what comes after that is another's.
  for (const type of ['pointerdown', 'pointerup'] as const) page.addEventListener(type, () => until.abort(), options);
  page.addEventListener(
    'click',
    (e) => {
      if (!e.detail) return; // a key
      until.abort();
      if (button.contains(e.target as Node | null)) return;
      e.stopImmediatePropagation();
      e.preventDefault(); // (or a link still opens)
    },
    options,
  );
}
