// What a win's points were made of (src/gauntlet/gauntlet-points.ts), and the line of them between two fights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { GauntletRun } from '../../src/gauntlet/gauntlet.ts';
import { pointsParts } from '../../src/gauntlet/gauntlet-points.ts';
import type { ShipConfig, StopKind, Skill } from '../../src/config/types.ts';
import type { RunConfig } from '../../src/gauntlet/gauntlet.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

/** The numbers in the parts, added up: "Easy pilot 100, weaker ship −12, crew left +31". */
const sum = (parts: string) =>
  parts.split(', ').reduce((n, part) => n + Number(part.split(' ').at(-1)!.replace('−', '-').replace(/[+,]/g, '')), 0);

/**
 * The points of each win of a run of this ship, and what they are said to be made of. Half the crew is left each time.
 * (A win that ends the run, or leaves a way to choose, shows no parts.)
 */
function winsOf(ship: ShipConfig, config: RunConfig): { points: number; parts: string }[] {
  const run = new GauntletRun(ship, config, 11),
    wins: { points: number; parts: string }[] = [];
  while (!run.over) {
    if (run.choosing) {
      run.take(run.ways.length ? run.won % run.ways.length : 0);
      continue;
    }
    run.finishFight(Math.ceil(run.ship.crew / 2));
    if (run.gained.points && !run.ways.length && !run.over)
      wins.push({ points: run.gained.points, parts: pointsParts(run) });
  }
  return wins;
}

test('the parts of every win add up to its points, whatever the ship and the stop', async () => {
  const {
    game: { config },
  } = await openGame();
  for (const ship of config.ships)
    for (const { points, parts } of winsOf(ship, config)) assert.equal(sum(parts), points, `${ship.id}: ${parts}`);
});

/** A run with these at its first stop, after a win with all the crew. `skill`: how well the opponent flies, if not as at any first stop. */
async function won(ship: string, stop: { stops?: StopKind[]; boss?: true; skill?: Skill } = {}) {
  const {
    game: { config },
  } = await openGame();
  inALine(config);
  const [first, , , boss] = (await openGame()).game.config.gauntlet.fights;
  Object.assign(
    config.gauntlet.fights[0],
    stop.stops && { stops: stop.stops },
    stop.boss && { stops: boss.stops, boss: boss.boss },
    { skill: stop.skill ?? first.skill },
  );
  const own = config.ships.find((s) => s.id === ship)!,
    run = new GauntletRun(own, config, 5);
  run.finishFight(own.crew);
  return run;
}

test('a weaker opponent takes points off', async () => {
  assert.equal(pointsParts(await won('talon_interceptor')), 'Easy pilot 100, weaker ship −18, crew left +41');
});

test('a stronger opponent adds points', async () => {
  assert.equal(pointsParts(await won('iron_swarm')), 'Easy pilot 100, stronger ship +29, crew left +64');
});

test('a better pilot is worth more points', async () => {
  const parts = pointsParts(await won('talon_interceptor', { skill: 'hard' }));
  assert.ok(parts.startsWith('Hard pilot 300, '), parts);
});

test('a boss is called one', async () => {
  assert.match(pointsParts(await won('talon_interceptor', { boss: true })), /, boss \+\d+,/);
});

test('a mission is called one', async () => {
  assert.match(pointsParts(await won('talon_interceptor', { stops: ['mission'] })), /, mission [+−]\d+,/);
});

test('a stop that brought no points has no parts', async () => {
  const {
    game: { config },
  } = await openGame();
  assert.equal(pointsParts(new GauntletRun(config.ships[0], config, 5)), '');
});

test('the screen between two fights shows them under the points', async () => {
  const p = await openGame(),
    { game } = p;
  inALine(game.config);
  game.setMode('gauntlet');
  game.choose(PLAYER_1, 'talon_interceptor');
  game.startMatch({ seed: 5 });
  p.destroy(1);
  p.assertSays('gauntlet-between', `+${game.gauntlet.run!.gained.points} points`, pointsParts(game.gauntlet.run!));
});

/** Pick until nothing more is offered, which leaves the choice of a way. */
function takeAllOffers({ gauntlet }: Awaited<ReturnType<typeof openGame>>['game']): void {
  while (gauntlet.run!.offers.length) gauntlet.choose(0);
}

test('nothing is made of the points over the choice of a way', async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch({ seed: 5 });
  p.destroy(1);
  takeAllOffers(game);
  assert.ok(game.gauntlet.run!.ways.length, 'this seed has a choice of way');
  assert.ok(!p.html('id="gauntlet-between"').includes('points-parts'));
});

test("in a gauntlet for two each player's card shows their own", async () => {
  const p = await openGame(),
    { game } = p;
  inALine(game.config);
  game.setMode('gauntlet');
  game.coop.setTogether(true);
  game.startMatch({ seed: 5 });
  p.destroy(2, 3);
  const [one, two] = game.coop.run!.runs;
  p.assertSays('gauntlet-between', pointsParts(one), pointsParts(two));
  p.assertSays('announcer', pointsParts(one), pointsParts(two));
});

test('a next fight that fails to start leaves no parts, which would be about that one', async (t) => {
  const p = await openGame(),
    { game } = p;
  inALine(game.config);
  game.setMode('gauntlet');
  game.startMatch({ seed: 5 });
  p.destroy(1);
  t.mock.method(game, 'newWorld', () => {
    throw new Error('no fight');
  });
  assert.throws(() => {
    while (game.state === 'between') game.gauntlet.choose(0);
  });
  game.render();
  for (const place of ['gauntlet-between', 'announcer']) assert.ok(!p.text(place).includes(' pilot '), place);
});
