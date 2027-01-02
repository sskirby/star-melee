// A melee: up to four players in one fight, each with their whole team, ship after ship, or two teams with a fleet each, or one
// that takes on a mission (src/fight-setup/missions.ts). Two teams may have a goal besides (src/melee/goals.ts). Who sits down for one, and what they bring, is picked on the menu (src/melee/melee-seating.ts); online the room says (src/online/online.ts, src/online/melee.ts).

import { isFlownWith } from '../../config/key-priority.ts';
import type { PlayerPick } from '../../melee/player-pick.ts';
import { goalFight, GOALS, type GoalChoice } from '../../melee/goals.ts';
import { isDone, missionFight, missionOf, missionRules, type MissionChoice } from '../../fight-setup/missions.ts';
import type { World } from '../../sim/world/world.ts';
import { NO_SHIP, playerIds, type Seat, seatNames, type ShipNumber, teamSeats } from '../../sim/world/seats.ts';
import { OURS, type Side, starters, TEAMS } from '../../sim/world/sides.ts';
import { isOut } from '../../sim/gates/gates.ts';
import type { DuelResult } from '../../fight-setup/teams.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { PlayerKeys, ShipConfig } from '../../config/types.ts';
import { act, type KeyUse } from '../screen-keys.ts';
import { GameMode } from './mode.ts';
import { DIALOG_GRACE_SECONDS } from '../online-room.ts';
import { newSeed } from '../../maths/chance.ts';
import { PLAYER_2, type PlayerNumber } from '../../config/players.ts';

/** What a fight goes by besides its ships and pilots: each player's side, if there are teams, and what the two fight about, or their mission. */
interface MeleeFight {
  sides?: Side[];
  goal?: GoalChoice;
  mission?: MissionChoice;
  /** Who picked what of the players, without a mission's enemies. */
  crowd: readonly PlayerPick[];
  seed?: number;
}

/** Who flies in a seat. */
type Pilot = Pick<Seat, 'human' | 'computer' | 'skill' | 'name'>;

export class MeleeMode extends GameMode {
  readonly id = 'melee';
  /** What the team in this fight has to do, if it is up against no players. */
  mission: MissionChoice | null = null;
  /** What two teams fight about in it, besides being the last one flying. */
  goal: GoalChoice | null = null;

  start(seed?: number): void {
    const { game } = this,
      { crowd, inTeams, inMission } = game.seating;
    game.enter(this);
    this.mission = inMission ? game.seating.mission : null;
    game.beginScore();
    game.trackMatch();
    const names = seatNames(crowd),
      pilots = crowd.map(({ human, skill }, i) => ({ human, skill, name: names[i] }));
    this.newFight(inTeams ? game.seating.fleets.map((f) => f.team) : crowd.map((p) => p.team), pilots, {
      sides: inTeams ? crowd.map((p) => p.side!) : undefined,
      goal: game.seating.hasGoal ? game.seating.goal : undefined,
      mission: this.mission ?? undefined,
      crowd: crowd.map((p) => ({ ...p })),
      seed,
    });
    game.beginPlaying();
  }

  /** `teams` are each player's ships, or with `sides` each side's, and `pilots` who flies in each seat. Online all the keys come from the host, those of a mission's enemies too. */
  newFight(teams: string[][], pilots: Pilot[], { sides, goal, mission, crowd, seed = newSeed() }: MeleeFight): void {
    const { game } = this,
      fleets = teams.map((t) => t.map((id) => game.ship(id)));
    this.mission = mission ?? null;
    this.goal = goal && goal.kind !== 'last' ? goal : null;
    if (mission) {
      this.flyMission(mission, fleets[OURS], pilots, crowd, seed);
      return;
    }
    const bodyChanges = !this.goal && !!game.arena.changing;
    if (sides)
      game.newWorld(
        teamSeats(fleets, sides).map((seat, i) => ({ ...seat, ...pilots[i] })),
        seed,
        { teamFleets: fleets, ...(goal && goalFight(game.config.missions, goal, sides)), bodyChanges, crowd },
      );
    else
      game.newWorld(
        fleets.map(([ship, ...reserves], i) => ({ ship, reserves, ...pilots[i] })),
        seed,
        { bodyChanges, crowd },
      );
  }

  /** The same for a mission, with this fleet. */
  private flyMission(
    mission: MissionChoice,
    fleet: ShipConfig[],
    pilots: readonly Pilot[],
    crowd: readonly PlayerPick[],
    seed: number,
  ): void {
    const { game } = this,
      { config } = game,
      online = !!game.online;
    const { seats, ...fight } = missionFight(missionRules(config), config.ships, mission, fleet, pilots.length, seed);
    const enemies = seats.slice(pilots.length).map(({ side, skill = 'normal' }) => ({
      ...game.firstChoice(PLAYER_2),
      side,
      human: false,
      skill,
      team: fight.teamFleets[side].map((s) => s.id),
      filter: '',
    }));
    game.newWorld(
      seats.map((seat, i) => ({ ...seat, ...(pilots[i] ?? { human: online, computer: true }) })),
      seed,
      { ...fight, crowd: [...crowd, ...enemies] },
    );
  }

  /** The players at this screen who have no ship left in a fight that is still to be decided. */
  get out(): ShipNumber[] {
    const { game } = this,
      { world } = game;
    if (!this.on || game.state !== 'playing' || !world || world.endTimer !== null) return [];
    return game.playersHere().filter((i) => isOut(world, world.ships[i]));
  }

  /** Nobody who flies here has anything left to fly, up to the result of an offline melee: a phone's flight controls can go. */
  get grounded(): boolean {
    const { game } = this,
      { world } = game;
    return this.on && !game.online && game.state === 'playing' && !!world && this.haveAllLost(world);
  }

  /** Whether there is anyone who flies here, and none of them has a ship left. */
  private haveAllLost(world: World): boolean {
    const here = this.game.playersHere();
    return here.length > 0 && here.every((i) => isOut(world, world.ships[i]));
  }

  /** Nobody who flies here has a ship left, so they may go straight to the result. (Not online, where others are still playing.) */
  get maySkip(): boolean {
    const { game } = this,
      { length } = this.out;
    return !game.online && !game.skipping && length > 0 && length === game.playersHere().length;
  }

  /** Work out the rest of the fight unseen (MatchFlow.playWorld), and show its result. */
  skip(): void {
    const { game } = this;
    if (!this.maySkip) return;
    countEvent('melee/skipped');
    game.skipping = true;
    game.countIn(); // (there is nobody to count down for)
    game.silence();
    game.render();
  }

  readonly seeResult = act(() => this.skip());

  override fightUses(): KeyUse[] {
    const { controls } = this.game.config;
    return this.maySkip ? [{ key: isFlownWith(controls, 'Enter') ? undefined : 'Enter', act: this.seeResult }] : [];
  }

  /** (Online only the host knows whether they are still the same: it tells the others the score.) */
  override contenders(): string[] | null {
    const { game } = this,
      { crowd } = game.seating,
      ids = game.online?.melee?.seatIds ?? playerIds(crowd);
    if (this.mission) return null;
    return game.seating.inTeams
      ? TEAMS.map((_, side) =>
          ids
            .filter((_, i) => crowd[i].side === side)
            .sort()
            .join(' + '),
        )
      : ids;
  }

  override placeOf(player: ShipNumber): number {
    const { teamed, sides } = this.game.world!;
    return teamed ? sides[player] : player;
  }

  clear(): void {
    this.mission = this.goal = null;
  }

  fightOver(result: DuelResult): void {
    const { game } = this,
      { online } = game,
      world = game.world!;
    if (game.decides) this.countEnding(world); // (once for everyone who plays online)
    super.fightOver(result);
    // (Enter was offered to go to this result: one meant for that may come just after, or once too often.)
    if (!online && this.haveAllLost(world)) game.resultGrace = DIALOG_GRACE_SECONDS;
  }

  /** Count how the mission or the goal went. */
  private countEnding(world: World): void {
    const { mission, goal } = this;
    if (mission) {
      const { kind } = missionOf(this.game.config.missions, mission); // (not its id, which a player may have made up)
      countEvent(`mission/${kind}/${mission.level}/${isDone(world) ? 'won' : 'lost'}`);
    }
    if (goal) countEvent(`goal/${goal.kind}/${goalEnding(world, goal)}`);
  }

  override fightInfo() {
    return this.mission ? { mission_id: this.mission.id } : {};
  }

  /** (A mission that failed has no winner, whoever is left.) */
  winners(): ShipNumber[] {
    const { world } = this.game;
    return this.mission && world?.winner !== null && !isDone(world!) ? [NO_SHIP] : super.winners();
  }

  /** (A guest may still be waiting for the host's fleets.) */
  shipsToStart(): ShipConfig[] {
    const { game } = this,
      { crowd, fleets } = game.seating;
    if (!game.seating.inTeams || !fleets.length) return game.firstOfTeams();
    return starters(
      fleets.map((f) => f.team),
      crowd.map((p) => p.side!),
    ).flatMap((id) => (id ? [game.ship(id)] : []));
  }

  /** (A computer's team is rolled with the mouse.) */
  override columnKeys(i: PlayerNumber, pick: PlayerPick, k: PlayerKeys): boolean {
    const { game } = this;
    if (!pick.human) return false;
    const changed = game.pickKeys(pick, k);
    if (game.seating.inTeams && !game.seating.inMission && game.keys.consume(k.secondary)) game.seating.switchSide(i);
    return changed;
  }
}

/** How the two teams' goal went, for the reports. */
function goalEnding({ decided, winner }: World, { kind, attackers }: GoalChoice): string {
  if (!decided) return 'fleet-lost';
  const { attackersWon, attackersLost } = GOALS[kind].ending;
  return winner === attackers ? attackersWon : attackersLost;
}
