// What a win's points were made of (src/gauntlet-points.ts), and the line of them between two fights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { inALine } from './helpers.ts';
import { GauntletRun } from '../src/gauntlet.ts';
import { pointsParts } from '../src/gauntlet-points.ts';

/** The numbers in the parts, added up: "Easy pilot 100, weaker ship −12, crew left +31". */
const sum = (parts: string) => parts.split(', ').reduce((n, part) => n + Number(part.split(' ').at(-1)!.replace('−', '-').replace(/[+,]/g, '')), 0);

test('the parts of every win add up to its points, whatever the ship and the stop', async () => {
  const { game: { config } } = await openGame();
  for (const ship of config.ships) {
    const run = new GauntletRun(ship, config, 11);
    while (!run.over) {
      if (run.choosing) { run.take(run.ways.length ? run.won % run.ways.length : 0); continue; }
      run.record(Math.ceil(run.ship.crew / 2));
      if (run.gained.points && !run.ways.length && !run.over) assert.equal(sum(pointsParts(run)), run.gained.points, `${ship.id}: ${pointsParts(run)}`);
    }
  }
});

test('they name the pilot, how the ships compare and the crew left', async () => {
  const { game: { config } } = await openGame();
  inALine(config);
  const talon = config.ships.find((s) => s.id === 'talon_interceptor')!, run = new GauntletRun(talon, config, 5);
  run.record(talon.crew);
  assert.match(pointsParts(run), /^\w+ pilot \d+, (stronger|weaker) ship [+−]\d+, crew left \+\d+$/);
});

test('a stop that brought no points has no parts', async () => {
  const { game: { config } } = await openGame();
  assert.equal(pointsParts(new GauntletRun(config.ships[0], config, 5)), '');
});

test('the screen between two fights shows them under the points', async () => {
  const p = await openGame(), { game } = p;
  inALine(game.config);
  game.setMode('gauntlet');
  game.choose(0, 'talon_interceptor');
  game.startMatch({ seed: 5 });
  p.destroy(1);
  p.assertSays('gauntlet-between', `+${game.gauntlet.run!.gained.points} points`, pointsParts(game.gauntlet.run!));
});
