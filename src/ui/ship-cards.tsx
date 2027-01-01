// The stat sheets of ships: beside the columns of the menu for what is picked, and beside any ship in a list that the mouse is on or that was tapped.

import { useLayoutEffect, useRef, useState, useEffect, useSyncExternalStore, type RefObject } from 'react';
import { menuScreens } from './mode-screens.ts';
import { cardRows } from '../config/abilities/index.ts';
import { shipCard } from '../campaign/campaign-words.ts';
import { pickedCardHeights, pickedCardSide, placeShipTip, placeTipLeft, ROOM_FOR_CARDS } from './kit/ui-layout.ts';
import { short } from '../maths/util.ts';
import { Badge, cx, Picture, SheetBox } from './kit/ui-kit.tsx';
import type { Game } from '../app/main.ts';
import type { Ability, ShipConfig } from '../config/types.ts';

type GameProps = { g: Game };
type PlayerProps = { g: Game; i: number };

/** Is the window wide enough for the picked ships' cards beside the columns (ShipCards)? (On a phone the columns take the whole width: `phone` in styles.css.) */
const PHONE = '(pointer: coarse) and (max-height: 500px)';
const roomQuery = window.matchMedia(`(min-width: ${ROOM_FOR_CARDS}px) and (not (${PHONE}))`);
const useRoomForCards = () =>
  useSyncExternalStore(
    (changed) => {
      roomQuery.addEventListener('change', changed);
      return () => roomQuery.removeEventListener('change', changed);
    },
    () => roomQuery.matches,
    () => roomQuery.matches,
  );

/**
 * A sheet too tall for the room it has first does without its picture, then without its words (keeping the numbers, and the
 * picture if that still fits), and then sets the numbers closer together. If they don't fit either, it scrolls.
 */
function fitSheet(el: HTMLElement): void {
  el.style.overflowY = 'hidden'; // (the scroll bar of a try that didn't fit would make the next one narrower)
  for (const [brief, bare, tight] of [
    [false, false, false],
    [false, true, false],
    [true, false, false],
    [true, true, false],
    [true, true, true],
  ]) {
    for (const [name, on] of [
      ['brief', brief],
      ['bare', bare],
      ['tight', tight],
    ] as const)
      if (on) el.dataset[name] = '';
      else delete el.dataset[name];
    if (el.scrollHeight <= el.clientHeight) break;
  }
  el.style.overflowY = '';
}

/** A sheet of the pause screen does without its picture where the picture makes it taller and the screen has to scroll. */
export function fitPauseSheets(screen: HTMLElement): void {
  const sheets = [...screen.querySelectorAll<HTMLElement>('.pause-ship')];
  for (const sheet of sheets) delete sheet.dataset.bare;
  for (const sheet of sheets) {
    if (screen.scrollHeight <= screen.clientHeight) break;
    const tall = sheet.offsetHeight;
    sheet.dataset.bare = '';
    if (sheet.offsetHeight >= tall) delete sheet.dataset.bare;
  }
  // One that a later sheet's picture made room for after all gets its own back.
  for (const sheet of sheets.filter((s) => 'bare' in s.dataset)) {
    const scrolled = Math.max(screen.scrollHeight, screen.clientHeight);
    delete sheet.dataset.bare;
    if (screen.scrollHeight > scrolled) sheet.dataset.bare = '';
  }
}

/** Is this a phone held sideways? Its cards have no room for a picture. (`phone` in styles.css.) */
const onPhone = () => window.matchMedia(PHONE).matches;

/** The ship whose sheet is up, by its row in a list. `tapped`: a tap opened it. */
interface Hovered {
  id: string;
  el: HTMLElement;
  tapped: boolean;
}
type Card = RefObject<HTMLDivElement | null>;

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

/**
 * The ship in a list whose sheet `card` is to show, as the mouse, a finger or a pen says. A finger can't hover: tapping a ship
 * shows its sheet, and the next tap anywhere else (the sheet itself too) closes it. A mouse on a touch screen still hovers.
 */
function useHoveredShip(card: Card): Hovered | null {
  const [hover, setHover] = useState<Hovered | null>(null);
  const shown = useRef<HTMLElement | null>(null),
    byTap = useRef(false);
  const show = (el: HTMLElement | null, tapped = false) => {
    shown.current = el;
    byTap.current = tapped;
    setHover(el && { id: el.dataset.tipShip ?? '', el, tapped });
  };
  const hide = () => show(null);
  useEffect(() => {
    // A finger taps and a mouse hovers. A pen does both: it taps as a finger does when it presses, and hovers as a mouse does above the screen.
    let touch = false,
      pen = false; // (`touch`: the last pointer tapped. A tap also fires mouseover, which must not open the card.)
    let pressed = false; // the last press was on the card, by the only finger down (with two, no browser makes a click)
    const pointer = (e: PointerEvent) => {
      if (e.type === 'pointerdown') pressed = e.isPrimary && isIn(card, e.target);
      // Coming over something counts only for a press, which a pen is first heard of that way, before the mouseover. The browser
      // makes up the rest when the page changes under a still pointer, after a tap has closed a card for one.
      if (e.type === 'pointerover' && !(e.pointerType === 'touch' || (isPressed(e) && e.pointerType === 'pen'))) return;
      pen = e.pointerType === 'pen';
      touch = e.pointerType === 'touch' || (pen && (e.type === 'pointerdown' || isPressed(e)));
    };
    // A card the mouse opened lets a finger through to what's under it. A tap on the card only closes it, as on any other.
    const onMouseCard = (e: MouseEvent) => touch && !byTap.current && isOver(card, e);
    // Safari on a phone gives a tap near the card's edge to a button that shows beside it: that tap is the card's all the same.
    const besideCard = (e: MouseEvent) => pressed && byTap.current && !isIn(card, e.target);
    const press = (e: MouseEvent) => {
      if (onMouseCard(e) || besideCard(e)) e.preventDefault();
    }; // (or a text box under it takes the focus)
    // A tap that closes a card keeps it closed while a stylus stays above the ship under it.
    let closed: Element | null = null;
    const shut = ({ clientX, clientY }: MouseEvent) => {
      const under = pen ? document.elementsFromPoint(clientX, clientY).find((n) => n.matches('[data-tip-ship]')) : null;
      hide();
      closed = under ?? null;
    };
    // After a click or a key press the mouse counts again once it moves: until then, only the page may be changing, under it.
    let mouse = '',
      resting = false;
    const tap = (e: MouseEvent) => {
      if (!touch) {
        resting = true;
        return;
      }
      if (besideCard(e)) {
        e.preventDefault();
        e.stopPropagation();
        shut(e);
        return;
      }
      const el = tappedRow(e.target);
      // But a stylus hovers on its way to a tap, over the card it is opening: on that ship's own row, the tap is the ship's.
      if (!(pen && el === shown.current) && onMouseCard(e)) {
        e.stopPropagation();
        shut(e);
      } else if (!el || (el === shown.current && byTap.current)) shut(e);
      else show(el, true);
    };
    const over = (e: MouseEvent) => {
      const at = `${e.screenX} ${e.screenY}`;
      if (at !== mouse) resting = false;
      mouse = at;
      // (A pen on its way to tap a card shut mustn't close it first, and leave the tap to what's under it.)
      if (touch || resting || (pen && byTap.current && isIn(card, e.target))) return;
      const el = rowAt(e.target);
      if (el !== closed) closed = null;
      else if (pen && el) return;
      if (el !== shown.current) show(el);
    };
    const key = () => {
      resting = true;
      hide();
    };
    // The wheel moves the list under a still mouse on purpose.
    const wheel = () => {
      resting = false;
    };
    const leave = () => {
      closed = null;
      hide();
    };
    const until = new AbortController(),
      { signal } = until,
      first = { signal, capture: true };
    for (const type of ['pointerover', 'pointerdown', 'pointermove'] as const)
      document.addEventListener(type, pointer, first);
    document.addEventListener('mousedown', press, first);
    document.addEventListener('click', tap, first);
    for (const type of ['mouseover', 'mousemove'] as const) document.addEventListener(type, over, { signal });
    document.addEventListener('keydown', key, first); // (before a filter box keeps it from the game)
    document.addEventListener('wheel', wheel, { signal, passive: true });
    document.documentElement.addEventListener('mouseleave', leave, { signal });
    return () => until.abort();
  }, []);
  // A redraw can take the row away (a match starts) or give it another ship (a new team): its card goes too.
  useLayoutEffect(() => {
    if (hover && (!hover.el.isConnected || hover.el.dataset.tipShip !== hover.id)) hide();
  });
  return hover;
}

/** Put the card beside the player's column, level with this row of it (placeShipTip), or beside the campaign's map. */
function placeBesideRow(card: HTMLElement, row: HTMLElement): void {
  const map = row.closest('#map-panel');
  // In #ui, which is as large as the window but for what a phone with a notch wants kept clear.
  const ui = document.getElementById('ui')!.getBoundingClientRect();
  const within = (el: Element) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { left: left - ui.left, top: top - ui.top, width, height };
  };
  const boxes = () => ({
    card: within(card),
    row: within(row),
    column: within(map ?? row.closest('.player, .side') ?? row),
    screen: ui,
  });
  card.removeAttribute('style');
  delete card.dataset.brief;
  delete card.dataset.bare;
  if (!map) {
    if (card.scrollHeight > card.clientHeight) card.dataset.bare = '';
    putAt(card, placeShipTip(boxes()));
    return;
  }
  const { width, maxHeight } = placeTipLeft(boxes());
  putAt(card, { width, maxHeight });
  fitSheet(card);
  putAt(card, placeTipLeft(boxes()));
}

/** Set these of an element's styles, in pixels. */
function putAt({ style }: HTMLElement, at: Partial<Record<'left' | 'top' | 'width' | 'maxHeight', number>>): void {
  for (const [name, px] of Object.entries(at)) style[name as keyof typeof at] = `${px}px`;
}

/**
 * The stat sheets on screen. The ship each player has picked for a duel has its own beside their
 * column, if the window has room. Hovering any ship in a list, or tapping it, shows that ship's beside the list, or
 * in place of the picked one's.
 */
export function ShipCards({ g }: GameProps) {
  const tip = useRef<HTMLDivElement>(null),
    hover = useHoveredShip(tip);
  const roomy = useRoomForCards(),
    { cards } = menuScreens(g);
  const picking = roomy && !g.touchUi && g.overlay === 'menu' && !g.sidePage && !!cards;
  // Measured after drawing, since that's when the card has a size.
  useLayoutEffect(() => {
    if (hover && tip.current) placeBesideRow(tip.current, hover.el);
  }, [hover]);
  if (picking) return <PickedSheets g={g} ids={cards(g)} hover={hover} />;
  return hover && <HoveredSheet g={g} ref={tip} hover={hover} />;
}

/** The sheet of the ship in a list that the mouse is on, or that was tapped. */
function HoveredSheet({ g, ref, hover }: GameProps & { ref: Card; hover: Hovered }) {
  const { ship = null, top = [] } = shipCard(g, hover.id, hover.el.dataset.tipOwn) ?? {};
  if (!ship) return null;
  return (
    <SheetBox
      id="ship-tip"
      ref={ref}
      className={cx(
        'absolute z-20 max-h-[calc(100dvh-24px)] w-[300px] overflow-y-auto',
        // One a tap opened takes the next tap, to close. One the mouse is showing lets the mouse through to the ship under it,
        // on a touch screen too: a card that took the pointer would close, open again and eat the click.
        !hover.tapped && 'pointer-events-none',
      )}
    >
      {hover.tapped && <div className="-mt-1 mb-0.5 text-right text-2xs opacity-60">Tap to close ✕</div>}
      {top.length > 0 && <p className="m-0 mb-1 text-gold">{top.join(', ')}</p>}
      <ShipSheet g={g} s={ship} />
    </SheetBox>
  );
}

/** The sheets of the picked ships (`ids`), or for one player in place of it that of the ship that the mouse is on in their list. */
function PickedSheets({ g, ids, hover }: GameProps & { ids: string[]; hover: Hovered | null }) {
  const at = hover && Number(hover.el.closest<HTMLElement>('.player')?.dataset.player);
  return ids.map((id, i) => {
    const hovered = i === at,
      s = g.shipById(hovered ? hover!.id : id);
    return s && <PickedSheet key={i} g={g} i={i} s={s} hovered={hovered} />;
  });
}

/** The sheet that stays beside player i's column: of the ship they picked, or the one the mouse is on. */
function PickedSheet({ g, i, s, hovered }: PlayerProps & { s: ShipConfig; hovered: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // After every drawing, as the column moves with whatever else the menu shows.
  const place = () => {
    const el = box.current,
      column = document
        .querySelector(`.player[data-player="${i}"], [data-in-place-of="${i}"]`)
        ?.getBoundingClientRect();
    if (!el || !column) return;
    const screen = { width: window.innerWidth, height: window.innerHeight };
    const { left, width } = pickedCardSide({ column, screen });
    const { top, under } = pickedCardHeights({ column, screen, width });
    Object.assign(el.style, { left: `${left}px`, width: `${width}px`, top: `${top}px`, maxHeight: `${under - top}px` });
    fitSheet(el);
  };
  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true); // the menu's, in a window too short for it
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, []);
  return (
    <SheetBox
      ref={box}
      color={g.colors[i]}
      data-ship={s.id}
      className={cx('picked-sheet fixed z-4 overflow-y-auto px-2.5!', `p${i}`, hovered && 'hovered')}
    >
      <div className="@container">
        <ShipSheet g={g} s={s} />
      </div>
    </SheetBox>
  );
}

// What each ability type's stat sheet shows: [field, label, unit]. Zero / false values are left out.
const fmt = (v: unknown, unit = '') => (v === true ? 'yes' : `${typeof v === 'number' ? short(v) : v}${unit}`);
/** How many characters fit on one line of a stat sheet's column. */
const COLUMN_CHARS = 18;
/** A stat: its label and value in one column, or across both when they are too long for that. A long value is text to read, so it isn't bold. */
function Stat({ label, v, unit }: { label: string; v: unknown; unit?: string }) {
  const value = fmt(v, unit);
  return (
    <div
      className={cx(
        'stat flex justify-between gap-x-2 border-b border-rule leading-[18px] in-data-tight:leading-[15px] @max-[230px]:flex-wrap',
        label.length + value.length > COLUMN_CHARS && 'col-span-2 @max-[230px]:col-span-1',
      )}
    >
      <span className="opacity-65">{label}</span>
      <span
        className={cx(
          'ml-auto min-w-0 text-right wrap-anywhere',
          value.length <= COLUMN_CHARS && 'font-bold',
          value.length <= 6 && 'flex-none' /* beside a long label, the label wraps instead */,
        )}
      >
        {value}
      </span>
    </div>
  );
}
/** Dense: a short stat moves up into the gap that a full-width one leaves beside the stat before it. A narrow card (PickedSheet, the only one that is a container) has one column. */
const STATS = 'grid grid-flow-dense grid-cols-2 gap-x-3.5 @max-[230px]:grid-cols-1';

function AbilitySheet({ slot, ab }: { slot: string; ab: Ability | undefined }) {
  if (!ab) return null;
  return (
    <>
      <h4 className="mt-2 mb-0.5 text-xs text-gold">
        {slot}: {ab.name ?? ab.type}
      </h4>
      <div className={STATS}>
        <Stat label="Energy" v={ab.energyCost} />
        {cardRows(ab).map(([label, v, unit]) => (
          <Stat key={label} label={label} v={v} unit={unit} />
        ))}
      </div>
    </>
  );
}

/** How long a card shows a ship before its picture is asked for, in ms: none is drawn for those that a list passes on its way. */
const REST_MS = 150;

/** The ship seen from above, in the corner of its sheet. */
function SheetPicture({ g, s }: GameProps & { s: ShipConfig }) {
  const url = g.portraits.drawnShip(s)?.url;
  useEffect(() => {
    if (url) return;
    const due = setTimeout(() => g.portraits.ship(s), REST_MS);
    return () => clearTimeout(due);
  }, [s.id, g.config.ships, url]);
  // (A narrow card has no room beside the name, so there it stands over it. One too tall goes without: fitSheet.)
  const size =
    'float-right ml-2 size-[72px] in-data-brief:size-12 @max-[230px]:float-none @max-[230px]:mx-auto @max-[230px]:ml-auto @max-[230px]:block @max-[230px]:size-14 in-data-bare:[display:none]!';
  return <Picture url={url} className={cx('portrait', size)} />;
}

/** The full stat sheet of a ship. */
export function ShipSheet({ g, s }: GameProps & { s: ShipConfig }) {
  return (
    <>
      {!onPhone() && <SheetPicture g={g} s={s} />}
      <h3 className="m-0 flex items-center justify-between gap-2 text-md @max-[170px]:gap-1 @max-[170px]:text-sm @max-[170px]:tracking-tight">
        <span className="min-w-0 wrap-anywhere">{s.name}</span>{' '}
        <Badge className="flex-none font-semibold">{s.score}</Badge>
      </h3>
      <p className="mt-0.5 opacity-60 in-data-brief:[display:none]">
        {[s.role, s.inspiration].filter(Boolean).join(' · ')}
      </p>
      {s.description && <p className="about mt-1.5 opacity-85 in-data-brief:[display:none]">{s.description}</p>}
      <div className={cx(STATS, 'clear-right mt-1.5')}>
        <Stat label="Crew" v={s.crewMax ?? s.crew} />
        <Stat label="Energy" v={s.energy.max} />
        <Stat label="Regen" v={s.energy.regenPerSecond} unit="/s" />
        <Stat label="Turn" v={s.turnRate} unit="°/s" />
        <Stat label="Thrust" v={s.thrust} />
        <Stat label="Top speed" v={s.maxSpeed} />
        <Stat label="Mass" v={s.mass} />
        <Stat label="Size" v={s.radius} />
      </div>
      <AbilitySheet slot="Primary" ab={s.primary} />
      <AbilitySheet slot="Special" ab={s.secondary} />
    </>
  );
}
