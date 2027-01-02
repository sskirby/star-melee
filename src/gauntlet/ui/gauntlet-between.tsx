// The gauntlet's choice between two fights, of upgrades and of the way on, and the line over a fight that says which one it is.

import {
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { keyLabel } from '../../settings/key-letters.ts';
import { Button, cx, Hint, KeyOf, Overlay, Sub, Title, useKeysTakeFocus } from '../../ui/kit/ui-kit.tsx';
import type { CoopRun } from '../coop.ts';
import type { GauntletRun, Offer } from '../gauntlet.ts';
import type { Stop } from '../gauntlet-map.ts';
import type { Fitting } from '../../fight-setup/improvements.ts';
import { pointsParts } from '../gauntlet-points.ts';
import { combined } from '../../fight-setup/upgrades.ts';
import type { ShipConfig, UpgradeStats } from '../../config/types.ts';
import { RunMap, stopColor, stopText } from './gauntlet-map-ui.tsx';
import type { Game } from '../../app/main.ts';
import type { Act } from '../../match/screen-keys.ts';
import { LeaveRun } from '../../ui/kit/between-ui.tsx';
import { missionAt } from '../gauntlet-fights.ts';
import { pointsText, crewText, REPAIR_ICON, runsOf, counted, nameTimes, Icon, theirColor } from './run-parts.tsx';

type GameProps = { g: Game };

/** Between the two HUD panels: which fight this is, and the points so far. */
export function RunLine({ g }: GameProps) {
  const run = g.runMode.run;
  return run && !g.overlay ? (
    <div
      id="run-line"
      data-keep-clear
      className={cx(
        'absolute left-1/2 -translate-x-1/2 rounded-md bg-space/60 px-2.5 py-1 text-sm whitespace-nowrap tabular-nums max-[760px]:[display:none] phone:[display:none]',
        belowOthers(g, run.stop),
      )}
    >
      {fightName(run)} · {pointsText(run.points)}
    </div>
  ) : null;
}

/** How far down the line over a fight is: below the pause button, or what a mission is about (HoldClock), which is two lines in a raid. */
function belowOthers({ touchUi, config }: Game, { mission }: Stop): string | undefined {
  if (touchUi) return 'top-15';
  if (!mission) return undefined;
  return missionAt(config, mission)?.tasks.convoy ? 'min-[900px]:top-19' : 'min-[900px]:top-10';
}

const fightName = (run: GauntletRun | CoopRun): string => `Stop ${run.fight.number} of ${run.length}`;

export function offerText(run: GauntletRun, offer: Offer): { name: string; what: string; icon?: string } {
  if ('upgrade' in offer)
    return { name: offer.upgrade.name, what: offer.upgrade.description, icon: offer.upgrade.icon };
  if (!offer.repair) return { name: 'Carry on', what: 'On to the next stop' };
  return {
    name: 'Repair',
    what: `${crewText(offer.repair)} back aboard, for ${run.crew + offer.repair} of ${run.ship.crew}`,
    icon: REPAIR_ICON,
  };
}

/** What there is to pick from. (If the next fight failed to start, the pick is made and only that is left to try again.) */
const offersOf = ({ offers }: GauntletRun): readonly Offer[] => (offers.length ? offers : [{ repair: 0 }]);

/** What has just come of the last stop, or that the way is all there is left to pick. */
export function wonTitle({ won, length, ways, failed, stop: { kind, mission } }: GauntletRun | CoopRun): string {
  if (failed) return 'Mission failed';
  if (kind === 'dock') return 'Repair dock';
  if (ways.length) return 'Choose your way';
  if (kind === 'boss') return 'Boss beaten!';
  return mission ? 'Mission complete!' : `Stop ${won} of ${length} won`;
}
/** ...and more of it: what was won, or how far the run has come. `crew`: how much came back. */
export function wonLine(
  { won, length, ways, failed, stop: { kind }, points }: GauntletRun | CoopRun,
  gained: number,
  crew: number,
): string {
  if (failed) return 'No points and nothing to pick';
  if (kind === 'dock') return `${crewText(crew)} back aboard`;
  return ways.length ? `${won} of ${length} stops behind you, ${pointsText(points)}` : wonSub(gained, points);
}
/** What the points of the last win are made of, or ''. (Only with the offers: if the next fight fails to start after the last pick, `run` is at that one already.) */
export const partsText = (run: GauntletRun): string => (run.offers.length > 0 ? pointsParts(run) : '');
/** The same, under "+382 points". */
export const Parts = ({ run, className }: { run: GauntletRun; className?: string }) => {
  const parts = partsText(run);
  return parts ? (
    <p className={cx('points-parts m-0 text-center text-xs opacity-75 phone:text-2xs phone:leading-tight', className)}>
      {parts}
    </p>
  ) : null;
};
/** After an ace or a boss: which of several picks this is. '' if there is only the one. */
export function pickText({ rules, stop: { kind }, picksLeft, ways }: GauntletRun | CoopRun): string {
  const all = kind === 'dock' || ways.length ? 1 : rules.picks[kind];
  return all > 1 ? `Pick ${all - picksLeft + 1} of ${all}` : '';
}
const wonSub = (gained: number, points: number): string =>
  `+${pointsText(gained)}, ${points.toLocaleString('en')} in all`;
/** How the ship is after a fight. One that steals crew may have more than its full number. `towed`: say that it was lost, rather than who came back. */
export function crewLine({ crew, ship, gained }: GauntletRun, towed = false): string {
  const aboard =
    crew > ship.crew
      ? `${crew} crew, ${crew - ship.crew} more than its usual ${ship.crew}`
      : `${crew} of ${ship.crew} crew`;
  const back = gained.crew ? `, ${gained.crew} of them just back` : '';
  return `${ship.name}: ${aboard}${towed ? ', towed home' : back}.`;
}
/** Where the run goes after this pick, if that isn't open yet. */
export function nextText(
  g: Game,
  run: GauntletRun | CoopRun,
): { title: string; what: string; color: string; ships: ShipConfig[] } | null {
  if (!run.next) return null;
  const { title, what, ships } = stopText(g.config, runsOf(run), run.won, run.next);
  return { title, what, ships, color: stopColor(run.next) };
}
/** The same on one line. */
export function nextNews(g: Game, run: GauntletRun | CoopRun): string {
  const next = nextText(g, run);
  return next ? `Next: ${next.title}, ${next.what}.` : 'Then you choose your way.';
}
/** The ways there are to pick from, for a screen reader. */
export const waysNews = (g: Game, run: GauntletRun | CoopRun): string =>
  run.ways
    .map((k) => stopText(g.config, runsOf(run), run.won, run.map[run.won][k]))
    .map(({ title, what, reward }) => `${title}: ${what}. ${reward}.`)
    .join(' ');

const STAT_NAMES: Record<keyof UpgradeStats, string> = {
  crew: 'crew',
  energy: 'energy',
  regen: 'energy refill',
  abilityCost: 'ability costs',
  primaryCost: 'main gun cost',
  primaryRange: 'main gun range',
  thrust: 'thrust',
  maxSpeed: 'top speed',
  turnRate: 'turning',
};

/** The upgrades the ship has, each with how often it was picked, and what they come to: "energy refill +56%, turning +6%". Null without any. */
export function builtIn({
  fitted: upgrades,
  ship,
  base,
}: GauntletRun): { picked: [Fitting, number][]; effects: string } | null {
  if (!upgrades.length) return null;
  const all = { ...combined(upgrades), crew: ship.crew / base.crew, energy: ship.energy.max / base.energy.max }; // (whole numbers: each upgrade rounds them)
  const effects = (Object.keys(STAT_NAMES) as (keyof UpgradeStats)[]).flatMap(
    (stat) => changeText(STAT_NAMES[stat], all[stat]) ?? [],
  );
  effects.push(...counted(upgrades.filter((u) => u.fit || u.signature || u.graft)).map(([u]) => u.name.toLowerCase()));
  return { picked: counted(upgrades), effects: effects.join(', ') || 'no change' };
}

/** "turning +6%", for what has become this many `times` as much, or null if that is no change. */
function changeText(what: string, times = 1): string | null {
  const percent = Math.round((times - 1) * 100);
  return percent ? `${what} ${percent > 0 ? '+' : '−'}${Math.abs(percent)}%` : null;
}

/** What is built into the ship, for a screen reader, after a space: " Your upgrades: Gyros. In all: turning +6%." Nothing without any. */
export function upgradeNews(run: GauntletRun, label: string): string {
  const built = builtIn(run);
  if (!built) return '';
  const names = built.picked.map(([u, times]) => nameTimes(u.name, times));
  return ` ${label}: ${names.join(', ')}. In all: ${built.effects}.`;
}

/** What there is to pick from, for a screen reader. `own`: the part in `run` of the player whose offers these are. */
export function offerNews(run: GauntletRun | CoopRun, own: GauntletRun, offers: readonly Offer[]): string {
  const each = offers.map((o) => offerText(own, o)).map(({ name, what }) => `${name}: ${what}.`);
  return `${pickText(run) || 'Pick one'}: ${each.join(' ')}`;
}

/** The same screen in words, for a screen reader. */
export function gauntletNews(g: Game): string {
  const { run } = g.gauntlet;
  if (!run) return '';
  const { points, crew } = run.gained,
    parts = partsText(run);
  const won = `${wonTitle(run)}. ${wonLine(run, points, crew)}.`,
    ship = `${parts && `${parts}. `}${crewLine(run)}${upgradeNews(run, 'Your upgrades')}`,
    next = run.ways.length
      ? `Pick a way: ${waysNews(g, run)}`
      : `${nextNews(g, run)} ${offerNews(run, run, offersOf(run))}`;
  return `${won} ${ship} ${next}`;
}

type Press = (act: () => void) => {
  onPointerDown: (e: ReactPointerEvent) => void;
  onClick: (e: ReactMouseEvent) => void;
};

/**
 * For the buttons of a screen that comes up unasked, under the thumbs that were flying: a press counts only once the
 * screen has been there for a moment (Game.dialogGrace), and a finger's only if it came down on that button. One still
 * down from the fight may be lifted over it, and a browser can take that for a tap.
 */
export function useStrayPressGuard(g: Game): Press {
  const touched = useRef<EventTarget | null>(null);
  return (act) => ({
    onPointerDown: (e) => {
      touched.current = e.currentTarget;
    },
    onClick: (e) => {
      const { nativeEvent: click } = e,
        byTouch = 'pointerType' in click && click.pointerType === 'touch';
      if (g.dialogGrace <= 0 && (!byTouch || touched.current === e.currentTarget)) act();
    },
  });
}

/** That a fight is won, and what for: under one another, or side by side where there is little height. */
export const Won = ({ color, title, sub }: { color: string; title: string; sub: string }) => (
  <div className="flex flex-col items-center gap-3.5 low:flex-row low:items-baseline low:gap-4">
    <Title small color={color}>
      {title}
    </Title>
    <p className="gained m-0 text-lg text-gold tabular-nums phone:text-md phone:leading-tight">{sub}</p>
  </div>
);

/** What is built into the ship so far, if anything: a picture of each upgrade, and what they come to. */
export function Upgrades({
  run,
  label = 'Your upgrades',
  className,
}: {
  run: GauntletRun;
  label?: string;
  className?: string;
}) {
  const built = builtIn(run);
  return (
    built && (
      <div className={cx('upgrades flex flex-col gap-1 text-sm phone:gap-0.5 phone:text-xs', className)}>
        <ul aria-label={label} className="m-0 flex list-none flex-wrap gap-3 p-0">
          {built.picked.map(([u, times]) => (
            <li key={u.id} title={u.name} className="flex items-center gap-0.5">
              <Icon d={u.icon} className="size-6 phone:size-4.5" />
              <span className="sr-only">{u.name}</span>
              {times > 1 && <b> ×{times}</b>}
            </li>
          ))}
        </ul>
        <span className="effects text-gold">{built.effects}</span>
      </div>
    )
  );
}

/** The map, and below it a card for each stop there is to choose from. A press on either only highlights the stop (`look`), as a tap also shows the ship there: `fly` is what FlyThere does, and Enter on a card. `two`: for two players, whose highlight or pick each card has, and what else is said, with the map. On a phone theirs lie beside the map, as they say more. */
export function Ways({
  g,
  run,
  choice,
  may = true,
  look,
  fly,
  two,
}: GameProps & {
  run: GauntletRun | CoopRun;
  choice: number;
  may?: boolean;
  look: (i: number) => void;
  fly: () => void;
  two?: { marks: (i: number) => ReactNode; above: ReactNode; below: ReactNode };
}) {
  const press = useStrayPressGuard(g),
    byEnter = useRef(false),
    { map, path, ways, won } = run,
    runs = runsOf(run);
  return (
    <div className={cx('contents', two && 'phone:flex phone:w-[calc(96*var(--vw))] phone:items-center phone:gap-2')}>
      <div
        className={cx(
          'contents',
          two && 'phone:flex phone:w-[46%] phone:flex-none phone:flex-col phone:items-center phone:gap-1.5',
        )}
      >
        {two?.above}
        <RunMap
          config={g.config}
          map={map}
          way={{ path, ways, choice }}
          pressing={may ? (i) => press(() => look(i)) : undefined}
          className={cx(
            'h-auto w-[min(990px,calc(96*var(--vw)))] flex-none low:w-[min(780px,calc(96*var(--vw)))] phone:[&_text]:text-[19px]',
            two ? 'phone:w-full' : 'phone:w-[min(400px,calc(58*var(--vw)))]',
          )}
        />
        {two?.below}
      </div>
      <div
        className={cx(
          'ways flex max-w-[calc(96*var(--vw))] items-stretch justify-center gap-3 phone:gap-1.5',
          two && 'phone:min-w-0 phone:flex-1 phone:flex-col phone:gap-1',
        )}
      >
        {ways.map((k, i) => {
          const stop = map[won][k],
            { title, what, reward, ships } = stopText(g.config, runs, won, stop);
          return (
            <Button
              key={`${won}.${k}`}
              data-way={i}
              data-tip-ship={ships[0]?.id}
              selected={choice === i}
              disabled={!may}
              aria-pressed={choice === i}
              onFocus={two ? undefined : () => look(i)}
              onKeyDown={(e) => {
                byEnter.current = !e.repeat && g.keys.isEnter(e.code);
              }}
              onKeyUp={() => {
                byEnter.current = false;
              }}
              onBlur={() => {
                byEnter.current = false;
              }}
              {...press(() => {
                look(i);
                if (byEnter.current) fly();
              })}
              className={cx(
                'flex w-78 min-w-0 flex-col items-center gap-0.5 px-3 py-2 phone:w-auto phone:flex-1 phone:px-2',
                two ? 'phone:gap-0 phone:py-0.5' : 'phone:py-1',
                !may && 'pointer-events-none',
              )}
            >
              <span className="text-lg leading-tight font-bold phone:text-sm" style={{ color: stopColor(stop) }}>
                {title}
              </span>
              <span className="text-sm opacity-85 phone:text-xs phone:leading-tight">{what}</span>
              <span className="contents phone:flex phone:flex-wrap phone:justify-center phone:gap-x-2">
                <span className="reward text-sm text-gold phone:text-xs phone:leading-tight">{reward}</span>
                {two?.marks(i)}
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** The button that goes to the highlighted stop. */
export function FlyThere({
  g,
  run,
  act,
  className,
  children = 'Fly there',
}: GameProps & { run: GauntletRun | CoopRun; act: Act; className?: string; children?: ReactNode }) {
  const press = useStrayPressGuard(g);
  return (
    <Button
      big
      id="btn-fly"
      data-for={run.won}
      className={cx('phone:px-6 phone:py-1.5 phone:text-md', className)}
      {...press(act.run)}
    >
      {children}
      <KeyOf g={g} act={act} />
    </Button>
  );
}

/** What comes after this pick, below the offers. */
export function NextStop({ g, run }: GameProps & { run: GauntletRun | CoopRun }) {
  const next = nextText(g, run);
  return (
    <p className="next m-0 text-center text-md phone:text-sm phone:leading-tight">
      {next ? (
        <>
          Next:{' '}
          <b
            className={cx(next.ships.length > 0 && 'cursor-help')}
            data-tip-ship={next.ships[0]?.id}
            style={{ color: next.color }}
          >
            {next.title}
          </b>
          . {next.what}.
        </>
      ) : (
        'Then you choose your way.'
      )}
    </p>
  );
}

/** A stop is behind the ship: pick what it gets, and then the way on. */
export function GauntletBetween({ g }: GameProps) {
  const run = g.gauntlet.run;
  useKeysTakeFocus(g.steering.flatMap((k) => [k.left, k.right, k.thrust, k.down]));
  const press = useStrayPressGuard(g);
  if (!run) return null;
  const choose = (i: number) => {
    if (g.gauntlet.choice !== i) {
      g.gauntlet.choice = i;
      g.render();
    }
  };
  const built = builtIn(run),
    onMap = run.ways.length > 0,
    which = pickText(run);
  return (
    <Overlay id="gauntlet-between" dense tight={onMap}>
      <Won
        color={run.failed ? theirColor(g) : g.colors[0]}
        title={wonTitle(run)}
        sub={wonLine(run, run.gained.points, run.gained.crew)}
      />
      {/* (A phone has no height for two lines, so there they share one.) */}
      <div className="contents phone:flex phone:flex-wrap phone:items-baseline phone:justify-center phone:gap-x-2 phone:text-sm">
        <Parts run={run} />
        <Sub>{crewLine(run)}</Sub>
      </div>
      <Upgrades
        run={run}
        className={cx(
          'max-w-[min(calc(96*var(--vw)),44rem)] items-center text-center [&>ul]:justify-center',
          onMap && 'low:[display:none]',
        )}
      />
      {onMap ? (
        <Ways g={g} run={run} choice={g.gauntlet.choice} look={choose} fly={g.gauntlet.flyThere.run} />
      ) : (
        <>
          {which && <p className="pick-count m-0 text-md font-bold phone:text-sm phone:leading-tight">{which}</p>}
          {/* (On a phone the special of the beaten ship lies across, below the others.) */}
          <div className="offers flex max-w-[calc(96*var(--vw))] items-stretch justify-center gap-3 max-[500px]:flex-col phone:flex-wrap phone:gap-1.5">
            {offersOf(run).map((offer, i) => {
              const { name, what, icon } = offerText(run, offer),
                graft = 'upgrade' in offer && !!offer.upgrade.graft;
              return (
                <Button
                  key={`${run.picks.length}.${i}`}
                  data-offer={i}
                  selected={g.gauntlet.choice === i}
                  onFocus={() => choose(i)}
                  {...press(() => g.gauntlet.choose(i))}
                  className={cx(
                    'flex w-60 flex-col items-center gap-1 px-3 py-3 max-[500px]:w-72 phone:px-2 phone:py-1',
                    graft
                      ? 'phone:w-full phone:flex-row phone:gap-3 phone:text-left'
                      : 'phone:w-[31%] phone:grow phone:gap-0',
                  )}
                >
                  <span className="flex flex-none items-center gap-2 text-lg font-bold phone:text-md phone:leading-tight">
                    {icon && <Icon d={icon} className="size-5 text-gold phone:size-4" />}
                    {name}
                  </span>
                  <span className="text-sm opacity-80 phone:text-xs phone:leading-tight">{what}</span>
                </Button>
              );
            })}
          </div>
          <NextStop g={g} run={run} />
        </>
      )}
      {/* (A phone needs the room for the upgrades or the map, and who has some knows how this goes.) */}
      <Hint className={cx((built || onMap) && 'phone:[display:none]')}>{choosingHint(g, onMap)}</Hint>
      <LeaveRun g={g} first={onMap && <FlyThere g={g} run={run} act={g.gauntlet.flyThere} />} />
    </Overlay>
  );
}

/** How one player picks. */
function choosingHint({ touchUi, config }: Game, onMap: boolean): string {
  if (touchUi) return onMap ? 'Tap a stop to see more of it.' : 'Tap one.';
  const [{ left, right }] = config.controls.players;
  return `${keyLabel(left)} and ${keyLabel(right)} choose, Enter confirms.`;
}
