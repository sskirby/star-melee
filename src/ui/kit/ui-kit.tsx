// The UI's building blocks: each one owns its Tailwind classes, so the screens
// in ui.tsx say what they show (a title, a big button, a player's panel) and
// not how it looks. Colours and font sizes come from theme.css.
//
// Components that set a player's colour take it as `color` and pass it down as
// the CSS variable --pc, which classes like `text-(--pc)` read.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ComponentProps,
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  TouchEvent as ReactTouchEvent,
} from 'react';
import { keepClickOn } from '../../browser/stray-clicks.ts';
import { isComposed } from '../../settings/input.ts';
import { keyLabel } from '../../settings/key-letters.ts';
import type { Color } from '../../config/types.ts';
import type { Spot } from '../../sim/world/framing.ts';
import type { Game } from '../../app/main.ts';
import type { Act } from '../../match/screen-keys.ts';
import type { HeldAction } from '../../match/match-flow.ts';

type Children = { children?: ReactNode };

/** Joins class names, leaving out the false and empty ones. */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** Sets a player's colour as the CSS variable --pc. */
export const playerColor = (color: Color) => ({ '--pc': color }) as CSSProperties;

/** A colour for each maker of the AI models in the pilot arena, to tell them apart. */
const MAKERS: Record<string, string> = { Anthropic: 'bg-anthropic', OpenAI: 'bg-openai', Google: 'bg-google' };
export const makerColor = ({ maker = '' }: { maker?: string }): string => MAKERS[maker] ?? 'bg-computer';

// ---------------------------------------------------------------- screens

/**
 * A full-screen layer over the arena: the menu, pause, results, online dialog. The menu dims more.
 * On a short screen (a phone held sideways) it scrolls, and its top never goes out of reach.
 * `bar`: a status bar (a Float) is at the bottom of the screen, so what the overlay holds ends above it.
 * `tight`: in a low window, less room is left between things.
 * `dense`: on a phone, less room is left between things and around them, and scrolling to something keeps it clear of a bar of buttons at the bottom.
 * `toEdges`: on a phone with a notch it scrolls over all of the glass, so that a bar in it (`EDGE_TO_EDGE`) can reach the edges. What else it holds still keeps clear of them.
 */
export function Overlay({
  id,
  dim = 'light',
  clear,
  bar,
  dense,
  tight,
  top,
  toEdges,
  children,
}: Children & {
  id: string;
  top?: boolean;
  toEdges?: boolean;
  dim?: 'light' | 'dark';
  clear?: readonly Spot[];
  bar?: boolean;
  dense?: boolean;
  tight?: boolean;
}) {
  const veil = dim === 'dark' ? 'bg-veil/55' : 'bg-veil/45';
  return (
    <>
      {/* The dimming, behind what the overlay holds; `clear` cuts holes in it (and only in it). Beside that and not in it: Safari cuts off what is in something that
          scrolls, so on a phone with a notch it would end where the buttons may. */}
      <div
        className={cx('veil fixed inset-0 backdrop-blur-[1px]', veil)}
        style={clear?.length ? holes(clear) : undefined}
      />
      <div
        id={id}
        className={cx(
          'isolate absolute inset-y-0 flex flex-col items-center gap-3.5 overflow-y-auto pt-3',
          toEdges
            ? 'right-[calc(-1*env(safe-area-inset-right))] left-[calc(-1*env(safe-area-inset-left))] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
            : 'inset-x-0',
          top ? 'justify-start' : 'justify-center-safe',
          bar ? 'pb-14' : 'pb-3',
          tight && 'low:gap-2',
          dense && cx('phone:gap-1.5 phone:pt-1.5', bar ? 'phone:scroll-pb-26' : 'phone:scroll-pb-14 phone:pb-1.5'),
        )}
      >
        {children}
      </div>
    </>
  );
}

/** For a bar across an Overlay that goes `toEdges`: on a phone with a notch it reaches the edges of the glass, and what it holds doesn't. */
export const EDGE_TO_EDGE =
  'shrink-0 self-stretch mr-[calc(-1*env(safe-area-inset-right))] ml-[calc(-1*env(safe-area-inset-left))] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]';

/** Whether what is in an element is higher than the element, so that it has to scroll: measured after every drawing, and as the window changes. */
export function useTooHigh(find: () => Element | null | undefined): boolean {
  const [tooHigh, setTooHigh] = useState(false);
  const measure = () => {
    const el = find();
    if (el) setTooHigh(el.scrollHeight > el.clientHeight);
  };
  const latest = useRef(measure);
  useLayoutEffect(() => {
    latest.current = measure;
    measure();
  });
  useEffect(() => {
    const onResize = () => latest.current();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return tooHigh;
}

/** How far a hole in an overlay fades from clear to solid, in pixels. */
const HOLE_FADE = 10;

/**
 * A mask that cuts a round hole through a layer (its colour and blur) at each
 * spot, so what is under them shows as it is. Each hole is
 * a layer of the mask, solid outside its circle; together they keep only what
 * all of them keep.
 */
export function holes(spots: readonly Spot[]): CSSProperties {
  const px = (n: number) => `${Math.round(n)}px`;
  const maskImage = spots
    .map((s) => `radial-gradient(circle at ${px(s.x)} ${px(s.y)}, transparent ${px(s.r)}, #000 ${px(s.r + HOLE_FADE)})`)
    .join(', ');
  return { maskImage, maskComposite: 'intersect', maskRepeat: 'no-repeat' };
}

/** The game's name, glowing. Smaller in a short window, and smaller still on a phone, where the smallest have no room for it. */
export function Logo() {
  return (
    <h1 className="m-0 text-4xl font-black tracking-[6px] short:text-3xl phone:text-md phone:tracking-[2px] phone:whitespace-nowrap phone:max-[800px]:text-sm phone:max-[800px]:tracking-normal phone:max-[700px]:[display:none] [text-shadow:0_0_18px_var(--color-star-glow)]">
      STAR <span className="text-logo [text-shadow:0_0_18px_var(--color-logo-glow)]">MELEE</span>
    </h1>
  );
}

/** The same on a page for reading, without the glow and no heading of its own. */
export const SmallLogo = () => (
  <span className="font-black tracking-[3px]">
    STAR <span className="text-logo">MELEE</span>
  </span>
);

/** A screen's headline, in a player's colour when one won. */
export const Title = ({ color, small, children }: Children & { color?: Color; small?: boolean }) => (
  <h1
    className={cx(
      'm-0 max-w-[calc(96*var(--vw))] text-center text-4xl tracking-[2px] wrap-anywhere' /* a player's name may be in it */,
      small && 'phone:text-2xl phone:leading-none',
    )}
    style={color ? { color } : undefined}
  >
    {children}
  </h1>
);

/** The line under a title. */
export const Sub = ({ children }: Children) => <p className="m-0 opacity-80">{children}</p>;

/** Faded help text. `className` is for test hooks. */
export const Hint = ({ className, children }: Children & { className?: string }) => (
  <p className={cx(className, 'm-0 opacity-60')}>{children}</p>
);

/** A gold status line (online waiting). Keeps its height when empty, so buttons below don't jump. */
export const Note = ({ id, className, children }: Children & { id?: string; className?: string }) => (
  <p id={id} className={cx(className, 'm-0 min-h-5 text-gold')}>
    {children}
  </p>
);

/** A small box floating over the arena (toast, online status). */
export function Float({
  id,
  at,
  className,
  onClick,
  children,
}: Children & { id: string; at: 'top' | 'bottom'; className?: string; onClick?: () => void }) {
  const pos = at === 'top' ? 'top-5 z-6' : 'bottom-3 z-5';
  return (
    <div
      id={id}
      data-keep-clear
      onClick={onClick}
      className={cx('absolute left-1/2 -translate-x-1/2 rounded-md border', pos, className)}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- controls

/** How far a finger may move, in pixels, and still have tapped rather than dragged. */
const TAP_SLOP = 10;

/** How many times a finger has landed with another already down, anywhere on the page. */
let crowdings = 0;
if (typeof window !== 'undefined')
  window.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) crowdings++;
    },
    { capture: true, passive: true },
  );

/** A press that lasts longer than this, in ms, clicks without the browser. Safari on an iPhone sends no click after about 1.5 s. */
const LONG_PRESS = 500;

/**
 * Browsers send no click for a tap while another finger is down (a thumb still resting where the stick was), after a
 * long press, or if the page refused the touch (refuseSwipesBack, src/settings/input.ts).
 * Such a tap clicks as it lifts, unless it stopped a list that was still gliding; any other is left to the browser, which knows a tap from a scroll.
 */
function useTapWithoutClick() {
  // Each finger on the button that may still be a tap: where and when it landed, whether the browser would send no click for it even then, whether it stopped a scroll (a touch that can't be cancelled), and `crowdings` then.
  const taps = useRef(
    new Map<number, { x: number; y: number; at: number; noClick: boolean; stopped: boolean; crowdings: number }>(),
  );
  const strayed = (t: { clientX: number; clientY: number }, from: { x: number; y: number }) =>
    Math.hypot(t.clientX - from.x, t.clientY - from.y) > TAP_SLOP;
  // Another finger may have been down as it landed, be down now, or have come and gone in between. Or it was a long press.
  const getsNoClick = (
    e: ReactTouchEvent,
    from: { at: number; noClick: boolean; stopped: boolean; crowdings: number },
  ) =>
    from.noClick ||
    e.touches.length > 0 ||
    from.crowdings !== crowdings ||
    (e.timeStamp - from.at > LONG_PRESS && !from.stopped);
  return {
    onTouchStart: (e: ReactTouchEvent) => {
      const noClick = e.touches.length > e.changedTouches.length || e.defaultPrevented;
      for (const t of Array.from(e.changedTouches))
        taps.current.set(t.identifier, {
          x: t.clientX,
          y: t.clientY,
          at: e.timeStamp,
          noClick,
          stopped: !e.cancelable,
          crowdings,
        });
    },
    onTouchMove: (e: ReactTouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        const from = taps.current.get(t.identifier);
        if (from && strayed(t, from)) taps.current.delete(t.identifier); // a drag, even if it comes back
      }
    },
    onTouchEnd: (e: ReactTouchEvent<HTMLButtonElement>) => {
      const t = e.changedTouches[0],
        from = taps.current.get(t.identifier);
      taps.current.delete(t.identifier);
      if (!from || !getsNoClick(e, from) || strayed(t, from) || !endedOn(e)) return;
      taps.current.clear(); // another finger on this button was part of the same press
      e.preventDefault(); // no second click from the browser
      clickAt(e.currentTarget, t);
    },
  };
}

/** Click the element where this finger is, as a browser does itself: `click()` looks like a key's. */
function clickAt(el: Element, { clientX, clientY }: { clientX: number; clientY: number }): void {
  el.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, clientX, clientY }),
  );
}

/** Did the finger lift over what it pressed, rather than slide off it first? */
export function endedOn(e: ReactTouchEvent): boolean {
  const { clientX: x, clientY: y } = e.changedTouches[0];
  const r = e.currentTarget.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/** A button. `big` is the screen's main action; `selected` rings the one the keyboard has picked (the pause menu). */
export function Button({
  big,
  selected,
  className,
  ...props
}: ComponentProps<'button'> & { big?: boolean; selected?: boolean }) {
  return (
    <button
      {...useTapWithoutClick()}
      {...props}
      className={cx(
        big && 'border-accent-edge bg-accent px-8 py-2.5 text-xl',
        selected && 'sel outline-2 outline-offset-2 outline-focus',
        className,
      )}
    />
  );
}

/** The key that does this on the screen that is up, in brackets, as the end of a button's words. Nothing if it has none, or by touch. */
export function KeyOf({ g, act, room }: { g: Game; act: Act | undefined; room?: string }) {
  const key = g.acts.nameFor(act),
    name = key ?? (room && !g.touchUi && keyLabel(room));
  return name ? (
    <>
      {' '}
      <small className={key ? undefined : 'invisible'}>({name})</small>
    </>
  ) : null;
}

/** A button for what a key may do too (src/match/screen-keys.ts). If one does, it says which, by itself. `room`: the key it has most of the time. While that is for something else the button stays as wide. */
export const KeyButton = ({
  g,
  act,
  room,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & { g: Game; act: Act; room?: string }) => (
  <Button {...props} onClick={act.run}>
    {children}
    <KeyOf g={g} act={act} room={room} />
  </Button>
);

/**
 * A button for what can't be undone: only holding it for a second does it (`HeldAction` in match-flow.ts says what), with
 * the mouse, a finger, Enter or Space. It fills up meanwhile. A click or a tap does nothing but show the start of that bar.
 * If a key does it too (ScreenKeys), held, the button says which, and it does so wherever the focus is (Enter: unless that is on another button, which it presses). The game times them all (`Game.holdOn`).
 * `atOnce`: for now a click is enough, and does this. It stays the same button on the page, so it keeps the focus.
 * While `aria-disabled` it can't be held. `steady`: it is as wide then as before.
 */
export function HoldButton({
  g,
  action,
  atOnce,
  steady,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'style'> & {
  g: Game;
  action: HeldAction;
  atOnce?: Act;
  steady?: boolean;
}) {
  const off = !!props['aria-disabled'],
    filled = g.holdProgress(action) * 100,
    key = g.acts.nameToHold(action);
  const pressedBy = useRef<number>(undefined); // the pointer that holds it; none when a key does
  const wasHeld = useRef(false); // the press that is on, or was last, began as a hold: letting go of it is no click
  const start = (finger?: number, button?: Element) => {
    wasHeld.current = !atOnce;
    if (off || atOnce || !g.holdButton(action)) return;
    pressedBy.current = finger;
    // Let go anywhere: the button may be gone by then, when the next duel starts under it.
    onceLetGo(finger, () => {
      g.releaseButton(action);
      if (button) keepClickOn(button);
    });
  };
  return (
    <Button
      {...props}
      className={cx('select-none [-webkit-touch-callout:none] [-webkit-user-select:none]', className)}
      style={
        filled
          ? { backgroundImage: `linear-gradient(to right, var(--color-accent) ${filled}%, transparent ${filled}%)` }
          : undefined
      }
      onPointerDown={(e) => {
        if (!e.button) {
          letSlide(e);
          start(e.pointerId, e.currentTarget);
        }
      }}
      onPointerLeave={(e) => {
        if (e.pointerId === pressedBy.current)
          g.releaseButton(action); /* not a mouse resting where a key's button was */
      }}
      onBlur={() => {
        if (pressedBy.current === undefined)
          g.releaseButton(action); /* (a mouse that presses the button takes its focus away) */
      }}
      onClick={() => {
        if (atOnce && !wasHeld.current) atOnce.run();
        wasHeld.current = false;
      }}
      onKeyDown={(e) => {
        if (isPress(e) && !e.repeat) start();
      }}
      onContextMenu={(e) => e.preventDefault() /* (a long press asks for one) */}
    >
      {children}
      {/* On a touch screen the bar says it. */}
      {(!off || steady) && !atOnce && (
        <small className={cx(g.touchUi && 'sr-only', off && 'invisible')}> (hold{key && ` ${key}`})</small>
      )}
      <KeyOf g={g} act={atOnce} />
    </Button>
  );
}

/** Call `then` as this pointer lifts or is taken away, until `signal` aborts. (On the window: a finger or mouse can be let go anywhere.) */
export function whenLifted(pointer: number | undefined, then: () => void, signal: AbortSignal): void {
  for (const type of ['pointerup', 'pointercancel'] as const)
    window.addEventListener(
      type,
      (e) => {
        if (e.pointerId === pointer) then();
      },
      { signal },
    );
}

/** Call `then` once, as a press ends: this finger lifts (not a thumb still resting from the fight), Enter or Space comes up, or the window loses the focus. */
function onceLetGo(finger: number | undefined, then: () => void): void {
  const until = new AbortController(),
    { signal } = until;
  const release = () => {
    until.abort();
    then();
  };
  whenLifted(finger, release, signal);
  window.addEventListener('blur', release, { signal });
  window.addEventListener(
    'keyup',
    (e) => {
      if (isPress(e)) release();
    },
    { signal, capture: true },
  ); // (the config editor keeps keys from the window)
}

/** A browser ties a finger to what it came down on, so that sliding off that says nothing (pointerleave) until it lifts. Untie it. */
function letSlide({ target, pointerId }: ReactPointerEvent): void {
  if (target instanceof Element && target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
}
const isPress = (e: { key: string }) => e.key === 'Enter' || e.key === ' ';

/** A big button in the bar at the bottom of a menu: a size smaller on a phone. */
export const BAR_BUTTON = 'phone:px-7 phone:py-1.5 phone:text-lg';

/**
 * For a screen with one highlight, which Tab moves along with the focus: these keys, which move it too, take the focus
 * back from whichever button has it, or that button would get the Enter.
 */
export function useKeysTakeFocus(codes: readonly (string | undefined)[]): void {
  const all = codes.join(' ');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (all.split(' ').includes(e.code) && document.activeElement instanceof HTMLButtonElement)
        document.activeElement.blur();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [all]);
}

/** What a key is called, in a line of text. (A lone ' or ; is easy to miss, so signs have a box.) */
export const Key = ({ code }: { code: string }) => {
  const name = keyLabel(code);
  return <b className={cx(/^[!-/:-@[-`]$/.test(name) && 'rounded-sm border border-edge px-1')}>{name}</b>;
};

/** One half of a two-button switch (Human / Computer): lit up in --pc while pressed. */
export function SwitchButton({ pressed, className, ...props }: ComponentProps<'button'> & { pressed: boolean }) {
  return (
    <Button
      {...props}
      aria-pressed={pressed}
      // Rounded outer corners by type, not position: a text hint can follow the pair (the mode switch).
      className={cx(
        'flex-1 rounded-none whitespace-nowrap focus-visible:z-1 first-of-type:rounded-l-md last-of-type:rounded-r-md',
        'aria-pressed:border-(--pc) aria-pressed:bg-(--pc) aria-pressed:font-semibold aria-pressed:text-black',
        className,
      )}
    />
  );
}

/** A switch with its name in front, lit up in gold. */
export function SwitchRow({ label, className, children, ...props }: ComponentProps<'div'> & { label: string }) {
  return (
    <div
      {...props}
      role="group"
      aria-label={label}
      className={cx('flex items-center gap-2.5 [--pc:var(--color-gold)]', className)}
    >
      <span className="text-sm whitespace-nowrap opacity-75">{label}</span>
      <div className="flex flex-1">{children}</div>
    </div>
  );
}

/**
 * A horizontal slider from 0 to 1, in steps of `step / max`. `onStart`: it was taken hold of, or focused for its keys.
 * `onSettle`: it was let go, or a key moved it.
 * A drag doesn't leave the focus on it, or a player's arrow keys would move it
 * instead of their ship. Once focused by Tab, its keys are its own.
 */
export function Slider({
  value,
  max = 100,
  step = 5,
  onChange,
  onStart,
  onSettle,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'max' | 'step' | 'onChange'> & {
  value: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  onStart: (how: 'pointer' | 'keys') => void;
  onSettle: () => void;
}) {
  const dragging = useRef(false);
  return (
    <input
      {...props}
      type="range"
      min={0}
      max={max}
      step={step}
      value={Math.round(value * max)}
      className={cx('h-7 cursor-pointer accent-accent-edge', className)}
      onChange={(e) => onChange(Number(e.currentTarget.value) / max)}
      onFocus={() => {
        if (!dragging.current) onStart('keys');
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || dragging.current) return; // the browser's menu, or a second finger, which moves nothing
        onStart('pointer'); // (Safari doesn't focus a slider for the mouse)
        const slider = e.currentTarget,
          drag = new AbortController();
        dragging.current = true;
        const done = () => {
          drag.abort();
          dragging.current = false;
          slider.blur();
          onSettle();
        };
        whenLifted(e.pointerId, done, drag.signal); // (another finger lifting is not the drag ending)
      }}
      onKeyDown={(e) => {
        if (!SLIDER_KEYS.has(e.key)) return;
        if (dragging.current)
          e.preventDefault(); // the game's, for the other player
        else e.stopPropagation();
      }}
      onKeyUp={(e) => {
        if (SLIDER_KEYS.has(e.key) && !dragging.current) onSettle();
      }}
    />
  );
}
const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

/** A text box. On a touch screen its letters are 16px: iPhones zoom in on a box with smaller ones. */
export const TextInput = ({ className, ...props }: ComponentProps<'input'>) => (
  <input
    {...props}
    className={cx(
      'rounded-md border border-edge bg-field px-2.5 py-1.5 text-ink pointer-coarse:text-[16px]',
      className,
    )}
  />
);

/** Does this key leave the text box it was pressed in? Enter and Esc do, but not one that is an input method's. */
export const leavesTextBox = (e: ReactKeyboardEvent): boolean =>
  !isComposed(e.nativeEvent) && (e.key === 'Enter' || e.key === 'Escape');

// ---------------------------------------------------------------- panels and cards

/** A player's box with a coloured top edge: a picker column, a team list. */
export function Panel({
  color,
  className,
  children,
  ...props
}: Omit<ComponentProps<'section'>, 'color'> & { color: Color }) {
  return (
    <section
      {...props}
      className={cx('relative rounded-lg border border-line border-t-3 border-t-(--pc) bg-panel/85', className)}
      style={playerColor(color)}
    >
      {children}
    </section>
  );
}

/** A box about one subject, under a gold heading. */
export const Section = ({ title, className, children }: Children & { title: string; className?: string }) => (
  <section className={cx('rounded-lg border border-line bg-panel/85 px-3.5 py-2.5 phone:px-3', className)}>
    <h2 className="m-0 mb-1 text-md text-gold phone:mb-0.5">{title}</h2>
    {children}
  </section>
);

/** The heading of a list in a side panel. */
export const ListHeading = ({ className, ...props }: ComponentProps<'h3'>) => (
  <h3 className={cx('m-0 text-sm font-normal opacity-75 phone:text-2xs', className)} {...props} />
);

/** A ship's card in a list. Selected cards get the player's colour (--pc, set by the Panel around them). */
export function Card({ selected, className, ...props }: ComponentProps<'li'> & { selected?: boolean }) {
  const look = selected
    ? 'sel border-(--pc) bg-white/6 shadow-[inset_3px_0_0_var(--pc)]'
    : 'border-line hover:border-card-hover';
  return (
    <li
      aria-current={selected || undefined}
      {...props}
      className={cx('ship-card flex-none rounded-md border px-2.5 py-[7px] phone:py-1', look, className)}
    />
  );
}

/**
 * A ship's full stat sheet in its box: the hover card, and the pause screen's cards in the player's colour.
 * A `seeThrough` box lets what is behind it show a little (the pause screen's, so the ships show under it).
 */
export function SheetBox({
  color,
  seeThrough,
  className,
  style,
  ...props
}: ComponentProps<'div'> & { color?: Color; seeThrough?: boolean }) {
  return (
    <div
      {...props}
      style={color ? { ...playerColor(color), ...style } : style}
      className={cx(
        'rounded-lg border border-edge px-3 py-2.5 text-xs shadow-[0_8px_30px_rgb(0_0_0/0.6)]',
        seeThrough ? 'bg-sheet/75' : 'bg-sheet/96',
        color && 'border-t-3 border-t-(--pc)',
        className,
      )}
    />
  );
}

/** A column of the menu, 380 px wide elsewhere, that makes room for the picked ships' cards beside the two: from 1280 px for cards with their stats in two columns. The same in all modes, so that switching moves nothing. */
export const COLUMN_BESIDE_CARDS =
  'min-[960px]:max-[1110px]:w-[calc(50*var(--vw)-175px)] min-[1280px]:max-[1328px]:w-[calc(50*var(--vw)-284px)] min-[1280px]:max-[1328px]:px-2.5';

/** A scrolling column of cards. */
export const CardList = ({
  className,
  children,
  ref,
}: Children & { className: string; ref?: Ref<HTMLUListElement> }) => (
  <ul ref={ref} className={cx('flex flex-col gap-1.5 overflow-y-auto', className)}>
    {children}
  </ul>
);

/** A rounded number tag: a ship's balance score. */
export const Badge = ({ title, className, children }: Children & { title?: string; className?: string }) => (
  <span className={cx('rounded-[10px] bg-line px-2 text-xs', className)} title={title}>
    {children}
  </span>
);

/** Small faded words after a name ("Glass cannon"). */
export const Role = ({ children }: Children) => (
  <span className="ml-1 text-2xs font-normal opacity-55">{children}</span>
);

/** A ship's picture (src/render/models/portraits.ts), or room for it until it is drawn. */
export const Picture = ({ url, className }: { url: string | undefined; className: string }) =>
  url ? (
    <img src={url} alt="" draggable={false} className={cx('object-contain', className)} />
  ) : (
    <span className={className} />
  );

/** A small faded line of details. */
export const Detail = ({ className, children }: Children & { className?: string }) => (
  <div className={cx('text-xs opacity-70 phone:text-2xs', className)}>{children}</div>
);
