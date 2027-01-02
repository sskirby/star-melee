// The campaign's quests (src/campaign/quests.ts): the trojan freighter, and the ships that are lent to a quest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Outcome } from '../../../src/campaign/campaign.ts';
import { choose, lend, questsHere } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { crews, endFight, foesWith } from './fight-result.set-up.ts';
import { reload, placeOf, cameOfTurn } from './state.set-up.ts';
import { answerCall, on, onCard, ships, start, step, win } from './quests.set-up.ts';
import { improveBlueprint } from '../../../src/campaign/blueprints.ts';
import { builtOf } from '../../../src/campaign/fleet.ts';
import { nothing } from '../../../src/campaign/outcome.ts';

/** The trojan freighter was taken on, about the guards of the mine. */
function freighter() {
  const c = start(),
    mine = placeOf(c, 'mine'),
    target = { row: mine.row, col: mine.col };
  answerCall(c, { id: 'trojan-freighter', target });
  const [q] = c.state.quests!;
  return { c, q, mine, target };
}

/** A ship was lent for it. `count`: the fleet's ships until then. */
function freighterLent() {
  const all = freighter(),
    count = all.c.state.fleet.length;
  assert.ok(lend(all.c, all.q, 'chrome_raider'));
  return { ...all, count };
}
/** Three turns have passed. `came`: what each brought. */
function freighterBack() {
  const all = freighterLent(),
    came = [0, 1, 2].map(() => {
      const news = all.c.endTurn();
      assert.ok(news);
      return news.came;
    });
  return { ...all, came };
}

/** The ark has attacked the mine. */
function mineAttacked() {
  const all = freighterBack(),
    { c, target } = all;
  arkAt(c, target);
  c.act(0);
  return all;
}

test('trojan freighter: the player sees where the place is', () => {
  const { c, mine } = freighter();
  assert.ok(c.isSeen(mine));
});

test('trojan freighter: only a ship of the fleet can be lent', () => {
  const { c, q } = freighter();
  assert.ok(!lend(c, q, 'mire_leech'));
});

test('trojan freighter: a lent ship is away for 3 turns, with nothing more to do', () => {
  const { c, q, count } = freighterLent();
  assert.deepEqual([c.state.fleet.length, q.lent!.back, questsHere(c)], [count - 1, c.state.turn + 3, []]);
});

test('trojan freighter: a campaign can be kept while the ship is away', () => {
  const { c } = freighterLent();
  assert.ok(reload(c));
});

test('trojan freighter: after 3 turns the ship is back with metal, and the guards are weaker', () => {
  const { c, q, mine, came } = freighterBack();
  assert.deepEqual(came, [
    undefined,
    undefined,
    {
      metal: 60,
      crew: 0,
      blueprints: [],
      lost: [],
      quests: [{ id: q.id, how: 'done', back: 'chrome_raider' }],
      weakened: mine.name,
    },
  ]);
  assert.equal(c.state.fleet.at(-1)!.id, 'chrome_raider');
});

test('trojan freighter: then the guards of the place have half their crew', () => {
  const foes = mineAttacked().c.fight!.teamFleets[1];
  assert.ok(foes.length);
  for (const s of foes) assert.equal(s.aboard, Math.ceil(s.crew / 2));
});

test('trojan freighter: that the guards are weak is kept', () => {
  const { c } = mineAttacked();
  assert.equal(placeOf(reload(c)!, 'mine').weak, 0.5);
});

test('trojan freighter: a place is weak no more once it is held', () => {
  const { c, mine } = mineAttacked();
  win(c);
  assert.deepEqual([mine.ours, mine.weak], [true, undefined]);
});

test('a place that is taken while the ship is away is left alone', () => {
  const { c, q, mine } = freighter();
  lend(c, q, 'chrome_raider');
  mine.ours = true;
  c.endTurn();
  c.endTurn();
  const { came } = c.endTurn() as { came: Outcome };
  assert.deepEqual([came.weakened, mine.weak, came.quests![0].back], [undefined, undefined, 'chrome_raider']);
});

test("the last ship can't be lent", () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet.length = 1;
  assert.ok(!lend(c, q, 'iron_swarm'));
});

test('guards are short of crew for one fight only', () => {
  const c = start(),
    mine = placeOf(c, 'mine');
  mine.weak = 0.5;
  arkAt(c, mine);
  c.act(0);
  endFight(c, { theirs: foesWith(c, 3) });
  assert.equal(mine.weak, undefined);
});

// ---------------------------------------------------------------- the ship that is lent

for (const [improvement, crew] of [
  ['stripped', 11],
  ['bunks', 15],
] as const) {
  test(`a ship that is lent gets what its blueprint does, such as ${improvement}`, () => {
    const { c, q } = on('trojan-freighter');
    c.state.fleet.find((s) => s.id === 'chrome_raider')!.crew = shipById(ships, 'chrome_raider').crew;
    c.state.blueprints.push('chrome_raider');
    lend(c, q, 'chrome_raider');
    c.state.offers = [[improvement]];
    assert.ok(improveBlueprint(c, 'chrome_raider', improvement));
    assert.equal(builtOf(c, 'chrome_raider').crew, crew);
    assert.equal(q.lent!.crew, crew);
  });
}

test('a ship that is lent has no more crew than there is room for', () => {
  const { c, q } = on('trojan-freighter');
  lend(c, q, 'chrome_raider');
  q.lent!.crew = 999;
  assert.equal(reload(c)!.state.quests![0].lent!.crew, shipById(ships, 'chrome_raider').crew);
});

test('of ships of one kind the last is lent', () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet = [
    { id: 'iron_swarm', crew: 5 },
    { id: 'iron_swarm', crew: 2 },
  ];
  lend(c, q, 'iron_swarm');
  assert.deepEqual([crews(c), q.lent!.crew], [[5], 2]);
});

test('a ship can be lent before the last step, whose time goes on once it is back', () => {
  const { c, q } = onCard({
    turns: 2,
    steps: [
      { ...step, lend: 3 },
      { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] },
    ],
  });
  lend(c, q, 'chrome_raider');
  c.endTurn();
  c.endTurn();
  assert.deepEqual(cameOfTurn(c), { ...nothing(), quests: [{ id: 'own', how: 'next', back: 'chrome_raider' }] });
  c.endTurn();
  assert.equal(choose(c, q, 0)?.metal, 1);
});

test('only a place that can be held is weakened, whatever is on its hex by the end', () => {
  const { c, q } = on('trojan-freighter', { target: { row: 0, col: 9 } });
  const barracks = {
    row: 0,
    col: 9,
    kind: 'barracks',
    name: 'Stay',
    guards: c.rules.places.find((p) => p.id === 'barracks')!.options.map(() => []),
    ours: false,
  };
  c.state.places = [barracks];
  lend(c, q, 'chrome_raider');
  c.endTurn();
  c.endTurn();
  assert.equal(cameOfTurn(c)!.weakened, undefined);
});
