// The rules of the campaign (src/campaign.ts), on small maps made for each test, and the shipped one played by a computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, crewLeft, parseCampaign, redrawsOf, type CampaignState, type DominionNews, type Outcome, type Place } from '../src/campaign.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../src/hex.ts';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { damageShip } from '../src/sim/damage.ts';
import { calm, run, seated } from './arena.ts';
import { improved, takes } from '../src/improvements.ts';
import { flyBattle, playTurn, worldOf } from './campaign-player.ts';
import { readJson, shipById, wellEquipped } from './helpers.ts';
import { optionText, outcomeText } from '../src/campaign-words.ts';
import type { CampaignConfig, CampaignGuards, CampaignPlace, PlaceGuards } from '../src/types.ts';

const { game, ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const swarm = shipById(ships, 'iron_swarm'), raider = shipById(ships, 'chrome_raider');

const guards: CampaignGuards = { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' };
const place = (over: Partial<CampaignPlace> = {}): CampaignPlace => ({ id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 1, where: [0, 1], options: [{ name: 'Search', gives: { metal: 7, crew: 3 } }], alarm: 1, ...over });
/** What two ships have for a signature in these tests: a plain number each, which is easy to tell. */
const PLAIN: CampaignConfig['signatures'] = [
  { ship: 'iron_swarm', name: 'Hot lasers', description: 'Its lasers hit harder', change: { primary: { type: 'projectile', damage: 2 } } },
  { ship: 'golden_improbability', name: 'Infinite tea', description: 'The Improbability Drive takes half the energy', change: { secondary: { type: 'improbability', energyCost: 5 } } },
];
const rules = (over: Partial<CampaignConfig> = {}): CampaignConfig => ({
  ...structuredClone(shipped), signatures: [...shipped.signatures.filter((s) => !PLAIN.some((one) => one.ship === s.ship)), ...PLAIN], start: { ...shipped.start, metal: 40, crew: 60, ships: ['iron_swarm', 'chrome_raider'] }, dominion: ['iron_swarm'], terrain: [], places: [place()], ...over,
});
/** A campaign with the ark on its first place already. */
function there(over: Partial<CampaignConfig> = {}): Campaign {
  const c = wellEquipped(Campaign.start(rules(over), ships, 1)), { row, col } = c.state.places[0];
  c.state.ark = { row, col };
  c.state.places[0].visited = true;
  return c;
}
const all = (c: Campaign) => c.state.fleet.map((s) => s.crew);
const without = <K extends keyof CampaignState>(s: CampaignState, ...keys: K[]) => Object.fromEntries(Object.entries(s).filter(([k]) => !(keys as string[]).includes(k)));

// ---------------------------------------------------------------- the map

test('the distance between hexes is the number of steps between neighbours', () => {
  const map = hexesOf({ width: 6, height: 6 });
  // The neighbours as they are drawn: the hexes whose middles are nearest.
  const near = (a: Hex, b: Hex) => { const x = a.col + (a.row % 2) / 2 - b.col - (b.row % 2) / 2, y = (a.row - b.row) * Math.sqrt(3) / 2; return Math.abs(Math.hypot(x, y) - 1) < 1e-9; };
  for (const start of map) {
    const steps = new Map([[start, 0]]);
    for (const [at, n] of steps) for (const next of map) if (near(at, next) && !steps.has(next)) steps.set(next, n + 1); // (a Map goes on to what is added)
    for (const [to, n] of steps) assert.equal(hexDistance(start, to), n, JSON.stringify([start, to]));
  }
});

/** Does this kind of shipped place weaken the flagship? */
const weakens = (id: string) => { const { weakens, lastBattle } = shipped.places.find((k) => k.id === id)!; return !!weakens || !!lastBattle; };
test('every map has all the places, each on a hex of its own, apart and as far along as they should be', () => {
  for (let seed = 0; seed < 100; seed++) {
    const { state } = Campaign.start(shipped, ships, seed), spots = [state.ark, state.flagship, ...state.places];
    assert.equal(new Set(state.places.map((p) => p.kind).filter((id) => shipped.places.find((k) => k.id === id)!.rare)).size, shipped.map.rare);
    assert.equal(new Set(state.places.filter((p) => weakens(p.kind)).map((p) => p.kind)).size, shipped.map.worlds);
    for (const kind of shipped.places.filter((k) => !(k.rare || weakens(k.id)) || state.places.some((p) => p.kind === k.id))) {
      const mine = state.places.filter((p) => p.kind === kind.id);
      assert.equal(mine.length, kind.count, `${kind.id}, seed ${seed}`);
      assert.equal(new Set(mine.map((p) => p.name)).size, Math.min(kind.count, kind.names.length), 'names are used once');
      for (const p of mine) {
        const from = hexDistance(p, state.ark), along = from / (from + hexDistance(p, state.flagship));
        assert.ok(along >= kind.where[0] && along <= kind.where[1], `${p.name} is ${along} of the way, seed ${seed}`);
        assert.ok(p.row >= 0 && p.row < shipped.map.height && p.col >= 0 && p.col < shipped.map.width);
        p.guards.forEach((ids, i) => ids.forEach((id) => assert.ok((kind.options[i].guards!.from ?? shipped.dominion).includes(id), id)));
      }
    }
    spots.forEach((a, i) => spots.slice(0, i).forEach((b) => assert.ok(hexDistance(a, b) >= shipped.map.spacing, `seed ${seed}`)));
  }
});

test('the same seed gives the same map, another seed another', () => {
  assert.deepEqual(Campaign.start(shipped, ships, 5).state, Campaign.start(shipped, ships, 5).state);
  assert.notDeepEqual(Campaign.start(shipped, ships, 5).state.places, Campaign.start(shipped, ships, 6).state.places);
});

test('a map with too many places for the room it has takes as many as fit', () => {
  const { state } = Campaign.start(rules({ map: { width: 7, height: 5, spacing: 4, rare: 0, worlds: 0 }, places: [place({ count: 100 })] }), ships, 1);
  assert.equal(state.places.length, 7 * 5 - 2);
});

test('there are more guards near the flagship', () => {
  const many = { ...guards, ships: [1, 3] } as CampaignGuards;
  const { state } = Campaign.start(rules({ places: [place({ id: 'near', where: [0, 0.2], options: [{ name: '', guards: many }] }), place({ id: 'far', where: [0.8, 1], options: [{ name: '', guards: many }] })] }), ships, 1);
  assert.deepEqual(state.places.map((p) => p.guards[0].length), [1, 3]);
});

test('the ark moves two hexes a turn, uncovers what is near and notices what is further', () => {
  const c = Campaign.start(rules(), ships, 1), { ark } = c.state, at = (cols: number) => ({ row: ark.row, col: ark.col + cols });
  const [spot] = c.state.places;
  Object.assign(spot, at(6));
  c.state.noticed = [];
  assert.ok(c.isSeen(at(2)) && !c.isSeen(at(3)));
  assert.equal(c.move(at(0)), false, 'nowhere');
  assert.equal(c.move(at(3)), false, 'too far');
  assert.equal(c.move({ row: ark.row, col: -1 }), false, 'off the map');
  assert.ok(c.move(at(1)));
  assert.ok(c.isSeen(at(3)));
  assert.ok(c.isNoticed(spot) && !c.isSeen(spot), 'something is there');
  assert.equal(c.movesLeft, 1);
  assert.equal(c.move(at(3)), false);
  assert.ok(c.move(at(2)));
  assert.equal(c.movesLeft, 0);
  assert.ok(c.endTurn());
  assert.equal(c.movesLeft, 2);
});

// ---------------------------------------------------------------- places

test('a place that nobody guards gives what it has once, raises the alarm and ends the moves of the turn', () => {
  const c = there();
  assert.deepEqual(c.act(0), { metal: 7, crew: 3, blueprints: [], lost: [] });
  assert.deepEqual([c.state.metal, c.state.crew, c.state.alarm, c.state.places.length, c.movesLeft], [47, 63, 1, 0, 0]);
  assert.equal(c.act(0), null, 'it is gone');
  assert.equal(c.act(3), null);
});

test('one thing can be done each turn', () => {
  const c = there({ places: [place({ count: 2 })] });
  c.act(0);
  const { row, col } = c.state.places[0];
  c.state.ark = { row, col };
  assert.equal(c.act(0), null);
  c.endTurn();
  assert.ok(c.act(0));
});

test('what is known of the other places stays with them when one is gone', () => {
  const c = there({ places: [place({ count: 3 })] }), [, , last] = c.state.places;
  c.state.noticed = [0, 2];
  c.act(0);
  assert.deepEqual(c.state.places.map((p) => c.isNoticed(p)), [false, true]);
  assert.equal(c.state.places[1], last);
});

test('a place that is held stays, and brings its income every turn on top of the ark\'s own', () => {
  const c = there({ places: [place({ options: [{ name: 'Take', holds: true }], eachTurn: { metal: 4, crew: 5 } })] }), own = shipped.ark.eachTurn;
  c.act(0);
  assert.equal(c.here, undefined, 'nothing more to do there');
  assert.deepEqual(c.income, { metal: 4 + own.metal, crew: 5 + own.crew });
  c.endTurn();
  assert.deepEqual([c.state.metal, c.state.crew], [40 + c.income.metal, 60 + c.income.crew]);
});

test('blueprints are of ships that are new: first those that were beaten', () => {
  const c = there({ dominion: ['tomb_scythe'], places: [place({ options: [{ name: 'Fight', guards: { ...guards, score: [23, 23] }, gives: { blueprints: 2 } }] })] });
  c.act(0);
  const { blueprints } = c.settle([all(c), [0]]);
  assert.equal(blueprints[0], 'tomb_scythe');
  assert.equal(new Set([...blueprints, 'iron_swarm', 'chrome_raider']).size, 4);
  assert.deepEqual(c.state.blueprints, ['iron_swarm', 'chrome_raider', ...blueprints]);
});

test('of the rare kinds of places each map has a few, not always the same', () => {
  const kinds = ['a', 'b', 'c'].map((id) => place({ id, rare: true })), some = (rare: number, seed: number) => Campaign.start(rules({ map: { ...shipped.map, rare }, places: [kinds[0], place(), ...kinds.slice(1)] }), ships, seed).state.places;
  const drawn = Array.from({ length: 30 }, (_, seed) => some(2, seed).map((p) => p.kind));
  for (const [first, ...rare] of drawn) assert.deepEqual([first, new Set(rare).size], ['spot', 2]);
  assert.equal(new Set(drawn.flat()).size, 4);
  assert.equal(some(9, 5).length, 4, 'no more than there are');
});

test('of the worlds that weaken the flagship each map has a few, not always the same, and no kind twice', () => {
  const some = (worlds: number, seed: number) => Campaign.start(rules({ map: { ...shipped.map, worlds }, places: [place(), ...['a', 'b', 'c'].map((id) => place({ id, weakens: { crew: 0.9 } })), place({ id: 'd', lastBattle: { noShield: true } })] }), ships, seed).state.places.map((p) => p.kind);
  const drawn = Array.from({ length: 30 }, (_, seed) => some(2, seed));
  for (const kinds of drawn) assert.deepEqual([kinds[0], new Set(kinds.slice(1)).size, kinds.length], ['spot', 2, 3]);
  assert.equal(new Set(drawn.flat()).size, 5);
  assert.equal(some(9, 5).length, 5);
});

test('a place can uncover all that lies around it, and what is there is noticed too', () => {
  const c = there({ places: [place({ count: 6, options: [{ name: 'Listen', uncovers: 3, gives: {} }] })] }), { ark } = c.state;
  c.state.seen = [];
  c.state.noticed = [];
  const came = c.act(0);
  assert.ok(came && came !== 'battle' && came.uncovered);
  for (const h of hexesOf(shipped.map)) assert.equal(c.isSeen(h), hexDistance(h, ark) <= 3);
  for (const p of c.state.places) assert.equal(c.isNoticed(p), hexDistance(p, ark) <= 3);
});

test('a place can lower the alarm, but not below nothing, and not if nobody was beaten', () => {
  const relay = place({ alarm: 0, options: [{ name: 'Knock it out', calms: 3, guards }] }), c = there({ places: [relay] }), { trail } = c.state;
  Object.assign(c.state, { alarm: 10, hunt: { goal: null } });
  const hunt = c.state.hunt;
  c.act(0);
  const lost = Campaign.start(rules({ places: [relay] }), ships, 1);
  assert.equal(optionText(lost, lost.state.places[0], relay.options[0], 0).split(',')[0], '3 off the alarm');
  const came = c.settle([c.state.fleet.map(() => 5), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([came.calmed, c.state.alarm, c.state.trail, c.state.hunt], [3, 7, trail, hunt], 'the flagship doesn\'t go home for it, and nobody has seen the ark');
  assert.match(outcomeText(came, () => undefined, []), /The alarm falls by 3\./);
  const low = there({ places: [place({ options: [{ name: 'Search', calms: 3 }] })] });
  low.state.alarm = 1.5;
  const some = low.act(0) as Outcome;
  assert.deepEqual([some.calmed, low.state.alarm], [2.5, 0], 'what is done there counts first');
  const none = there({ places: [place({ alarm: 0, options: [{ name: 'Search', calms: 3 }] })] }), nobody = none.act(0) as Outcome;
  assert.deepEqual([nobody.calmed, none.state.alarm], [undefined, 0]);
  const away = there({ places: [place({ alarm: 0, options: [{ name: 'Stop', calms: 3, guards: { ...guards, convoy: { transports: 2 } } }] })] });
  away.state.alarm = 5;
  away.act(0);
  assert.deepEqual([away.settle([[8, 12], [3]], 2, true, 0).calmed, away.state.alarm], [undefined, 5]);
});

test('the alarm that rises a little every turn shows as what it adds up to', () => {
  const c = there({ alarm: { max: 20, eachTurn: 0.3 }, places: [place()] });
  for (let i = 0; i < 10; i++) c.endTurn();
  assert.equal(c.state.alarm, 3);
});

test('the ark is slow for some turns after it takes slow ships along, and then as fast as before', () => {
  const c = there({ places: [place({ options: [{ name: 'Take them in', gives: { crew: 5 }, slows: { moves: 1, turns: 3 } }] })] }), moves: number[] = [];
  assert.deepEqual(c.act(0), { metal: 0, crew: 5, blueprints: [], lost: [], slowed: { moves: 1, turns: 3 } });
  for (let i = 0; i < 4; i++) { c.endTurn(); moves.push(c.movesLeft); }
  assert.deepEqual(moves, [1, 1, 1, c.ark.moves]);
  c.state.slowed = { moves: 1, until: c.state.turn };
  c.state.swung = 2;
  assert.equal(c.movesLeft, 3, 'a star swings it on all the same');
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, slowed: { moves: 1 } }), c.rules, ships), null);
});

test('ships that are as fast as the ark do not slow it down', () => {
  const c = there({ places: [place({ options: [{ name: 'Take them in', gives: { crew: 5 }, slows: { moves: 9, turns: 3 } }] })] });
  assert.deepEqual(c.act(0), { metal: 0, crew: 5, blueprints: [], lost: [] }, 'nothing is said of it');
  assert.equal(c.slowed, null);
  c.endTurn();
  assert.equal(c.movesLeft, c.ark.moves);
});

test('while the ark holds a place that hears them, it knows of every ship that goes about', () => {
  const c = there({ places: [place({ options: [{ name: 'Listen', holds: true }], hears: true }), place({ id: 'patrol', moves: 1, options: [{ name: 'Attack', guards }] })] }), [, patrol] = c.state.places;
  Object.assign(patrol, hexesOf(shipped.map).sort((a, b) => hexDistance(b, c.state.ark) - hexDistance(a, c.state.ark))[0]);
  assert.ok(hexDistance(patrol, c.state.ark) > c.ark.signals);
  assert.ok(!c.isNoticed(patrol));
  c.act(0);
  assert.ok(c.isNoticed(patrol) && !c.isSeen(patrol));
  c.state.places[0].held = false;
  assert.ok(!c.isNoticed(patrol), 'not once it is lost');
});

// ---------------------------------------------------------------- battles

const guarded = (over: Partial<CampaignPlace> = {}) => place({ options: [{ name: 'Fight', guards: { ...guards, ships: [2, 2] }, gives: { metal: 7 }, holds: true }], ...over });

test('a battle starts with the fleet as it is, and nothing else can be done until it is settled', () => {
  const c = there({ places: [guarded()] });
  c.state.fleet[1].crew = 5;
  assert.equal(c.act(0), 'battle');
  const { seats, teamFleets } = c.battle!;
  assert.deepEqual(seats.map((s) => [s.ship.id, s.side, s.skill]), [['iron_swarm', 0, 'normal'], ['chrome_raider', 0, 'normal'], ['iron_swarm', 1, 'easy'], ['iron_swarm', 1, 'easy']]);
  assert.deepEqual(teamFleets[0].map((s) => s.aboard), [8, 5]);
  assert.deepEqual(worldOf(game, c.battle!).ships.map((s) => s.crew), [8, 5, 8, 8]);
  assert.deepEqual([c.endTurn(), c.canBuild('iron_swarm'), c.fillAll(), c.movesLeft, c.act(0)], [false, false, 0, 0, null]);
  assert.deepEqual(c.battle, c.battle, 'the same whenever it is asked for');
});

test('in a duel the first ship of the fleet fights alone, without help from the ark', () => {
  const c = there({ places: [place({ options: [{ name: 'Fight', guards: { ...guards, duel: true }, holds: true }] })] });
  c.act(0);
  const { teamFleets, seats, help } = c.battle!;
  assert.deepEqual([teamFleets.map((f) => f.map((s) => s.id)), seats.map((s) => s.side), help], [[['iron_swarm'], ['iron_swarm']], [0, 1], undefined]);
  c.settle([[0], [5]]);
  assert.deepEqual(c.state.fleet, [{ id: 'chrome_raider', crew: raider.crew }], 'the others are as they were');
  assert.equal(c.state.places[0].guards[0].length, 1);
});

test('raiders who took back a place that was won in a duel are fought by the whole fleet, and guard all that the ships before them did', () => {
  const duel: PlaceGuards = { ...guards, duel: true };
  const c = there({ places: [place({ options: [{ name: 'Fight', guards: duel, holds: true }, { name: 'Loot', guards: { ...duel, same: true }, gives: { metal: 9 } }] }), place({ id: 'raiders', moves: 1, options: [{ name: 'Attack', guards: { ...guards, ships: [2, 2] } }] })], raids: { ...shipped.raids, by: 'raiders' } });
  const [post, party] = c.state.places, { row, col } = post, beside = hexesOf(shipped.map).filter((h) => hexDistance(h, post) === 1);
  c.act(0);
  c.settle([[8], [0]]);
  Object.assign(party, beside[0], { raid: true, goal: { row, col } });
  c.state.ark = hexesOf(shipped.map).find((h) => hexDistance(h, post) > 4)!;
  assert.deepEqual((c.endTurn() as DominionNews).taken, [post.name]);
  assert.deepEqual(post.guards.map((g) => g.length), [2, 2]);
  c.state.ark = { row, col };
  assert.equal(c.act(1), 'battle');
  assert.deepEqual([c.battle!.seats.map((s) => s.side), !!c.battle!.help], [[0, 0, 1, 1], true]);
});

test('a convoy that got away uncovers nothing and slows nobody', () => {
  const c = there({ places: [place({ options: [{ name: 'Stop', guards: { ...guards, convoy: { transports: 2 } }, uncovers: 4, slows: { moves: 1, turns: 3 } }] })] }), seen = c.state.seen.length;
  c.act(0);
  const came = c.settle([[8, 12], [3]], 2, true, 0);
  assert.deepEqual([came.uncovered, came.slowed, c.slowed], [undefined, undefined, null]);
  assert.equal(c.state.seen.length, seen);
});

test('a crowded map is drawn again often, but a large one less, or it would keep the player waiting', () => {
  const { map: { width, height } } = shipped, count = Campaign.start(shipped, ships, 1).state.places.length;
  assert.deepEqual([redrawsOf(width * height, count), redrawsOf(31 * 21, 140), redrawsOf(35, 0)], [74, 5, 80]);
});

test('guards can be of other ships than the Dominion\'s, and stronger than they are', () => {
  const c = there({ places: [place({ options: [{ name: 'Fight', guards: { ...guards, score: [0, 100], from: ['hive_kraken'], multiply: { crew: 2 } } }] })] });
  assert.deepEqual(c.state.places[0].guards, [['hive_kraken']]);
  c.state.places[0].weak = 0.5;
  c.act(0);
  const [beast] = c.battle!.teamFleets[1], { crew } = shipById(ships, 'hive_kraken');
  assert.deepEqual([beast.crew, beast.crewMax, beast.aboard], [crew * 2, crew * 2, crew]);
});

test('two things to do with the same guards: who beats them for one has beaten them for both', () => {
  const two = { ...guards, ships: [2, 2] } as CampaignGuards;
  const c = there({ dominion: ['iron_swarm', 'chrome_raider', 'tomb_scythe', 'veiled_crescent'], places: [place({ options: [{ name: 'One', guards: { ...two, score: [0, 100] }, gives: { metal: 7 } }, { name: 'Other', guards: { ...two, same: true }, gives: { crew: 4 } }, { name: 'Third', guards: two }] })] });
  const [spot] = c.state.places, third = spot.guards[2];
  assert.deepEqual(spot.guards[1], spot.guards[0]);
  const [, left] = spot.guards[0];
  c.act(1);
  c.settle([[0, 3], [0, 5]]);
  assert.deepEqual(spot.guards, [[left], [left], third]);
  c.state.ark = { row: spot.row, col: spot.col };
  c.endTurn();
  assert.equal(c.act(0), 'battle');
  assert.equal(c.settle([[3], [0]]).metal, 7);
});

test('at most three of a side fight at once', () => {
  const c = there({ places: [guarded()], start: { ...shipped.start, metal: 0, crew: 0, ships: Array(5).fill('iron_swarm') } });
  c.act(0);
  assert.deepEqual([c.battle!.seats.map((s) => s.side), c.battle!.teamFleets[0].length], [[0, 0, 0, 1, 1, 0], 5]);
  assert.deepEqual(c.battle!.seats.map((s) => !!s.empty), [false, false, false, false, false, true], 'the last seat is for a ship that the ark sends in early');
});

test('a battle that is won gives what the place has, and the ships keep the crew they have left', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  assert.deepEqual(c.settle([[0, 4], [0, 0]]), { metal: 7, crew: 0, blueprints: [], lost: ['iron_swarm'] });
  assert.deepEqual(c.state.fleet, [{ id: 'chrome_raider', crew: 4, wins: 1 }]);
  assert.ok(c.state.places[0].held);
  assert.throws(() => c.settle([[1], [0]]), /no battle/);
});

test('after a battle that is not won the ark falls back, and the guards who are left are still there', () => {
  const c = there({ places: [guarded()] }), from = c.state.from;
  c.act(0);
  c.settle([[0, 0], [3, 0]]);
  assert.deepEqual([c.state.ark, c.state.fleet, c.state.over], [from, [], null]);
  assert.ok(!c.state.places[0].held);
  assert.equal(c.state.places[0].guards[0].length, 1);
  c.endTurn();
  Object.assign(c.state.ark = { row: c.state.places[0].row, col: c.state.places[0].col });
  assert.equal(c.act(0), null, 'nobody to fight with');
});

test('if both sides are gone nobody guards the place any more', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  c.settle([[0, 0], [0, 0]]);
  assert.ok(!c.state.places[0].held);
  c.endTurn();
  c.state.ark = { row: c.state.places[0].row, col: c.state.places[0].col };
  assert.deepEqual(c.act(0), { metal: 7, crew: 0, blueprints: [], lost: [] });
});

test('crew taken from others goes to the ark if the ship has no place for them', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  assert.equal(c.settle([[11, 4], [0, 0]]).crew, 3);
  assert.deepEqual([c.state.crew, c.state.fleet[0].crew], [63, 8]);
});

test('ships that come from reserve have the crew they had left too', () => {
  const fleet = [swarm, { ...raider, aboard: 3 }], w = new World(calm, seated([swarm, swarm], { sides: [0, 1] }), { seed: 1, teamFleets: [fleet, [swarm]] });
  assert.deepEqual([crewLeft(w, 0), crewLeft(w, 1)], [[8, 3], [8]], 'nobody has flown but the first');
  damageShip(w, w.ships[0], 99);
  assert.deepEqual(crewLeft(w, 0), [0, 3], 'the next is still on its way');
  run(w, calm.match.gate.waitSeconds + 0.5);
  assert.deepEqual([w.ships[0].cfg.id, w.ships[0].crew, w.ships[0].crewMax], ['chrome_raider', 3, 12]);
  assert.deepEqual(crewLeft(w, 0), [0, 3]);
});

// ---------------------------------------------------------------- the flagship

test('each place that weakens the flagship does so while it is held', () => {
  const c = there({ places: [place({ options: [{ name: 'Free', holds: true }], weakens: { crew: 0.5 } })] }), wedge = shipById(ships, shipped.flagship.ship);
  const strong = c.flagship;
  assert.equal(strong.crew, Math.round(wedge.crew * shipped.flagship.multiply.crew!));
  c.act(0);
  assert.equal(c.flagship.crew, Math.round(strong.crew / 2));
});

test('the flagship beaten wins the campaign, even if an escort outlives the whole fleet', () => {
  const c = there();
  c.state.escorts = ['iron_swarm'];
  c.state.ark = { ...c.state.flagship };
  assert.ok(c.attackFlagship());
  c.settle([c.state.fleet.map(() => 0), [0, 5]]);
  assert.equal(c.state.over, 'won');
});

test('the flagship has any number of escorts between the least and the most', () => {
  const escorts: CampaignGuards = { ...guards, ships: [1, 3] }, r = rules({ flagship: { ...shipped.flagship, escorts } });
  const numbers = Array.from({ length: 60 }, (_, seed) => Campaign.start(r, ships, seed).state.escorts.length);
  assert.deepEqual([...new Set(numbers)].sort(), [1, 2, 3]);
});

test('a ship tweaked to have half a crew member can be built, and the campaign goes on later', () => {
  const c = there(), odd = ships.map((s) => (s.id === swarm.id ? { ...s, crew: 7.5 } : s)), tweaked = parseCampaign(JSON.stringify(c.state), c.rules, odd)!;
  tweaked.state.crew = tweaked.state.metal = 100;
  assert.ok(tweaked.build(swarm.id));
  assert.equal(tweaked.state.crew, 92.5);
  assert.ok(parseCampaign(JSON.stringify(tweaked.state), c.rules, ships));
});

test('a ship that has room for fewer people since the campaign was kept is full, no more', () => {
  const c = there(), smaller = ships.map((s) => (s.id === swarm.id ? { ...s, crew: 5 } : s));
  assert.deepEqual(parseCampaign(JSON.stringify(c.state), c.rules, smaller)!.state.fleet.map((s) => s.crew), [5, raider.crew]);
});

test('an early attack that fails is not the end, and its escorts stay beaten; beating them all wins', () => {
  const c = Campaign.start(rules(), ships, 1);
  c.state.ark = { ...c.state.flagship };
  assert.ok(c.attackFlagship());
  c.settle([[0, 0], [50, 0, 3]]);
  assert.deepEqual([c.state.over, c.state.escorts.length, sameHex(c.state.ark, c.state.flagship)], [null, 1, false]);
  c.state.fleet = [{ id: 'iron_swarm', crew: 8 }];
  c.state.ark = { ...c.state.flagship };
  c.endTurn();
  assert.ok(c.attackFlagship());
  c.settle([[1], [0, 0]]);
  assert.equal(c.state.over, 'won');
  assert.deepEqual([c.endTurn(), c.canAttackFlagship, c.canBuild('iron_swarm')], [false, false, false]);
});

// ---------------------------------------------------------------- the fleet

test('a ship costs metal for its score and a full crew, needs a blueprint and a dock', () => {
  const c = Campaign.start(rules(), ships, 1);
  assert.equal(c.build('dominion_wedge'), false, 'no blueprint');
  assert.ok(c.build('iron_swarm'));
  assert.deepEqual([c.state.metal, c.state.crew, c.state.fleet.at(-1)], [40 - swarm.score, 60 - swarm.crew, { id: 'iron_swarm', crew: swarm.crew }]);
  c.state.metal = swarm.score - 1;
  assert.equal(c.build('iron_swarm'), false, 'too little metal');
  c.state.metal = 1000;
  c.state.crew = 0;
  assert.equal(c.build('iron_swarm'), false, 'nobody to fly it');
  c.state.crew = 1000;
  while (c.build('iron_swarm'));
  assert.equal(c.state.fleet.length, shipped.ark.docks);
});

test('a ship can be built with less than a full crew, and gets the rest later', () => {
  const c = Campaign.start(rules(), ships, 1), built = () => c.state.fleet.at(-1)!;
  Object.assign(c.state, { metal: 1000, crew: 5 });
  assert.ok(c.build('iron_swarm'));
  assert.deepEqual([c.state.crew, built()], [0, { id: 'iron_swarm', crew: 5 }]);
  assert.equal(c.shortOf(built()), swarm.crew - 5);
  assert.deepEqual([c.canBuild('iron_swarm'), c.build('iron_swarm')], [false, false]);
  c.state.crew = 20;
  assert.equal(c.fill(built()), swarm.crew - 5);
  // One whose blueprint takes fewer people to build flies with the same part of its crew as there are people for.
  c.state.improved = { iron_swarm: ['automation'] };
  const { crew: needs } = c.costOf('iron_swarm');
  assert.ok(needs < swarm.crew);
  c.state.crew = needs - 1;
  assert.ok(c.build('iron_swarm'));
  assert.deepEqual([c.state.crew, built().crew], [0, Math.floor((swarm.crew * (needs - 1)) / needs)]);
  c.state.crew = 1;
  assert.ok(c.build('iron_swarm'));
  assert.equal(built().crew, 1);
});

test('with other rules too, a ship built short is never cheaper to fill up, and holds no more than its crew', () => {
  /** What a ship with this crew takes and gets from an ark with so many people, if building takes `times` as many. */
  const build = (crew: number, has: number, times = 1) => {
    const own = rules(), c = Campaign.start({ ...own, improvements: own.improvements.map((i) => ({ ...i, build: { metal: 1, crew: times } })) }, ships.map((s) => (s === swarm ? { ...s, crew } : s)), 1);
    Object.assign(c.state, { crew: has, metal: 1000, improved: times === 1 ? {} : { iron_swarm: ['automation'] } });
    return c.build('iron_swarm') ? [c.state.fleet.at(-1)!.crew, c.state.crew] : null;
  };
  assert.deepEqual(build(7.5, 7.5), [7.5, 0]);
  assert.deepEqual(build(3.3, 3), [3, 0]);
  assert.deepEqual(build(0.5, 0.9)?.[0], 0.5);
  assert.deepEqual(build(8, 24, 3), [8, 0]);
  assert.deepEqual(build(8, 20, 3), [4, 0], 'the 16 that it takes on top come first');
  assert.equal(build(8, 16, 3), null);
});

test('the ark crews a ship that has lost some, as far as its people go, and any ship can lead', () => {
  const c = Campaign.start(rules(), ships, 1), [first, second] = c.state.fleet;
  second.crew = 2;
  c.state.crew = 4;
  assert.equal(c.fill(second), 4);
  assert.deepEqual([second.crew, c.state.crew], [6, 0]);
  c.state.crew = 100;
  assert.equal(c.fill(second), raider.crew - 6);
  assert.equal(c.fill(first), 0);
  c.lead(second);
  assert.deepEqual(c.state.fleet, [second, first]);
});

test('the ark crews the whole fleet at once, the first ships first if it has too few people', () => {
  const c = Campaign.start(rules(), ships, 1), [first, second] = c.state.fleet;
  Object.assign(first, { crew: 3 });
  Object.assign(second, { crew: 2 });
  c.state.crew = swarm.crew - 3 + 4;
  assert.equal(c.fillAll(), swarm.crew - 3 + 4);
  assert.deepEqual([first.crew, second.crew, c.state.crew], [swarm.crew, 6, 0]);
  c.state.crew = 100;
  assert.deepEqual([c.fillAll(), c.fillAll()], [raider.crew - 6, 0]);
  assert.equal(c.state.crew, 100 - (raider.crew - 6));
});

// ---------------------------------------------------------------- saving

test('a campaign that was kept goes on as it was, even in the middle of a battle', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  const again = parseCampaign(JSON.stringify(c.state), c.rules, ships)!;
  assert.deepEqual([again.state, again.battle], [c.state, c.battle]);
  const next = [c, again].map((x) => { x.settle([[8, 12], [0, 0]]); x.endTurn(); return x.state; });
  assert.deepEqual(next[0], next[1]);
});

test('a campaign kept by an older release knows the place that the ark is at, and still does once it has left', () => {
  const { state, rules: r } = there({ places: [guarded()] }), [place] = state.places;
  const old = parseCampaign(JSON.stringify({ ...state, ark: { row: place.row, col: place.col }, places: [{ ...place, visited: undefined }] }), r, ships)!;
  old.state.ark = { row: place.row, col: place.col + 1 };
  assert.ok(old.isKnown(old.state.places[0]));
});

test('a kept campaign that makes no sense is refused', () => {
  const { state, rules: r } = there({ places: [guarded()] });
  const parse = (over: object) => parseCampaign(JSON.stringify({ ...state, ...over }), r, ships);
  assert.ok(parse({}));
  for (const text of [null, '', '{', '7', '[]', '{}']) assert.equal(parseCampaign(text, r, ships), null, String(text));
  for (const key of Object.keys(without(state, 'terrain', 'refits', 'grows')) as (keyof CampaignState)[]) assert.equal(parseCampaign(JSON.stringify(without(state, key)), r, ships), null, `without ${key}`);
  for (const wrong of [
    { version: 2 }, { metal: -1 }, { crew: -0.5 }, { crew: '5' }, { alarm: 'x' }, { ark: { row: 99, col: 0 } }, { fleet: [{ id: 'nobody', crew: 1 }] }, { fleet: [{ id: 'iron_swarm', crew: 0 }] },
    { blueprints: ['nobody'] }, { seen: [9999] }, { noticed: [1] }, { places: [{ ...state.places[0], kind: 'gone' }] }, { places: [{ ...state.places[0], guards: [] }] }, { places: [{ ...state.places[0], visited: 'yes' }] },
    { over: 'maybe' }, { battle: { option: 4 } }, { battle: 'flagship', fleet: [] }, { battle: { caughtBy: { row: 0, col: 0 } } }, { trail: { row: 99, col: 0 } }, { spotted: { row: 99, col: 0 } }, { home: { row: 99, col: 0 } }, { hunt: { goal: { row: 99, col: 0 } } }, { hunt: {} },
    { places: [{ ...state.places[0], goal: { row: 0, col: 99 } }] }, { places: [{ ...state.places[0], raid: true }] },
  ]) assert.equal(parse(wrong), null, JSON.stringify(wrong));
});

// ---------------------------------------------------------------- the Dominion's ships

const flying = place({ id: 'patrol', look: 'patrol', names: ['Patrol'], alarm: 0, moves: 1, options: [{ name: 'Attack', guards, gives: { metal: 20 } }] });
const base = place({ id: 'mine', look: 'mine', names: ['Mine'], options: [{ name: 'Take', guards, gives: {}, holds: true }], eachTurn: { metal: 4 } });
const raiders = { ...flying, id: 'raiders', names: ['Raiders'], count: 0 };
/** A campaign with this on the map and nothing else: the ark at row 4, column 2, the flagship at row 4, column 11. */
function galaxy(places: Partial<Place>[], state: Partial<CampaignState> = {}, over: Partial<CampaignConfig> = {}): Campaign {
  const c = Campaign.start(rules({ places: [flying, base, raiders], ...over }), ships, 3);
  Object.assign(c.state, {
    ark: { row: 4, col: 2 }, from: { row: 4, col: 2 }, flagship: { row: 4, col: 11 }, trail: null, noticed: [],
    places: places.map((p) => ({ kind: 'patrol', name: 'Patrol', row: 0, col: 0, held: false, guards: [['iron_swarm']], ...p })), ...state,
  });
  return c;
}
const spot = ({ row, col }: Hex) => [row, col];

test('patrols go one hex a turn to where they are headed, around places, and then somewhere else', () => {
  const c = galaxy([{ row: 0, col: 5, goal: { row: 0, col: 8 } }, { kind: 'mine', row: 0, col: 6 }]), [p] = c.state.places;
  const way = c.wayOf(p);
  assert.ok(way.length === 4 && !way.some((h) => sameHex(h, { row: 0, col: 6 })), JSON.stringify(way));
  assert.deepEqual([spot(way.at(-1)!), c.turnsOf(p)], [[0, 8], 4]);
  for (const next of way) { c.endTurn(); assert.deepEqual(spot(p), spot(next)); }
  assert.ok(hexDistance(p, p.goal!) >= 3, 'a new goal, at once');
  const { goal } = p, turns = c.turnsOf(p);
  c.endTurn();
  assert.deepEqual([p.goal, c.turnsOf(p)], [goal, turns - 1]);
});

test('patrols of a new campaign are headed somewhere from the start', () => {
  const c = Campaign.start(shipped, ships, 5);
  assert.equal(c.patrols.length, 4, 'three patrols and a convoy');
  for (const p of c.patrols) assert.ok(c.wayOf(p).length >= 3);
});

test('a patrol is only noticed while it is near or on an uncovered hex', () => {
  const c = galaxy([{ row: 0, col: 5, goal: { row: 0, col: 12 } }], { ark: { row: 0, col: 0 }, seen: [] }), [p] = c.state.places;
  assert.ok(c.isNoticed(p) && !c.isSeen(p));
  c.endTurn();
  assert.ok(!c.isNoticed(p));
  c.state.seen.push(p.col);
  assert.ok(c.isNoticed(p) && c.isSeen(p));
});

test('a patrol that runs into the ark begins a battle, which costs the ark nothing of its turn if it wins', () => {
  const c = galaxy([{ row: 4, col: 4, goal: { row: 4, col: 0 } }]);
  assert.equal((c.endTurn() as DominionNews).caught, false);
  assert.equal((c.endTurn() as DominionNews).caught, true);
  assert.deepEqual([c.caughtBy, c.battle!.teamFleets[1].map((s) => s.id), c.movesLeft, c.endTurn()], [c.state.places[0], ['iron_swarm'], 0, false]);
  const again = parseCampaign(JSON.stringify(c.state), c.rules, ships)!;
  assert.deepEqual(again.battle, c.battle);
  assert.equal(c.settle([[8, 12], [0]]).metal, 20);
  assert.deepEqual([c.state.places, c.movesLeft, spot(c.state.ark)], [[], 2, [4, 2]]);
});

test('an ark that loses to a patrol gets away beside it, and one without ships is left alone', () => {
  const c = galaxy([{ row: 4, col: 3, goal: { row: 4, col: 0 } }]), [p] = c.state.places;
  c.endTurn();
  assert.deepEqual(c.settle([[0, 0], [5]]).lost, ['iron_swarm', 'chrome_raider']);
  assert.equal(hexDistance(c.state.ark, p), 2);
  c.state.ark = { row: 4, col: 2 };
  assert.equal((c.endTurn() as DominionNews).caught, false);
  assert.deepEqual(spot(p), [4, 2]);
});

test('moving onto ships of the Dominion is an attack on them, and nothing gets past them without one', () => {
  const at = { row: 4, col: 3 }, fresh = () => galaxy([{ ...at, goal: { row: 4, col: 8 } }]), c = fresh();
  assert.ok(!c.reach.has(4 * shipped.map.width + 4), 'the hex behind them is too far to go around them');
  assert.ok(c.canMove({ row: 3, col: 3 }));
  assert.equal(c.move(at), true);
  assert.deepEqual([c.state.battle, c.caughtBy, c.state.acted, c.battle!.teamFleets[1].map((s) => s.id)], [{ option: 0 }, null, true, ['iron_swarm']]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships)!.battle);
  assert.equal(c.settle([[8, 12], [0]]).metal, 20);
  assert.deepEqual([c.state.places, spot(c.state.ark), c.movesLeft], [[], [4, 3], 0]);
  const lost = fresh();
  lost.move(at);
  lost.settle([[0, 0], [5]]);
  assert.deepEqual([spot(lost.state.ark), lost.state.places.length], [[4, 2], 1], 'it falls back to where it came from');
  const beaten = fresh();
  beaten.state.places[0].guards = [[]];
  assert.deepEqual([beaten.move({ row: 4, col: 4 }), beaten.state.battle], [true, null], 'nobody is left there');
});

test('an ark that runs into ships of the Dominion in the dark has to fight them there', () => {
  const c = galaxy([{ row: 4, col: 3 }], { seen: [] });
  assert.ok(c.canMove({ row: 4, col: 4 }), 'which gives nothing away');
  const way = c.reach.get(4 * shipped.map.width + 4)!;
  Object.assign(c.state.places[0], { row: way[0].row, col: way[0].col });
  assert.equal((c.move({ row: 4, col: 4 }) as Outcome).met, true);
  assert.deepEqual([spot(c.state.ark), c.state.moved, c.state.battle], [spot(way[0]), 1, { option: 0 }]);
});

test('an ark without ships can\'t go onto ships of the Dominion or past them, but it can leave them', () => {
  const at = { row: 4, col: 3 }, c = galaxy([{ ...at, goal: at }, { kind: 'mine', row: 3, col: 2 }], { fleet: [] });
  assert.deepEqual([c.canMove(at), c.move(at), c.canMove({ row: 4, col: 4 }), c.state.moved], [false, false, false, 0]);
  assert.ok(c.canMove({ row: 3, col: 2 }), 'a place with guards is no such thing');
  c.state.ark = at;
  assert.equal(c.move({ row: 4, col: 4 }), true);
  const dark = galaxy([{ row: 4, col: 4 }], { fleet: [], seen: [] });
  assert.ok(dark.canMove({ row: 4, col: 4 }), 'which gives nothing away');
  assert.equal((dark.move({ row: 4, col: 4 }) as Outcome).blocked, 'Patrol');
  assert.deepEqual([hexDistance(dark.state.ark, { row: 4, col: 4 }), dark.state.moved, dark.state.battle, dark.isSeen({ row: 4, col: 4 })], [1, 1, null, true]);
});

test('an attack beside a star begins at once, and leaves no swing round it', () => {
  const c = galaxy([{ row: 4, col: 3 }], { terrain: [{ kind: 'star', hexes: [{ row: 4, col: 4 }] }] }, { terrain: shipped.terrain });
  assert.equal(c.move({ row: 4, col: 3 }), true);
  assert.deepEqual([c.state.battle, c.state.swung], [{ option: 0 }, undefined]);
});

test('ships in the way of a quest don\'t keep the ark from its own battle after theirs', () => {
  const at = { row: 4, col: 3 }, c = galaxy([at], { quests: [{ id: 'last-duel', ship: 'kharr_raptor', step: 0, at, until: 1 }] });
  assert.equal(c.move(at), true);
  c.settle([[8, 12], [0]]);
  assert.equal(c.movesLeft, 0, 'it goes no further');
  assert.equal(c.fightFor(c.state.quests![0]), true);
});

test('ships that catch the ark where a quest goes on cost it nothing of the turn', () => {
  const at = { row: 4, col: 2 }, c = galaxy([{ row: 4, col: 3, goal: at }], { quests: [{ id: 'last-duel', ship: 'kharr_raptor', step: 1, at, until: 9, guards: [] }] });
  assert.equal((c.endTurn() as DominionNews).caught, true);
  c.settle([[8, 12], [0]]);
  assert.equal(c.movesLeft, 2);
});

test('what came of a quest is told before the battle with the ships that are there', () => {
  const at = { row: 4, col: 3 }, card = shipped.quests.list.find((q) => q.id === 'smugglers-run')!, list = [{ ...card, steps: card.steps.slice(0, 1), gives: { metal: 45 } }];
  const c = galaxy([at], { quests: [{ id: card.id, step: 0, at, until: 9 }] }, { quests: { ...shipped.quests, list } }), came = c.move(at) as Outcome;
  assert.deepEqual([came.met, came.metal, came.quests, c.state.battle], [true, 45, [{ id: card.id, how: 'done' }], { option: 0 }]);
});

test('the ark goes onto the flagship\'s hex only to attack it, and never past it', () => {
  const flagship = { row: 4, col: 3 }, c = galaxy([], { flagship, seen: [] }), bare = galaxy([], { flagship, seen: [], fleet: [] });
  assert.deepEqual([bare.canMove(flagship), bare.canMove({ row: 4, col: 4 }), c.canMove({ row: 4, col: 4 })], [false, false, false]);
  assert.deepEqual([c.move(flagship), c.state.battle], [true, 'flagship']);
  const theirs = c.battle!.teamFleets[1].map(() => 5);
  c.settle([[0, 0], theirs]);
  assert.deepEqual([spot(c.state.ark), c.state.over], [[4, 2], null]);
});

test('an ark that loses a battle doesn\'t fall back onto ships that have come there since', () => {
  for (const crew of [[0, 0], [5, 0]]) {
    const c = galaxy([{ row: 4, col: 2 }, { kind: 'mine', row: 5, col: 2 }], { ark: { row: 5, col: 2 }, from: { row: 4, col: 2 } });
    assert.equal(c.act(0), 'battle');
    c.settle([crew, [5]]);
    assert.deepEqual([!!c.foesAt(c.state.ark), hexDistance(c.state.ark, { row: 4, col: 2 }), hexDistance(c.state.ark, { row: 5, col: 2 }), c.state.from], [false, 1, 2, c.state.ark]);
  }
});

test('of two ways as short the ark takes the one without a signal on it', () => {
  const c = galaxy([{ row: 2, col: 1 }], { seen: [] }, { ark: { ...shipped.ark, moves: 3 } });
  assert.equal(c.move({ row: 1, col: 1 }), true);
  assert.deepEqual([spot(c.state.ark), c.state.battle], [[1, 1], null]);
});

test('patrols go for the ark once the alarm is high, as far as they know where it is', () => {
  const at = { row: 4, col: 6 }, before = galaxy([{ ...at, goal: { row: 8, col: 9 } }], { ark: { row: 4, col: 4 }, alarm: 5 });
  before.endTurn();
  assert.deepEqual(before.state.places[0].goal, { row: 8, col: 9 }, 'not yet');
  const c = galaxy([{ ...at, goal: { row: 0, col: 9 } }], { ark: { row: 4, col: 4 }, alarm: 13 }), [p] = c.state.places;
  c.endTurn();
  assert.deepEqual(p.goal, { row: 4, col: 4 });
  // It goes on to where it saw the ark last, and gives up when it isn't there.
  c.state.ark = { row: 0, col: 0 };
  for (let i = 0; i < 4 && sameHex(p.goal!, { row: 4, col: 4 }); i++) c.endTurn();
  assert.ok(hexDistance(p, { row: 4, col: 4 }) <= 2 && !sameHex(p.goal!, { row: 4, col: 4 }));
});

test('a place that raises the alarm tells the Dominion where the ark is', () => {
  const c = galaxy([{ kind: 'mine', row: 4, col: 2, guards: [[]] }, { row: 8, col: 12, goal: { row: 0, col: 12 } }], { alarm: 13 });
  c.act(0);
  c.endTurn();
  assert.deepEqual(c.state.places[1].goal, { row: 4, col: 2 });
});

test('with the alarm high enough raiders set out for a place that is held, take it back and guard it', () => {
  const mine = { kind: 'mine', name: 'Mine', row: 4, col: 8, held: true, guards: [[]] };
  const c = galaxy([mine], { alarm: 7, turn: 2, seen: hexesOf(shipped.map).map((_, i) => i) }), [held] = c.state.places;
  assert.deepEqual((c.endTurn() as DominionNews).raids, [], 'every fourth turn');
  const [raid] = (c.endTurn() as DominionNews).raids, [raider] = c.raidersOf(held);
  assert.deepEqual([raid.place, raid.turns, hexDistance(raider, c.state.flagship)], ['Mine', c.turnsOf(raider), 1]);
  const force = raider.guards[0], income = c.income.metal;
  let taken: string[] = [];
  for (let i = 0; i < raid.turns; i++) { assert.ok(held.held); taken = (c.endTurn() as DominionNews).taken; }
  assert.deepEqual([taken, held.held, held.guards[0], c.state.places.length, c.income.metal], [['Mine'], false, force, 1, income - 4]);
});

test('no raiders come before that, for nothing held, or for a place that others are on the way to', () => {
  const mine = { kind: 'mine', name: 'Mine', row: 4, col: 6, held: true, guards: [[]] }, sent = (c: Campaign) => { c.endTurn(); return c.patrols.length; };
  assert.equal(sent(galaxy([mine], { alarm: 3, turn: 3 })), 0);
  assert.equal(sent(galaxy([{ ...mine, held: false }], { alarm: 8, turn: 3 })), 0);
  const c = galaxy([mine], { alarm: 8, turn: 3 });
  assert.deepEqual([sent(c), ((c.state.turn = 7), sent(c))], [1, 1]);
  assert.equal(sent(galaxy([mine], { alarm: 8, turn: 3 }, { places: [flying, base] })), 0, 'and with none in the config');
});

test('an ark that waits at a place with its fleet meets the raiders there', () => {
  const c = galaxy([{ kind: 'mine', name: 'Mine', row: 4, col: 2, held: true, guards: [[]] }, { kind: 'raiders', row: 4, col: 3, goal: { row: 4, col: 2 }, raid: true }]);
  assert.equal((c.endTurn() as DominionNews).caught, true);
  c.settle([[8, 12], [0]]);
  assert.deepEqual(c.state.places.map((p) => [p.name, p.held]), [['Mine', true]]);
});

test('raiders whose place is lost already go about like any patrol', () => {
  const c = galaxy([{ kind: 'mine', name: 'Mine', row: 0, col: 2 }, { kind: 'raiders', row: 8, col: 8, goal: { row: 0, col: 2 }, raid: true }]), raider = c.state.places[1];
  c.endTurn();
  assert.ok(!raider.raid && !sameHex(raider.goal!, { row: 0, col: 2 }));
});

test('ships headed for a hex that is taken by now go somewhere else, and never onto a place or the flagship', () => {
  for (const [col, taken] of [[4, { row: 4, col: 8 }], [7, { row: 4, col: 8 }], [9, { row: 4, col: 11 }], [10, { row: 4, col: 11 }]] as const) {
    const c = galaxy([{ row: 4, col, goal: taken }, { kind: 'mine', row: 4, col: 8, held: true, guards: [[]] }], { ark: { row: 0, col: 0 }, alarm: 13, trail: taken }), [p] = c.state.places;
    let there = 0;
    for (let i = 0; i < 9; i++) {
      c.endTurn();
      assert.ok(!sameHex(p, taken));
      there += Number(sameHex(p.goal!, taken) && hexDistance(p, taken) === 1);
    }
    assert.ok(there <= 1, `${there} turns beside it`);
  }
});

test('two patrols that reach the ark in one turn are fought one at a time', () => {
  const goal = { row: 4, col: 2 }, c = galaxy([{ row: 4, col: 3, goal }, { row: 4, col: 1, goal, guards: [['chrome_raider']] }]), [first, second] = c.state.places;
  c.endTurn();
  assert.equal(c.caughtBy, first);
  c.settle([[8, 12], [0]]);
  assert.deepEqual([c.state.places, c.caughtBy], [[second], null]);
});

test('ships that are where the ark is catch it once it has a fleet again', () => {
  const at = { row: 4, col: 2 }, c = galaxy([{ ...at, goal: at }], { alarm: 13, trail: at }), { fleet } = c.state;
  c.state.fleet = [];
  assert.equal((c.endTurn() as DominionNews).caught, false);
  c.state.fleet = fleet;
  assert.equal((c.endTurn() as DominionNews).caught, true);
});

const FULL = shipped.alarm.max;

test('once the alarm is full the flagship and every patrol go where the ark was last seen, however long ago, and the ark can go on', () => {
  const seen = { row: 4, col: 2 }, c = galaxy([{ row: 0, col: 8, goal: { row: 0, col: 12 } }], { ark: { row: 8, col: 0 }, alarm: FULL - 0.6, spotted: seen });
  assert.ok(!(c.endTurn() as DominionNews).hunt && !c.hunted && !c.hunter);
  assert.deepEqual([(c.endTurn() as DominionNews).hunt, spot(c.state.flagship)], [true, [4, 11]], 'the player sees where it is headed before it goes');
  assert.deepEqual([c.hunter!.goal, c.patrols[0].goal], [seen, seen]);
  assert.deepEqual([c.movesLeft, c.canProbe, c.canAttackFlagship, c.canDoQuests], [2, true, false, true]);
  assert.equal((c.endTurn() as DominionNews).hunt, undefined, 'it is news once');
  assert.deepEqual([spot(c.state.flagship), c.turnsOf(c.hunter!)], [[4, 10], 8]);
  // Kept and gone on with later, it is still on its way.
  const later = parseCampaign(JSON.stringify(c.state), c.rules, ships)!;
  later.endTurn();
  assert.deepEqual(spot(later.state.flagship), [4, 9]);
});

test('the flagship sees the ark near it, looks elsewhere if it finds nobody, and does not go home as the alarm falls', () => {
  const hunting = { alarm: FULL, hunt: { goal: { row: 4, col: 8 } } };
  const near = galaxy([], { ...hunting, ark: { row: 4, col: 7 } });
  near.endTurn();
  assert.deepEqual(near.hunter!.goal, { row: 4, col: 7 });
  const far = galaxy([], { ...hunting, trail: { row: 4, col: 8 }, alarm: 2 }), been = new Set<string>();
  for (let i = 0; i < 12; i++) { far.endTurn(); been.add(String(spot(far.hunter!.goal))); }
  assert.ok(far.hunted && been.size > 1, [...been].join(' '));
});

test('the flagship catches the ark: the last battle, which the fleet can lose, get away from or win', () => {
  const caught = (fleet = 2) => {
    const c = galaxy([], { alarm: FULL, flagship: { row: 4, col: 3 }, hunt: { goal: { row: 4, col: 2 } } });
    c.state.fleet.length = fleet;
    return { c, news: c.endTurn() as DominionNews };
  };
  const { c, news } = caught(), { ark } = c.state;
  assert.deepEqual([news.caught, c.state.battle], ['flagship', 'flagship']);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships)!.battle);
  c.settle([[3, 0], [50, 0, 0]]);
  assert.deepEqual([c.state.over, c.state.battle, c.movesLeft], [null, null, 2]);
  assert.ok(!sameHex(c.state.ark, ark) && hexDistance(c.state.ark, c.state.flagship) === 2, 'away from it');
  const lost = caught().c, won = caught().c, bare = caught(0).c;
  lost.settle([[0, 0], [50, 0, 0]]);
  won.settle([[0, 0], [0, 5, 5]]);
  assert.deepEqual([lost, won, bare].map((x) => [x.state.over, x.state.battle]), [['lost', null], ['won', null], ['lost', null]]);
});

test('the flagship passes an ark that is hidden, and waits while another battle is on', () => {
  const nebula = shipped.terrain.find((t) => t.look === 'nebula')!, at = { row: 4, col: 2 }, near = () => ({ alarm: FULL, flagship: { row: 4, col: 3 }, hunt: { goal: at } });
  const hidden = galaxy([], { ...near(), trail: at, terrain: [{ kind: nebula.id, hexes: [at] }] }, { terrain: [nebula] });
  assert.equal((hidden.endTurn() as DominionNews).caught, false);
  assert.deepEqual(spot(hidden.state.flagship), [4, 2]);
  assert.ok(hidden.canAttackFlagship, 'though the ark can attack it there');
  const c = galaxy([{ row: 4, col: 1, goal: at }], near());
  c.endTurn();
  assert.deepEqual([c.caughtBy, spot(c.state.flagship)], [c.state.places[0], [4, 3]]);
});

test('the flagship goes around places, and through storms', () => {
  const storm = shipped.terrain.find((t) => t.keepsOut)!, state = { alarm: FULL, hunt: { goal: { row: 4, col: 5 } } };
  const c = galaxy([{ kind: 'mine', row: 4, col: 9 }], state), way = c.wayOf(c.hunter!);
  assert.ok(way.length > 5 && !way.some((h) => sameHex(h, { row: 4, col: 9 })));
  const wall = Array.from({ length: shipped.map.height }, (_, row) => ({ row, col: 8 }));
  assert.equal(galaxy([], { ...state, terrain: [{ kind: storm.id, hexes: wall }] }, { terrain: [storm] }).wayOf({ row: 4, col: 11, goal: { row: 4, col: 5 } }).length, 6);
});

test('an ark that was last seen where only it can get to does not end the hunt', () => {
  // (A corner, shut in by two places.)
  const corner = { row: 0, col: 0 }, state = { ark: { row: 8, col: 11 }, alarm: FULL, trail: corner, flagship: { row: 0, col: 6 }, hunt: { goal: corner } };
  const shut = hexesOf(shipped.map).filter((h) => hexDistance(h, corner) === 1).map((h) => ({ ...h, kind: 'mine', name: 'Mine' })), c = galaxy([...shut, { row: 2, col: 6, goal: corner }], state), [p] = c.patrols;
  assert.deepEqual(c.wayOf(c.hunter!), []);
  const been = new Set<string>(), patrolled = new Set<string>();
  for (let i = 0; i < 6; i++) { c.endTurn(); been.add(String(spot(c.state.flagship))); patrolled.add(String(spot(p))); }
  assert.ok(been.size > 3 && patrolled.size > 3, `${[...been].join(' ')}, ${[...patrolled].join(' ')}`);
});

test('the flagship looks elsewhere once it stands beside the place where the ark was', () => {
  const mine = { row: 4, col: 6 }, c = galaxy([{ kind: 'mine', ...mine }], { ark: { row: 8, col: 0 }, alarm: FULL, flagship: { row: 4, col: 7 }, trail: mine, hunt: { goal: mine } });
  c.endTurn();
  assert.ok(!sameHex(c.hunter!.goal, mine));
});

test('a patrol waits at the edge of a storm that lies over where it last saw the ark', () => {
  const storm = { ...shipped.terrain.find((t) => t.keepsOut)!, drifts: 0 }, trail = { row: 4, col: 5 }, hexes = hexesOf(shipped.map).filter((h) => hexDistance(h, trail) <= 1);
  const c = galaxy([{ row: 4, col: 8, goal: trail }], { ark: { row: 8, col: 0 }, alarm: 13, trail, terrain: [{ kind: storm.id, hexes }] }, { terrain: [storm] }), [p] = c.patrols;
  for (let i = 0; i < 4; i++) { c.endTurn(); assert.deepEqual([spot(p), p.goal], [[4, 7], trail]); }
});

test('patrols still hunt after the alarm has fallen, once the flagship is out', () => {
  const trail = { row: 4, col: 2 }, c = galaxy([{ row: 0, col: 9, goal: { row: 0, col: 12 } }], { ark: { row: 8, col: 0 }, alarm: 2, trail, hunt: { goal: trail } });
  c.endTurn();
  assert.deepEqual(c.patrols[0].goal, trail);
});

test('the flagship goes to where a place last gave the ark away, though patrols have looked there since', () => {
  const c = galaxy([{ kind: 'mine', row: 4, col: 2, guards: [[]] }], { alarm: FULL - 3 });
  c.act(0);
  Object.assign(c.state, { ark: { row: 8, col: 0 }, trail: null, alarm: FULL });
  c.endTurn();
  assert.deepEqual(c.hunter!.goal, { row: 4, col: 2 });
  // The same of somebody who flies on and tells.
  const d = galaxy([{ kind: 'mine', row: 4, col: 2, guards: [[]] }]);
  d.leave(d.state.places[0]);
  assert.deepEqual(d.state.spotted, { row: 4, col: 2 });
});

test('the flagship finds an ark that it shares a hex with once that is hidden no more', () => {
  const at = { row: 4, col: 2 }, c = galaxy([], { alarm: FULL, flagship: { ...at }, hunt: { goal: { row: 4, col: 6 } } });
  assert.equal((c.endTurn() as DominionNews).caught, 'flagship');
});

test('a fleet that comes home from an attack on the flagship has a turn to get away', () => {
  for (const flagship of [{ row: 4, col: 3 }, { row: 3, col: 2 }]) {
    const c = galaxy([], { alarm: FULL, flagship, hunt: { goal: { row: 4, col: 2 } } });
    assert.ok(c.move(flagship));
    c.settle([[3, 0], [50, 0, 0]]);
    assert.ok(hexDistance(c.state.ark, c.state.flagship) >= 2);
    assert.equal((c.endTurn() as DominionNews).caught, false);
    assert.equal(c.movesLeft, 2);
  }
});

test('ships that go two hexes a turn get there in half the turns', () => {
  const c = galaxy([{ row: 0, col: 5, goal: { row: 0, col: 9 } }], {}, { places: [{ ...flying, moves: 2 }, base, raiders] }), [p] = c.state.places;
  assert.equal(c.turnsOf(p), 2);
  c.endTurn();
  assert.deepEqual(spot(p), [0, 7]);
});

test('an ark that loses gets as far from those ships as it can, looks around, and falls back to there after that', () => {
  for (const col of [1, 3]) {
    const c = galaxy([{ row: 4, col, goal: { row: 4, col: 2 } }], { seen: [] }), [p] = c.state.places;
    c.endTurn();
    c.settle([[0, 0], [5]]);
    const at = c.state.ark;
    assert.equal(hexDistance(at, p), 2);
    assert.ok(c.isSeen(at));
    assert.deepEqual(c.state.from, at);
  }
});

test('raiders set out for the place nearest to the flagship, in greater numbers with more alarm, and are news once', () => {
  const mine = { kind: 'mine', name: 'Far', row: 8, col: 1, held: true, guards: [[]] }, near = { ...mine, name: 'Near', row: 0, col: 9 };
  const seen = hexesOf(shipped.map).map((_, i) => i), more = { ...raiders, options: [{ ...raiders.options[0], guards: { ...guards, chance: 1, ships: [1, 3] as [number, number] } }] };
  const sent = (alarm: number, ark?: Hex) => { const c = galaxy([mine, near], { alarm, turn: 3, seen, ...(ark && { ark }) }, { places: [flying, base, more] }); return { c, news: c.endTurn() as DominionNews, raider: c.patrols[0] }; };
  const { c, news, raider } = sent(6);
  assert.deepEqual(news.raids.map((r) => r.place), ['Near']);
  assert.ok(sent(18).raider.guards[0].length > raider.guards[0].length);
  assert.deepEqual((c.endTurn() as DominionNews).raids, []);
  const { row, col } = sent(6).raider;
  assert.ok(!sameHex(sent(6, { row, col }).raider, { row, col }), 'not on the ark');
});

test('raiders that have no way to a place are not said to get there', () => {
  const mine = { kind: 'mine', name: 'Mine', held: true, guards: [[]] }, c = galaxy([{ ...mine, row: 0, col: 0 }, { ...mine, row: 0, col: 1 }, { ...mine, row: 1, col: 0 }, { kind: 'raiders', row: 4, col: 6, goal: { row: 0, col: 0 }, raid: true }]);
  c.state.seen = hexesOf(shipped.map).map((_, i) => i);
  assert.deepEqual([c.turnsOf(c.state.places[3]), c.raidersOf(c.state.places[0])], [0, []]);
  c.state.places.splice(3);
  Object.assign(c.state, { alarm: 8, turn: 3 });
  c.state.places[1].held = c.state.places[2].held = false;
  assert.deepEqual([(c.endTurn() as DominionNews).raids, c.patrols.length], [[], 1]);
});

test('a campaign kept before patrols moved goes on, and they set out', () => {
  const c = galaxy([{ row: 0, col: 9 }]), old = parseCampaign(JSON.stringify(without(c.state, 'trail')), c.rules, ships)!;
  old.endTurn();
  assert.ok(old.wayOf(old.state.places[0]).length);
});

// ---------------------------------------------------------------- the shipped campaign

// ---------------------------------------------------------------- scans and improvements

const LEECH = 'mire_leech';
/** At a place with these guards. */
const facing = (ids: string[], over: Partial<CampaignConfig> = {}) => {
  const c = there({ places: [place({ options: [{ name: 'Fight', guards, gives: {} }] })], ...over });
  c.state.places[0].guards = [ids];
  c.act(0);
  return c;
};

test('each ship that is beaten gives a scan, and enough of them the blueprint', () => {
  const c = facing([LEECH]);
  assert.deepEqual(c.settle([all(c), [0]]), { metal: 0, crew: 0, blueprints: [], lost: [], scanned: [{ id: LEECH, has: 1, needs: 2 }] });
  assert.deepEqual([c.state.blueprints.includes(LEECH), c.scansOf(LEECH)], [false, { id: LEECH, has: 1, needs: 2 }]);
  c.state.places = [{ ...there().state.places[0], ...c.state.ark, guards: [[LEECH, 'tomb_scythe', 'iron_swarm']] }];
  c.endTurn();
  c.act(0);
  const { blueprints, scanned } = c.settle([all(c), [0, 0, 0]]);
  assert.deepEqual([blueprints, scanned], [[LEECH], [{ id: 'tomb_scythe', has: 1, needs: 2 }]], 'and none of a ship that it can build');
  assert.deepEqual([c.scansOf(LEECH), c.scansOf('iron_swarm'), c.state.scans], [null, null, { tomb_scythe: 1 }]);
});

test('two of a kind beaten in one battle are two scans, also in a battle that is lost', () => {
  const c = facing([LEECH, 'tomb_scythe', LEECH]);
  assert.deepEqual(c.settle([[0, 0], [0, 5, 0]]).blueprints, [LEECH]);
  assert.equal(c.scansOf('tomb_scythe')!.has, 0, 'that one got away');
});

test('the flagship\'s escorts give scans, and the flagship itself doesn\'t', () => {
  const c = there();
  c.state.ark = { ...c.state.flagship };
  c.state.escorts = [LEECH, 'tomb_scythe'];
  c.attackFlagship();
  assert.deepEqual(c.settle([[5, 0], [9, 0, 9]]).scanned?.map((s) => s.id), [LEECH]);
});

test('a derelict\'s blueprint is another than the one its guard\'s second scan makes, and of no scans are left', () => {
  const c = facing([LEECH], { places: [place({ options: [{ name: 'Fight', guards, gives: { blueprints: 1 } }] })] });
  c.state.scans = { [LEECH]: 1 };
  const { blueprints, scanned } = c.settle([all(c), [0]]);
  assert.deepEqual([blueprints.length, new Set(blueprints).size, blueprints[0], scanned], [2, 2, LEECH, undefined]);
  // Found where nobody was in the way, by a ship that had a scan of every other.
  const d = there({ places: [place({ options: [{ name: 'Board', gives: { blueprints: 1 } }] })] });
  d.state.scans = Object.fromEntries(ships.filter((s) => !d.state.blueprints.includes(s.id)).map((s) => [s.id, 1]));
  const [found] = (d.act(0) as Outcome).blueprints;
  assert.ok(!(found in d.state.scans!));
});

test('nothing is said of scans once the campaign is over', () => {
  for (const flagship of [0, 9]) {
    const c = there();
    Object.assign(c.state, { alarm: c.rules.alarm.max, ark: { ...c.state.flagship }, escorts: [LEECH, LEECH] });
    c.attackFlagship();
    assert.deepEqual(c.settle([[0, 0], [flagship, 0, 0]]), { metal: 0, crew: 0, blueprints: [], lost: ['iron_swarm', 'chrome_raider'] });
    assert.ok(c.state.over);
  }
});

test('a blueprint found otherwise makes its scans useless', () => {
  const c = facing([LEECH], { dominion: [LEECH] });
  c.state.places[0].guards = [[LEECH]];
  c.settle([all(c), [0]]);
  c.state.blueprints.push(LEECH);
  assert.equal(c.scansOf(LEECH), null);
  c.tidy();
  assert.deepEqual(c.state.scans, {});
});

/** A campaign with a choice of these improvements. */
const offered = (...ids: string[]) => {
  const c = Campaign.start(rules(), ships, 1, upgrades);
  c.state.offers = [ids];
  return c;
};

test('a research station has a choice of improvements, each good for a blueprint, the same ones for the same campaign', () => {
  const at = () => {
    const c = Campaign.start(rules({ places: [place({ options: [{ name: 'Learn', gives: { improvements: 2 } }] })] }), ships, 1, upgrades), { row, col } = c.state.places[0];
    c.state.ark = { row, col };
    assert.deepEqual(c.act(0), { metal: 0, crew: 0, blueprints: [], lost: [], offer: true });
    return c;
  };
  const c = at();
  assert.deepEqual(c.state.offers, at().state.offers);
  assert.deepEqual(c.state.offers!.map((ids) => new Set(ids).size), [3, 3]);
  for (const { id } of c.choices) assert.ok(c.state.blueprints.some((ship) => c.canImprove(ship, id)), id);
  const [{ id }] = c.choices;
  assert.ok(c.improve(c.state.blueprints.find((ship) => c.canImprove(ship, id))!, id));
  assert.equal(c.state.offers!.length, 1, 'on to the second choice');
});

test('without anything that a blueprint can take there is no choice', () => {
  const c = Campaign.start(rules({ improvements: [], signatures: [], places: [place({ options: [{ name: 'Learn', gives: { improvements: 1 } }] })] }), ships, 1), { row, col } = c.state.places[0];
  c.state.ark = { row, col };
  assert.deepEqual(c.act(0), { metal: 0, crew: 0, blueprints: [], lost: [] });
  assert.deepEqual(c.choices, []);
});

test('an improvement is for all ships of a kind: those in the fleet, those built later, and in battle', () => {
  const c = offered('bunks', 'armor'), { crew } = swarm, before = c.state.crew;
  c.state.fleet[0].crew = 2;
  assert.ok(!c.improve('iron_swarm', 'engine'), 'only one that is on offer');
  assert.ok(!c.improve(LEECH, 'bunks'), 'only for a blueprint it has');
  assert.ok(c.improve('iron_swarm', 'bunks'));
  const more = c.builtOf('iron_swarm').crew - crew;
  assert.ok(more > 0);
  assert.deepEqual([all(c), c.state.crew], [[2 + more, raider.crew], before], 'people come aboard with the bunks');
  assert.deepEqual(c.costOf('iron_swarm'), { metal: swarm.score, crew: crew + more });
  assert.equal(c.wing[0].crew, crew + more);
  c.state.ark = { ...c.state.flagship };
  c.attackFlagship();
  assert.equal(c.battle!.teamFleets[0][0].crew, crew + more);
  assert.deepEqual([c.choices, c.canImprove('iron_swarm', 'armor')], [[], false]);
  assert.ok(parseCampaign(JSON.stringify(c.state), rules(), ships, upgrades), 'more crew than an ordinary one is fine');
});

test('people without a bunk after an improvement go back to the ark', () => {
  const c = offered('stripped'), fewer = improved(raider, c.improvements.filter((i) => i.id === 'stripped')).crew;
  assert.ok(fewer < raider.crew);
  c.improve('chrome_raider', 'stripped');
  assert.deepEqual([c.state.fleet[1].crew, c.state.crew], [fewer, 60 + raider.crew - fewer]);
});

test('an improved ship keeps its extra crew after a battle, is refilled to it, and has it after a reload', () => {
  const c = offered('bunks'), full = () => c.builtOf('iron_swarm').crew;
  c.improve('iron_swarm', 'bunks');
  const again = () => parseCampaign(JSON.stringify(c.state), rules(), ships, upgrades)!.state.fleet[0].crew;
  assert.ok(full() > swarm.crew);
  assert.equal(again(), full());
  c.state.ark = { ...c.state.flagship };
  c.attackFlagship();
  c.state.offers = [['gyros']];
  assert.ok(!c.canImprove('iron_swarm', 'gyros'), 'not in the middle of a battle');
  c.settle([[full(), 1], c.battle!.teamFleets[1].map(() => 9)]);
  assert.equal(c.state.fleet[0].crew, full());
  c.state.fleet[0].crew = 1;
  c.fill(c.state.fleet[0]);
  assert.equal(c.state.fleet[0].crew, full());
});

test('a blueprint takes only what is of use to it, as often as it may, and a choice has nothing else', () => {
  const c = offered('swing', 'stripped');
  c.state.blueprints = ['polite_disagreement', 'iron_swarm']; // (whose knives fly in circles)
  assert.deepEqual(c.state.blueprints.map((id) => c.canImprove(id, 'swing')), [false, true]);
  c.improve('iron_swarm', 'stripped');
  c.state.offers = [['stripped']];
  assert.ok(!c.canImprove('iron_swarm', 'stripped'), 'once only');
  for (let turn = 1; turn < 30; turn++) {
    const at = Campaign.start(rules({ places: [place({ options: [{ name: 'Learn', gives: { improvements: 1 } }] })] }), ships, 1, upgrades), { row, col } = at.state.places[0];
    Object.assign(at.state, { ark: { row, col }, turn, blueprints: ['polite_disagreement'] });
    at.act(0);
    assert.ok(!at.choices.some((i) => i.id === 'swing'));
  }
});

test('after a tweak a kept campaign has the blueprints its scans are enough for, and no choice that nothing can take', () => {
  const c = offered('mass'), { blueprints } = shipped;
  c.state.offers!.push(['engine']);
  c.state.scans = { [LEECH]: 1 };
  const { state } = parseCampaign(JSON.stringify(c.state), rules({ blueprints: { ...blueprints, scans: 1, room: 1 } }), ships, upgrades)!;
  assert.deepEqual([state.offers, state.scans, state.blueprints.includes(LEECH)], [[['engine']], {}, true]);
});

test('an improvement with the id of an upgrade is offered once', () => {
  const [own] = shipped.improvements, { improvements } = Campaign.start(rules({ improvements: [{ ...own, id: 'engine' }] }), ships, 1, upgrades);
  assert.deepEqual(improvements.filter((i) => i.id === 'engine').map((i) => i.name), ['Bigger engine']);
  const missing = Campaign.start(rules({ blueprints: { ...shipped.blueprints, upgrades: [own.id], rare: [] }, improvements: [own, { ...own, name: 'Twin' }], signatures: [] }), ships, 1, upgrades);
  assert.deepEqual(missing.improvements.filter((i) => !i.graft).map((i) => i.name), [own.name], 'one that no upgrade has is the campaign\'s own');
});

test('a ship that is cheaper to build is as strong, and mass production takes the room of two', () => {
  const c = offered('automation');
  c.improve('chrome_raider', 'automation');
  assert.deepEqual([c.costOf('chrome_raider').crew, c.builtOf('chrome_raider').crew], [Math.ceil(raider.crew * 0.67), raider.crew]);
  c.state.metal = 1000;
  c.build('chrome_raider');
  assert.equal(c.state.fleet.at(-1)!.crew, raider.crew);
  c.state.offers = [['mass']];
  assert.ok(c.improve('chrome_raider', 'mass'));
  assert.equal(c.costOf('chrome_raider').metal, Math.ceil(raider.score * 0.75));
  c.state.offers = [['engine', 'mass']];
  assert.deepEqual(['engine', 'mass'].map((id) => c.canImprove('chrome_raider', id)), [false, false], 'it is full');
  c.state.improved!.iron_swarm = ['engine', 'gyros'];
  assert.deepEqual(['engine', 'mass'].map((id) => c.canImprove('iron_swarm', id)), [true, false], 'room for one, not for two');
});

test('a choice that nothing can take any more is dropped', () => {
  const c = offered('mass');
  c.state.improved = { chrome_raider: ['engine', 'gyros'] };
  c.state.offers!.push(['mass'], ['engine']);
  assert.ok(c.improve('iron_swarm', 'mass'));
  assert.deepEqual(c.state.offers, [['engine']]);
});

test('scans and improvements are kept, and nonsense in them is refused', () => {
  const c = offered('bunks'), parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), rules(), ships, upgrades);
  const fine = { scans: { mire_leech: 1 }, improved: { iron_swarm: ['bunks'] }, offers: [['engine', 'mass']] };
  assert.deepEqual(parse(fine)!.state, { ...c.state, ...fine });
  for (const over of [{ scans: { nothing: 1 } }, { scans: { mire_leech: -1 } }, { scans: { mire_leech: 'x' } }, { improved: { iron_swarm: ['nothing'] } }, { improved: { nothing: [] } }, { improved: { iron_swarm: 'x' } }, { offers: [['nothing']] }, { offers: [[]] }, { offers: 4 }]) {
    assert.equal(parse(over), null, JSON.stringify(over));
  }
  assert.ok(parseCampaign(JSON.stringify(without(c.state, 'offers')), rules(), ships), 'one from before there were any');
});

test('computers can play the shipped campaign to its end', () => {
  // (With an alarm that rises fast, as this player would dawdle for longer than the test has.)
  const quick = { ...shipped, alarm: { ...shipped.alarm, eachTurn: 1 } }, c = Campaign.start(quick, ships, 1, upgrades);
  while (!c.state.over && c.state.turn < 60) {
    const had = c.state.fleet.length, jobs = c.state.quests?.map((q) => q.id) ?? [];
    playTurn(c, (battle) => flyBattle(game, battle));
    // (The ship of a quest needs no dock.)
    const givesShip = (id: string) => shipped.quests.list.some(({ id: its, gives, steps }) => its === id && [gives, ...steps.flatMap((step) => step.choose?.map((end) => end.gives) ?? [])].some((g) => g?.ship));
    const got = jobs.filter((id) => givesShip(id) && !c.state.quests?.some((q) => q.id === id)).length;
    assert.ok(c.state.metal >= 0 && c.state.crew >= 0 && c.state.fleet.length <= Math.max(c.ark.docks, had) + got);
    assert.ok(parseCampaign(JSON.stringify(c.state), quick, ships, upgrades), `turn ${c.state.turn} can be kept`);
    const on = c.state.places.map((p) => `${p.row} ${p.col}`);
    assert.equal(new Set(on).size, on.length, `turn ${c.state.turn}: everything on a hex of its own`);
  }
  assert.ok(c.state.over, 'it ends');
  assert.ok(c.state.battles >= 4, `${c.state.battles} battles`);
});

// ---------------------------------------------------------------- signatures

const signatureOf = (c: Campaign, ship: string) => c.improvements.find((i) => i.signature?.ship === ship)!;

test('a signature changes the abilities of its ship to others that the game can play, or builds something into it', () => {
  const c = Campaign.start(rules({ signatures: shipped.signatures }), ships, 1, upgrades), signed = ships.filter((s) => signatureOf(c, s.id));
  assert.equal(signed.length, shipped.signatures.length);
  assert.equal(new Set(shipped.signatures.map((s) => s.name)).size, signed.length);
  for (const ship of signed) {
    const own = signatureOf(c, ship.id), built = improved(ship, [own]);
    assert.notDeepEqual([built.primary, built.secondary, built.gear], [ship.primary, ship.secondary, undefined], ship.id);
    assert.deepEqual([built.primary?.type, built.secondary?.type], [ship.primary?.type, ship.secondary?.type], ship.id);
    const { gear: _, ...rest } = built;
    assert.deepEqual({ ...rest, primary: 0, secondary: 0 }, { ...ship, primary: 0, secondary: 0 }, `nothing else of ${ship.id} changes`);
  }
});

test('one of the improvements to choose from is a signature, always of a ship that the ark can build', () => {
  const learn = (over: Partial<CampaignConfig['blueprints']>, turn: number, state: Partial<CampaignState> = {}) => {
    const c = Campaign.start(rules({ blueprints: { ...shipped.blueprints, ...over }, places: [place({ options: [{ name: 'Learn', gives: { improvements: 1 } }] })] }), ships, 1, upgrades), { row, col } = c.state.places[0];
    Object.assign(c.state, { ark: { row, col }, turn }, state);
    c.act(0);
    return { c, own: c.choices.filter((i) => i.signature).map((i) => i.signature!.ship) };
  };
  const seen = new Set<string>();
  for (let turn = 1; turn < 30; turn++) {
    const { c, own } = learn({}, turn);
    assert.deepEqual([c.choices.length, own.length], [3, 1]);
    seen.add(own[0]);
  }
  assert.deepEqual([...seen].sort(), ['chrome_raider', 'iron_swarm'], 'now one, now the other');
  assert.equal(learn({ signatures: 0 }, 1).own.length, 0);
  assert.equal(learn({ signatures: 3 }, 1).own.length, 2, 'as many as there are');
  assert.equal(learn({ signatures: 3, choices: 1 }, 1).c.choices.length, 1);
  const { own, c } = learn({}, 1, { improved: { iron_swarm: ['signature:iron_swarm'], chrome_raider: ['signature:chrome_raider'] } });
  assert.deepEqual([own.length, c.choices.length], [0, 3], 'none that a blueprint has already');
  const [first] = learn({}, 1).own, other = first === 'iron_swarm' ? 'chrome_raider' : 'iron_swarm';
  assert.deepEqual(learn({}, 1, { offers: [[`signature:${first}`, 'engine']] }).c.state.offers!.map((ids) => ids.filter((id) => id.startsWith('signature:'))), [[`signature:${first}`], [`signature:${other}`]], 'nor one that another list has');
});

test('a signature is for its own ship only, once, and what else the blueprint has makes it better, whichever came first', () => {
  const golden = shipById(ships, 'golden_improbability'), c = offered('signature:golden_improbability', 'focus');
  c.state.blueprints.push(golden.id);
  assert.deepEqual(['iron_swarm', golden.id].map((id) => c.canImprove(id, 'signature:golden_improbability')), [false, true]);
  c.improve(golden.id, 'focus');
  c.state.offers = [['signature:golden_improbability']];
  assert.ok(c.improve(golden.id, 'signature:golden_improbability'));
  assert.equal(c.builtOf(golden.id).secondary!.energyCost, 5 * 0.85);
  c.state.offers = [['signature:golden_improbability']];
  assert.ok(!c.canImprove(golden.id, 'signature:golden_improbability'));
  const kept = parseCampaign(JSON.stringify(c.state), rules(), ships, upgrades)!;
  assert.equal(kept.builtOf(golden.id).secondary!.energyCost, 5 * 0.85, 'after a reload too');
  assert.equal(golden.secondary!.energyCost, 10, 'the ship of others is as it was');
});

test('a signature that its ship has no room for any more drops out of the lists that wait, and an ordinary improvement stays', () => {
  const c = offered('engine');
  c.state.improved = { iron_swarm: ['armor', 'gyros'], chrome_raider: ['engine', 'gyros', 'armor'] };
  c.state.offers!.push(['signature:iron_swarm', 'armor', 'bunks'], ['signature:iron_swarm']);
  c.state.blueprints.push(LEECH);
  assert.ok(c.improve('iron_swarm', 'engine'));
  assert.deepEqual(c.state.offers, [['armor', 'bunks']]);
});

test('a campaign goes on without the signature of a ship that a tweak has left without one, and has it again afterwards', () => {
  const c = offered('signature:iron_swarm', 'engine'), without = rules({ signatures: rules().signatures.filter((s) => s.ship !== 'chrome_raider' && s.ship !== 'iron_swarm') });
  c.state.improved = { chrome_raider: ['signature:chrome_raider'] };
  c.state.offers!.push(['signature:iron_swarm', 'gyros']);
  const saved = JSON.stringify(c.state), tweaked = parseCampaign(saved, without, ships, upgrades)!;
  assert.deepEqual([tweaked.choices.map((i) => i.id), tweaked.builtOf('chrome_raider')], [['engine'], improved(raider, [])]);
  assert.equal(tweaked.roomLeft('chrome_raider'), 2);
  assert.ok(tweaked.improve('chrome_raider', 'engine'));
  tweaked.state.improved!.chrome_raider.push('gyros');
  assert.ok(!tweaked.canImprove('chrome_raider', 'gyros'), 'its room is kept');
  assert.equal(tweaked.roomLeft('chrome_raider'), 0);
  assert.deepEqual(parseCampaign(JSON.stringify(tweaked.state), rules(), ships, upgrades)!.improvementsOf('chrome_raider').map((i) => i.id), ['signature:chrome_raider', 'engine', 'gyros']);
  assert.deepEqual(parseCampaign(JSON.stringify(tweaked.state), rules(), ships, upgrades)!.choices.map((i) => i.id), ['signature:iron_swarm', 'gyros'], 'so are the choices');
  assert.equal(parseCampaign(saved.replaceAll('signature:iron_swarm', 'signature:raft'), rules(), ships, upgrades), null, 'nonsense is still refused');
});

// ---------------------------------------------------------------- grafts

const nova = shipById(ships, 'nova_ascendant'), KLAW = 'graft:scrap_krusha';

test('a graft gives a blueprint the special of another, in place of its own, and what else it has makes that better', () => {
  const c = offered(KLAW), klaw = shipById(ships, 'scrap_krusha').secondary!;
  c.state.blueprints.push('scrap_krusha');
  c.state.improved = { chrome_raider: ['focus'] };
  assert.deepEqual(['chrome_raider', 'scrap_krusha'].map((id) => c.canImprove(id, KLAW)), [true, false], 'not to itself');
  assert.ok(c.improve('chrome_raider', KLAW));
  assert.deepEqual([c.builtOf('chrome_raider'), c.roomLeft('chrome_raider')], [improved({ ...raider, secondary: klaw, description: 'Flies with the special of the Scrap Krusha, in place of its own.' }, [c.improvements.find((i) => i.id === 'focus')!]), 0]);
  assert.equal(c.builtOf('chrome_raider').secondary!.energyCost, klaw.energyCost! * 0.85);
  const kept = parseCampaign(JSON.stringify(c.state), rules(), ships, upgrades)!;
  assert.equal(kept.builtOf('chrome_raider').secondary!.name, klaw.name, 'after a reload too');
  assert.equal(raider.secondary!.name, 'Jump Drive', 'the ship of others is as it was');
  const nameless = Campaign.start(rules(), [swarm, { ...raider, secondary: { ...raider.secondary!, name: '' } }], 1, upgrades);
  assert.equal(nameless.improvements.find((i) => i.id === 'graft:chrome_raider')!.name, 'Special of the Chrome Raider');
});

test('a blueprint takes one graft, none too big for its battery, and none in place of a special that its signature needs', () => {
  const c = Campaign.start(rules({ signatures: shipped.signatures, blueprints: { ...shipped.blueprints, room: 9 } }), ships, 1, upgrades), may = (ship: string, graft: string, improvements: string[] = []) => {
    c.state.blueprints = ships.map((s) => s.id);
    Object.assign(c.state, { offers: [[graft]], improved: { [ship]: improvements } });
    return c.canImprove(ship, graft);
  };
  assert.ok(nova.secondary!.energyCost! > swarm.energy.max);
  assert.deepEqual([may(swarm.id, 'graft:nova_ascendant'), may(raider.id, 'graft:nova_ascendant'), may(raider.id, KLAW, ['graft:nova_ascendant'])], [false, true, false]);
  assert.deepEqual([[], ['battery'], ['battery', 'battery']].map((has) => may(swarm.id, 'graft:nova_ascendant', has)), [false, false, true], 'with the batteries it has');
  assert.equal(may(swarm.id, 'graft:shard_lattice', ['focus', 'focus']), true, 'or for less energy');
  assert.equal(takes({ ...swarm, secondary: undefined }, [], c.improvements.find((i) => i.id === KLAW)!, 9), false, 'nor in place of nothing');
  // The Talon Interceptor's signature is about its special, the Chrome Raider's about its guns.
  assert.deepEqual([may('talon_interceptor', KLAW), may('talon_interceptor', KLAW, ['signature:talon_interceptor']), may('chrome_raider', KLAW, ['signature:chrome_raider'])], [true, false, true]);
  assert.deepEqual([may('talon_interceptor', 'signature:talon_interceptor', [KLAW]), may('chrome_raider', 'signature:chrome_raider', [KLAW])], [false, true]);
  // (What a signature does to a special that has gone is not done to the new one, however the two came together.)
  const talon = shipById(ships, 'talon_interceptor'), klaw = c.improvements.find((i) => i.id === KLAW)!;
  assert.deepEqual(improved(talon, [signatureOf(c, talon.id), klaw]).secondary, klaw.graft!.special);
  // Whether an upgrade is any use goes by the new special: shots that bounce, for a ship that had none.
  const unarmed = { ...shipById(ships, 'fold_navigator'), primary: undefined }, [torpedo, bank] = ['graft:talon_interceptor', 'bank'].map((id) => c.improvements.find((i) => i.id === id)!);
  assert.deepEqual([[], [torpedo]].map((has) => takes(unarmed, has, bank, 9)), [false, true]);
  const both = improved(raider, ['signature:chrome_raider', KLAW].map((id) => c.improvements.find((i) => i.id === id)!));
  assert.deepEqual([both.primary, both.secondary!.name], [improved(raider, [signatureOf(c, raider.id)]).primary, 'Grabba Klaw']);
});

test('now and then one of the improvements to choose from is a graft, of a ship that the ark can build', () => {
  const learn = (grafts: { chance: number; room: number; does: Record<string, string> }, turn: number, gives: Record<string, number> = { improvements: 1 }, over: Partial<CampaignConfig> = {}) => {
    const c = Campaign.start(rules({ ...over, blueprints: { ...shipped.blueprints, ...over.blueprints, grafts }, places: [place({ options: [{ name: 'Learn', gives }] })] }), ships, 1, upgrades), { row, col } = c.state.places[0];
    Object.assign(c.state, { ark: { row, col }, turn });
    c.act(0);
    return c.choices.filter((i) => i.graft).map((i) => i.graft!.from.id);
  };
  const turns = Array.from({ length: 40 }, (_, i) => i + 1), often = (chance: number, gives?: Record<string, number>) => turns.map((turn) => learn({ ...shipped.blueprints.grafts, chance }, turn, gives));
  assert.deepEqual([...new Set(often(1).map((ids) => ids.length))], [1]);
  assert.deepEqual([...new Set(often(1).flat())].sort(), ['chrome_raider', 'iron_swarm']);
  const some = often(0.4).flat().length;
  assert.ok(some > 6 && some < 28, `${some} of 40`);
  assert.deepEqual([often(0).flat(), often(1, { rareImprovements: 1 }).flat()], [[], []]);
  // (With no rare ones left, a vault gives ordinary ones.)
  assert.deepEqual(turns.flatMap((turn) => learn({ ...shipped.blueprints.grafts, chance: 1 }, turn, { rareImprovements: 1 }, { signatures: [], blueprints: { ...shipped.blueprints, rare: [] } })), []);
});

test('a graft that no blueprint can take waits for one that can, and one whose ship is gone is kept in the save, with its room', () => {
  const c = offered('engine');
  c.state.improved = { iron_swarm: ['armor'], chrome_raider: ['engine', 'gyros'] };
  c.state.offers!.push(['graft:chrome_raider', 'armor']);
  assert.ok(c.improve('iron_swarm', 'engine'));
  assert.deepEqual(c.state.offers, [['graft:chrome_raider', 'armor']]);
  c.state.blueprints.push('starwing_brawler');
  assert.ok(c.canImprove('starwing_brawler', 'graft:chrome_raider'));
  c.state.improved = { iron_swarm: ['graft:chrome_raider'] };
  const bare = parseCampaign(JSON.stringify(c.state), rules(), ships.map((s) => (s === raider ? { ...s, secondary: undefined } : s)), upgrades)!;
  assert.equal(bare.builtOf('iron_swarm').secondary!.name, swarm.secondary!.name);
  assert.equal(parseCampaign(JSON.stringify(bare.state), rules(), ships, upgrades)!.builtOf('iron_swarm').secondary!.name, 'Jump Drive');
  // A mod may take the whole ship away. Its graft still counts, or there would be two once the ship is back.
  Object.assign(c.state, { blueprints: ['iron_swarm', 'talon_interceptor'], fleet: [], offers: [['graft:talon_interceptor', 'armor']] });
  const without = parseCampaign(JSON.stringify(c.state), rules({ blueprints: { ...shipped.blueprints, room: 5 } }), ships.filter((s) => s !== raider), upgrades)!;
  assert.deepEqual([without.improvementsOf('iron_swarm'), without.roomLeft('iron_swarm'), without.canImprove('iron_swarm', 'graft:talon_interceptor'), without.canImprove('iron_swarm', 'armor')], [[], 3, false, true]);
  const jet = { ...without.state, blueprints: ['grid_lightjet'], improved: { grid_lightjet: ['graft:chrome_raider'] }, offers: [['signature:grid_lightjet']] };
  assert.ok(!parseCampaign(JSON.stringify(jet), rules(), ships.filter((s) => s !== raider), upgrades)!.canImprove('grid_lightjet', 'signature:grid_lightjet'), 'nor does it change a special that is gone');
});
