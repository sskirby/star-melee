// The battles of a campaign (src/campaign/campaign.ts): who fights in them, and what comes of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crewLeft } from '../../../src/campaign/campaign-battle.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import type { CampaignGuards, PlaceGuards } from '../../../src/config/types.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { calm, destroy, run, seated } from '../sim/arena.ts';
import { arkAt } from './ark.set-up.ts';
import { endBattle } from './battle-end.set-up.ts';
import { worldOf } from './campaign-player.ts';
import {
  game,
  guarded,
  guards,
  neighboursOf,
  place,
  raider,
  shipped,
  swarm,
  there,
  turnNews,
} from './campaign.set-up.ts';

/** A battle against two guards, with the second ship of the fleet down to 5 crew. */
function fighting() {
  const c = there({ places: [guarded()] });
  c.state.fleet[1].crew = 5;
  assert.equal(c.act(0), 'battle');
  return c;
}

test('a battle has the fleet on one side and the guards on the other', () => {
  const { seats } = fighting().battle!;
  assert.deepEqual(
    seats.map((s) => [s.ship.id, s.side, s.skill]),
    [
      ['iron_swarm', 0, 'normal'],
      ['chrome_raider', 0, 'normal'],
      ['iron_swarm', 1, 'easy'],
      ['iron_swarm', 1, 'easy'],
    ],
  );
});

test('a battle starts with the crew that each ship of the fleet has', () => {
  const c = fighting();
  assert.deepEqual(
    c.battle!.teamFleets[0].map((s) => s.aboard),
    [8, 5],
  );
  assert.deepEqual(
    worldOf(game, c.battle!).ships.map((s) => s.crew),
    [8, 5, 8, 8],
  );
});

test('nothing else can be done until a battle is settled', () => {
  const c = fighting();
  assert.deepEqual(
    [c.endTurn(), c.canBuild('iron_swarm'), c.fillAll(), c.movesLeft, c.act(0)],
    [false, false, 0, 0, null],
  );
});

test('a battle is the same whenever it is asked for', () => {
  const c = fighting();
  assert.deepEqual(c.battle, c.battle);
});

test('in a duel the first ship of the fleet fights alone, without help from the ark', () => {
  const c = there({
    places: [place({ options: [{ name: 'Fight', guards: { ...guards, duel: true }, holds: true }] })],
  });
  c.act(0);
  const { teamFleets, seats, help } = c.battle!;
  assert.deepEqual(
    [teamFleets.map((f) => f.map((s) => s.id)), seats.map((s) => s.side), help],
    [[['iron_swarm'], ['iron_swarm']], [0, 1], undefined],
  );
  endBattle(c, { ours: [0], theirs: [5] });
  assert.deepEqual(c.state.fleet, [{ id: 'chrome_raider', crew: raider.crew }], 'the others are as they were');
  assert.equal(c.state.places[0].guards[0].length, 1);
});

/** The party is beside the place that the ark holds, on its way to take it back, and the ark is well away. */
function aboutToRaid(c: ReturnType<typeof there>, party: Hex, held: Hex): void {
  const { row, col } = held;
  Object.assign(party, neighboursOf(held)[0], { raid: true, goal: { row, col } });
  arkAt(c, hexesOf(shipped.map).find((h) => hexDistance(h, held) > 4)!);
}

test('raiders who took back a place that was won in a duel are fought by the whole fleet, and guard all that the ships before them did', () => {
  const duel: PlaceGuards = { ...guards, duel: true };
  const c = there({
    places: [
      place({
        options: [
          { name: 'Fight', guards: duel, holds: true },
          { name: 'Loot', guards: { ...duel, same: true }, gives: { metal: 9 } },
        ],
      }),
      place({ id: 'raiders', moves: 1, options: [{ name: 'Attack', guards: { ...guards, ships: [2, 2] } }] }),
    ],
    raids: { ...shipped.raids, by: 'raiders' },
  });
  const [post, party] = c.state.places;
  c.act(0);
  endBattle(c, { ours: [8], theirs: [0] });
  aboutToRaid(c, party, post);
  assert.deepEqual(turnNews(c).taken, [post.name]);
  assert.deepEqual(
    post.guards.map((g) => g.length),
    [2, 2],
  );
  arkAt(c, post);
  assert.equal(c.act(1), 'battle');
  assert.deepEqual([c.battle!.seats.map((s) => s.side), !!c.battle!.help], [[0, 0, 1, 1], true]);
});

test('a convoy that got away uncovers nothing and slows nobody', () => {
  const c = there({
      places: [
        place({
          options: [
            {
              name: 'Stop',
              guards: { ...guards, convoy: { transports: 2 } },
              uncovers: 4,
              slows: { moves: 1, turns: 3 },
            },
          ],
        }),
      ],
    }),
    seen = c.state.seen.length;
  c.act(0);
  const came = endBattle(c, { ours: [8, 12], theirs: [3], flew: 2, held: true, stopped: 0 });
  assert.deepEqual([came.uncovered, came.slowed, c.slowed], [undefined, undefined, null]);
  assert.equal(c.state.seen.length, seen);
});

test("guards can be of other ships than the Dominion's, and stronger than they are", () => {
  const c = there({
    places: [
      place({
        options: [
          { name: 'Fight', guards: { ...guards, score: [0, 100], from: ['hive_kraken'], multiply: { crew: 2 } } },
        ],
      }),
    ],
  });
  assert.deepEqual(c.state.places[0].guards, [['hive_kraken']]);
  c.state.places[0].weak = 0.5;
  c.act(0);
  const [beast] = c.battle!.teamFleets[1],
    { crew } = c.builtOf('hive_kraken');
  assert.deepEqual([beast.crew, beast.crewMax, beast.aboard], [crew * 2, crew * 2, crew]);
});

test('two things to do with the same guards: who beats them for one has beaten them for both', () => {
  const two = { ...guards, ships: [2, 2] } as CampaignGuards;
  const c = there({
    dominion: ['iron_swarm', 'chrome_raider', 'tomb_scythe', 'veiled_crescent'],
    places: [
      place({
        options: [
          { name: 'One', guards: { ...two, score: [0, 100] }, gives: { metal: 7 } },
          { name: 'Other', guards: { ...two, same: true }, gives: { crew: 4 } },
          { name: 'Third', guards: two },
        ],
      }),
    ],
  });
  const [spot] = c.state.places,
    third = spot.guards[2];
  assert.deepEqual(spot.guards[1], spot.guards[0]);
  const [, left] = spot.guards[0];
  c.act(1);
  endBattle(c, { ours: [0, 3], theirs: [0, 5] });
  assert.deepEqual(spot.guards, [[left], [left], third]);
  arkAt(c, spot);
  c.endTurn();
  assert.equal(c.act(0), 'battle');
  assert.equal(endBattle(c, { ours: [3], theirs: [0] }).metal, 7);
});

test('at most three of a side fight at once', () => {
  const c = there({
    places: [guarded()],
    start: { ...shipped.start, metal: 0, crew: 0, ships: Array(5).fill('iron_swarm') },
  });
  c.act(0);
  assert.deepEqual([c.battle!.seats.map((s) => s.side), c.battle!.teamFleets[0].length], [[0, 0, 0, 1, 1, 0], 5]);
  assert.deepEqual(
    c.battle!.seats.map((s) => !!s.empty),
    [false, false, false, false, false, true],
    'the last seat is for a ship that the ark sends in early',
  );
});

test('a battle that is won gives what the place has, and the ships keep the crew they have left', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  assert.deepEqual(endBattle(c, { ours: [0, 4], theirs: [0, 0] }), {
    metal: 7,
    crew: 0,
    blueprints: [],
    lost: ['iron_swarm'],
  });
  assert.deepEqual(c.state.fleet, [{ id: 'chrome_raider', crew: 4, wins: 1 }]);
  assert.ok(c.state.places[0].held);
  assert.throws(() => endBattle(c, { ours: [1], theirs: [0] }), /no battle/);
});

test('after a battle that is not won the ark falls back, and the guards who are left are still there', () => {
  const c = there({ places: [guarded()] }),
    from = c.state.from;
  c.act(0);
  endBattle(c, { ours: [0, 0], theirs: [3, 0] });
  assert.deepEqual([c.state.ark, c.state.fleet, c.state.over], [from, [], null]);
  assert.ok(!c.state.places[0].held);
  assert.equal(c.state.places[0].guards[0].length, 1);
  c.endTurn();
  arkAt(c, c.state.places[0]);
  assert.equal(c.act(0), null, 'nobody to fight with');
});

test('if both sides are gone nobody guards the place any more', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  endBattle(c, { ours: [0, 0], theirs: [0, 0] });
  assert.ok(!c.state.places[0].held);
  c.endTurn();
  arkAt(c, c.state.places[0]);
  assert.deepEqual(c.act(0), { metal: 7, crew: 0, blueprints: [], lost: [] });
});

test('crew taken from others goes to the ark if the ship has no place for them', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  assert.equal(endBattle(c, { ours: [11, 4], theirs: [0, 0] }).crew, 3);
  assert.deepEqual([c.state.crew, c.state.fleet[0].crew], [63, 8]);
});

test('ships that come from reserve have the crew they had left too', () => {
  const fleet = [swarm, { ...raider, aboard: 3 }],
    w = new Fight(calm, seated([swarm, swarm], { sides: [0, 1] }), { seed: 1, teamFleets: [fleet, [swarm]] });
  assert.deepEqual([crewLeft(w, 0), crewLeft(w, 1)], [[8, 3], [8]], 'nobody has flown but the first');
  destroy(w, w.ships[0]);
  assert.deepEqual(crewLeft(w, 0), [0, 3], 'the next is still on its way');
  run(w, calm.match.gate.waitSeconds + 0.5);
  assert.deepEqual([w.ships[0].cfg.id, w.ships[0].crew, w.ships[0].crewMax], ['chrome_raider', 3, 12]);
  assert.deepEqual(crewLeft(w, 0), [0, 3]);
});
