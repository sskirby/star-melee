// The campaign's quests (src/campaign/quests.ts): the last duel, against a captain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Outcome } from '../../../src/campaign/campaign.ts';
import { choose, stepOf } from '../../../src/campaign/quests.ts';
import { equip } from './equipped.ts';
import { crews, endFight } from './fight-result.set-up.ts';
import { reload } from './state.set-up.ts';
import { go, lastDuel } from './quests.set-up.ts';
import { shortOf } from '../../../src/campaign/fleet.ts';

/** The ark is where the last duel is, and it has begun. */
function duelling() {
  const at = lastDuel();
  go(at);
  assert.ok(at.c.fightFor(at.q));
  return at;
}
/** The ark goes to the duel of this campaign, and wins it with 3 crew left. */
function winDuel(at: ReturnType<typeof lastDuel>): Outcome {
  go(at);
  assert.ok(at.c.fightFor(at.q));
  return endFight(at.c, { ours: [3], theirs: [0] });
}
/** The duel was won with 3 crew left. `before`: the fleet's crew until then. */
function duelWon() {
  const at = lastDuel(),
    before = crews(at.c),
    came = winDuel(at);
  return { ...at, before, came };
}

test('the best sick bay takes on crew of the ships beaten for a quest, too', () => {
  const at = lastDuel();
  equip(at.c, { sickbay: 3 });
  assert.ok(winDuel(at).recruits! > 0);
});

test('a captain who joins an ark with a cradle has crew for the larger bunks', () => {
  const at = lastDuel(),
    { c, q } = at;
  equip(c, { cradle: 2 });
  winDuel(at);
  const theirShip = stepOf(c, q).choose!.findIndex((e) => e.gives.ship);
  choose(c, q, theirShip);
  assert.deepEqual([c.state.fleet.at(-1)!.id, shortOf(c, c.state.fleet.at(-1)!)], ['kharr_raptor', 0]);
});

test("the last duel can't be fought from afar", () => {
  const { c, q } = lastDuel();
  assert.ok(!c.fightFor(q));
});

test("the last duel can't be fought after other work in the same turn", () => {
  const at = lastDuel(),
    { c, q } = at;
  go(at);
  c.state.acted = true;
  assert.ok(!c.fightFor(q));
  c.state.acted = false;
  assert.ok(c.fightFor(q));
});

test('the last duel is the first ship alone against the captain', () => {
  assert.deepEqual(
    duelling().c.fight!.teamFleets.map((f) => f.map((s) => s.id)),
    [['iron_swarm'], ['kharr_raptor']],
  );
});

test('a campaign can be kept during the last duel', () => {
  const { c } = duelling();
  assert.ok(reload(c));
});

test("winning the last duel scans the captain's ship, and leaves the other ships as they were", () => {
  const {
    c,
    before,
    came: { scanned, quests },
  } = duelWon();
  assert.deepEqual(
    [crews(c), scanned?.map((s) => s.id), quests],
    [[3, ...before.slice(1)], ['kharr_raptor'], undefined],
  );
});

test('the last duel has only the endings on its card', () => {
  const { c, q } = duelWon();
  assert.equal(choose(c, q, 7), null);
});

for (const [ending, what, joined, blueprints] of [
  [0, "the captain's ship joins you", ['kharr_raptor'], []],
  [1, "you get the blueprint of the captain's ship", undefined, ['kharr_raptor']],
] as const) {
  test(`after the last duel, ${what}`, () => {
    const { c, q, before } = duelWon(),
      came = choose(c, q, ending)!;
    assert.deepEqual(
      [came.joined, came.blueprints, came.quests],
      [joined, blueprints, [{ id: 'last-duel', how: 'done' }]],
    );
    assert.equal(c.state.fleet.length, before.length + (joined ? 1 : 0));
    assert.deepEqual(c.state.quests, []);
  });
}

test('a blueprint that is known by the end is another', () => {
  const { c, q } = duelWon();
  c.state.blueprints.push('kharr_raptor');
  const {
    blueprints: [other],
  } = choose(c, q, 1)!;
  assert.ok(other && other !== 'kharr_raptor');
});

test('the words of the last duel say that a blueprint you have by the end is another', () => {
  const { c, q } = duelWon(),
    { text } = stepOf(c, q).choose![1];
  assert.ok(text.includes('or another ship if you can build it already'), text);
});

test("a fight that is lost ends the quest, and the ships that weren't in it are fine", () => {
  const { c } = duelling(),
    before = crews(c),
    { from } = c.state;
  const came = endFight(c, { ours: [0], theirs: [4] });
  assert.deepEqual(
    [came.lost, came.quests, came.scanned],
    [['iron_swarm'], [{ id: 'last-duel', how: 'failed', ship: 'kharr_raptor' }], undefined],
  );
  assert.deepEqual(
    [crews(c), c.state.quests, c.state.ark, c.state.wrecked],
    [before.slice(1), [], from, ['iron_swarm']],
  );
});
