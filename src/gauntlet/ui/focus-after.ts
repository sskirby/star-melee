// Where the keyboard's focus goes when the button that had it is gone, so that the next Enter doesn't start a run.

import { useLayoutEffect, useRef } from 'react';

/** What this element has for an Enter that was meant for a button that has gone: the focus, and with it that one Enter. */
function takeOver(el: HTMLElement): void {
  el.tabIndex = -1; // (only for as long as it has the focus, or a click on it would take that, and the next Enter with it)
  // (A window that the player leaves for another also says blur, but the focus is still here when they come back.)
  el.onblur = () => {
    if (document.activeElement === el) return;
    el.removeAttribute('tabindex');
    el.onkeydown = null;
  };
  el.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.target !== el) return;
    e.stopPropagation();
    if (!e.repeat) el.blur(); // (else it is still the press that made the button go)
  };
  el.focus();
}

/** The ref of a button among the players' columns that goes once it is pressed: the box around them, which stays, has its focus then. */
export const handOn = (button: HTMLButtonElement | null) => () => {
  if (!button || document.activeElement !== button) return;
  queueMicrotask(() => {
    const players = button.isConnected ? null : document.getElementById('players');
    if (players) takeOver(players);
  });
};

/**
 * A button that goes when it has done its job leaves the focus nowhere, and the next Enter, meant for it, would start a
 * run. So what is left in its place gets the focus (`left`), and one Enter. Give the button `button` as its ref.
 */
export function useFocusAfter() {
  const button = useRef<HTMLButtonElement>(null),
    left = useRef<HTMLElement>(null),
    had = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const el = left.current;
    if (had.current && !had.current.isConnected && el) takeOver(el);
    had.current = null;
  });
  return {
    button,
    ref: (el: HTMLButtonElement | null) => {
      button.current = el;
      return () => {
        had.current = document.activeElement === el ? el : null;
        button.current = null;
      };
    },
    left: {
      ref: (el: HTMLElement | null) => {
        left.current = el;
      },
    },
  };
}
