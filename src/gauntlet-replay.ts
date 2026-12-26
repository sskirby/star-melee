// Playing a whole gauntlet run again from what a player sent, to see what it really came to. The job that checks the
// shared leaderboard runs this file of the release the run was played on (tools/replay-run.ts), so whatever a fight of
// the gauntlet is started with has to come from GauntletRun.start, as in the game. No DOM and no npm packages.

import { AIPilot } from './ai.ts';
import { GauntletRun } from './gauntlet.ts';
import { unpackInput } from './net.ts';
import { readKeys } from './run-keys.ts';
import type { DayRun } from './day.ts';
import { MAX_RUN_STEPS, SEASON, type SentRun } from './sent-run.ts';
import { World } from './sim.ts';
import { TeamMatch } from './teams.ts';
import type { Config } from './types.ts';

/** What a run came to. */
export interface PlayedRun { season: number; points: number; won: number; of: number; upgrades: string[]; repairs: number }

/** Play it again. Throws if it can't have been played like this to its end. `of`: what everyone flew on its day, for a daily run. */
export function playRun(config: Pick<Config, 'game' | 'ships' | 'gauntlet'>, { ship: id, seed, picks, keys: text, day, of }: SentRun & { of?: DayRun }): PlayedRun {
  const find = (id: string) => {
    const ship = config.ships.find((s) => s.id === id);
    if (!ship) throw new Error('no such ship');
    return ship;
  };
  const ship = find(id);
  if (day !== undefined && (of?.day !== day || of.ship !== id)) throw new Error('not the run of that day');
  const keys = readKeys(text, MAX_RUN_STEPS), run = new GauntletRun(ship, config.ships, config.gauntlet, of?.seed ?? seed, of?.opponents.map(find));
  let step = 0, picked = 0;
  while (!run.over) {
    const { seats, seed: fightSeed, hazards } = run.start;
    const world = new World(config.game, seats, { hazardLevel: hazards, seed: fightSeed });
    const pilot = new AIPilot(world, world.ships[1], seats[1].skill);
    while (!world.over) {
      if (step >= keys.length) throw new Error('the keys end before the run does');
      world.step([unpackInput(keys[step++]), pilot.update()]);
      world.drainEvents();
    }
    run.record(TeamMatch.resultOf(world).crew[0]);
    if (!run.over && !run.take(picks[picked++])) throw new Error('a choice that was not offered');
  }
  if (step < keys.length || picked < picks.length) throw new Error('the run ends before its keys or choices do');
  return { season: SEASON, points: run.points, won: run.won, of: run.length, upgrades: run.upgrades.map((u) => u.id), repairs: run.repairs };
}
