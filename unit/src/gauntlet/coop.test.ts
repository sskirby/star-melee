// The rules of a gauntlet for two (src/gauntlet/coop.ts). (In the game: integration/gauntlet/coop.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoopRun, coopRecord, parseCoopRuns, withCoopRun, type CoopRecord } from '../../../src/gauntlet/coop.ts';
import { BEST_RUNS, GauntletRun } from '../../../src/gauntlet/gauntlet.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { inALine, readJson, shipById } from '../../support/helpers.ts';
import type { GauntletConfig, Skill } from '../../../src/config/types.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { BOTH_PLAYERS, PLAYER_1, PLAYER_2, type PlayerNumber } from '../../../src/config/players.ts';

const config = inALine(loadConfig(readJson)),
  { ships, gauntlet } = config;
const talon = shipById(ships, 'talon_interceptor'),
  concord = shipById(ships, 'concord_explorer');

const start = (rules: Partial<GauntletConfig> = {}, seed = 5, pair = [concord, talon]) =>
  new CoopRun(pair, { ...config, gauntlet: { ...gauntlet, ...rules } }, seed);
/** Both take the offers at these places. */
const take = (run: CoopRun, a = 0, b = 0) => {
  run.pick(PLAYER_1, a);
  return run.pick(PLAYER_2, b);
};
const names = (run: CoopRun, i: PlayerNumber) => run.offers(i).map((o) => ('repair' in o ? 'repair' : o.upgrade.id));

test("each fight brings two ships with scores in the range of a run for one, none twice, and neither player's own", () => {
  for (let seed = 0; seed < 30; seed++) {
    const run = start({}, seed),
      pairs = gauntlet.fights.map((_, i) => run.runs.map((r) => r.opponents[i]));
    const all = pairs.flat();
    assert.equal(new Set(all).size, 2 * gauntlet.fights.length);
    assert.ok(!all.includes(talon) && !all.includes(concord));
    // (With two ships gone, and some that score as an earlier fight, a range can run dry: then the nearest score comes.)
    pairs.forEach((pair, i) => {
      const [min, max] = gauntlet.fights[i].score;
      for (const s of pair)
        assert.ok(s.score >= min - 2 && s.score <= max + 2, `fight ${i + 1}: ${s.id} scores ${s.score}`);
    });
  }
});

test('a mod with a single ship has a run for two as well', () => {
  const run = new CoopRun([talon, talon], { ...config, ships: [talon] }, 1);
  assert.deepEqual(run.fight.ships, [talon, talon]);
  assert.equal(run.length, gauntlet.fights.length);
});

/** The second fight: 7 and 5 crew were left of the first, then player 1 took an upgrade and player 2 the repair. */
function secondFight() {
  const run = start();
  run.finishFight([7, 5]);
  const repairs = run.runs.map((r) => (r.offers[0] as { repair: number }).repair);
  take(run, 1, 0);
  return { run, repairs };
}

test("a fight starts with the two players' ships on one side and the pair on the other", () => {
  const { run } = secondFight(),
    { seats, teamFleets } = run.start,
    flown = seats.map((s) => s.ship);
  assert.deepEqual(flown, [run.runs[0].ship, run.runs[1].ship, ...run.fight.ships]);
  assert.deepEqual(teamFleets, [flown.slice(0, 2), flown.slice(2)]);
  assert.deepEqual(
    seats.map((s) => s.side),
    [OURS, OURS, THEIRS, THEIRS],
  );
});

test('each of the two starts a fight with their own crew, and the pair with a full one', () => {
  const { run, repairs } = secondFight(),
    { seats } = run.start;
  assert.equal(seats[1].crew, 5 + 3 + repairs[1], 'what was left, a fifth back, and the repair');
  assert.deepEqual(
    seats.slice(2).map((s) => s.crew),
    [undefined, undefined],
  );
});

test('each of the two starts a fight with their own upgrades', () => {
  const { run } = secondFight();
  assert.equal(run.runs[0].upgrades.length, 1);
  assert.equal(run.runs[1].upgrades.length, 0);
});

test("the pair flies at the fight's skill, among its hazards", () => {
  const { seats, hazards } = secondFight().run.start,
    { skill, hazards: expected } = gauntlet.fights[1];
  assert.deepEqual([seats[2].skill, seats[3].skill, hazards], [skill, skill, expected]);
});

test('every fight has a seed of its own', () => {
  assert.notEqual(secondFight().run.start.seed, start().fight.seed);
});

/** A first fight that player 1 won, and in which player 2's ship was lost. */
function oneTowed(): CoopRun {
  const run = start({ towedCrew: 0.25 });
  run.finishFight([9, 0]);
  return run;
}

test('a ship lost in a fight that its partner wins is towed home with a little crew, and the run goes on', () => {
  const run = oneTowed();
  assert.deepEqual([run.won, run.lost, run.over], [1, false, false]);
  assert.deepEqual(run.towed, [false, true]);
  assert.equal(run.runs[1].crew, 3 + 3, 'a quarter of 12, and the fifth that every win brings');
  assert.equal(run.runs[0].crew, 9 + 4);
});

test('who was towed home is only about the last fight', () => {
  const run = oneTowed();
  take(run);
  run.finishFight([4, 4]);
  assert.deepEqual(run.towed, [false, false]);
});

test('as shipped a towed ship has about a quarter of its crew', () => {
  const run = start();
  run.finishFight([0, 5]);
  assert.equal(run.runs[0].crew, 5, 'of 20');
});

test('a towed ship never comes home with nobody aboard', () => {
  const bare = start({ towedCrew: 0, crewBackPerWin: 0 });
  bare.finishFight([0, 5]);
  assert.equal(bare.runs[0].crew, 1);
});

/** A run that lost both ships in its second fight. `points`: what it had before that. */
function bothLost() {
  const run = start();
  run.finishFight([9, 9]);
  take(run);
  const { points } = run;
  run.finishFight([0, 0]);
  return { run, points };
}

test('with both ships lost the run is over, whatever they took along', () => {
  const { run, points } = bothLost();
  assert.deepEqual([run.over, run.lost, run.cleared, run.won, run.points], [true, true, false, 1, points]);
  assert.deepEqual(run.towed, [false, false]);
});

test('nothing changes a run after it is over', () => {
  const { run } = bothLost();
  run.finishFight([9, 9]);
  assert.equal(run.won, 1);
});

/** The points of a run for one with this player's ship and the same opponents, for a first fight won with this crew. */
function pointsAlone({ base, opponents }: GauntletRun, crew: number): number {
  const run = new GauntletRun(base, config, 1, opponents);
  run.finishFight(crew);
  return run.points;
}

test('the score is what both would have got for beating their ship of the pair', () => {
  const run = start();
  run.finishFight([20, 6]);
  const [first, second] = run.runs;
  assert.equal(run.points, pointsAlone(first, 20) + pointsAlone(second, 6));
  assert.equal(run.gained, run.points);
});

/** Both ships have won every fight but the last. */
function beforeLastFight() {
  const run = start();
  while (run.won < run.length - 1) {
    run.finishFight([9, 9]);
    take(run);
  }
  return run;
}

test('all eight won clears it, with one ship lost in the last fight too', () => {
  const run = beforeLastFight();
  run.finishFight([5, 0]);
  assert.deepEqual([run.cleared, run.lost, run.won, run.towed[1]], [true, false, gauntlet.fights.length, true]);
});

/** The offers after a first fight that both came through. */
function choosing() {
  const run = start();
  run.finishFight([5, 5]);
  return run;
}
/** Both have picked, player 2 after changing their mind, so what they took counts. `second`: player 2's last pick. */
function bothPicked() {
  const run = choosing(),
    second = names(run, PLAYER_2)[2];
  run.pick(PLAYER_2, 0);
  run.pick(PLAYER_2, 2);
  assert.equal(run.pick(PLAYER_1, 0), true, 'the second pick starts the fight');
  return { run, second };
}

test('the two are not offered the same', () => {
  const run = choosing();
  assert.notDeepEqual(names(run, PLAYER_1), names(run, PLAYER_2));
});

test('the fight waits for both to pick', () => {
  const run = choosing();
  assert.equal(run.pick(PLAYER_1, 1), false);
  assert.deepEqual(run.picked, [1, null]);
});

test('an offer picked again is taken back', () => {
  const run = choosing();
  run.pick(PLAYER_1, 1);
  assert.equal(run.pick(PLAYER_1, 1), false);
  assert.deepEqual(run.picked, [null, null]);
});

test('an offer that is not there cannot be picked', () => {
  const run = choosing();
  assert.equal(run.pick(PLAYER_2, 9), false);
  assert.deepEqual(run.picked, [null, null]);
});

test('once both have picked, each gets what they picked last', () => {
  const { run, second } = bothPicked();
  assert.deepEqual([run.runs[0].repairs, run.runs[1].upgrades.map((u) => u.id)], [1, [second]]);
  assert.deepEqual(run.picked, [null, null]);
});

test('should the next fight fail to start, both can only say again that they are ready', () => {
  const { run } = bothPicked();
  assert.deepEqual([names(run, PLAYER_1), names(run, PLAYER_2)], [['repair'], ['repair']]);
  assert.equal(take(run), true);
  assert.equal(run.runs[0].repairs, 1, 'nothing more is repaired');
});

test('each is offered their own signature, and the special of their ship of the beaten pair', () => {
  const run = start({ signature: 1, graft: 1, upgrades: [] }, 6),
    beaten = run.fight.ships;
  run.finishFight([20, 12]);
  assert.deepEqual(
    BOTH_PLAYERS.map((i) => names(run, i).filter((id) => id !== 'repair')),
    [
      [`signature:${concord.id}`, `graft:${beaten[0].id}`],
      [`signature:${talon.id}`, `graft:${beaten[1].id}`],
    ],
  );
});

test('the computer that flies for a player never takes a graft for them', () => {
  const run = start({ signature: 0, graft: 1, upgrades: [] }, 6);
  run.finishFight([20, 12]);
  assert.ok(names(run, PLAYER_2)[1].startsWith('graft:'));
  assert.equal(run.computersPick(PLAYER_2), 0);
});

/** All that a run with this seed shows, played through in one way. */
function playedThrough(seed: number): unknown[] {
  const run = start({}, seed),
    told: unknown[] = [];
  while (!run.over) {
    const { fight } = run;
    run.finishFight([9, 0]);
    told.push(
      fight.ships.map((s) => s.id),
      fight.seed,
      names(run, PLAYER_1),
      names(run, PLAYER_2),
      run.points,
    );
    if (!run.over) take(run, 1, 1);
  }
  return told;
}

test('a run played the same way from the same seed is the same', () => {
  assert.deepEqual(playedThrough(5), playedThrough(5));
});

test('a run played the same way from another seed is not the same', () => {
  assert.notDeepEqual(playedThrough(5), playedThrough(6));
});

/** A run for two after one fight, and what is kept of it. */
function keptRun() {
  const run = start();
  run.finishFight([5, 5]);
  take(run, 1, 0);
  return { run, kept: coopRecord(run, 100) };
}

test('the best runs for two are kept with both ships and what each picked', () => {
  const { run, kept } = keptRun(),
    { points } = run;
  assert.deepEqual(kept, {
    at: 100,
    points,
    won: 1,
    of: 8,
    ship: concord.id,
    upgrades: run.runs[0].upgrades.map((u) => u.id),
    repairs: 0,
    partner: { ship: talon.id, upgrades: [], repairs: 1 },
  });
  assert.deepEqual(parseCoopRuns(JSON.stringify([kept])), [kept]);
});

test('the list of best runs for two holds the best, best first', () => {
  const { kept } = keptRun();
  const many = Array.from({ length: BEST_RUNS + 3 }, (_, at): CoopRecord => ({ ...kept, at, points: at }));
  const list = many.reduce<CoopRecord[]>(withCoopRun, []);
  assert.deepEqual([list.length, list[0].at], [BEST_RUNS, BEST_RUNS + 2]);
});

/** A kept run as it is saved, that makes sense. */
const SAVED: CoopRecord = {
  at: 1,
  points: 5,
  won: 1,
  of: 8,
  ship: 'a',
  upgrades: [],
  repairs: 0,
  partner: { ship: 'b', upgrades: ['x'], repairs: 2 },
};

test('a saved run that makes no sense is left out of the list', () => {
  const bad = [
    null,
    3,
    {},
    { ...SAVED, partner: undefined },
    { ...SAVED, partner: null },
    { ...SAVED, partner: { upgrades: [] } },
    { ...SAVED, partner: { ship: 4 } },
    { ...SAVED, points: -1 },
  ];
  assert.deepEqual(parseCoopRuns(JSON.stringify([...bad, SAVED])), [SAVED]);
});

test('a saved partner of whom only the ship is told has no upgrades or repairs', () => {
  const own = { ...SAVED, upgrades: ['y'], repairs: 3 };
  assert.deepEqual(parseCoopRuns(JSON.stringify([{ ...own, partner: { ship: 'b' } }])), [
    { ...own, partner: { ship: 'b', upgrades: [], repairs: 0 } },
  ]);
});

test('a saved text that is no list of runs reads as an empty one', () => {
  for (const text of [null, '', '{', '{}', '7']) assert.deepEqual(parseCoopRuns(text), []);
});

// ---------------------------------------------------------------- with a computer as wingman

const withWingman = (skill: Skill = 'hard') => new CoopRun([concord, talon], config, 5, { wingman: skill });

test('a wingman flies the second ship as well as was picked, whoever comes', () => {
  const { seats } = withWingman().start;
  assert.deepEqual(
    seats.map((s) => [!!s.human, s.skill]),
    [
      [true, undefined],
      [false, 'hard'],
      [false, gauntlet.fights[0].skill],
      [false, gauntlet.fights[0].skill],
    ],
  );
  assert.equal(seats[1].name, 'Wingman');
});

test('a wingman changes nothing of who comes, or of what is offered', () => {
  const [alone, together] = [withWingman(), start()];
  assert.deepEqual(alone.fight.ships, together.fight.ships);
  for (const run of [alone, together]) run.finishFight([7, 5]);
  assert.deepEqual(
    [names(alone, PLAYER_1), names(alone, PLAYER_2)],
    [names(together, PLAYER_1), names(together, PLAYER_2)],
  );
});

test('the best runs say how well the wingman flew', () => {
  const run = withWingman();
  run.finishFight([7, 5]);
  const kept = coopRecord(run, 100);
  assert.equal(kept.partner.computer, 'hard');
  assert.deepEqual(parseCoopRuns(JSON.stringify([kept])), [kept]);
});

test('a level that there is none of is left out of a saved run', () => {
  const { kept } = keptRun(),
    saved = { ...kept, partner: { ...kept.partner, computer: 'superb' } };
  assert.deepEqual(parseCoopRuns(JSON.stringify([saved])), [kept]);
});
