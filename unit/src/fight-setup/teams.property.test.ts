// Drawing a team (src/fight-setup/teams.ts): online, the other player's game must accept whatever this one draws.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { checkTeam, drawTeam, redrawTeam, teamFits } from '../../../src/fight-setup/teams.ts';
import { makeRng } from '../../../src/maths/util.ts';

const draw = fc.record({
  // Whole scores, or in tenths, which don't add up exactly: players may tweak them so.
  scores: fc.constantFrom(1, 10).chain((parts) =>
    fc.array(
      fc.integer({ min: 1, max: 40 * parts }).map((n) => n / parts),
      { minLength: 1, maxLength: 12 },
    ),
  ),
  budget: fc.integer({ min: 1, max: 300 }),
  rules: fc.record({
    allowDuplicates: fc.boolean(),
    duplicateGap: fc.nat(4),
    drawAttempts: fc.integer({ min: 1, max: 5 }),
  }),
  seed: fc.nat(),
});
test("teams: whatever the ships, budget and rules, the team drawn passes the other player's checks", () => {
  return check(
    draw,
    ({ scores, budget, rules, seed }) => {
      const ships = scores.map((score, i) => ({ id: `ship${i}`, score }));
      const team = drawTeam(ships, budget, rules, makeRng(seed));
      assert.deepEqual(
        checkTeam(team, (id) => ships.some((s) => s.id === id)),
        team,
        'not a list of ships it would take',
      );
      assert.ok(teamFits(team, budget, ships, rules), `refused: ${team}`);
    },
    { runs: 1000 },
  );
});

test('teams: so does one drawn around ships that are kept, and it has them, in their order', () => {
  const redraw = fc.record({
    from: draw,
    budget: fc.integer({ min: 1, max: 300 }),
    keep: fc.array(fc.boolean(), { maxLength: 30 }),
  });
  return check(
    redraw,
    ({ from: { scores, budget: before, rules, seed }, budget, keep }) => {
      const ships = scores.map((score, i) => ({ id: `ship${i}`, score }));
      const team = drawTeam(ships, before, rules, makeRng(seed)),
        kept = team.flatMap((_, at) => (keep[at] ? [at] : []));
      const next = redrawTeam(ships, budget, rules, { team, kept }, makeRng(seed + 1));
      assert.ok(teamFits(next.team, budget, ships, rules), `refused: ${next.team}`);
      assert.deepEqual(
        next.kept.map((at) => next.team[at]),
        kept.slice(0, next.kept.length).map((at) => team[at]),
      );
      if (budget >= before)
        assert.ok(next.team.length === 1 || next.kept.length || !kept.length, `none kept of ${team}`);
    },
    { runs: 1000 },
  );
});
