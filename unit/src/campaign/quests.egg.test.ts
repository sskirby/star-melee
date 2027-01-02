// The campaign's quests (src/campaign/quests.ts): the egg, which a black hole hatches, and the Krakens that are after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { wayOf } from '../../../src/campaign/dominion.ts';
import { hexDistance, hexesOf } from '../../../src/maths/hex.ts';
import { lend } from '../../../src/campaign/quests.ts';
import type { CampaignQuest } from '../../../src/config/campaign-types.ts';
import { arkAt, arkBeside } from './ark.set-up.ts';
import { endFight, noneLeft } from './fight-result.set-up.ts';
import { reload, cameOfTurn } from './state.set-up.ts';
import { callOf, places, shipped, ships, upgrades } from './quests.set-up.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';
import { scansOf } from '../../../src/campaign/blueprints.ts';
import { builtOf } from '../../../src/campaign/fleet.ts';
import { patrolThatCaught } from '../../../src/campaign/fight-cause.ts';
import type { QuestState } from '../../../src/campaign/quest-state.ts';

const EGG = shipped.quests.list.find((q) => q.id === 'egg')!,
  HOLES = [
    {
      kind: 'black-hole',
      hexes: [
        { row: 4, col: 8 },
        { row: 8, col: 12 },
      ],
    },
  ];

/** A campaign with the egg aboard, with a pair of black holes 6 hexes ahead and in a far corner. `over`: what is different about the quest, and about places. */
function withEgg(terrain = HOLES, over: { egg?: Partial<CampaignQuest>; kraken?: object } = {}) {
  const kinds = [...places('call'), ...shipped.places.filter((p) => p.id === 'kraken')].map((p) => ({
    ...p,
    ...over[p.id as 'kraken'],
  }));
  const egg = { ...EGG, ...over.egg },
    rules = {
      ...shipped,
      places: kinds,
      quests: {
        ...shipped.quests,
        list: [egg, { ...egg, id: 'other' }, ...shipped.quests.list.filter((q) => q !== EGG)],
      },
    };

  const c = Campaign.start(rules, ships, 1, upgrades),
    call = callOf(c);
  Object.assign(c.state, { from: { row: 4, col: 2 }, flagship: { row: 0, col: 11 }, terrain, seen: [] });
  arkAt(c, { row: 4, col: 2 });
  Object.assign(call, { row: 4, col: 2 });
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  const came = c.act(0) as Outcome;
  return {
    c,
    came,
    q: c.state.quests?.[0] as QuestState,
    krakens: () => c.state.places.filter((p) => p.after === 'egg'),
  };
}
type Place = Campaign['state']['places'][number];
/** Puts a Kraken right beside the ark of `withEgg`, where it catches it as the turn ends. */
const closeIn = (k: Place) => Object.assign(k, { row: 4, col: 3 });
/** The same campaign, to go on with another way. */
const copyOf = (c: Campaign) => new Campaign(c.rules, ships, structuredClone(c.state), upgrades);

test('the egg: the black hole nearest the ark is on the map', () => {
  const { c, q } = withEgg();
  assert.deepEqual([q.at, c.isSeen(q.at)], [{ row: 4, col: 8 }, true], 'the nearest is on the map');
});

test('the egg: a Kraken is after it from the start', () => {
  assert.equal(withEgg().krakens().length, 1);
});

for (const at of HOLES[0].hexes) {
  test(`the egg: the black hole at ${at.row},${at.col} hatches it, and the Krakens after it are gone`, () => {
    const d = copyOf(withEgg().c);
    arkBeside(d, at);
    // (With nothing in the way of the ark, wherever a Kraken is.)
    d.state.places = d.state.places.map((p) => ({ ...p, row: 0, col: 0 }));
    const came = moveArk(d, at) as Outcome;
    assert.deepEqual([came.through, came.joined, came.quests], ['hole', ['hive_kraken'], [{ id: 'egg', how: 'done' }]]);
    assert.deepEqual(
      [d.state.places, d.state.quests, d.state.fleet.at(-1)],
      [[], [], { id: 'hive_kraken', crew: builtOf(d, 'hive_kraken').crew }],
    );
  });
}

/** The egg is aboard, and the ark is in a nebula. `first`: the Kraken that came for it. */
function egg() {
  const all = withEgg([
    {
      kind: 'black-hole',
      hexes: [
        { row: 4, col: 8 },
        { row: 8, col: 12 },
      ],
    },
    { kind: 'nebula', hexes: [{ row: 4, col: 2 }] },
  ]);
  const [first] = all.krakens();
  return { ...all, first };
}
/** A turn has passed. */
function eggTurn() {
  const all = egg();
  return { ...all, news: all.c.endTurn() };
}
/** And another, before which the first Kraken was put far away. */
function eggTurns() {
  const all = eggTurn(),
    { c, first } = all;
  Object.assign(first, { row: 0, col: 12 });
  return { ...all, news: c.endTurn() };
}

test('a Kraken comes up 3 hexes from the ark at once, seen even where nobody else sees the ark', () => {
  const { c, first } = egg();
  assert.ok(c.hidden);
  assert.deepEqual(
    [hexDistance(first, c.state.ark), first.guards, first.goal, c.isSeen(first)],
    [3, [['hive_kraken']], c.state.ark, true],
  );
});

test('the first Kraken comes up on the way to the black hole', () => {
  assert.ok(hexDistance(egg().first, { row: 4, col: 8 }) <= 3);
});

test('a campaign can be kept with a Kraken after it', () => {
  const { c } = egg();
  assert.ok(reload(c));
});

test('a Kraken comes closer to the hidden ark each turn', () => {
  const { c, news, first, krakens } = eggTurn();
  assert.deepEqual(
    [news && news.chasers, news && news.caught, krakens().length, hexDistance(first, c.state.ark), c.isSeen(first)],
    [undefined, false, 1, 1, true],
  );
});

test('another Kraken comes up every second turn', () => {
  const { news, first, krakens } = eggTurns();
  assert.ok(news && news.chasers?.length === 1 && news.chasers[0] !== first.name);
  assert.equal(krakens().length, 2);
});

test('a Kraken that reaches the ark catches it', () => {
  const { c, first } = eggTurns();
  Object.assign(first, { row: 4, col: 4 });
  const news = c.endTurn();
  assert.deepEqual([news && news.caught, patrolThatCaught(c)], [first.name, first]);
  assert.deepEqual(
    c.fight!.teamFleets[1].map((s) => s.id),
    ['hive_kraken'],
  );
});

test('a Kraken goes for where the ark is, not where it was', () => {
  const { c, krakens } = withEgg(),
    [k] = krakens();
  Object.assign(k, { row: 0, col: 2 });
  assert.equal(moveArk(c, { row: 6, col: 2 }), true);
  assert.deepEqual(k.goal, c.state.ark);
});

/** A Kraken has caught the ark. */
function krakenFight() {
  const at = withEgg(),
    [k] = at.krakens();
  closeIn(k);
  assert.ok(at.c.endTurn());
  return at;
}

test('a Kraken that is beaten is gone, and the quest goes on', () => {
  const won = krakenFight();
  endFight(won.c, { theirs: [0] });
  assert.deepEqual([won.krakens().length, won.c.state.quests!.length, scansOf(won.c, 'hive_kraken')!.has], [0, 1, 1]);
});

test('a Kraken that wins takes the egg', () => {
  const lost = krakenFight(),
    came = endFight(lost.c, { ours: noneLeft(lost.c), theirs: [5] });
  assert.deepEqual(
    [came.quests, lost.c.state.quests, lost.krakens()],
    [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], [], []],
  );
});

test('with nobody left on either side, the egg is still there', () => {
  const drawn = krakenFight(),
    even = endFight(drawn.c, { ours: noneLeft(drawn.c), theirs: [0] });
  assert.deepEqual([even.quests, drawn.c.state.quests!.length, drawn.krakens()], [undefined, 1, []]);
});

test('two Krakens that reach an ark without ships at once take the egg, and there is no fight', () => {
  const empty = withEgg(),
    [k] = empty.krakens();
  closeIn(k);
  empty.c.state.places.push({ ...structuredClone(k), row: 4, col: 1 });
  empty.c.state.fleet = [];
  const news = empty.c.endTurn();
  assert.ok(news && !news.caught);
  assert.deepEqual([news.came!.quests, empty.krakens()], [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], []]);
});

/**
 * The quest that calls from a hex beside the ark, with terrain whose two ends are in these columns of its row: its id, if
 * any comes up.
 */
function eggCall(col: number, { kind = 'black-hole', other = 12, card = EGG } = {}) {
  const c = Campaign.start(
      { ...shipped, places: places('call'), quests: { ...shipped.quests, list: [card] } },
      ships,
      1,
      upgrades,
    ),
    call = callOf(c);
  Object.assign(c.state, {
    terrain: [
      {
        kind,
        hexes: [
          { row: 4, col },
          { row: 4, col: other },
        ],
      },
    ],
  });
  arkAt(c, { row: 4, col: 1 });
  Object.assign(call, { row: 4, col: 2 });
  moveArk(c, call);
  return call.quest?.id;
}

test('the egg comes up only with a black hole near enough', () => {
  assert.deepEqual(
    [eggCall(10), eggCall(4), eggCall(11), eggCall(5, { kind: 'star' })],
    ['egg', undefined, undefined, undefined],
  );
});

test("the egg doesn't come up with the other end of the black hole right there", () => {
  assert.equal(eggCall(4, { other: 8 }), undefined, 'the other end is right there');
});

test('the egg comes up with a black hole at any distance if a later step may begin anywhere', () => {
  const card = { ...EGG, steps: [{ text: '', go: { distance: [1, 2] as [number, number] } }, ...EGG.steps] };
  assert.equal(eggCall(4, { card }), 'egg', 'a later step may begin anywhere');
});

test("a kept campaign with a Kraken that isn't after anything is refused", () => {
  const { c } = withEgg();
  assert.ok(reload(c));
  assert.equal(reload(c, { quests: [] }), null);
});

test('a Kraken never comes up in a storm, which it could not get out of', () => {
  // (All around the ark, but for one hex.)
  const around = hexesOf(shipped.map)
      .filter((h) => hexDistance(h, { row: 4, col: 2 }) === 3)
      .slice(1),
    { c, krakens } = withEgg([...HOLES, { kind: 'storm', hexes: around }]),
    [k] = krakens();
  assert.deepEqual([c.keepsOut(around[0]), c.keepsOut(k), wayOf(c, k).length > 0], [true, false, true]);
});

test('a Kraken tells the Dominion nothing', () => {
  const { c, krakens } = withEgg();
  c.endTurn();
  assert.equal(hexDistance(krakens()[0], c.state.ark), 1);
  assert.ok(!c.state.trail, "patrols don't learn from it where the ark is");
});

/** Puts every Kraken far from the ark, each on a hex of its own. */
const farOff = (krakens: Place[]) => krakens.forEach((k, i) => Object.assign(k, { row: 0, col: 12 - i }));

test('Krakens are seen as they move, and have a name each', () => {
  const { c, krakens } = withEgg();
  c.endTurn();
  for (let i = 0; i < 12; i++) {
    if (krakens().length === 3) c.state.places = [];
    farOff(krakens());
    c.state.seen = [];
    Object.assign(c.state.quests![0], { taken: c.state.turn - 1, until: c.state.turn + 2 }); // (another one comes)
    c.endTurn();
    assert.ok(c.isSeen(krakens()[0]));
    assert.equal(new Set(krakens().map((k) => k.name)).size, krakens().length);
  }
});

/** A turn has passed, with the one Kraken still far away: the next turn is due to bring another. */
function anotherIsDue() {
  const all = withEgg(),
    [k] = all.krakens();
  farOff([k]);
  all.c.endTurn();
  return { ...all, k };
}

test('no more Krakens come while one has the ark', () => {
  const { c, k, krakens } = anotherIsDue();
  closeIn(k);
  const news = c.endTurn();
  assert.deepEqual([news && news.caught, news && news.chasers, krakens().length], [k.name, undefined, 1]);
});

test('no more Krakens come for another quest that is taken on in a turn that one is due in', () => {
  const d = copyOf(anotherIsDue().c);
  d.state.turn++;
  d.state.places.push({
    ...d.state.ark,
    kind: 'call',
    name: 'Call',
    guards: [[]],
    ours: false,
    quest: { id: 'smugglers-run' },
  });
  const came = d.act(0) as Outcome;
  assert.deepEqual([came.quests, came.chasers], [[{ id: 'smugglers-run', how: 'taken' }], undefined]);
});

test('no Kraken comes when there is nobody to come', () => {
  const [option] = shipped.places.find((p) => p.id === 'kraken')!.options,
    none = withEgg(HOLES, { kraken: { options: [{ ...option, guards: { ...option.guards, chance: 0 } }] } });
  assert.deepEqual([none.came.chasers, none.krakens()], [undefined, []]);
});

/** The turns, of the next so many, as which Krakens come, with every other one gone before it can reach the ark. */
function turnsWithKrakens(c: Campaign, turns: number): number[] {
  const came: number[] = [];
  for (let turn = 1; turn <= turns; turn++) {
    c.state.places = [];
    const news = c.endTurn();
    if (news && news.chasers) came.push(turn);
  }
  return came;
}

for (const turns of [1, 2, 3]) {
  test(`Krakens come every second turn from when the quest was taken on, also if a ship was lent for ${turns}`, () => {
    const { c, q } = withEgg(HOLES, { egg: { turns: 9, steps: [{ text: '', lend: turns }, ...EGG.steps] } });
    q.at = { ...c.state.ark };
    assert.ok(lend(c, q, c.state.fleet[0].id));
    assert.deepEqual(turnsWithKrakens(c, 6), [2, 4, 6], `lent for ${turns}`);
  });
}

test('Krakens come every second turn from when the quest was taken on, also if something was held on to', () => {
  const { c } = withEgg(HOLES, { egg: { turns: 1, steps: [{ text: '', hold: 6 }] } });
  assert.deepEqual(turnsWithKrakens(c, 5), [2, 4]);
});

test('every quest that ends in a turn is told, however it ends', () => {
  const { c, q, krakens } = withEgg(),
    [k] = krakens();
  closeIn(k);
  c.state.places.push({ ...structuredClone(k), row: 4, col: 1, after: 'other' });
  c.state.quests!.push(
    { ...q, id: 'other' },
    { id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: c.state.turn },
  );
  c.state.fleet = [];
  assert.deepEqual(
    cameOfTurn(c)!.quests!.map((n) => [n.id, n.how]),
    [
      ['smugglers-run', 'failed'],
      ['egg', 'failed'],
      ['other', 'failed'],
    ],
  );
});

test('a quest that is done where it was taken on is told as the turn ends', () => {
  // It is taken on where it ends, or a storm brings that to the ark.
  const cloud = withEgg([...HOLES, { kind: 'nebula', hexes: [{ row: 4, col: 2 }] }], {
    egg: { steps: [{ text: '', go: { distance: [0, 8], terrain: 'nebula' } }] },
  });
  const came = cameOfTurn(cloud.c)!;
  assert.deepEqual([came.quests, came.joined], [[{ id: 'egg', how: 'done' }], ['hive_kraken']]);
});
