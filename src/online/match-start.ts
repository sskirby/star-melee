// How a match online starts: what the host makes of everyone's picks (newStart), and everyone in their seats, on every screen
// (OnlineSession.beginMatch).

import { RANDOM_SHIP } from '../config/reserved-ids.ts';
import type { DayRun } from '../leaderboard/day.ts';
import { NO_TALLY, type Tally, forThese } from '../match/tally.ts';
import { LAST_TEAM } from '../melee/goals.ts';
import { sidesOf } from '../melee/melee-seating.ts';
import { clearReady } from '../melee/player-pick.ts';
import type { OnlineSession } from './online.ts';
import { matchMode } from './online-game.ts';
import { playerIds, seatNames } from '../sim/world/seats.ts';
import { TEAMS, OURS, type Side, starters } from '../sim/world/sides.ts';
import type { StartInfo } from './protocol.ts';
import { pickTuning } from './received-checks.ts';

/** Host: a match of what everyone has picked. */
export function newStart(session: OnlineSession): StartInfo {
  const g = session.game,
    { net, campaign, game } = g.config,
    { inTeams, inMission, crowd, fleets, mission, goal } = g.seating,
    { timestep } = game.physics,
    sides = inTeams ? crowd.map((p) => p.side!) : undefined,
    daily = g.coop.today ? g.coop.daily.run : null;
  return {
    seed: crypto.getRandomValues(new Uint32Array(1))[0],
    mode: matchMode(g),
    ships: shipsToStart(session, sides, daily),
    teams: session.melee && (sides ? fleets.map((f) => f.team) : crowd.map((p) => p.team)),
    arena: g.arena,
    delayTicks: session.fight.guestDelay(),
    tune: pickTuning(net),
    hashEvery: Math.max(1, withinStart(Math.round(net.hashCheckSeconds / timestep))),
    countdown: withinStart(Math.floor(campaign.countdown / timestep)),
    ...(session.melee && { pilots: session.melee.pilotInfo }),
    ...(sides && (inMission ? { mission } : { sides, goal })),
    ...(g.mode === 'gauntlet' && { at: Date.now() }),
    ...(daily && { daily }),
  };
}

/** So many ticks, within what the guest accepts (checkStart), or it would ignore the start and leave us waiting. */
const withinStart = (ticks: number): number => Math.min(Number.MAX_SAFE_INTEGER, ticks);

/** Host: the ship that each player of the next match starts with. `sides`: of a melee between teams. `daily`: today's run, if it is that. */
function shipsToStart(session: OnlineSession, sides: Side[] | undefined, daily: DayRun | null): string[] {
  const g = session.game,
    { fleets, crowd } = g.seating;
  if (sides)
    return starters(
      fleets.map((f) => f.team),
      sides,
    );
  if (session.melee) return crowd.map((p) => p.team[0]);
  return daily ? [daily.ship, daily.partner!] : g.resolveShips(); // the host draws Random picks for both
}

/** Both of a match for two are people, in the ships that it begins with. */
export function seatPair(session: OnlineSession, { ships, daily }: StartInfo): void {
  const { picks } = session.game;
  ships.forEach((id, i) => {
    if (picks[i].ship !== RANDOM_SHIP && !daily) picks[i].ship = id; // (nobody picked the day's)
    picks[i].human = true;
  });
  clearReady(picks);
}

/** ...a melee: every player's whole team in one fight, ship after ship. `again`: we have been in it before. */
export function beginMelee(session: OnlineSession, start: StartInfo, again: boolean, tally: Tally): void {
  const g = session.game,
    { teams, mission, goal } = start,
    sides = mission ? start.pilots!.map(() => OURS) : start.sides;
  g.mode = 'melee';
  g.enter(g.melee);
  g.seating.sides = sidesOf({ hasMission: !!mission, twoTeams: !!sides });
  if (mission) g.seating.mission = mission;
  else if (sides) g.seating.goal = goal ?? LAST_TEAM;
  seatPilots(session, start, sides);
  session.hostsPicker.nextView = null;
  const match = session.nextMatch(start, { results: [], samePlayers: false });
  session.names = seatNames(g.seating.crowd);
  match.terms = session.termsNow();
  if (!again) g.trackMatch();
  g.melee.newFight(
    teams!,
    session.names.map((name, i) => ({ human: true, computer: !g.seating.crowd[i].human, name })),
    { sides, goal, mission, crowd: g.seating.crowd, seed: start.seed },
  );
  if (!mission) g.tally = meleeTally(session, tally, again);
  match.tallyBefore = mission ? NO_TALLY : g.tally; // (a mission has none, and leaves it as it was)
  session.fight.begin(again);
}

/** Everyone is in the seat, and with the team, that this melee begins with. `sides`: of one between teams. */
function seatPilots(session: OnlineSession, { teams, pilots }: StartInfo, sides: Side[] | undefined): void {
  const { seating } = session.game;
  seating.crowd = pilots!.map((pilot, i) => ({
    ...(seating.crowd[i] ?? seating.newcomer('human')),
    ...pilot,
    ...(sides ? { side: sides[i] } : { team: teams![i].slice() }),
    ready: false,
    lost: false,
  }));
  if (sides)
    seating.fleets = teams!.map((team, side) => ({
      ...(seating.fleets[side] ?? { budget: 0, extra: 0 }),
      team: team.slice(),
    }));
}

/** The running score that a melee begins with. The host knows whether they are the same as in the last one, and tells the others. */
function meleeTally(session: OnlineSession, tally: Tally, again: boolean): Tally {
  if (!session.melee) return tally;
  const who = session.game.melee.contenders()!;
  return again ? { ...tally, who } : forThese(tally, who);
}

/** Whom a match is between, for its running score (GameMode.contenders), as far as every screen knows: in a melee the host tells them more surely apart. A mission has none. */
export function contendersOf({ mode, ships, sides, mission }: StartInfo): string[] {
  if (mode !== 'melee') return playerIds(ships.map(() => ({ human: true })));
  if (mission) return [];
  return sides ? [...TEAMS] : ships.map((_, i) => `seat ${i}`);
}
