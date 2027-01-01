// The box in which a player types their name (src/settings/player-name.ts), wherever it is asked for: this browser's own player, or player 2
// at the same keyboard, whose name is only for the gauntlet's leaderboard. What is typed counts
// and is saved at once; the other players of an online game hear of it when the box is left, or goes.

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isFunctionKey } from '../../settings/input.ts';
import type { Game } from '../../app/main.ts';
import { typedName } from '../../settings/player-name.ts';
import { TextInput } from './ui-kit.tsx';

/** The box with the focus: what is in it, and when that last changed. Still so as its screen makes way for another. */
let inUse: { text: string; typedAt: number; second: boolean } | null = null;
/** Milliseconds after a key in which more are likely to come. */
const STILL_TYPING_MS = 1500;
/** The player is in the middle of typing: a box for the same name that comes up now takes over. (One who only left the focus here means the next keys for the game.) */
const stillTyping = (second: boolean) =>
  inUse?.second === second && performance.now() - inUse.typedAt < STILL_TYPING_MS ? inUse : null;

/** A box has the focus, which nothing that comes up may take from it. */
export const nameBoxInUse = (): boolean => inUse !== null;

/** Enter or Esc, but not one that is an input method's. (229: Safari's Enter that accepts what was composed.) */
const leavesTheBox = (e: KeyboardEvent): boolean =>
  !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && (e.key === 'Enter' || e.key === 'Escape');

/** Cut what is typed to what a name may hold, with the cursor staying where it was. */
function cutToName(el: HTMLInputElement): void {
  const cursor = el.selectionStart ?? el.value.length;
  const { before, after } = typedName(el.value.slice(0, cursor), el.value.slice(cursor));
  if (before + after === el.value) return;
  el.value = before + after;
  el.setSelectionRange(before.length, before.length);
}

/** Typing a name presses none of the game's keys. Enter and Esc leave the box, and Enter goes on to `next`. */
function nameKey(e: KeyboardEvent<HTMLInputElement>, next?: () => HTMLElement | null): void {
  if (isFunctionKey(e.code)) return;
  e.stopPropagation();
  if (!leavesTheBox(e)) return;
  e.preventDefault();
  e.currentTarget.blur();
  if (e.key === 'Enter') next?.()?.focus();
}

/** `next`: what gets the focus after Enter. `label`: what a screen reader calls the box. `second`: it is for player 2 at this keyboard. */
export function PlayerNameBox({
  g,
  id,
  className,
  label = 'Your name',
  placeholder = 'Your name',
  next,
  second = false,
}: {
  g: Game;
  id: string;
  className?: string;
  label?: string;
  placeholder?: string;
  next?: () => HTMLElement | null;
  second?: boolean;
}) {
  const name = second ? g.coop.partnerName : g.myName;
  /** What is in the box while it has the focus. Else it has the name, which may be changed elsewhere. */
  const [typed, setTyped] = useState(() => stillTyping(second)?.text ?? null);
  const box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const typedAt = stillTyping(second)?.typedAt;
    if (typedAt !== undefined) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      inUse = { text: el.value, typedAt, second };
    }
    // A box that goes says no blur. (A moment later: nothing can be drawn while this goes.)
    return () =>
      queueMicrotask(() => {
        if (!document.activeElement?.matches('.name-box')) inUse = null;
        g.online?.sayName();
      });
  }, [g, second]);
  const change = (el: HTMLInputElement, composing: boolean) => {
    if (!composing) cutToName(el); // (cutting short what an input method composes would double its letters)
    setTyped(el.value);
    inUse = { text: el.value, typedAt: performance.now(), second };
    if (second) g.coop.setPartnerName(el.value);
    else g.setMyName(el.value);
  };
  return (
    <TextInput
      ref={box}
      id={id}
      className={`name-box ${className ?? ''}`}
      aria-label={label}
      placeholder={placeholder}
      autoComplete="off"
      autoCapitalize="words"
      spellCheck="false"
      enterKeyHint="done"
      value={typed ?? name}
      onChange={(e) => change(e.target, (e.nativeEvent as InputEvent).isComposing)}
      onKeyDown={(e) => nameKey(e, next)}
      onCompositionEnd={(e) => change(e.currentTarget, false)}
      onFocus={() => {
        inUse ??= { text: typed ?? name, typedAt: -Infinity, second };
        setTyped(inUse.text);
      }}
      onBlur={() => {
        inUse = null;
        setTyped(null);
        // (Not if it is the whole window that was left: the name may be half typed.)
        if (g.overlay === 'menu' && document.hasFocus()) g.gauntlet.nameGiven();
        g.online?.sayName();
      }}
    />
  );
}
