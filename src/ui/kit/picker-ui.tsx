// The menu's columns, where the players pick: a ship, or a budget and a team, and how well a computer flies.

import { counted } from '../../maths/util.ts';
import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { Fleet } from '../../melee/fleets.ts';
import { isFunctionKey } from '../../settings/input.ts';
import type { Game } from '../../app/main.ts';
import { MODES, type Mode } from '../../config/modes.ts';
import { isFilter } from '../../match/picks.ts';
import { SHIP_SORTS } from '../../melee/ship-sort.ts';
import { PlayerNameBox } from './player-name-box.tsx';
import { ClearedCount, recordsCount, RecordLine } from './ship-record-ui.tsx';
import { SKILL_NAMES, SKILLS } from '../../config/skill.ts';
import { scoreText, teamScore } from '../../fight-setup/teams.ts';
import type { ShipConfig } from '../../config/types.ts';
import {
  Badge,
  Button,
  Card,
  CardList,
  cx,
  Detail,
  Key,
  leavesTextBox,
  Panel,
  Role,
  SwitchButton,
  TextInput,
  COLUMN_BESIDE_CARDS,
} from './ui-kit.tsx';
import { scrollToShow } from './ui-layout.ts';
import { RANDOM_SHIP } from '../../config/reserved-ids.ts';
import { PLAYER_1, PLAYER_2, type PlayerNumber, playerNumber } from '../../config/players.ts';

type GameProps = { g: Game };
type PlayerProps = GameProps & { i: PlayerNumber };

/** Player i's column of the menu, in a few words. An online opponent's pick only once they are ready, not every ship they scroll past. */
export function pickNews(g: Game, i: PlayerNumber): string {
  const pick = g.picks[i],
    o = g.online,
    theirs = isTheirs(g, i);
  if (theirs && o!.waiting && i === PLAYER_2) return 'Player 2: nobody yet.'; // the guest left
  return `${columnName(g, i)}: ${[
    theirs && pick.human && !pick.ready ? 'choosing' : pickedWords(g, i),
    pilotWords(g, i),
    theirs && !o!.watching && (g.mode === 'melee' ? pick.away : o!.theirAway) && 'switched away',
    pick.ready && 'ready',
  ]
    .filter(Boolean)
    .join(', ')}.`;
}

/** Online, somebody else sits in this seat. */
const isTheirs = ({ online }: Game, i: number): boolean => !!online && (online.watching || i !== online.me);

function columnName(g: Game, i: PlayerNumber): string {
  if (isTheirs(g, i)) return g.online!.nameOf(i);
  return `${g.mode === 'melee' && !g.picks[i].human ? 'Computer' : 'Player'} ${i + 1}`;
}

/** What player i has picked. */
function pickedWords(g: Game, i: number): string | undefined {
  const pick = g.picks[i];
  if (g.mode === 'melee') {
    const kept = isTheirs(g, i) ? [] : g.seating.keptOf(pick);
    return `${pick.budget} points, ${pick.team.map((id, at) => `${g.ship(id).name}${kept.includes(at) ? ' (kept)' : ''}`).join(', ')}`;
  }
  if (g.coop.today) return "today's ship";
  return pick.ship === RANDOM_SHIP ? 'Random' : g.shipById(pick.ship)?.name;
}

/** Who flies for player i. Online that is only said of a computer. */
function pilotWords(g: Game, i: PlayerNumber): string | false {
  const pick = g.picks[i],
    skill = SKILL_NAMES[g.skillOf(i)];
  if (g.online) return !pick.human && `skill ${skill}`;
  if (g.practising && i === PLAYER_2) return 'target';
  if (i === PLAYER_2 && g.coop.wingmanPicked) return `computer wingman (${skill})`;
  return pick.human || g.mode === 'gauntlet' ? 'human' : `computer (${skill})`;
}

/** Every player's column, for a screen reader. */
export const playersNews = (g: Game): Record<string, string> =>
  Object.fromEntries(
    g.picks.flatMap((_, i) => [
      [`player ${i}`, pickNews(g, playerNumber(i))],
      [`row ${i}`, rowNews(g, playerNumber(i))],
    ]),
  );

/** The ships that the players have picked, whose cards stand beside the columns. */
export const pickedShips = (g: Game): string[] => g.picks.map((p) => p.ship);

/** Where player i's keys are in the team picker, as they move. */
export function rowNews(g: Game, i: PlayerNumber): string {
  const pick = g.picks[i],
    row = g.seating.teamRow(pick);
  if (g.mode !== 'melee' || g.touchUi || pick.row === undefined || (g.online && i !== g.online.me)) return '';
  return `Player ${i + 1} is on ${row ? g.ship(g.seating.fleetOf(i).team[row - 1]).name : 'the budget'}.`;
}

/** A mode's own column: what it is called, `person`: a computer never flies here, so there is no switch for one, `computer`: only a computer does, and what is shown in place of the list of ships, which then has no keys either. */
interface ColumnProps extends PlayerProps {
  title?: string;
  /** At the right of the name. */
  corner?: ReactNode;
  person?: boolean;
  computer?: boolean;
  list?: ReactNode;
  /** Said in place of the keys. Null if there is nothing to say yet: its room is kept, by touch too. */
  warning?: ReactNode;
}

/** One player's column of the picker: human or computer (or for player 2 a target to practise on), then a ship. */
export function PlayerColumn({ g, i, title, person, computer, corner, list, warning }: ColumnProps) {
  const pick = g.picks[i];
  const o = g.online;
  const mine = !o || i === o.me;
  const target = g.practising && i === PLAYER_2,
    human = !computer && (pick.human || person);
  return (
    <Panel
      color={g.colors[i]}
      data-player={i}
      role="group"
      aria-labelledby={`player-name-${i}`}
      className={cx(
        'player flex w-[380px] flex-col px-3.5 py-3 narrow:min-w-0 narrow:px-2.5 phone:min-w-0 phone:flex-1 phone:px-2.5 phone:py-1.5',
        !g.touchUi &&
          cx(
            COLUMN_BESIDE_CARDS,
            'min-[1280px]:max-[1328px]:[&_.ships]:tracking-[-0.035em]' /* (so that no ship takes a line more there) */,
          ),
        pick.ready && 'shadow-[0_0_24px_-6px_var(--pc)]',
      )}
    >
      {/* On a phone these share a row. On one too narrow for that the skill has its own, which goes to the list while a person plays. */}
      <div className="phone:mb-1.5 phone:flex phone:shrink-0 phone:flex-wrap phone:items-center phone:gap-x-2 phone:gap-y-1">
        {/* Online your name goes beside it, in no more height than it takes offline. (A long name is cut short, rather than what is said of its player, which is less beside the READY tag.) */}
        <div
          className={cx(
            'flex gap-2',
            o && 'w-0 min-w-full' /* so that no name makes the column wider */,
            o && !o.watching ? 'mb-1 h-8 items-center phone:mb-0' : cx('mb-2', !o && 'phone:contents'),
            o && pick.ready && 'pr-[88px]' /* the READY tag */,
          )}
        >
          <h2
            id={`player-name-${i}`}
            className={cx(
              'm-0 flex min-w-0 text-lg whitespace-pre text-(--pc) phone:text-sm',
              o && 'max-[800px]:text-sm',
              mine && 'shrink-0',
            )}
          >
            <span className="name truncate">{title ?? (mine ? `Player ${i + 1}` : o.nameOf(i))}</span>
            <span className="shrink-0">{whoItIs(g, i)}</span>
          </h2>
          {i === PLAYER_1 && recordsCount(g) && (
            <ClearedCount g={g} className="m-0 ml-auto self-center phone:[display:none]" />
          )}
          {corner}
          {o && mine && <PlayerNameBox g={g} id="picker-name" className="h-full min-w-0 flex-1 py-0" />}
        </div>
        {!o && (
          <>
            {!person && <PilotSwitch g={g} i={i} target={target} />}
            {!list && (!g.touchUi || warning !== undefined) && <KeyLines g={g} i={i} warning={warning} />}
          </>
        )}
        {/* (Out of sight for a person or a target, to hold the room, so that switching to the computer moves nothing.) */}
        {(!person || computer) && (
          <div
            className={cx(
              'grid items-center phone:flex-1 phone:max-[800px]:basis-full',
              g.touchUi && (human || target || o) && 'phone:max-[800px]:[display:none]',
            )}
          >
            {!o && <SkillPicker g={g} i={i} hidden={human || target} />}
          </div>
        )}
      </div>
      {o && <ReadyTag shown={!!pick.ready} />}
      {list ?? <ShipList g={g} i={i} />}
    </Panel>
  );
}

/** Online, who this player is, as the end of their name. By the READY tag there is less room. */
function whoItIs(g: Game, i: number): string {
  const o = g.online,
    { ready } = g.picks[i];
  if (!o || o.watching) return '';
  if (i === o.me) return ready ? '' : ' (you)';
  if (!o.theirAway) return ' (online)';
  return ready ? ' (away)' : ' (online, switched away)';
}

/** Who flies for player i: a person, the computer, or for player 2 of a duel nobody: a target. */
const PilotSwitch = ({ g, i, target }: PlayerProps & { target: boolean }) => (
  <div className="mb-1.5 flex narrow:[&>button]:px-1 max-[481px]:[&>button]:px-0! narrow:text-xs max-[481px]:text-2xs! phone:mb-0 phone:flex-1 phone:text-xs phone:[&>button]:px-2">
    {g.mayBeHuman(i) && (
      <SwitchButton pressed={g.picks[i].human} onClick={() => g.choosePilot(i, 'human')}>
        Human
      </SwitchButton>
    )}
    <SwitchButton pressed={!g.picks[i].human && !target} onClick={() => g.choosePilot(i, 'computer')}>
      Computer
    </SwitchButton>
    {i === PLAYER_2 && g.mode === 'duel' && (
      <SwitchButton pressed={target} onClick={() => g.setTarget()}>
        Target
      </SwitchButton>
    )}
  </div>
);

/**
 * What player i's keys do in the picker, or `warning` in place of that. By touch there are no keys, and the room is kept for a warning.
 * Every line that can stand here is in this one place, so that its height never changes, however long the names of the keys.
 */
const KeyLines = ({ g, i, warning }: PlayerProps & Pick<ColumnProps, 'warning'>) => {
  const shown = (player: number, at: Mode) => !g.touchUi && !warning && player === i && at === g.mode;
  return (
    <div className={cx('m-0 mb-2 text-xs grid phone:basis-full', !warning && 'opacity-80')}>
      {warning && <div className="col-start-1 row-start-1">{warning}</div>}
      {g.config.controls.players.flatMap((_, p) =>
        MODES.filter((mode) => mode !== 'melee' /* which has columns of its own */).map((at) => (
          <p
            key={`${p} ${at}`}
            className="col-start-1 row-start-1 m-0"
            style={{ visibility: shown(p, at) ? 'visible' : 'hidden' }}
          >
            <PickerKeys g={g} i={playerNumber(p)} at={at} />
          </p>
        )),
      )}
    </div>
  );
};

/** The room of the seats that nobody has: how to fill them. */
export const OpenSeats = ({
  title,
  note,
  className,
  children,
}: {
  title: string;
  note: string;
  className?: string;
  children: ReactNode;
}) => (
  <Panel
    color="var(--color-edge)"
    id="open-seats"
    className={cx(
      'flex flex-col items-center justify-center gap-3 border-dashed px-3 py-3 text-center phone:gap-1.5 phone:px-2.5 phone:py-1.5',
      className,
    )}
  >
    <h2 className="m-0 text-lg phone:text-sm">{title}</h2>
    <p className="m-0 text-sm text-pretty opacity-75 phone:text-2xs">{note}</p>
    {children}
  </Panel>
);

/** By touch, how to pick a ship, and a team. */
export const SHIP_TAP_HINT = 'Tap a ship to pick it and see its stats.';
export const TEAM_TAP_HINT = 'Tap a ship to see its stats. Keep the ones you like, and New redraws the rest.';

/** Player i's own ships, in a melee without teams. */
export function OwnTeam({ g, i }: PlayerProps) {
  const keeps = g.seating.mayKeep(i);
  return (
    <TeamPick
      g={g}
      fleet={g.picks[i]}
      rows={keeps && !g.touchUi ? [g.seating.teamRow(g.picks[i])] : []}
      budgets={g.seating.mayBudget}
      draws={g.mayPick(i)}
      keeps={keeps}
      onStep={(dir) => g.seating.stepBudget(i, dir)}
      onDraw={() => g.seating.reroll(i)}
      onKeep={(at) => g.seating.toggleKeep(i, at)}
    />
  );
}

/** How well the computer flies for player i: easy, normal or hard (src/config/skill.ts). */
export const SkillPicker = ({ g, i, hidden, bare }: PlayerProps & { hidden: boolean; bare?: boolean }) => (
  <div
    className={cx(
      'skill col-start-1 row-start-1 flex items-center gap-2.5',
      bare ? 'min-w-0 flex-1' : 'mb-2 phone:mb-0',
    )}
    style={{ visibility: hidden ? 'hidden' : 'visible' }}
  >
    {!bare && <span className="text-xs opacity-75 phone:[display:none]">Skill</span>}
    <div
      className={cx(
        'flex flex-1',
        bare
          ? 'min-w-0 [&>button]:min-w-0 [&>button]:flex-auto [&>button]:px-0.5 phone:text-2xs phone:[&>button]:py-0.5 phone:[&>button]:relative phone:[&>button]:after:absolute phone:[&>button]:after:inset-x-0 phone:[&>button]:after:-top-3 phone:[&>button]:after:-bottom-1' /* (as SEAT_TAP in melee-ui.tsx) */
          : 'narrow:[&>button]:px-1 phone:text-xs phone:[&>button]:px-2',
        !g.touchUi && 'text-xs [&>button]:py-0.5',
      )}
    >
      {SKILLS.map((skill) => (
        <SwitchButton
          key={skill}
          data-skill={skill}
          pressed={g.skillOf(i) === skill}
          onClick={() => g.setSkill(i, skill)}
        >
          {SKILL_NAMES[skill]}
        </SwitchButton>
      ))}
    </div>
  </div>
);

/** What player i's keys do in their column of the picker, in this mode, or on the budget of a melee. */
export function PickerKeys({ g, i, at }: PlayerProps & { at: Mode | 'budget' }) {
  const k = g.config.controls.players[i],
    down = k.down ?? k.right;
  const teams = at === 'melee';
  return (
    <>
      {teams || at === 'budget' ? (
        // (Enter starts the match, whoever fires with it.)
        <>
          <Key code={k.thrust} />
          {k.down && (
            <>
              /<Key code={k.down} />
            </>
          )}{' '}
          move ·{' '}
          {teams && !g.keys.isEnter(k.primary) && (
            <>
              <Key code={k.primary} /> keep ·{' '}
            </>
          )}
          <Key code={k.left} />/<Key code={k.right} /> {teams ? 'new team' : 'budget'}
        </>
      ) : (
        <>
          Pick: <Key code={k.thrust} /> up, <Key code={down} /> down
        </>
      )}
      {g.seating.inTeams && !g.seating.inMission && (
        <>
          {' '}
          · <Key code={k.secondary} /> other team
        </>
      )}
      {/* (Player 2's in the gauntlet sends them off again, but the line stays as high.) */}
      {g.mode !== 'melee' && (
        <span className={cx(g.coop.isPicked && i > 0 && 'invisible')}>
          {' '}
          · <Key code={k.secondary} /> {whatSpecialSwitches(g, i, at)}
        </span>
      )}
    </>
  );
}

/** What player i's key for their special does in this mode. */
function whatSpecialSwitches(g: Game, i: number, at: Mode | 'budget'): string {
  if (at === 'gauntlet') return "today's run";
  return at === 'duel' && i === PLAYER_2 && g.picks[PLAYER_1].human ? 'human/CPU/target' : 'human/CPU';
}

/** Online, pops up in the corner of a player's column once they're ready. */
export function ReadyTag({ shown }: { shown: boolean }) {
  return (
    <div
      aria-hidden={!shown}
      className={cx(
        'ready-tag pointer-events-none absolute top-3 right-3.5 phone:top-1 rounded-sm bg-(--pc) px-2.5 py-0.5 font-extrabold tracking-[2px] text-black transition-all duration-150',
        shown ? 'scale-100 opacity-100' : 'scale-80 opacity-0',
      )}
    >
      READY
    </div>
  );
}

/** A column's ship list or team: it fills what the rows over it leave of the picker's height (pickerHeight). */
export const LIST_HEIGHT = 'min-h-0 flex-1';

/**
 * How high the picker is: the same in every mode, and online, where the ship lists have the room of the rows that are only there offline. `list` is what that leaves in a duel for a ship list, with the row over it (filter and sort).
 * In a short window it gives way down to a `list` of 176 px, so that the buttons under it stay on screen. In a window shorter still the menu scrolls (on a phone, the room of the columns).
 */
export function pickerHeight(g: Game, list = '46vh'): string {
  const rest =
    61 + 39 /* Human / Computer */ + (g.touchUi ? 42 /* Skill */ : 56) /* a line about the keys, and Skill */;
  return `calc(${list} + ${rest}px)`;
}

/** Scroll a list alone to just show this row of it. */
function scrollListTo(list: Element, row: Element): void {
  list.scrollTop += scrollToShow(row.getBoundingClientRect(), list.getBoundingClientRect());
}

/** The duel picker: a filter box and the ways to sort, over the ships. All but the biggest phones, with no height to spare, show the ships alone. */
function ShipList({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const mine = !g.online || i === g.online.me;
  const ids = g.duelChoices(pick);
  const selected = useRef<HTMLLIElement>(null);
  const ships = useRef<HTMLUListElement>(null);
  const showFirst = () => {
    if (ships.current) ships.current.scrollTop = 0;
  };
  const drawn = useRef<string | null>(null);
  // Shows the picked ship by scrolling its list alone, so the menu opens at its top and a tap doesn't move it.
  // With the keys, the menu (on a phone, the room of the columns) scrolls too if it has to: in a short window the card may be below the edge.
  // With a filter on, the first ship found shows instead, as that is the one Enter picks, unless the pick has just moved.
  useLayoutEffect(() => {
    if (isFilter(pick.filter) && (drawn.current === null || drawn.current === pick.ship)) {
      drawn.current = pick.ship;
      showFirst();
      return;
    }
    const card = selected.current,
      list = ships.current;
    if (card && list) scrollListTo(list, card);
    if (drawn.current !== null && drawn.current !== pick.ship && mine && !g.touchUi)
      card?.scrollIntoView({ block: 'nearest' });
    drawn.current = pick.ship;
  }, [pick.ship, pick.sort, pick.filter]);
  return (
    <div className={cx('flex flex-col gap-2', LIST_HEIGHT)}>
      <FindRow g={g} i={i} showFirst={showFirst} />
      <CardList ref={ships} className="ships min-h-0 flex-1">
        {ids.map((id) => {
          const sel = id === pick.ship;
          const s = id === RANDOM_SHIP ? null : g.shipById(id);
          return (
            <Card
              key={id}
              ref={sel ? selected : null}
              data-id={id}
              data-tip-ship={s?.id}
              selected={sel}
              className={mine ? 'cursor-pointer' : ''}
              onClick={() => g.choose(i, id)}
            >
              {s ? (
                <ShipCard s={s} record={<RecordLine g={g} ship={s.id} />} />
              ) : (
                <RandomCard run={g.mode === 'gauntlet'} />
              )}
            </Card>
          );
        })}
        {!ids.length && (
          <li className="none px-2.5 py-2 text-sm opacity-70">No ship's name, role or abilities match.</li>
        )}
      </CardList>
    </div>
  );
}

/** The filter box and the ways to sort. */
const FindRow = ({ g, i, showFirst }: PlayerProps & { showFirst: () => void }) => {
  const pick = g.picks[i];
  // A tablet's keyboard can leave the page as low as a phone's. Then the row must not go while someone uses it, or it takes the box away, or moves the list under a tap: most tablets are wider than 960 px, and the rest keep it for a box in use.
  return (
    <div
      className={cx(
        'find-row flex items-center gap-2',
        !isFilter(pick.filter) && 'phone:max-[960px]:not-focus-within:[display:none]',
      )}
    >
      <TextInput
        type="search"
        className="find w-0 flex-1 py-[3px] narrow:px-1.5"
        placeholder="Find a ship"
        aria-label={`Find a ship for player ${i + 1}`}
        autoComplete="off"
        spellCheck="false"
        maxLength={40}
        value={pick.filter}
        onFocus={() => {
          if (isFilter(pick.filter)) showFirst();
        }}
        onChange={(e) => g.setFilter(i, e.target.value)}
        onKeyDown={(e) => filterKey(g, i, e)}
      />
      <span className="text-xs opacity-75 max-[700px]:hidden">Sort</span>
      <div className="sort flex text-xs [&>button]:px-2 [&>button]:py-1 narrow:[&>button]:px-1.5">
        {SHIP_SORTS.map((sort) => (
          <SwitchButton key={sort} data-sort={sort} pressed={pick.sort === sort} onClick={() => g.setSort(i, sort)}>
            {sort[0].toUpperCase() + sort.slice(1)}
          </SwitchButton>
        ))}
      </div>
    </div>
  );
};

/** Typing in a filter box presses none of the game's keys. Enter picks the first ship found, and Esc shows them all again; both leave the box. */
function filterKey(g: Game, i: PlayerNumber, e: ReactKeyboardEvent<HTMLInputElement>) {
  if (isFunctionKey(e.code)) return;
  e.stopPropagation();
  if (!leavesTextBox(e)) return;
  e.preventDefault();
  if (e.key === 'Enter') g.chooseFiltered(i);
  else g.setFilter(i, '');
  e.currentTarget.blur();
}

interface TeamPickProps {
  fleet: Fleet;
  /** Those that the keys of players at this screen are on: 0 the budget, 1 the first ship, ... */
  rows: number[];
  /** What of it is this browser's to change. */
  budgets: boolean;
  draws: boolean;
  keeps: boolean;
  onStep: (dir: 1 | -1) => void;
  onDraw: () => void;
  onKeep: (at: number) => void;
  /** Something to say before a ship's name. */
  label?: (at: number) => ReactNode;
}

/** A budget, and the random ships drawn for it. */
export function TeamPick({
  g,
  fleet,
  rows,
  budgets,
  draws,
  keeps: mine,
  onStep,
  onDraw,
  onKeep,
  label,
}: GameProps & TeamPickProps) {
  const n = fleet.team.length,
    kept = mine ? g.seating.keptOf(fleet) : [];
  const ships = useRef<HTMLUListElement>(null);
  // As in ShipList: the list scrolls to the row, and once the keys move the menu does too, if it has to.
  const budget = useRef<HTMLDivElement>(null),
    drawn = useRef(rows);
  useLayoutEffect(() => {
    const moved = rows.find((row, k) => row !== drawn.current[k]),
      at = ships.current?.children[(moved ?? rows[0]) - 1]; // (of two partners' rows, the one that moved)
    if (at) scrollListTo(ships.current!, at);
    if (moved !== undefined) (at ?? budget.current)?.scrollIntoView({ block: 'nearest' });
    drawn.current = rows;
  }, [String(rows)]);
  return (
    <div className={cx('flex flex-col gap-2', LIST_HEIGHT)}>
      <div
        ref={budget}
        className={cx(
          'budget flex items-center gap-2 rounded-md outline-offset-2 phone:gap-1',
          rows.includes(0) && 'on outline-2 outline-focus',
        )}
      >
        {budgets && (
          <Button
            className="min-w-7 px-2 phone:px-1.5"
            title="Smaller budget"
            aria-label="Lower budget"
            onClick={() => onStep(-1)}
          >
            −
          </Button>
        )}
        <span className="val min-w-9 text-center text-2xl font-extrabold text-(--pc) phone:min-w-8 phone:text-xl">
          {fleet.budget}
        </span>
        {budgets && (
          <Button
            className="min-w-7 px-2 phone:px-1.5"
            title="Bigger budget"
            aria-label="Raise budget"
            onClick={() => onStep(1)}
          >
            +
          </Button>
        )}
        <span className="h-8 min-w-0 flex-1 text-xs opacity-70 phone:[display:none]">
          <RoomLine words={`${scoreText(teamScore(fleet.team, (id) => g.shipById(id)))} pts`} />
          <RoomLine words={counted(n, 'ship')} />
        </span>
        {draws && (
          <Button
            className="ml-auto px-2.5 phone:px-1.5 phone:text-xs"
            title={kept.length ? "Draw new ships for those you don't keep" : 'Draw a new random team'}
            onClick={onDraw}
          >
            New
          </Button>
        )}
      </div>
      <CardList ref={ships} className="team-list min-h-0 flex-1">
        {fleet.team.map((id, j) => (
          // (A finger's tap on the card opens its sheet, and a pen's, so only the button keeps the ship.)
          <Card
            key={j}
            data-tip-ship={id}
            selected={kept.includes(j)}
            aria-current={rows.includes(j + 1) || undefined}
            onClick={
              g.touchUi || !mine
                ? undefined
                : (e) => {
                    if ((e.nativeEvent as PointerEvent).pointerType !== 'pen') onKeep(j);
                  }
            }
            className={cx(
              'relative',
              mine && !g.touchUi && 'cursor-pointer',
              rows.includes(j + 1) && 'on -outline-offset-2 outline-2 outline-focus',
            )}
          >
            <ShipCard s={g.ship(id)} brief label={label?.(j)}>
              {mine && <KeepButton kept={kept.includes(j)} name={g.ship(id).name} onClick={() => onKeep(j)} />}
            </ShipCard>
          </Card>
        ))}
      </CardList>
    </div>
  );
}

/** A line of words that shows only where there is room for it, whole: else it wraps to a second line, out of sight. */
const RoomLine = ({ words }: { words: string }) => (
  <span className="room-line flex h-4 flex-wrap overflow-hidden leading-4 whitespace-pre">
    <span className="h-4 w-0" /* (or the first would never wrap) */ />
    <span className="word">{words}</span>
  </span>
);

/** On a ship of your team: keep it when a new team is drawn. */
const KeepButton = ({ kept, name, onClick }: { kept: boolean; name: string; onClick: () => void }) => (
  <Button
    data-no-tip
    aria-pressed={kept}
    aria-label={`Keep ${name}`}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    className={cx(
      'keep relative flex-none cursor-pointer rounded-sm border px-2 py-0 text-2xs leading-4 font-bold after:absolute after:-inset-x-2.5 after:-top-1.5 after:-bottom-2',
      kept ? 'border-(--pc) bg-(--pc) text-black' : 'border-edge bg-btn text-ink',
    )}
  >
    {kept ? 'Kept' : 'Keep'}
  </Button>
);

/** A ship's row in the duel picker and the team lists, where only the first line is shown (`brief`), with something small at its end (`children`). */
const ShipCard = ({
  s,
  brief,
  label,
  record,
  children,
}: {
  s: ShipConfig;
  brief?: boolean;
  label?: ReactNode;
  record?: ReactNode;
  children?: ReactNode;
}) =>
  brief ? (
    <CardHead name={s.name} role={s.role} score={s.score} label={label} brief>
      {children}
    </CardHead>
  ) : (
    <>
      <CardHead name={s.name} role={s.role} score={s.score} />
      <Detail>
        Crew {s.crew} · Energy {s.energy.max} (+{s.energy.regenPerSecond}/s) · Turn {s.turnRate}°/s · Thrust {s.thrust}
      </Detail>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <Detail>
          {s.primary?.name ?? '-'} · {s.secondary?.name ?? '-'}
        </Detail>
        {record}
      </div>
    </>
  );

/** The duel picker's Random card, shaped like a ship card. */
function RandomCard({ run }: { run: boolean }) {
  return (
    <>
      <CardHead name="Random" role="surprise me" score="?" />
      <Detail>
        {run ? 'A different ship is drawn for every run' : 'A different ship is drawn for every fight, rematches too'}
      </Detail>
      <Detail>? · ?</Detail>
    </>
  );
}

/** A card's first line: the name and role, and the balance score at the right. A long role wraps
 *  under the name; the score stays one line tall at the top, rather than stretching beside it. */
const CardHead = ({
  name,
  role,
  score,
  label,
  brief,
  children,
}: {
  name: string;
  role?: string;
  score: number | string;
  label?: ReactNode;
  brief?: boolean;
  children?: ReactNode;
}) => (
  <div className="flex items-start justify-between gap-2 phone:gap-1">
    {label ? ( // (on one line: the role shows if there is room for all of it)
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="name min-w-0 font-semibold wrap-anywhere phone:text-xs">
          <span className="mr-2 text-xs phone:text-2xs">{label}</span>
          {name}
        </span>
        {role && (
          <span className="flex h-lh min-w-0 flex-1 basis-0 flex-wrap items-baseline overflow-hidden whitespace-nowrap phone:[display:none]">
            <i aria-hidden="true">{'\u200b'}</i>
            <Role>{role}</Role>
          </span>
        )}
      </span>
    ) : (
      <span className={cx('name min-w-0 font-semibold wrap-anywhere', brief && 'phone:text-xs')}>
        {name}
        {role && (
          <span className={brief ? 'phone:[display:none]' : undefined}>
            {' '}
            <Role>{role}</Role>
          </span>
        )}
      </span>
    )}
    {/* (On a phone the button goes under the score, or a long word of the name would be broken in two.) */}
    <span
      className={cx(
        'flex flex-none items-start gap-2',
        !label && 'phone:flex-col-reverse phone:items-end phone:gap-0.5',
      )}
    >
      {children}
      <Badge title="Balance score" className={cx('flex-none', typeof score === 'number' ? '' : 'opacity-70')}>
        {score}
      </Badge>
    </span>
  </div>
);
