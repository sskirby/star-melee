// What the campaign has over a fight: the ark's bar, and the clock of a mission.

import { type ArkHelp, callsOf, canHelp, hasHelp, nextInReserve, type HelpKind } from '../../fight-setup/ark-help.ts';
import { Button, cx, HoldButton, KeyOf } from '../../ui/kit/ui-kit.tsx';
import type { Game } from '../../app/main.ts';
import type { World } from '../../sim/world/world.ts';

type GameProps = { g: Game };

/**
 * Calls the ark for help in a fight that the player flies, if it has the parts for any: then what it can do, to pick from while the fight goes on.
 * And, held for a moment, opens a gate to leave the fight through.
 */
export function ArkBar({ g }: GameProps) {
  const { world, campaign } = g,
    help = campaign.mayAskArk ? g.setup?.help : undefined,
    open = !!help && campaign.help === 'asked';
  if (!world) return null;
  const left = besidePause(g, 'phone:col-start-1 phone:justify-end');
  return (
    <div
      id="ark-bar"
      role="group"
      aria-label="The ark"
      className={cx(
        'pointer-events-none absolute left-1/2 z-11 flex w-max -translate-x-1/2 flex-wrap items-center justify-center gap-2 whitespace-nowrap',
        // (Clear of the ships' boxes, or of the sound button.)
        g.touchUi
          ? 'top-26 max-w-[calc(100*var(--vw)-35rem)] phone:top-2.5 phone:grid phone:max-w-none phone:grid-cols-[1fr_56px_1fr] phone:items-start phone:gap-0'
          : 'bottom-3 max-w-[calc(100*var(--vw)-9rem)] phone:gap-1.5',
      )}
      // (A click leaves no focus on them, or Space and Enter would press them in the fight.)
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className={left}>
        {open && (
          <>
            <HelpButton g={g} world={world} help={help} kind="crate" />
            <HelpButton g={g} world={world} help={help} kind="volley" />
          </>
        )}
      </div>
      <div className={besidePause(g, 'phone:col-start-3')}>
        {open && <HelpButton g={g} world={world} help={help} kind="reserve" />}
        {open && <HelpButton g={g} world={world} help={help} kind="turncoat" />}
        {help && (
          <Button
            id="btn-ark"
            data-keep-clear
            className={cx(
              ON_ARK_BAR,
              g.touchUi &&
                'phone:order-first phone:min-w-23' /* (as wide open as shut, and in the same place: a double tap calls nothing) */,
            )}
            aria-expanded={open}
            onClick={campaign.callTheArk.run}
          >
            {open ? 'Not now' : 'Call the ark'}
            <KeyOf g={g} act={campaign.callTheArk} />
          </Button>
        )}
      </div>
      <div className={left}>
        {!open && g.campaign.mayRetreat && (
          <HoldButton g={g} action="retreat" data-keep-clear id="btn-retreat" className={ON_ARK_BAR}>
            Retreat
          </HoldButton>
        )}
      </div>
    </div>
  );
}

/** How a button of it looks. */
const ON_ARK_BAR = 'pointer-events-auto bg-space/60 px-3 py-1.5 phone:px-2.5 phone:text-sm';

/** The buttons on one side of the pause button. On a phone they are at the top edge there, clear of the ships' boxes (`besideArk` in hud-ui.tsx keeps those narrow enough): one under the other where there is no room for two. Elsewhere all in a row. */
const besidePause = (g: Game, column: string): string =>
  g.touchUi
    ? cx(
        'contents phone:row-start-1 phone:flex phone:max-w-[max(116px,calc(50*var(--vw))-220px)] phone:flex-wrap phone:gap-1.5',
        column,
      )
    : 'contents';

/** One thing that the ark can do, if it has the parts for it, and how often it still can. */
function HelpButton({ g, world, help, kind }: GameProps & { world: World; help: ArkHelp; kind: HelpKind }) {
  const { left, calls } = g.campaign;
  if (!left || !hasHelp(help, kind)) return null;
  const name = helpName(world, help, kind),
    times = callsOf(left, kind);
  return (
    <Button
      data-keep-clear
      id={`btn-help-${kind}`}
      className={cx(ON_ARK_BAR, 'phone:flex phone:max-w-full phone:px-1.5!')}
      aria-label={g.touchUi ? name : undefined}
      disabled={!hasHelp(left, kind) || !canHelp(world, kind)}
      onClick={calls[kind].run}
    >
      <span className="phone:truncate">
        {kind === 'reserve' && g.touchUi ? <ReserveInShort world={world} /> : name}
      </span>
      {times > 1 && <span className="whitespace-pre"> ×{times}</span>}
      <KeyOf g={g} act={calls[kind]} />
    </Button>
  );
}

function helpName(world: World, help: ArkHelp, kind: HelpKind): string {
  if (kind === 'crate') return help.crate.name;
  if (kind !== 'reserve') return kind === 'volley' ? 'Volley' : 'Turncoat';
  const next = nextInReserve(world);
  if (next) return `Send in ${next.name}`;
  return world.leaving === null ? 'No reserve left' : 'Reserve stays home';
}

/** The same of the reserve by touch, where there is no room for the name of the ship, and on a phone for no more than two words. */
function ReserveInShort({ world }: { world: World }) {
  if (nextInReserve(world)) return 'Reserve';
  const stays = world.leaving !== null;
  return (
    <>
      {stays ? 'Reserve stays' : 'No reserve'}
      <span className="phone:[display:none]">{stays ? ' home' : ' left'}</span>
    </>
  );
}

/** How long there still is to last, in a fight that is won by that, or how many transports there are to stop. (`HudUpdates`, src/ui/hud.ts, keeps it up to date.) */
export function HoldClock({ g }: GameProps) {
  const text = g.clockText;
  return (
    <div
      id="hold-clock"
      data-keep-clear
      role="timer"
      hidden={!text}
      className={cx(
        'pointer-events-none absolute left-1/2 z-5 -translate-x-1/2 rounded-md border border-line bg-space/60 px-3 py-1 text-lg font-bold text-center whitespace-pre text-gold tabular-nums phone:text-sm', // (Between the ships' boxes where there is room, or else at the bottom: between the thumbs, or over the ark's buttons.)
        clockPlace(g),
      )}
    >
      {text}
    </div>
  );
}

function clockPlace(g: Game): string {
  if (!g.touchUi) return 'top-2.5 max-[899px]:top-auto max-[899px]:bottom-28';
  if (g.online?.watching) return 'bottom-12 phone:bottom-15'; // over the bar of whoever watches, two lines on the narrowest
  return g.online ? 'bottom-11' /* over the ping */ : 'bottom-3';
}
