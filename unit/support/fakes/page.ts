// A stand-in for the browser's page, for the real Game (src/app/main.ts) under plain Node: somewhere to send
// key presses and other events, and a memory (localStorage, sessionStorage). It has no elements: what the menus and
// screens say is read from React itself (integration/support/bare-game.ts).
import { pictureless } from './canvas.ts';

/** Passes events on to its listeners. What a listener throws comes out of `send`, so that the test fails. */
class Target {
  private readonly listeners = new Map<string, Map<(e: unknown) => void, boolean>>();
  addEventListener(type: string, listener: (e: unknown) => void, options?: { capture?: boolean } | boolean): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Map());
    this.listeners.get(type)!.set(listener, typeof options === 'object' ? !!options.capture : !!options);
  }
  removeEventListener(type: string, listener: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  /** `event.kept`: something on the page kept it to itself (stopPropagation), as a text box does with keys: only who listens with `capture` hears of it. */
  send<E extends object>(type: string, event?: E): E & { defaultPrevented: boolean } {
    const e = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopped: false,
      stopImmediatePropagation() {
        this.stopped = true;
      },
      ...event!,
    };
    for (const [listener, capture] of [...(this.listeners.get(type) ?? [])])
      if (!e.stopped && (capture || !('kept' in e))) listener(e);
    return e;
  }
}

class Media extends Target {
  matches: boolean;
  constructor(matches: boolean) {
    super();
    this.matches = matches;
  }
}

class PageWindow extends Target {
  innerWidth = 1400;
  innerHeight = 900;
  devicePixelRatio = 1;
  /** A phone or tablet, rather than something with a mouse. */
  touch = false;
  matchMedia = (query: string) =>
    new Media(
      this.touch &&
        (query === '(pointer: coarse)' ||
          (query === '(pointer: coarse) and (max-height: 500px)' && this.innerHeight <= 500)),
    );
}

/** The two elements of index.html that the Game itself looks for. */
class PageElement extends Target {
  hidden = true;
  style = {};
  classList = { toggle() {} };
  getContext = pictureless;
}

class PageDocument extends Target {
  title = 'Star Melee';
  visibilityState = 'visible';
  fullscreenEnabled = false;
  fullscreenElement: object | null = null;
  body = new PageElement();
  documentElement = this.body;
  activeElement = null;
  private readonly elements: Record<string, PageElement> = { '#view': new PageElement(), '#tweaks': new PageElement() };
  querySelector = (selector: string) => this.elements[selector] ?? null;
  querySelectorAll = () => [];
  getElementById = () => null;
  createElement = () => new PageElement();
}

/** The address. `reload` only counts. */
class PageLocation {
  url = new URL('http://localhost/');
  reloads = 0;
  get href(): string {
    return this.url.href;
  }
  get origin(): string {
    return this.url.origin;
  }
  get pathname(): string {
    return this.url.pathname;
  }
  get search(): string {
    return this.url.search;
  }
  get hash(): string {
    return this.url.hash;
  }
  reload(): void {
    this.reloads++;
  }
}

/** What Android's Back goes to: the last one made that is still open. */
class FakeCloseWatcher extends Target {
  static open: FakeCloseWatcher[] = [];
  constructor() {
    super();
    FakeCloseWatcher.open.push(this);
  }
  destroy(): void {
    FakeCloseWatcher.open = FakeCloseWatcher.open.filter((w) => w !== this);
  }
}

/** Takes the game's texture jobs and never does them. */
class IdleWorker {
  postMessage(): void {}
  terminate(): void {}
}

function memory(saved: Record<string, string>) {
  const items = new Map(Object.entries(saved));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
    /** All of it, for the next page. */
    all: () => Object.fromEntries(items),
  };
}

/** Go to a new page, in place of the one before. `saved`: what the browser remembers (localStorage). `userAgent`: what it calls itself. `printed`: what it says is on the keys, if it can. */
export function newPage(
  saved: Record<string, string> = {},
  userAgent = 'Node',
  touch = false,
  printed?: Record<string, string>,
) {
  const location = new PageLocation();
  const page = {
    window: new PageWindow(),
    document: new PageDocument(),
    localStorage: memory(saved),
    sessionStorage: memory({}),
    location,
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, to: string) {
        location.url = new URL(to, location.url);
      },
    },
  };
  page.window.touch = touch;
  FakeCloseWatcher.open = [];
  Object.assign(page.window, { CloseWatcher: FakeCloseWatcher });
  Object.assign(globalThis, { CloseWatcher: FakeCloseWatcher });
  const globals = {
    ...page,
    navigator: {
      userAgent,
      language: 'en',
      ...(printed && { keyboard: { getLayoutMap: async () => new Map(Object.entries(printed)) } }),
    },
    Worker: IdleWorker,
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  // Nothing here is one of these, but the game asks.
  for (const name of [
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLAnchorElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLTextAreaElement',
  ])
    Object.assign(globalThis, { [name]: class {} });
  return page;
}
/** Android's Back. Returns whether the page took it: else the browser goes to the page before, or away. */
export function pressBack(): boolean {
  const watcher = FakeCloseWatcher.open.pop();
  watcher?.send('close');
  return !!watcher;
}
export type Page = ReturnType<typeof newPage>;
