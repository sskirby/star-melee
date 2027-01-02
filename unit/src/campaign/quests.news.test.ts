// The campaign's quests (src/campaign/quests.ts): what the player is told of two things at once, and of aces who wait for a ship that a quest brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endFight, foesWith } from './fight-result.set-up.ts';
import { answerCall, entered, go, round, shipped, start } from './quests.set-up.ts';
import { told } from './words.set-up.ts';
import { both, nothing } from '../../../src/campaign/outcome.ts';

test('two things that came at once are added up', () => {
  assert.deepEqual(
    both(
      { ...nothing(), metal: 1, crew: 2, blueprints: ['a'], lost: ['x'], offer: true, joined: ['j'] },
      { ...nothing(), metal: 3, crew: 4, blueprints: ['b'], joined: ['k'] },
    ),
    { metal: 4, crew: 6, blueprints: ['a', 'b'], lost: ['x'], offer: true, joined: ['j', 'k'] },
  );
});

const waiting = () => [{ name: 'Plan B', wins: 4 }];

test('an ace who waits leaves the ship of a tournament alone until it is home, and the player is told of the ship they get', () => {
  const at = entered(),
    { c, q } = at;
  c.state.fleet = [c.state.fleet[0]];
  c.state.waiting = waiting();
  round(at, 6);
  assert.deepEqual([q.entered!.name, c.state.waiting], [undefined, waiting()]);
  round(at, 6);
  const came = round(at, 6);
  assert.deepEqual(
    [came.boarded, c.state.waiting],
    [undefined, waiting()],
    'it has won three itself by then, and is an ace',
  );
  assert.equal(c.state.fleet[0].wins, 3);
});

test('an ace who waits gets the ship that a quest gives', () => {
  const c = start();
  c.state.wrecked = ['iron_swarm'];
  answerCall(c, { id: 'old-friends', ship: 'iron_swarm' });
  const [q] = c.state.quests!;
  c.state.fleet = c.state.fleet.slice(0, 1).map((s) => ({ ...s, name: 'Last Word', wins: 3 }));
  c.state.waiting = waiting();
  go({ c, q });
  assert.ok(c.fightFor(q));
  const came = endFight(c, { ours: [5], theirs: foesWith(c, 0), flew: 1 });
  assert.deepEqual(
    [came.boarded, c.state.fleet.map((s) => s.name), c.state.waiting],
    [[{ id: 'iron_swarm', name: 'Plan B' }], ['Last Word', 'Plan B'], undefined],
  );
  assert.ok(told(came).includes('Plan B flies the Iron Swarm now.'), told(came));
});

test('what came of two things tells of the pods of both', () => {
  const [a, b] = ['A', 'B'].map((name) => ({ ...nothing(), gotOut: [name], boarded: [{ id: 'iron_swarm', name }] }));
  const all = both(a, b)!;
  assert.deepEqual(
    [all.gotOut, all.boarded!.map((s) => s.name)],
    [
      ['A', 'B'],
      ['A', 'B'],
    ],
  );
});

/** Last turn of a ship that is lent to a quest, with an ace waiting and only one other ship, which has a captain. */
function shipAboutToComeHome() {
  const c = start(),
    [first] = c.state.fleet;
  c.state.fleet = [{ ...first, name: 'Last Word', wins: 3 }];
  c.state.waiting = waiting();
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!;
  c.state.quests = [
    {
      id: card.id,
      step: card.steps.findIndex((s) => s.lend),
      at: { row: 0, col: 0 },
      until: 20,
      lent: { id: 'starwing_brawler', crew: 9, wins: 2, back: c.state.turn + 1 },
    },
  ];
  return c;
}

test('an ace who waits gets the ship that comes home from a quest, and the news of the turn says so', () => {
  const c = shipAboutToComeHome(),
    news = c.endTurn();
  assert.ok(news && news.came);
  assert.ok(told(news.came).includes('Plan B flies the Starwing Brawler now.'), told(news.came));
  assert.deepEqual(
    c.state.fleet.map((s) => [s.name, s.wins]),
    [
      ['Last Word', 3],
      ['Plan B', 4],
    ],
  );
});
