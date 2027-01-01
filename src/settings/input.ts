// Keyboard state for any number of players sharing one keyboard.

import { goFullScreen } from '../browser/screen.ts';
import { ARROWS, boundKeys } from '../config/key-names.ts';
import type { ControlsConfig, Input } from '../config/types.ts';
import type { Radians } from '../maths/angles.ts';

export class Keyboard {
  controls: ControlsConfig;
  down = new Set<string>();
  /** Keys pressed while Ctrl made them the browser's, and not let go yet. */
  private shortcutKeys = new Set<string>();
  /** Keys whose press did something on a screen, and not let go yet: they do nothing in the fight that this may have started. */
  private spent = new Set<string>();
  /** What counts as Enter on the screens: the numpad's too, unless controls.json gives it something else to do. */
  private enterKeys: string[] = [];
  /** The Enter that consumeEnter() took, until it is let go (or that may go unnoticed). */
  private heldEnter: string | null = null;
  /** Every key that the game does something with, which the browser then leaves alone. */
  private gameKeys = new Set<string>();
  /** The function key that opens the settings, if one does and nobody flies with it. */
  private settingsKey: string | undefined;
  /** Ctrl and Cmd belong to the browser, unless a player flies with them. */
  private ctrlIsShortcut = true;
  private metaIsShortcut = true;
  /** AltGr is held. Windows says that Ctrl is too, which is no shortcut if a player flies with AltGr. */
  private altGr = false;
  /** Who gets the next key, while it wants one, as the Keys page does. The key does nothing else until it is let go. */
  capture: { wants(): boolean; take(code: string): void } | null = null;
  private captured = new Set<string>();
  /** A Ctrl, Alt, Shift or Cmd held while a key is wanted. It is the one if it comes up again before another goes down: Windows sends a Ctrl before AltGr, and Alt+Tab leaves the page. */
  private modifier: string | null = null;
  /** Keys pressed since last poll (for menus/pause). */
  pressed = new Set<string>();
  /** Keys let go since last poll. One that is only no longer in `down` may still be held: losing the focus empties that. */
  released = new Set<string>();
  /** Keys pressed or auto-repeated by the OS (held down) since last poll, for menu lists. */
  typed = new Set<string>();
  /**
   * What each player is holding on the touch screen (src/settings/touch.ts), added to
   * their keys. `aim` is the heading the stick points at: Game.humanInput turns it into left / right.
   */
  touch: ((Partial<Input> & { aim?: Radians | null }) | undefined)[] = [];

  /** `fighting`: whether a fight is on. Tab moves the focus between the page's buttons except then, when no button should take the keys. */
  constructor(controls: ControlsConfig, fighting: () => boolean = () => false) {
    this.controls = controls;
    this.use(controls);
    window.addEventListener('keydown', (e) => this.keyDown(e, fighting));
    window.addEventListener('keyup', (e) => this.keyUp(e));
    window.addEventListener('blur', () => this.letGoOfAll());
  }

  private keyDown(e: KeyboardEvent, fighting: () => boolean): void {
    if (this.captures(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.code.startsWith('Meta')) this.heldEnter = null; // (a Mac doesn't say when it comes up with Cmd down)
    if (e.code === 'AltRight') this.altGr = true;
    if (this.isShortcut(e)) {
      if (!e.metaKey) this.shortcutKeys.add(e.code);
      return;
    }
    if (this.isOthersFunctionKey(e)) return;
    if (!e.repeat) this.spent.delete(e.code);
    if (pressesButton(e)) {
      this.spent.add(e.code);
      return;
    }
    if (e.code === 'Tab' && fighting()) e.preventDefault();
    if (this.gameKeys.has(e.code) && !(e.target instanceof HTMLSelectElement)) e.preventDefault();
    if (this.spent.has(e.code)) return;
    if (!e.repeat) this.pressed.add(e.code);
    this.typed.add(e.code);
    this.down.add(e.code);
  }

  private keyUp(e: KeyboardEvent): void {
    if (this.captured.delete(e.code)) e.preventDefault(); // or Space presses the button that has the focus
    if (this.modifier === e.code) {
      this.modifier = null;
      if (this.capture?.wants()) this.capture.take(e.code);
    }
    this.released.add(e.code);
    if (e.code === this.heldEnter) this.heldEnter = null;
    if (e.code === 'AltRight') this.altGr = false;
    for (const keys of [this.down, this.shortcutKeys, this.spent]) keys.delete(e.code);
    // Ctrl comes up with a flight key still down: from now on it flies.
    if (e.code.startsWith('Control') && !e.ctrlKey) {
      for (const code of this.shortcutKeys) this.down.add(code);
      this.shortcutKeys.clear();
    }
    // Browsers on a Mac never say that a key came up while Cmd was down: take it that all did.
    if (e.code.startsWith('Meta') && this.metaIsShortcut) this.down.clear();
  }

  /** The page has lost the focus, and no longer hears which keys come up. */
  private letGoOfAll(): void {
    this.modifier = this.heldEnter = null;
    this.altGr = false;
    this.captured.clear();
    this.down.clear();
    this.shortcutKeys.clear();
    this.touch = [];
  }

  /** Is this press for the browser, as Ctrl+F or Cmd+D is, and not one of F or D? (Not if a player flies with Ctrl or Cmd itself.) */
  private isShortcut({ ctrlKey, metaKey }: KeyboardEvent): boolean {
    const byAltGr = this.altGr && this.gameKeys.has('AltRight');
    return (ctrlKey && this.ctrlIsShortcut && !byAltGr) || (metaKey && this.metaIsShortcut);
  }

  /** Is this Shift+F10, which opens a menu of the browser's, or an F10 that an input method turns what is being typed into other letters with? */
  private isOthersFunctionKey(e: KeyboardEvent): boolean {
    return isFunctionKey(e.code) && (isComposed(e) || ((e.shiftKey || e.altKey) && e.code === this.settingsKey));
  }

  /** Does this press go to `capture`? */
  private captures({ code, repeat, ctrlKey, metaKey }: KeyboardEvent): boolean {
    if (repeat) return this.captured.has(code);
    this.captured.delete(code);
    this.modifier = null;
    if (!this.capture?.wants()) return false;
    const modifier = /^(Control|Alt|Shift|Meta)/.test(code);
    if ((ctrlKey || metaKey) && !modifier) return false; // the browser's: Ctrl+R
    this.captured.add(code);
    if (modifier) this.modifier = code;
    else this.capture.take(code);
    return true;
  }

  /** Play with these keys from now on. */
  use(controls: ControlsConfig): void {
    this.controls = controls;
    const { players, pause, mute, mode, replay, ark, retreat, settings } = controls;
    const keys = [
      ...players.flatMap((p) => boundKeys(p).map(([, key]) => key)),
      pause,
      mute,
      mode,
      replay,
      ark,
      retreat,
      settings,
    ].filter((k) => k !== undefined);
    this.gameKeys = new Set([...keys, ...Object.values(ARROWS)]);
    const flown = players.some((p) => boundKeys(p).some(([, key]) => key === settings));
    this.settingsKey = settings && isFunctionKey(settings) && !flown ? settings : undefined;
    this.enterKeys = keys.includes('NumpadEnter') ? ['Enter'] : ['Enter', 'NumpadEnter'];
    const binds = (key: 'Control' | 'Meta') => keys.includes(`${key}Left`) || keys.includes(`${key}Right`);
    this.ctrlIsShortcut = !binds('Control');
    this.metaIsShortcut = !binds('Meta');
  }

  /** The input object the simulation expects, for player `i`. */
  player(i: number): Input {
    const k = this.controls.players[i];
    const d = this.down,
      t = this.touch[i] ?? {};
    return {
      thrust: d.has(k.thrust) || !!t.thrust,
      left: d.has(k.left) || !!t.left,
      right: d.has(k.right) || !!t.right,
      primary: d.has(k.primary) || !!t.primary,
      secondary: d.has(k.secondary) || !!t.secondary,
    };
  }

  /** Is this key down now? An unbound key (undefined) never is. */
  isDown(code: string | undefined): boolean {
    return code !== undefined && this.down.has(code);
  }

  /** Was any key pressed since the last clearPressed()? */
  get anyPressed(): boolean {
    return this.pressed.size > 0;
  }

  /** Was this key pressed since the last clearPressed()? Takes the press, so only one caller sees it. An unbound key (undefined) never is. */
  consume(code: string | undefined): boolean {
    if (code === undefined) return false;
    const had = this.pressed.has(code);
    this.pressed.delete(code);
    this.typed.delete(code);
    return had;
  }

  /**
   * Was Enter pressed, for a screen to do something at? A ship that fires with it doesn't, until it is pressed again.
   * Ask only where Enter means that: in a fight only once nobody who flies with it has a ship.
   */
  consumeEnter(): boolean {
    const [key] = this.enterKeys.filter((key) => this.consumeForScreen(key));
    if (key) this.heldEnter = this.spent.has(key) ? key : null; // (it may have come up already)
    return !!key;
  }

  /** Is the Enter that consumeEnter() took still held? */
  get enterHeld(): boolean {
    return this.heldEnter !== null;
  }

  /** The same as consumeEnter() for a player's own key, on a screen that a fight may follow. */
  consumeForScreen(code: string): boolean {
    const pressed = this.consume(code);
    if (pressed && this.down.delete(code)) this.spent.add(code);
    return pressed;
  }

  /** Does this key do what Enter does on the screens? */
  isEnter(code: string): boolean {
    return this.enterKeys.includes(code);
  }

  /**
   * Like consume(), but a held key also counts each time it repeats, at the
   * delay and rate set in the player's OS (the browser's keydown repeats).
   */
  consumeRepeating(code: string | undefined): boolean {
    if (code === undefined) return false;
    const had = this.typed.has(code);
    this.pressed.delete(code);
    this.typed.delete(code);
    return had;
  }

  /** Take it that this key was pressed and let go. */
  tap(code: string): void {
    this.pressed.add(code);
    this.released.add(code);
  }

  clearPressed() {
    this.pressed.clear();
    this.released.clear();
    this.typed.clear();
  }
}

/**
 * Calls `onAway` when whoever is playing here can't be any more: the page is hidden, its window loses
 * the focus, or a touch screen turns upright (where RotateNote covers the game). One of these often comes
 * with another, so it may be called twice.
 */
export function watchLookAway(onAway: () => void): void {
  window.addEventListener('blur', onAway);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onAway();
  });
  window.matchMedia('(orientation: portrait) and (pointer: coarse)').addEventListener('change', (e) => {
    if (e.matches) onAway();
  });
}

/**
 * Android's Back (a swipe in from either edge of the screen, or its button), which otherwise leaves the page or puts the app away.
 * While it is `answer`ed, `onBack` is called instead. Browsers let a page that nobody touches in between have one watcher at a time, which is enough. Answer it only where it does something.
 * Chrome closes an app on the home screen, page and all, on a Back that isn't answered; not when the player goes to the home screen.
 * (A computer's Esc counts as Back too: the game has that from the keyboard, so don't answer there.)
 */
export class BackGesture {
  private readonly onBack: () => void;
  private watcher: CloseWatcher | null = null;

  constructor(onBack: () => void) {
    this.onBack = onBack;
  }

  answer(on: boolean): void {
    if (on === !!this.watcher || !('CloseWatcher' in window)) return;
    if (on) this.watch();
    else {
      this.watcher?.destroy();
      this.watcher = null;
    }
  }

  private watch(): void {
    this.watcher = new CloseWatcher();
    this.watcher.addEventListener('close', () => {
      this.watch();
      this.onBack();
    }); // (each is good for one Back)
  }
}

/** How long Esc, Enter or a button is held where a tap is not enough (HoldButton in src/ui/kit/ui-kit.tsx). */
export const HOLD_SECONDS = 1;

/** Enter or Space on a button that has the focus presses that button, as Enter opens a link, so it is not a key press for the game. */
const pressesButton = (e: KeyboardEvent): boolean =>
  (e.target instanceof HTMLButtonElement || (e.target instanceof HTMLAnchorElement && e.code !== 'Space')) &&
  ['Enter', 'NumpadEnter', 'Space'].includes(e.code);

/** Is this key an input method's, which turns what is being typed into other letters? (229: Safari's Enter that accepts them.) */
export const isComposed = (e: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean =>
  e.isComposing || e.keyCode === 229;

/** F1, F10 and such, which type nothing: a text box leaves them to the game. */
export const isFunctionKey = (code: string): boolean => /^F\d/.test(code);

/** (The config editor's is an element that can be edited.) */
export const isTextBox = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLElement && target.isContentEditable);

/**
 * Calls `onChange(true)` when the player starts using a touch screen and
 * `onChange(false)` when they press a key, so the on-screen controls show only
 * for someone playing by touch (a laptop with a touch screen keeps the keyboard).
 * Returns whether touch is the likely input to begin with: a phone or tablet.
 */
export function watchTouch(onChange: (touch: boolean) => void): boolean {
  let touch = window.matchMedia('(pointer: coarse)').matches;
  const set = (on: boolean) => {
    if (on !== touch) {
      touch = on;
      onChange(on);
    }
  };
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') set(true);
    },
    { capture: true },
  );
  // Typing in a text box says nothing: a phone's on-screen keyboard sends key presses too.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!isTextBox(e.target)) set(false);
    },
    { capture: true },
  );
  // The first touch also asks for the whole screen.
  let asked = false; // once: a player who leaves full screen stays out, until they press its button
  window.addEventListener(
    'pointerup',
    (e) => {
      if (asked || e.pointerType !== 'touch') return;
      asked = true;
      goFullScreen();
    },
    { capture: true },
  );
  return touch;
}

/** How near the left edge of the page, in px, Safari takes a finger that is dragged to the right for a swipe back to the page before (seen up to 6 px in Apple's simulator, iOS 27.3), with room to spare. No wider, as nothing scrolls from there while touches are refused. */
const SWIPE_BACK = 12;
/** Keeps Safari from leaving the page by a swipe back while that would lose something (`loses`). (Pointer events come all the same, and a `Button` clicks by itself then.) */
export function refuseSwipesBack(loses: () => boolean): void {
  window.addEventListener(
    'touchstart',
    (e) => {
      if (loses() && Array.from(e.changedTouches).some((t) => t.clientX < SWIPE_BACK)) e.preventDefault();
    },
    { capture: true, passive: false },
  );
}
