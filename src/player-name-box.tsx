// The box in which a player types their name (src/player-name.ts), wherever it is asked for. What is typed counts
// and is saved at once; the other players of an online game hear of it when the box is left, or goes.

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isFunctionKey } from './input.ts';
import type { Game } from './main.ts';
import { typedName } from './player-name.ts';
import { TextInput } from './ui-kit.tsx';

/** The box with the focus: what is in it, and when that last changed. Still so as its screen makes way for another. */
let inUse: { text: string; typedAt: number } | null = null;
/** Milliseconds after a key in which more are likely to come. */
const STILL_TYPING_MS = 1500;
/** The player is in the middle of typing: a box that comes up now takes over. (One who only left the focus here means the next keys for the game.) */
const stillTyping = () => (inUse && performance.now() - inUse.typedAt < STILL_TYPING_MS ? inUse : null);

/** A box has the focus, which nothing that comes up may take from it. */
export const nameBoxInUse = (): boolean => inUse !== null;

/** Typing a name presses none of the game's keys. Enter and Esc leave the box, and Enter goes on to `next`. */
function nameKey(e: KeyboardEvent<HTMLInputElement>, next?: () => HTMLElement | null): void {
  if (isFunctionKey(e.code)) return;
  e.stopPropagation();
  // (229: Safari's Enter that accepts what an input method composed.)
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  e.currentTarget.blur();
  if (e.key === 'Enter') next?.()?.focus();
}

/** `next`: what gets the focus after Enter. `label`: what a screen reader calls the box. `other`: it isn't for the player's own name, but for this one. */
export function PlayerNameBox({ g, id, className, label = 'Your name', placeholder = 'Your name', next, other }: { g: Game; id: string; className?: string; label?: string; placeholder?: string; next?: () => HTMLElement | null; other?: { name: string; set: (text: string) => void } }) {
  const [typed, setTyped] = useState(() => (other ? other.name : stillTyping()?.text ?? g.myName));
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const typedAt = other ? undefined : stillTyping()?.typedAt;
    if (typedAt !== undefined) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      inUse = { text: el.value, typedAt };
    }
    // A box that goes says no blur. (A moment later: nothing can be drawn while this goes.)
    return () => queueMicrotask(() => {
      if (!document.activeElement?.matches('.name-box')) inUse = null;
      g.online?.sayName();
    });
  }, [g]); // (only as it comes and goes)
  const change = (el: HTMLInputElement, composing: boolean) => {
    if (!composing) { // (cutting short what an input method composes would double its letters)
      const cursor = el.selectionStart ?? el.value.length;
      const { before, after } = typedName(el.value.slice(0, cursor), el.value.slice(cursor));
      if (before + after !== el.value) {
        el.value = before + after;
        el.setSelectionRange(before.length, before.length);
      }
    }
    setTyped(el.value);
    inUse = { text: el.value, typedAt: performance.now() };
    if (other) other.set(el.value); else g.setMyName(el.value);
  };
  return (
    <TextInput ref={box} id={id} className={`name-box ${className ?? ''}`} aria-label={label} placeholder={placeholder} autoComplete="off" autoCapitalize="words" spellCheck="false" enterKeyHint="done" value={typed}
               onChange={(e) => change(e.target, (e.nativeEvent as InputEvent).isComposing)} onKeyDown={(e) => nameKey(e, next)}
               onCompositionEnd={(e) => change(e.currentTarget, false)}
               onFocus={() => { inUse ??= { text: typed, typedAt: -Infinity }; }}
               onBlur={() => { inUse = null; if (!other) setTyped(g.myName); g.online?.sayName(); }} />);
}
