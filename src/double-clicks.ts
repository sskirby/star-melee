// A double tap on a button that leads somewhere else: the second tap comes down on whatever has come up there, which nobody
// can have meant yet. So one rule holds for the whole page, and no button or screen has to think of it: the second click of a
// double one counts only if what the first was on is still there.
// (Where a list makes way for another like it, such as the next ace's perks, give it a `key`, so that its buttons are new ones.)

/** The most time between the two clicks of a double one, and how far apart they may be, in pixels: a finger doesn't come down twice in quite the same place. */
const DOUBLE = { ms: 500, px: 30 };

/** A click with the mouse or a finger. `detail` counts quick clicks by the system's own idea of them, and is 0 for a key. */
export interface Click { x: number; y: number; at: number; detail: number }
export const clickOf = (e: Pick<MouseEvent, 'clientX' | 'clientY' | 'timeStamp' | 'detail'>): Click => ({ x: e.clientX, y: e.clientY, at: e.timeStamp, detail: e.detail });

/** Is this the second click of a double one, or the third of three? */
export const isAgain = <T extends Click>(click: Click, last: T | null): last is T =>
  !!last && click.detail > 0 && (click.detail > 1 || click.at - last.at < DOUBLE.ms) && Math.hypot(click.x - last.x, click.y - last.y) < DOUBLE.px;

/** What is at a spot: the thing itself, and its id, as React may make one button into another. */
export interface Target { thing: unknown; id?: string }

/** Tells of each click in turn whether it counts. `at`: what is at a spot at that moment. */
export function clickRule(at: (x: number, y: number) => Target): (click: Click) => boolean {
  let last: (Click & Target) | null = null;
  return (click) => {
    if (!click.detail) return true; // a key
    if (isAgain(click, last)) {
      const { thing, id } = at(last.x, last.y);
      if (thing !== last.thing || id !== last.id) {
        last.at = click.at; // (a third is no more for it than the second)
        return false;
      }
    }
    last = { ...click, ...at(click.x, click.y) };
    return true;
  };
}

/** What can be clicked in the game: a click on a part of one of these is a click on it. */
const THINGS = 'button, a, input, label, canvas, [data-tip-ship], [data-key]';

function targetAt(x: number, y: number): Target {
  const on = document.elementFromPoint(x, y), thing = on?.closest(THINGS) ?? on;
  return { thing, id: thing?.id };
}

/** Have every click on the page go by the rule, before anything on it hears of the click. `off`: not now (browser tests click faster than anyone could). */
export function guardClicks(off: () => boolean): void {
  const counts = clickRule(targetAt);
  let dropped = false;
  const drop = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); /* (or a link still opens) */ };
  window.addEventListener('click', (e) => { dropped = !off() && !counts(clickOf(e)); if (dropped) drop(e); }, true);
  window.addEventListener('dblclick', (e) => { if (dropped) drop(e); }, true);
}
