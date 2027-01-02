// How a match was played: with which options, which ships flew in each fight, who flew them and how they did. MatchFlow has one from
// the first fight of a match until it ends or is left, and the page then sends what it comes to (src/app/usage-sender.ts) to the
// service that keeps it (services/usage/README.md). What the columns mean: services/usage/cloudflare/migrations. It changes nothing about a fight, and never touches the page.

import { isCustom, type ArenaChoice } from '../melee/arena-choice.ts';
import { CUSTOM_KEYS, NORMAL_CUSTOM, type CustomHazards } from '../sim/world/custom-hazards.ts';
import type { Ship, SimEvent } from '../sim/world/entities.ts';
import type { Slot } from '../config/types.ts';
import { keptOf } from '../melee/fleets.ts';
import { FightLog } from '../replay/highlights.ts';
import type { MatchFlow } from './match-flow.ts';
import { isAgainstComputer, type Mode } from '../config/modes.ts';
import type { World } from '../sim/world/world.ts';
import { reportedShip } from '../telemetry/telemetry.ts';
import { resultOf } from '../fight-setup/teams.ts';
import {
  MAX_FIGHTS,
  MAX_JSON,
  MAX_SHIPS,
  type FightRow,
  type FightShipRow,
  type Json,
  type MatchRow,
  type SentUsage,
} from '../telemetry/usage-rows.ts';
import { percent } from '../maths/util.ts';
import { taskedSide, taskFailed } from '../sim/missions/tasks.ts';

export type SentMatch = NonNullable<SentUsage['match']>;
/** What the page knows of a match: this browser's settings, and the names of the fields that its player has tweaked. */
export type FromPage = Pick<MatchRow, 'changed_settings_json' | 'tweaked_field_names_json'>;

/** What the reports call something that players may have made up, because the game is tweaked. */
const TWEAKED = 'tweaked';
const NONE = 'not-applicable';

/** One ship that flew in a fight. */
interface Flown {
  ship: Ship;
  /** What it is, which stays known here when `ship` is emptied for a world that the host sent. */
  cfg: Ship['cfg'];
  seat: number;
  /** How many its seat had before it. */
  number: number;
  /** Looks at it, once a second, that found a person flying it, less those that found the computer. */
  byPeople: number;
  upgrades: readonly string[];
  skill: 'easy' | 'normal' | 'hard';
  crewAtStart: number;
  /** The side that it was on: a ship of the campaign can change sides, and is then told of once for each. */
  side: number;
  since: number;
  /** When it was last there: until it was destroyed, left or was swapped for another, or the fight ended. */
  until: number;
  /** What destroyed it. */
  lostTo: string | null;
  uses: Record<Slot, number>;
  /** The ability that it holds on, such as a tractor beam. */
  holding: Slot | null;
}

/** One fight, as it goes. */
class FightUsage {
  readonly world: World;
  private readonly game: MatchFlow;
  private readonly number: number;
  private readonly log: FightLog;
  private readonly about: Pick<FightRow, 'gauntlet_stop_kind' | 'mission_id'>;
  private readonly tweaked: boolean;
  private readonly flown = new Map<number, Flown>();
  private ended: SentMatch['fights'][number] | null = null;
  /** When in the fight this page came to it, if that was after it began: then another page has told of it. */
  private from: number | null = null;
  private nextLook = 1;

  constructor(game: MatchFlow, number: number) {
    this.game = game;
    this.world = game.world!;
    this.number = number;
    this.tweaked = game.fightTweaked === 'yes';
    this.log = game.recording?.log ?? new FightLog(this.world); // (the practice range keeps no recording)
    this.about = { gauntlet_stop_kind: NONE, mission_id: NONE, ...game.current!.fightInfo() };
    this.look();
  }

  /** Not while nobody is there yet, nor what is left of a ship that changed sides, nor the target to practise on. */
  private isThere(ship: Ship): boolean {
    return (
      !ship.onCall && !ship.changedSides && !(this.world.endless && 'target' in this.game.controllers[ship.player])
    );
  }

  /** Note the ships that have come, and whom people fly. */
  private look(): void {
    const { game, world } = this,
      flies = this.people(),
      mode = game.current!;
    world.ships.forEach((ship, seat) => {
      const known = this.flown.get(ship.id);
      if (known) {
        if (ship.alive) known.byPeople += flies.has(seat) ? 1 : -1;
        return;
      }
      if (!this.isThere(ship)) return;
      this.flown.set(ship.id, {
        ship,
        cfg: ship.cfg,
        seat,
        number: this.countIn(seat),
        byPeople: flies.has(seat) ? 1 : -1,
        upgrades: mode.upgradesOf(seat, ship.cfg.id),
        skill: this.skillAt(seat),
        crewAtStart: ship.crew,
        side: ship.side,
        since: world.time,
        until: world.time,
        lostTo: null,
        uses: { primary: 0, secondary: 0 },
        holding: null,
      });
    });
  }

  /** The seats whose ships people fly, without those of whoever is lost, as the computer flies on for them. */
  private people(): Set<number> {
    const { online, mode, seating } = this.game;
    return new Set(
      this.game
        .people()
        .filter((i) => i !== online?.gauntlet.wingman && !(online && mode === 'melee' && seating.crowd[i]?.covered)),
    );
  }

  /** How many ships this seat has had. */
  private countIn(seat: number): number {
    return [...this.flown.values()].filter((f) => f.seat === seat).length;
  }

  /** How well the computer flies there, if it does. */
  private skillAt(seat: number): Flown['skill'] {
    const { controllers, fightCrowd } = this.game,
      c = controllers[seat];
    return 'ai' in c ? c.ai.skill : (fightCrowd?.[seat]?.skill ?? 'normal'); // (online the host's computer has no controller of its own)
  }

  /** Before each step: note who has come, and count the abilities that are held on, once each time (no event tells of those). */
  step(): void {
    let due = this.world.time >= this.nextLook; // (for who flies them)
    for (const ship of this.world.ships) {
      const flown = this.flown.get(ship.id),
        { channel, cfg } = ship;
      if (!flown) {
        due ||= this.isThere(ship);
        continue;
      }
      if (ship.alive && !ship.flewOff) flown.until = this.world.time + this.world.dt; // (this step's)
      const holding = channel && (channel === cfg.primary ? 'primary' : 'secondary');
      if (holding && holding !== flown.holding) flown.uses[holding]++;
      flown.holding = holding;
    }
    if (!due) return;
    this.nextLook = this.world.time + 1;
    this.look();
  }

  /** It is under way already, and has gone on from there in this page. */
  cameLate(): void {
    this.from = this.world.time;
  }
  get wasTold(): boolean {
    return this.from !== null;
  }

  happened(ev: SimEvent): void {
    if (this.ended) return; // (its ships drift on behind the result)
    if (ev.type === 'over') {
      this.end();
      return;
    }
    if (ev.type !== 'ability' && !(ev.type === 'explosion' && ev.what === 'ship')) return;
    const flown = 'id' in ev && ev.id !== undefined && this.flown.get(ev.id);
    if (!flown) return;
    if (ev.type === 'ability') {
      if (!ev.goesOn) flown.uses[ev.slot]++;
    } else flown.lostTo ??= this.killerOf(flown.ship);
  }

  /** What destroyed it: a ship's id, what it flew into, or something else, such as a mine or a flare. */
  private killerOf({ id, crashedInto }: Ship): string {
    if (crashedInto) return crashedInto.what === 'centralBody' ? this.world.theme.centralBody.kind : crashedInto.what;
    const killer = this.log.killerOf(id),
      flown = killer && this.flown.get(killer.id);
    return flown ? shipIdOf(flown.cfg) : 'other';
  }

  /** What it came to, once it is over or left. (The menu may be back by then, with no mode on.) */
  end(): SentMatch['fights'][number] {
    if (this.ended) return this.ended;
    const { world, number, about, tweaked } = this,
      { crew } = resultOf(world),
      ships = [...this.flown]
        .filter(([, { ship }]) => isStillShip(ship))
        .map(([id, flown]) => this.shipRow(flown, this.crewLeftOf(id, flown, crew)));
    return (this.ended = {
      fight_number_in_match: number + 1,
      ...about,
      ...(tweaked && about.mission_id !== NONE && { mission_id: TWEAKED }),
      central_body_kind: world.theme.centralBody.kind,
      seconds_fought: Math.round(world.time - (this.from ?? 0)),
      ships,
    });
  }

  /** What is sent of one ship, which ended with this crew. */
  private shipRow(flown: Flown, crewLeft: number): FightShipRow {
    const { cfg, seat, side, number, byPeople, upgrades, skill, crewAtStart, since, until, lostTo, uses } = flown,
      ship_id = shipIdOf(cfg);
    return {
      seat_number: seat,
      ship_number_in_seat: number,
      team_number: side,
      ship_id,
      ship_score: ship_id === 'custom' || ship_id === 'flagship' ? null : Math.round(cfg.score),
      pilot_kind: byPeople > 0 ? 'human' : `computer-${skill}`,
      fight_result: resultFor(this.world, side),
      crew_percent_at_start: percent(crewAtStart, cfg.crew),
      crew_percent_at_end: lostTo ? 0 : percent(crewLeft, cfg.crew),
      seconds_alive: Math.round(until - since),
      destroyed_by: lostTo ?? 'nothing',
      primary_ability_uses: uses.primary,
      special_ability_uses: uses.secondary,
      upgrade_ids_json: this.tweaked ? upgrades.map(() => TWEAKED) : [...upgrades],
    };
  }

  /** The crew that the ship known as `id` ended with. `crew`: that of each seat, as the fight ended. */
  private crewLeftOf(id: number, { ship, seat }: Flown, crew: readonly number[]): number {
    // (With another id it fights on for the other side.)
    if (ship.id !== id) return this.flown.get(ship.id)?.crewAtStart ?? ship.crew;
    return this.world.ships[seat] === ship ? crew[seat] : ship.crew;
  }
}

/** Whether it is one yet: in a world that the host sent, its id may be that of a rock (`loadWorld`). Then the host never had this ship. */
const isStillShip = ({ kind, crew }: Ship): boolean => kind === 'ship' && crew !== undefined;

const shipIdOf = (cfg: Ship['cfg']): string => (cfg.flagship ? 'flagship' : reportedShip(cfg.id));

/** How the fight went for this side. */
function resultFor(world: World, side: number): FightShipRow['fight_result'] {
  const { winner } = world;
  if (winner === null) return 'unfinished';
  if (taskFailed(world)) return side === taskedSide(world) ? 'lost' : 'won';
  if (winner === -1) return 'draw';
  return winner === side ? 'won' : 'lost';
}

export class MatchUsage {
  private readonly game: MatchFlow;
  private readonly row: Omit<MatchRow, 'was_finished' | 'seconds_played'>;
  private readonly fights: FightUsage[] = [];
  /** It has been sent. */
  told = false;

  /** The first fight of the match is on in `game`. `id`: another for every match. */
  constructor(game: MatchFlow, id: string, fromPage: FromPage) {
    this.game = game;
    const { online, arena } = game,
      versus = !isAgainstComputer(game.mode),
      people = peopleIn(game);
    this.row = {
      match_id: id,
      shared_online_match_id: online?.sharedMatchId ?? null,
      browser_role: roleOf(game),
      mode: reportedMode(game),
      melee_sides: meleeSidesOf(game),
      team_goal: teamGoalOf(game),
      difficulty: difficultyOf(game),
      human_count: people,
      computer_count: versus && !game.practice.on ? seatsIn(game) - people : 0,
      hazard_level: versus ? reportedHazards(arena) : NONE,
      special_rule: versus ? game.reportedRule(arena.rule) : NONE,
      has_changing_central_body: !!arena.changing && game.mayChangeBody,
      ...fromPage,
      tweaked_field_names_json: fitting(fromPage.tweaked_field_names_json),
      other_changed_options_json: otherOptions(game),
    };
    this.nextFight();
  }

  /** Tells this match from all others, here and in the usage service's database (match_id). */
  get id(): string {
    return this.row.match_id;
  }

  /** A fight of it begins, or the same one goes on. */
  nextFight(): void {
    if (this.fights.at(-1)?.world !== this.game.world) this.fights.push(new FightUsage(this.game, this.fights.length));
  }

  /** Call before each step of the fight. */
  step(): void {
    this.fights.at(-1)!.step();
  }

  /** The fight that is on was under way when this page came to it: after a reload, or as the game shows it to somebody who was away or comes to watch. */
  cameLate(): void {
    this.fights.at(-1)!.cameLate();
  }

  /** Something happened in this world. */
  happened(ev: SimEvent, world: World): void {
    const fight = this.fights.at(-1)!;
    if (fight.world === world) fight.happened(ev);
  }

  /**
   * What to send of it, now that it is over, or left before its end. Online only the host sends the fights, so that none counts twice,
   * and after a reload not the one that the page before told of. Of a very long match, the service takes only the first fights and ships.
   */
  end(finished: boolean): SentMatch {
    const all = this.fights.map((f) => f.end()),
      { browser_role } = this.row,
      tells = browser_role === 'local' || browser_role === 'host';
    return {
      ...this.row,
      was_finished: finished,
      seconds_played: all.reduce((sum, f) => sum + f.seconds_fought, 0),
      fights: asManyAsFit(all.filter((_, i) => tells && !this.fights[i].wasTold)),
    };
  }
}

/** How many people fly in the match. */
function peopleIn(game: MatchFlow): number {
  if (game.practice.on) return 1;
  return game.mode === 'melee' ? game.seating.crowd.filter((p) => p.human).length : game.people().length;
}

/** Which part this browser has in the match. */
function roleOf({ online }: MatchFlow): MatchRow['browser_role'] {
  if (!online) return 'local';
  if (online.watching) return 'spectator';
  return online.me === 0 ? 'host' : 'guest';
}

/** What the reports call each way to play on the menu. (A duel is a melee of two sides there: meleeSidesOf.) */
const REPORTED_MODES: Readonly<Record<Mode, MatchRow['mode']>> = {
  duel: 'melee',
  melee: 'melee',
  gauntlet: 'gauntlet',
  campaign: 'campaign',
};

const reportedMode = ({ mode, practice }: MatchFlow): MatchRow['mode'] =>
  practice.on ? 'practice' : REPORTED_MODES[mode];

/** Who fights whom, where players fight each other. */
function meleeSidesOf({ mode, practice, seating }: MatchFlow): MatchRow['melee_sides'] {
  if (practice.on || isAgainstComputer(mode)) return NONE;
  return mode === 'melee' ? seating.sides : 'duel';
}

/** What the teams of a melee are about. */
const teamGoalOf = ({ mode, seating }: MatchFlow): MatchRow['team_goal'] =>
  mode === 'melee' && seating.sides === 'teams' ? seating.goal.kind : NONE;

/** How hard the computer's side is, where that is picked for a whole mission or campaign. */
function difficultyOf({ seating, campaign }: MatchFlow): MatchRow['difficulty'] {
  if (seating.inMission) return seating.mission.level;
  return campaign.on ? (campaign.run?.state.difficulty ?? 'normal') : NONE;
}

/** How many players there are in a melee or a duel, computers too. */
const seatsIn = ({ mode, seating }: MatchFlow): number => (mode === 'melee' ? seating.crowd.length : 2);

const reportedHazards = ({ hazards }: ArenaChoice): MatchRow['hazard_level'] =>
  isCustom(hazards) ? 'custom' : hazards;

/** As many of these names as a column holds. */
function fitting(names: readonly string[]): string[] {
  let length = 2;
  return names.filter((name) => (length += name.length + 3) <= MAX_JSON);
}

/** The names of the options without a column of their own that were changed for this match, with what they were changed to. */
function otherOptions(game: MatchFlow): { [key: string]: Json } {
  const {
    arena: { hazards },
    gauntlet,
    coop,
  } = game;
  const changed: { [key: string]: Json } = {};
  if (!isAgainstComputer(game.mode) && isCustom(hazards)) changed.customHazards = unusualOf(hazards);
  if ((gauntlet.run && gauntlet.runOf) || (coop.run && coop.runOf)) changed.dailyRun = true;
  if (coop.run?.wingman) changed.wingman = coop.run.wingman;
  return game.mode === 'melee' ? { ...changed, ...fleetOptions(game) } : changed;
}

/** The hazards that aren't as in a usual arena. */
const unusualOf = (hazards: CustomHazards): { [key: string]: Json } =>
  Object.fromEntries(CUSTOM_KEYS.filter((k) => hazards[k] !== NORMAL_CUSTOM[k]).map((k) => [k, hazards[k]]));

/** ...those about what the players of a melee may spend, and the ships that they kept. */
function fleetOptions({ seating: { inTeams, crowd, fleets }, config }: MatchFlow): { [key: string]: Json } {
  const changed: { [key: string]: Json } = {},
    kept = (inTeams ? fleets : crowd).map((f) => keptOf(f).length);
  if (!inTeams && crowd.some((p) => p.budget !== config.teams.defaultBudget))
    changed.budgets = crowd.map((p) => p.budget);
  if (inTeams && fleets.some((f) => f.extra)) changed.extraPoints = fleets.map((f) => f.extra);
  if (kept.some(Boolean)) changed.shipsKept = kept;
  return changed;
}

/** The first of these fights, with the first of their ships, up to as many as the service takes of a match. */
function asManyAsFit(fights: SentMatch['fights']): SentMatch['fights'] {
  let room = MAX_SHIPS;
  return fights.slice(0, MAX_FIGHTS).map((f) => {
    const ships = f.ships.slice(0, room);
    room -= ships.length;
    return { ...f, ships };
  });
}
