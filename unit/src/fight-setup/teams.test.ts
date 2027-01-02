import { seated } from '../sim/arena.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import {
  rollTeam,
  rerollTeam,
  resultOf,
  teamScore,
  checkTeam,
  checkDuelResult,
  teamFits,
} from '../../../src/fight-setup/teams.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { cpuTime, readJson, shipById } from '../../support/helpers.ts';
import type { Slot } from '../../../src/config/types.ts';

const { game, ships, teams: rules } = loadConfig(readJson);
const byId = (id: string) => shipById(ships, id);
const quiet = { ...game, asteroids: { ...game.asteroids, count: [0, 0] as [number, number] } };

/** No ship comes again before `gap` others have. */
function assertSpaced(team: readonly string[], gap: number) {
  team.forEach((id, i) =>
    assert.ok(!team.slice(Math.max(0, i - gap), i).includes(id), `${id} repeats within ${gap} places`),
  );
}

test('teams.json loads with defaults', () => {
  assert.equal(typeof rules.defaultBudget, 'number');
  assert.ok(rules.minBudget <= rules.defaultBudget && rules.defaultBudget <= rules.maxBudget);
});

test('rules that ask for endless draws still get a team soon', () => {
  const began = cpuTime();
  assert.ok(rollTeam(ships, 100, { ...rules, drawAttempts: 1e7 }, makeRng(1)).length);
  assert.ok(cpuTime() - began < 5000); // (half a minute, if it tried them all)
});

test('a drawn team fits its budget and uses most of it', () => {
  const rng = makeRng(7);
  const cheapest = Math.min(...ships.map((s) => s.score));
  for (const budget of [40, 75, 100, 150, 250]) {
    for (let k = 0; k < 20; k++) {
      const team = rollTeam(ships, budget, rules, rng);
      const total = teamScore(team, byId);
      assert.ok(total <= budget, `${total} > ${budget}`);
      assert.ok(budget - total < cheapest, `left ${budget - total} unspent, a ${cheapest}-point ship would fit`);
      assertSpaced(team, rules.duplicateGap);
    }
  }
});

/** How often each team came up in so many draws, whatever the order of its ships. */
function timesDrawn(budget: number, draws: number, rng: ReturnType<typeof makeRng>) {
  const times = new Map<string, number>();
  for (let k = 0; k < draws; k++) {
    const team = rollTeam(ships, budget, rules, rng).sort().join();
    times.set(team, (times.get(team) ?? 0) + 1);
  }
  return times;
}

test('a small budget does not get the same ships every time', () => {
  const rng = makeRng(7),
    draws = 300;
  for (let budget = rules.minBudget; budget <= 45; budget += rules.budgetStep) {
    const times = timesDrawn(budget, draws, rng);
    assert.ok(Math.max(...times.values()) < draws / 2, `${budget} points: ${JSON.stringify([...times])}`);
  }
});

test('a team just within the slack counts, with decimal scores too', () => {
  const two = [
    { id: 'a', score: 14.1 },
    { id: 'b', score: 16.1 },
  ];
  const drawn = new Set(
    Array.from({ length: 50 }, (_, k) => rollTeam(two, 17, { ...rules, drawSlack: 2 }, makeRng(k))[0]),
  );
  assert.deepEqual([...drawn].sort(), ['a', 'b']);
});

test('the ships kept stay in their places while the others are drawn anew', () => {
  const team = rollTeam(ships, 100, rules, makeRng(3)),
    others = new Set<string>();
  for (let seed = 0; seed < 100; seed++) {
    const next = rerollTeam(ships, 100, rules, { team, kept: [1, 3] }, makeRng(seed));
    assert.deepEqual([next.kept, next.team[1], next.team[3]], [[1, 3], team[1], team[3]]);
    assert.ok(teamFits(next.team, 100, ships, rules) && 100 - teamScore(next.team, byId) < 14, `${next.team}`);
    others.add(next.team[0]);
  }
  assert.ok(others.size > 10, `${others.size} ships came first`);
});

test('the last ship stays too if it is kept, though dearer ships drawn before it may leave no room for it', () => {
  // A draw without those counts.
  const long = ['iron_swarm', 'veiled_crescent', 'paradox_box', 'scrap_crusher', 'tomb_scythe'];
  for (let seed = 0; seed < 300; seed++)
    assert.deepEqual(rerollTeam(ships, 100, rules, { team: long, kept: [4] }, makeRng(seed)).kept, [4], `seed ${seed}`);
});

/** Three ships, which the budgets below are too small for. */
const KEPT_THREE = ['talon_interceptor', 'red_marlin', 'basilica_dreadnought'];
/** The ships of the game once the first of those is no longer there. */
const firstGone = ships.filter((s) => s.id !== KEPT_THREE[0]);
const redrawn = (roster: typeof ships, budget: number, kept: number[]) =>
  rerollTeam(roster, budget, rules, { team: KEPT_THREE, kept }, makeRng(1));

test('a budget too small for the ships kept lets go of the last of them', () => {
  const [first, second] = KEPT_THREE.map((id) => byId(id).score);
  const next = redrawn(ships, first + second, [0, 1, 2]);
  assert.deepEqual(next, { team: KEPT_THREE.slice(0, 2), kept: [0, 1] });
});

test('a budget too small for the only ship kept lets go of it', () => {
  assert.deepEqual(redrawn(ships, 5, [0]).kept, []);
});

test('a ship kept that is no longer there is let go', () => {
  assert.deepEqual(redrawn(firstGone, 60, [0]).kept, []);
});

test('the other ships kept stay when one of them is no longer there', () => {
  const left = redrawn(firstGone, 60, [0, 1]);
  assert.deepEqual(
    left.kept.map((at) => left.team[at]),
    [KEPT_THREE[1]],
  );
});

test('decimal scores that just fit are not let go for how they add up', () => {
  const scores = { a: 2.6, b: 0.6, c: 2.8 },
    all = Object.entries(scores).map(([id, score]) => ({ id, score })),
    team = ['a', 'b', 'c', 'a', 'b', 'c'];
  const three = { ...rules, duplicateGap: 2 };
  assert.ok(teamFits(team, 12, all, three));
  assert.deepEqual(rerollTeam(all, 12, three, { team, kept: [0, 1, 3, 5] }, makeRng(0)), { team, kept: [0, 1, 3, 5] });
});

test('letting go of many ships at once takes no longer than a few draws', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `s${i}`, score: 4 })),
    endless = { ...rules, drawAttempts: 1000 };
  const team = many.slice(0, 64).map((s) => s.id),
    kept = team.map((_, at) => at),
    began = cpuTime();
  assert.equal(rerollTeam(many, 20, endless, { team, kept }, makeRng(1)).kept.length, 5);
  assert.ok(cpuTime() - began < 300); // (over 600 ms, a round of draws for each)
});

test('draws are random but repeatable from a seed', () => {
  const a = rollTeam(ships, 100, rules, makeRng(1));
  const b = rollTeam(ships, 100, rules, makeRng(1));
  const c = rollTeam(ships, 100, rules, makeRng(2));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('a budget below every ship still gets the cheapest one', () => {
  const team = rollTeam(ships, 1, rules, makeRng(1));
  assert.equal(team.length, 1);
  assert.equal(byId(team[0]).score, Math.min(...ships.map((s) => s.score)));
});

test('however far a budget goes, the team drawn is one the other player takes online', () => {
  const cheap = [
    { id: 'a', score: 1 },
    { id: 'b', score: 1 },
  ];
  const team = rollTeam(cheap, 500, { ...rules, allowDuplicates: true, duplicateGap: 0 }, makeRng(1));
  assert.deepEqual(
    checkTeam(team, () => true),
    team,
  );
});

const twoShips = [ships[0], ships[1]],
  /** Room for each of the two three times. */
  thriceBoth = (ships[0].score + ships[1].score) * 3;

test('a ship comes twice only when duplicates are allowed', () => {
  assert.equal(rollTeam(twoShips, thriceBoth, { ...rules, allowDuplicates: false }, makeRng(1)).length, 2);
  assert.ok(
    rollTeam(twoShips, thriceBoth, { ...rules, allowDuplicates: true, duplicateGap: 0 }, makeRng(1)).length >= 5,
  );
});

test('with only two ships to choose from and a gap of 1, they alternate', () => {
  const alt = rollTeam(twoShips, thriceBoth, { ...rules, allowDuplicates: true, duplicateGap: 1 }, makeRng(1));
  assertSpaced(alt, 1);
});

test('with five ships and a gap of 3, every four in a row are all different', () => {
  const five = ships.slice(0, 5);
  for (let k = 0; k < 20; k++) {
    const t = rollTeam(five, 400, { ...rules, allowDuplicates: true, duplicateGap: 3 }, makeRng(k));
    assert.ok(t.length > 5);
    for (let i = 0; i + 4 <= t.length; i++) assert.equal(new Set(t.slice(i, i + 4)).size, 4);
  }
});

/** A world whose two ships start with these. */
const carriedOver = (with_: Parameters<typeof seated>[1]) =>
  new Fight(quiet, seated([ships[0], ships[1]], with_), { seed: 1 });

test('a world can start ships with carried-over crew', () => {
  const [first] = carriedOver({ crew: [3, null] }).ships;
  assert.equal(first.crew, 3);
});

test('a ship with nothing carried over starts with all its crew and energy', () => {
  const [, second] = carriedOver({ crew: [3, null] }).ships;
  assert.equal(second.crew, ships[1].crew);
  assert.equal(second.energy, ships[1].energy.max);
});

test("a mod's or another player's odd numbers are held to what the ship can have", () => {
  const odd = carriedOver({ crew: [0, 999] });
  assert.deepEqual(
    odd.ships.map((s) => s.crew),
    [1, ships[1].crewMax ?? ships[1].crew],
  );
});

/** A ship that launches crewed drones has sent them out, and then won. `before`: the crew it had with them aboard. */
function wonWithDronesOut() {
  const carrier = ships.find((s) => [s.primary, s.secondary].some((a) => a?.type === 'summon' && a.crewFromShip));
  assert.ok(carrier, 'some ship launches crewed drones');
  const w = new Fight(quiet, [carrier, ships[0]], { seed: 1 });
  const s = w.ships[0];
  const before = s.crew;
  const slot: Slot = carrier.primary?.type === 'summon' && carrier.primary.crewFromShip ? 'primary' : 'secondary';
  w.step([{ [slot]: true }]);
  assert.ok(s.crew < before, 'launch took crew');
  w.damageShip(w.ships[1], 999);
  return { w, s, before };
}

test('crew out in crewed drones counts as aboard when a fight ends', () => {
  const { w, before } = wonWithDronesOut();
  assert.equal(resultOf(w).crew[0], before);
});

test('crew out in drones never counts for more than the ship holds', () => {
  const { w, s } = wonWithDronesOut();
  s.crew = s.crewMax - 1; // crew it gained while they were out
  assert.equal(resultOf(w).crew[0], s.crewMax);
});

test('online: a team from the other player must be known ship ids', () => {
  const isShip = (id: string) => ships.some((s) => s.id === id);
  const good = [ships[0].id, ships[1].id];
  assert.deepEqual(checkTeam(good, isShip), good);
  for (const bad of [
    null,
    'x',
    [],
    ['<img src=x onerror=alert(1)>'],
    [ships[0].id, 5],
    [{ toString: () => ships[0].id }],
    ['__proto__'],
    Array(65).fill(ships[0].id),
  ]) {
    assert.equal(checkTeam(bad, isShip), null, JSON.stringify(bad));
  }
});

test('online: every team that is rolled fits its budget', () => {
  const rng = makeRng(11);
  for (const budget of [rules.minBudget, 1, 40, 100, 250, rules.maxBudget]) {
    for (let k = 0; k < 20; k++) {
      const team = rollTeam(ships, budget, rules, rng);
      assert.ok(teamFits(team, budget, ships, rules), `${team} for ${budget}`);
    }
  }
  const noDupes = { ...rules, allowDuplicates: false };
  assert.ok(teamFits(rollTeam(ships, 200, noDupes, rng), 200, ships, noDupes));
});

const cheapestFirst = ships.slice().sort((a, b) => a.score - b.score);
const cheap = cheapestFirst[0],
  dear = cheapestFirst[cheapestFirst.length - 1];
const GAP = 2,
  between = cheapestFirst.slice(1, 1 + GAP).map((s) => s.id);
/** A team that takes the cheapest ship twice, with `GAP` other ships between the copies. */
const spaced = [cheap.id, ...between, cheap.id];
const dupes = { ...rules, allowDuplicates: true, duplicateGap: GAP };

test('online: a team over its budget by one point is refused', () => {
  const team = [dear.id, cheapestFirst[1].id],
    cost = dear.score + cheapestFirst[1].score;
  assert.ok(teamFits(team, cost, ships, rules));
  assert.ok(!teamFits(team, cost - 1, ships, rules));
});

test('online: the whole roster is refused on a small budget', () => {
  assert.ok(
    !teamFits(
      ships.map((s) => s.id),
      100,
      ships,
      rules,
    ),
  );
});

test('online: a budget below every ship still allows one cheapest ship, but not a dearer one', () => {
  assert.ok(teamFits([cheap.id], cheap.score - 1, ships, rules));
  assert.ok(!teamFits([dear.id], cheap.score - 1, ships, rules));
});

test('online: a ship may come again after duplicateGap other ships, and no sooner', () => {
  assert.ok(teamFits(spaced, 999, ships, dupes));
  assert.ok(!teamFits([cheap.id, ...between.slice(1), cheap.id], 999, ships, dupes));
});

test('online: a repeated ship is refused with duplicates off', () => {
  assert.ok(!teamFits(spaced, 999, ships, { ...dupes, allowDuplicates: false }));
});

test('online: a ship that the game does not have is refused', () => {
  assert.ok(!teamFits(['no-such-ship'], 999, ships, rules));
});

test('drawing a team ends even if its ships cost nothing', () => {
  const team = rollTeam(
    [
      { id: 'a', score: 0 },
      { id: 'b', score: 1e-6 },
    ],
    100,
    { allowDuplicates: true, duplicateGap: 0, drawAttempts: 2 },
    makeRng(1),
  );
  assert.ok(
    checkTeam(team, () => true),
    `${team.length} ships`,
  );
});

test('online: the other player accepts the result of a ship with half a crew', () => {
  const w = new Fight(quiet, [{ ...ships[0], crew: 0.5, crewMax: 0.5 }, ships[1]], { seed: 1 });
  const result = resultOf(w);
  assert.equal(result.crew[0], 0.5);
  assert.ok(checkDuelResult(result, w.ships));
});

test("online: a duel result must be crew within each ship's limits", () => {
  const limits = [{ crewMax: 20 }, { crewMax: 12 }];
  assert.deepEqual(checkDuelResult({ crew: [5, 0], more: 'left out' }, limits), { crew: [5, 0] });
  assert.deepEqual(checkDuelResult({ crew: [0, 12] }, limits), { crew: [0, 12] });
  // A tweaked ship can have half a crew: the guest used to ignore the result, and wait for ever.
  assert.deepEqual(checkDuelResult({ crew: [2.5, 0] }, limits)?.crew, [2.5, 0]);
  for (const bad of [
    {},
    { crew: '<img src=x onerror=alert(1)>' },
    { crew: ['<b>5</b>', 0] },
    { crew: [5] },
    { crew: [5, 0, 1] },
    { crew: [-1, 0] },
    { crew: [21, 0] },
    { crew: [NaN, 0] },
    { crew: [Infinity, 0] },
  ])
    assert.equal(checkDuelResult(bad, limits), null, JSON.stringify(bad));
});

test('every drawn team fits its budget when scores are in tenths', () => {
  const rng = makeRng(5);
  const tenths = ships.map((s, i) => ({ id: s.id, score: s.score + (i % 10) / 10 }));
  for (const budget of [60, 75, 100, 150]) {
    for (let k = 0; k < 200; k++) {
      const team = rollTeam(tenths, budget, rules, rng);
      assert.ok(teamFits(team, budget, tenths, rules), `${team} for ${budget}`);
    }
  }
});
