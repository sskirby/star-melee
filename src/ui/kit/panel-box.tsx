// A box that lies over the menu, which stays as it is under it (Game.overMenu): the arena's panels and the leaderboard. Game.sidePage says which is up.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Game } from '../../app/main.ts';
import { Shortcut } from './between-ui.tsx';
import { Button, Overlay } from './ui-kit.tsx';

/** A box over the menu with its title and Done, which has the focus. `beside`: what stands in the title's row, such as switches. */
export function PanelBox({
  g,
  id,
  title,
  beside,
  children,
}: {
  g: Game;
  id: string;
  title: string;
  beside?: ReactNode;
  children: ReactNode;
}) {
  const done = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    done.current?.focus({ preventScroll: true });
  }, []);
  return (
    <Overlay id={id} dim="dark" dense>
      <section
        role="dialog"
        aria-label={title}
        className="w-[900px] max-w-[calc(96*var(--vw))] shrink-0 rounded-xl border border-t-4 border-line border-t-gold bg-sheet/96 px-5.5 py-4 shadow-[0_8px_30px_rgb(0_0_0/0.6)] phone:px-3 phone:py-1.5"
      >
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 phone:mb-1.5 phone:gap-x-3">
          <h2 className="m-0 text-2xl phone:text-lg">{title}</h2>
          {beside}
          <div className="ml-auto flex items-center gap-4 phone:gap-3">
            <Button id="btn-panel-done" ref={done} className="phone:py-1" onClick={() => g.openSidePage(null)}>
              Done <Shortcut g={g}>Esc</Shortcut>
            </Button>
          </div>
        </div>
        {children}
      </section>
    </Overlay>
  );
}
