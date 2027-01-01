// What the keys do on a screen. Each screen says it once, as a list of `KeyUse`s: a key, and the `Act` that it does. The game looks there
// for what a key pressed does, and a button of the same `Act` for the key in its label (KeyButton in src/ui/kit/ui-kit.tsx), so the two
// can't differ. Which list counts: ScreenKeys (src/app/screen-keys.ts). The keys that fly, or move a highlight, are no part of this.

import type { KeyCode } from '../config/types.ts';
import type { HeldAction } from './match-flow.ts';

/** Something that a button does, or a key, or both. */
export interface Act {
  run(): void;
  /** It takes holding the key or the button (HoldButton) for a second: then `run` is only what happens as the key goes down. */
  readonly holds?: HeldAction;
}

export const act = (run: () => void): Act => ({ run });

/** What is done once it has been held long enough. `run`: what the key does as it goes down. */
export const heldAct = (holds: HeldAction, run = () => {}): Act => ({ holds, run });

export interface KeyUse {
  /** Escape is also whichever key pauses, and Enter also the one of the number pad. No key at all if it has none just now. */
  readonly key: KeyCode | undefined;
  readonly act: Act;
  /** For what has to be held: what the key does if it is let go at once. */
  readonly tap?: Act;
  /** The screen has only just come up, so nobody can mean it yet: the key does nothing. */
  readonly tooSoon?: boolean;
  /** It can't be undone, so it does nothing in a frame that also moved the highlight, or did another such thing. */
  readonly onItsOwn?: boolean;
  /** No button does this (or none that has room for words), so no label says it. The integration tests fail if a button is missing and this doesn't say so. */
  readonly noButton?: boolean;
}

/** Only keeps the key from whatever it does elsewhere. */
export const NOTHING = act(() => {});

/** The key for this, if it has one: the first, and only if nothing before it in the list takes that key. */
export const keyFor = (uses: readonly KeyUse[], is: (act: Act) => boolean): KeyCode | undefined =>
  uses.find(
    (use, i) =>
      use.key !== undefined &&
      (is(use.act) || (!!use.tap && is(use.tap))) &&
      !uses.slice(0, i).some((before) => before.key === use.key),
  )?.key;
