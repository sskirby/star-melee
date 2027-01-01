// A page to read or set something on, in place of the screen it was opened from: How to play, Settings and its Keys.
// Game.sidePage says which is up. Its title, the way back, and what the keys do there are here.

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Game } from '../../app/main.ts';
import { BAR_BUTTON, cx, EDGE_TO_EDGE, KeyButton, Overlay, Title, useTooHigh } from './ui-kit.tsx';

/** `steady`: the page keeps the title and the way back where they are, however much is between them. `wait`: over a pause online, why the match stands still, in place of the title and always in view. `closeId`: the id of the button back. `beside`: what stands in the title's row, such as tabs. */
export function SidePage({
  g,
  id,
  title,
  closeId,
  wait,
  beside,
  steady,
  children,
}: {
  g: Game;
  id: string;
  title: string;
  closeId: string;
  wait?: ReactNode;
  beside?: ReactNode;
  steady?: boolean;
  children: ReactNode;
}) {
  // For the keyboard. (Not autoFocus, which would scroll a small window down to where the button belongs.)
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, []);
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
  const scrolls = useTooHigh(() => back.current?.closest(`#${id}`));
  return (
    <Overlay id={id} dim="dark" bar={!!g.online} dense top={steady} toEdges>
      {steady && <Room className="-mb-3.5" />}
      <div className={cx(!!wait && cx('sticky top-0 z-1 bg-veil/90', EDGE_TO_EDGE))}>
        <div className={cx('relative', !!wait && 'min-h-28')}>
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2 phone:gap-x-4">
            <div className={cx(!!wait && 'invisible')}>
              <Title>{title}</Title>
            </div>
            {!wait && beside}
          </div>
          {wait}
        </div>
      </div>
      {!!wait && beside /* (under the note, which would lie over it) */}
      {children}
      {/* Always in view, however far a small window has to scroll. It reaches down over the overlay's own padding, so that no text shows under it. */}
      <div
        className={cx(
          'sticky z-1 flex justify-center',
          EDGE_TO_EDGE,
          steady && 'mt-auto',
          g.online ? '-bottom-14 -mb-14 pb-14' : '-bottom-3 -mb-3 pb-3 phone:-bottom-1.5 phone:-mb-1.5 phone:pb-1.5',
          scrolls && 'bg-veil/90',
        )}
      >
        <KeyButton id={closeId} big ref={back} className={BAR_BUTTON} g={g} act={g.acts.leaveSidePage}>
          {backLabel(g)}
        </KeyButton>
      </div>
      {steady && <Room className="-mt-3.5" />}
    </Overlay>
  );
}

/** What stands above and below a steady page in a window taller than it needs, to keep it about in the middle. It gives way before anything has to scroll. */
const Room = ({ className }: { className: string }) => (
  <div
    aria-hidden="true"
    className={cx('h-[max(0px,calc(50dvh-390px))] min-h-0 shrink phone:[display:none]', className)}
  />
);

function backLabel(g: Game): string {
  if (g.sidePage === 'keys') return 'Back to the settings';
  return g.overlay === 'menu' ? 'Back to the menu' : 'Back';
}
