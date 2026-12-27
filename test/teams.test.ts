import { seated } from './arena.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { drawTeam, redrawTeam, teamScore, TeamMatch, checkTeam, checkDuelResult, teamFits } from '../src/teams.ts';
import { makeRng } from '../src/util.ts';
import { cpuTime, readJson, shipById } from './helpers.ts';
import type { Slot } from '../src/types.ts';

const { game, ships, teams: rules } = await loadConfig(readJson);
const byId = (id: string) => shipById(ships, id);
const quiet = { ...game, asteroids: { ...game.asteroids, count: [0, 0] as [number, number] } };

test('teams.json loads with defaults', () => {
  assert.equal(typeof rules.defaultBudget, 'number');
  assert.ok(rules.minBudget <= rules.defaultBudget && rules.defaultBudget <= rules.maxBudget);
});

test('rules that ask for endless draws still get a team soon', () => {
  const began = cpuTime();
  assert.ok(drawTeam(ships, 100, { ...rules, drawAttempts: 1e7 }, makeRng(1)).length);
  assert.ok(cpuTime() - began < 5000); // (half a minute, if it tried them all)
});

test('a drawn team fits its budget and uses most of it', () => {
  const rng = makeRng(7);
  const cheapest = Math.min(...ships.map((s) => s.score));
  for (const budget of [40, 75, 100, 150, 250]) {
    for (let k = 0; k < 20; k++) {
      const team = drawTeam(ships, budget, rules, rng);
      const total = teamScore(team, byId);
      assert.ok(total <= budget, `${total} > ${budget}`);
      assert.ok(budget - total < cheapest, `left ${budget - total} unspent, a ${cheapest}-point ship would fit`);
      team.forEach((id, i) => assert.ok(!team.slice(Math.max(0, i - rules.duplicateGap), i).includes(id), `${id} repeats within ${rules.duplicateGap} places`));
    }
  }
});

test('a small budget does not get the same ships every time', () => {
  const rng = makeRng(7), draws = 300;
  for (let budget = rules.minBudget; budget <= 45; budget += rules.budgetStep) {
    const times = new Map<string, number>();
    for (let k = 0; k < draws; k++) {
      const team = drawTeam(ships, budget, rules, rng).sort().join();
      times.set(team, (times.get(team) ?? 0) + 1);
    }
    assert.ok(Math.max(...times.values()) < draws / 2, `${budget} points: ${JSON.stringify([...times])}`);
  }
});

test('a team just within the slack counts, with decimal scores too', () => {
  const two = [{ id: 'a', score: 14.1 }, { id: 'b', score: 16.1 }];
  const drawn = new Set(Array.from({ length: 50 }, (_, k) => drawTeam(two, 17, { ...rules, drawSlack: 2 }, makeRng(k))[0]));
  assert.deepEqual([...drawn].sort(), ['a', 'b']);
});

test('the ships kept stay in their places while the others are drawn anew', () => {
  const team = drawTeam(ships, 100, rules, makeRng(3)), others = new Set<string>();
  for (let seed = 0; seed < 100; seed++) {
    const next = redrawTeam(ships, 100, rules, { team, kept: [1, 3] }, makeRng(seed));
    assert.deepEqual([next.kept, next.team[1], next.team[3]], [[1, 3], team[1], team[3]]);
    assert.ok(teamFits(next.team, 100, ships, rules) && 100 - teamScore(next.team, byId) < 14, `${next.team}`);
    others.add(next.team[0]);
  }
  assert.ok(others.size > 10, `${others.size} ships came first`);
  // The last one, too, for which dearer ships before it may leave no room: a draw without those counts.
  const long = ['iron_swarm', 'veiled_crescent', 'paradox_box', 'scrap_krusha', 'tomb_scythe'];
  for (let seed = 0; seed < 300; seed++) assert.deepEqual(redrawTeam(ships, 100, rules, { team: long, kept: [4] }, makeRng(seed)).kept, [4], `seed ${seed}`);
});

test('a budget too small for the ships kept lets go of the last of them', () => {
  const team = ['talon_interceptor', 'red_marlin', 'basilica_dreadnought'], [first, second] = team.map((id) => byId(id).score);
  const next = redrawTeam(ships, first + second, rules, { team, kept: [0, 1, 2] }, makeRng(1));
  assert.deepEqual(next, { team: team.slice(0, 2), kept: [0, 1] });
  assert.deepEqual(redrawTeam(ships, 5, rules, { team, kept: [0] }, makeRng(1)).kept, [], 'nor the only one');
  assert.deepEqual(redrawTeam(ships.filter((s) => s.id !== team[0]), 60, rules, { team, kept: [0] }, makeRng(1)).kept, [], 'nor one that is no longer there');
  const left = redrawTeam(ships.filter((s) => s.id !== team[0]), 60, rules, { team, kept: [0, 1] }, makeRng(1));
  assert.deepEqual(left.kept.map((at) => left.team[at]), [team[1]], '...but the others stay');
});

test('decimal scores that just fit are not let go for how they add up', () => {
  const scores = { a: 2.6, b: 0.6, c: 2.8 }, all = Object.entries(scores).map(([id, score]) => ({ id, score })), team = ['a', 'b', 'c', 'a', 'b', 'c'];
  const three = { ...rules, duplicateGap: 2 };
  assert.ok(teamFits(team, 12, all, three));
  assert.deepEqual(redrawTeam(all, 12, three, { team, kept: [0, 1, 3, 5] }, makeRng(0)), { team, kept: [0, 1, 3, 5] });
});

test('letting go of many ships at once takes no longer than a few draws', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `s${i}`, score: 4 })), endless = { ...rules, drawAttempts: 1000 };
  const team = many.slice(0, 64).map((s) => s.id), kept = team.map((_, at) => at), began = cpuTime();
  assert.equal(redrawTeam(many, 20, endless, { team, kept }, makeRng(1)).kept.length, 5);
  assert.ok(cpuTime() - began < 300); // (over 600 ms, a round of draws for each)
});

test('draws are random but repeatable from a seed', () => {
  const a = drawTeam(ships, 100, rules, makeRng(1));
  const b = drawTeam(ships, 100, rules, makeRng(1));
  const c = drawTeam(ships, 100, rules, makeRng(2));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('a budget below every ship still gets the cheapest one', () => {
  const team = drawTeam(ships, 1, rules, makeRng(1));
  assert.equal(team.length, 1);
  assert.equal(byId(team[0]).score, Math.min(...ships.map((s) => s.score)));
});

test('however far a budget goes, the team drawn is one the other player takes online', () => {
  const cheap = [{ id: 'a', score: 1 }, { id: 'b', score: 1 }];
  const team = drawTeam(cheap, 500, { ...rules, allowDuplicates: true, duplicateGap: 0 }, makeRng(1));
  assert.deepEqual(checkTeam(team, () => true), team);
});

test('duplicates only when allowed, and spaced out by duplicateGap', () => {
  const two = [ships[0], ships[1]];
  const budget = (ships[0].score + ships[1].score) * 3;
  assert.equal(drawTeam(two, budget, { ...rules, allowDuplicates: false }, makeRng(1)).length, 2);
  assert.ok(drawTeam(two, budget, { ...rules, allowDuplicates: true, duplicateGap: 0 }, makeRng(1)).length >= 5);
  // With only two ships to choose from and a gap of 1, they must alternate.
  const alt = drawTeam(two, budget, { ...rules, allowDuplicates: true, duplicateGap: 1 }, makeRng(1));
  alt.forEach((id, i) => { if (i) assert.notEqual(id, alt[i - 1]); });
  // A gap of 3 with five ships: every window of four is all different.
  const five = ships.slice(0, 5);
  for (let k = 0; k < 20; k++) {
    const t = drawTeam(five, 400, { ...rules, allowDuplicates: true, duplicateGap: 3 }, makeRng(k));
    assert.ok(t.length > 5);
    for (let i = 0; i + 4 <= t.length; i++) assert.equal(new Set(t.slice(i, i + 4)).size, 4);
  }
});

/** A battle of two ships against three. */
const twoOnThree = () => new TeamMatch([['a1', 'a2'], ['b1', 'b2', 'b3']], rules);
/** The same after a1 has beaten b1, with 5 crew left. */
function firstDuelWon() {
  const m = twoOnThree();
  m.record({ crew: [5, 0] });
  return m;
}
/** The same after b2 has then beaten a1, with 3 crew left. */
function secondDuelLost() {
  const m = firstDuelWon();
  m.record({ crew: [0, 3] });
  return m;
}
const ids = (m: TeamMatch) => m.nextDuel().map((s) => s.id);
const crews = (m: TeamMatch) => m.nextDuel().map((s) => s.crew);

test('a team battle starts with the first ship of each team, both as built', () => {
  assert.deepEqual(twoOnThree().nextDuel(), [{ id: 'a1', crew: null, energy: null }, { id: 'b1', crew: null, energy: null }]);
});

test('a duel is won by the side with crew left', () => {
  assert.equal(twoOnThree().record({ crew: [5, 0] }).winner, 0);
});

test('the survivor keeps its damage and faces the next ship', () => {
  const m = firstDuelWon();
  assert.deepEqual(ids(m), ['a1', 'b2']);
  assert.deepEqual(crews(m), [5, null]);
});

test('the survivor of a later duel keeps its damage too', () => {
  const m = secondDuelLost();
  assert.deepEqual(ids(m), ['a2', 'b2']);
  assert.deepEqual(crews(m), [null, 3]);
});

test('a battle goes on while both teams have a ship', () => {
  const m = secondDuelLost();
  assert.equal(m.over, false);
  assert.equal(m.remaining(0), 1);
});

test('the team with ships left wins once the other has none', () => {
  const m = secondDuelLost();
  m.record({ crew: [0, 2] });
  assert.equal(m.over, true);
  assert.equal(m.winner, 1);
  assert.deepEqual(m.teams.map((team) => team.map((e) => e.lost)), [[true, true], [true, false, false]]);
});

test('mutual destruction brings in both next ships, and can draw the battle', () => {
  const m = new TeamMatch([['a1', 'a2'], ['b1', 'b2']], rules);
  assert.equal(m.record({ crew: [0, 0] }).winner, -1);
  assert.deepEqual(m.nextDuel().map((s) => s.id), ['a2', 'b2']);
  m.record({ crew: [0, 0] });
  assert.equal(m.over, true);
  assert.equal(m.winner, -1);
});

/** A battle after the first team's ship has won a duel with 4 crew and 3 energy left. */
function survived(changed: Partial<typeof rules>) {
  const m = new TeamMatch([['a'], ['b1', 'b2']], { ...rules, ...changed });
  m.record({ crew: [4, 0], energy: [3, 0] });
  return m;
}

test('without survivorKeepsCrew the survivor is healed', () => {
  assert.deepEqual(survived({ survivorKeepsCrew: false }).nextDuel().map((s) => s.crew), [null, null]);
});

test('without survivorKeepsEnergy the survivor starts with its usual energy', () => {
  assert.deepEqual(survived({ survivorKeepsCrew: false }).nextDuel().map((s) => s.energy), [null, null]);
});

test('with survivorKeepsEnergy the survivor keeps its energy', () => {
  assert.deepEqual(survived({ survivorKeepsEnergy: true }).nextDuel().map((s) => s.energy), [3, null]);
});

/** A world whose two ships start with these. */
const carriedOver = (with_: Parameters<typeof seated>[1]) => new World(quiet, seated([ships[0], ships[1]], with_), { seed: 1 });

test('a world can start ships with carried-over crew and energy', () => {
  const [first] = carriedOver({ crew: [3, null], energy: [1, null] }).ships;
  assert.equal(first.crew, 3);
  assert.equal(first.energy, 1);
});

test('a ship with nothing carried over starts with all its crew and energy', () => {
  const [, second] = carriedOver({ crew: [3, null], energy: [1, null] }).ships;
  assert.equal(second.crew, ships[1].crew);
  assert.equal(second.energy, ships[1].energy.max);
});

test('a mod\'s or another player\'s odd numbers are held to what the ship can have', () => {
  const odd = carriedOver({ crew: [0, 999], energy: [-5, 999] });
  assert.deepEqual(odd.ships.map((s) => s.crew), [1, ships[1].crewMax ?? ships[1].crew]);
  assert.deepEqual(odd.ships.map((s) => s.energy), [0, ships[1].energy.max]);
});

test('a whole AI team battle runs to the end', () => {
  const rng = makeRng(3);
  const teams = [drawTeam(ships, 60, rules, rng), drawTeam(ships, 60, rules, rng)];
  const m = new TeamMatch(teams, rules);
  /** Fights the next duel until it is over. Two pilots can circle each other for ever, so it starts again from another seed if they do. */
  const fight = () => {
    const seats = m.nextDuel().map(({ id, crew, energy }) => ({ ship: byId(id), crew, energy }));
    for (let seed = 100 + m.duels.length; seed < 1000; seed += 100) {
      const w = new World(quiet, seats, { seed });
      const pilots = w.ships.map((s) => new AIPilot(w, s));
      for (let i = 0; i < 180 / w.dt && !w.over; i++) { w.step(pilots.map((p) => p.update())); w.events.length = 0; }
      if (w.over) return w;
    }
    throw new Error(`${seats.map((s) => s.ship.id).join(' vs ')} never finishes`);
  };
  while (!m.over) {
    const w = fight();
    const r = TeamMatch.resultOf(w);
    // The winner's crew is what it really has left.
    if (w.winner !== null && w.winner >= 0) assert.equal(r.crew[w.winner] >= 1, true);
    m.record(r);
    assert.ok(m.duels.length < teams[0].length + teams[1].length, 'every duel costs a team a ship');
  }
  // The winner is the team with ships left: neither, if the last two destroyed each other.
  const left = m.teams.map((team) => team.filter((e) => !e.lost).length);
  assert.deepEqual(left, [m.remaining(0), m.remaining(1)]);
  assert.equal(m.winner, left[0] ? 0 : left[1] ? 1 : -1);
  assert.ok(Math.min(...left) === 0);
});

test('crew out in crewed drones counts as aboard when a duel ends', () => {
  const carrier = ships.find((s) => [s.primary, s.secondary].some((a) => a?.type === 'summon' && a.crewFromShip));
  assert.ok(carrier, 'some ship launches crewed drones');
  const w = new World(quiet, [carrier, ships[0]], { seed: 1 });
  const s = w.ships[0];
  const before = s.crew;
  const slot: Slot = carrier.primary?.type === 'summon' && carrier.primary.crewFromShip ? 'primary' : 'secondary';
  w.step([{ [slot]: true }]);
  assert.ok(s.crew < before, 'launch took crew');
  w.damageShip(w.ships[1], 999);
  assert.equal(TeamMatch.resultOf(w).crew[0], before);
  s.crew = s.crewMax - 1; // crew it gained while they were out
  assert.equal(TeamMatch.resultOf(w).crew[0], s.crewMax, 'never more than the ship holds');
});

test('online: a team from the other player must be known ship ids', () => {
  const isShip = (id: string) => ships.some((s) => s.id === id);
  const good = [ships[0].id, ships[1].id];
  assert.deepEqual(checkTeam(good, isShip), good);
  for (const bad of [null, 'x', [], ['<img src=x onerror=alert(1)>'], [ships[0].id, 5], [{ toString: () => ships[0].id }], ['__proto__'], Array(65).fill(ships[0].id)]) {
    assert.equal(checkTeam(bad, isShip), null, JSON.stringify(bad));
  }
});

test('online: every team drawTeam draws fits its budget', () => {
  const rng = makeRng(11);
  for (const budget of [rules.minBudget, 1, 40, 100, 250, rules.maxBudget]) {
    for (let k = 0; k < 20; k++) {
      const team = drawTeam(ships, budget, rules, rng);
      assert.ok(teamFits(team, budget, ships, rules), `${team} for ${budget}`);
    }
  }
  const noDupes = { ...rules, allowDuplicates: false };
  assert.ok(teamFits(drawTeam(ships, 200, noDupes, rng), 200, ships, noDupes));
});

const cheapestFirst = ships.slice().sort((a, b) => a.score - b.score);
const cheap = cheapestFirst[0], dear = cheapestFirst[cheapestFirst.length - 1];
/** A team that takes the cheapest ship twice, with `gap` other ships between the copies. */
const GAP = 2, between = cheapestFirst.slice(1, 1 + GAP).map((s) => s.id);
const spaced = [cheap.id, ...between, cheap.id];
const dupes = { ...rules, allowDuplicates: true, duplicateGap: GAP };

test('online: a team over its budget by one point is refused', () => {
  const team = [dear.id, cheapestFirst[1].id], cost = dear.score + cheapestFirst[1].score;
  assert.ok(teamFits(team, cost, ships, rules));
  assert.ok(!teamFits(team, cost - 1, ships, rules));
});

test('online: the whole roster is refused on a small budget', () => {
  assert.ok(!teamFits(ships.map((s) => s.id), 100, ships, rules));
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
  const team = drawTeam([{ id: 'a', score: 0 }, { id: 'b', score: 1e-6 }], 100, { allowDuplicates: true, duplicateGap: 0, drawAttempts: 2 }, makeRng(1));
  assert.ok(checkTeam(team, () => true), `${team.length} ships`);
});

test('online: the other player accepts the result of a ship with an odd battery or crew', () => {
  const odd = { ...ships[0], crew: 0.5, crewMax: 0.5, energy: { ...ships[0].energy, max: 16.666, start: 16.666 } };
  const w = new World(quiet, [odd, ships[1]], { seed: 1 });
  w.ships[0].energy = 16.666;
  const result = TeamMatch.resultOf(w);
  assert.deepEqual([result.crew[0], result.energy[0]], [0.5, 16.666]);
  assert.ok(checkDuelResult(result, w.ships.map((s) => ({ crewMax: s.crewMax, energyMax: s.cfg.energy.max }))));
});

test('online: a duel result must be crew and energy within each ship\'s limits', () => {
  const limits = [{ crewMax: 20, energyMax: 30 }, { crewMax: 12, energyMax: 16 }];
  assert.deepEqual(checkDuelResult({ crew: [5, 0], energy: [3.5, 0] }, limits), { crew: [5, 0], energy: [3.5, 0] });
  assert.deepEqual(checkDuelResult({ crew: [0, 12] }, limits), { crew: [0, 12], energy: [null, null] });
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
    { crew: [5, 0], energy: ['<script>', 0] },
    { crew: [5, 0], energy: [31, 0] },
    { crew: [5, 0], energy: [Infinity, 0] },
  ]) assert.equal(checkDuelResult(bad, limits), null, JSON.stringify(bad));
});

test('every drawn team fits its budget when scores are in tenths', () => {
  const rng = makeRng(5);
  const tenths = ships.map((s, i) => ({ id: s.id, score: s.score + (i % 10) / 10 }));
  for (const budget of [60, 75, 100, 150]) {
    for (let k = 0; k < 200; k++) {
      const team = drawTeam(tenths, budget, rules, rng);
      assert.ok(teamFits(team, budget, tenths, rules), `${team} for ${budget}`);
    }
  }
});
