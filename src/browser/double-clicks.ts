// A double tap on a button that leads somewhere else: the second tap comes down on whatever has come up there, which nobody
// can have meant yet. So one rule holds for the whole page, and no button or screen has to think of it: the second click of a
// double one counts only if what the first was on is still there, and what the second is on was there too.
// (A button that stays but is for something else after a click, such as an ace's perk that is then the next ace's, says in
// `data-for` what it is for: once that has changed, it counts as another. Only for what can't be undone: a second ship put
// first, or a second computer taken out of a melee, is put right with a click.)

/** The most time between the two clicks of a double one, and how far apart they may be, in pixels: a finger doesn't come down twice in quite the same place. */
const DOUBLE = { ms: 500, px: 30 };

/** A click with the mouse or a finger. `detail` counts quick clicks by the system's own idea of them, and is 0 for a key. */
export interface Click {
  x: number;
  y: number;
  at: number;
  detail: number;
}
export const clickOf = (e: Pick<MouseEvent, 'clientX' | 'clientY' | 'timeStamp' | 'detail'>): Click => ({
  x: e.clientX,
  y: e.clientY,
  at: e.timeStamp,
  detail: e.detail,
});

/** Is this the second click of a double one, or the third of three? */
export const isAgain = <T extends Click>(click: Click, last: T | null): last is T =>
  !!last &&
  click.detail > 0 &&
  (click.detail > 1 || click.at - last.at < DOUBLE.ms) &&
  Math.hypot(click.x - last.x, click.y - last.y) < DOUBLE.px;

/** What can be clicked, and what it is for: a button may stay, and be for something else. */
export interface Target {
  thing: unknown;
  use: string;
}
/** The page as it is now: what is `at` a spot, and `all` there is, for what each is. */
export interface Page {
  at(x: number, y: number): Target;
  all(): Map<unknown, string>;
}

/** Tells of each click in turn whether it counts. */
export function clickRule(page: Page): (click: Click) => boolean {
  let last: (Click & Target & { all: Map<unknown, string> }) | null = null;
  return (click) => {
    if (!click.detail) return true; // a key
    if (isAgain(click, last)) {
      const first = page.at(last.x, last.y),
        now = page.at(click.x, click.y);
      const same = first.thing === last.thing && first.use === last.use;
      if (!same || last.all.get(now.thing) !== now.use) {
        last.at = click.at; // (a third is no more for it than the second)
        return false;
      }
    }
    last = { ...click, ...page.at(click.x, click.y), all: page.all() };
    return true;
  };
}

/** What can be clicked in the game: a click on a part of one of these is a click on it. */
const THINGS = 'button, a, input, label, canvas, #toast, [data-tip-ship], [data-key]';

/** What a thing is for, as far as the rule goes. (Its id counts, as React may make one button into another.) */
const useOf = (thing: Element): string =>
  `${thing.id} ${thing instanceof HTMLElement ? (thing.dataset.for ?? '') : ''}`;
const page: Page = {
  at(x, y) {
    const on = document.elementFromPoint(x, y),
      thing = on?.closest(THINGS);
    return thing ? { thing, use: useOf(thing) } : { thing: null, use: '' };
  },
  all: () =>
    new Map<unknown, string>([
      [null, ''],
      ...[...document.querySelectorAll(THINGS)].map((thing) => [thing, useOf(thing)] as const),
    ]),
};

/** Have every click on the page go by the rule, before anything on it hears of the click. `off`: not now (browser tests click faster than anyone could). */
export function guardClicks(
  off: () => boolean,
  target: Pick<Window, 'addEventListener'> = window,
  counts = clickRule(page),
): void {
  let dropped = false;
  const drop = (e: Event) => {
    e.stopImmediatePropagation();
    e.preventDefault(); /* (or a link still opens) */
  };
  target.addEventListener(
    'click',
    (e) => {
      dropped = !off() && !counts(clickOf(e));
      if (dropped) drop(e);
    },
    true,
  );
  target.addEventListener(
    'dblclick',
    (e) => {
      if (dropped) drop(e);
    },
    true,
  );
}
