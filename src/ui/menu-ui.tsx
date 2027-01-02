// The main menu around the modes' own columns: its title, its bar of buttons, the button that starts a match, and full screen on a phone.

import { useRef, type CSSProperties, type ReactNode } from 'react';
import { LEADER } from '../ai/arena-results.ts';
import { offlineOnline } from './kit/between-ui.tsx';
import { menuScreens } from './mode-screens.ts';
import { ModeTabs, optionsUp } from './mode-tabs.tsx';
import { pickerHeight, SHIP_TAP_HINT } from './kit/picker-ui.tsx';
import { canGoFullScreen, goFullScreen, homeScreenSteps } from '../browser/screen.ts';
import type { Game } from '../app/main.ts';
import { BAR_BUTTON, Button, cx, Hint, KeyOf, Logo, makerColor, Overlay, useTooHigh } from './kit/ui-kit.tsx';
import { MenuNetInfo } from './online-ui.tsx';
import { TakeSeat } from './watching-ui.tsx';

type GameProps = { g: Game };

export function Menu({ g }: GameProps) {
  const room = useRef<HTMLDivElement>(null),
    tooLow = useTooHigh(() => room.current);
  const { intro, introClass, columns, columnsClass } = menuScreens(g);
  return (
    <Overlay id="menu" dim="dark" dense>
      <HowToPlayButton g={g} />
      <MenuHead g={g} />
      {/* Fixed heights here and for what is under it, whatever the mode, so the menu doesn't jump when the mode or budget changes. In a window too short for it all, only what scrolls in there gives way: the ship lists, and the campaign's box. */}
      {/* (The options, which lie over a part of them, say them too.) */}
      <p
        className={cx(
          'intro m-0 w-[760px] max-w-[calc(96*var(--vw))] shrink-0 text-center text-sm opacity-75 narrow:text-xs narrow:leading-[14px] phone:[display:none] h-14 short:lg:h-10',
          introClass ?? 'short:lg:w-[960px]',
          optionsUp(g) && 'invisible',
        )}
      >
        {intro(g)}
      </p>
      {/* On a phone too low for the columns (online, with a large team) they scroll in here, so that nothing goes under the buttons. (Only then, as what scrolls cuts off their glow.) */}
      <div
        id="players-room"
        ref={room}
        className={cx(
          'contents phone:flex phone:min-h-0 phone:w-full phone:flex-1 phone:flex-col',
          tooLow && 'phone:overflow-y-auto',
        )}
      >
        <div
          id="players"
          className={cx(
            'flex max-w-[calc(96*var(--vw))] gap-7 outline-none narrow:gap-3 min-[960px]:max-[1435px]:gap-3 phone:min-h-(--phone-least)! phone:w-full phone:max-w-none phone:flex-1 phone:gap-2 phone:px-2',
            columnsClass,
          )}
          style={
            {
              height: pickerHeight(g),
              minHeight: pickerHeight(g, 'min(46vh, 176px)'),
              '--phone-least': leastPhonePickerHeight(g),
            } as CSSProperties
          }
        >
          {columns(g)}
        </div>
      </div>
      <MenuBar g={g} />
    </Overlay>
  );
}

/** On a phone the name, the tabs and the full-screen button share one row, beside the How to play button. */
const MenuHead = ({ g }: GameProps) => (
  <div className="contents phone:flex phone:w-full phone:shrink-0 phone:items-center phone:justify-center phone:gap-3 phone:max-[850px]:gap-2 phone:px-13 phone:max-[660px]:[&_button]:text-xs">
    <Logo />
    {/* Any mode but the campaign can be played online, so the way there stands beside the tabs, and once you are, how the connection is. They share one place: on a phone the tabs take what that leaves. */}
    <div className="relative flex items-center gap-3 phone:min-w-0 phone:gap-2">
      <ModeTabs g={g} />
      {g.online ? <MenuNetInfo g={g} /> : <PlayOnlineButton g={g} />}
    </div>
    <FullScreenButton g={g} className="absolute top-3 right-3 phone:top-1.5 phone:right-2 phone:h-9 phone:w-9" />
  </div>
);

/** The big buttons and the notes. On a phone the buttons are always at the bottom, with the notes to their left and as much room for the gear and the sound button to their right. (In a narrow window there is no room beside those, so they stay above them.) */
function MenuBar({ g }: GameProps) {
  const { Beside } = menuScreens(g);
  return (
    <div
      id="menu-bar"
      className={cx(
        'relative flex w-full shrink-0 flex-col items-center gap-3.5 phone:grid phone:w-full phone:grid-cols-[1fr_auto_1fr] phone:gap-3 phone:px-3',
        'max-[960px]:pb-10 phone:pb-0' /* (there the corners reach under the buttons) */,
      )}
    >
      <div className="relative flex items-center gap-3 phone:col-start-2">
        {!g.spectating && <FightButton g={g} />}
        <TakeSeat g={g} className={BAR_BUTTON} />
        {Beside && <Beside g={g} />}
        {/* (A spectator has no button until a seat is free: its room is kept, so that the ships' lists stay clear of the corner and nothing moves once it comes.) */}
        {g.spectating && !g.online?.waiting && (
          <span aria-hidden="true" className={cx('seat-room invisible border px-8 py-2.5 text-xl', BAR_BUTTON)}>
            &nbsp;
          </span>
        )}
      </div>
      <div className="contents phone:col-start-1 phone:row-start-1 phone:block phone:text-2xs phone:leading-tight">
        <ArenaLink g={g} className={g.homeHint ? 'phone:[display:none]' : 'phone:block'} />
        <MenuHint g={g} />
      </div>
    </div>
  );
}

/** To start, or to say online that you are ready, or not yet. */
function FightButton({ g }: GameProps) {
  const { go, notYet } = menuScreens(g),
    ready = !!g.online && g.picks[g.online.me]?.ready;
  return (
    <Button
      id="btn-fight"
      big
      className={cx(BAR_BUTTON, 'max-[481px]:px-4 aria-disabled:opacity-50')}
      aria-disabled={notYet?.(g) || undefined}
      onClick={() => g.startMatch()}
    >
      <SteadyLabel g={g} widest={offlineOnline(g, 'Continue', 'Not ready')}>
        {offlineOnline(g, go?.(g) ?? 'Fight!', ready ? 'Not ready' : 'Ready!')}
      </SteadyLabel>
    </Button>
  );
}

/** By touch: how to have the full screen, or what a tap on a ship does. */
function MenuHint({ g }: GameProps) {
  const { tapHint } = menuScreens(g);
  if (g.homeHint && !g.online) return <HomeScreenHint g={g} />;
  if (!g.touchUi) return null;
  return (
    <Hint
      className={cx(
        'hint main phone:[display:none]' /* (the link has its place) */,
        (!tapHint || g.online) && 'invisible' /* it holds the room */,
      )}
    >
      {tapHint?.(g) ?? SHIP_TAP_HINT}
    </Hint>
  );
}

/** Hosting or joining a game online. As high as the mode tabs, which it stands beside. */
const PlayOnlineButton = ({ g }: GameProps) => (
  <Button
    id="btn-online"
    className="flex h-10.5 short:h-9 shrink-0 items-center gap-2 border-accent-edge bg-accent px-4 py-0 font-semibold whitespace-nowrap phone:h-8.5 phone:gap-1.5 phone:px-2.5 phone:text-sm"
    onClick={() => g.lobby.open()}
  >
    <svg className="size-5 fill-none stroke-current stroke-2 phone:size-4" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18" />
    </svg>
    Play online
  </Button>
);

/** What the big button says, and its key, with the room of the `widest` it can say (but on a phone), so that it keeps its size. */
const SteadyLabel = ({ g, widest, children }: GameProps & { widest: string; children: ReactNode }) => (
  <span
    data-widest={g.touchUi ? widest : `${widest} (Enter)`}
    className={cx(
      'inline-grid justify-items-center whitespace-nowrap after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-widest)] phone:after:[display:none]',
      !g.touchUi && 'after:text-lg' /* (between the size of the words and that of the key) */,
    )}
  >
    <span>
      {children}
      <KeyOf g={g} act={g.acts.start} />
    </span>
  </span>
);

/**
 * The way to the pilot arena's page, with the best of its models where there is room. In the bottom left corner, level with the gear and the sound button in
 * the other. On a phone beside the big buttons. Not online, as it leaves the game.
 */
const ArenaLink = ({ g, className }: GameProps & { className?: string }) =>
  g.online ? null : (
    <a
      id="arena-link"
      href="arena.html"
      className={cx(
        'fixed bottom-3 left-3 flex h-8 items-center gap-2 rounded-md border border-edge bg-btn px-3 text-xs text-ink no-underline hover:border-edge-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus max-[420px]:[display:none]',
        'phone:static phone:h-auto phone:w-fit phone:px-2.5 phone:py-1 phone:text-2xs',
        className,
      )}
    >
      <span className="font-bold phone:block">AI pilot arena</span>{' '}
      <span className="truncate opacity-75 max-[1200px]:[display:none] phone:block">
        <span className={cx('mr-1.5 inline-block size-2 rounded-full', makerColor(LEADER))} />
        {LEADER.name} leads
      </span>
    </a>
  );

/** In the menu's top left corner, and pointed out to someone who has never been here. Where the corner has little room, as on a phone, it is a question mark. */
export const HowToPlayButton = ({ g }: GameProps) => (
  <Button
    id="btn-how"
    className={cx(
      'absolute top-3 left-3 phone:top-1.5 phone:left-2 phone:w-9 phone:px-0',
      g.newHere && 'border-gold text-gold motion-safe:animate-nudge',
    )}
    onClick={() => g.openSidePage('howToPlay')}
  >
    {g.newHere && <span className="max-[860px]:[display:none] phone:[display:none]">New here? </span>}
    <span className="max-[700px]:sr-only phone:sr-only">How to play</span>
    <span aria-hidden="true" className="[display:none] max-[700px]:inline phone:inline">
      ?
    </span>
  </Button>
);

/** By touch, while the page could be full screen and isn't: a button for it. `children`: words beside its icon. */
export const FullScreenButton = ({
  g,
  className,
  children,
}: GameProps & { className?: string; children?: ReactNode }) =>
  g.touchUi && canGoFullScreen() ? (
    <Button
      className={cx('btn-fullscreen flex shrink-0 items-center gap-2 px-2', className)}
      aria-label="Full screen"
      title="Full screen"
      onClick={goFullScreen}
    >
      <svg
        className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
      </svg>
      {children}
    </Button>
  ) : null;

/** An iPhone has no full-screen button, so say how to get it, until the player closes this. */
export const HomeScreenHint = ({ g }: GameProps) =>
  g.homeHint ? (
    <p
      className="home-hint m-0 flex items-center gap-1.5 text-gold phone:max-[680px]:max-w-64" /* clear of the sound button */
    >
      <span>For full screen: {homeScreenSteps()}</span>
      <Button
        aria-label="Close this hint"
        className="shrink-0 border-transparent bg-transparent px-2.5"
        onClick={() => g.closeHomeHint()}
      >
        ✕
      </Button>
    </p>
  ) : null;

/** On a phone, whose lists take what is left: enough for the switches and two cards (and the lines about the keys, and those with the names of a melee's team). */
const leastPhonePickerHeight = (g: Game): string => {
  const largest = g.seating.inTeams
    ? Math.max(...g.seating.crowd.map((p) => g.seating.crowd.filter((other) => other.side === p.side).length))
    : 0;
  return `${160 + (g.touchUi ? 0 : 90) + 28 * (Math.max(0, largest - 2) + (g.online && largest ? 1 : 0))}px`;
};
