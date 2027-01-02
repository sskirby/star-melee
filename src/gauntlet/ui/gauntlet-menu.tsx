// The gauntlet's side of the menu: today's ships and map, the kind of run, the names of who flies, and player 2's open seat.

import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { keyLabel } from '../../settings/key-letters.ts';
import { SKILL_NAMES } from '../../config/skill.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import {
  Badge,
  Button,
  Card,
  COLUMN_BESIDE_CARDS,
  cx,
  Detail,
  KeyButton,
  Panel,
  Role,
  SwitchButton,
  SwitchRow,
} from '../../ui/kit/ui-kit.tsx';
import { WINGMAN } from '../coop.ts';
import { PlayerNameBox } from '../../ui/kit/player-name-box.tsx';
import { isRude } from '../../leaderboard/rude-names.ts';
import { RunMap, stopColor, stopText } from './gauntlet-map-ui.tsx';
import type { OnlineSession } from '../../online/online.ts';
import type { Game } from '../../app/main.ts';
import { LIST_HEIGHT, OpenSeats, PlayerColumn, SkillPicker } from '../../ui/kit/picker-ui.tsx';
import { RecordLine } from '../../ui/kit/ship-record-ui.tsx';
import { Icon, notToday, runsOf, NotToday, NoRuns } from './run-parts.tsx';
import { useFocusAfter, handOn } from './focus-after.ts';
import { PLAYER_1, PLAYER_2, playerNumber, type PlayerNumber } from '../../config/players.ts';

type GameProps = { g: Game };

/** A cup. */
const TROPHY =
  'M6 2h12v2h4v3a5 5 0 0 1-5 5h-.3A6 6 0 0 1 13 14.9V18h4v4H7v-4h4v-3.1A6 6 0 0 1 7.300 12H7a5 5 0 0 1-5-5V4h4zM4 6v1a3 3 0 0 0 2 2.800V6zM18 6v3.800A3 3 0 0 0 20 7V6z';

/** Opens the leaderboard (leaderboard-ui.tsx). Runs that are stuck are marked on it, as what to do about them is there. */
export function BoardButton({ g }: GameProps) {
  const { stuck, unsent } = g.gauntlet.leaderboard,
    // (A spectator may have a wide button for a free seat beside it, and the gear is close in a narrow window.)
    short = g.spectating;
  return (
    <Button
      id="btn-board"
      title={short ? 'Leaderboard' : undefined}
      aria-haspopup="dialog"
      className="absolute top-1/2 left-full ml-3 flex -translate-y-1/2 items-center gap-2 px-3.5 py-2 text-sm whitespace-nowrap phone:static phone:ml-0 phone:translate-y-0 phone:px-3"
      onClick={() => g.gauntlet.openBoard()}
    >
      <Icon d={TROPHY} className="size-4 flex-none text-gold" />
      <span className={cx(short && 'sr-only')}>Leaderboard</span>
      {(stuck || unsent.all.some((u) => u.over)) && (
        <b className="stuck text-gold">
          <span aria-hidden="true">!</span>
          <span className="sr-only">: there is news of a run you sent</span>
        </b>
      )}
    </Button>
  );
}

/** Today's run in a few words, for a screen reader. */
export function todaysNews(g: Game): string {
  const { todays } = g.runMode;
  if (!todays) return notToday(g, g.runMode);
  const { ships, ahead } = todays,
    runs = runsOf(ahead);
  const who =
      ships.length > 1
        ? ships.map((s, i) => `${flyerNews(g, playerNumber(i))} the ${s.name}`).join(', ')
        : `you fly the ${ships[0].name}`,
    stops = ahead.map.map((column, i) => column.map((stop) => stopText(g.config, runs, i, stop).title).join(' or '));
  return `Today's run: ${who}. The map: ${stops.join(', then ')}.`;
}

/** The same of ship i of two, here or online, in a line for a screen reader: "Ann flies". */
function flyerNews({ online, coop: { wingmanPicked: wingman } }: Game, i: PlayerNumber): string {
  if (online) return i === online.me ? 'you fly' : `${online.nameOf(i)} flies`;
  return i === PLAYER_2 && wingman ? `a computer wingman (${SKILL_NAMES[wingman]}) flies` : `player ${i + 1} flies`;
}

/** What player i of two at this keyboard is called on the leaderboard. */
export const SeatName = ({ g, i, className }: GameProps & { i: PlayerNumber; className?: string }) => (
  <PlayerNameBox
    g={g}
    id={`seat-name-${i}`}
    second={i === PLAYER_2}
    label={`Player ${i + 1}'s name`}
    placeholder="Name"
    className={cx('w-0 min-w-0 flex-1 py-0', className)}
  />
);

/** What is said if that can't be shown there. */
export const seatNameRefused = (g: Game, i: PlayerNumber): ReactNode =>
  isRude(nameTyped(g, i)) ? (
    <span role="status" className="name-refused text-gold">
      This name can't go on the leaderboard
    </span>
  ) : null;

/** What is typed as the name of player i of two at this keyboard. A wingman has none. */
function nameTyped(g: Game, i: PlayerNumber): string {
  if (i === PLAYER_1) return g.myName;
  return g.coop.wingmanPicked ? '' : g.coop.partnerName;
}

/** For a ✕ in the corner of a card: it makes the row of the name no higher, and on a phone lies over the areas of the skill's buttons, which reach up to it. */
const IN_CARD_CORNER =
  '-my-0.5 phone:text-2xs phone:relative phone:z-1 phone:after:absolute phone:after:-top-1 phone:after:-right-2 phone:after:bottom-0 phone:after:-left-0.5';

/** In place of the ship list: what everyone flies today. */
export function TodaysShips({ g, className }: GameProps & { className: string }) {
  const { online } = g,
    { daily, todays } = g.runMode,
    { ref, left } = useFocusAfter(),
    openSeat = !g.coop.isPicked && <OpenSeat g={g} className="mt-3" />;
  useEffect(() => void daily.load({ day: null }), [daily]); // (the leaderboard over the menu may have the list of another day up)
  if (!todays)
    return (
      <div className={className}>
        <NotToday g={g} mode={g.runMode} leaving={ref} />
        {openSeat}
      </div>
    );
  return (
    <div {...left} className={cx('todays-run overflow-y-auto outline-none', className)}>
      <ul className="m-0 list-none p-0">
        {todays.ships.map((ship, i) => (
          <Card key={i} selected data-tip-ship={ship.id} style={{ '--pc': g.colors[i] } as CSSProperties}>
            <div className="flex items-start justify-between gap-2">
              <span className="name min-w-0 font-semibold wrap-anywhere">
                {ship.name} <Role>{ship.role}</Role>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge title="Balance score">{scoreText(ship.score)}</Badge>
                {i > 0 && g.coop.isPicked && <RemovePlayer2 g={g} className={IN_CARD_CORNER} />}
              </span>
            </div>
            {g.coop.isPicked && !online ? (
              <SeatDetails g={g} i={playerNumber(i)} />
            ) : (
              <Detail>{online ? pilotOf(online, playerNumber(i)) : 'Everyone flies this ship today'}</Detail>
            )}
            <RecordLine g={g} ship={ship.id} />
          </Card>
        ))}
      </ul>
      {openSeat}
    </div>
  );
}

/** On the card of a ship that two at this keyboard fly today: whose it is, with their name, or how well the wingman flies. */
const SeatDetails = ({ g, i }: GameProps & { i: PlayerNumber }) => (
  <>
    <Detail className="flex items-center gap-2">
      {i === PLAYER_2 && g.coop.wingmanPicked ? (
        <>
          {WINGMAN}
          <SkillPicker g={g} i={i} hidden={false} bare />
        </>
      ) : (
        <>
          Player {i + 1}
          <span data-no-tip className="flex min-w-0 flex-1">
            <SeatName g={g} i={i} className="h-7" />
          </span>
        </>
      )}
    </Detail>
    {/* (Its line is always there, so that the cards below don't move.) */}
    <Detail>{seatNameRefused(g, i) ?? '\u00a0'}</Detail>
  </>
);

/** Online: who flies the ship of player i today. */
const pilotOf = (online: OnlineSession, i: PlayerNumber): string =>
  i === online.me ? 'You fly this ship today' : `${online.nameOf(i)} flies this ship today`;

/** Beside that: its map, and who comes. */
export function TodaysMap({ g }: GameProps) {
  const { todays } = g.runMode;
  if (!todays) return <NoRuns>{notToday(g, g.runMode)}</NoRuns>;
  const { ahead } = todays;
  return (
    <div>
      <RunMap config={g.config} map={ahead.map} small className="h-auto w-full" />
      <ol className="who-comes m-0 mt-1.5 list-none p-0 text-sm phone:text-2xs">
        {ahead.map.map((column, i) => (
          <li
            key={i}
            className="flex min-w-0 items-baseline gap-2 border-b border-line py-0.5 phone:gap-1.5 phone:py-px"
          >
            <span className="w-3 flex-none opacity-60">{i + 1}</span>
            <span className="flex min-w-0 flex-1 flex-wrap gap-x-2.5">
              {column.map((stop, k) => {
                const {
                  title,
                  ships: [comes],
                } = stopText(g.config, runsOf(ahead), i, stop);
                return (
                  <span key={k} data-tip-ship={comes?.id} style={{ color: stopColor(stop) }}>
                    {title}
                  </span>
                );
              })}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** ...in a panel, where no player has that column. */
export const MapPanel = ({ g }: GameProps) => (
  <Panel
    color="var(--color-gold)"
    id="todays-map"
    role="group"
    aria-labelledby="todays-map-title"
    data-in-place-of={g.coop.isPicked ? 1 : undefined} /* (that player's ship has its card beside it) */
    className={cx(
      'w-[380px] overflow-y-auto px-3.5 py-3 narrow:px-2.5 phone:min-w-0 phone:flex-1 phone:px-2.5 phone:py-1.5',
      !g.touchUi && COLUMN_BESIDE_CARDS,
    )}
  >
    <h2 id="todays-map-title" className="m-0 mb-2 text-lg text-gold phone:mb-1.5 phone:text-sm">
      Today's map
    </h2>
    <TodaysMap g={g} />
  </Panel>
);

/** Player 2's seat, which nobody has yet. By touch alone two need a device each, so there it leads online. */
const OpenSeat = ({ g, className }: GameProps & { className?: string }) => (
  <OpenSeats
    title="1 open seat"
    note={
      g.touchOnly
        ? 'For a computer wingman, or a friend on a device of their own, to fly the gauntlet side by side'
        : 'For a computer wingman, or someone at this keyboard, to fly the gauntlet side by side'
    }
    className={
      className ?? cx('w-[380px] narrow:min-w-0 phone:min-w-0 phone:flex-1', !g.touchUi && COLUMN_BESIDE_CARDS)
    }
  >
    {g.touchOnly ? (
      <Button id="btn-seat-online" onClick={() => g.lobby.open()}>
        Play online
      </Button>
    ) : (
      <KeyButton id="btn-add-player" ref={handOn} g={g} act={g.gauntlet.addPlayer}>
        Add player 2
      </KeyButton>
    )}
    <Button id="btn-add-wingman" ref={handOn} onClick={() => g.coop.addWingman()}>
      Add computer
    </Button>
  </OpenSeats>
);

/** Empties player 2's seat. */
export const RemovePlayer2 = ({ g, className }: GameProps & { className?: string }) =>
  g.online ? null : (
    <Button
      id="btn-remove-player"
      ref={handOn}
      className={cx('ml-auto px-2 py-0.5 text-xs', className)}
      aria-label={g.coop.wingmanPicked ? 'Remove the wingman' : 'Remove player 2'}
      title={g.coop.wingmanPicked ? 'Remove the wingman' : 'Remove this player'}
      onClick={() => g.coop.setTogether(false)}
    >
      ✕
    </Button>
  );

/** Your ship, or the one that everyone flies today, and beside it its map or the other seat. */
export const columns = (g: Game) => [
  <PlayerColumn
    key={0}
    g={g}
    i={PLAYER_1}
    title="Your ship"
    person
    list={g.gauntlet.today ? <TodaysShips g={g} className={LIST_HEIGHT} /> : undefined}
  />,
  g.gauntlet.today ? <MapPanel key="map" g={g} /> : <OpenSeat key="open" g={g} />,
];

export const RunOptions = ({ g, about }: GameProps & { about: ReactNode }) => (
  <>
    <RunSwitch g={g} />
    {about}
  </>
);

/** Today's run, the same for everyone, or one with ships of the players' own. */
function RunSwitch({ g }: GameProps) {
  const mode = g.runMode;
  return (
    <SwitchRow id="run-switch" label="Run">
      {[true, false].map((today) => (
        <SwitchButton
          key={String(today)}
          pressed={mode.today === today}
          disabled={!g.maySetArena}
          onClick={() => mode.setToday(today)}
        >
          {today ? "Today's run" : 'Custom run'}
        </SwitchButton>
      ))}
      {!g.touchUi && !g.online && (
        <span className="ml-2.5 self-center text-xs whitespace-nowrap opacity-60">
          {keyLabel(g.config.controls.players[0].secondary)} switches
        </span>
      )}
    </SwitchRow>
  );
}
