// What can be wrong with how a screen is laid out, whatever screen it is: `layoutFaults` looks at the page as it stands and says what is covered, cut off,
// out of reach or drawn over something else. e2e/ui/layout.*.spec.ts call it on every screen of the game at every size that we support.
import type { Page } from '@playwright/test';

/** Everything wrong with the layout of the page as it is now, in words. `fits`: what the screen on top holds must be in view without scrolling. */
export const layoutFaults = (page: Page, { fits = false } = {}): Promise<string[]> =>
  page.evaluate(async (fits) => {
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done))); // (some things find their place only then)
    type Box = { left: number; right: number; top: number; bottom: number };
    /** How far something may stick out: letters reach a little out of their line, and sizes are rounded. */
    const SLACK = 2;
    /** A name cut to fewer pixels than this says nothing, and in a box with fewer nobody can see what they type. */
    const LEAST_ROOM = 25;
    const CONTROLS = 'button, input, select, textarea, a[href], summary, [role="button"], [tabindex="0"]';
    const faults = new Set<string>(),
      all = [...document.body.querySelectorAll<HTMLElement>('*')];
    /** The same function, which works out each element only once: these are asked thousands of times. */
    const once = <T>(work: (el: Element) => T) => {
      const known = new Map<Element, T>();
      return (el: Element): T => {
        if (!known.has(el)) known.set(el, work(el));
        return known.get(el)!;
      };
    };
    const style = once((el) => getComputedStyle(el));
    const parents: (el: Element) => Element[] = once((el) =>
      el.parentElement ? [el.parentElement, ...parents(el.parentElement)] : [],
    );
    const name = (el: Element): string => {
      const words = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40),
        at = el.closest('[id]');
      return `${el.id ? `#${el.id}` : `${at ? `#${at.id} ` : ''}${el.tagName.toLowerCase()}`}${words && ` "${words}"`}`;
    };

    /** What lies over the whole window: an Overlay (src/ui/kit/ui-kit.tsx), the config editor, and a dialog over that, under which nothing can be used. */
    const SCREENS = '.veil + *, #tweaks, dialog:modal';
    /** The screen that the element is part of. */
    const screenOf = once((el) => el.closest(SCREENS));
    const top = [...document.querySelectorAll(SCREENS)].filter((el) => el.getClientRects().length).at(-1) ?? null;
    /** The options of a mode, which lie over the rest of the menu on purpose: then only they are looked at. */
    const popup = document.querySelector('#mode-options');
    /** Drawn, and not only for a screen reader or under another screen. */
    const seen = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !parents(el)
        .concat(el)
        .some(
          (p) => style(p).clipPath === 'inset(50%)' || p.matches('.sr-only, [aria-hidden="true"], [inert], canvas'),
        ) &&
      (!popup || popup.contains(el) || top?.id !== 'menu') &&
      (!top || !screenOf(el) || screenOf(el) === top) &&
      (!top || !el.closest('#hud'));
    const scrolls = once((el) => /auto|scroll/.test(style(el).overflowY + style(el).overflowX));
    /** Those of its parents that cut off what sticks out of them. */
    const cutters = once((el) => {
      const cut: Element[] = [];
      let place = style(el).position;
      for (const p of parents(el)) {
        if (place === 'fixed') break;
        if (style(p).overflowX !== 'visible') cut.push(p);
        place = style(p).position;
      }
      return cut;
    });
    /** What of this box is in view: some of it can be scrolled out of its list. */
    const inView = (el: Element, box: Box, only: (p: Element) => boolean): Box => {
      let { left, right, top, bottom } = box;
      for (const p of cutters(el))
        if (only(p)) {
          const r = p.getBoundingClientRect();
          left = Math.max(left, r.left);
          right = Math.min(right, r.right);
          top = Math.max(top, r.top);
          bottom = Math.min(bottom, r.bottom);
        }
      return { left, right, top, bottom };
    };
    const wide = (a: Box) => a.right - a.left,
      high = (a: Box) => a.bottom - a.top;
    const both = (a: Box, b: Box): Box => ({
      left: Math.max(a.left, b.left),
      right: Math.min(a.right, b.right),
      top: Math.max(a.top, b.top),
      bottom: Math.min(a.bottom, b.bottom),
    });
    /** How far a box reaches out of another, in pixels. */
    const out = (a: Box, b: Box) => Math.max(b.left - a.left, a.right - b.right, b.top - a.top, a.bottom - b.bottom);
    /** Where things may be: on a phone with a notch, not under it (#ui in index.html). */
    const page: Box = document.getElementById('ui')?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      right: innerWidth,
      bottom: innerHeight,
    };

    /** Nothing scrolls sideways, and what should fit does. */
    const findSidewaysScrolling = () => {
      for (const el of all)
        if (
          scrolls(el) &&
          seen(el) &&
          !el.matches('textarea, .cm-scroller, [class*="overflow-x-auto"], #map-room' /* (made to) */) &&
          el.scrollWidth > el.clientWidth + 1
        )
          faults.add(`${name(el).split(' "')[0]} scrolls sideways, by ${el.scrollWidth - el.clientWidth}`);
    };

    /** A list with more in it than it shows has room for a line or two. */
    const findListsTooLow = () => {
      for (const el of all)
        if (
          scrolls(el) &&
          seen(el) &&
          !el.matches('textarea') &&
          el.scrollHeight > el.clientHeight + 1 &&
          el.clientHeight < 45
        )
          faults.add(`${name(el).split(' "')[0]} is only ${el.clientHeight} px high`);
    };

    /** (On a phone the menu's columns scroll in a room of their own.) */
    const findWhatHasToBeScrolled = () => {
      for (const el of [top, top?.querySelector('#players-room')])
        if (el && el.scrollHeight > el.clientHeight + 1)
          faults.add(`${name(el).split(' "')[0]} has to be scrolled, by ${el.scrollHeight - el.clientHeight}`);
    };

    // The words: each line of them, where it is drawn.
    type Line = { el: HTMLElement; box: Box; at: number };
    const rectsOf = (el: Element): DOMRect[] =>
      [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())
        .flatMap((n) => {
          const range = document.createRange();
          range.selectNodeContents(n);
          return [...range.getClientRects()];
        });
    const lines: Line[] = [];
    for (const el of all) {
      if (el.matches('script, style, option, noscript') || !seen(el)) continue;
      for (const [at, box] of rectsOf(el).entries()) if (box.width > 1) lines.push({ el, box, at });
    }
    /** Words that are cut off, reach out of their box, or can't be scrolled to. */
    const findWordsCutOrOutOfPlace = () => {
      for (const { el, box } of lines) {
        const up = [el, ...parents(el)],
          shortened = up.find((p) => style(p).textOverflow === 'ellipsis' || style(p).webkitLineClamp !== 'none');
        if (shortened) {
          // (Cut on purpose, with an ellipsis, as long as there is something left to read.)
          if (wide(box) > shortened.clientWidth && shortened.clientWidth < LEAST_ROOM)
            faults.add(`${name(el)} is cut to ${shortened.clientWidth} px`);
          continue;
        }
        // (So is what wraps to a second line of a box as high as one: whole words there is no room for.)
        if (
          up.some(
            (p) =>
              style(p).flexWrap === 'wrap' &&
              style(p).overflowY === 'hidden' &&
              box.top > p.getBoundingClientRect().bottom - SLACK,
          )
        )
          continue;
        // What cuts it off for good: a box that hides what sticks out of it, inside of what can be scrolled.
        const mover = up.find(scrolls),
          cut = inView(
            el,
            style(el).overflowX === 'visible' || el === mover ? box : both(box, el.getBoundingClientRect()),
            (p) => p !== mover && (!mover || mover.contains(p)),
          );
        if (out(box, cut) > SLACK) faults.add(`${name(el)} is cut off`);
        // The box that is drawn round it.
        const frame = up.find(
          (p) => p.matches('button, a, input') || parseFloat(style(p).borderLeftWidth) > 0 || scrolls(p),
        );
        // (A round button's name may reach a little over its edge.)
        if (
          frame &&
          !scrolls(frame) &&
          style(el).position !== 'absolute' &&
          out(box, frame.getBoundingClientRect()) > (frame.matches('.rounded-full') ? 8 : SLACK)
        )
          faults.add(`${name(el)} reaches out of ${name(frame).split(' "')[0]}`);
        // Nothing scrolls to what is before the start.
        if (mover) {
          const r = mover.getBoundingClientRect();
          if (Math.max(r.top - box.top - mover.scrollTop, r.left - box.left - mover.scrollLeft) > SLACK)
            faults.add(`${name(el)} is before the start of ${name(mover).split(' "')[0]}`);
        }
        if (!mover && out(box, page) > SLACK) faults.add(`${name(el)} is off the screen`);
      }
    };

    /** What is typed in, or chosen from, has room for its words. */
    const findFieldsWithoutRoom = () => {
      for (const el of all)
        if (
          seen(el) &&
          el.matches('select, input:not([type]), input:is([type="text"], [type="search"], [type="number"])')
        ) {
          const { paddingLeft, paddingRight, borderLeftWidth } = style(el),
            room = Math.round(
              wide(el.getBoundingClientRect()) -
                2 * parseFloat(borderLeftWidth) -
                parseFloat(paddingLeft) -
                parseFloat(paddingRight),
            );
          if (room < LEAST_ROOM) faults.add(`${name(el)} has only ${room} px for its words`);
        }
    };

    /** What of this box of the element is drawn. */
    const drawn = (el: Element, box: Box) =>
      both(
        inView(el, style(el).overflowX === 'visible' ? box : both(box, el.getBoundingClientRect()), () => true),
        page,
      );
    const shown = lines
      .map(({ el, box, at }) => ({ el, at, box: drawn(el, box) }))
      .filter(({ box }) => wide(box) > SLACK && high(box) > SLACK);
    const controls = all.filter(
      (el) =>
        el.matches(CONTROLS) && seen(el) && style(el).pointerEvents !== 'none' && wide(el.getBoundingClientRect()) > 1,
    );
    /** (`overflow: hidden` too: a player can't scroll that, but scrollIntoView does.) */
    const places = all
      .filter((el) => scrolls(el) || style(el).overflowX !== 'visible')
      .map((el) => [el, el.scrollLeft, el.scrollTop] as const);
    const back = (only: (el: Element) => boolean = () => true) => {
      for (const [el, left, top] of places)
        if (only(el)) {
          if (el.scrollLeft !== left) el.scrollLeft = left;
          if (el.scrollTop !== top) el.scrollTop = top;
        }
    };
    /** Scroll as a player can. */
    const bring = (el: Element, block: 'nearest' | 'center' | 'start' | 'end') => {
      el.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
      back((p) => !scrolls(p));
    };
    const meet = (a: { el: Element; box: Box }, b: { el: Element; box: Box }) => {
      const met = both(a.box, b.box);
      return wide(met) > SLACK && high(met) > SLACK + 2;
    };
    /** Where this line of words is now, after some scrolling. */
    const lineNow = ({ el, at }: Line): { el: HTMLElement; box: Box } => ({
      el,
      box: drawn(el, at < 0 ? el.getBoundingClientRect() : (rectsOf(el)[at] ?? page)),
    });
    const pressed: Line[] = controls
      .filter((el) => !scrolls(el))
      .map((el) => ({ el, at: -1 /* (the whole of it) */, box: drawn(el, el.getBoundingClientRect()) }));
    /** No words over other words, nor over a button that they aren't part of. */
    const findWordsDrawnOver = () => {
      for (const [i, a] of shown.entries())
        for (const b of [...shown.slice(i + 1), ...pressed]) {
          if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || !meet(a, b)) continue;
          // (What scrolls under a bar of buttons is fine, if it can be scrolled out from under it.)
          const apart = [a, b].some(
            ({ el }) =>
              parents(el).some(scrolls) &&
              (['center', 'start', 'end'] as const).some((block) => {
                bring(el, block);
                const clear = !meet(lineNow(a), lineNow(b));
                back();
                return clear;
              }),
          );
          if (!apart) faults.add(`${name(a.el)} and ${name(b.el)} are drawn over each other`);
        }
    };

    /** No words across the side of a box that they aren't in, on the same page. (But for a bar that stays while the rest scrolls under it.) */
    const findWordsAcrossBoxes = () => {
      const stays = once((el) => [el, ...parents(el)].some((p) => style(p).position === 'sticky'));
      const framed = all
        .filter(
          (el) =>
            seen(el) && !stays(el) && parseFloat(style(el).borderLeftWidth) > 0 && wide(el.getBoundingClientRect()) > 1,
        )
        .map((el) => ({ el, box: el.getBoundingClientRect(), mover: parents(el).find(scrolls) }));
      for (const { el, box } of shown) {
        const mover = parents(el).find(scrolls);
        if (mover && !stays(el))
          for (const f of framed)
            if (
              f.mover === mover &&
              !f.el.contains(el) &&
              !el.contains(f.el) &&
              meet({ el, box }, f) &&
              Math.max(f.box.left - box.left, box.right - f.box.right) > SLACK
            )
              faults.add(`${name(el)} runs into ${name(f.el)}`);
      }
    };

    /** What says that others keep clear of it doesn't lie over another such thing. */
    const findKeptClearOverlapping = () => {
      const kept = all
        .filter((el) => el.matches('[data-keep-clear]') && seen(el))
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 1);
      for (const [i, a] of kept.entries())
        for (const b of kept.slice(i + 1))
          if (!a.el.contains(b.el) && !b.el.contains(a.el) && meet(a, b))
            faults.add(`${name(a.el)} and ${name(b.el)} lie over each other`);
    };

    /** Every control can be brought into view, whole, with nothing over it. */
    const findControlsOutOfReach = () => {
      for (const el of controls) {
        if (scrolls(el) || (el as HTMLInputElement).type === 'file') continue; // (a list that is itself a stop for Tab may be longer than its room)
        let wrong: string[] = [];
        for (const block of ['nearest', 'center'] as const) {
          bring(el, block);
          const box = el.getBoundingClientRect(),
            hidden = Math.round(
              out(
                box,
                both(
                  inView(el, box, () => true),
                  page,
                ),
              ),
            );
          if (hidden > SLACK) {
            wrong = [`${name(el)} can't be brought into view, ${hidden} px of it`];
            continue;
          }
          // (Not in a corner that is rounded off.)
          const { borderTopLeftRadius: round } = style(el),
            inset = Math.min(
              Math.max(5, 0.3 * parseFloat(round) * (round.includes('%') ? wide(box) / 100 : 1)),
              wide(box) / 3,
              high(box) / 3,
            );
          const xs = [box.left + inset, (box.left + box.right) / 2, box.right - inset],
            ys = [box.top + inset, (box.top + box.bottom) / 2, box.bottom - inset];
          const over = xs
            .flatMap((x) => ys.map((y) => document.elementFromPoint(x, y)))
            .filter((hit) => hit && !el.contains(hit) && !hit.contains(el) && !hit.closest('label')?.contains(el));
          wrong = over.map((hit) => `${name(hit!)} covers ${name(el)}`);
          if (!wrong.length) break;
        }
        for (const fault of wrong) faults.add(fault);
      }
    };

    findSidewaysScrolling();
    findListsTooLow();
    if (fits) findWhatHasToBeScrolled();
    findWordsCutOrOutOfPlace();
    findFieldsWithoutRoom();
    findWordsDrawnOver();
    findWordsAcrossBoxes();
    findKeptClearOverlapping();
    findControlsOutOfReach();
    back();
    return [...faults];
  }, fits);
