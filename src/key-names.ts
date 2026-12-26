// The names a key can have in config/controls.json: the KeyboardEvent.code values of the
// UI Events standard (https://www.w3.org/TR/uievents-code/) and the older ones browsers still send.

import { suggest } from './schema.ts';
import type { KeyCode, PlayerKeys } from './types.ts';

const numbered = (name: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${name}${from + i}`);
const words = (text: string) => text.trim().split(/\s+/);

const KEY_NAMES = new Set([
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`),
  ...numbered('Digit', 0, 9), ...numbered('Numpad', 0, 9), ...numbered('F', 1, 24), ...numbered('Lang', 1, 5),
  ...words(`
    ArrowUp ArrowDown ArrowLeft ArrowRight
    Escape Tab CapsLock Space Enter Backspace ContextMenu Fn FnLock
    ShiftLeft ShiftRight ControlLeft ControlRight AltLeft AltRight MetaLeft MetaRight OSLeft OSRight
    Backquote Minus Equal BracketLeft BracketRight Backslash Semicolon Quote Comma Period Slash
    IntlBackslash IntlHash IntlRo IntlYen Convert NonConvert KanaMode Hiragana Katakana
    Insert Delete Home End PageUp PageDown Help PrintScreen ScrollLock Pause NumLock
    NumpadAdd NumpadSubtract NumpadMultiply NumpadDivide NumpadDecimal NumpadComma NumpadEnter NumpadEqual
    NumpadBackspace NumpadClear NumpadClearEntry NumpadHash NumpadStar NumpadParenLeft NumpadParenRight NumpadChangeSign
    NumpadMemoryAdd NumpadMemoryClear NumpadMemoryRecall NumpadMemoryStore NumpadMemorySubtract
    BrowserBack BrowserFavorites BrowserForward BrowserHome BrowserRefresh BrowserSearch BrowserStop
    AudioVolumeDown AudioVolumeMute AudioVolumeUp VolumeDown VolumeMute VolumeUp BrightnessDown BrightnessUp
    MediaPlay MediaPause MediaRecord MediaFastForward MediaRewind MediaPlayPause MediaSelect MediaStop MediaTrackNext MediaTrackPrevious
    LaunchApp1 LaunchApp2 LaunchControlPanel LaunchMail LaunchMediaPlayer LaunchScreenSaver MailForward MailReply MailSend
    Eject Power Sleep WakeUp DisplayToggleIntExt KeyboardLayoutSelect LaunchAssistant MicrophoneMuteToggle PrivacyScreenToggle
    SelectTask ShowAllWindows ZoomToggle Abort Again Copy Cut Find Open Paste Props Resume Select Suspend Turbo Undo Hyper Super
  `),
]);

/** The arrow keys, by what they do on a screen with one highlight to move, whoever flies with which keys. */
export const ARROWS = { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const;

export const PLAYER_KEYS = ['thrust', 'down', 'left', 'right', 'primary', 'secondary'] as const;

/** What a player's keys do, and which they are. Leaves out notes and settings the game doesn't know, which may hold anything. */
export const boundKeys = (keys: PlayerKeys): [use: string, key: KeyCode][] =>
  PLAYER_KEYS.flatMap((use) => (keys[use] === undefined ? [] : [[use, keys[use]]]));

export const isKeyName = (name: string): boolean => KEY_NAMES.has(name);

/** ' (did you mean "Escape"?)', if a key is close to this name: its letter, digit or arrow alone, the start of it, or a slip or two away. */
export function suggestKey(name: string): string {
  const typed = name.toLowerCase(), names = [...KEY_NAMES];
  const near = names.find((k) => ['', 'key', 'digit', 'arrow'].some((kind) => k.toLowerCase() === kind + typed))
    ?? (typed.length > 2 ? names.find((k) => k.toLowerCase().startsWith(typed)) : undefined);
  return suggest(near ?? name, names);
}
