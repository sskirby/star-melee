// Playing a gauntlet run of two again, as src/leaderboard/gauntlet-replay.ts does those of one. That it is in a release tells the job that checks
// runs that the release knows of these (services/leaderboard/github-actions/release-files.ts): an older one would play the first ship's keys alone. No DOM and no npm packages.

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
import { playerNumber } from '../config/players.ts';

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
  const { computer } = partner,
    held = (computer ? [keys] : [keys, partner.keys]).map((text) => readKeys(text, MAX_RUN_STEPS)),
    chosen = [picks, partner.picks],
    run = new CoopRun([ship, partner.ship].map(find), config, of?.seed ?? seed, {
      pairs: of?.opponents.map(find),
      wingman: computer,
    });
  const [{ length: steps }] = held;
  if (held.some((of) => of.length !== steps)) throw new Error('the keys of one go on after those of the other');
  let step = 0,
    picked = 0;
  while (!run.over) {
    if (run.choosing) {
      if (!chosen.every((of, i) => run.settle(playerNumber(i), of[picked] ?? NaN)))
        throw new Error('a choice that was not offered');
      run.take();
      picked++;
      continue;
    }
    step = playCoopFight(run, config.game, held, step, partner.online);
  }
  if (step < steps || chosen.some((of) => picked < of.length))
    throw new Error('the run ends before its keys or choices do');
  const [own, theirs] = run.runs.map(asPlayed);
  return {
    season: SEASON,
    points: run.points,
    won: run.won,
    of: run.length,
    upgrades: own.upgrades,
    repairs: own.repairs,
    partner: { ...theirs, ...(computer && { computer }) },
  };
}

/**
 * Fly the fight that the run has come to, by the keys of both from step `first` on. Returns where those of the next one begin.
 * `online`: they played over the network (SentPartner).
 */
function playCoopFight(
  run: CoopRun,
  game: Config['game'],
  held: Uint8Array[],
  first: number,
  online?: boolean,
): number {
  const { start } = run,
    world = stopWorld(game, start);
  const pilots = online
    ? pilotsApart(world, start)
    : world.ships.map((s, i) => new AIPilot(world, s, start.seats[i].skill));
  let step = first;
  while (!world.over) {
    if (step >= held[0].length) throw new Error('the keys end before the run does');
    world.step([...held.map((of) => unpackInput(of[step])), ...pilots.slice(held.length).map((p) => p.update())]);
    step++;
    world.drainEvents();
  }
  const { crew, failed } = resultOf(world);
  run.finishFight(crew, { failed });
  return step;
}

/** What one of the two flew and picked. */
const asPlayed = ({ base, upgrades, repairs }: CoopRun['runs'][number]) => ({
  ship: base.id,
  upgrades: upgrades.map((u) => u.id),
  repairs,
});
