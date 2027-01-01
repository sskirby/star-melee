// What the menu and How to play say of the gauntlet, for one or two, and of the daily run.

import type { Skill } from '../config/types.ts';

const POINTS = 'Stronger opponents, a weaker ship and more crew left earn more points.';

/** What the gauntlet (src/gauntlet/gauntlet.ts) is about, over so many stops, on the menu: two lines. */
export const gauntletIntro = (fights: number): string =>
  `${fights === 1 ? 'One computer ship.' : `Cross a map of ${fights} ever harder stops. Crew carries over, and each win makes you stronger.`} ${POINTS}`;

/** How a run of it goes, at more length. */
export const gauntletHelp = (fights: number): string =>
  (fights === 1
    ? 'One computer ship. '
    : `Find your way over a map of ${fights} ever harder stops: ships, aces, missions, bosses and a dock. Crew carries over, and each win brings a repair, a lasting upgrade or the special of the ship you beat. `) +
  POINTS;

/** How it goes for two (src/gauntlet/coop.ts), over so many stops. `wingman`: for one player, with a computer. */
export const coopHelp = (fights: number, wingman?: Skill): string =>
  `${wingman ? 'You and a computer wingman' : 'Two players'} side by side ${fights === 1 ? 'against a pair of computer ships' : `over a map of ${fights} ever harder stops. ${wingman ? 'You pick the upgrades of both' : 'Each has their own crew and upgrades'}`}. ` +
  'A ship that is lost is towed home if its partner wins. With both lost, the run is over.';

const daily = (ships: string): string =>
  `Everyone flies the same ${ships} today, over the same map, against the same opponents and with the same upgrades to pick from. Fly it as often as you like: your best run counts.`;
/** How the daily run differs (src/leaderboard/day.ts), and that for two. */
export const DAILY_HELP = daily('ship'),
  COOP_DAILY_HELP = daily('two ships');
