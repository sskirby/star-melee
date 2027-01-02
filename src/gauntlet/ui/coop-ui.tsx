// The screens of a gauntlet for two: what both pick between two fights, and how a run ended.
// The rules are in src/gauntlet/coop.ts, and src/match/modes/coop.ts runs it. What it shares with a run for one is in the other files here.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { clearedTitle, everyStop, lostIn } from './gauntlet-result.tsx';
import {
  crewLine,
  FlyThere,
  offerNews,
  offerText,
  NextStop,
  nextNews,
  Parts,
  partsText,
  pickText,
  upgradeNews,
  Upgrades,
  useStrayPressGuard,
  Ways,
  waysNews,
  Won,
  wonLine,
  wonTitle,
} from './gauntlet-between.tsx';
import {
  MapPanel,
  RemovePlayer2,
  todaysNews,
  TodaysMap,
  TodaysShips,
  SeatName,
  seatNameRefused,
} from './gauntlet-menu.tsx';
import { Icon, theirColor } from './run-parts.tsx';
import { RUN_SCREENS } from './gauntlet-ui.tsx';
import { SKILL_NAMES } from '../../config/skill.ts';
import { Button, cx, Hint, Key, Overlay, Panel, useKeysTakeFocus } from '../../ui/kit/ui-kit.tsx';
import { WINGMAN, type CoopRun } from '../coop.ts';
import { keyLabel } from '../../settings/key-letters.ts';
import type { Game } from '../../app/main.ts';
import type { PlayerKeys } from '../../config/types.ts';
import { playerByNumber } from '../../match/flyers.ts';
import { LeaveRun } from '../../ui/kit/between-ui.tsx';
import { stopText } from './gauntlet-map-ui.tsx';
import type { ModeScreens, Result } from '../../ui/kit/mode-ui.ts';
import type { Offer } from '../gauntlet.ts';
import {
  LIST_HEIGHT,
  pickedShips,
  pickNews,
  PlayerColumn,
  playersNews,
  SHIP_TAP_HINT,
} from '../../ui/kit/picker-ui.tsx';
import { COOP_DAILY_HELP, coopHelp } from '../gauntlet-words.ts';
import { NO_SIDE } from '../../sim/world/sides.ts';
import { BOTH_PLAYERS, otherPlayer, PLAYER_1, PLAYER_2, type PlayerNumber } from '../../config/players.ts';
import { shipOf } from '../../sim/world/seats.ts';

type GameProps = { g: Game };

/** What to call player i: online they may have a name. (Over the fight there is less room for a wingman's.) */
const nameOf = (g: Game, i: PlayerNumber): string =>
  i === PLAYER_2 && g.coop.run?.wingman ? WINGMAN : g.flyers.names[i] || playerByNumber(i, 'long');
const lostLine = (g: Game, i: PlayerNumber): string =>
  `${nameOf(g, i)} was lost in this fight and has been towed home.`;

/** What was won, for the two of them. */
const coopLine = (run: CoopRun): string => wonLine(run, run.gained, run.runs[0].gained.crew + run.runs[1].gained.crew);

/** The screen between fights in words, for a screen reader. */
function coopNews(g: Game): string {
  const { run } = g.coop;
  if (!run) return '';
  const won = `${wonTitle(run)}. ${coopLine(run)}.`,
    players = BOTH_PLAYERS.map((i) => playerNews(g, run, i)).join(' '),
    next = run.ways.length
      ? `${run.wingman ? 'Pick a way' : 'Pick a way together'}: ${waysNews(g, run)}`
      : nextNews(g, run);
  return `${won} ${players} ${next}`;
}

/** How player i's ship is, and what there is to pick for it, for a screen reader. */
function playerNews(g: Game, run: CoopRun, i: PlayerNumber): string {
  const own = run.runs[i],
    offers = run.offers(i),
    parts = partsText(own);
  const ship = `${run.towed[i] ? `${lostLine(g, i)} ` : ''}${crewLine(own)}${parts && ` ${parts}.`}${upgradeNews(own, 'Upgrades')}`,
    toPick = mayChoose(g, i) && offers.length ? ` ${offerNews(run, own, offers)}` : '';
  return `${nameOf(g, i)}: ${ship}${toPick}`;
}

/** Who has picked, and what. */
export function pickedNews(g: Game): string {
  const { run } = g.coop;
  if (!run) return '';
  return BOTH_PLAYERS.flatMap((i) => {
    const picked = run.picked[i];
    if (picked === null) return [];
    return [`${nameOf(g, i)} ${i === PLAYER_2 && run.wingman ? 'gets' : 'picked'} ${choiceName(g, run, i, picked)}.`];
  }).join(' ');
}

/** What is called `index` of what player i can pick from now: an offer, or a stop. */
function choiceName(g: Game, run: CoopRun, i: PlayerNumber, index: number): string {
  const { ways, map, won, runs } = run;
  if (!ways.length) return offerText(runs[i], run.offers(i)[index]).name;
  return stopText(g.config, runs, won, map[won][ways[index]]).title;
}

/** Whether the offers of player i are this browser's to pick from. */
const mayChoose = (g: Game, i: PlayerNumber): boolean => !g.goingOnline.stranded && (!g.online || i === g.online.me);

const TAKE_BACK = ' Pick the same again to change your mind.';

/** A stop is behind them: each player picks what their ship gets, and both the way on. */
function CoopBetween({ g }: GameProps) {
  const run = g.coop.run,
    { players } = g.config.controls,
    plays = !g.spectating && !g.goingOnline.stranded;
  // (One who picks for both may steer with the arrows too.)
  useKeysTakeFocus(
    [...players, ...(run?.wingman ? g.steering : [])].flatMap((k) => [k.left, k.right, k.thrust, k.down, k.primary]),
  );
  const press = useStrayPressGuard(g);
  if (!run) return null;
  const onMap = run.ways.length > 0,
    which = pickText(run),
    hint = plays && (run.wingman ? wingmanHint(g, run) : togetherHint(g, run));
  return (
    <Overlay id="gauntlet-between" bar={!!g.online && !g.goingOnline.stranded} dense tight>
      <Won
        color={run.failed ? theirColor(g) : g.colors[0]}
        title={wonTitle(run)}
        sub={`${coopLine(run)}${which && `. ${which}`}`}
      />
      {onMap ? (
        <CoopWays g={g} run={run} hint={hint} />
      ) : (
        <>
          <div className="flex w-[900px] max-w-[calc(96*var(--vw))] shrink-0 items-stretch gap-4 max-[700px]:gap-2">
            {BOTH_PLAYERS.map((i) => (
              <PlayerOffers key={i} g={g} run={run} i={i} press={press} />
            ))}
          </div>
          <NextStop g={g} run={run} />
        </>
      )}
      {hint && <Hint className={cx((onMap || run.wingman) && 'phone:[display:none]')}>{hint}</Hint>}
      {/* (On a phone it is below the map, beside how the connection is, as the cards take the height.) */}
      <LeaveRun
        g={g}
        first={
          onMap &&
          plays && (
            <FlyThere
              g={g}
              run={run}
              act={g.coop.flyThere}
              className={
                g.online ? 'phone:fixed phone:bottom-2.5 phone:left-[calc(var(--notch-left)+0.75rem)]' : undefined
              }
            >
              {g.online && run.picked[g.online.me] !== null ? 'Take it back' : 'Fly there'}
            </FlyThere>
          )
        }
      />
    </Overlay>
  );
}

/** How one player picks for both ships. */
function wingmanHint(g: Game, run: CoopRun): string {
  const [{ down, left, right }] = g.config.controls.players,
    keys = down
      ? `${keyLabel(left)} and ${keyLabel(right)} go from one to the other.`
      : `${keyLabel(right)} goes on from one to the other.`;
  if (run.ways.length) return 'Your wingman flies with you.';
  return `Pick for both ships.${g.touchUi ? '' : ` ${keys}`}${run.picked.some((p) => p !== null) ? TAKE_BACK : ''}`;
}

/** How two players pick, here or online. */
function togetherHint({ online }: Game, run: CoopRun): string {
  const onMap = run.ways.length > 0,
    alone = online?.gauntlet.covered,
    mayTakeBack = online ? !onMap && run.picked[online.me] !== null : run.picked.some((p) => p !== null);
  const agree = alone ? 'Your partner goes along with you.' : "If you can't agree on a way, chance decides.",
    both = online ? 'you both' : 'both',
    who = alone ? 'you' : both,
    hint = onMap ? `You fly together. ${agree}` : `It goes on when ${who} have picked.`;
  return `${hint}${mayTakeBack ? TAKE_BACK : ''}`;
}

/** Which way to go: one choice for the two, on which both settle. `hint`: how, for a phone. */
function CoopWays({ g, run, hint }: GameProps & { run: CoopRun; hint: ReactNode }) {
  const may = BOTH_PLAYERS.some((i) => mayChoose(g, i)) && !g.spectating,
    own = g.online ? g.online.me : 0;
  return (
    <Ways
      g={g}
      run={run}
      choice={may ? g.coop.choice[Math.max(0, own)] : -1}
      may={may}
      look={(k) => g.coop.lookAt(k)}
      fly={() => g.coop.fly()}
      two={{
        marks: (k) => !run.wingman && <WayMarks g={g} run={run} k={k} />,
        above: <BothShips g={g} run={run} />,
        below: (
          <div className="[display:none] phone:block phone:text-center phone:text-xs phone:opacity-60">{hint}</div>
        ),
      }}
    />
  );
}

/** On the card of way `k`: whose pick it is, and whose highlight is on it, as two at one keyboard move theirs apart. */
const WayMarks = ({ g, run, k }: GameProps & { run: CoopRun; k: number }) => (
  <span className="marks flex min-h-5 gap-2 text-sm phone:min-h-0 phone:text-xs phone:leading-tight">
    {BOTH_PLAYERS.map((i) => {
      if (run.picked[i] === k)
        return (
          <b key={i} className="picked" style={{ color: g.colors[i] }}>
            ✓ {nameOf(g, i)}
          </b>
        );
      const isOn = run.picked[i] === null && mayChoose(g, i) && g.coop.choice[i] === k;
      return isOn ? (
        <span key={i} className="phone:[display:none]" style={{ color: g.colors[i] }}>
          {nameOf(g, i)}
        </span>
      ) : null;
    })}
  </span>
);

/** Over the ways: how both ships are. */
function BothShips({ g, run }: GameProps & { run: CoopRun }) {
  const lost = BOTH_PLAYERS.filter((i) => run.failed && run.towed[i]);
  return (
    <p className="m-0 max-w-[calc(96*var(--vw))] text-center text-sm phone:max-w-full phone:text-xs phone:leading-tight phone:wrap-anywhere">
      {BOTH_PLAYERS.map((i) => crewLine(run.runs[i])).join(' ')}
      {lost.map((i) => (
        <span key={i} className="towed text-gold">
          {' '}
          {lostLine(g, i)}
        </span>
      ))}
    </p>
  );
}

/** Player i's side of it: their ship, what is built into it, and what there is to pick from. */
function PlayerOffers({
  g,
  run,
  i,
  press,
}: GameProps & { run: CoopRun; i: PlayerNumber; press: ReturnType<typeof useStrayPressGuard> }) {
  const own = run.runs[i],
    choice = mayChoose(g, i) && (!run.wingman || g.coop.choosingFor === i) ? g.coop.choice[i] : -1,
    offers = useRef<HTMLDivElement>(null),
    before = useRef(choice);
  // In a small window, what the keys move to may be out of sight.
  useLayoutEffect(() => {
    if (before.current !== choice) offers.current?.children[choice]?.scrollIntoView({ block: 'nearest' });
    before.current = choice;
  }, [choice]);
  return (
    <Panel
      color={g.colors[i]}
      data-player={i}
      role="group"
      aria-labelledby={`player-name-${i}`}
      className={cx(
        'min-w-0 flex-1 flex-col gap-2 px-3.5 py-3 short:gap-1.5 short:py-2 low:gap-1 low:py-1.5 max-[700px]:px-2',
        run.wingman && 'phone:gap-1 phone:py-1',
        run.wingman && g.coop.choosingFor !== i ? 'flex phone:[display:none]' : 'flex',
      )}
    >
      <PlayerHead g={g} run={run} i={i} />
      <p className={cx('m-0 text-sm', run.wingman && 'phone:[display:none]')}>{crewLine(own)}</p>
      <Parts run={own} className={cx('text-left low:-mt-1.5 low:leading-3', run.wingman && 'phone:[display:none]')} />
      {run.towed[i] && (
        <p className={cx('towed m-0 text-sm text-gold', run.wingman && 'phone:[display:none]')}>{lostLine(g, i)}</p>
      )}
      {/* (What they do is enough for a phone, without a row of icons.) */}
      <Upgrades run={own} label={`${nameOf(g, i)}'s upgrades`} className={run.wingman && 'phone:[&>ul]:sr-only'} />
      <div
        ref={offers}
        className={cx(
          'offers mt-auto flex flex-col gap-2 pt-1 short:gap-1.5 short:pt-0 low:gap-1',
          run.wingman && 'phone:flex-row phone:flex-wrap',
        )}
      >
        {run.offers(i).map((offer, k) => (
          <OfferButton
            key={`${own.picks.length}.${k}`}
            g={g}
            run={run}
            i={i}
            k={k}
            offer={offer}
            selected={choice === k}
            press={press}
          />
        ))}
      </div>
    </Panel>
  );
}

/** The top of player i's side: whose it is, and whether they have picked. (A phone has room for the offers of one ship at a time with a wingman, and for its crew up here.) */
function PlayerHead({ g, run, i }: GameProps & { run: CoopRun; i: PlayerNumber }) {
  const other = otherPlayer(i);
  return (
    <div className={cx('flex flex-wrap items-baseline justify-between gap-x-3', run.wingman && 'phone:flex-nowrap')}>
      <h2
        id={`player-name-${i}`}
        className={cx('m-0 min-w-0 truncate text-lg text-(--pc)', run.wingman && 'phone:flex-none phone:text-md')}
      >
        {nameOf(g, i)}
        {g.online && g.you === shipOf(i) && ' (you)'}
      </h2>
      <span
        className={cx(
          'state text-sm',
          run.picked[i] === null ? 'opacity-75' : 'font-bold text-crew',
          run.wingman && 'phone:[display:none]',
        )}
      >
        <PickState g={g} run={run} i={i} />
      </span>
      {run.wingman && (
        <span className="[display:none] text-xs phone:[display:inline]">{crewLine(run.runs[i], run.towed[i])}</span>
      )}
      {run.wingman && (
        <Button
          data-offers-of={other}
          className="[display:none] flex-none px-2 py-0.5 text-xs phone:[display:block]"
          onClick={() => g.coop.chooseFor(other)}
        >
          {i === PLAYER_2 ? '‹' : ''} {nameOf(g, other)}
          {run.picked[other] !== null && ' ✓'} {i === PLAYER_1 ? '›' : ''}
        </Button>
      )}
    </div>
  );
}

/** Whether player i has picked, or the keys that do it. */
function PickState({ g, run, i }: GameProps & { run: CoopRun; i: PlayerNumber }) {
  if (run.picked[i] !== null) return 'Ready';
  if (!mayChoose(g, i)) return 'Choosing';
  if (g.touchUi || (run.wingman && i === PLAYER_2)) return null;
  // (Online only your own keys, on either side of the keyboard, do anything here.)
  return <KeysOf keys={g.config.controls.players[g.online ? 0 : i]} />;
}

/** What the keys of player i do here: up and down, as the offers are under one another, or left and right for a player without a key for down. */
const KeysOf = ({ keys: { thrust, down, left, right, primary } }: { keys: PlayerKeys }) => {
  const [before, after] = down ? [thrust, down] : [left, right];
  return (
    <>
      <Key code={before} /> and <Key code={after} />, then <Key code={primary} />
    </>
  );
};

/** Number `k` of what there is to pick from for player i. `selected`: the highlight is on it. */
function OfferButton({
  g,
  run,
  i,
  k,
  offer,
  selected,
  press,
}: GameProps & {
  run: CoopRun;
  i: PlayerNumber;
  k: number;
  offer: Offer;
  selected: boolean;
  press: ReturnType<typeof useStrayPressGuard>;
}) {
  const { name, what, icon } = offerText(run.runs[i], offer),
    graft = 'upgrade' in offer && !!offer.upgrade.graft,
    mine = mayChoose(g, i),
    picked = run.picked[i],
    chosen = picked === k;
  return (
    <Button
      data-offer={`${i}.${k}`}
      aria-pressed={chosen}
      disabled={!mine}
      selected={selected}
      {...press(() => g.coop.choose(i, k))}
      className={cx(
        'flex scroll-my-3 flex-col items-start gap-0.5 px-3 py-2 text-left short:py-1 low:py-0.5',
        // (As for one player: the special of the beaten ship lies across, below the others.)
        run.wingman && (graft ? 'phone:w-full phone:flex-row phone:gap-3' : 'phone:w-[31%] phone:grow phone:px-2'),
        chosen && 'border-crew bg-white/10',
        picked !== null && !chosen && 'opacity-50',
        !mine && 'pointer-events-none',
      )}
    >
      <span
        className={cx(
          'flex items-center gap-2 text-md font-bold',
          run.wingman && 'phone:flex-none phone:leading-tight',
        )}
      >
        {icon && <Icon d={icon} className="size-4.5 text-gold" />}
        {name}
      </span>
      <span className={cx('text-sm opacity-80 short:leading-tight', run.wingman && 'phone:text-xs')}>{what}</span>
    </Button>
  );
}

/** How a run for two ended. */
function coopResult(g: Game): Result | null {
  const run = g.coop.run;
  if (!run?.over) return null;
  const {
    ships,
    skill,
    number,
    stop: { kind, mission },
  } = run.fight;
  if (run.cleared) {
    const each = run.runs.map(
      ({ base, crew }, i) => `${base.name} (${run.towed[i] ? 'towed home' : `${crew} crew left`})`,
    );
    return {
      title: clearedTitle(run),
      color: g.colors[0],
      sub: `${each.join(' and ')} got past ${everyStop(run)}`,
    };
  }
  const where = `stop ${number} of ${run.length}`;
  if (mission) return { title: 'Run over', color: theirColor(g), sub: lostIn(g, mission, where) };
  return {
    title: 'Run over',
    color: g.colors[2],
    sub:
      g.world?.winner === NO_SIDE
        ? `All four ships were lost at ${where}`
        : `${kind === 'ace' ? 'The aces in the ' : ''}${ships.map((s) => s.name).join(' and ')} (${SKILL_NAMES[skill]}) won at ${where}`,
  };
}

/** Both players' columns, or today's ships and map. Online each column says whose it is and that they are ready, so there player 2's has today's map. */
function columns(g: Game) {
  const { coop, online } = g,
    { today } = coop,
    wingman = coop.wingmanPicked,
    nameBox = (i: PlayerNumber) =>
      !online && !(wingman && i === PLAYER_2) && <SeatName g={g} i={i} className="-my-0.5 h-8" />,
    warning = (i: PlayerNumber) => (online || (wingman && i === PLAYER_2) ? undefined : seatNameRefused(g, i));
  return [
    <PlayerColumn
      key={0}
      g={g}
      i={PLAYER_1}
      title={today && !online ? 'Your ships' : undefined}
      person
      corner={!today && nameBox(PLAYER_1)}
      warning={warning(PLAYER_1)}
      list={today ? <TodaysShips g={g} className={LIST_HEIGHT} /> : undefined}
    />,
    today && !online ? (
      <MapPanel key="map" g={g} />
    ) : (
      <PlayerColumn
        key={1}
        g={g}
        i={PLAYER_2}
        title={wingman && WINGMAN}
        computer={!!wingman}
        person
        corner={
          <>
            {nameBox(PLAYER_2)}
            <RemovePlayer2 g={g} />
          </>
        }
        warning={warning(PLAYER_2)}
        list={
          today ? (
            <div className={cx('overflow-y-auto', LIST_HEIGHT)}>
              <h3 className="m-0 mb-1 text-sm font-normal opacity-75 phone:text-xs">Today's map</h3>
              <TodaysMap g={g} />
            </div>
          ) : undefined
        }
      />
    ),
  ];
}

export const COOP_SCREENS: ModeScreens = {
  ...RUN_SCREENS,
  intro: (g) => (g.coop.today ? COOP_DAILY_HELP : coopHelp(g.config.gauntlet.fights.length, g.coop.wingmanPicked)),
  columns,
  menuNews: (g) => ({
    ...playersNews(g),
    ...(g.coop.today && {
      'player 0': `${todaysNews(g)} ${g.online ? pickNews(g, PLAYER_1) : ''}`,
      ...(!g.online && { 'player 1': '' }),
    }),
  }),
  notYet: (g) => g.coop.today && !g.online && !g.coop.todays,
  cards: (g) => (g.coop.today ? (g.coop.todays?.ships.map((s) => s.id) ?? ['', '']) : pickedShips(g)),
  tapHint: (g) => (g.coop.today ? 'Tap a ship to see its stats.' : SHIP_TAP_HINT),
  Between: CoopBetween,
  betweenNews: coopNews,
  result: coopResult,
  again: (g) => (g.coop.runOf ? 'Try again' : 'New run'),
  back: (g) => (g.coop.runOf ? 'To the menu' : 'Change ships'),
};
