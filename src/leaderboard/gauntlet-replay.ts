// Playing a whole gauntlet run again from what a player sent, to see what it really came to. The job that checks the
// shared leaderboard runs this file of the release the run was played on (services/leaderboard/github-actions/replay-run.ts), so whatever a fight of
// the gauntlet is started with has to come from GauntletRun.start, as in the game. No DOM and no npm packages.

import { AIPilot } from '../ai/ai.ts';
import { stopWorld } from '../gauntlet/gauntlet-fights.ts';
import { GauntletRun, type RunConfig } from '../gauntlet/gauntlet.ts';
import { unpackInput } from '../replay/packed-input.ts';
import { readKeys } from '../replay/run-keys.ts';
import { playCoopRun } from './coop-replay.ts';
import { withShipsOfNow, type DayRun } from './day.ts';
import { MAX_RUN_STEPS, SEASON, type SentRun } from './sent-run.ts';
import { resultOf } from '../fight-setup/teams.ts';
import type { Config, Skill } from '../config/types.ts';

/** What a run came to. */
export interface PlayedRun {
  season: number;
  points: number;
  won: number;
  of: number;
  upgrades: string[];
  repairs: number;
  /** What player 2 flew and picked, in a run of two. */
  partner?: { ship: string; upgrades: string[]; repairs: number; computer?: Skill };
}

/** Play it again. Throws if it can't have been played like this to its end. `of`: what everyone flew on its day, for a daily run. */
export function playRun(config: RunConfig & Pick<Config, 'game'>, sent: SentRun & { of?: DayRun }): PlayedRun {
  const { ship: id, seed, picks, keys: text, day, partner } = sent,
    of = sent.of && withShipsOfNow(sent.of);
  if (partner) return playCoopRun(config, { ...sent, partner }, of);
  const find = (id: string) => {
    const ship = config.ships.find((s) => s.id === id);
    if (!ship) throw new Error('no such ship');
    return ship;
  };
  const ship = find(id);
  if (day !== undefined && (of?.day !== day || of.ship !== id)) throw new Error('not the run of that day');
  const keys = readKeys(text, MAX_RUN_STEPS),
    run = new GauntletRun(ship, config, of?.seed ?? seed, of?.opponents.map(find));
  let step = 0,
    picked = 0;
  while (!run.over) {
    if (run.choosing) {
      if (!run.take(picks[picked++])) throw new Error('a choice that was not offered');
      continue;
    }
    step = playFight(run, config.game, keys, step);
  }
  if (step < keys.length || picked < picks.length) throw new Error('the run ends before its keys or choices do');
  return {
    season: SEASON,
    points: run.points,
    won: run.won,
    of: run.length,
    upgrades: run.upgrades.map((u) => u.id),
    repairs: run.repairs,
  };
}

/** Fly the fight that the run has come to, by the keys from step `first` on. Returns where those of the next one begin. */
function playFight(run: GauntletRun, game: Config['game'], keys: Uint8Array, first: number): number {
  const { start } = run,
    world = stopWorld(game, start),
    pilots = world.ships.slice(1).map((s) => new AIPilot(world, s, start.seats[s.player].skill));
  let step = first;
  while (!world.over) {
    if (step >= keys.length) throw new Error('the keys end before the run does');
    world.step([unpackInput(keys[step++]), ...pilots.map((p) => p.update())]);
    world.drainEvents();
  }
  const { crew, failed } = resultOf(world);
  run.finishFight(crew[0], { failed });
  return step;
}
