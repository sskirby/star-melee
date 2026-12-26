// What lies between the places of the campaign's map (src/terrain.ts), what it does to the ark and to the Dominion's ships, and probes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type CampaignState, type Outcome, type Place } from '../src/campaign.ts';
import { actionsAt, hexInfo, outcomeText, whyNot } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hexDistance, hexesOf, hexToward, sameHex, WAY_COUNT, wayTo, type Hex } from '../src/hex.ts';
import { battleTheme, drifted, type Terrain } from '../src/terrain.ts';
import { makeRng } from '../src/util.ts';
import { lend, questsOf } from '../src/quests.ts';
import { World } from '../src/sim.ts';
import { worldOf } from './campaign-player.ts';
import { readJson, shipById } from './helpers.ts';
import type { CampaignConfig, CampaignPlace } from '../src/types.ts';

const { game, ships, campaign: shipped } = await loadConfig(readJson);
const at = (row: number, col: number): Hex => ({ row, col });
const patrolKind = shipped.places.find((p) => p.id === 'patrol')!, gates = shipped.places.filter((p) => p.gate);
const spot: CampaignPlace = { id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 0, where: [0, 1], options: [{ name: 'Search', gives: { metal: 7 } }], alarm: 0 };

/** A campaign on an empty map, with the ark in the middle of it, this terrain and these places. */
function on(terrain: Terrain[], places: Partial<Place>[] = [], over: Partial<CampaignConfig> = {}): Campaign {
  const rules = { ...shipped, dominion: ['iron_swarm'], terrain: shipped.terrain.map((t) => ({ ...t, count: 0 })), places: [spot, patrolKind, ...gates].map((p) => ({ ...p, count: 0 })), ...over };
  const c = Campaign.start(rules, ships, 1);
  Object.assign(c.state, { ark: at(4, 4), from: at(4, 4), flagship: at(0, 12), terrain, seen: hexesOf(rules.map).flatMap((h, i) => (hexDistance(h, at(4, 4)) <= shipped.ark.sight ? [i] : [])), places: places.map((p) => ({ kind: 'spot', name: 'Spot', guards: [[]], held: false, ...at(0, 0), ...p })) });
  return c;
}
const lies = (kind: string, ...hexes: Hex[]): Terrain => ({ kind, hexes });
const patrol = (h: Hex, goal: Hex): Partial<Place> => ({ kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], ...h, goal });
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const info = (c: Campaign, h: Hex) => hexInfo(c, h, (id) => shipById(ships, id));

test('the six ways from a hex lead to its neighbours, and straight on', () => {
  for (const from of [at(4, 4), at(3, 4)]) {
    const beside = Array.from({ length: WAY_COUNT }, (_, way) => hexToward(from, way));
    assert.equal(new Set(beside.map((h) => `${h.row} ${h.col}`)).size, 6);
    beside.forEach((h, way) => {
      assert.equal(hexDistance(from, h), 1);
      const far = hexToward(from, way, 5);
      assert.equal(hexDistance(from, far), 5);
      assert.deepEqual([wayTo(from, h), wayTo(from, far)], [way, way]);
    });
  }
  assert.deepEqual(hexToward(at(4, 4), 0, 2), at(4, 6));
});

test('every map has terrain, which leaves the start, the places and the ways around it free', () => {
  for (let seed = 0; seed < 100; seed++) {
    const c = Campaign.start(shipped, ships, seed), { ark, flagship, places, terrain = [] } = c.state;
    for (const kind of shipped.terrain) assert.equal(terrain.filter((t) => t.kind === kind.id).length, kind.count, `${kind.id}, seed ${seed}`);
    const all = terrain.flatMap((t) => t.hexes), solid = terrain.filter((t) => c.terrainOf(t).blocks || c.terrainOf(t).leads).flatMap((t) => t.hexes);
    assert.equal(new Set(all.map((h) => `${h.row} ${h.col}`)).size, all.length, 'each on hexes of its own');
    for (const h of all) assert.ok(hexDistance(h, ark) > 2 && !sameHex(h, flagship) && h.row >= 0 && h.row < shipped.map.height && h.col >= 0 && h.col < shipped.map.width, `seed ${seed}`);
    solid.forEach((h, i) => assert.ok(!places.some((p) => sameHex(p, h)) && solid.slice(0, i).every((o) => hexDistance(o, h) > 1), `seed ${seed}`));
    for (const { hexes, kind } of terrain) assert.ok(kind === 'black-hole' ? hexDistance(hexes[0], hexes[1]) > 2 : hexes.every((h) => hexes.length === 1 || hexes.some((o) => hexDistance(o, h) === 1)), `${kind}, seed ${seed}`);
  }
  assert.deepEqual(Campaign.start(shipped, ships, 5).state.terrain, Campaign.start(shipped, ships, 5).state.terrain);
});

test('a star is in the way, and swings the ark on by two more hexes, once a turn', () => {
  const c = on([lies('star', at(4, 6))]);
  c.uncover(at(4, 6));
  assert.equal(c.canMove(at(4, 6)), false);
  assert.equal(info(c, at(4, 6)).title, 'Star');
  assert.equal(whyNot(c, at(4, 6)), '');
  assert.match(say(c.move(at(4, 5))), /^The ark swings round the star: 2 more hexes this turn\.$/);
  assert.equal(c.movesLeft, 3);
  assert.equal(c.canMove(at(4, 7)), true, 'round it, in three steps');
  assert.equal(c.move(at(3, 5)), true, 'beside it still');
  assert.equal(c.movesLeft, 2);
  c.endTurn();
  assert.equal(c.movesLeft, 2);
  assert.match(say(c.move(at(4, 5))), /swings/, 'again in another turn');
});

test('the way around a star can be too long for a turn', () => {
  const c = on([lies('star', at(4, 5)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  c.uncover(at(4, 6));
  assert.equal(c.canMove(at(4, 6)), false);
  assert.match(whyNot(c, at(4, 6)), /no way there/);
});

test('asteroid belts stop the ark, but not for good', () => {
  const c = on([lies('belt', at(4, 5), at(3, 4), at(5, 4), at(3, 5), at(5, 5))]);
  assert.equal(c.canMove(at(4, 6)), false, 'not through them');
  assert.equal(c.move(at(4, 5)), true);
  assert.equal(c.movesLeft, 0);
  assert.match(whyNot(c, at(4, 6)), /among the rocks/);
  c.endTurn();
  assert.equal(c.move(at(4, 7)), true);
});

test('a black hole takes the ark to the other one, and back', () => {
  const c = on([lies('black-hole', at(4, 5), at(1, 10))]), hole = at(4, 5);
  c.uncover(hole);
  assert.equal(c.isCharted(hole), false);
  assert.doesNotMatch(JSON.stringify(info(c, hole).facts), /Leads/);
  assert.match(say(c.move(hole)), /came out of another black hole/);
  assert.deepEqual([c.state.ark, c.state.from, c.movesLeft], [at(1, 10), at(4, 4), 1]);
  assert.ok(c.isSeen(at(1, 11)) && c.isCharted(hole) && c.isCharted(at(1, 10)));
  assert.equal(info(c, hole).facts[0][0], 'Leads to');
  const [back] = actionsAt(c, c.state.ark);
  assert.equal(back.label, 'Go back through');
  assert.match(say(back.run(c)), /came out/);
  assert.deepEqual([c.state.ark, c.movesLeft, c.exit], [hole, 0, null]);
  assert.equal(c.goThrough(), null);
});

test('a black hole ends a way: nothing goes on behind it', () => {
  const c = on([lies('black-hole', at(4, 5), at(1, 10)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  assert.equal(c.canMove(at(4, 6)), false);
});

test('in a nebula nobody sees the ark, and it sees one hex', () => {
  const c = on([lies('nebula', at(4, 5), at(4, 6))], [patrol(at(4, 8), at(4, 12))]);
  c.move(at(4, 6));
  assert.deepEqual([c.isSeen(at(4, 7)), c.isSeen(at(4, 8))], [true, false]);
  c.state.trail = null;
  c.state.alarm = shipped.patrols.huntFrom;
  c.endTurn();
  assert.equal(c.state.trail, null);
  assert.equal(c.state.battle, null);
  c.state.terrain = [];
  Object.assign(c.state.places[0], at(4, 8));
  c.endTurn();
  assert.deepEqual(c.state.trail, c.state.ark, 'seen without it');
});

test('lying low in a nebula for a whole turn lowers the alarm, and brings nothing in', () => {
  const c = on([lies('nebula', at(4, 4), at(4, 5))]);
  Object.assign(c.state, { alarm: 5, metal: 10, crew: 10 });
  assert.deepEqual(c.income, { metal: 0, crew: 0 });
  c.endTurn();
  assert.deepEqual([c.state.alarm, c.state.metal, c.state.crew], [4, 10, 10]);
  c.move(at(4, 5));
  assert.equal(c.income.metal, shipped.ark.eachTurn.metal);
  c.endTurn();
  assert.equal(c.state.alarm, 4 + shipped.alarm.eachTurn, 'not in a turn in which it moves');
  c.state.alarm = 0.3;
  c.endTurn();
  assert.equal(c.state.alarm, 0);
});

test('an ion storm drifts on, keeps patrols out and hides the ark, and comes in again on the other side', () => {
  const c = on([{ kind: 'storm', hexes: [at(4, 7), at(4, 8), at(3, 7), at(5, 7)], heading: -1 }], [patrol(at(4, 10), at(4, 6))]), [ship] = c.state.places;
  const storm = () => c.state.terrain![0].hexes;
  assert.ok(c.wayOf(ship).every((h) => !storm().some((o) => sameHex(o, h))), 'they go around it');
  assert.ok(c.wayOf(ship).length > 4);
  c.uncover(at(4, 7));
  assert.deepEqual(info(c, at(4, 7)).facts, [['Drifts', 'to the left']]);
  c.state.fleet = [];
  c.state.places = [];
  c.endTurn();
  assert.deepEqual(storm(), [at(4, 6), at(4, 7), at(3, 6), at(5, 6)]);
  for (let i = 0; i < 2; i++) c.endTurn();
  assert.ok(storm().some((h) => sameHex(h, c.state.ark)) && c.hidden);
  for (let i = 0; i < 6; i++) c.endTurn();
  assert.equal(Math.min(...storm().map((h) => h.col)), 12, 'its front is in sight on the right');
  const [a, b, up, down] = storm();
  assert.deepEqual([b.row - a.row, b.col - a.col, hexDistance(a, up), hexDistance(a, down)], [0, 1, 1, 1], 'in the same shape');
  assert.ok(storm().every((h) => h.row >= 0 && h.row < 9));
});

test('patrols go in at one gate and come out at the other, until the ark holds one', () => {
  const gate = (kind: string, h: Hex, held = false): Partial<Place> => ({ kind, name: kind, guards: [[]], held, ...h });
  const c = on([], [patrol(at(4, 11), at(4, 1)), gate('gate', at(4, 2)), gate('far-gate', at(4, 10))]), [ship, near, far] = c.state.places;
  const steps = c.wayOf(ship).length;
  assert.ok(steps <= 4, `${steps} steps through the gate`);
  c.state.ark = c.state.from = at(8, 0);
  for (let i = 0; i < steps; i++) c.endTurn();
  assert.ok(hexDistance(ship, at(4, 1)) <= 1, `it is at ${ship.row} ${ship.col}`);
  Object.assign(ship, at(4, 11), { goal: at(4, 1) });
  near.held = true;
  assert.ok(c.wayOf(ship).length >= 9, 'the long way');
  c.state.ark = at(4, 10);
  assert.equal(c.exit, null, 'the end that it doesn\'t hold');
  c.state.ark = at(4, 2);
  const [through] = actionsAt(c, c.state.ark);
  assert.equal(through.label, 'Go through the gate');
  assert.match(say(through.run(c)), /other gate/);
  assert.deepEqual([c.state.ark, c.movesLeft, far.visited], [at(4, 10), 1, true]);
});

test('battles beside a star or a black hole, in a belt or a storm are of their own kind', () => {
  const fight = (terrain: Terrain[]) => { const c = on(terrain, [{ ...patrol(at(4, 4), at(4, 4)) }]); c.act(0); return c.battle!; };
  const plain = fight([]);
  assert.equal(plain.setting, undefined);
  assert.equal(battleTheme(game, 'normal', 1), undefined);
  for (let seed = 1; seed < 9; seed++) {
    assert.equal(worldOf(game, { ...fight([lies('star', at(4, 5))]), seed }).theme.centralBody.kind, 'star');
    assert.equal(worldOf(game, { ...fight([lies('black-hole', at(3, 4), at(0, 0))]), seed }).theme.centralBody.kind, 'blackHole');
  }
  assert.equal(fight([lies('star', at(4, 5))]).hazards, 'high');
  const rocks = (b: typeof plain) => worldOf(game, b).asteroids.length;
  assert.ok(Math.abs(rocks(fight([lies('belt', at(4, 4))])) - 2 * rocks(plain)) <= 1, 'twice the rocks');
  const storm = fight([lies('storm', at(4, 4))]), regen = (b: typeof plain) => b.teamFleets.flat().map((s) => s.energy.regenPerSecond);
  assert.deepEqual(regen(storm), regen(plain).map((n) => n / 2), 'for both sides');
  assert.deepEqual(new World(game, plain.seats, { seed: plain.seed, hazardLevel: plain.hazards }).theme, worldOf(game, plain).theme, 'anywhere else as ever');
  assert.equal(fight([lies('belt', at(4, 5))]).setting, undefined, 'rocks beside it are no matter');
});

test('a battle in terrain without a body of that kind, as in a mod, is fought around another', () => {
  const planets = { ...game, variety: { ...game.variety, centralBodyTypes: game.variety.centralBodyTypes.filter((t) => !t.kind || t.kind === 'planet') } };
  assert.equal(battleTheme(planets, 'normal', 1, { body: 'star' })!.centralBody.kind, 'planet');
});

test('a probe uncovers a straight line up to what it runs into, and takes none of the ark\'s time', () => {
  const c = on([lies('nebula', at(4, 7)), lies('belt', at(6, 3))], [{ ...at(4, 9), name: 'Rime' }]), way = wayTo(c.state.ark, at(4, 9));
  assert.deepEqual(c.probeWay(way).length, 8, 'as far as anybody knows');
  assert.equal(say(c.sendProbe(way)), 'The probe hit something: Rime.');
  assert.deepEqual([5, 6, 7, 8, 9, 10].map((col) => c.isSeen(at(4, col))), [true, true, true, true, true, false]);
  assert.ok(c.isNoticed(c.state.places[0]) && !c.isKnown(c.state.places[0]), 'what is there to find stays hidden');
  assert.equal(c.probeWay(way).length, 5, 'now it is known');
  assert.deepEqual([c.movesLeft, c.probes.left], [2, 1]);
  assert.equal(say(c.sendProbe(wayTo(c.state.ark, at(6, 3)))), 'The probe hit something: Asteroid belt.');
  assert.equal(c.canProbe, false);
  assert.equal(c.sendProbe(way), null);
  assert.deepEqual(actionsAt(c, at(4, 5), true), []);
});

test('a probe that nothing stops flies off the map, and from the edge it goes nowhere', () => {
  const c = on([]);
  c.state.ark = at(4, 0);
  assert.equal(c.sendProbe(3), null);
  assert.equal(c.probes.left, 2);
  assert.equal(say(c.sendProbe(0)), 'The probe flew off the map, with nothing in its way.');
});

test('the ark builds a new probe every few turns, up to what it carries', () => {
  const c = on([]), { every } = shipped.probes, left: number[] = [];
  c.sendProbe(0);
  c.endTurn();
  c.sendProbe(1);
  for (let i = 0; i < 3 * every; i++) { c.endTurn(); left.push(c.probes.left); }
  assert.deepEqual(left.indexOf(1), every - 2, 'the first, counted from the turn when one was sent');
  assert.deepEqual(left.indexOf(2), 2 * every - 2);
  assert.equal(left.at(-1), 2);
});

test('terrain and probes are kept, nonsense in them is refused, and an older campaign goes on without terrain', () => {
  const c = Campaign.start(shipped, ships, 7), parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), shipped, ships);
  c.sendProbe(0);
  assert.deepEqual(parse({})!.state, c.state);
  const [first] = c.state.terrain!;
  for (const over of [{ terrain: [{ ...first, kind: 'gone' }] }, { terrain: [{ ...first, hexes: [] }] }, { terrain: [{ ...first, hexes: [{ row: 'x', col: 0 }] }] }, { terrain: [{ ...first, heading: 5 }] }, { terrain: 4 }, { probes: { left: -1, next: 1 } }, { probes: {} }, { charted: ['x'] }, { swung: 'x' }]) {
    assert.equal(parse(over), null, JSON.stringify(over));
  }
  const { terrain, probes, ...old } = c.state as CampaignState, kept = parseCampaign(JSON.stringify(old), shipped, ships)!;
  assert.deepEqual([kept.terrain, kept.probes.left, kept.hidden], [[], shipped.probes.carried, false]);
  assert.ok(kept.endTurn());
  assert.ok(hexesOf(shipped.map).every((h) => !kept.terrainAt(h).length));
});

test('terrain lies as far along the way to the flagship as the config says', () => {
  const where: [number, number] = [0.6, 0.8], rules = { ...shipped, terrain: shipped.terrain.map((t) => ({ ...t, where })) };
  for (let seed = 0; seed < 20; seed++) {
    const { ark, flagship, terrain = [] } = Campaign.start(rules, ships, seed).state;
    assert.ok(terrain.length);
    for (const h of terrain.flatMap((t) => t.hexes)) {
      const along = hexDistance(h, ark) / (hexDistance(h, ark) + hexDistance(h, flagship));
      assert.ok(along >= 0.6 && along <= 0.8, `seed ${seed}: ${along}`);
    }
  }
});

test('terrain that is not uncovered is not given away: the ark stops short of it when it gets there', () => {
  const c = on([lies('nebula', at(4, 4)), lies('star', at(4, 6)), lies('belt', at(3, 5)), lies('black-hole', at(5, 5), at(0, 0))]), near = (h: Hex) => hexDistance(h, at(4, 4)) <= 1;
  c.state.seen = hexesOf(c.rules.map).flatMap((h, i) => (near(h) && h.row === 4 ? [i] : []));
  assert.equal(c.canMove(at(4, 6)), true);
  assert.equal(whyNot(c, at(4, 6)), '');
  assert.equal(c.reach.size, hexesOf(c.rules.map).filter((h) => hexDistance(h, at(4, 4)) <= 2).length - 1, 'every hex in reach looks alike');
  assert.match(say(c.move(at(4, 6))), /^Something was in the ark's way: Star\. The ark swings/);
  assert.deepEqual([c.state.ark, c.state.moved, c.isSeen(at(4, 6)), c.canMove(at(4, 6))], [at(4, 5), 1, true, false]);
});

test('an unexplored star right beside the ark costs it nothing, and unexplored rocks on its way stop it', () => {
  const c = on([lies('star', at(4, 5)), lies('belt', at(4, 3), at(3, 3), at(5, 3), at(3, 2), at(5, 2))]);
  c.state.seen = [];
  assert.equal(say(c.move(at(4, 5))), 'Something was in the ark\'s way: Star.');
  assert.deepEqual([c.state.ark, c.state.moved], [at(4, 4), 0]);
  assert.equal(c.canMove(at(4, 2)), true);
  c.move(at(4, 2));
  assert.deepEqual([hexDistance(c.state.ark, at(4, 4)), c.movesLeft, c.isSeen(at(4, 3))], [1, 0, true]);
});

test('of two ways as short, the ark takes the explored one', () => {
  for (const [hole, h] of [[at(3, 3), at(2, 4)], [at(3, 4), at(2, 4)], [at(5, 3), at(6, 4)], [at(5, 4), at(6, 4)]]) {
    const c = on([lies('black-hole', hole, at(0, 12))]);
    c.state.seen = c.state.seen.filter((i) => !sameHex(hexesOf(c.rules.map)[i], hole));
    c.move(h);
    assert.deepEqual(c.state.ark, h);
  }
});

test('patrols that hunt the ark go up to a storm that is over where they last saw it', () => {
  const c = on([lies('storm', at(4, 9), ...Array.from({ length: WAY_COUNT }, (_, way) => hexToward(at(4, 9), way)))], [patrol(at(4, 2), at(4, 9))]), way = c.wayOf(c.state.places[0]);
  assert.equal(way.length, 5);
  assert.ok(!c.terrainAt(way.at(-1)!).length && c.terrainAt(at(4, 8)).length);
});

test('patrols neither fly into a storm nor pick a place in it to go to', () => {
  const storm = [at(4, 7), at(4, 8), at(3, 7), at(5, 7)], c = on([{ kind: 'storm', hexes: storm, heading: 1 }], [patrol(at(4, 9), at(4, 8))]), [ship] = c.state.places;
  assert.deepEqual(c.wayOf(ship), []);
  for (let seed = 0; seed < 60; seed++) {
    const one = Campaign.start({ ...shipped, raids: { ...shipped.raids, from: Infinity } }, ships, seed), inStorm = (h: Hex) => one.terrainAt(h).some((t) => t.keepsOut);
    one.state.fleet = [];
    for (let turn = 0; turn < 12; turn++) {
      for (const p of one.patrols) assert.ok(!p.goal || !inStorm(p.goal), `seed ${seed}, turn ${turn}`);
      const before = one.patrols.map((p) => ({ p, row: p.row, col: p.col })), storms = one.terrain.filter((t) => one.terrainOf(t).keepsOut).flatMap((t) => t.hexes);
      one.endTurn();
      for (const { p, ...was } of before) assert.ok(sameHex(p, was) || !storms.some((h) => sameHex(h, p)), `seed ${seed}, turn ${turn}`);
    }
  }
});

test('raiders fly through a storm, so that the warning of them stays', () => {
  const c = on([lies('storm', at(4, 9), ...Array.from({ length: WAY_COUNT }, (_, way) => hexToward(at(4, 9), way)))], [{ ...at(4, 6), held: true, visited: true }, { ...patrol(at(4, 9), at(4, 6)), raid: true }]), [place, raiders] = c.state.places;
  c.uncover(at(4, 9));
  assert.deepEqual([c.wayOf(raiders).length, c.raidersOf(place)], [3, [raiders]]);
});

test('patrols pass a hidden ark by, but it still has to defend the place it hides at', () => {
  const c = on([lies('nebula', at(4, 4))], [patrol(at(4, 5), at(4, 0))]), [ship] = c.state.places;
  assert.equal((c.endTurn() as { caught: boolean }).caught, false);
  assert.deepEqual([ship.row, ship.col], [4, 4]);
  c.endTurn();
  assert.deepEqual([c.state.battle, ship.col], [null, 3]);
  const held = on([lies('nebula', at(4, 4))], [{ ...at(4, 4), held: true, visited: true }, { ...patrol(at(4, 5), at(4, 4)), raid: true }]);
  assert.equal((held.endTurn() as { caught: boolean }).caught, true);
  const open = on([], [patrol(at(4, 5), at(4, 0))]);
  assert.equal((open.endTurn() as { caught: boolean }).caught, true, 'in the open it is caught');
});

test('a storm waits while the ark is caught, so that the battle is fought where it began', () => {
  const c = on([{ kind: 'storm', hexes: [at(4, 3)], heading: 1 }], [patrol(at(4, 5), at(4, 4))]);
  c.endTurn();
  assert.ok(c.caughtBy);
  assert.deepEqual([c.state.terrain![0].hexes, c.setting], [[at(4, 3)], {}]);
  assert.deepEqual(info(c, c.state.ark).facts, []);
});

test('a turn in which something happened is no turn of lying low', () => {
  const nebula = lies('nebula', at(4, 4)), low = shipped.terrain.find((t) => t.id === 'nebula')!.calms!;
  const caught = on([], [patrol(at(4, 5), at(4, 0))]);
  caught.endTurn();
  caught.state.terrain = [nebula];
  caught.settle([caught.state.fleet.map((s) => s.crew), [0]]);
  assert.equal(caught.calms, 0, 'it was caught');
  const next = parseCampaign(JSON.stringify(caught.state), caught.rules, ships)!;
  next.state.places = [];
  next.endTurn();
  assert.equal(next.calms, low, 'but the next turn is another');
  assert.equal(parseCampaign(JSON.stringify({ ...caught.state, busy: 'x' }), caught.rules, ships), null);
  const worked = on([nebula], [{ ...at(4, 4) }]);
  assert.equal(worked.calms, low);
  worked.act(0);
  assert.equal(worked.calms, 0, 'it has worked');
  worked.endTurn();
  assert.equal(worked.calms, low);
  // Quests: taking one on, and the choice at its end.
  const card = shipped.quests.list.find((q) => q.ship === undefined && q.steps.at(-1)!.choose)!, calls: CampaignPlace = { ...spot, options: [{ name: 'Answer', quest: true }] };
  const quest = on([nebula], [{ ...at(4, 4), quest: { id: card.id } } as Partial<Place>], { places: [calls, patrolKind].map((p) => ({ ...p, count: 0 })) });
  assert.ok(quest.act(0));
  assert.equal(quest.calms, 0, 'it took on a quest');
  const [q] = questsOf(quest);
  Object.assign(q, { step: card.steps.length - 1, at: at(4, 4) });
  delete quest.state.busy;
  assert.ok(actionsAt(quest, at(4, 4))[0].run(quest));
  assert.equal(quest.calms, 0, 'it chose how one ends');
  const loan = shipped.quests.list.find((one) => one.steps.some((s) => s.lend))!, lent = on([nebula]);
  lent.state.quests = [{ id: loan.id, step: loan.steps.findIndex((s) => s.lend), at: at(4, 4), until: 9 }];
  assert.ok(lend(lent, lent.state.quests[0], lent.state.fleet[0].id));
  assert.equal(lent.calms, 0, 'it lent a ship');
});

test('a storm always comes in again whole, in the same shape, and the same after a reload', () => {
  const kind = shipped.terrain.find((t) => t.id === 'storm')!, { map } = shipped, shape = (hexes: Hex[]) => hexes.flatMap((a) => hexes.map((b) => hexDistance(a, b)));
  const tops = new Set<number>();
  for (let seed = 0; seed < 200; seed++) for (const top of [2, 3]) {
    const old: Terrain = { kind: 'storm', hexes: [at(top, 12), at(top + 1, 12), at(top + 1, 11), at(top + 2, 12)], heading: 1 }, { hexes } = drifted({ ...old, hexes: old.hexes.map((h) => ({ ...h, col: h.col + 1 })) }, kind, map, makeRng(seed));
    assert.ok(hexes.every((h) => h.row >= 0 && h.row < map.height), `seed ${seed}: ${JSON.stringify(hexes)}`);
    assert.deepEqual(shape(hexes), shape(old.hexes));
    tops.add(hexes[0].row);
  }
  assert.deepEqual([...tops].sort(), [0, 1, 2, 3, 4, 5, 6], 'in any row it fits in');
  const c = on([{ kind: 'storm', hexes: [at(4, 12)], heading: 1 }]), again = parseCampaign(JSON.stringify(c.state), c.rules, ships)!;
  c.endTurn();
  again.endTurn();
  assert.deepEqual(again.state.terrain, c.state.terrain);
  const ways = new Set(Array.from({ length: 20 }, (_, seed) => Campaign.start(shipped, ships, seed).state.terrain!.find((t) => t.heading)!.heading));
  assert.equal(ways.size, 2, 'some go left and some right');
});

test('what blocks or leads elsewhere never drifts, whatever a mod says', () => {
  const rules = { ...shipped, terrain: shipped.terrain.map((t) => ({ ...t, drifts: 1 })) }, c = Campaign.start(rules, ships, 1), hole = shipped.terrain.find((t) => t.leads)!;
  assert.ok(c.terrain.every((t) => !t.heading || !(c.terrainOf(t).blocks || c.terrainOf(t).leads)));
  const t: Terrain = { kind: hole.id, hexes: [at(1, 12), at(4, 4)], heading: 1 };
  assert.equal(drifted(t, { ...hole, drifts: 1 }, shipped.map, makeRng(1)), t);
});

test('a hex beside the map is never uncovered', () => {
  const c = on([]);
  c.state.seen = hexesOf(c.rules.map).map((_, i) => i);
  assert.deepEqual([at(3, -1), at(3, 13), at(3, 0)].map((h) => c.isSeen(h)), [false, false, true]);
});

test('at the edge of the map a probe goes on the nearest way that there is', () => {
  const c = on([]);
  c.state.ark = at(4, 0);
  assert.equal(c.probeWay(4).length, 0);
  const [send] = actionsAt(c, at(0, 0), true);
  assert.match(say(send.run(c)), /flew off the map/);
  assert.equal(c.probes.left, 1);
  assert.ok(c.isSeen(at(0, 2)), 'up and to the right');
});

test('a probe is stopped by the flagship, a star and a place, and the way that is shown ends at what the map shows', () => {
  const c = on([lies('star', at(4, 0))], [{ ...at(7, 2), name: 'Rime' }]);
  c.state.flagship = at(4, 9);
  assert.equal(c.probeWay(0).length, 5, 'the flagship is always on the map');
  assert.equal(say(c.sendProbe(0)), 'The probe hit something: the flagship.');
  assert.equal(say(c.sendProbe(3)), 'The probe hit something: Star.');
  assert.equal(c.probeWay(2).length, 4);
  c.state.noticed = [0];
  assert.deepEqual(c.probeWay(2).at(-1), at(7, 2), 'a ? is on it too');
});

test('the way of a patrol through a gate is shown only once both gates are found', () => {
  const gate = (kind: string, h: Hex): Partial<Place> => ({ kind, name: kind, guards: [[]], ...h });
  const c = on([], [patrol(at(4, 12), at(4, 1)), gate('gate', at(4, 2)), gate('far-gate', at(4, 10))]), [ship] = c.state.places, way = c.wayOf(ship);
  assert.ok(way.some((h, i) => i && hexDistance(h, way[i - 1]) > 1));
  c.state.noticed = [1];
  assert.ok(c.wayShown(ship).length < way.length && c.wayShown(ship).every((h) => h.col > 8));
  c.state.noticed = [1, 2];
  assert.deepEqual(c.wayShown(ship), way);
});

test('the panel says what terrain does wherever there may be a battle', () => {
  const names = (c: Campaign, h: Hex) => info(c, h).facts.map(([what]) => what);
  const c = on([lies('nebula', at(4, 5)), { kind: 'storm', hexes: [at(4, 5), at(4, 6), at(0, 12)], heading: -1 }], [{ ...at(4, 6), held: true, visited: true }]);
  assert.deepEqual(names(c, at(4, 5)), ['Drifts', 'Ion storm'], 'of the second kind there too');
  assert.deepEqual(names(c, at(4, 6)), ['Ion storm', 'Drifts'], 'a place');
  assert.ok(!names(c, at(0, 12)).includes('Ion storm'), 'not before it is uncovered');
  c.uncover(at(0, 12));
  assert.ok(names(c, at(0, 12)).includes('Ion storm'), 'the flagship');
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.fight))!, step = card.steps.findIndex((s) => s.fight);
  c.state.quests = [{ id: card.id, step, at: at(4, 5), until: 9, guards: [], ship: 'iron_swarm' }];
  assert.ok(names(c, at(4, 5)).includes('Ion storm'), 'a quest');
  const caught = on([lies('belt', at(4, 4))], [patrol(at(4, 5), at(4, 4))]);
  caught.endTurn();
  assert.deepEqual([info(caught, at(4, 4)).title, ...names(caught, at(4, 4))], ['Caught!', 'Asteroid belt']);
  const call = on([lies('belt', at(4, 4))], [{ ...at(4, 4), visited: true, quest: { id: card.id, ship: 'iron_swarm' } } as Partial<Place>]);
  assert.deepEqual(names(call, at(4, 4)), ['Time', 'Asteroid belt'], 'a call for help');
});

test('a battle in terrain goes by the hazard level like any other', () => {
  const rocks = (level: 'low' | 'high') => battleTheme(game, level, 3, { asteroids: 2 })!.asteroidCount;
  assert.ok(rocks('high') > rocks('low'));
});

test('a black hole that was unexplored is uncovered by going in', () => {
  const c = on([lies('black-hole', at(4, 6), at(1, 10))]);
  c.state.seen = [];
  c.move(at(4, 6));
  assert.ok(c.isSeen(at(4, 6)) && c.isCharted(at(4, 6)));
});
