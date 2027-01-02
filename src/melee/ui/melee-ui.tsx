// The screens of a melee (src/online/melee.ts): the seats in the menu, and how a match of up to four players ended.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { MELEE_SEATS, MELEE_SIDES } from '../melee-seating.ts';
import { goalIntro, goalKinds, goalName, hasAttackers } from '../goals.ts';
import { isDone, missionOf } from '../../fight-setup/missions.ts';
import { kindOf, type MissionKind, pveMissions } from '../../config/mission-rules.ts';
import {
  BLUE_TEAM,
  ORANGE_TEAM,
  otherSide,
  OURS,
  type Side,
  sideNumber,
  TEAM_NAMES,
  TEAMS,
} from '../../sim/world/sides.ts';
import { listed, counted } from '../../maths/util.ts';
import { lastFlown } from '../../sim/world/fleets.ts';
import { PlayerNameBox } from '../../ui/kit/player-name-box.tsx';
import { SKILL_NAMES, SKILLS } from '../../config/skill.ts';
import { Button, cx, KeyButton, Panel, playerColor, SwitchButton, SwitchRow } from '../../ui/kit/ui-kit.tsx';
import type { ShipConfig } from '../../config/types.ts';
import type { World } from '../../sim/world/world.ts';
import type { PlayerPick } from '../player-pick.ts';
import type { Game } from '../../app/main.ts';
import type { ResultFacts } from '../../match/result-facts.ts';
import { ArenaOptions, arenaWord } from './arena-panel.tsx';
import { flyerInWords, flyerName } from '../../match/flyers.ts';
import { TallyLine, tallyNews } from '../../ui/kit/between-ui.tsx';
import type { ModeScreens, Result } from '../../ui/kit/mode-ui.ts';
import {
  OpenSeats,
  OwnTeam,
  PickerKeys,
  playersNews,
  ReadyTag,
  rowNews,
  SkillPicker,
  TEAM_TAP_HINT,
  TeamPick,
} from '../../ui/kit/picker-ui.tsx';
import { HOST, PLAYER_1, playerNumber, type PlayerNumber } from '../../config/players.ts';
import { type ShipNumber, shipNumber, shipOf } from '../../sim/world/seats.ts';

type GameProps = { g: Game };
type PlayerProps = GameProps & { i: PlayerNumber };

// ---------------------------------------------------------------- menu

const SIDES_NAMES: Record<Game['sides'], string> = {
  duel: 'Duel',
  free: 'Free for all',
  teams: 'Two teams',
  pve: 'PvE',
};

/** What there is to choose on the melee's tab, a duel or not: what the fight is about, and under a line where it is. */
export const MeleeOptions = ({ g, about }: GameProps & { about: ReactNode }) => (
  <>
    {/* (As high as with a goal whatever the sides are, so that the rows under it stay where they are.) */}
    <div className="flex min-h-31 flex-col gap-2.5 phone:min-h-28.5 phone:gap-2">
      <SidesSwitch g={g} />
      {g.sides === 'teams' && <GoalSwitch g={g} />}
      <div className="pl-15.5">{about}</div>
    </div>
    <hr className="m-0 w-full border-0 border-t border-line" />
    <ArenaOptions g={g} />
  </>
);

/** A duel, everyone for themselves, two teams, or one with a mission. */
const SidesSwitch = ({ g }: GameProps) => (
  <SwitchRow id="sides" label="Sides">
    {(['duel', ...MELEE_SIDES] as const).map((sides) => (
      <SwitchButton
        key={sides}
        data-sides={sides}
        pressed={g.sides === sides}
        disabled={!g.mayPickMode}
        onClick={() => g.pickSides(sides)}
      >
        {SIDES_NAMES[sides]}
      </SwitchButton>
    ))}
  </SwitchRow>
);

/** What two teams fight about. */
const GoalSwitch = ({ g }: GameProps) => (
  <SwitchRow id="goal" label="Goal">
    {goalKinds(g.config.missions).map((kind) => (
      <SwitchButton
        key={kind}
        data-goal={kind}
        pressed={g.seating.goal.kind === kind}
        disabled={!g.mayPickMode}
        onClick={() => g.seating.setGoal({ kind })}
      >
        {goalName(g.config.missions, kind)}
      </SwitchButton>
    ))}
  </SwitchRow>
);

/** What is picked of them, in the few words there is room for on the tab: the sides, and what is out of the ordinary. */
export const pickedSides = (g: Game): string =>
  [SIDES_NAMES[g.sides], g.seating.hasGoal && goalName(g.config.missions, g.seating.goal.kind), arenaWord(g)]
    .filter(Boolean)
    .join(' · ');

/** What to call whoever has seat i, in the menu. */
const seatName = (g: Game, i: PlayerNumber): string =>
  g.online ? g.online.nameOf(i) : `${g.seating.crowd[i].human ? 'Player' : 'Computer'} ${i + 1}`;

/** The line round a team's ships, small: a circle, or a diamond on its corner. */
const TeamMark = ({ side }: { side: Side }) => (
  <i
    aria-hidden="true"
    className={cx(
      'inline-block border-2 border-(--pc)',
      side === ORANGE_TEAM ? 'size-3 rotate-45' : 'size-3.5 rounded-full',
    )}
  />
);

/** What to call a team, in the menu. */
function teamName(g: Game, side: Side): string {
  if (!g.seating.inMission) return TEAM_NAMES[side];
  return g.spectating ? 'The team' : 'Your team';
}

const ChipButton = ({
  label,
  className,
  children,
  ...props
}: {
  label: string;
  className: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  // (As SEAT_TAP: half the gap between two chips to each side, so that no touch is another's.)
  <Button
    className={cx(
      'px-2 py-0.5 text-xs phone:px-1.5 phone:py-0 phone:text-2xs phone:relative phone:after:absolute phone:after:-inset-x-0.5 phone:after:-inset-y-2',
      className,
    )}
    aria-label={label}
    title={label}
    {...props}
  >
    {children}
  </Button>
);

// ---------------------------------------------------------------- in the fight

/**
 * Whose boxes are on the left and on the right of the screen: whoever flies from it (`own`) first, two of them across from each other. A spectator has two on each side.
 * Partners in a team are under one another: your own on the left, the blue one for a spectator.
 */
export function sidesOfHud(g: Game, own: readonly ShipNumber[]): [ShipNumber[], ShipNumber[]] {
  const all = (g.world?.ships ?? []).flatMap((s, i) => (s.onCall ? [] : [shipNumber(i)]));
  if (g.world?.teamed) {
    const { sides } = g.world,
      left = sides[own[0]] ?? BLUE_TEAM,
      first = [...own, ...all.filter((i) => !own.includes(i))];
    return [first.filter((i) => sides[i] === left), first.filter((i) => sides[i] !== left)];
  }
  if (!own.length) return [all.slice(0, 2), all.slice(2)];
  return [[own[0]], [...own.slice(1), ...all.filter((i) => !own.includes(i))]];
}

/** How many ships a box shows as dots. */
const DOTS = 4;

/** The place in its player's fleet of the last ship that has flown. */
const flown = (g: Game, i: ShipNumber): number =>
  lastFlown((g.world?.ships ?? []).filter((s) => g.world!.fleets[s.player] === g.world!.fleets[i]));

/** What is said of the players here who have no ship left. */
const outText = (g: Game): string[] =>
  g.melee.out.map((i) => (i === g.you ? "You're out" : `${flyerInWords(g, i)} is out`));

/** What is said while the rest of a fight is worked out. */
const WORKING = 'Working out the rest of the fight…';
/** ...and all of it as one line, for a screen reader. */
export const outNews = (g: Game): string => (g.skipping ? WORKING : outText(g).join('. '));

/** Says who is out of the melee, and offers the result to whoever has nothing left to wait for. (Clear of the thumbs, and of the ships' boxes.) */
export function OutNote({ g }: GameProps) {
  const lines = outText(g);
  if (!lines.length && !g.skipping) return null;
  return (
    <div
      id="out-note"
      data-keep-clear
      className={cx(
        'absolute left-1/2 z-10 flex w-max -translate-x-1/2 flex-col items-center gap-1.5 rounded-md border border-line bg-space/80 px-3.5 py-2 text-center font-semibold phone:text-sm',
        g.touchUi ? 'bottom-34 phone:bottom-auto phone:top-14' : 'bottom-14',
        (g.toastText || g.netWaiting()) && 'phone:[display:none]' /* (those have its place) */,
      )}
    >
      {g.skipping ? (
        <span>{WORKING}</span>
      ) : (
        <>
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
          {g.melee.maySkip && (
            <KeyButton id="btn-skip-fight" g={g} act={g.melee.seeResult}>
              See the result
            </KeyButton>
          )}
        </>
      )}
    </div>
  );
}

/** A dot for each ship that player i has besides the one in the fight, or their team besides those: full while it is still to come. More than there is room for are a number. */
export function ShipsLeft({ g, i }: GameProps & { i: ShipNumber }) {
  const { world } = g;
  if (!world || keepsComing(g, world, i)) return null;
  const { left, most } = shipsInReserve(g, world, i);
  if (most <= 0) return null;
  return (
    <span
      className="ships-left flex flex-none gap-1"
      data-left={left}
      role="img"
      aria-label={counted(left, 'more ship')}
    >
      {most > DOTS ? (
        <span className="flex items-center gap-1 text-2xs leading-none font-bold text-(--pc)">
          <i className={cx('size-2 rounded-full border border-(--pc)', left ? 'bg-(--pc)' : 'opacity-60')} />
          {left}
        </span>
      ) : (
        Array.from({ length: most }, (_, k) => (
          <i
            key={k}
            className={cx('size-2 rounded-full border border-(--pc)', k < left ? 'bg-(--pc)' : 'opacity-60')}
          />
        ))
      )}
    </span>
  );
}

/** Whether player i is one of a mission's enemies who keep coming until time is up: more of them may be on their way than ever come. */
const keepsComing = (g: Game, world: World, i: number): boolean =>
  !!g.melee.mission && !!world.holdOut && world.sides[i] !== OURS;

/** How many ships player i, or their team, has still to come (`left`), and the most that there were. */
function shipsInReserve(g: Game, world: World, i: ShipNumber): { left: number; most: number } {
  const fleet = world.fleets[i] ?? [],
    fliesAgain = world.ships.some((s) => s.returns && world.fleets[s.player] === fleet),
    ships = fleet.length + (fliesAgain ? 1 : 0);
  return { left: ships - (1 + flown(g, i)), most: ships - partnersAtStart(world, i) };
}

/** How many players shared this one's ships as the fight began, they too: those who came to seats that were empty then don't count. */
function partnersAtStart({ teamed, sides, late }: World, i: number): number {
  return teamed ? Math.max(1, sides.filter((s, j) => s === sides[i] && !late[j]).length) : 1;
}

// ---------------------------------------------------------------- the result

function meleeResult(g: Game): Result | null {
  const { world, resultFacts: facts } = g;
  if (!world || world.winner === null || !facts) return null;
  if (g.melee.mission) return missionResult(g, world, facts);
  const [w] = world.winners();
  if (w === undefined) return { title: 'Mutual destruction', sub: 'The last ships took each other out.' };
  return world.teamed ? teamWon(g, world, facts, w) : playerWon(g, world, facts, w);
}

/** How a mission ended, and why. */
function missionResult(g: Game, world: World, facts: ResultFacts): Result {
  const mission = missionOf(g.config.missions, g.melee.mission),
    left = `${counted(shipsKept(facts, shipOf(PLAYER_1)), 'ship')} left.`;
  const watching = !g.playersHere().length,
    who = watching ? 'They' : 'You';
  if (isDone(world)) {
    const beaten = 'The enemies are beaten';
    const done: Record<MissionKind, string> = {
      flagship: 'The flagship is destroyed',
      monster: `${mission.name} is dead`,
      protect: 'The ship got away safely',
      holdOut: `${who} held out`,
      storm: `${who} rode out the storm`,
      convoy: facts.goalResult ?? beaten,
      tugOfWar: facts.goalResult ?? beaten,
      towJob: facts.goalResult ?? beaten,
      fight: beaten,
    };
    return { title: 'Mission complete!', color: g.colors[0], sub: `${done[kindOf(mission)]}, with ${left}` };
  }
  const lost = facts.wardLost ? 'The ship was destroyed' : facts.goalResult;
  return {
    title: 'Mission failed',
    color: g.config.game.render.teamColors.orange[0],
    sub: lost ? `${lost}. ${left}` : `${watching ? 'Their' : 'Your'} fleet is out of ships.`,
  };
}

/** How many ships player p, or their team, has left. */
const shipsKept = (facts: ResultFacts, p: ShipNumber): number => facts.isLost[p].filter((lost) => !lost).length;

/** The team of player w won. */
function teamWon(g: Game, world: World, facts: ResultFacts, w: ShipNumber): Result {
  const side = world.sides[w];
  return {
    title: g.you !== null && world.sides[g.you] === side ? 'Your team wins!' : `${TEAM_NAMES[side]} wins!`,
    color: g.colors[w],
    sub: (g.melee.goal && facts.goalResult) ?? `${counted(shipsKept(facts, w), 'ship')} left`,
  };
}

/** Player w won, alone. (Their last ship may have been lost in the same moment, with more to come.) */
function playerWon(g: Game, world: World, facts: ResultFacts, w: ShipNumber): Result {
  const crew = facts.crewLeft[w],
    left = shipsKept(facts, w),
    more = left > 1 ? ` and ${counted(left - 1, 'more ship')}` : '';
  return {
    title: w === g.you ? 'You win!' : `${flyerInWords(g, w)} wins!`,
    color: g.colors[w],
    sub: crew ? `${world.ships[w].cfg.name} with ${crew} crew${more} left` : `${counted(left, 'ship')} left`,
  };
}

interface HomeNotes {
  /** What to say of each ship of our team that came home, in the order of its fleet: null for one that is lost, or of which there is nothing to say. */
  homeNotes?: readonly (string | null)[];
}

/** Everyone's ships at the end of a melee, or both teams', the lost ones struck out. */
export function Fleets({ g, homeNotes }: GameProps & HomeNotes) {
  const { world, resultFacts: facts } = g;
  if (!g.flyers.crowd || !world || !facts) return null;
  return (
    <div className="fleets flex flex-wrap justify-center gap-3 phone:gap-2">
      {world.fleets.map(
        (_, p) =>
          (!world.teamed || world.placesInTeam[p] === 0) && (
            <FleetPanel
              key={p}
              g={g}
              world={world}
              facts={facts}
              p={shipNumber(p)}
              homeNotes={world.sides[p] === OURS ? homeNotes : undefined}
            />
          ),
      )}
    </div>
  );
}

/** The ships of player p, or of the team that they are the first of. */
function FleetPanel({
  g,
  world,
  facts,
  p,
  homeNotes,
}: GameProps & HomeNotes & { world: World; facts: ResultFacts; p: ShipNumber }) {
  const side = world.sides[p];
  return (
    <Panel color={g.colors[p]} className="side w-[220px] px-3 py-2 phone:w-[150px] phone:px-2 phone:py-1">
      <h3 className="m-0 mb-1 text-md wrap-anywhere text-(--pc) phone:text-xs">
        {world.teamed ? (
          <>
            <TeamMark side={side} /> {namesOfTeams(g)[side]}
          </>
        ) : (
          flyerName(g, p, 'long')
        )}
      </h3>
      {world.teamed && (
        <p className="m-0 mb-1 text-xs wrap-anywhere opacity-75 phone:text-2xs">{listed(partnersIn(g, world, side))}</p>
      )}
      <ol className="m-0 list-none p-0 text-sm leading-[1.6] phone:text-2xs">
        {world.fleets[p].map(
          (ship, k) =>
            couldCome(g, world, p, k) && (
              <FleetShip key={k} ship={ship} lost={facts.isLost[p][k]} note={homeNotes?.[k]} />
            ),
        )}
        {world.ships.flatMap((s, i) =>
          world.seats[i].joins && s.side === side
            ? world.fleets[i]
                .slice(0, flown(g, shipNumber(i)) + 1)
                .map((ship, k) => (
                  <FleetShip
                    key={`joined ${i} ${k}`}
                    ship={ship}
                    lost={facts.isLost[i][k]}
                    by={flyerName(g, shipNumber(i), 'long')}
                  />
                ))
            : [],
        )}
      </ol>
    </Panel>
  );
}

/** What to call both teams once a fight is over. */
function namesOfTeams(g: Game): readonly string[] {
  if (g.campaign.run) return ['Your fleet', g.campaign.foes];
  if (g.melee.mission) return [g.playersHere().length ? 'Your team' : 'The team', 'Enemies'];
  return TEAM_NAMES;
}

/** Did ship k of player p come into the fight, or could it have? (More of a mission's enemies may be on their way than ever come.) */
const couldCome = (g: Game, world: World, p: ShipNumber, k: number): boolean =>
  !g.melee.mission || world.sides[p] === OURS || k <= flown(g, p);

/** Who fought on a side from the start, by name. */
const partnersIn = (g: Game, world: World, side: Side): string[] =>
  world.sides.flatMap((s, i) => (s === side && !world.ships[i].onCall ? [flyerName(g, shipNumber(i), 'long')] : []));

/** `by`: whose it is, if they came to help a team. */
const FleetShip = ({
  ship,
  lost,
  by,
  note,
}: {
  ship: ShipConfig;
  lost: boolean;
  by?: string;
  note?: string | null;
}) => (
  <li data-tip-ship={ship.id} className={cx('cursor-help', lost && 'lost line-through opacity-40')}>
    {ship.name}
    {by && ` (${by})`}
    {note && (
      <>
        {' '}
        <span className="whitespace-nowrap text-crew">{note}</span>
      </>
    )}
  </li>
);

/** After a melee: whom the next one waits for. */
export function rematchCrowdNote(g: Game): string {
  const o = g.online;
  if (!o) return '';
  const { crowd } = g.seating,
    called = (i: PlayerNumber) => o.nameOf(i);
  if (o.watching) return 'Waiting for the players to start the next match...';
  if (crowd.length < g.seating.leastSeats) return 'Everyone else has left.';
  if (!o.sameAgain) return 'The players or their teams have changed for the next match.';
  const others = crowd.map((_, i) => playerNumber(i)).filter((i) => i !== o.me && crowd[i].human);
  if (crowd[o.me]?.ready)
    return `Waiting for ${listed(others.filter((i) => !crowd[i].ready).map(called)) || 'the host'}...`;
  const keen = others.filter((i) => crowd[i].ready);
  return keen.length ? `${listed(keen.map(called))} want${keen.length === 1 ? 's' : ''} a rematch.` : '';
}

// ---------------------------------------------------------------- the menu's columns

/** A column for each player or team, and the seats that are still free. */
const columns = (g: Game) => [
  ...(g.seating.inTeams
    ? g.seating.fleets.map((_, side) => <SideColumn key={side} g={g} side={sideNumber(side)} />)
    : g.picks.map((_, i) => <SeatColumn key={i} g={g} i={playerNumber(i)} />)),
  ...(g.seating.inMission ? [<MissionColumn key="mission" g={g} />] : []),
  <FreeSeats key="open" g={g} />,
];

/** One team of a melee: who is in it, and the ships they take turns to fly. */
function SideColumn({ g, side }: GameProps & { side: Side }) {
  const here = g.seating.crowd.flatMap((p, i) => (p.side === side ? [playerNumber(i)] : [])),
    byKeys = g.touchUi ? [] : here.filter((i) => (g.online ? i === g.online.me : g.seating.crowd[i].human));
  return (
    <Panel
      color={g.config.game.render.teamColors[TEAMS[side]][0]}
      data-side={side}
      role="group"
      aria-labelledby={`team-name-${side}`}
      className="team-side flex w-[480px] min-w-[270px] flex-1 flex-col px-3.5 py-3 phone:min-w-[220px] phone:px-2 phone:py-1.5"
    >
      <div className="mb-2 flex shrink-0 flex-col gap-1.5 phone:mb-1 phone:gap-1">
        <h2 className="m-0 flex items-center gap-2 text-lg text-(--pc) phone:text-sm">
          <TeamMark side={side} />
          <span id={`team-name-${side}`}>{teamName(g, side)}</span>
          {g.seating.hasGoal && hasAttackers(g.config.missions, g.seating.goal.kind) && <TeamRole g={g} side={side} />}
        </h2>
        <Pilots g={g} side={side} />
        {!g.online &&
          byKeys.map((i) => (
            <p key={i} className="keys m-0 text-xs opacity-75">
              {byKeys.length > 1 && `Player ${i + 1}: `}
              <PickerKeys g={g} i={i} at={g.seating.teamRow(g.seating.crowd[i]) ? 'melee' : 'budget'} />
            </p>
          ))}
      </div>
      <TeamPick
        g={g}
        fleet={g.seating.fleets[side]}
        rows={byKeys.map((i) => g.seating.teamRow(g.seating.crowd[i]))}
        budgets={g.seating.mayBudget}
        draws={g.seating.mayRoll(side)}
        keeps={g.seating.mayKeepIn(side)}
        onStep={(dir) => g.seating.stepSideBudget(side, dir)}
        onDraw={() => g.seating.rerollSide(side)}
        onKeep={(at) => g.seating.toggleKeepIn(side, at)}
        label={(at) =>
          here[at] === undefined ? (
            <span className="opacity-60">Next {at - here.length + 1}</span>
          ) : (
            <StartsIn g={g} i={here[at]} />
          )
        }
      />
    </Panel>
  );
}

/** What a team does about the convoy or the wrecks, and, once for both, to have it the other way round. */
const TeamRole = ({ g, side }: GameProps & { side: Side }) => (
  <span className="role ml-auto flex items-center gap-2 text-sm text-gold phone:gap-1 phone:text-xs">
    {g.seating.goal.attackers === side ? 'Attacks' : 'Defends'}
    {side === BLUE_TEAM && g.mayPickMode && (
      <ChipButton
        className="swap-roles phone:z-1 phone:after:-bottom-1.25" /* (a little over the areas of the pilots' chips below, which have more to spare) */
        label={`Let the ${TEAM_NAMES[otherSide(g.seating.goal.attackers)].toLowerCase()} attack`}
        onClick={() => g.seating.setGoal({ attackers: otherSide(g.seating.goal.attackers) })}
      >
        Swap
      </ChipButton>
    )}
  </span>
);

/** Who is in a team: each in the colour of their ship, with what may be changed about them. */
const Pilots = ({ g, side }: GameProps & { side: Side }) => (
  <ul className="pilots m-0 flex list-none flex-wrap gap-1.5 p-0 phone:gap-1">
    {g.seating.crowd.map(
      (pick, i) => pick.side === side && <PilotChip key={i} g={g} i={playerNumber(i)} side={side} />,
    )}
  </ul>
);

function PilotChip({ g, i, side }: PlayerProps & { side: Side }) {
  const pick = g.seating.crowd[i],
    you = i === g.online?.me;
  return (
    <li
      data-player={i}
      className={cx(
        'pilot flex min-h-8 items-center gap-1.5 rounded-full border border-(--pc) px-2.5 text-sm phone:min-h-6 phone:px-2 phone:text-2xs',
        pick.ready && 'bg-(--pc)/25',
      )}
      style={playerColor(g.colors[i])}
    >
      {you ? (
        <PlayerNameBox g={g} id="picker-name" className="h-6 w-28 min-w-0 py-0 phone:h-5 phone:w-20" />
      ) : (
        <span className="name max-w-36 truncate font-semibold phone:max-w-24">{seatName(g, i)}</span>
      )}
      {you && <span className="shrink-0 opacity-75">you</span>}
      {pick.away && <span className="opacity-75">away</span>}
      {pick.ready && <span className="ready font-extrabold text-(--pc)">READY</span>}
      {!pick.human && <PilotSkill g={g} i={i} />}
      {g.mayPick(i) && !g.seating.inMission && (
        <ChipButton
          className="switch disabled:opacity-35"
          disabled={!g.seating.maySwitchSide(i)}
          label={`Move ${seatName(g, i)} to the ${TEAM_NAMES[otherSide(side)].toLowerCase()}`}
          onClick={() => g.seating.switchSide(i)}
        >
          ⇄
        </ChipButton>
      )}
      {g.seating.mayRemoveSeat(i) && (
        <ChipButton
          className="remove phone:after:-right-2"
          label={`Remove ${seatName(g, i)}`}
          onClick={() => g.seating.removeSeat(i)}
        >
          ✕
        </ChipButton>
      )}
    </li>
  );
}

/** How well a computer flies. Whoever hosts makes it the next level with a press. */
function PilotSkill({ g, i }: PlayerProps) {
  const { skill } = g.seating.crowd[i],
    next = SKILLS[(SKILLS.indexOf(skill) + 1) % SKILLS.length];
  if (!g.decides) return <span className="opacity-75">{SKILL_NAMES[skill]}</span>;
  return (
    <ChipButton
      className="skill"
      label={`Skill of ${seatName(g, i)}: ${SKILL_NAMES[skill]}. Change it`}
      onClick={() => g.setSkill(i, next)}
    >
      {SKILL_NAMES[skill]}
    </ChipButton>
  );
}

/** Over the ship that whoever has seat i comes into the fight with. */
const StartsIn = ({ g, i }: PlayerProps) => (
  <span style={{ color: g.colors[i] }}>
    {g.online?.me === i ? (
      <>
        You<span className="phone:[display:none]"> start in</span>
      </>
    ) : (
      <>
        {seatName(g, i)}
        <span className="phone:[display:none]"> starts in</span>
      </>
    )}
  </span>
);

/** One player of a melee: who they are, what their team may cost and their ships. Your own is wider, as it has more to press. */
function SeatColumn({ g, i }: PlayerProps) {
  const pick = g.picks[i],
    mine = g.seating.mayKeep(i);
  return (
    <Panel
      color={g.colors[i]}
      data-player={i}
      role="group"
      aria-labelledby={`player-name-${i}`}
      className={cx(
        'player seat flex flex-col px-3 py-3 phone:px-2 phone:py-1.5',
        mine ? 'flex-[1.35] min-w-[230px] phone:min-w-[200px]' : 'flex-1 min-w-[190px] phone:min-w-[160px]',
        pick.ready && 'shadow-[0_0_24px_-6px_var(--pc)]',
      )}
    >
      <SeatHead
        g={g}
        i={i}
        skill={<SkillPicker g={g} i={i} hidden={false} bare />}
        keys={!g.touchUi && <PickerKeys g={g} i={i} at={g.seating.teamRow(pick) ? 'melee' : 'budget'} />}
      />
      <ReadyTag shown={!!pick.ready} />
      <OwnTeam g={g} i={i} />
    </Panel>
  );
}

/** Who has seat i, over their team, in two lines: the second is for your name (offline for what your `keys` do), or a computer's `skill`, which online only the host sets. */
function SeatHead({ g, i, skill, keys }: PlayerProps & { skill: ReactNode; keys: ReactNode }) {
  const pick = g.picks[i],
    o = g.online,
    mine = g.seating.mayKeep(i),
    host = g.decides,
    inOneLine = mine && !g.seating.mayRemoveSeat(i);
  return (
    // (Yours on a phone in one line, to leave the room to the ships, unless the ✕ takes the end of the first.)
    <div
      className={cx(
        'mb-2 flex shrink-0 flex-col gap-1 phone:mb-1',
        inOneLine && cx('phone:flex-row phone:items-center phone:gap-2', pick.ready && 'phone:pr-[84px]'),
      )}
    >
      <div className={cx('flex items-center gap-1.5', inOneLine && 'phone:contents')}>
        <h2
          id={`player-name-${i}`}
          className={cx(
            'm-0 flex h-6 min-w-0 flex-1 items-center text-lg whitespace-pre text-(--pc) phone:h-5 phone:text-sm',
            inOneLine && 'phone:flex-none',
            pick.ready && cx('pr-[84px]' /* the READY tag */, inOneLine && 'phone:pr-0'),
          )}
        >
          <span className="name truncate">{mine ? `Player ${i + 1}` : (o?.nameOf(i) ?? `Computer ${i + 1}`)}</span>
          {o && mine && !pick.ready && <span className="shrink-0"> (you)</span>}
          {pick.away && !mine && <span className="shrink-0 [display:none] phone:[display:inline]"> (away)</span>}
        </h2>
        <RemoveSeat g={g} i={i} />
      </div>
      <div
        className={cx(
          'flex items-center gap-1.5',
          mine && !o
            ? 'min-h-8.5 phone:min-h-6' /* (two lines, as the names of keys can be long) */
            : 'h-8.5 phone:h-6',
          mine ? inOneLine && 'phone:min-w-0 phone:flex-1' : (pick.human || !host) && 'phone:[display:none]',
        )}
      >
        <SeatRow g={g} i={i} skill={skill} keys={keys} />
      </div>
    </div>
  );
}

// On a phone what is drawn in a seat is about 20 px high: a finger may land this far round it, over what is above it and the gap under it.
const SEAT_TAP = 'phone:relative phone:after:absolute phone:after:-top-3 phone:after:-bottom-1';

/** In the upper right corner of a seat, as in the gauntlet. (On a phone no higher than the name, and over the areas of the skill's buttons below.) */
const RemoveSeat = ({ g, i }: PlayerProps) => {
  const who = g.picks[i].human ? 'player' : 'computer';
  return g.seating.mayRemoveSeat(i) ? (
    <Button
      className={cx(
        'remove px-2 py-0.5 text-xs phone:px-1 phone:text-2xs',
        SEAT_TAP,
        'phone:z-1 phone:-my-px phone:after:-left-0.5 phone:after:-right-2',
      )}
      aria-label={`Remove ${who} ${i + 1}`}
      title={`Remove this ${who}`}
      onClick={() => g.seating.removeSeat(i)}
    >
      ✕
    </Button>
  ) : null;
};

/** The second line: your name or keys, a computer's skill, or a note about someone else. */
function SeatRow({ g, i, skill, keys }: PlayerProps & { skill: ReactNode; keys: ReactNode }) {
  const pick = g.picks[i],
    sets = g.decides;
  if (g.seating.mayKeep(i))
    return g.online ? (
      <PlayerNameBox g={g} id="picker-name" className="h-full min-w-0 flex-1 py-0" />
    ) : (
      <p className="keys m-0 min-w-0 flex-1 text-xs opacity-75">{keys}</p>
    );
  if (sets && !pick.human) return skill;
  return <span className="seat-note truncate text-sm opacity-75 phone:text-xs">{seatNote(pick, i)}</span>;
}

/** What is said under the name of whoever has seat i, where there is nothing to press. */
function seatNote({ human, skill, away, ready }: PlayerPick, i: PlayerNumber): string {
  if (!human) return `Skill: ${SKILL_NAMES[skill]}`;
  if (away) return 'Switched away';
  if (ready) return '';
  return i === HOST ? 'Host, choosing' : 'Choosing';
}

/** What the team is to do, and how hard that is. */
function MissionColumn({ g }: GameProps) {
  const missions = pveMissions(g.config.missions),
    picked = missionOf(g.config.missions, g.seating.mission),
    may = g.mayPickMode,
    list = useRef<HTMLDivElement>(null);
  // (On a phone only two or three fit. The list alone moves, not the columns.)
  useLayoutEffect(() => {
    const box = list.current!,
      show = () => scrollToPicked(box);
    show();
    const resized = new ResizeObserver(show); // (a phone was turned)
    resized.observe(box);
    return () => resized.disconnect();
  }, [picked.id]);
  return (
    <Panel
      color={g.config.game.render.teamColors.orange[0]}
      id="mission"
      className="flex w-[480px] min-w-[270px] flex-1 flex-col px-3.5 py-3 phone:min-w-[250px] phone:px-2 phone:py-1.5"
    >
      <div className="mb-2 flex shrink-0 items-center gap-3 phone:mb-1">
        <h2 className="m-0 flex-1 text-lg text-(--pc) phone:text-sm">Mission</h2>
        <div
          role="group"
          aria-label="How hard the mission is"
          className="flex [--pc:var(--color-gold)] [&_button]:px-3 [&_button]:py-0.5 [&_button]:text-sm phone:[&_button]:px-2 phone:[&_button]:text-xs"
        >
          {SKILLS.map((level) => (
            <SwitchButton
              key={level}
              data-level={level}
              pressed={g.seating.mission.level === level}
              disabled={!may}
              onClick={() => g.seating.setMission({ level })}
            >
              {SKILL_NAMES[level]}
            </SwitchButton>
          ))}
        </div>
      </div>
      <div
        ref={list}
        role="group"
        aria-label="Mission"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [--pc:var(--color-gold)] phone:gap-1"
      >
        {missions.map(({ id, name, text }) => (
          <Button
            key={id}
            data-mission={id}
            aria-pressed={id === picked.id}
            disabled={!may}
            onClick={() => g.seating.setMission({ id })}
            className={cx(
              'shrink-0 bg-field px-3 py-1.5 text-left leading-snug font-normal phone:px-2 phone:py-1',
              id === picked.id
                ? 'border-gold shadow-[inset_4px_0_0_var(--color-gold)] disabled:opacity-100'
                : 'border-line',
            )}
          >
            <span className={cx('block font-bold phone:text-xs', id === picked.id && 'text-gold')}>{name}</span>
            <span className="block text-sm opacity-75 phone:text-2xs">{text}</span>
          </Button>
        ))}
      </div>
    </Panel>
  );
}

/** Move this list just as far as it takes to have what is picked in it in view. */
function scrollToPicked(list: HTMLElement): void {
  const all = list.getBoundingClientRect(),
    one = list.querySelector('[aria-pressed="true"]')!.getBoundingClientRect();
  list.scrollTop += Math.max(0, one.bottom - all.bottom) + Math.min(0, one.top - all.top);
}

/** The seats that nobody has: how to fill them. */
function FreeSeats({ g }: GameProps) {
  const o = g.online,
    free = MELEE_SEATS - g.seating.crowd.length;
  if (free <= 0) return null;
  const { link } = g.lobby;
  return (
    <OpenSeats
      className="min-w-[190px] flex-1 phone:min-w-[140px]"
      title={free === 1 ? '1 open seat' : `${free} open seats`}
      note={openSeatsNote(g)}
    >
      {o && !o.codeDead && (
        <div className="text-3xl font-black tracking-[4px] text-gold select-all phone:text-lg">{o.code}</div>
      )}
      {g.decides && (
        <>
          {!o && g.seating.maySeatPlayer2 && (
            <Button
              id="btn-add-player"
              className="phone:px-2 phone:py-1 phone:text-xs"
              onClick={() => g.seating.addSeat('player 2')}
            >
              Add player 2
            </Button>
          )}
          {o && link && !o.codeDead && (
            <Button
              id="btn-seat-link"
              className="phone:px-2 phone:py-1 phone:text-xs"
              onClick={() => void copyInvite(g, link)}
            >
              Copy link
            </Button>
          )}
          <Button
            id="btn-add-computer"
            className="phone:px-2 phone:py-1 phone:text-xs"
            onClick={() => g.seating.addSeat('computer')}
          >
            Add computer
          </Button>
        </>
      )}
    </OpenSeats>
  );
}

/** Who the seats that nobody has are for. */
function openSeatsNote(g: Game): string {
  if (g.online?.codeDead) return 'Your room code has stopped working: host again to let others in';
  if (g.online) return 'Friends can join with the room code';
  return g.seating.maySeatPlayer2 ? 'For computers, or someone at this keyboard' : 'For computers';
}

/** Copy the link into the room, or say what to send where the browser won't. */
async function copyInvite(g: Game, link: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(link);
    g.toast('Invite link copied.', 3000);
  } catch {
    g.toast(`Send your friends the room code: ${g.online?.code}`);
  }
}

const menuNews = (g: Game): Record<string, string> =>
  g.seating.inTeams
    ? Object.fromEntries([
        ...g.picks.flatMap((_, i) => [
          [`player ${i}`, pilotNews(g, playerNumber(i))],
          [`row ${i}`, rowNews(g, playerNumber(i))],
        ]),
        ...g.seating.fleets.map((_, side) => [`team ${side}`, teamNews(g, sideNumber(side))]),
        ...(g.seating.sides === 'teams' ? [['goal', goalNews(g)]] : []),
        ...(g.seating.inMission ? [['mission', missionNews(g)]] : []),
      ])
    : playersNews(g);

/** Player i in a melee between two teams, in a few words. */
function pilotNews(g: Game, i: PlayerNumber): string {
  const pick = g.picks[i],
    o = g.online,
    { inMission } = g.seating,
    theirs = !!o && (o.watching || i !== o.me);
  const facts = [
    pick.side !== undefined && !inMission && TEAM_NAMES[pick.side].toLowerCase(),
    pick.human && inMission && 'human', // (everyone there is on the same team, so a person has nothing else to say for themselves)
    !pick.human && `skill ${SKILL_NAMES[pick.skill]}`,
    theirs && pick.away && 'switched away',
    pick.ready && 'ready',
  ];
  return `${seatName(g, i)}: ${facts.filter(Boolean).join(', ')}.`;
}

/** A team's ships in a melee between two, in a few words. */
function teamNews(g: Game, side: Side): string {
  const fleet = g.seating.fleets[side],
    kept = g.seating.keptOf(fleet),
    ships = fleet.team.map((id, at) => `${g.shipById(id)?.name}${kept.includes(at) ? ' (kept)' : ''}`);
  return `${teamName(g, side)}: ${fleet.budget} points, ${ships.join(', ')}.`;
}

/** What two teams fight about, in a few words. */
function goalNews(g: Game): string {
  const { missions } = g.config,
    { kind, attackers } = g.seating.goal,
    who = hasAttackers(missions, kind) ? ` The ${TEAM_NAMES[attackers].toLowerCase()} attacks.` : '';
  return `Goal: ${goalName(missions, kind)}.${who}`;
}

/** The mission, in a few words. */
function missionNews(g: Game): string {
  const { mission } = g.seating;
  return `Mission: ${missionOf(g.config.missions, mission).name}, ${SKILL_NAMES[mission.level].toLowerCase()}.`;
}

/** What is said of each way to take sides. */
const INTRO: Record<Game['seating']['sides'], (g: Game) => string> = {
  free: () =>
    'Everyone for themselves, each with random ships that fit their budget. When one is lost, the next comes in through a gate. The last with ships left wins.',
  teams: (g) => goalIntro(g.config.missions, g.seating.goal),
  pve: () => 'Everyone on one team against a mission. Finish it before your fleet runs out of ships.',
};

export const MELEE_SCREENS: ModeScreens = {
  intro: (g) => INTRO[g.seating.sides](g),
  Options: MeleeOptions,
  picked: pickedSides,
  columns,
  columnsClass: 'max-[1435px]:gap-3 max-[900px]:overflow-x-auto', // (four don't fit a small phone or window)
  menuNews,
  tapHint: () => TEAM_TAP_HINT,
  result: meleeResult,
  Score: TallyLine,
  scoreNews: tallyNews,
  Sides: Fleets,
  again: (g) => (g.melee.mission ? 'Try it again' : 'Rematch with the same teams'),
  back: (g) => (g.melee.mission ? 'Change mission' : 'Change teams'),
};
