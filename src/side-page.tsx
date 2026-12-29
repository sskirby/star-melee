// A page to read or set something on, in place of the screen it was opened from: How to play, Settings and its Keys.
// Game.sidePage says which is up. Its title, the way back, and what the keys do there are here.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Game } from './main.ts';
import { BAR_BUTTON, Button, cx, Overlay, Title } from './ui-kit.tsx';

/** `wait`: over a pause online, why the match stands still, in place of the title and always in view. `closeId`: the id of the button back. `beside`: what stands in the title's row, such as tabs. */
export function SidePage({ g, id, title, closeId, wait, beside, children }: { g: Game; id: string; title: string; closeId: string; wait?: ReactNode; beside?: ReactNode; children: ReactNode }) {
  // For the keyboard. (Not autoFocus, which would scroll a small window down to where the button belongs.)
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  // The arrows are a player's keys, so the browser leaves them to the game: scroll with them here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const way = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!way) return; // (nor does a text box or a slider let its own get here)
      e.preventDefault();
      back.current?.closest(`#${id}`)?.scrollBy(0, way * 40);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);
  // Only in a window that scrolls does the button need something behind it.
  const [scrolls, setScrolls] = useState(false);
  const measure = () => { const el = back.current?.closest(`#${id}`); if (el) setScrolls(el.scrollHeight > el.clientHeight); };
  useLayoutEffect(measure);
  useEffect(() => { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }, []);
  return (
    <Overlay id={id} dim="dark" bar={!!g.online} dense>
      <div className={cx('relative', !!wait && 'sticky top-0 z-1 min-h-28 w-full shrink-0 bg-veil/90')}><div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2 phone:gap-x-4"><div className={cx(!!wait && 'invisible')}><Title>{title}</Title></div>{beside}</div>{wait}</div>
      {children}
      {/* Always in view, however far a small window has to scroll. It reaches down over the overlay's own padding, so that no text shows under it. */}
      <div className={cx('sticky z-1 flex w-full shrink-0 justify-center', g.online ? '-bottom-14 -mb-14 pb-14' : '-bottom-3 -mb-3 pb-3 phone:-bottom-1.5 phone:-mb-1.5 phone:pb-1.5', scrolls && 'bg-veil/90')}>
        <Button id={closeId} big ref={back} className={BAR_BUTTON} onClick={() => g.leaveSidePage()}>{g.sidePage === 'keys' ? 'Back to the settings' : g.overlay === 'menu' ? 'Back to the menu' : 'Back'} {!g.touchUi && <small>(Esc)</small>}</Button>
      </div>
    </Overlay>);
}
