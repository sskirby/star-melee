// Who sits down for a melee on the menu, at this keyboard or online: the players and computers, who is on which side, what the sides fight
// about, and the ships that each player or team brings, for what they may cost. MatchFlow has it as `seating`; the other modes' picks are its `pair`.
// Online the host's word goes on all that is shared: a guest's page asks for a change to it (OnlineSession.askMode, askFleet) and shows what it is told.
// How the fight starts from it: src/match/modes/melee.ts, and online src/online/online.ts (maybeStart, beginMatch). The menu's columns: src/melee/ui/melee-ui.tsx. How fleets are rolled and priced: src/melee/fleets.ts.

import { clearReady } from './player-pick.ts';
import {
  rollFleet,
  fitFleets,
  keptOf,
  sideBudget,
  sideSizes,
  takeSides,
  toggleKept,
  usualBudget,
  type Fleet,
  type SideFleet,
} from './fleets.ts';
import { checkGoal, goalKinds, LAST_TEAM, type GoalChoice } from './goals.ts';
import type { PlayerPick } from './player-pick.ts';
import { checkMission, missionOf, type MissionChoice } from '../fight-setup/missions.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, OURS, type Side, sideNumber, TEAMS } from '../sim/world/sides.ts';
import { teamFits } from '../fight-setup/teams.ts';
import type { Config, PlayerKeys, ShipConfig } from '../config/types.ts';
import type { Mode } from '../config/modes.ts';
import type { Keyboard } from '../settings/input.ts';
import { HOST, PLAYER_1, PLAYER_2, type PlayerNumber, playerNumber } from '../config/players.ts';

/** The most players of a melee. */
export const MELEE_SEATS = 4;
/** ...and the fewest that a melee offline is set up for. */
const LEAST_SEATS = 2;

/** Who fights whom in a melee: everyone for themselves, two teams, or one team with a mission (src/fight-setup/missions.ts). */
export const MELEE_SIDES = ['free', 'teams', 'pve'] as const;
export type MeleeSides = (typeof MELEE_SIDES)[number];

/** Who fights whom in a melee that was remembered, or that a host sent. */
export function sidesOf({ hasMission, twoTeams }: { hasMission: boolean; twoTeams: boolean }): MeleeSides {
  if (hasMission) return 'pve';
  return twoTeams ? 'teams' : 'free';
}

/** What is remembered of one seat of a melee. */
export type SeatChoice = Pick<PlayerPick, 'human' | 'skill' | 'budget' | 'side'>;

/** What a browser remembers of its melees between visits. */
export interface MeleeChoices {
  /** A melee is between two teams, and how much more each side may spend than usual. */
  twoTeams?: boolean;
  /** ...or one, with a mission, and which one was picked last. (Whether there is such a mission is for MeleeSeating to say.) */
  pve?: boolean;
  mission?: MissionChoice;
  /** What two teams fight about, if it isn't to be the last one flying. */
  goal?: GoalChoice;
  extras?: number[];
  /** The seats, once they were changed. */
  crowd?: Partial<SeatChoice>[];
}

/** The online game that a melee may be set up in. What each of these is: OnlineSession (src/online/online.ts). */
export interface SeatingRoom {
  readonly me: PlayerNumber;
  readonly isHost: boolean;
  readonly watching: boolean;
  readonly melee: { addComputer(): void; removeComputer(i: number): void } | null;
  askMode(mode: Mode, melee?: { sides?: MeleeSides; mission?: MissionChoice; goal?: GoalChoice }): void;
  askFleet(what: 'draw' | 'keep' | 'switch', at?: number, on?: boolean): void;
  syncView(): void;
}

/** The menu that a melee is set up on. What each of these is: MatchFlow (src/match/match-flow.ts). */
export interface SeatingMenu {
  readonly config: Config;
  readonly mode: Mode;
  readonly online: SeatingRoom | null;
  readonly picks: PlayerPick[];
  readonly localChoices: MeleeChoices;
  readonly keys: Pick<Keyboard, 'consume' | 'consumeRepeating'>;
  readonly touchOnly: boolean;
  firstChoice(i: PlayerNumber): Omit<PlayerPick, 'team' | 'filter'>;
  shipById(id: string): ShipConfig | undefined;
  mayPick(i: PlayerNumber): boolean;
  readonly mayPickMode: boolean;
  pickChanged(pick: PlayerPick): void;
  rememberChoices(): void;
  render(): void;
}

export class MeleeSeating {
  private readonly game: SeatingMenu;
  /**
   * The players of a melee. Online the host first, and nobody but whoever is in the room: the host's word, but for our own (HostsPicker.show).
   * Else player 1, perhaps player 2, each with their own keys, and the computers after them (sitDown): nobody until a melee is picked.
   */
  crowd: PlayerPick[] = [];
  /** Who fights whom in a melee. */
  sides: MeleeSides = 'free';
  /** The mission that was picked, though it may be gone from this config: null if none ever was. */
  private pickedMission: MissionChoice | null = null;
  /** What was picked for two teams to fight about, though its mission may be gone from this config. Whoever has other `sides` keeps it for when there are two again. */
  private pickedGoal: GoalChoice = LAST_TEAM;
  /** Each team's ships in one, by side: the first are those its players start in, and whoever loses a ship flies the next. None before there are teams. Online the host's word. */
  fleets: SideFleet[] = [];
  /** The fleets that two teams last had, and those of a team with a mission: a look at the other changes neither. */
  private lastFleets: Partial<Record<MeleeSides, SideFleet[]>> = {};
  /** The seats and fleets of this keyboard's melee, while online play has others. */
  private seatsHere: { crowd: PlayerPick[]; fleets: SideFleet[]; lastFleets: MeleeSeating['lastFleets'] } = {
    crowd: [],
    fleets: [],
    lastFleets: {},
  };

  constructor(game: SeatingMenu) {
    this.game = game;
  }

  /** The room that we are in as a guest: what is shared there is its host's to change, so we ask. */
  private get hostToAsk(): SeatingRoom | null {
    const { online } = this.game;
    return online && !online.isHost ? online : null;
  }

  // ---------------------------------------------------------------- what is kept, and put back

  /** What this browser remembers of it for the next visit. */
  get toRemember(): MeleeChoices {
    const { crowd, sides, pickedGoal: goal } = this,
      { crowd: before, extras: handicaps } = this.game.localChoices;
    const seats = crowd.length
      ? crowd.map((p) => {
          const { human, skill, chosen } = p,
            side = sides === 'pve' ? p.sideBefore : p.side;
          return { human, skill, ...(chosen !== undefined && { budget: chosen }), ...(side !== undefined && { side }) };
        })
      : before;
    // (What a team with a mission has besides is no handicap of the blue one.)
    const teams = sides === 'teams' ? this.fleets : this.lastFleets.teams,
      extras = teams?.length ? teams.map((f) => f.extra) : handicaps;
    return {
      ...(sides === 'teams' && { twoTeams: true }),
      ...(sides === 'pve' && { pve: true }),
      ...(this.pickedMission && { mission: this.pickedMission }),
      ...((goal.kind !== 'last' || goal.attackers !== LAST_TEAM.attackers) && { goal }),
      ...(extras?.some(Boolean) && { extras }),
      ...(seats && { crowd: seats }),
    };
  }

  /** Put it back to what is remembered, once the menu's mode is. */
  restore({ twoTeams = false, pve = false, mission, goal = LAST_TEAM }: MeleeChoices): void {
    this.sides = sidesOf({ hasMission: pve, twoTeams });
    this.pickedMission = mission ?? null;
    this.goal = goal;
    if (this.game.mode === 'melee' && !this.crowd.length) this.sitDown();
    this.crowd.forEach((p) => this.refit(p, p.chosen ?? this.usualBudget)); // (they may be from before other tweaks)
    this.settleTeams();
  }

  /** The menu is on a melee from now on. (A guest's page has its seats and teams from the host.) */
  open(): void {
    if (!this.game.online && !this.crowd.length) this.sitDown();
    this.settleTeams();
  }

  /** Other rules or ships are in use: whatever doesn't fit them is rolled again. */
  configChanged(): void {
    const { online } = this.game;
    for (const p of this.crowd) this.refit(p, online ? p.budget : (p.chosen ?? this.usualBudget));
    this.settleTeams();
    if (this.hostToAsk) for (const f of this.fleets) if (!f.team.every((id) => this.game.shipById(id))) f.team = []; // (until the host says)
  }

  /** Playing online begins, as player `me`: the seats are the room's from now on. Those of this keyboard are kept for `bringBack`, unless it is another room after one. */
  goOnline(me: PlayerNumber): void {
    if (!this.game.online) this.seatsHere = { crowd: this.crowd, fleets: this.fleets, lastFleets: this.lastFleets };
    this.lastFleets = {};
    this.crowd = [];
    this.fleets = [];
    if (me !== HOST) this.sides = 'free'; // (the host says)
  }

  /** ...and is over. */
  bringBack(): void {
    ({ crowd: this.crowd, fleets: this.fleets, lastFleets: this.lastFleets } = this.seatsHere);
  }

  // ---------------------------------------------------------------- sides, and what they fight about

  /** What is on the menu is a melee whose players share a team's ships: two teams of them, or one with a mission. */
  get inTeams(): boolean {
    return this.game.mode === 'melee' && this.sides !== 'free';
  }

  /** ...one with a mission. */
  get inMission(): boolean {
    return this.game.mode === 'melee' && this.sides === 'pve';
  }

  /** ...one between two teams with something else to do than to be the last one flying. */
  get hasGoal(): boolean {
    return this.game.mode === 'melee' && this.sides === 'teams' && this.goal.kind !== 'last';
  }

  /** The ships that player i brings to the next match, with their partners if they have any. */
  fleetOf(i: PlayerNumber): Fleet {
    const pick = this.game.picks[i];
    return (this.inTeams && this.fleets[pick.side!]) || pick;
  }

  /** In a melee: everyone for themselves, two teams, or one with a mission. Online any player may say so, but only the host changes it. */
  setSides(sides: MeleeSides): void {
    if (this.game.mode !== 'melee' || !this.game.mayPickMode || sides === this.sides) return;
    if (this.hostToAsk) {
      this.hostToAsk.askMode('melee', { sides });
      return;
    }
    this.swapPlaces(sides);
    this.swapFleets(sides);
    this.sides = sides;
    while (!this.game.online && this.crowd.length < this.leastSeats) this.crowd.push(this.newcomer('computer'));
    this.unready();
    this.settleTeams();
    this.fleetsChanged();
  }

  /** Everyone is on one side in a mission, which says nothing of who wants to fight whom: after it they are back where they were. */
  private swapPlaces(next: MeleeSides): void {
    for (const p of this.crowd) {
      if (this.inMission) p.side = p.sideBefore;
      else if (next === 'pve' && p.side !== undefined) p.sideBefore = p.side;
    }
  }

  /** Put the fleets of these sides away, and take out those that the next ones last had. */
  private swapFleets(next: MeleeSides): void {
    if (this.inTeams) this.lastFleets[this.sides] = this.fleets;
    if (next !== 'free') this.fleets = this.lastFleets[next] ?? [];
  }

  /** Pick a mission, or how hard it is. As with the sides, any player may. */
  setMission(change: Partial<MissionChoice>): void {
    const before = this.mission,
      mission = checkMission(this.game.config.missions, { ...before, ...change });
    if (!mission || !this.inMission || !this.game.mayPickMode) return;
    if (mission.id === before.id && mission.level === before.level) return;
    if (this.hostToAsk) {
      this.hostToAsk.askMode('melee', { mission });
      return;
    }
    this.mission = mission;
    this.unready();
    this.fleetsChanged();
  }

  /** Pick what two teams fight about, or which team attacks. As with the sides, any player may. */
  setGoal(change: Partial<GoalChoice>): void {
    const before = this.goal,
      goal = checkGoal({ ...before, ...change });
    if (!goal || this.game.mode !== 'melee' || this.sides !== 'teams' || !this.game.mayPickMode) return;
    if (goal.kind === before.kind && goal.attackers === before.attackers) return;
    if (this.hostToAsk) {
      this.hostToAsk.askMode('melee', { goal });
      return;
    }
    this.goal = goal;
    this.unready();
    this.fleetsChanged();
  }

  /** What two teams fight about: the last one flying, if what was picked is gone. */
  get goal(): GoalChoice {
    const { pickedGoal } = this;
    return goalKinds(this.game.config.missions).includes(pickedGoal.kind)
      ? pickedGoal
      : { ...pickedGoal, kind: 'last' };
  }
  set goal(goal: GoalChoice) {
    this.pickedGoal = goal;
  }

  /** What a team that is up against no players has to do (`sides` 'pve'): the first mission there is, until one is picked. */
  get mission(): MissionChoice {
    return {
      id: missionOf(this.game.config.missions, this.pickedMission).id,
      level: this.pickedMission?.level ?? 'normal',
    };
  }
  set mission(mission: MissionChoice) {
    this.pickedMission = mission;
  }

  /** How many it takes for the melee on the menu: a mission can be flown alone. */
  get leastSeats(): number {
    return this.inMission ? 1 : LEAST_SEATS;
  }

  // ---------------------------------------------------------------- what this browser may change

  /** Whether it is this browser's to say which of player i's ships stay when they roll a new team (as MatchFlow.mayPick): that is only for a player, not for the computers of a melee. */
  mayKeep(i: PlayerNumber): boolean {
    return this.game.online ? i === this.game.online.me : this.game.picks[i].human;
  }

  /** ...and what the teams may cost: the host decides it for everyone. */
  get mayBudget(): boolean {
    return !this.hostToAsk;
  }

  /** Whether this side's ships are this browser's to roll: online its own side's, and the host's also those of a team of computers... */
  mayRoll(side: Side): boolean {
    const o = this.game.online;
    return !o || (!o.watching && (this.crowd[o.me]?.side === side || (o.isHost && !this.hasPeople(side))));
  }

  /** ...or to keep: only for people, as with a computer's in a melee without teams. */
  mayKeepIn(side: Side): boolean {
    return this.mayRoll(side) && this.hasPeople(side);
  }

  private hasPeople(side: Side): boolean {
    return this.crowd.some((p) => p.human && p.side === side);
  }

  /** Whether player i's side is this browser's to change, as mayPick, and there is someone left for the team they would leave. */
  maySwitchSide(i: PlayerNumber): boolean {
    return this.game.mayPick(i) && !this.inMission && sideSizes(this.crowd)[this.crowd[i].side!] > 1;
  }

  // ---------------------------------------------------------------- budgets

  stepBudget(i: PlayerNumber, dir: number): void {
    if (!this.mayBudget) return;
    if (this.changeBudget(this.game.picks[i], dir)) this.game.pickChanged(this.game.picks[i]);
  }

  /** Whether there was room for a step: at the limit nothing changes. */
  private changeBudget(pick: PlayerPick, dir: number): boolean {
    const b = this.withinBudgets(pick.budget + dir * this.game.config.teams.budgetStep);
    if (b === pick.budget) return false;
    pick.budget = b;
    pick.chosen = b === this.usualBudget ? undefined : b;
    this.rerollPick(pick);
    return true;
  }

  /** As everywhere else, the least wins if tweaks put it above the most. */
  withinBudgets(budget: number): number {
    const { minBudget, maxBudget } = this.game.config.teams;
    return Math.max(minBudget, Math.min(maxBudget, budget));
  }

  /** What a player's team may cost who hasn't chosen. */
  private get usualBudget(): number {
    return this.withinBudgets(this.game.config.teams.defaultBudget);
  }

  /** A team's own budget: what it has more or less than the usual one stays as players come and go. */
  stepSideBudget(side: Side, dir: number): void {
    const {
        crowd,
        game: {
          config: { teams },
        },
      } = this,
      fleet = this.fleets[side];
    if (!this.inTeams || !this.mayBudget) return;
    const usual = usualBudget(crowd, teams),
      budget = sideBudget(crowd, side, fleet.budget + dir * teams.budgetStep - usual, teams);
    if (budget === fleet.budget) return;
    fleet.extra = budget === sideBudget(crowd, side, 0, teams) ? 0 : budget - usual;
    this.settleTeams();
    this.fleetsChanged();
  }

  // ---------------------------------------------------------------- a team's ships

  /** Roll new ships for a team, around those that are kept. Online its players ask the host for it. */
  rerollSide(side: Side): void {
    if (!this.inTeams || !this.mayRoll(side)) return;
    if (this.hostToAsk) {
      this.hostToAsk.askFleet('draw');
      return;
    }
    this.rollSide(side);
  }

  /** Keep the ship at this place of a team's list, or let go of it again. */
  toggleKeepIn(side: Side, at: number): void {
    if (!this.inTeams || !this.mayKeepIn(side) || !(at in this.fleets[side].team)) return;
    if (this.hostToAsk) {
      this.hostToAsk.askFleet('keep', at, !this.keptOf(this.fleets[side]).includes(at));
      return;
    }
    this.keepInSide(side, at);
  }

  /** Player i goes over to the other team. */
  switchSide(i: PlayerNumber): void {
    if (!this.inTeams || !this.crowd[i] || !this.maySwitchSide(i)) return;
    if (this.hostToAsk) {
      this.hostToAsk.askFleet('switch');
      return;
    }
    this.changeSide(i);
  }

  /** What the three above do, here or for a guest who asked the host. */
  rollSide(side: Side): void {
    rollFleet(this.fleets[side], this.game.config.ships, this.game.config.teams, sideSizes(this.crowd)[side]);
    this.unready(side);
    this.fleetsChanged();
  }
  keepInSide(side: Side, at: number, keep?: boolean): void {
    toggleKept(this.fleets[side], at, keep);
    this.fleetsChanged();
  }
  changeSide(i: PlayerNumber): void {
    const pick = this.crowd[i];
    if (this.inMission || sideSizes(this.crowd)[pick.side!] < 2) return;
    pick.side = otherSide(pick.side!);
    this.settleTeams();
    this.unready();
    this.fleetsChanged();
  }

  /** What they fly, or against whom, has changed: those of this side, or all, have to say again that they are ready. */
  private unready(side?: Side): void {
    clearReady(side === undefined ? this.crowd : this.crowd.filter((p) => p.side === side));
  }

  /** Everyone in a melee of teams has a side, and each side ships that fit. The host's to say, and nobody's to change in a match. */
  settleTeams(): void {
    if (this.sides === 'free' || !this.crowd.length || this.hostToAsk) return;
    const { crowd } = this,
      { ships, teams } = this.game.config;
    if (this.sides === 'pve') for (const p of crowd) p.side = OURS;
    else takeSides(crowd, !this.game.online);
    this.fleets = fitFleets(this.fleetsToFit(), crowd, ships, teams);
    // (A team that only has computers left lets go of what was kept, as nothing shows it any more.)
    this.fleets.forEach((f, side) => {
      if (!this.hasPeople(sideNumber(side))) f.keep = undefined;
    });
    // (Compared with what they were told, not with a moment ago: whoever has left is gone by now.)
    if (this.terms() !== this.settledFor) this.unready();
    this.settledFor = this.terms();
  }
  private settledFor = '';

  /** The fleet that each side has, or for one without any an empty one, to be rolled: with the handicap that is remembered of this keyboard's teams. */
  private fleetsToFit(): SideFleet[] {
    const extras = (!this.game.online && this.sides === 'teams' && this.game.localChoices.extras) || [],
      had = TEAMS.map((_, side) => this.fleets[side] ?? { extra: extras[side] ?? 0, budget: NaN, team: [] });
    return this.sides === 'pve' ? had.slice(0, 1) : had;
  }

  /** Who fights whom, and in what. */
  private terms(): string {
    return JSON.stringify([this.teamTerms(BLUE_TEAM), this.fleets[ORANGE_TEAM]?.team]);
  }

  /** What a player of this side says yes to with a ready: who is on which side, what both may spend, their own team's ships, and their mission or goal. */
  teamTerms(side: Side): string {
    return JSON.stringify([
      this.crowd.map((p) => p.side),
      this.fleets.map((f) => Math.round(f.budget)),
      this.fleets[side]?.team,
      this.sides === 'pve' && this.mission,
      this.hasGoal && this.goal,
    ]);
  }

  /** The teams or their ships were changed: show it, everyone online too, and remember it. */
  private fleetsChanged(): void {
    this.settledFor = this.terms();
    this.game.online?.syncView();
    this.game.rememberChoices();
    this.game.render();
  }

  // ---------------------------------------------------------------- a player's own ships

  reroll(i: PlayerNumber): void {
    if (!this.game.mayPick(i)) return;
    this.rerollPick(this.game.picks[i]);
    this.game.pickChanged(this.game.picks[i]);
  }

  /** Roll a new random team that fits this player's budget, around the ships they keep. */
  rerollPick(pick: PlayerPick): void {
    rollFleet(pick, this.game.config.ships, this.game.config.teams);
  }

  /** Teams are rolled from these ships under these budget rules: roll this one again if it no longer fits. */
  private refit(pick: PlayerPick, chosen = pick.budget): void {
    const {
        config: { ships, teams },
      } = this.game,
      budget = this.withinBudgets(chosen);
    if (budget === pick.budget && pick.team && teamFits(pick.team, budget, ships, teams)) return;
    pick.budget = budget;
    this.rerollPick(pick);
  }

  /** The places in this team of the ships that are kept, lowest first. */
  keptOf(fleet: Fleet): number[] {
    return keptOf(fleet);
  }

  /** Keep the ship at place `at` of player i's team when a new one is rolled, or let go of it again. */
  toggleKeep(i: PlayerNumber, at: number): void {
    if (!this.mayKeep(i)) return;
    const pick = this.game.picks[i];
    if (!(at in pick.team)) return;
    toggleKept(pick, at);
    this.game.render();
  }

  // ---------------------------------------------------------------- seats

  /** A new player of a melee: a person, or the computer. */
  newcomer(
    pilot: 'human' | 'computer',
    { skill = 'normal', budget: chosen, side }: Partial<SeatChoice> = {},
  ): PlayerPick {
    const human = pilot === 'human';
    const pick: PlayerPick = {
      ...this.game.firstChoice(human ? PLAYER_1 : PLAYER_2),
      human,
      skill,
      side,
      budget: this.withinBudgets(chosen ?? this.usualBudget),
      chosen,
      team: [],
      filter: '',
    };
    this.rerollPick(pick);
    return pick;
  }

  /** Offline: take the seats of a melee as they were left, or at first with two computers. Player 1 is a person, and by touch the only one. */
  private sitDown(): void {
    const seats: Partial<SeatChoice>[] = (this.game.localChoices.crowd ?? [{}, {}, {}]).slice(0, MELEE_SEATS);
    while (seats.length < (this.sides === 'pve' ? 1 : LEAST_SEATS)) seats.push({});
    this.crowd = seats.map((seat, i) =>
      this.newcomer(
        i === PLAYER_1 || (i === PLAYER_2 && !!seat.human && !this.game.touchOnly) ? 'human' : 'computer',
        seat,
      ),
    );
    if (this.sides === 'pve') for (const p of this.crowd) p.sideBefore = p.side;
  }

  /** Whether a person can still take a seat at this keyboard: only one besides player 1, and by touch alone nobody. */
  get maySeatPlayer2(): boolean {
    return !this.game.online && !this.game.touchOnly && !this.crowd[1]?.human;
  }

  /** Fill an open seat of a melee with a computer (online only the host does), or offline with player 2, who comes before the computers. */
  addSeat(who: 'computer' | 'player 2'): void {
    if (this.game.online) {
      if (who === 'computer') this.game.online.melee?.addComputer();
      return;
    }
    if (this.game.mode !== 'melee' || this.crowd.length >= MELEE_SEATS || (who === 'player 2' && !this.maySeatPlayer2))
      return;
    if (who === 'computer') this.crowd.push(this.newcomer('computer'));
    else this.crowd.splice(1, 0, this.newcomer('human'));
    this.seatsChanged();
  }

  /** Whether seat i is this browser's to empty: online a computer's, by the host, and offline any but player 1's, as long as two are left. */
  mayRemoveSeat(i: PlayerNumber): boolean {
    return this.game.online
      ? this.game.online.isHost && !this.crowd[i].human
      : i !== PLAYER_1 && this.crowd.length > this.leastSeats;
  }

  removeSeat(i: PlayerNumber): void {
    if (this.game.mode !== 'melee' || !this.crowd[i] || !this.mayRemoveSeat(i)) return;
    if (this.game.online) {
      this.game.online.melee?.removeComputer(i);
      return;
    }
    this.crowd.splice(i, 1);
    this.seatsChanged();
  }

  private seatsChanged(): void {
    this.settleTeams();
    this.game.rememberChoices();
    this.game.render();
  }

  // ---------------------------------------------------------------- keys

  /** The row of a player's column that their keys are on in a melee: 0 the budget, 1 the first ship, ... */
  teamRow(pick: PlayerPick): number {
    return Math.min(pick.row ?? 1, this.fleetOf(playerNumber(this.game.picks.indexOf(pick))).team.length);
  }

  /** The first row that they can be on: a budget that isn't theirs to change is passed over. */
  private get firstRow(): number {
    return this.mayBudget ? 0 : 1;
  }

  /** Melee picker keys: thrust / down move over the budget and the ships, left / right change the budget or roll a new team, and fire keeps a ship. */
  teamPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    this.moveRowByKeys(pick, k);
    const row = this.teamRow(pick),
      changed = row === 0 ? this.budgetByKeys(pick, k) : this.rerollByKeys(pick, k);
    if (this.game.keys.consume(k.primary) && row > 0) this.keepByKey(pick, row - 1);
    return changed;
  }

  /** (Without a key for down, up goes round to the last ship.) */
  private moveRowByKeys(pick: PlayerPick, k: PlayerKeys): void {
    const { keys, picks } = this.game;
    if (keys.consumeRepeating(k.thrust)) {
      const atTop = this.teamRow(pick) <= this.firstRow;
      this.moveRow(pick, atTop && !k.down ? this.fleetOf(playerNumber(picks.indexOf(pick))).team.length : -1);
    }
    if (keys.consumeRepeating(k.down)) this.moveRow(pick, 1);
  }

  private moveRow(pick: PlayerPick, by: number): void {
    const last = this.fleetOf(playerNumber(this.game.picks.indexOf(pick))).team.length,
      before = this.teamRow(pick),
      row = Math.max(this.firstRow, Math.min(last, before + by));
    if (row === before) return;
    pick.row = row;
    this.game.render();
  }

  // (The two below return whether the player's own ships changed: a team's are changed for everyone in it, who hear of it from there.)

  private budgetByKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    const { keys } = this.game;
    let changed = false;
    if (keys.consumeRepeating(k.left)) changed = this.budgetByKey(pick, -1);
    if (keys.consumeRepeating(k.right)) changed = this.budgetByKey(pick, 1) || changed;
    return changed;
  }

  private budgetByKey(pick: PlayerPick, dir: number): boolean {
    if (this.inTeams) {
      this.stepSideBudget(pick.side!, dir);
      return false;
    }
    if (!this.changeBudget(pick, dir)) return false;
    pick.ready = false;
    return true;
  }

  private rerollByKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    const { keys } = this.game;
    if (!keys.consume(k.left) && !keys.consume(k.right)) return false;
    if (this.inTeams) {
      this.rerollSide(pick.side!);
      return false;
    }
    this.rerollPick(pick);
    pick.ready = false;
    return true;
  }

  private keepByKey(pick: PlayerPick, at: number): void {
    if (this.inTeams) this.toggleKeepIn(pick.side!, at);
    else this.toggleKeep(playerNumber(this.game.picks.indexOf(pick)), at);
  }
}
