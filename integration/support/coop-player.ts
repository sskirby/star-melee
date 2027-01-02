// Whole gauntlet runs of two flown in the real game, for the tests of the shared leaderboard (not a test file itself).
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { browser, meet, type Room } from '../../unit/src/online/room.ts';
import { fighting } from '../../unit/src/online/online-gauntlet.set-up.ts';
import { AIPilot } from '../../src/ai/ai.ts';
import { rulesHash } from '../../src/gauntlet/gauntlet.ts';
import type { CoopRun } from '../../src/gauntlet/coop.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { makeRng } from '../../src/maths/util.ts';
import type { World } from '../../src/sim/world/world.ts';
import type { Input, Skill } from '../../src/config/types.ts';
import { RELEASE } from './gauntlet-player.ts';
import { isPlayer } from '../../src/online/protocol.ts';
import { BOTH_PLAYERS, PLAYER_2, type PlayerNumber, playerNumber } from '../../src/config/players.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

const SHIPS = ['nova_ascendant', 'concord_explorer'] as const;
const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };

interface Flown {
  world: World | null;
  coop: { run: CoopRun | null };
}

/** Somebody at the keys of ship `i`, as in gauntlet-player.ts: flies like the hard pilot, with chance of their own, until the run has so many wins. */
function keysOf(game: Flown, wins: number): (i: number) => Input {
  const pilots = new Map<number, { world: World; pilot: AIPilot }>();
  return (i) => {
    const { world } = game;
    if (!world || !game.coop.run || game.coop.run.won >= wins) return NO_KEYS;
    let at = pilots.get(i);
    if (at?.world !== world) {
      const apart = Object.create(world, { rng: { value: makeRng(i + 1) } }) as World;
      pilots.set(i, (at = { world, pilot: new AIPilot(apart, world.ships[i], 'hard') }));
    }
    return at.pilot.update();
  };
}

/** The game as released, with two in the gauntlet who lose on purpose after `wins` wins. */
export async function openForTwo(wins: number): Promise<BareGame> {
  const p = await openGame(),
    { game } = p;
  game.release = { id: RELEASE, at: 1, rules: rulesHash(game.config) };
  game.setMode('gauntlet');
  game.coop.setTogether(true);
  SHIPS.forEach((ship, i) => game.choose(playerNumber(i), ship));
  const keys = keysOf(game, wins);
  game.humanInput = (_who: number, _both?: unknown, i = shipNumber(0)) => keys(i);
  return p;
}

/** ...with one, who has a computer as wingman. */
export async function openWithWingman(wins: number, skill: Skill): Promise<BareGame> {
  const p = await openForTwo(wins);
  p.game.coop.addWingman();
  p.game.setSkill(PLAYER_2, skill);
  return p;
}

type Player = Room<BareGame['game']>['host' | 'guest'];

/** Player `i` takes an offer, unless they have. (Of two ways the two pick different ones, and chance decides.) */
function takeAnOffer({ coop }: Player, i: PlayerNumber): void {
  const run = coop.run!;
  if (run.picked[i] === null) coop.choose(i, (run.won + i) % run.choices(i));
}

/** Both browsers' players take theirs, each of them where that browser asks. */
function takeOffersOnline(games: Player[]): void {
  for (const g of games) {
    const me = g.online?.me;
    if (g.coop.run && g.state === 'between' && isPlayer(me)) takeAnOffer(g, me);
  }
}

/** Fly a run to its end at one keyboard, the first one of a few with a win. */
export function flyCoopRun(p: BareGame): void {
  for (let seed = 1; !p.game.coop.toSend; seed++) {
    assert.ok(seed < 12, 'a run with a win');
    flyCoopRunFrom(p, seed);
  }
}

/** Fly the run of this seed to its end at one keyboard. */
export function flyCoopRunFrom({ game }: BareGame, seed: number): void {
  game.startMatch({ seed });
  for (let frames = 0; game.state !== 'over'; frames++) {
    assert.ok(frames < 200_000, 'the run ends');
    if (game.state === 'between') for (const i of BOTH_PLAYERS) takeAnOffer(game, i);
    game.tick(1 / 60);
  }
}

/** The same online, where the real game hosts. */
export async function openOnline(wins: number) {
  const p = await openGame(),
    { game } = p;
  inALine(game.config); // (as the other browsers of these tests have it)
  const other = await browser(),
    r = fighting(await meet(game, other));
  game.release = { id: RELEASE, at: 1, rules: rulesHash(game.config) }; // (only now: the others of these tests are of none)
  for (const g of [game, other]) {
    const keys = keysOf(g as unknown as Flown, wins);
    (g as { humanInput: unknown }).humanInput = (_who: number, _both: unknown, i: number) => keys(i);
  }
  return { p, game, r };
}

/** Fly it to its end. `at`: called before each frame of a fight, the first of them 0. */
export function flyOnlineRun(
  r: Pick<Room<BareGame['game']>, 'host' | 'guest' | 'run' | 'all'>,
  { at }: { at?: (fight: number, frame: number) => void },
): void {
  const { host } = r;
  for (let frames = 0, inFight = 0; host.state !== 'over'; frames++) {
    assert.ok(frames < 200_000, 'the run ends');
    if (host.state === 'between') {
      inFight = 0;
      takeOffersOnline([host, r.guest]);
    } else at?.(host.coop.run!.won, inFight++);
    r.run(1);
  }
}
