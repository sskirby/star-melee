// What lies between the places of the campaign's map (src/campaign/terrain.ts), what it does to the ark and to the Dominion's ships, and probes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type CampaignState, type Place } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { patrolThatCaught } from '../../../src/campaign/campaign-fight.ts';
import { raidersOf, wayOf, wayShown } from '../../../src/campaign/dominion.ts';
import { whyNot } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, hexToward, sameHex, WAY_COUNT, wayTo, type Hex } from '../../../src/maths/hex.ts';
import { drifted, type Terrain } from '../../../src/campaign/terrain.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { lend, questsOf } from '../../../src/campaign/quests.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { endFight } from './fight-result.set-up.ts';
import { coverUp, reload } from './state.set-up.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import type { CampaignPlace } from '../../../src/config/campaign-types.ts';
import { fightTheme } from '../../../src/fight-setup/fight-setting.ts';
import { told, infoAt } from './words.set-up.ts';
import { shippedMaps } from './campaign.set-up.ts';
import {
  canMove,
  exitHere,
  goThrough,
  isCharted,
  moveArk,
  movesLeft,
  waysInReach,
} from '../../../src/campaign/ark-moves.ts';
import { canProbe, probeWay, probesAboard, sendProbe } from '../../../src/campaign/probes.ts';
import { actionsAt } from '../../../src/campaign/map-actions.ts';

const loaded = loadConfig(readJson),
  { game, ships } = loaded,
  shipped = campaignRules(loaded);
const at = (row: number, col: number): Hex => ({ row, col });
const patrolKind = shipped.places.find((p) => p.id === 'patrol')!,
  gates = shipped.places.filter((p) => p.gate);
const spot: CampaignPlace = {
  id: 'spot',
  look: 'wrecks',
  names: ['Spot'],
  description: '',
  count: 0,
  where: [0, 1],
  options: [{ name: 'Search', gives: { metal: 7 } }],
  alarm: 0,
};

/** A campaign on an empty map, with the ark in the middle of it, this terrain and these places. */
function on(terrain: Terrain[], places: Partial<Place>[] = [], over: Partial<CampaignRules> = {}): Campaign {
  const rules = {
    ...shipped,
    dominion: ['iron_swarm'],
    terrain: shipped.terrain.map((t) => ({ ...t, count: 0 })),
    places: [spot, patrolKind, ...gates].map((p) => ({ ...p, count: 0 })),
    ...over,
  };
  const c = Campaign.start(rules, ships, 1);
  Object.assign(c.state, {
    ark: at(4, 4),
    from: at(4, 4),
    flagship: at(0, 12),
    terrain,
    places: places.map((p) => ({ kind: 'spot', name: 'Spot', guards: [[]], ours: false, ...at(0, 0), ...p })),
  });
  uncoverOnly(c, (h) => hexDistance(h, at(4, 4)) <= shipped.ark.sight);
  return c;
}
/** The ark has seen these hexes, and no others. */
function uncoverOnly(c: Campaign, which: (h: Hex) => boolean): void {
  c.state.seen = hexesOf(c.rules.map).flatMap((h, i) => (which(h) ? [i] : []));
}
const lies = (kind: string, ...hexes: Hex[]): Terrain => ({ kind, hexes });
const patrol = (h: Hex, goal: Hex): Partial<Place> => ({
  kind: 'patrol',
  name: 'Patrol',
  guards: [['iron_swarm']],
  ...h,
  goal,
});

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

test('every map has as much terrain of each kind as the campaign says', () => {
  shippedMaps().forEach((c, seed) => {
    for (const kind of shipped.terrain)
      assert.equal(
        (c.state.terrain ?? []).filter((t) => t.kind === kind.id).length,
        kind.count,
        `${kind.id}, seed ${seed}`,
      );
  });
});

test('terrain stays on the map, clear of other terrain, of the start and of the flagship', () => {
  shippedMaps().forEach((c, seed) => {
    const { ark, flagship, terrain = [] } = c.state,
      all = terrain.flatMap((t) => t.hexes);
    assert.ok(all.length, `seed ${seed}`);
    assert.equal(new Set(all.map((h) => `${h.row} ${h.col}`)).size, all.length, 'each on hexes of its own');
    for (const h of all)
      assert.ok(
        hexDistance(h, ark) > 2 &&
          !sameHex(h, flagship) &&
          h.row >= 0 &&
          h.row < shipped.map.height &&
          h.col >= 0 &&
          h.col < shipped.map.width,
        `seed ${seed}`,
      );
  });
});

test('terrain that is in the way leaves the places and the ways around it free', () => {
  shippedMaps().forEach((c, seed) => {
    const { places, terrain = [] } = c.state,
      solid = terrain.filter((t) => c.terrainOf(t).blocks || c.terrainOf(t).leads).flatMap((t) => t.hexes);
    assert.ok(solid.length, `seed ${seed}`);
    solid.forEach((h, i) =>
      assert.ok(
        !places.some((p) => sameHex(p, h)) && solid.slice(0, i).every((o) => hexDistance(o, h) > 1),
        `seed ${seed}`,
      ),
    );
  });
});

test('the two black holes of a map lie apart, and other terrain lies in one patch', () => {
  shippedMaps().forEach((c, seed) => {
    for (const { hexes, kind } of c.state.terrain ?? [])
      assert.ok(
        kind === 'black-hole'
          ? hexDistance(hexes[0], hexes[1]) > 2
          : hexes.every((h) => hexes.length === 1 || hexes.some((o) => hexDistance(o, h) === 1)),
        `${kind}, seed ${seed}`,
      );
  });
});

test('the same seed gives the same terrain', () => {
  assert.deepEqual(Campaign.start(shipped, ships, 5).state.terrain, Campaign.start(shipped, ships, 5).state.terrain);
});

/** A star two hexes ahead of the ark, uncovered. */
function starAhead(): Campaign {
  const c = on([lies('star', at(4, 6))]);
  c.uncover(at(4, 6));
  return c;
}
/** The ark has moved up to it, and swung round. */
function swung(): Campaign {
  const c = starAhead();
  moveArk(c, at(4, 5));
  return c;
}

test('a star is in the way of the ark', () => {
  const c = starAhead();
  assert.equal(canMove(c, at(4, 6)), false);
  assert.equal(infoAt(c, at(4, 6)).title, 'Star');
  assert.equal(whyNot(c, at(4, 6)), '');
});

test('beside a star the ark swings round it, with 2 more hexes this turn', () => {
  const c = starAhead();
  assert.equal(told(moveArk(c, at(4, 5))), 'The ark swings round the star: 2 more hexes this turn.');
  assert.equal(movesLeft(c), 3);
});

test('with the extra hexes of a star the ark gets round it', () => {
  assert.equal(canMove(swung(), at(4, 7)), true, 'round it, in three steps');
});

test('a star swings the ark on only once a turn', () => {
  const c = swung();
  assert.equal(moveArk(c, at(3, 5)), true, 'beside it still');
  assert.equal(movesLeft(c), 2);
});

test('a star swings the ark on again in another turn', () => {
  const c = swung();
  moveArk(c, at(3, 5));
  c.endTurn();
  assert.equal(movesLeft(c), 2);
  assert.match(told(moveArk(c, at(4, 5))), /swings/);
});

test('the way around a star can be too long for a turn', () => {
  const c = on([lies('star', at(4, 5)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  c.uncover(at(4, 6));
  assert.equal(canMove(c, at(4, 6)), false);
  assert.match(whyNot(c, at(4, 6)), /no way there/);
});

test('asteroid belts stop the ark, but not for good', () => {
  const c = on([lies('belt', at(4, 5), at(3, 4), at(5, 4), at(3, 5), at(5, 5))]);
  assert.equal(canMove(c, at(4, 6)), false, 'not through them');
  assert.equal(moveArk(c, at(4, 5)), true);
  assert.equal(movesLeft(c), 0);
  assert.match(whyNot(c, at(4, 6)), /among the rocks/);
  c.endTurn();
  assert.equal(moveArk(c, at(4, 7)), true);
});

const HOLE = at(4, 5),
  OTHER_HOLE = at(1, 10);
/** A black hole beside the ark, uncovered. */
function holeAhead(): Campaign {
  const c = on([lies('black-hole', HOLE, OTHER_HOLE)]);
  c.uncover(HOLE);
  return c;
}
/** The ark has been through it. */
function beenThrough(): Campaign {
  const c = holeAhead();
  moveArk(c, HOLE);
  return c;
}

test('where a black hole leads is not known before the ark has been through', () => {
  const c = holeAhead();
  assert.equal(isCharted(c, HOLE), false);
  assert.doesNotMatch(JSON.stringify(infoAt(c, HOLE).facts), /Leads/);
});

test('a black hole takes the ark to the other one', () => {
  const c = holeAhead(),
    says = told(moveArk(c, HOLE));
  assert.ok(says.includes('came out of another black hole'), says);
  assert.deepEqual([c.state.ark, c.state.from, movesLeft(c)], [OTHER_HOLE, at(4, 4), 1]);
});

test('after a trip through a black hole, both are charted', () => {
  const c = beenThrough();
  assert.ok(c.isSeen(at(1, 11)) && isCharted(c, HOLE) && isCharted(c, OTHER_HOLE));
  assert.equal(infoAt(c, HOLE).facts[0][0], 'Leads to');
});

test('the ark can go back through a black hole', () => {
  const c = beenThrough(),
    [back] = actionsAt(c, c.state.ark);
  assert.equal(back.label, 'Go back through');
  assert.match(told(back.run(c)), /came out/);
  assert.deepEqual([c.state.ark, movesLeft(c), exitHere(c)], [HOLE, 0, null]);
  assert.equal(goThrough(c), null);
});

test('a black hole ends a way: nothing goes on behind it', () => {
  const c = on([lies('black-hole', at(4, 5), at(1, 10)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  assert.equal(canMove(c, at(4, 6)), false);
});

/** The ark has moved into a nebula, with a patrol further on. */
function inNebula(): Campaign {
  const c = on([lies('nebula', at(4, 5), at(4, 6))], [patrol(at(4, 8), at(4, 12))]);
  moveArk(c, at(4, 6));
  return c;
}

test('in a nebula the ark sees one hex', () => {
  const c = inNebula();
  assert.deepEqual([c.isSeen(at(4, 7)), c.isSeen(at(4, 8))], [true, false]);
});

test('in a nebula nobody sees the ark', () => {
  const c = inNebula();
  c.state.trail = null;
  c.state.alarm = shipped.patrols.huntFrom;
  c.endTurn();
  assert.equal(c.state.trail, null);
  assert.equal(c.state.fight, null);
  c.state.terrain = [];
  Object.assign(c.state.places[0], at(4, 8));
  c.endTurn();
  assert.deepEqual(c.state.trail, c.state.ark, 'seen without it');
});

/** The ark is in a nebula, with the alarm up. */
function lyingLow(): Campaign {
  const c = on([lies('nebula', at(4, 4), at(4, 5))]);
  Object.assign(c.state, { alarm: 5, metal: 10, crew: 10 });
  return c;
}

test('lying low in a nebula for a whole turn lowers the alarm', () => {
  const c = lyingLow();
  c.endTurn();
  assert.equal(c.state.alarm, 4);
});

test('lying low in a nebula brings nothing in', () => {
  const c = lyingLow();
  assert.deepEqual(c.income, { metal: 0, crew: 0 });
  c.endTurn();
  assert.deepEqual([c.state.metal, c.state.crew], [10, 10]);
});

test('a turn in which the ark moves within a nebula is no turn of lying low', () => {
  const c = lyingLow();
  c.endTurn();
  moveArk(c, at(4, 5));
  assert.equal(c.income.metal, shipped.ark.eachTurn.metal);
  c.endTurn();
  assert.equal(c.state.alarm, 4 + shipped.alarm.eachTurn, 'not in a turn in which it moves');
});

test('lying low never takes the alarm below nothing', () => {
  const c = lyingLow();
  c.state.alarm = 0.3;
  c.endTurn();
  assert.equal(c.state.alarm, 0);
});

/** A storm that drifts to the left, with a patrol on the other side of it from where the patrol is going. */
function stormInTheWay() {
  const c = on(
      [{ kind: 'storm', hexes: [at(4, 7), at(4, 8), at(3, 7), at(5, 7)], heading: -1 }],
      [patrol(at(4, 10), at(4, 6))],
    ),
    [ship] = c.state.places;
  return { c, ship, storm: () => c.state.terrain![0].hexes };
}
/** With no patrol and no ships about, the storm has drifted for so many turns. */
function drifting(turns: number) {
  const all = stormInTheWay(),
    { c } = all;
  c.state.fleet = [];
  c.state.places = [];
  for (let i = 0; i < turns; i++) c.endTurn();
  return all;
}

test('patrols go around an ion storm', () => {
  const { c, ship, storm } = stormInTheWay();
  assert.ok(
    wayOf(c, ship).every((h) => !storm().some((o) => sameHex(o, h))),
    'they go around it',
  );
  assert.ok(wayOf(c, ship).length > 4);
});

test('the panel says which way an ion storm drifts', () => {
  const { c } = stormInTheWay();
  c.uncover(at(4, 7));
  assert.deepEqual(infoAt(c, at(4, 7)).facts, [['Drifts', 'to the left']]);
});

test('an ion storm drifts on by a hex each turn', () => {
  assert.deepEqual(drifting(1).storm(), [at(4, 6), at(4, 7), at(3, 6), at(5, 6)]);
});

test('an ion storm hides the ark', () => {
  const { c, storm } = drifting(3);
  assert.ok(storm().some((h) => sameHex(h, c.state.ark)) && c.hidden);
});

test('a storm that has left the map comes in again on the other side, in the same shape', () => {
  const { storm } = drifting(9);
  assert.equal(Math.min(...storm().map((h) => h.col)), 12, 'its front is in sight on the right');
  const [a, b, up, down] = storm();
  assert.deepEqual(
    [b.row - a.row, b.col - a.col, hexDistance(a, up), hexDistance(a, down)],
    [0, 1, 1, 1],
    'in the same shape',
  );
  assert.ok(storm().every((h) => h.row >= 0 && h.row < 9));
});

/** A gate at each end of a row, and a patrol at one end that is going to the other. */
function gated() {
  const gate = (kind: string, h: Hex, ours = false): Partial<Place> => ({ kind, name: kind, guards: [[]], ours, ...h });
  const c = on([], [patrol(at(4, 11), at(4, 1)), gate('gate', at(4, 2)), gate('far-gate', at(4, 10))]),
    [ship, near, far] = c.state.places;
  return { c, ship, near, far };
}

test('patrols go in at one gate and come out at the other', () => {
  const { c, ship } = gated(),
    steps = wayOf(c, ship).length;
  assert.ok(steps <= 4, `${steps} steps through the gate`);
  c.state.ark = c.state.from = at(8, 0);
  for (let i = 0; i < steps; i++) c.endTurn();
  assert.ok(hexDistance(ship, at(4, 1)) <= 1, `it is at ${ship.row} ${ship.col}`);
});

test("patrols can't use a gate that the ark holds", () => {
  const { c, ship, near } = gated();
  near.ours = true;
  assert.ok(wayOf(c, ship).length >= 9, 'the long way');
});

test("the ark can't go through from the gate that it doesn't hold", () => {
  const { c, near } = gated();
  near.ours = true;
  c.state.ark = at(4, 10);
  assert.equal(exitHere(c), null);
});

test('from the gate that it holds, the ark goes through to the other', () => {
  const { c, near, far } = gated();
  near.ours = true;
  c.state.ark = at(4, 2);
  const [through] = actionsAt(c, c.state.ark);
  assert.equal(through.label, 'Go through the gate');
  assert.match(told(through.run(c)), /other gate/);
  assert.deepEqual([c.state.ark, movesLeft(c), far.visited], [at(4, 10), 1, true]);
});

/** The fight with a patrol that the ark fights in the middle of the map, with this terrain. */
const fight = (terrain: Terrain[]) => {
  const c = on(terrain, [{ ...patrol(at(4, 4), at(4, 4)) }]);
  c.act(0);
  return c.fight!;
};
type PatrolFight = ReturnType<typeof fight>;
const rocks = (b: PatrolFight) => worldOf(game, b).asteroids.length;
const regen = (b: PatrolFight) => b.teamFleets.flat().map((s) => s.energy.regenPerSecond);

test('a fight on open ground is of no special kind', () => {
  const plain = fight([]);
  assert.equal(plain.setting, undefined);
  assert.equal(fightTheme(game, 'normal', 1), undefined);
  assert.deepEqual(
    new Fight(game, plain.seats, { seed: plain.seed, hazardLevel: plain.hazards }).theme,
    worldOf(game, plain).theme,
    'anywhere else as ever',
  );
});

test('a fight beside a star or a black hole is fought round one', () => {
  for (let seed = 1; seed < 9; seed++) {
    assert.equal(worldOf(game, { ...fight([lies('star', at(4, 5))]), seed }).theme.centralBody.kind, 'star');
    assert.equal(
      worldOf(game, { ...fight([lies('black-hole', at(3, 4), at(0, 0))]), seed }).theme.centralBody.kind,
      'blackHole',
    );
  }
});

test('a fight beside a star has many hazards', () => {
  assert.equal(fight([lies('star', at(4, 5))]).hazards, 'high');
});

test('a fight in an asteroid belt has twice the rocks', () => {
  assert.ok(Math.abs(rocks(fight([lies('belt', at(4, 4))])) - 2 * rocks(fight([]))) <= 1);
});

test('rocks beside a fight are no matter', () => {
  assert.equal(fight([lies('belt', at(4, 5))]).setting, undefined);
});

test('in an ion storm the ships of both sides get energy half as fast', () => {
  assert.deepEqual(
    regen(fight([lies('storm', at(4, 4))])),
    regen(fight([])).map((n) => n / 2),
  );
});

test('a fight in terrain without a body of that kind, as in a mod, is fought around another', () => {
  const planets = {
    ...game,
    variety: {
      ...game.variety,
      centralBodyTypes: game.variety.centralBodyTypes.filter((t) => !t.kind || t.kind === 'planet'),
    },
  };
  assert.equal(fightTheme(planets, 'normal', 1, { body: 'star' })!.centralBody.kind, 'planet');
});

/** A nebula and a place beyond it on one way, and an asteroid belt on another. */
function probing() {
  const c = on([lies('nebula', at(4, 7)), lies('belt', at(6, 3))], [{ ...at(4, 9), name: 'Rime' }]);
  return { c, way: wayTo(c.state.ark, at(4, 9)) };
}
/** A probe has been sent towards the place. */
function probed() {
  const all = probing();
  sendProbe(all.c, all.way);
  return all;
}

test('a probe may go all the way while nothing is known to be there', () => {
  const { c, way } = probing();
  assert.deepEqual(probeWay(c, way).length, 8);
});

test('a probe uncovers a straight line up to what it runs into', () => {
  const { c, way } = probing();
  assert.equal(told(sendProbe(c, way)), 'The probe hit something: Rime.');
  assert.deepEqual(
    [5, 6, 7, 8, 9, 10].map((col) => c.isSeen(at(4, col))),
    [true, true, true, true, true, false],
  );
});

test('a probe does not say what there is to find', () => {
  const { c } = probed();
  assert.ok(c.isNoticed(c.state.places[0]) && !c.isKnown(c.state.places[0]));
});

test('once a probe has run into something, the way ends there', () => {
  const { c, way } = probed();
  assert.equal(probeWay(c, way).length, 5);
});

test("a probe takes none of the ark's time", () => {
  const { c } = probed();
  assert.deepEqual([movesLeft(c), probesAboard(c).left], [2, 1]);
});

test("once the ark's probes are gone, none can be sent", () => {
  const { c, way } = probed();
  assert.equal(told(sendProbe(c, wayTo(c.state.ark, at(6, 3)))), 'The probe hit something: Asteroid belt.');
  assert.equal(canProbe(c), false);
  assert.equal(sendProbe(c, way), null);
  assert.deepEqual(actionsAt(c, at(4, 5), { probing: true }), []);
});

/** The ark is at the left edge of an empty map. */
function atLeftEdge() {
  const c = on([]);
  c.state.ark = at(4, 0);
  return c;
}

test('from the edge of the map a probe goes nowhere beyond it, and none is used up', () => {
  const c = atLeftEdge();
  assert.equal(sendProbe(c, 3), null);
  assert.equal(probesAboard(c).left, 2);
});

test('a probe that nothing stops flies off the map', () => {
  assert.equal(told(sendProbe(atLeftEdge(), 0)), 'The probe flew off the map, with nothing in its way.');
});

test('the ark builds a new probe every few turns, up to what it carries', () => {
  const c = on([]),
    { every } = shipped.probes,
    left: number[] = [];
  sendProbe(c, 0);
  c.endTurn();
  sendProbe(c, 1);
  for (let i = 0; i < 3 * every; i++) {
    c.endTurn();
    left.push(probesAboard(c).left);
  }
  assert.deepEqual(left.indexOf(1), every - 2, 'the first, counted from the turn when one was sent');
  assert.deepEqual(left.indexOf(2), 2 * every - 2);
  assert.equal(left.at(-1), 2);
});

/** A shipped campaign that has sent a probe. */
function probeSent(): Campaign {
  const c = Campaign.start(shipped, ships, 7);
  sendProbe(c, 0);
  return c;
}

test('terrain and probes are kept', () => {
  const c = probeSent();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('a kept campaign with nonsense in its terrain or probes is refused', () => {
  const c = probeSent(),
    [first] = c.state.terrain!;
  for (const over of [
    { terrain: [{ ...first, kind: 'gone' }] },
    { terrain: [{ ...first, hexes: [] }] },
    { terrain: [{ ...first, hexes: [{ row: 'x', col: 0 }] }] },
    { terrain: [{ ...first, heading: 5 }] },
    { terrain: 4 },
    { probes: { left: -1, next: 1 } },
    { probes: {} },
    { charted: ['x'] },
    { swung: 'x' },
  ]) {
    assert.equal(reload(c, over), null, JSON.stringify(over));
  }
});

test('a campaign from before there was terrain goes on without it', () => {
  const c = probeSent(),
    { terrain, probes, ...old } = c.state as CampaignState,
    kept = parseCampaign(JSON.stringify(old), shipped, ships)!;
  assert.deepEqual([kept.terrain, probesAboard(kept).left, kept.hidden], [[], shipped.probes.carried, false]);
  assert.ok(kept.endTurn());
  assert.ok(hexesOf(shipped.map).every((h) => !kept.terrainAt(h).length));
});

test('terrain lies as far along the way to the flagship as the config says', () => {
  const where: [number, number] = [0.6, 0.8],
    rules = { ...shipped, terrain: shipped.terrain.map((t) => ({ ...t, where })) };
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
  const c = on([
      lies('nebula', at(4, 4)),
      lies('star', at(4, 6)),
      lies('belt', at(3, 5)),
      lies('black-hole', at(5, 5), at(0, 0)),
    ]),
    near = (h: Hex) => hexDistance(h, at(4, 4)) <= 1;
  uncoverOnly(c, (h) => near(h) && h.row === 4);
  assert.equal(canMove(c, at(4, 6)), true);
  assert.equal(whyNot(c, at(4, 6)), '');
  assert.equal(
    waysInReach(c).size,
    hexesOf(c.rules.map).filter((h) => hexDistance(h, at(4, 4)) <= 2).length - 1,
    'every hex in reach looks alike',
  );
  const says = told(moveArk(c, at(4, 6)));
  assert.ok(says.startsWith("Something was in the ark's way: Star. The ark swings"), says);
  assert.deepEqual([c.state.ark, c.state.moved, c.isSeen(at(4, 6)), canMove(c, at(4, 6))], [at(4, 5), 1, true, false]);
});

/** Nothing is uncovered: a star is right beside the ark, and an asteroid belt lies across its way to the other side. */
function unexplored() {
  const c = on([lies('star', at(4, 5)), lies('belt', at(4, 3), at(3, 3), at(5, 3), at(3, 2), at(5, 2))]);
  c.state.seen = [];
  return c;
}

test('an unexplored star right beside the ark costs it nothing', () => {
  const c = unexplored();
  assert.equal(told(moveArk(c, at(4, 5))), "Something was in the ark's way: Star.");
  assert.deepEqual([c.state.ark, c.state.moved], [at(4, 4), 0]);
});

test("unexplored rocks on the ark's way stop it", () => {
  const c = unexplored();
  assert.equal(canMove(c, at(4, 2)), true);
  moveArk(c, at(4, 2));
  assert.deepEqual([hexDistance(c.state.ark, at(4, 4)), movesLeft(c), c.isSeen(at(4, 3))], [1, 0, true]);
});

test('of two ways as short, the ark takes the explored one', () => {
  for (const [hole, h] of [
    [at(3, 3), at(2, 4)],
    [at(3, 4), at(2, 4)],
    [at(5, 3), at(6, 4)],
    [at(5, 4), at(6, 4)],
  ]) {
    const c = on([lies('black-hole', hole, at(0, 12))]);
    coverUp(c, hole);
    moveArk(c, h);
    assert.deepEqual(c.state.ark, h);
  }
});

/** An ion storm on a hex and all round it. */
const stormRound = (h: Hex): Terrain =>
  lies('storm', h, ...Array.from({ length: WAY_COUNT }, (_, way) => hexToward(h, way)));

test('patrols that hunt the ark go up to a storm that is over where they last saw it', () => {
  const c = on([stormRound(at(4, 9))], [patrol(at(4, 2), at(4, 9))]),
    way = wayOf(c, c.state.places[0]);
  assert.equal(way.length, 5);
  assert.ok(!c.terrainAt(way.at(-1)!).length && c.terrainAt(at(4, 8)).length);
});

/**
 * Twelve turns of the shipped campaign with this seed, without raids or a fleet. Fails if a patrol picks a place in a storm
 * to go to, or moves into one.
 */
function watchPatrols(seed: number): void {
  const c = Campaign.start({ ...shipped, raids: { ...shipped.raids, from: Infinity } }, ships, seed),
    inStorm = (h: Hex) => c.terrainAt(h).some((t) => t.keepsOut);
  c.state.fleet = [];
  for (let turn = 0; turn < 12; turn++) {
    for (const p of c.patrols) assert.ok(!p.goal || !inStorm(p.goal), `seed ${seed}, turn ${turn}`);
    const before = c.patrols.map((p) => ({ p, row: p.row, col: p.col })),
      storms = c.terrain.filter((t) => c.terrainOf(t).keepsOut).flatMap((t) => t.hexes);
    c.endTurn();
    for (const { p, ...was } of before)
      assert.ok(sameHex(p, was) || !storms.some((h) => sameHex(h, p)), `seed ${seed}, turn ${turn}`);
  }
}

test('patrols neither fly into a storm nor pick a place in it to go to', () => {
  const storm = [at(4, 7), at(4, 8), at(3, 7), at(5, 7)],
    c = on([{ kind: 'storm', hexes: storm, heading: 1 }], [patrol(at(4, 9), at(4, 8))]),
    [ship] = c.state.places;
  assert.deepEqual(wayOf(c, ship), []);
  for (let seed = 0; seed < 60; seed++) watchPatrols(seed);
});

test('raiders fly through a storm, so that the warning of them stays', () => {
  const c = on(
      [stormRound(at(4, 9))],
      [
        { ...at(4, 6), ours: true, visited: true },
        { ...patrol(at(4, 9), at(4, 6)), raid: true },
      ],
    ),
    [place, raiders] = c.state.places;
  c.uncover(at(4, 9));
  assert.deepEqual([wayOf(c, raiders).length, raidersOf(c, place)], [3, [raiders]]);
});

/** Ends the turn, and says whether the Dominion's ships caught the ark in it. */
const endsCaught = (c: Campaign): boolean => (c.endTurn() as { caught: boolean }).caught;

test('patrols pass a hidden ark by, as they would not in the open', () => {
  const c = on([lies('nebula', at(4, 4))], [patrol(at(4, 5), at(4, 0))]),
    [ship] = c.state.places;
  assert.equal(endsCaught(c), false);
  assert.deepEqual([ship.row, ship.col], [4, 4]);
  c.endTurn();
  assert.deepEqual([c.state.fight, ship.col], [null, 3]);
  const open = on([], [patrol(at(4, 5), at(4, 0))]);
  assert.equal(endsCaught(open), true, 'in the open it is caught');
});

test('a hidden ark still has to defend the place it hides at', () => {
  const held = on(
    [lies('nebula', at(4, 4))],
    [
      { ...at(4, 4), ours: true, visited: true },
      { ...patrol(at(4, 5), at(4, 4)), raid: true },
    ],
  );
  assert.equal(endsCaught(held), true);
});

test('a storm waits while the ark is caught, so that the fight is fought where it began', () => {
  const c = on([{ kind: 'storm', hexes: [at(4, 3)], heading: 1 }], [patrol(at(4, 5), at(4, 4))]);
  c.endTurn();
  assert.ok(patrolThatCaught(c));
  assert.deepEqual([c.state.terrain![0].hexes, c.setting], [[at(4, 3)], {}]);
  assert.deepEqual(infoAt(c, c.state.ark).facts, []);
});

const nebula = lies('nebula', at(4, 4)),
  low = shipped.terrain.find((t) => t.id === 'nebula')!.calms!;
/** A patrol has caught the ark, the fight is over, and the ark is in a nebula. */
function caughtInNebula(): Campaign {
  const caught = on([], [patrol(at(4, 5), at(4, 0))]);
  caught.endTurn();
  caught.state.terrain = [nebula];
  endFight(caught, { theirs: [0] });
  return caught;
}

test('a turn in which the ark was caught is no turn of lying low', () => {
  assert.equal(caughtInNebula().calms, 0);
});

test('the turn after the ark was caught can be one of lying low again', () => {
  const next = reload(caughtInNebula())!;
  next.state.places = [];
  next.endTurn();
  assert.equal(next.calms, low);
});

test('a kept campaign that says wrongly whether the turn was busy is refused', () => {
  const caught = caughtInNebula();
  assert.equal(reload(caught, { busy: 'x' }), null);
});

test('a turn in which the ark has worked is no turn of lying low', () => {
  const worked = on([nebula], [{ ...at(4, 4) }]);
  assert.equal(worked.calms, low);
  worked.act(0);
  assert.equal(worked.calms, 0);
  worked.endTurn();
  assert.equal(worked.calms, low);
});

const card = shipped.quests.list.find((q) => q.ship === undefined && q.steps.at(-1)!.choose)!;
/** The ark, in a nebula, has answered a call and taken on a quest. */
function takenOn(): Campaign {
  const calls: CampaignPlace = { ...spot, options: [{ name: 'Answer', quest: true }] };
  const quest = on([nebula], [{ ...at(4, 4), quest: { id: card.id } } as Partial<Place>], {
    places: [calls, patrolKind].map((p) => ({ ...p, count: 0 })),
  });
  assert.ok(quest.act(0));
  return quest;
}

test('a turn in which the ark took on a quest is no turn of lying low', () => {
  assert.equal(takenOn().calms, 0);
});

test('a turn in which the ark chose how a quest ends is no turn of lying low', () => {
  const quest = takenOn(),
    [q] = questsOf(quest);
  Object.assign(q, { step: card.steps.length - 1, at: at(4, 4) });
  delete quest.state.busy;
  assert.ok(actionsAt(quest, at(4, 4))[0].run(quest));
  assert.equal(quest.calms, 0);
});

test('a turn in which the ark lent a ship is no turn of lying low', () => {
  const loan = shipped.quests.list.find((one) => one.steps.some((s) => s.lend))!,
    lent = on([nebula]);
  lent.state.quests = [{ id: loan.id, step: loan.steps.findIndex((s) => s.lend), at: at(4, 4), until: 9 }];
  assert.ok(lend(lent, lent.state.quests[0], lent.state.fleet[0].id));
  assert.equal(lent.calms, 0);
});

/** A storm that reached from row `top` down at the right edge, and drifted off it: where it was, and where it comes in. */
function comingInAgain(top: number, seed: number): { was: Hex[]; now: Hex[] } {
  const was = [at(top, 12), at(top + 1, 12), at(top + 1, 11), at(top + 2, 12)],
    gone: Terrain = { kind: 'storm', hexes: was.map((h) => ({ ...h, col: h.col + 1 })), heading: 1 },
    kind = shipped.terrain.find((t) => t.id === 'storm')!;
  return { was, now: drifted(gone, kind, shipped.map, makeRng(seed)).hexes };
}
/** How far apart each two of these hexes are. */
const shapeOf = (hexes: Hex[]) => hexes.flatMap((a) => hexes.map((b) => hexDistance(a, b)));

test('a storm always comes in again whole, in the same shape, in any row that it fits in', () => {
  const tops = new Set<number>();
  for (let seed = 0; seed < 200; seed++)
    for (const top of [2, 3]) {
      const { was, now } = comingInAgain(top, seed);
      assert.ok(
        now.every((h) => h.row >= 0 && h.row < shipped.map.height),
        `seed ${seed}: ${JSON.stringify(now)}`,
      );
      assert.deepEqual(shapeOf(now), shapeOf(was));
      tops.add(now[0].row);
    }
  assert.deepEqual([...tops].sort(), [0, 1, 2, 3, 4, 5, 6], 'in any row it fits in');
});

test('a storm comes in again the same after a reload', () => {
  const c = on([{ kind: 'storm', hexes: [at(4, 12)], heading: 1 }]),
    again = reload(c)!;
  c.endTurn();
  again.endTurn();
  assert.deepEqual(again.state.terrain, c.state.terrain);
});

test('some storms drift left and some right', () => {
  const ways = new Set(
    Array.from(
      { length: 20 },
      (_, seed) => Campaign.start(shipped, ships, seed).state.terrain!.find((t) => t.heading)!.heading,
    ),
  );
  assert.equal(ways.size, 2, 'some go left and some right');
});

test('what blocks or leads elsewhere never drifts, whatever a mod says', () => {
  const rules = { ...shipped, terrain: shipped.terrain.map((t) => ({ ...t, drifts: 1 })) },
    c = Campaign.start(rules, ships, 1),
    hole = shipped.terrain.find((t) => t.leads)!;
  assert.ok(c.terrain.every((t) => !t.heading || !(c.terrainOf(t).blocks || c.terrainOf(t).leads)));
  const t: Terrain = { kind: hole.id, hexes: [at(1, 12), at(4, 4)], heading: 1 };
  assert.equal(drifted(t, { ...hole, drifts: 1 }, shipped.map, makeRng(1)), t);
});

test('a hex beside the map is never uncovered', () => {
  const c = on([]);
  c.state.seen = hexesOf(c.rules.map).map((_, i) => i);
  assert.deepEqual(
    [at(3, -1), at(3, 13), at(3, 0)].map((h) => c.isSeen(h)),
    [false, false, true],
  );
});

test('at the edge of the map a probe goes on the nearest way that there is', () => {
  const c = atLeftEdge();
  assert.equal(probeWay(c, 4).length, 0);
  const [send] = actionsAt(c, at(0, 0), { probing: true });
  assert.match(told(send.run(c)), /flew off the map/);
  assert.equal(probesAboard(c).left, 1);
  assert.ok(c.isSeen(at(0, 2)), 'up and to the right');
});

/** A star to the ark's left, a place two rows further down than where the ark is, and the flagship to its right. */
function probeTargets() {
  const c = on([lies('star', at(4, 0))], [{ ...at(7, 2), name: 'Rime' }]);
  c.state.flagship = at(4, 9);
  return c;
}

test('a probe is stopped by the flagship, which is always on the map', () => {
  const c = probeTargets();
  assert.equal(probeWay(c, 0).length, 5, 'the flagship is always on the map');
  assert.equal(told(sendProbe(c, 0)), 'The probe hit something: the flagship.');
});

test('a probe is stopped by a star', () => {
  assert.equal(told(sendProbe(probeTargets(), 3)), 'The probe hit something: Star.');
});

test('the way that is shown for a probe ends at a place that shows on the map as a "?"', () => {
  const c = probeTargets();
  assert.equal(probeWay(c, 2).length, 4);
  c.state.noticed = [0];
  assert.deepEqual(probeWay(c, 2).at(-1), at(7, 2), 'a ? is on it too');
});

test('the way of a patrol through a gate is shown only once both gates are found', () => {
  const gate = (kind: string, h: Hex): Partial<Place> => ({ kind, name: kind, guards: [[]], ...h });
  const c = on([], [patrol(at(4, 12), at(4, 1)), gate('gate', at(4, 2)), gate('far-gate', at(4, 10))]),
    [ship] = c.state.places,
    way = wayOf(c, ship);
  assert.ok(way.some((h, i) => i && hexDistance(h, way[i - 1]) > 1));
  c.state.noticed = [1];
  assert.ok(wayShown(c, ship).length < way.length && wayShown(c, ship).every((h) => h.col > 8));
  c.state.noticed = [1, 2];
  assert.deepEqual(wayShown(c, ship), way);
});

/** What the panel lists of a hex, by the names in the list. */
const names = (c: Campaign, h: Hex) => infoAt(c, h).facts.map(([what]) => what);
/** A storm that lies on a nebula, on a place of the ark's, and on the flagship. */
const stormy = () =>
  on(
    [lies('nebula', at(4, 5)), { kind: 'storm', hexes: [at(4, 5), at(4, 6), at(0, 12)], heading: -1 }],
    [{ ...at(4, 6), ours: true, visited: true }],
  );
const fightCard = shipped.quests.list.find((q) => q.steps.some((s) => s.fight))!;

test('the panel names what both kinds of terrain on a hex do', () => {
  assert.deepEqual(names(stormy(), at(4, 5)), ['Drifts', 'Ion storm'], 'of the second kind there too');
});

test('the panel names what terrain does at a place', () => {
  assert.deepEqual(names(stormy(), at(4, 6)), ['Ion storm', 'Drifts']);
});

test('the panel says what terrain does at the flagship only once it is uncovered', () => {
  const c = stormy();
  assert.ok(!names(c, at(0, 12)).includes('Ion storm'), 'not before it is uncovered');
  c.uncover(at(0, 12));
  assert.ok(names(c, at(0, 12)).includes('Ion storm'));
});

test('the panel says what terrain does where a quest has a fight', () => {
  const c = stormy(),
    step = fightCard.steps.findIndex((s) => s.fight);
  c.state.quests = [{ id: fightCard.id, step, at: at(4, 5), until: 9, guards: [], ship: 'iron_swarm' }];
  assert.ok(names(c, at(4, 5)).includes('Ion storm'));
});

test('the panel says what terrain does where the ark is caught', () => {
  const caught = on([lies('belt', at(4, 4))], [patrol(at(4, 5), at(4, 4))]);
  caught.endTurn();
  assert.deepEqual([infoAt(caught, at(4, 4)).title, ...names(caught, at(4, 4))], ['Caught!', 'Asteroid belt']);
});

test('the panel says what terrain does at a call for help', () => {
  const call = on(
    [lies('belt', at(4, 4))],
    [{ ...at(4, 4), visited: true, quest: { id: fightCard.id, ship: 'iron_swarm' } } as Partial<Place>],
  );
  assert.deepEqual(names(call, at(4, 4)), ['Time', 'Asteroid belt']);
});

test('a fight in terrain goes by the hazard level like any other', () => {
  const rocks = (level: 'low' | 'high') => fightTheme(game, level, 3, { asteroids: 2 })!.asteroidCount;
  assert.ok(rocks('high') > rocks('low'));
});

test('a black hole that was unexplored is uncovered by going in', () => {
  const c = on([lies('black-hole', at(4, 6), at(1, 10))]);
  c.state.seen = [];
  moveArk(c, at(4, 6));
  assert.ok(c.isSeen(at(4, 6)) && isCharted(c, at(4, 6)));
});
