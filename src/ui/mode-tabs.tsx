// The menu's tabs, one for each way to play. The one that is on says under its name what is picked of its options (who is on whose side, the hazards...),
// and opens them, in a box under the tabs (Game.optionsOpen says if that is up). What the options of a mode are: `Options` in src/ui/kit/mode-ui.ts.

import { useEffect, useLayoutEffect, useRef } from 'react';
import { keyLabel } from '../settings/key-letters.ts';
import type { Game } from '../app/main.ts';
import { menuScreens } from './mode-screens.ts';
import { tabOf, type Tab } from '../config/modes.ts';
import { cx, SwitchButton } from './kit/ui-kit.tsx';

type GameProps = { g: Game };

const TAB_NAMES: Readonly<Record<Tab, string>> = { melee: 'Melee', gauntlet: 'Gauntlet', campaign: 'Campaign' };

/** The tab that is on. */
export const TAB_ON = '#mode-tabs [aria-pressed="true"]';

/** Are the options of the mode up? */
export const optionsUp = (g: Game): boolean => g.optionsOpen && !!menuScreens(g).picked?.(g);

/** Each is as wide and as high whichever is on, so that they stay under the finger. Where they have little room the melee's is the widest, for the longest of its options. */
export function ModeTabs({ g }: GameProps) {
  const picked = menuScreens(g).picked?.(g),
    open = optionsUp(g);
  return (
    <div className="phone:min-w-0">
      <div
        id="mode-tabs"
        className={cx(
          'relative flex h-10.5 short:h-9 w-138 max-w-[calc(96*var(--vw))] items-stretch [--pc:var(--color-gold)] [&>button]:min-w-0 [&>button]:basis-0 [&>button]:px-1 [&>[data-mode=melee]]:min-w-46 [&>button]:py-0 phone:h-8.5 phone:w-138 phone:max-w-full phone:[&>button]:px-0.5 phone:[&>button]:text-sm',
          g.online
            ? 'max-[1100px]:w-107' /* (fewer of them, and the status beside them is wider than the button to play online: together they stay between the ships' cards) */
            : 'max-[1100px]:w-128',
        )}
      >
        {g.tabs.map((tab) => {
          const on = tabOf(g.mode) === tab,
            opens = on && !!picked;
          return (
            // (Whoever may not change the options may look at them.)
            <SwitchButton
              key={tab}
              data-mode={tab}
              pressed={on}
              disabled={!g.mayPickMode && !opens}
              aria-haspopup={opens ? 'dialog' : undefined}
              aria-expanded={opens ? open : undefined}
              onClick={() => (opens ? g.showOptions(!open) : g.setMode(g.modeOf(tab)))}
            >
              <span className="block leading-tight">
                {TAB_NAMES[tab]}
                {opens && (
                  <span aria-hidden="true" className="ml-1 text-xs">
                    ▾
                  </span>
                )}
              </span>
              {opens && <span className="picked block truncate text-2xs leading-tight font-medium">{picked}</span>}
            </SwitchButton>
          );
        })}
        <span className="absolute top-1/2 right-full mr-2.5 -translate-y-1/2 text-xs whitespace-nowrap opacity-60 empty:[display:none] max-[1436px]:[display:none]">
          {g.modeKey && !g.touchUi && g.mayPickMode ? `${keyLabel(g.modeKey)} switches` : ''}
        </span>
      </div>
      <ModeOptions g={g} open={open} />
    </div>
  );
}

/** What the mode has to choose from. A press anywhere else closes it, and still does what it is for. So does the keyboard's focus, once it is on something else: that may lie under it. */
function ModeOptions({ g, open }: GameProps & { open: boolean }) {
  const { Options, intro } = menuScreens(g),
    box = useRef<HTMLDivElement>(null),
    was = useRef(open);
  // Whoever opens it with the keyboard is in it, and back on the tab as they close it.
  const inside = was.current && !!box.current?.contains(document.activeElement),
    hadFocus = inside && !open;
  useLayoutEffect(() => {
    const opened = open && !was.current;
    was.current = open;
    if (opened && document.activeElement?.matches(TAB_ON)) focusPicked(box.current);
    // (Another player's change can take away or disable the button that has the focus. The tab then has it, where a press changes nothing for the other.)
    const lost = open && inside && !document.activeElement?.matches('#mode-options :enabled');
    if ((hadFocus || lost) && g.overlay === 'menu') document.querySelector<HTMLElement>(TAB_ON)?.focus();
  });
  useEffect(() => {
    if (!open) return;
    // (Not on a panel of the arena, which lies over it.)
    const onElsewhere = (e: Event) => {
      if (!g.sidePage && !(e.target as Element).closest('#mode-options, #mode-tabs')) g.showOptions(false);
    };
    for (const type of ['pointerdown', 'focusin']) addEventListener(type, onElsewhere);
    return () => {
      for (const type of ['pointerdown', 'focusin']) removeEventListener(type, onElsewhere);
    };
  }, [open]);
  if (!open || !Options) return null;
  return (
    <div
      ref={box}
      id="mode-options"
      role="dialog"
      aria-label={`${TAB_NAMES[tabOf(g.mode)]} options`}
      className={cx(
        'absolute top-full left-1/2 z-20 mt-2 flex w-110 max-w-[calc(96*var(--vw))] -translate-x-1/2 flex-col gap-2.5 rounded-lg border border-gold bg-sheet px-4 py-3.5 shadow-[0_8px_24px_rgb(0_0_0/0.7)] phone:gap-2 phone:px-3 phone:py-3',
        // The names of the rows are as wide as each other, and so are the choices in a row.
        '[&_[role=group]>span]:w-13 [&_button]:min-w-0 [&_button]:px-1 [&_button]:py-1.5 [&_button]:text-sm',
      )}
    >
      <Options g={g} about={<p className="about m-0 text-xs text-pretty opacity-70">{intro(g)}</p>} />
    </div>
  );
}

/** Give the focus to what is picked of the options, so that a second press changes nothing, or else to the first of them. */
const focusPicked = (options: HTMLElement | null): void =>
  (
    options?.querySelector<HTMLElement>('[aria-pressed="true"]:enabled') ??
    options?.querySelector<HTMLElement>('button:enabled')
  )?.focus();
