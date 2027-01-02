// The Dominion's ships on the map of a campaign (src/campaign/campaign.ts and dominion.ts): patrols, meeting them, and raiders. (The flagship
// hunting the ark: campaign.hunt.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { patrolThatCaught } from '../../../src/campaign/campaign-fight.ts';
import { raidersOf, turnsOf, wayOf } from '../../../src/campaign/dominion.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import {
  base,
  cameOfMove,
  endTurns,
  everyHex,
  flying,
  galaxy,
  guards,
  raiders,
  readBack,
  shipped,
  ships,
  spot,
  turnNews,
} from './campaign.set-up.ts';
import { hexIndex } from './state.set-up.ts';
import { canMove, moveArk, movesLeft, waysInReach } from '../../../src/campaign/ark-moves.ts';

// ---------------------------------------------------------------- patrols

/** A patrol headed three hexes to the right, with a mine in its way. */
function headedPastAMine() {
  const c = galaxy([
      { row: 0, col: 5, goal: { row: 0, col: 8 } },
      { kind: 'mine', row: 0, col: 6 },
    ]),
    [p] = c.state.places;
  return { c, p };
}
/** It has got there. */
function arrived() {
  const s = headedPastAMine();
  endTurns(s.c, wayOf(s.c, s.p).length);
  return s;
}

test('patrols go around places', () => {
  const { c, p } = headedPastAMine(),
    way = wayOf(c, p);
  assert.ok(way.length === 4 && !way.some((h) => sameHex(h, { row: 0, col: 6 })), JSON.stringify(way));
  assert.deepEqual([spot(way.at(-1)!), turnsOf(c, p)], [[0, 8], 4]);
});

test('patrols go one hex a turn to where they are headed', () => {
  const { c, p } = headedPastAMine();
  for (const next of wayOf(c, p)) {
    c.endTurn();
    assert.deepEqual(spot(p), spot(next));
  }
});

test('a patrol that gets where it was headed has a new goal at once', () => {
  const { p } = arrived();
  assert.ok(hexDistance(p, p.goal!) >= 3, 'a new goal, at once');
});

test('a patrol keeps to its new goal', () => {
  const { c, p } = arrived(),
    { goal } = p,
    turns = turnsOf(c, p);
  c.endTurn();
  assert.deepEqual([p.goal, turnsOf(c, p)], [goal, turns - 1]);
});

test('patrols of a new campaign are headed somewhere from the start', () => {
  const c = Campaign.start(shipped, ships, 5);
  assert.equal(c.patrols.length, 4, 'three patrols and a convoy');
  for (const p of c.patrols) assert.ok(wayOf(c, p).length >= 3);
});

test('a patrol is only noticed while it is near or on an uncovered hex', () => {
  const c = galaxy([{ row: 0, col: 5, goal: { row: 0, col: 12 } }], { ark: { row: 0, col: 0 }, seen: [] }),
    [p] = c.state.places;
  assert.ok(c.isNoticed(p) && !c.isSeen(p));
  c.endTurn();
  assert.ok(!c.isNoticed(p));
  c.state.seen.push(hexIndex(c, p));
  assert.ok(c.isNoticed(p) && c.isSeen(p));
});

/** Is it beside the hex that it is still headed for? */
const waitsBeside = (p: Hex & { goal?: Hex }, goal: Hex) => sameHex(p.goal!, goal) && hexDistance(p, goal) === 1;

for (const [col, what, taken] of [
  [4, 'a place', { row: 4, col: 8 }],
  [7, 'a place', { row: 4, col: 8 }],
  [9, 'the flagship', { row: 4, col: 11 }],
  [10, 'the flagship', { row: 4, col: 11 }],
] as const) {
  test(`ships in column ${col} headed for a hex that ${what} has taken by now go somewhere else, and never onto it`, () => {
    const c = galaxy(
        [
          { row: 4, col, goal: taken },
          { kind: 'mine', row: 4, col: 8, ours: true, guards: [[]] },
        ],
        { ark: { row: 0, col: 0 }, alarm: 13, trail: taken },
      ),
      [p] = c.state.places;
    let waited = 0;
    for (let i = 0; i < 9; i++) {
      c.endTurn();
      assert.ok(!sameHex(p, taken));
      if (waitsBeside(p, taken)) waited++;
    }
    assert.ok(waited <= 1, `${waited} turns beside it`);
  });
}

test('ships that go two hexes a turn get there in half the turns', () => {
  const c = galaxy(
      [{ row: 0, col: 5, goal: { row: 0, col: 9 } }],
      {},
      { places: [{ ...flying, moves: 2 }, base, raiders] },
    ),
    [p] = c.state.places;
  assert.equal(turnsOf(c, p), 2);
  c.endTurn();
  assert.deepEqual(spot(p), [0, 7]);
});

test('a campaign kept before patrols moved goes on, and they set out', () => {
  const c = galaxy([{ row: 0, col: 9 }]),
    old = readBack(c, { trail: undefined })!;
  old.endTurn();
  assert.ok(wayOf(old, old.state.places[0]).length);
});

/** A patrol two hexes from the ark, headed elsewhere, with the alarm this high. */
const nearTheArk = (alarm: number, goal: Hex) => {
  const c = galaxy([{ row: 4, col: 6, goal }], { ark: { row: 4, col: 4 }, alarm }),
    [p] = c.state.places;
  return { c, p };
};

test('patrols leave the ark be while the alarm is low', () => {
  const { c, p } = nearTheArk(5, { row: 8, col: 9 });
  c.endTurn();
  assert.deepEqual(p.goal, { row: 8, col: 9 }, 'not yet');
});

test('patrols go for the ark once the alarm is high, as far as they know where it is', () => {
  const { c, p } = nearTheArk(13, { row: 0, col: 9 });
  c.endTurn();
  assert.deepEqual(p.goal, { row: 4, col: 4 });
});

test("a patrol goes on to where it saw the ark last, and gives up when it isn't there", () => {
  const { c, p } = nearTheArk(13, { row: 0, col: 9 }),
    seen = { row: 4, col: 4 };
  c.endTurn();
  arkAt(c, { row: 0, col: 0 });
  for (let i = 0; i < 4 && sameHex(p.goal!, seen); i++) c.endTurn();
  assert.ok(hexDistance(p, seen) <= 2 && !sameHex(p.goal!, seen));
});

test('a place that raises the alarm tells the Dominion where the ark is', () => {
  const c = galaxy(
    [
      { kind: 'mine', row: 4, col: 2, guards: [[]] },
      { row: 8, col: 12, goal: { row: 0, col: 12 } },
    ],
    { alarm: 13 },
  );
  c.act(0);
  c.endTurn();
  assert.deepEqual(c.state.places[1].goal, { row: 4, col: 2 });
});

/** The hex and its neighbours. */
const hexAndAround = (at: Hex) => hexesOf(shipped.map).filter((h) => hexDistance(h, at) <= 1);

test('a patrol waits at the edge of a storm that lies over where it last saw the ark', () => {
  const storm = { ...shipped.terrain.find((t) => t.keepsOut)!, drifts: 0 },
    trail = { row: 4, col: 5 };
  const c = galaxy(
      [{ row: 4, col: 8, goal: trail }],
      { ark: { row: 8, col: 0 }, alarm: 13, trail, terrain: [{ kind: storm.id, hexes: hexAndAround(trail) }] },
      { terrain: [storm] },
    ),
    [p] = c.patrols;
  for (let i = 0; i < 4; i++) {
    c.endTurn();
    assert.deepEqual([spot(p), p.goal], [[4, 7], trail]);
  }
});

// ---------------------------------------------------------------- meeting them

/** A patrol two hexes off, on its way past the ark. */
const comingFor = () => galaxy([{ row: 4, col: 4, goal: { row: 4, col: 0 } }]);
/** It has run into the ark. */
function ranInto() {
  const c = comingFor();
  endTurns(c, 2);
  return c;
}

test('a patrol that runs into the ark begins a fight', () => {
  const c = comingFor();
  assert.equal(turnNews(c).caught, false);
  assert.equal(turnNews(c).caught, true);
  assert.deepEqual(
    [patrolThatCaught(c), c.fight!.teamFleets[1].map((s) => s.id), movesLeft(c), c.endTurn()],
    [c.state.places[0], ['iron_swarm'], 0, false],
  );
});

test('a fight with a patrol is still on after the campaign is kept and read again', () => {
  const c = ranInto(),
    again = readBack(c)!;
  assert.deepEqual(again.fight, c.fight);
});

test('winning against a patrol that ran into the ark costs the ark nothing of its turn', () => {
  const c = ranInto();
  assert.equal(endFight(c, { theirs: [0] }).metal, 20);
  assert.deepEqual([c.state.places, movesLeft(c), spot(c.state.ark)], [[], 2, [4, 2]]);
});

test('an ark that loses to a patrol gets away beside it, and one without ships is left alone', () => {
  const c = galaxy([{ row: 4, col: 3, goal: { row: 4, col: 0 } }]),
    [p] = c.state.places;
  c.endTurn();
  assert.deepEqual(endFight(c, { ours: [0, 0], theirs: [5] }).lost, ['iron_swarm', 'chrome_raider']);
  assert.equal(hexDistance(c.state.ark, p), 2);
  arkAt(c, { row: 4, col: 2 });
  assert.equal(turnNews(c).caught, false);
  assert.deepEqual(spot(p), [4, 2]);
});

test('an ark that gets away from a patrol goes to no hex that is taken', () => {
  const lost = (more: { row: number; col: number }[] = []) => {
    const c = galaxy([
      { row: 4, col: 3, goal: { row: 4, col: 0 } },
      ...more.map((at) => ({ ...at, kind: 'mine', guards: [[]] })),
    ]);
    c.endTurn();
    endFight(c, { ours: [0, 0], theirs: [5] });
    return c.state.ark;
  };
  const best = lost(),
    other = lost([best]);
  assert.ok(!sameHex(other, best) && hexDistance(other, { row: 4, col: 2 }) === 1, JSON.stringify([best, other]));
});

for (const [side, col] of [
  ['the left', 1],
  ['the right', 3],
] as const) {
  /** The ark has lost to a patrol that came at it from this side. */
  const lost = () => {
    const c = galaxy([{ row: 4, col, goal: { row: 4, col: 2 } }], { seen: [] }),
      [p] = c.state.places;
    c.endTurn();
    endFight(c, { ours: [0, 0], theirs: [5] });
    return { c, p, at: c.state.ark };
  };
  test(`an ark that loses to a patrol from ${side} gets as far from those ships as it can`, () => {
    const { p, at } = lost();
    assert.equal(hexDistance(at, p), 2);
  });
  test(`an ark that loses to a patrol from ${side} looks around where it gets to`, () => {
    const { c, at } = lost();
    assert.ok(c.isSeen(at));
  });
  test(`an ark that loses to a patrol from ${side} falls back to where it got to after that`, () => {
    const { c, at } = lost();
    assert.deepEqual(c.state.from, at);
  });
}

test('two patrols that reach the ark in one turn are fought one at a time', () => {
  const goal = { row: 4, col: 2 },
    c = galaxy([
      { row: 4, col: 3, goal },
      { row: 4, col: 1, goal, guards: [['chrome_raider']] },
    ]),
    [first, second] = c.state.places;
  c.endTurn();
  assert.equal(patrolThatCaught(c), first);
  endFight(c, { theirs: [0] });
  assert.deepEqual([c.state.places, patrolThatCaught(c)], [[second], null]);
});

test('ships that are where the ark is catch it once it has a fleet again', () => {
  const at = { row: 4, col: 2 },
    c = galaxy([{ ...at, goal: at }], { alarm: 13, trail: at }),
    { fleet } = c.state;
  c.state.fleet = [];
  assert.equal(turnNews(c).caught, false);
  c.state.fleet = fleet;
  assert.equal(turnNews(c).caught, true);
});

// ---------------------------------------------------------------- going at them

/** A patrol beside the ark. */
const BESIDE = { row: 4, col: 3 };
/** The hex on the other side of it. */
const BEHIND = { row: 4, col: 4 };
const patrolAhead = () => galaxy([{ ...BESIDE, goal: { row: 4, col: 8 } }]);
/** The ark has moved onto it. */
function attacking() {
  const c = patrolAhead();
  assert.equal(moveArk(c, BESIDE), true);
  return c;
}

test('nothing gets past ships of the Dominion without an attack, unless the ark can go around', () => {
  const c = patrolAhead();
  assert.ok(!waysInReach(c).has(hexIndex(c, BEHIND)), 'the hex behind them is too far to go around them');
  assert.ok(canMove(c, { row: 3, col: 3 }));
});

test('moving onto ships of the Dominion is an attack on them', () => {
  const c = attacking();
  assert.deepEqual(
    [c.state.fight, patrolThatCaught(c), c.state.acted, c.fight!.teamFleets[1].map((s) => s.id)],
    [{ option: 0 }, null, true, ['iron_swarm']],
  );
});

test('an attack on ships of the Dominion is still on after the campaign is kept and read again', () => {
  const c = attacking();
  assert.ok(readBack(c)!.fight);
});

test('an ark that wins its attack is where the ships were, and has moved for this turn', () => {
  const c = attacking();
  assert.equal(endFight(c, { theirs: [0] }).metal, 20);
  assert.deepEqual([c.state.places, spot(c.state.ark), movesLeft(c)], [[], [4, 3], 0]);
});

test('an ark that loses its attack falls back to where it came from', () => {
  const c = attacking();
  endFight(c, { ours: [0, 0], theirs: [5] });
  assert.deepEqual([spot(c.state.ark), c.state.places.length], [[4, 2], 1]);
});

test('where nobody is left of the ships, the ark goes past without a fight', () => {
  const c = patrolAhead();
  c.state.places[0].guards = [[]];
  assert.deepEqual([moveArk(c, BEHIND), c.state.fight], [true, null]);
});

/** The patrol goes to the first hex of the ark's way to `to`, which is returned. */
function lurkOnTheWay(c: Campaign, to: Hex): Hex {
  const [first] = waysInReach(c).get(hexIndex(c, to))!;
  Object.assign(c.state.places[0], { row: first.row, col: first.col });
  return first;
}

test('an ark that runs into ships of the Dominion in the dark has to fight them there', () => {
  const c = galaxy([BESIDE], { seen: [] });
  assert.ok(canMove(c, BEHIND), 'which gives nothing away');
  const met = lurkOnTheWay(c, BEHIND);
  assert.equal(cameOfMove(c, BEHIND).met, true);
  assert.deepEqual([spot(c.state.ark), c.state.moved, c.state.fight], [spot(met), 1, { option: 0 }]);
});

/** An ark with no ships, beside a patrol and near a mine with guards. */
const noShips = () =>
  galaxy(
    [
      { ...BESIDE, goal: BESIDE },
      { kind: 'mine', row: 3, col: 2 },
    ],
    { fleet: [] },
  );
/** An ark with no ships, and a patrol two hexes off that nobody has seen. */
const noShipsInTheDark = () => galaxy([BEHIND], { fleet: [], seen: [] });

test("an ark without ships can't go onto ships of the Dominion or past them", () => {
  const c = noShips();
  assert.deepEqual(
    [canMove(c, BESIDE), moveArk(c, BESIDE), canMove(c, BEHIND), c.state.moved],
    [false, false, false, 0],
  );
});

test('an ark without ships can still go to a place with guards', () => {
  const c = noShips();
  assert.ok(canMove(c, { row: 3, col: 2 }));
});

test('an ark without ships can leave ships of the Dominion that it is with', () => {
  const c = noShips();
  arkAt(c, BESIDE);
  assert.equal(moveArk(c, BEHIND), true);
});

test('ships of the Dominion that nobody has seen are not given away by where the ark can go', () => {
  const c = noShipsInTheDark();
  assert.ok(canMove(c, BEHIND));
});

test('an ark without ships stops short of ships of the Dominion that it did not see', () => {
  const c = noShipsInTheDark();
  assert.equal(cameOfMove(c, BEHIND).blocked, 'Patrol');
  assert.deepEqual(
    [hexDistance(c.state.ark, BEHIND), c.state.moved, c.state.fight, c.isSeen(BEHIND)],
    [1, 1, null, true],
  );
});

test('an attack beside a star begins at once, and leaves no swing round it', () => {
  const c = galaxy([BESIDE], { terrain: [{ kind: 'star', hexes: [{ ...BEHIND }] }] }, { terrain: shipped.terrain });
  assert.equal(moveArk(c, BESIDE), true);
  assert.deepEqual([c.state.fight, c.state.swung], [{ option: 0 }, undefined]);
});

test("ships in the way of a quest don't keep the ark from its own fight after theirs", () => {
  const c = galaxy([BESIDE], {
    quests: [{ id: 'last-duel', ship: 'kharr_raptor', step: 0, at: { ...BESIDE }, until: 1 }],
  });
  assert.equal(moveArk(c, BESIDE), true);
  endFight(c, { theirs: [0] });
  assert.equal(movesLeft(c), 0, 'it goes no further');
  assert.equal(c.fightFor(c.state.quests![0]), true);
});

test('ships that catch the ark where a quest goes on cost it nothing of the turn', () => {
  const at = { row: 4, col: 2 },
    c = galaxy([{ ...BESIDE, goal: at }], {
      quests: [{ id: 'last-duel', ship: 'kharr_raptor', step: 1, at, until: 9, guards: [] }],
    });
  assert.equal(turnNews(c).caught, true);
  endFight(c, { theirs: [0] });
  assert.equal(movesLeft(c), 2);
});

test('what came of a quest is told before the fight with the ships that are there', () => {
  const card = shipped.quests.list.find((q) => q.id === 'smugglers-run')!,
    list = [{ ...card, steps: card.steps.slice(0, 1), gives: { metal: 45 } }];
  const c = galaxy(
      [BESIDE],
      { quests: [{ id: card.id, step: 0, at: { ...BESIDE }, until: 9 }] },
      { quests: { ...shipped.quests, list } },
    ),
    came = cameOfMove(c, BESIDE);
  assert.deepEqual(
    [came.met, came.metal, came.quests, c.state.fight],
    [true, 45, [{ id: card.id, how: 'done' }], { option: 0 }],
  );
});

test("the ark goes onto the flagship's hex only to attack it, and never past it", () => {
  const c = galaxy([], { flagship: { ...BESIDE }, seen: [] }),
    bare = galaxy([], { flagship: { ...BESIDE }, seen: [], fleet: [] });
  assert.deepEqual([canMove(bare, BESIDE), canMove(bare, BEHIND), canMove(c, BEHIND)], [false, false, false]);
  assert.deepEqual([moveArk(c, BESIDE), c.state.fight], [true, 'flagship']);
  endFight(c, { ours: [0, 0], theirs: c.fight!.teamFleets[1].map(() => 5) });
  assert.deepEqual([spot(c.state.ark), c.state.over], [[4, 2], null]);
});

for (const [what, ours] of [
  ['with no ship left', [0, 0]],
  ['with a ship left', [5, 0]],
] as const) {
  test(`an ark that loses a fight ${what} doesn't fall back onto ships that have come there since`, () => {
    const c = galaxy(
      [
        { row: 4, col: 2 },
        { kind: 'mine', row: 5, col: 2 },
      ],
      { ark: { row: 5, col: 2 }, from: { row: 4, col: 2 } },
    );
    assert.equal(c.act(0), 'fight');
    endFight(c, { ours, theirs: [5] });
    assert.deepEqual(
      [
        !!c.foesAt(c.state.ark),
        hexDistance(c.state.ark, { row: 4, col: 2 }),
        hexDistance(c.state.ark, { row: 5, col: 2 }),
        c.state.from,
      ],
      [false, 1, 2, c.state.ark],
    );
  });
}

test('of two ways as short the ark takes the one without a signal on it', () => {
  const c = galaxy([{ row: 2, col: 1 }], { seen: [] }, { ark: { ...shipped.ark, moves: 3 } });
  assert.equal(moveArk(c, { row: 1, col: 1 }), true);
  assert.deepEqual([spot(c.state.ark), c.state.fight], [[1, 1], null]);
});

// ---------------------------------------------------------------- raiders

/** A mine that the ark holds, with nobody guarding it. (Made anew for each campaign, which may change it.) */
const ourMine = (col = 8) => ({ kind: 'mine', name: 'Mine', row: 4, col, ours: true, guards: [[]] });

/** The alarm is high and the ark holds a mine: raiders set out for it at the end of the second turn from now. */
function withOurMine() {
  const c = galaxy([ourMine()], { alarm: 7, turn: 2, seen: everyHex() }),
    [held] = c.state.places;
  return { c, held };
}

test('with the alarm high enough raiders set out for a place that is held, every fourth turn', () => {
  const { c, held } = withOurMine();
  assert.deepEqual(turnNews(c).raids, [], 'every fourth turn');
  const [raid] = turnNews(c).raids,
    [party] = raidersOf(c, held);
  assert.deepEqual([raid.place, raid.turns, hexDistance(party, c.state.flagship)], ['Mine', turnsOf(c, party), 1]);
});

test('raiders take back the place that they set out for, and guard it', () => {
  const { c, held } = withOurMine();
  c.endTurn();
  const [raid] = turnNews(c).raids,
    [party] = raidersOf(c, held);
  const force = party.guards[0],
    income = c.income.metal;
  let taken: string[] = [];
  for (let i = 0; i < raid.turns; i++) {
    assert.ok(held.ours);
    taken = turnNews(c).taken;
  }
  assert.deepEqual(
    [taken, held.ours, held.guards[0], c.state.places.length, c.income.metal],
    [['Mine'], false, force, 1, income - 4],
  );
});

/** How many ships go about after one turn. */
const patrolsAfterATurn = (c: Campaign) => {
  c.endTurn();
  return c.patrols.length;
};

test('no raiders come before the alarm is high enough', () => {
  assert.equal(patrolsAfterATurn(galaxy([ourMine(6)], { alarm: 3, turn: 3 })), 0);
});

test('no raiders come for a place that is not held', () => {
  assert.equal(patrolsAfterATurn(galaxy([{ ...ourMine(6), ours: false }], { alarm: 8, turn: 3 })), 0);
});

test('no more raiders come for a place that others are on the way to', () => {
  const c = galaxy([ourMine(6)], { alarm: 8, turn: 3 });
  assert.equal(patrolsAfterATurn(c), 1);
  c.state.turn = 7;
  assert.equal(patrolsAfterATurn(c), 1);
});

test('no raiders come if the config has none', () => {
  assert.equal(patrolsAfterATurn(galaxy([ourMine(6)], { alarm: 8, turn: 3 }, { places: [flying, base] })), 0);
});

test('an ark that waits at a place with its fleet meets the raiders there', () => {
  const c = galaxy([ourMine(2), { kind: 'raiders', row: 4, col: 3, goal: { row: 4, col: 2 }, raid: true }]);
  assert.equal(turnNews(c).caught, true);
  endFight(c, { theirs: [0] });
  assert.deepEqual(
    c.state.places.map((p) => [p.name, p.ours]),
    [['Mine', true]],
  );
});

test('raiders whose place is lost already go about like any patrol', () => {
  const c = galaxy([
      { kind: 'mine', name: 'Mine', row: 0, col: 2 },
      { kind: 'raiders', row: 8, col: 8, goal: { row: 0, col: 2 }, raid: true },
    ]),
    raider = c.state.places[1];
  c.endTurn();
  assert.ok(!raider.raid && !sameHex(raider.goal!, { row: 0, col: 2 }));
});

/** The ark holds two mines, one of them near the flagship, and it is time for raiders. Returns how the turn went. */
function raidDue(alarm: number, ark?: Hex) {
  const far = { kind: 'mine', name: 'Far', row: 8, col: 1, ours: true, guards: [[]] },
    near = { ...far, name: 'Near', row: 0, col: 9 },
    more = {
      ...raiders,
      options: [{ ...raiders.options[0], guards: { ...guards, chance: 1, ships: [1, 3] as [number, number] } }],
    };
  const c = galaxy(
    [far, near],
    { alarm, turn: 3, seen: everyHex(), ...(ark && { ark }) },
    { places: [flying, base, more] },
  );
  return { c, news: turnNews(c), party: c.patrols[0] };
}

test('raiders set out for the place nearest to the flagship', () => {
  assert.deepEqual(
    raidDue(6).news.raids.map((r) => r.place),
    ['Near'],
  );
});

test('raiders come in greater numbers with more alarm', () => {
  assert.ok(raidDue(18).party.guards[0].length > raidDue(6).party.guards[0].length);
});

test('that raiders have set out is news only once', () => {
  const { c } = raidDue(6);
  assert.deepEqual(turnNews(c).raids, []);
});

test("raiders don't set out from the hex that the ark is on", () => {
  const { row, col } = raidDue(6).party;
  assert.ok(!sameHex(raidDue(6, { row, col }).party, { row, col }), 'not on the ark');
});

test('raiders that have no way to a place are not said to get there', () => {
  const mine = { kind: 'mine', name: 'Mine', ours: true, guards: [[]] },
    c = galaxy([
      { ...mine, row: 0, col: 0 },
      { ...mine, row: 0, col: 1 },
      { ...mine, row: 1, col: 0 },
      { kind: 'raiders', row: 4, col: 6, goal: { row: 0, col: 0 }, raid: true },
    ]);
  c.state.seen = everyHex();
  assert.deepEqual([turnsOf(c, c.state.places[3]), raidersOf(c, c.state.places[0])], [0, []]);
  c.state.places.splice(3);
  Object.assign(c.state, { alarm: 8, turn: 3 });
  c.state.places[1].ours = c.state.places[2].ours = false;
  assert.deepEqual([turnNews(c).raids, c.patrols.length], [[], 1]);
});
