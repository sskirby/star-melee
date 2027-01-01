// The map of a campaign (src/campaign/campaign.ts): what is dealt out on it, and how the ark moves and sees on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, redrawsOf, type CampaignState } from '../../../src/campaign/campaign.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import type { CampaignGuards } from '../../../src/config/types.ts';
import { guards, place, rules, shipped, ships } from './campaign.set-up.ts';

/** Are the two hexes neighbours as they are drawn: are their middles the nearest that there are? */
const touching = (a: Hex, b: Hex) => {
  const x = a.col + (a.row % 2) / 2 - b.col - (b.row % 2) / 2,
    y = ((a.row - b.row) * Math.sqrt(3)) / 2;
  return Math.abs(Math.hypot(x, y) - 1) < 1e-9;
};
/** Every hex of the map, with the fewest steps from neighbour to neighbour that it takes to get there from `start`. */
function stepsFrom(start: Hex, map: readonly Hex[]): Map<Hex, number> {
  const steps = new Map([[start, 0]]);
  for (const [at, n] of steps)
    for (const next of map) if (touching(at, next) && !steps.has(next)) steps.set(next, n + 1); // (a Map goes on to what is added)
  return steps;
}

test('the distance between hexes is the number of steps between neighbours', () => {
  const map = hexesOf({ width: 6, height: 6 });
  for (const start of map)
    for (const [to, n] of stepsFrom(start, map)) assert.equal(hexDistance(start, to), n, JSON.stringify([start, to]));
});

const kindOf = (id: string) => shipped.places.find((k) => k.id === id)!;
/** Does this kind of shipped place weaken the flagship? */
const weakens = (id: string) => {
  const { weakens, lastBattle } = kindOf(id);
  return !!weakens || !!lastBattle;
};
let shippedMaps: CampaignState[] | undefined;
/** A hundred maps of the shipped campaign. They take about a second to deal out, so the tests of them share them. */
const maps = () =>
  (shippedMaps ??= Array.from({ length: 100 }, (_, seed) => Campaign.start(shipped, ships, seed).state));
/** How many different kinds of places on this map are so. */
const kindsThatAre = (state: CampaignState, so: (id: string) => unknown) =>
  new Set(state.places.map((p) => p.kind).filter(so)).size;

test('every map has so many rare places, and so many worlds that weaken the flagship', () => {
  for (const [seed, state] of maps().entries()) {
    assert.equal(
      kindsThatAre(state, (id) => kindOf(id).rare),
      shipped.map.rare,
      `seed ${seed}`,
    );
    assert.equal(kindsThatAre(state, weakens), shipped.map.worlds, `seed ${seed}`);
  }
});

test('every map has all the places of its kinds, with names that are used once while they last', () => {
  for (const [seed, state] of maps().entries()) {
    for (const kind of shipped.places.filter(
      (k) => !(k.rare || weakens(k.id)) || state.places.some((p) => p.kind === k.id),
    )) {
      const mine = state.places.filter((p) => p.kind === kind.id);
      assert.equal(mine.length, kind.count, `${kind.id}, seed ${seed}`);
      assert.equal(
        new Set(mine.map((p) => p.name)).size,
        Math.min(kind.count, kind.names.length),
        'names are used once',
      );
    }
  }
});

/** How far along the way from the ark to the flagship something is on a new map: from 0 to 1. */
const alongTheWay = (at: Hex, { ark, flagship }: CampaignState) => {
  const from = hexDistance(at, ark);
  return from / (from + hexDistance(at, flagship));
};

test('every place is on the map, as far along the way as its kind should be', () => {
  for (const [seed, state] of maps().entries()) {
    for (const p of state.places) {
      const kind = kindOf(p.kind),
        along = alongTheWay(p, state);
      assert.ok(along >= kind.where[0] && along <= kind.where[1], `${p.name} is ${along} of the way, seed ${seed}`);
      assert.ok(p.row >= 0 && p.row < shipped.map.height && p.col >= 0 && p.col < shipped.map.width);
    }
  }
});

/** Every ship that guards a place on these maps, with the kind of place and the thing to do there that it guards. */
const guardsOn = (states: CampaignState[]) =>
  states.flatMap(({ places }) =>
    places.flatMap((p) => p.guards.flatMap((ids, option) => ids.map((id) => ({ id, kind: p.kind, option })))),
  );

test('a place is guarded only by ships that may guard it', () => {
  const all = guardsOn(maps());
  for (const { id, kind, option } of all)
    assert.ok((kindOf(kind).options[option].guards!.from ?? shipped.dominion).includes(id), id);
  assert.ok(all.length > 0, 'some places are guarded');
});

test('the places, the ark and the flagship are all apart', () => {
  for (const [seed, state] of maps().entries()) {
    const spots = [state.ark, state.flagship, ...state.places];
    spots.forEach((a, i) =>
      spots.slice(0, i).forEach((b) => assert.ok(hexDistance(a, b) >= shipped.map.spacing, `seed ${seed}`)),
    );
  }
});

test('the same seed gives the same map, another seed another', () => {
  assert.deepEqual(Campaign.start(shipped, ships, 5).state, Campaign.start(shipped, ships, 5).state);
  assert.notDeepEqual(Campaign.start(shipped, ships, 5).state.places, Campaign.start(shipped, ships, 6).state.places);
});

test('a map with too many places for the room it has takes as many as fit', () => {
  const { state } = Campaign.start(
    rules({ map: { width: 7, height: 5, spacing: 4, rare: 0, worlds: 0 }, places: [place({ count: 100 })] }),
    ships,
    1,
  );
  assert.equal(state.places.length, 7 * 5 - 2);
});

test('a crowded map is drawn again often, but a large one less, or it would keep the player waiting', () => {
  const {
      map: { width, height },
    } = shipped,
    count = Campaign.start(shipped, ships, 1).state.places.length;
  assert.deepEqual([redrawsOf(width * height, count), redrawsOf(31 * 21, 140), redrawsOf(35, 0)], [74, 5, 80]);
});

test('there are more guards near the flagship', () => {
  const many = { ...guards, ships: [1, 3] } as CampaignGuards;
  const { state } = Campaign.start(
    rules({
      places: [
        place({ id: 'near', where: [0, 0.2], options: [{ name: '', guards: many }] }),
        place({ id: 'far', where: [0.8, 1], options: [{ name: '', guards: many }] }),
      ],
    }),
    ships,
    1,
  );
  assert.deepEqual(
    state.places.map((p) => p.guards[0].length),
    [1, 3],
  );
});

test('of the rare kinds of places each map has a few, not always the same', () => {
  const kinds = ['a', 'b', 'c'].map((id) => place({ id, rare: true })),
    some = (rare: number, seed: number) =>
      Campaign.start(
        rules({ map: { ...shipped.map, rare }, places: [kinds[0], place(), ...kinds.slice(1)] }),
        ships,
        seed,
      ).state.places;
  const drawn = Array.from({ length: 30 }, (_, seed) => some(2, seed).map((p) => p.kind));
  for (const [first, ...rare] of drawn) assert.deepEqual([first, new Set(rare).size], ['spot', 2]);
  assert.equal(new Set(drawn.flat()).size, 4);
  assert.equal(some(9, 5).length, 4, 'no more than there are');
});

test('of the worlds that weaken the flagship each map has a few, not always the same, and no kind twice', () => {
  const some = (worlds: number, seed: number) =>
    Campaign.start(
      rules({
        map: { ...shipped.map, worlds },
        places: [
          place(),
          ...['a', 'b', 'c'].map((id) => place({ id, weakens: { crew: 0.9 } })),
          place({ id: 'd', lastBattle: { noShield: true } }),
        ],
      }),
      ships,
      seed,
    ).state.places.map((p) => p.kind);
  const drawn = Array.from({ length: 30 }, (_, seed) => some(2, seed));
  for (const kinds of drawn) assert.deepEqual([kinds[0], new Set(kinds.slice(1)).size, kinds.length], ['spot', 2, 3]);
  assert.equal(new Set(drawn.flat()).size, 5);
  assert.equal(some(9, 5).length, 5);
});

// ---------------------------------------------------------------- moving

/** A new campaign with its one place six hexes to the right of the ark, not yet noticed. `at` is so many hexes to the right of where the ark began. */
function sixOff() {
  const c = Campaign.start(rules(), ships, 1),
    { ark } = c.state,
    at = (cols: number) => ({ row: ark.row, col: ark.col + cols });
  const [spot] = c.state.places;
  Object.assign(spot, at(6));
  c.state.noticed = [];
  return { c, at, spot };
}
/** The ark has moved one hex toward it. */
function oneHexOn() {
  const s = sixOff();
  assert.ok(s.c.move(s.at(1)));
  return s;
}
/** And another. */
function twoHexesOn() {
  const s = oneHexOn();
  assert.ok(s.c.move(s.at(2)));
  return s;
}

test('the ark sees two hexes around it, and no further', () => {
  const { c, at } = sixOff();
  assert.ok(c.isSeen(at(2)) && !c.isSeen(at(3)));
});

for (const [where, cols] of [
  ['to where it is', 0],
  ['three hexes at once', 3],
] as const) {
  test(`the ark can't move ${where}, and loses no move over it`, () => {
    const { c, at } = sixOff();
    assert.deepEqual([c.move(at(cols)), c.movesLeft], [false, 2]);
  });
}

test("the ark can't move off the map, and loses no move over it", () => {
  const { c } = sixOff();
  assert.deepEqual([c.move({ row: c.state.ark.row, col: -1 }), c.movesLeft], [false, 2]);
});

test('a move uncovers what is near where it goes', () => {
  const { c, at } = oneHexOn();
  assert.ok(c.isSeen(at(3)));
});

test('a move notices what is further, without showing what it is', () => {
  const { c, spot } = oneHexOn();
  assert.ok(c.isNoticed(spot) && !c.isSeen(spot), 'something is there');
});

test('after one hex the ark can go one more this turn, not two', () => {
  const { c, at } = oneHexOn();
  assert.equal(c.movesLeft, 1);
  assert.equal(c.move(at(3)), false);
  assert.ok(c.move(at(2)));
});

test('after two hexes the ark has no move left', () => {
  const { c } = twoHexesOn();
  assert.equal(c.movesLeft, 0);
});

test('a new turn gives the ark its two moves again', () => {
  const { c } = twoHexesOn();
  assert.ok(c.endTurn());
  assert.equal(c.movesLeft, 2);
});
