// Tweaks to the lists that grow as the game does (src/config/list-tweaks.ts): what one keeps, and what a later release still brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAMED_LISTS, unknownEntries } from '../../../src/config/list-tweaks.ts';
import { applyTweak, tweakFor } from '../../../src/config/tweaks.ts';
import type { Json } from '../../../src/config/types.ts';
import { isObject } from '../../../src/maths/util.ts';
import { assertFails, CAMPAIGN, fsRead, loadTweaked, SHIP_LIST } from './tweaks.set-up.ts';

/** A list that the game has, and the one it has after a later release. */
const threeShips = () => ({ ships: ['a', 'b', 'c'] }),
  moreShips = { ships: ['new', 'a', 'b', 'c', 'newer'] };

test('a ship list that was saved as it is makes no tweak', () => {
  assert.equal(tweakFor(SHIP_LIST, threeShips(), threeShips()), undefined);
});

for (const [what, ships, change, then] of [
  ['added', ['a', 'b', 'c', 'mine'], { entries: { mine: 'mine' } }, ['new', 'a', 'b', 'c', 'newer', 'mine']],
  ['removed', ['a', 'c', 'mine'], { entries: { b: null, mine: 'mine' } }, ['new', 'a', 'c', 'newer', 'mine']],
  [
    'moved',
    ['mine', 'c', 'a'],
    { entries: { b: null, mine: 'mine' }, order: ['mine', 'c', 'a'] },
    ['mine', 'c', 'a', 'new', 'newer'],
  ],
] as const) {
  test(`a ship list tweak says which ships were ${what}, so ships the game gets later still show up`, () => {
    const tweak = tweakFor(SHIP_LIST, threeShips(), { ships: [...ships] });
    assert.deepEqual(tweak, { ships: change });
    assert.deepEqual(applyTweak(SHIP_LIST, threeShips(), tweak), { ships });
    assert.deepEqual(applyTweak(SHIP_LIST, moreShips, tweak), { ships: then });
  });
}

test("a ship of the player's own that the game now has too is in the list once", () => {
  assert.deepEqual(applyTweak(SHIP_LIST, { ships: ['a', 'mine'] }, { ships: { entries: { mine: 'mine' } } }), {
    ships: ['a', 'mine'],
  });
});

test('the same ship twice is left for the checks to refuse', () => {
  assert.deepEqual(tweakFor(SHIP_LIST, { ships: ['a'] }, { ships: ['a', 'a'] }), { ships: ['a', 'a'] });
});

test('a whole list, as in a tweak written by hand, takes the place of the list', () => {
  assert.deepEqual(applyTweak(SHIP_LIST, threeShips(), { ships: ['b'] }), { ships: ['b'] });
});

for (const [what, ships] of [
  ['something it does not know', { add: ['talon_interceptor'] }],
  ['entries that are a list', { entries: ['talon_interceptor'] }],
  ['an order that is no list', { order: 'talon_interceptor' }],
  ['nothing in it', {}],
  ['null for its entries', { entries: null }],
] as const) {
  test(`a tweak to a list with ${what} is refused`, () => {
    assertFails(() => loadTweaked({ [SHIP_LIST]: { ships } }), 'ships must be a list, not an object');
  });
}

for (const typed of [{}, 'x', 5] as const) {
  test(`${JSON.stringify(typed)} in place of a list is left for the checks to refuse`, () => {
    const tweak = tweakFor(SHIP_LIST, threeShips(), { ships: typed });
    assert.deepEqual(applyTweak(SHIP_LIST, threeShips(), tweak), { ships: typed });
  });
}

test('a list with an entry called __proto__ is kept whole, as a merge patch leaves that name out', () => {
  const edited = { ships: ['a', '__proto__'] };
  assert.deepEqual(applyTweak(SHIP_LIST, threeShips(), tweakFor(SHIP_LIST, threeShips(), edited)), edited);
});

const quest = (id: string, turns: number) => ({ id, turns, text: 'Find it' });
const campaign = (...list: Json[]) => ({ quests: { list } });
const twoQuests = () => campaign(quest('a', 5), quest('b', 6));

test('the tweak of a changed quest has only what was changed in it', () => {
  const tweak = tweakFor(CAMPAIGN, twoQuests(), campaign(quest('a', 5), quest('b', 9)));
  assert.deepEqual(tweak, { quests: { list: { entries: { b: { turns: 9 } } } } });
});

test('whoever changed one quest still gets the quests that the game adds, and its changes to the others', () => {
  const tweak = { quests: { list: { entries: { b: { turns: 9 } } } } },
    later = campaign(quest('a', 7), quest('b', 6), quest('new', 3));
  assert.deepEqual(applyTweak(CAMPAIGN, later, tweak), campaign(quest('a', 7), quest('b', 9), quest('new', 3)));
});

test('whoever changed one quest still gets what the game changes in the rest of it', () => {
  const tweak = { quests: { list: { entries: { b: { turns: 9 } } } } },
    later = campaign({ ...quest('b', 6), text: 'Find it soon' });
  assert.deepEqual(applyTweak(CAMPAIGN, later, tweak), campaign({ ...quest('b', 9), text: 'Find it soon' }));
});

test('a change to a quest that the game no longer has is left out', () => {
  const tweak = { quests: { list: { entries: { gone: { turns: 9 } } } } };
  assert.deepEqual(applyTweak(CAMPAIGN, twoQuests(), tweak), twoQuests());
});

test("a quest of the player's own stays when the game drops another", () => {
  const tweak = tweakFor(CAMPAIGN, twoQuests(), campaign(...twoQuests().quests.list, quest('mine', 1)));
  assert.deepEqual(applyTweak(CAMPAIGN, campaign(quest('a', 5)), tweak), campaign(quest('a', 5), quest('mine', 1)));
});

test("a quest of the player's own stays as it is when the game gets another of the same name", () => {
  const tweak = tweakFor(CAMPAIGN, twoQuests(), campaign(...twoQuests().quests.list, quest('mine', 1))),
    later = campaign(...twoQuests().quests.list, { id: 'mine', ship: 'talon_interceptor' });
  assert.deepEqual(applyTweak(CAMPAIGN, later, tweak).quests.list.at(-1), quest('mine', 1));
});

test('a number in place of a quest is left for the checks to refuse', () => {
  const tweak = { quests: { list: { entries: { a: 5 } } } };
  assert.deepEqual(applyTweak(CAMPAIGN, campaign(quest('a', 5)), tweak), campaign(5));
});

test('the entries that a tweak changes or takes out though the game has none such are found', () => {
  const entries = { a: { turns: 1 }, b: null, typo: { turns: 1 }, gone: null, mine: quest('mine', 1) };
  assert.deepEqual(unknownEntries(CAMPAIGN, twoQuests(), { quests: { list: { entries } } }), [
    'quests.list: typo',
    'quests.list: gone',
  ]);
});

test('a field that was taken out of a quest stays out', () => {
  const edited = campaign({ id: 'a', turns: 5 }, quest('b', 6)),
    tweak = tweakFor(CAMPAIGN, twoQuests(), edited);
  assert.deepEqual(applyTweak(CAMPAIGN, twoQuests(), tweak), edited);
});

test('a quest whose fields were only put in another order makes no tweak', () => {
  assert.equal(
    tweakFor(CAMPAIGN, twoQuests(), campaign({ text: 'Find it', turns: 5, id: 'a' }, quest('b', 6))),
    undefined,
  );
});

test('a quest without an id leaves the list whole, for the checks to refuse', () => {
  const edited = campaign({ turns: 5 });
  assert.deepEqual(tweakFor(CAMPAIGN, twoQuests(), edited), edited);
});

/** The files of `config/` but for the ships themselves. */
const FILES = ['campaign', 'game', 'gauntlet', 'missions', 'net', 'ships/index', 'sound', 'teams'].map(
  (name) => `config/${name}.json`,
);

/** Lists of things with a name that don't grow: a player who changes one means the whole list. */
const KEPT_WHOLE = ['start.ships'];

/** Each list in this part of a file, with where it is. (Not those inside a list: they are part of its entries.) */
function listsIn(value: Json, at = ''): [string, Json[]][] {
  if (Array.isArray(value)) return [[at, value]];
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([key, inside]) => listsIn(inside, at ? `${at}.${key}` : key));
}

/** What looks like the name of this entry: its id, name or type, or the entry if it is an id itself. */
const nameOf = (entry: Json): Json =>
  isObject(entry) ? (entry.id ?? entry.name ?? entry.type) : /^[a-z_]+$/i.exec(entry)?.[0];

for (const path of FILES) {
  const named = NAMED_LISTS[path] ?? {},
    lists = new Map(listsIn(fsRead(path)));

  for (const [at, nameField] of Object.entries(named)) {
    test(`each entry of ${at} in ${path} has a name of its own`, () => {
      const names = lists.get(at)!.map((entry) => (nameField ? entry[nameField] : entry));
      assert.ok(names.every((name) => typeof name === 'string' && !/^\d+$/.test(name))); // (an object puts its numbers first)
      assert.equal(new Set(names).size, names.length);
    });
  }

  test(`every list in ${path} whose entries have a name is among the named lists`, () => {
    const withNames = [...lists].filter(([, list]) => list.length && list.every(nameOf)).map(([at]) => at);
    assert.deepEqual(
      withNames.filter((at) => !(at in named) && !KEPT_WHOLE.includes(at)),
      [],
    );
  });
}

test('whoever changed the names of aces still gets those that the game adds', () => {
  const tweak = tweakFor(CAMPAIGN, { aces: { names: ['Ann', 'Bo'] } }, { aces: { names: ['Ann'] } });
  assert.deepEqual(applyTweak(CAMPAIGN, { aces: { names: ['Ann', 'Bo', 'New'] } }, tweak), {
    aces: { names: ['Ann', 'New'] },
  });
});
