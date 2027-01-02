// The campaign's quests (src/campaign/quests.ts): what cards that a mod may have can ask for: fights, choices and holding on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Outcome } from '../../../src/campaign/campaign.ts';
import { sameHex } from '../../../src/maths/hex.ts';
import { giveFor, lend, oddityOf, questsHere } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { crews, endFight } from './fight-result.set-up.ts';
import { guards, onCard, ships, step } from './quests.set-up.ts';
import { cameOfTurn } from './state.set-up.ts';
import { nothing } from '../../../src/campaign/outcome.ts';

test('a step can take crew too, and be the last', () => {
  const { c, q } = onCard({
    steps: [{ ...step, give: { name: 'Send them', metal: 0, crew: 5 } }],
    gives: { metal: 9 },
  });
  c.state.crew = 4;
  assert.equal(giveFor(c, q), null);
  Object.assign(c.state, { crew: 6, metal: 0 });
  assert.deepEqual(giveFor(c, q)!.quests, [{ id: 'own', how: 'done' }]);
  assert.deepEqual([c.state.crew, c.state.metal, c.state.quests], [1, 9, []]);
});

test('the hex to go to is never the one where the ark is', () => {
  for (let turn = 1; turn < 60; turn++) {
    const { c, q } = onCard({
      steps: [
        { ...step, lend: 1 },
        { ...step, go: { distance: [0, 1] } },
      ],
    });
    c.state.turn = turn;
    lend(c, q, 'chrome_raider');
    arkAt(c, { row: 2, col: 6 });
    c.endTurn();
    assert.ok(!sameHex(q.at, c.state.ark));
  }
});

/** A card whose one fight has nobody on the other side, and gives the ship that it is about. */
const nobodyToBeat = () =>
  onCard(
    {
      ship: 'new',
      steps: [{ ...step, fight: { name: 'Fly', fly: 'ship', guards: { ...guards, chance: 0 } } }],
      gives: { ship: true },
    },
    { ship: 'mire_leech' },
  );

test('a fight with nobody to beat is won at once', () => {
  const { c, q } = nobodyToBeat();
  assert.deepEqual(q.guards, []);
  assert.deepEqual((c.fightFor(q) as Outcome).joined, ['mire_leech']);
  assert.deepEqual([c.state.fight, c.state.acted], [null, true]);
});

test('a fight that is kept without anybody to fight is refused', () => {
  const { c, parse } = nobodyToBeat();
  c.state.fight = { quest: 'own' };
  assert.equal(parse(), null);
  c.state.fight = null;
  assert.ok(parse());
});

test('a borrowed ship goes on with the crew it has left', () => {
  const fight = { ...step, fight: { name: 'Fly', fly: 'ship' as const, guards } },
    { c, q } = onCard({ ship: 'new', steps: [fight, fight], gives: { ship: true } }, { ship: 'mire_leech' });
  c.fightFor(q);
  assert.equal(c.fight!.teamFleets[0][0].aboard, shipById(ships, 'mire_leech').crew);
  endFight(c, { ours: [3], theirs: [0] });
  c.state.acted = false;
  c.fightFor(q);
  assert.equal(c.fight!.teamFleets[0][0].aboard, 3);
  endFight(c, { ours: [999], theirs: [0] });
  assert.equal(crews(c).at(-1), shipById(ships, 'mire_leech').crew, 'and no more than it has room for');
});

for (const [what, left, how, won, crew] of [
  ['with every ship beaten', 0, 'done', true, 7],
  ['with one ship left of them', 2, 'failed', undefined, 3],
] as const) {
  test(`a fight ${what} is ${how}, and what else came of it is kept`, () => {
    const { c, q } = onCard({
      steps: [{ ...step, fight: { name: 'Go', guards: { ...guards, ships: [2, 2] } } }],
      gives: { crew: 4 },
    });
    q.guards = ['mire_leech', 'mire_leech'];
    c.state.scans = { mire_leech: c.rules.blueprints.scans - 1 };
    c.fightFor(q);
    // (The first of ours comes out with more crew than it took in, by 3.)
    const ours = crews(c).map((n, i) => (i ? n : shipById(ships, c.state.fleet[0].id).crew + 3));
    const came = endFight(c, { ours, theirs: [0, left] });
    assert.deepEqual([came.quests![0].how, came.won, came.crew, came.blueprints], [how, won, crew, ['mire_leech']]);
  });
}

test('a lost fight with the flagship can end a quest where the ark falls back to', () => {
  const { c, q } = onCard({ steps: [{ ...step, go: { distance: [2, 3] } }], gives: { metal: 5 } });
  c.state.from = q.at;
  arkAt(c, c.state.flagship);
  c.attackFlagship();
  const came = endFight(c, { theirs: [9, 9, 9] });
  assert.deepEqual([came.metal, came.quests], [5, [{ id: 'own', how: 'done' }]]);
});

// ---------------------------------------------------------------- holding on

/** A quest of 2 turns that holds on for 4 first, and then asks for a choice. */
const holding = () =>
  onCard({
    turns: 2,
    steps: [
      { ...step, hold: 4 },
      { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] },
    ],
  });
/** It was held on to until the next step came. */
function heldOn() {
  const at = holding(),
    { c } = at;
  Object.assign(c.state, { places: [], noticed: [] });
  for (let i = 0; i < 3; i++) assert.equal(cameOfTurn(c), undefined);
  assert.deepEqual(cameOfTurn(c), { ...nothing(), quests: [{ id: 'own', how: 'next' }] });
  return at;
}

test('only cards that say so make fights odd', () => {
  assert.equal(oddityOf(holding().c), null);
});

test("a kept campaign that holds on to a quest until a turn that can't be is refused", () => {
  const { q, parse } = holding();
  q.keepUntil = -1;
  assert.equal(parse(), null);
});

test('once a quest was held on to, the next step has nothing to hold, and can be seen to', () => {
  const { c, q, parse } = heldOn();
  assert.ok(parse());
  assert.deepEqual([q.keepUntil, questsHere(c)], [undefined, [q]]);
});

test('the step after holding on has turns of its own', () => {
  const { c, parse } = heldOn();
  assert.deepEqual([cameOfTurn(c), cameOfTurn(c)], [undefined, undefined], 'its 2 turns');
  assert.ok(parse());
  assert.equal(cameOfTurn(c)!.quests![0].how, 'failed');
});

test('a kept campaign that holds on at a step with nothing to hold is refused', () => {
  const { c, q, parse } = heldOn();
  c.endTurn();
  c.endTurn();
  q.keepUntil = 3;
  assert.equal(parse(), null);
});
