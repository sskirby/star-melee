// Which hazards and rule a melee is given (src/melee/arena-choice.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkArena, ruleOf, sameArena, underRule } from '../../../src/melee/arena-choice.ts';
import { checkCustom, NORMAL_CUSTOM } from '../../../src/sim/world/custom-hazards.ts';
import { byId, config, seated } from '../sim/arena.ts';
import { SURPRISE } from '../../../src/config/reserved-ids.ts';

const pair = [byId('iron_swarm'), byId('chrome_raider')];

/** The usual hazards as someone else may send them: backwards, and with more than the game knows. */
const turned = Object.fromEntries(Object.entries({ ...NORMAL_CUSTOM, extra: 1 }).reverse());

test('custom hazards from elsewhere keep only what the game knows', () => {
  assert.deepEqual(checkCustom(turned), NORMAL_CUSTOM);
});

test('custom hazards compare the same in any order', () => {
  assert.ok(sameArena({ hazards: { ...NORMAL_CUSTOM }, rule: null }, { rule: null, hazards: turned }));
});

for (const [name, v] of Object.entries({
  nothing: null,
  'hazards of no kind': { hazards: 'extreme', rule: null },
  'a rule that is a number': { hazards: 'low', rule: 5 },
  'a rule with a book for a name': { hazards: 'low', rule: 'x'.repeat(101) },
})) {
  test(`${name} is not an arena`, () => assert.equal(checkArena(v), null));
}

test('a rule changes every ship of a fight, also those still to come', () => {
  const batteries = ruleOf(config.arenaRules, 'batteries', 1)!,
    [a, b] = pair,
    regen = (s: typeof a) => s.energy.regenPerSecond;
  const { seats, teamFleets } = underRule(batteries, seated(pair, { reserves: [[b], []] }), [[a, b], [b]]);
  assert.deepEqual(
    seats.map((s) => [s.ship, ...(s.reserves ?? [])].map(regen)),
    [[regen(a) * 3, regen(b) * 3], [regen(b) * 3]],
  );
  assert.deepEqual(
    teamFleets.map((f) => f.map(regen)),
    [[regen(a) * 3, regen(b) * 3], [regen(b) * 3]],
  );
});

test("a ship that starts from a team's fleet is still the one in the fleet", () => {
  const { seats, teamFleets } = underRule(config.arenaRules[0], seated(pair, {}), [[pair[0]], [pair[1]]]);
  assert.ok(seats.every((s, i) => s.ship === teamFleets[i][0]));
});

/** The rules that a surprise draws with each of 60 seeds. */
const surprises = () => Array.from({ length: 60 }, (_, seed) => ruleOf(config.arenaRules, SURPRISE, seed)?.id);

test('a surprise draws every rule at some time', () => {
  assert.deepEqual([...new Set(surprises())].sort(), config.arenaRules.map((r) => r.id).sort());
});

test('a surprise draws the same rule for the same seed', () => {
  assert.deepEqual(surprises(), surprises());
});

for (const [name, rule, list] of [
  ['a rule that this config lacks', 'gone', config.arenaRules],
  ['a surprise out of no rules', SURPRISE, []],
  ['no rule', null, config.arenaRules],
] as const) {
  test(`${name} leaves the usual rules`, () => assert.equal(ruleOf(list, rule, 1), undefined));
}
