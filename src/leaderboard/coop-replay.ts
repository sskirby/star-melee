// Playing a gauntlet run of two again, as src/leaderboard/gauntlet-replay.ts does those of one. That it is in a release tells the job that checks
// runs that the release knows of these (tools/release-files.ts): an older one would play the first ship's keys alone. No DOM and no npm packages.

import { AIPilot } from '../ai/ai.ts';
import type { Config } from '../config/types.ts';
import { resultOf } from '../fight-setup/teams.ts';
import { CoopRun, pilotsApart } from '../gauntlet/coop.ts';
import { stopWorld } from '../gauntlet/gauntlet-fights.ts';
import type { RunConfig } from '../gauntlet/gauntlet.ts';
import { unpackInput } from '../replay/packed-input.ts';
import { readKeys } from '../replay/run-keys.ts';
import type { PlayedRun } from './gauntlet-replay.ts';
import type { DayRun } from './day.ts';
import { MAX_RUN_STEPS, SEASON, type SentRun } from './sent-run.ts';

/** Play it again. Throws if it can't have been played like this to its end. `of`: what everyone flew on its day, for a daily run. */
export function playCoopRun(
  config: RunConfig & Pick<Config, 'game'>,
  { ship, seed, picks, keys, day, partner }: SentRun & Required<Pick<SentRun, 'partner'>>,
  of?: DayRun,
): PlayedRun {
  if (day !== undefined && (of?.day !== day || of.ship !== ship || of.partner !== partner.ship))
    throw new Error('not the run of that day');
  const find = (id: string) => {
    const found = config.ships.find((s) => s.id === id);
    if (!found) throw new Error('no such ship');
    return found;
  };
  const held = [keys, partner.keys].map((text) => readKeys(text, MAX_RUN_STEPS)),
    chosen = [picks, partner.picks],
    run = new CoopRun([ship, partner.ship].map(find), config, of?.seed ?? seed, of?.opponents.map(find));
  const [{ length: steps }] = held;
  if (held[1].length !== steps) throw new Error('the keys of one go on after those of the other');
  let step = 0,
    picked = 0;
  while (!run.over) {
    if (run.choosing) {
      if (!chosen.every((of, i) => run.settle(i, of[picked] ?? NaN))) throw new Error('a choice that was not offered');
      run.take();
      picked++;
      continue;
    }
    const { start } = run,
      world = stopWorld(config.game, start);
    const pilots = partner.online
      ? pilotsApart(world, start)
      : world.ships.map((s, i) => new AIPilot(world, s, start.seats[i].skill));
    while (!world.over) {
      if (step >= steps) throw new Error('the keys end before the run does');
      world.step([...held.map((of) => unpackInput(of[step])), ...pilots.slice(held.length).map((p) => p.update())]);
      step++;
      world.drainEvents();
    }
    const { crew, failed } = resultOf(world);
    run.record(crew, !failed);
  }
  if (step < steps || chosen.some((of) => picked < of.length))
    throw new Error('the run ends before its keys or choices do');
  const [own, theirs] = run.runs.map(({ base, upgrades, repairs }) => ({
    ship: base.id,
    upgrades: upgrades.map((u) => u.id),
    repairs,
  }));
  return {
    season: SEASON,
    points: run.points,
    won: run.won,
    of: run.length,
    upgrades: own.upgrades,
    repairs: own.repairs,
    partner: theirs,
  };
}
