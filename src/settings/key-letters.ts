// What keys are called on the player's own keyboard. The game knows a key by where it is (KeyboardEvent.code), named
// after what a US keyboard has there, so keys stay under the same fingers everywhere. A French keyboard has a Z on "KeyW".

import { settings } from './settings.ts';
import type { KeyCode } from '../config/types.ts';

/** A US keyboard's signs. (Its letters are in the codes themselves.) */
const SIGNS: Readonly<Record<string, string>> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\', // (beside left Shift, where a US keyboard has no key)
};
/** What these have elsewhere. */
const ELSEWHERE: Readonly<Record<'azerty' | 'qwertz', Readonly<Record<string, string>>>> = {
  azerty: {
    KeyQ: 'A',
    KeyW: 'Z',
    KeyA: 'Q',
    KeyZ: 'W',
    KeyM: ',',
    Semicolon: 'M',
    Comma: ';',
    Period: ':',
    Slash: '!',
    Quote: 'Ù',
    Minus: ')',
    BracketLeft: '^',
    BracketRight: '$',
    Backslash: '*',
    Backquote: '²',
    IntlBackslash: '<',
  },
  qwertz: {
    KeyY: 'Z',
    KeyZ: 'Y',
    Semicolon: 'Ö',
    Quote: 'Ä',
    BracketLeft: 'Ü',
    BracketRight: '+',
    Minus: 'ß',
    Equal: '´',
    Slash: '-',
    Backslash: '#',
    Backquote: '^',
    IntlBackslash: '<',
  },
};
const OTHERS: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  NumpadAdd: 'pad +',
  NumpadSubtract: 'pad -',
  NumpadMultiply: 'pad *',
  NumpadDivide: 'pad /',
  NumpadDecimal: 'pad .',
  ShiftLeft: 'left Shift',
  ShiftRight: 'right Shift',
  ControlLeft: 'left Ctrl',
  ControlRight: 'right Ctrl',
  AltLeft: 'left Alt',
  AltRight: 'right Alt',
};

/** What the browser says is on the keys, once it has. */
let found: ReadonlyMap<string, string> | null = null;

/** Ask the browser what is on the keys. `onFound`: it knows. */
export function findLetters(onFound: () => void): void {
  const { keyboard } = navigator as Navigator & {
    keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> };
  };
  if (!keyboard?.getLayoutMap) return;
  keyboard.getLayoutMap().then(
    (map) => {
      found = map;
      onFound();
    },
    () => {
      /* not allowed here: as a browser that can't say */
    },
  );
}

/** The letter or sign printed on a key, if that is what it has. (A digit's key is known by its digit, whatever comes first on it.) */
function printed(code: KeyCode): string | undefined {
  if (!/^Key[A-Z]$/.test(code) && !Object.hasOwn(SIGNS, code)) return undefined;
  const there = knownLetter(code);
  if (!there) return SIGNS[code] ?? code.slice(3);
  const capital = there.toUpperCase();
  return capital.length === there.length ? capital : there; // (ß has none)
}

/** Human-readable key name for the help text. */
export const keyLabel = (code: KeyCode): string =>
  printed(code) ??
  OTHERS[code] ??
  code
    .replace(/^Digit/, '')
    .replace(/^Numpad/, 'pad ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');

/** The letter on this key, if the browser or the settings know of one. A QWERTY keyboard needs none: its keys are named after its letters. */
function knownLetter(code: KeyCode): string | undefined {
  const { letters } = settings();
  if (letters === 'auto') return found?.get(code)?.trim();
  return letters === 'qwerty' ? undefined : ELSEWHERE[letters][code];
}
