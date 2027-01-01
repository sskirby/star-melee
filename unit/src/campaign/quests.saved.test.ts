// The campaign's quests (src/campaign/quests.ts): which kept campaigns with quests can be gone on with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type QuestState } from '../../../src/campaign/quests.ts';
import { reload } from './battle-end.set-up.ts';
import { guards, on, onCard, reloadWith, shipped, step, written } from './quests.set-up.ts';

/** The last duel was taken on. */
const duel = () => on('last-duel', { ship: 'kharr_raptor' });

test('a kept campaign with a quest loads as it was', () => {
  const { c } = duel();
  assert.deepEqual(reload(c)!.state, c.state);
});

for (const nonsense of [
  { id: 'nothing' },
  { ship: 'nobody' },
  { ship: undefined },
  { step: 3 },
  { step: 1 },
  { at: { row: 99, col: 0 } },
  { until: 'x' },
  { taken: -1 },
  { held: 4 },
  { guards: ['nobody'] },
  { crew: -1 },
  { target: { row: -1, col: 0 } },
  { lent: { id: 'iron_swarm', crew: 3, back: 4 } },
]) {
  test(`a kept quest with ${written(nonsense)} is refused`, () => {
    const { c, q } = duel();
    assert.equal(reloadWith(c, { quests: [{ ...q, ...nonsense }] }), null);
  });
}

for (const [what, over] of [
  ['a number for its quests', () => ({ quests: 3 })],
  ['the same quest twice', (q: QuestState) => ({ quests: [q, q] })],
  ['a number among the quests called for', () => ({ called: [3] })],
  ['an unknown ship among the wrecks', () => ({ wrecked: ['nobody'] })],
  ["a battle of a quest that isn't at a fight", () => ({ battle: { quest: 'last-duel' } })],
  ['a battle of an unknown quest', () => ({ battle: { quest: 'nothing' } })],
] as const) {
  test(`a kept campaign with ${what} is refused`, () => {
    const { c, q } = duel();
    assert.equal(reloadWith(c, over(q)), null);
  });
}

for (const over of [{ weak: 0 }, { weak: 2 }, { quest: { id: 'lifeboat' } }]) {
  test(`a kept campaign with a place that has ${written(over)} is refused`, () => {
    const { c } = duel();
    assert.equal(reloadWith(c, { places: [{ ...c.state.places[0], ...over }] }), null);
  });
}

// ---------------------------------------------------------------- with cards that a mod has

/** A quest of the card 'own', with a fight, is under way. */
const underWay = () => onCard({ steps: [{ ...step, fight: { name: 'Go', guards } }] });

test('a kept campaign needs the card of a quest that is under way', () => {
  const { parse } = underWay();
  assert.ok(parse());
  assert.equal(parse(shipped.quests.list), null);
});

test('a kept quest is refused if its card now needs a ship that the quest is not about', () => {
  const { parse, card } = underWay();
  assert.equal(parse([{ ...card, steps: [{ ...step, fight: { name: 'Go', ship: true, guards } }] }]), null);
});

test("a kept campaign in a quest's battle is refused if nobody can fight it", () => {
  const { c, q, parse } = underWay();
  c.state.battle = { quest: 'own' };
  assert.ok(parse());
  c.state.fleet = [];
  assert.equal(parse(), null);
  c.state.battle = null;
  assert.equal(c.fightFor(q), false);
});

test('a kept campaign goes on without the card of a quest that is over', () => {
  const { c, parse } = underWay();
  c.state.quests = [];
  assert.ok(parse(shipped.quests.list));
});
