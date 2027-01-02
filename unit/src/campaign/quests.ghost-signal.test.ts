// The campaign's quests (src/campaign/quests.ts): the ghost signal, and other signals that are tracked down by readings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../../../src/maths/hex.ts';
import {
  arrive,
  canHear,
  couldBe,
  hasSpot,
  lookAt,
  questsHere,
  stepOf,
  takeReading,
  sendChasers,
  takeOn,
} from '../../../src/campaign/quests.ts';
import { arkAt } from './ark.set-up.ts';
import { reload } from './state.set-up.ts';
import { answerCall, arkStays, draw, onCard, shipped, start, step } from './quests.set-up.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';
import { improvementChoices } from '../../../src/campaign/blueprints.ts';
import type { QuestState } from '../../../src/campaign/quest-state.ts';

/** A campaign that is after the ghost signal, on a map with nothing else on it. */
function tracking(seed = 1) {
  const c = start(undefined, seed, ['call', 'mine', 'patrol']);
  answerCall(c, { id: 'ghost-signal' });
  Object.assign(c.state, { places: [], noticed: [] });
  const [q] = c.state.quests!;
  /** Put the ark somewhere, at the start of a turn. */
  const at = (h: Hex) => {
    arkStays(c, h);
    Object.assign(c.state, { moved: 0, acted: false });
  };
  return { c, q, at };
}
const has = (list: readonly Hex[], h: Hex) => list.some((one) => sameHex(one, h));
/** Of the hexes that the signal could come from, those where it doesn't. */
const elsewhere = (c: Campaign, q: QuestState) => couldBe(c, q).filter((h) => !sameHex(h, q.signal!));
/** A place of this kind, with nothing seen to and nobody guarding it. */
const emptyPlace = (c: Campaign, kind: string, { row, col }: Hex) => ({
  row,
  col,
  kind,
  name: 'X',
  ours: false,
  guards: c.rules.places.find((p) => p.id === kind)!.options.map(() => []),
});

/** `each` looks at the signal just taken on, in campaigns of several seeds. */
function eachSignal(each: (all: ReturnType<typeof tracking>) => void): void {
  for (let seed = 1; seed < 9; seed++) each(tracking(seed));
}
const awayOf = ({ c, q }: ReturnType<typeof tracking>) => hexDistance(c.state.ark, q.signal!);

test('ghost signal: the signal is as far off as the card says', () => {
  eachSignal((all) => {
    const [least, most] = stepOf(all.c, all.q).track!.distance,
      away = awayOf(all);
    assert.ok(away >= least && away <= most);
  });
});

test('ghost signal: the first reading comes with the quest', () => {
  eachSignal((all) =>
    assert.deepEqual([all.q.readings, all.q.tried], [[{ ...all.c.state.ark, away: awayOf(all) }], []]),
  );
});

test('ghost signal: a reading leaves the hexes that are as far away as the signal', () => {
  eachSignal((all) => {
    const { c, q } = all,
      { ark } = c.state;
    assert.deepEqual(
      couldBe(c, q),
      hexesOf(c.rules.map).filter((h) => hexDistance(h, ark) === awayOf(all) && !sameHex(h, c.state.flagship)),
    );
    assert.ok(has(couldBe(c, q), q.signal!));
  });
});

test('ghost signal: there is nothing new to hear from the same hex', () => {
  eachSignal(({ c, q }) => assert.deepEqual([canHear(c), takeReading(c, q)], [[], null]));
});

test('ghost signal: the readings are kept with the campaign', () => {
  eachSignal(({ c }) => assert.deepEqual(reload(c)!.state, c.state));
});

test("a reading takes the ark's work, and only one that can tell more is offered", () => {
  const { c, q, at } = tracking(),
    before = couldBe(c, q),
    ark = { ...c.state.ark };
  const other = hexesOf(c.rules.map).find((h) => hexDistance(h, ark) === 2 && !has(before, h))!;
  at(other);
  c.state.acted = true;
  assert.equal(takeReading(c, q), null, 'not after other work');
  c.state.acted = false;
  const came = takeReading(c, q)!,
    after = couldBe(c, q);
  assert.deepEqual(came.quests, [
    { id: q.id, how: 'next', heard: { away: hexDistance(other, q.signal!), left: after.length } },
  ]);
  assert.ok(c.state.acted && after.length < before.length && has(after, q.signal!));
  assert.ok(
    after.every((h) => has(before, h) && hexDistance(h, other) === hexDistance(other, q.signal!)),
    'where both agree',
  );
  q.readings = hexesOf(c.rules.map)
    .filter((h) => !sameHex(h, q.signal!))
    .map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
  at(ark);
  assert.deepEqual([couldBe(c, q), canHear(c)], [[q.signal], []], 'nothing more to tell');
});

test('what the ark has seen where a signal could come from leaves that hex out, but not ships that move there', () => {
  const { c, q, at } = tracking(),
    [one, two, three, four] = elsewhere(c, q),
    index = (h: Hex) => h.row * c.rules.map.width + h.col;
  c.state.places = [emptyPlace(c, 'mine', one), emptyPlace(c, 'mine', two)];
  c.state.noticed = [0];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.blocks && !t.drifts)!.id, hexes: [three, four] }];
  c.state.seen = c.state.seen.filter((i) => ![one, two, three, four].map(index).includes(i));
  c.uncover(three);
  assert.deepEqual(
    [one, two, three, four].map((h) => has(couldBe(c, q), h)),
    [false, true, false, true],
    "the player can't know of the others",
  );
  c.uncover(one);
  c.state.places = [{ ...one, kind: 'patrol', name: 'X', ours: false, guards: [[]] }];
  assert.ok(has(couldBe(c, q), one));
  c.state.places = [];
  at(one);
  arrive(c);
  assert.ok(!has(couldBe(c, q), one), 'nor where the ark has been');
  arrive(c);
  assert.equal(q.tried!.length, 1);
});

test('the ghost signal is found by going there, whether the player knew or not, and gives a rare improvement', () => {
  const { c, q, at } = tracking(),
    to = q.signal!,
    side = hexesOf(c.rules.map).find((h) => hexDistance(h, to) === 1)!;
  assert.deepEqual([hasSpot(q), questsHere(c), sameHex(q.at, to)], [false, [], false], 'no mark on the map');
  assert.ok(has(couldBe(c, q), lookAt(c, q)));
  at(side);
  const came = moveArk(c, to) as Outcome;
  assert.deepEqual([came.quests, came.offer, c.state.quests], [[{ id: 'ghost-signal', how: 'done' }], true, []]);
  assert.ok(
    improvementChoices(c).length &&
      improvementChoices(c).every((one) => one.signature || c.rules.blueprints.rare.includes(one.id)),
    "a ship's signature is as rare",
  );
});

/** A card whose first step is a signal 2 or 3 hexes away, and whose second holds on. */
const signalThenHold = () =>
  onCard({
    steps: [
      { ...step, track: { distance: [2, 3] } },
      { ...step, hold: 2 },
    ],
    gives: { metal: 1 },
  });

test('a kept signal loads as it was', () => {
  assert.ok(signalThenHold().parse());
});

for (const [what, bad] of [
  ['no signal', () => ({ signal: undefined })],
  ['an empty list of readings', () => ({ readings: [] })],
  ['no readings', () => ({ readings: undefined })],
  ['no hexes tried', () => ({ tried: undefined })],
  ['a hex tried off the map', () => ({ tried: [{ row: -1, col: 0 }] })],
  ['a signal off the map', () => ({ signal: { row: 99, col: 0 } })],
  ['a reading that is wrong', (q: QuestState) => ({ readings: [{ ...q.readings![0], away: 9 }] })],
] as const) {
  test(`a kept signal with ${what} is refused`, () => {
    const { q, parse } = signalThenHold();
    Object.assign(q, bad(q));
    assert.equal(parse(), null);
  });
}

test('a signal can be a step before others', () => {
  const { c, q, parse } = signalThenHold();
  arkAt(c, q.signal!);
  arrive(c);
  assert.deepEqual(
    [q.step, q.signal, q.readings, q.tried, q.keepUntil !== undefined],
    [1, undefined, undefined, undefined, true],
  );
  assert.ok(parse());
});

test('a kept quest with a signal at a step that has none is refused', () => {
  const { c, q, parse } = signalThenHold();
  arkAt(c, q.signal!);
  arrive(c);
  q.signal = { row: 1, col: 1 };
  assert.equal(parse(), null);
});

test('what is looked at for a signal is the nearest hex it could come from, which gives nothing away', () => {
  let elsewhere = 0;
  for (let seed = 1; seed < 9; seed++) {
    const { c, q, at } = tracking(seed);
    at({ row: 1, col: 6 });
    const far = (h: { row: number; col: number }) => hexDistance(h, c.state.ark),
      seen = lookAt(c, q);
    assert.equal(far(seen), Math.min(...couldBe(c, q).map(far)));
    if (!sameHex(seen, q.signal!)) elsewhere++;
  }
  assert.ok(elsewhere > 0);
});

test("a signal still can't come from the flagship's home once that has left it", () => {
  const { c, q } = tracking(),
    [one, two] = elsewhere(c, q);

  Object.assign(c.state, { flagship: { ...one }, terrain: [], alarm: c.rules.alarm.max });
  const before = couldBe(c, q);
  assert.ok(!has(before, one));
  c.endTurn();
  assert.deepEqual(couldBe(c, q), before);
  c.state.flagship = { ...two };
  assert.deepEqual(couldBe(c, q), before, 'where it is now tells nothing');
});

test("a signal can't come from the flagship, or a place that is uncovered, but from a nebula", () => {
  const { c, q } = tracking(),
    [one, two, three] = elsewhere(c, q);
  c.state.flagship = one;
  c.state.places = [emptyPlace(c, 'mine', two)];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.look === 'nebula')!.id, hexes: [three] }];
  for (const h of [two, three]) c.uncover(h);
  assert.equal(c.isNoticed(c.state.places[0]), false);
  assert.deepEqual(
    [one, two, three].map((h) => has(couldBe(c, q), h)),
    [false, false, true],
  );
});

/** A hex 2 from the ark, from which a reading would tell more. */
function tellingHex(c: Campaign, q: QuestState): Hex {
  const could = couldBe(c, q);
  return hexesOf(c.rules.map).find(
    (h) =>
      hexDistance(h, c.state.ark) === 2 && !has(could, h) && new Set(could.map((one) => hexDistance(one, h))).size > 1,
  )!;
}

test('no reading while a fight is on', () => {
  const { c, q, at } = tracking();
  at(tellingHex(c, q));
  assert.deepEqual(canHear(c), [q]);
  c.state.fight = 'flagship';
  assert.deepEqual(canHear(c), []);
});

test('the step after a signal is where it was found', () => {
  const { c, q } = onCard({
      steps: [
        { ...step, track: { distance: [2, 3] } },
        { ...step, give: { name: 'Pay', metal: 1, crew: 0 } },
      ],
      gives: { crew: 1 },
    }),
    to = q.signal!;
  arkAt(c, to);
  arrive(c);
  assert.deepEqual([q.step, q.at, questsHere(c)], [1, to, [q]]);
});

test('no other quest is drawn on a hidden signal', () => {
  for (let seed = 1; seed < 30; seed++) {
    const { c, q } = tracking(seed),
      free = c.freeHexes.filter((h) => !sameHex(h, c.state.ark) && !sameHex(h, q.signal!));
    // (All other hexes are taken.)
    c.state.places = free.slice(1).map((h) => emptyPlace(c, 'mine', h));
    takeOn(c, { id: 'smugglers-run' }, c.state.ark);
    assert.deepEqual(c.state.quests![1].at, { row: free[0].row, col: free[0].col });
  }
});

test('nobody calls about the ghost signal when no blueprint has room for an improvement', () => {
  const comes = (room: number) =>
    draw([shipped.quests.list.find((q) => q.id === 'ghost-signal')!], () => {
      shipped.blueprints.room = room;
    }).quest;
  const { room } = shipped.blueprints;
  try {
    assert.deepEqual([!!comes(room), !!comes(0)], [true, false]);
  } finally {
    shipped.blueprints.room = room;
  }
});

test('ships that are after the ark for a signal come from the way it could be', () => {
  const chased = shipped.quests.list.find((q) => q.chased)!.chased!,
    { c, q } = onCard({ steps: [{ ...step, track: { distance: [4, 6] } }], chased, gives: { metal: 1 } }, {}, [
      'call',
      'mine',
      chased.by,
    ]);
  c.state.places = [];
  c.state.noticed = [];
  c.state.terrain = [];
  arkAt(c, { row: 4, col: 6 });
  const free = c.freeHexes.filter((h) => !c.keepsOut(h));
  sendChasers(c, 'own');
  const [chaser] = c.state.places,
    near = lookAt(c, q),
    ring = free.filter((h) => hexDistance(h, c.state.ark) === hexDistance(chaser, c.state.ark));
  assert.equal(hexDistance(chaser, near), Math.min(...ring.map((h) => hexDistance(h, near))));
});
