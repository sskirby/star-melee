// Whole gauntlet runs flown in the real game, for the tests of the shared leaderboard (not a test file itself).
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { AIPilot } from '../../src/ai/ai.ts';
import { GauntletRun, rulesHash } from '../../src/gauntlet/gauntlet.ts';
import { makeRng } from '../../src/maths/util.ts';
import type { Fight } from '../../src/sim/fight.ts';
import type { Input } from '../../src/config/types.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

/** The release the runs are played on, unless told otherwise. */
export const RELEASE = 'c'.repeat(40);

/** Most tests only need a finished run with a few wins. Flying one as far as it goes takes twice as long, and so does each time it is played again. */
const ENOUGH_WINS = 2;
const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };

/**
 * Somebody at the keys who flies like the hard pilot, but draws no random numbers from the world, as no person does. Lets
 * go of the keys after so many wins, which soon ends the run.
 */
function player(p: BareGame, wins: number): void {
  let flying: Fight | null = null,
    pilot: AIPilot;
  p.game.humanInput = (): Input => {
    if (p.game.gauntlet.run && p.game.gauntlet.run.won >= wins) return NO_KEYS;
    const world = p.game.world!;
    if (world !== flying) {
      flying = world;
      pilot = new AIPilot(Object.create(world, { rng: { value: makeRng(1) } }) as Fight, world.ships[0], 'hard');
    }
    return pilot.update();
  };
}

/** Open the game as released, with somebody at the keys, who loses on purpose after `wins` wins. */
export async function openReleased(wins = ENOUGH_WINS): Promise<BareGame> {
  const p = await openGame(),
    { game } = p;
  game.release = { id: RELEASE, at: 1, rules: rulesHash(game.config) };
  game.setMode('gauntlet');
  game.choose(PLAYER_1, 'nova_ascendant');
  player(p, wins);
  return p;
}

/** Fly a run to its end, on a screen that shows `rate` frames a second. */
export function flyRun({ game }: BareGame, seed: number, rate = 60): void {
  game.startMatch({ seed });
  for (let frames = 0; game.state !== 'over'; frames++) {
    assert.ok(frames < 200_000, 'the run ends');
    if (game.state === 'between') {
      const { won, offers, ways } = game.gauntlet.run!;
      game.gauntlet.choose(won % (offers.length || ways.length));
    }
    game.tick(1 / rate);
  }
}

/** The first of a few runs with at least two wins, in a game that knows of no other run. `wins`: how many the player tries for. */
export async function goodRun(rate?: number, wins = ENOUGH_WINS): Promise<BareGame> {
  for (let seed = 1; seed < 12; seed++) {
    const p = await openReleased(wins); // (a new game each time: a run that fell short would stay in it, waiting to be sent)
    flyRun(p, seed, rate);
    if (p.game.gauntlet.run!.won >= ENOUGH_WINS) return p;
  }
  throw new Error('no run with two wins');
}

/** Make the second fight of a run a mission that nobody at the keys loses, and the third a ship. */
export function withAMissionToFail({ game }: BareGame): void {
  const [first, second, third] = game.config.gauntlet.fights;
  Object.assign(game.config.gauntlet, {
    missions: [{ id: 'jump-ship', worth: 40 }],
    fights: [first, { ...second, stops: ['mission'] }, { ...third, stops: ['ship'] }],
  });
  game.release = { ...game.release, rules: rulesHash(game.config) };
}

/** Fly runs, each from the next seed, until one of them fails a mission. */
export function flyUntilAMissionFails(t: TestContext, fly: (seed: number) => void): void {
  let failed = false;
  const { finishFight: record } = GauntletRun.prototype;
  const recorded = t.mock.method(
    GauntletRun.prototype,
    'finishFight',
    function (this: GauntletRun, ...ended: Parameters<typeof record>) {
      record.apply(this, ended);
      failed ||= this.failed;
    },
  );
  for (let seed = 1; !failed && seed < 12; seed++) fly(seed);
  recorded.mock.restore();
  assert.ok(failed, 'one of them failed');
}
