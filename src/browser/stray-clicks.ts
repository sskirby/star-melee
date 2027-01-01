// A button that acts while it is still pressed (HoldButton) may be gone by the time it is let go. Browsers on phones then give the
// click of that press to whatever has come up under the finger, which nobody can have meant.

/** As this finger (or the mouse) begins to hold the button: the click that the browser makes of it is for nothing else on the page. */
export function keepClickOn(
  button: Pick<Element, 'contains'>,
  finger: number,
  page: Pick<Window, 'addEventListener'> = window,
): void {
  const until = new AbortController(),
    options = { signal: until.signal, capture: true };
  // Once another finger lands or lifts the click may be that one's, and browsers make none of this one's.
  // (That this finger lifts isn't always heard here, if the button has gone.)
  page.addEventListener('pointerdown', () => until.abort(), options);
  page.addEventListener('pointerup', (e) => e.pointerId !== finger && until.abort(), options);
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
