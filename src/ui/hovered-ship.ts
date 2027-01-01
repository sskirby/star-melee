// Which ship in a list has its sheet up (src/ui/ship-cards.tsx), as the mouse, a finger or a pen says.

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** The ship whose sheet is up, by its row in a list. `tapped`: a tap opened it. */
export interface Hovered {
  id: string;
  el: HTMLElement;
  tapped: boolean;
}
export type Card = RefObject<HTMLDivElement | null>;

/**
 * The ship in a list whose sheet `card` is to show. A finger can't hover: tapping a ship
 * shows its sheet, and the next tap anywhere else (the sheet itself too) closes it. A mouse on a touch screen still hovers.
 */
export function useHoveredShip(card: Card): Hovered | null {
  const [hover, setHover] = useState<Hovered | null>(null);
  const pointer = useRef<HoverWatch>(null);
  useEffect(() => {
    pointer.current = new HoverWatch(card, setHover);
    return pointer.current.listen();
  }, []);
  // A redraw can take the row away (a match starts) or give it another ship (a new team): its card goes too.
  useLayoutEffect(() => {
    if (hover && (!hover.el.isConnected || hover.el.dataset.tipShip !== hover.id)) pointer.current!.hide();
  });
  return hover;
}

/** What the pointers and keys do to the card. A finger taps and a mouse hovers. A pen does both: it taps as a finger does when it presses, and hovers as a mouse does above the screen. */
class HoverWatch {
  private readonly card: Card;
  private readonly changed: (to: Hovered | null) => void;
  /** The row whose ship the card shows, and whether a tap opened it. */
  private shown: HTMLElement | null = null;
  private byTap = false;
  /** The last pointer tapped. A tap also fires mouseover, which must not open the card. */
  private touch = false;
  private pen = false;
  /** The last press was on the card, by the only finger down (with two, no browser makes a click). */
  private pressed = false;
  /** A tap that closes a card keeps it closed while a stylus stays above the ship under it. */
  private closed: Element | null = null;
  /** Where the mouse was. After a click or a key press it counts again once it moves: until then, only the page may be changing, under it. */
  private mouse = '';
  private resting = false;

  constructor(card: Card, changed: (to: Hovered | null) => void) {
    this.card = card;
    this.changed = changed;
  }

  /** Listen to the page. Returns what ends that. */
  listen(): () => void {
    const until = new AbortController(),
      { signal } = until,
      first = { signal, capture: true };
    for (const type of ['pointerover', 'pointerdown', 'pointermove'] as const)
      document.addEventListener(type, (e) => this.notePointer(e), first);
    document.addEventListener('mousedown', (e) => this.press(e), first);
    document.addEventListener('click', (e) => this.tap(e), first);
    for (const type of ['mouseover', 'mousemove'] as const)
      document.addEventListener(type, (e) => this.hoverOver(e), { signal });
    // (Before a filter box keeps it from the game.)
    document.addEventListener('keydown', () => this.keyPressed(), first);
    // The wheel moves the list under a still mouse on purpose.
    document.addEventListener('wheel', () => void (this.resting = false), { signal, passive: true });
    document.documentElement.addEventListener('mouseleave', () => this.leave(), { signal });
    return () => until.abort();
  }

  hide(): void {
    this.shown = null;
    this.byTap = false;
    this.changed(null);
  }

  private show(el: HTMLElement, { byTap }: { byTap: boolean }): void {
    this.shown = el;
    this.byTap = byTap;
    this.changed({ id: el.dataset.tipShip ?? '', el, tapped: byTap });
  }

  private notePointer(e: PointerEvent): void {
    if (e.type === 'pointerdown') this.pressed = e.isPrimary && isIn(this.card, e.target);
    // Coming over something counts only for a press, which a pen is first heard of that way, before the mouseover. The browser
    // makes up the rest when the page changes under a still pointer, after a tap has closed a card for one.
    if (e.type === 'pointerover' && !(e.pointerType === 'touch' || (isPressed(e) && e.pointerType === 'pen'))) return;
    this.pen = e.pointerType === 'pen';
    this.touch = e.pointerType === 'touch' || (this.pen && (e.type === 'pointerdown' || isPressed(e)));
  }

  private press(e: MouseEvent): void {
    if (this.onMouseCard(e) || this.besideCard(e)) e.preventDefault(); // (or a text box under it takes the focus)
  }

  /** A card the mouse opened lets a finger through to what's under it. A tap on the card only closes it, as on any other. */
  private onMouseCard(e: MouseEvent): boolean {
    return this.touch && !this.byTap && isOver(this.card, e);
  }
  /** Safari on a phone gives a tap near the card's edge to a button that shows beside it: that tap is the card's all the same. */
  private besideCard(e: MouseEvent): boolean {
    return this.pressed && this.byTap && !isIn(this.card, e.target);
  }

  private tap(e: MouseEvent): void {
    if (!this.touch) {
      this.resting = true;
      return;
    }
    if (this.besideCard(e)) {
      e.preventDefault();
      e.stopPropagation();
      this.shut(e);
      return;
    }
    const el = tappedRow(e.target);
    // But a stylus hovers on its way to a tap, over the card it is opening: on that ship's own row, the tap is the ship's.
    if (!(this.pen && el === this.shown) && this.onMouseCard(e)) {
      e.stopPropagation();
      this.shut(e);
    } else if (!el || (el === this.shown && this.byTap)) this.shut(e);
    else this.show(el, { byTap: true });
  }

  private shut({ clientX, clientY }: MouseEvent): void {
    const under = this.pen
      ? document.elementsFromPoint(clientX, clientY).find((n) => n.matches('[data-tip-ship]'))
      : undefined;
    this.hide();
    this.closed = under ?? null;
  }

  private hoverOver(e: MouseEvent): void {
    const at = `${e.screenX} ${e.screenY}`;
    if (at !== this.mouse) this.resting = false;
    this.mouse = at;
    // (A pen on its way to tap a card shut mustn't close it first, and leave the tap to what's under it.)
    if (this.touch || this.resting || (this.pen && this.byTap && isIn(this.card, e.target))) return;
    const el = rowAt(e.target);
    if (el !== this.closed) this.closed = null;
    else if (this.pen && el) return;
    if (el === this.shown) return;
    if (el) this.show(el, { byTap: false });
    else this.hide();
  }

  private keyPressed(): void {
    this.resting = true;
    this.hide();
  }

  private leave(): void {
    this.closed = null;
    this.hide();
  }
}

const rowAt = (target: EventTarget | null): HTMLElement | null =>
  (target as Element | null)?.closest?.<HTMLElement>('[data-tip-ship]') ?? null;
/** The row that a tap there is for: none if it is on something that has a use of its own. */
const tappedRow = (target: EventTarget | null): HTMLElement | null =>
  (target as Element | null)?.closest?.('[data-no-tip]') ? null : rowAt(target);

const isIn = (card: Card, target: EventTarget | null): boolean => !!card.current?.contains(target as Node);
/** Is this within the card's edges, whatever it is on? */
function isOver(card: Card, { clientX: x, clientY: y }: MouseEvent): boolean {
  const box = card.current?.getBoundingClientRect();
  return !!box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
}
/** A pen touches the screen, or the mouse has its main button down. (The button on a pen's side still hovers.) */
const isPressed = (e: PointerEvent): boolean => (e.buttons & 1) > 0;
