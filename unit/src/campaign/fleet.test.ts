// The fleet of a campaign's ark (src/campaign/fleet.ts): building ships, and crewing them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { raider, rules, shipped, ships, swarm } from './campaign.set-up.ts';
import { buildShip, canBuild, costOf, fillAllCrews, fillCrew, putFirst, shortOf } from '../../../src/campaign/fleet.ts';

test("a ship can't be built without its blueprint", () => {
  const c = Campaign.start(rules(), ships, 1);
  assert.deepEqual([buildShip(c, 'dominion_wedge'), c.state.metal, c.state.crew], [false, 40, 60]);
});

test('a ship costs metal for its score, and a full crew', () => {
  const c = Campaign.start(rules(), ships, 1);
  assert.ok(buildShip(c, 'iron_swarm'));
  assert.deepEqual(
    [c.state.metal, c.state.crew, c.state.fleet.at(-1)],
    [40 - swarm.score, 60 - swarm.crew, { id: 'iron_swarm', crew: swarm.crew }],
  );
});

test("a ship can't be built with too little metal", () => {
  const c = Campaign.start(rules(), ships, 1);
  c.state.metal = swarm.score - 1;
  assert.equal(buildShip(c, 'iron_swarm'), false);
});

test("a ship can't be built with nobody to fly it", () => {
  const c = Campaign.start(rules(), ships, 1);
  Object.assign(c.state, { metal: 1000, crew: 0 });
  assert.equal(buildShip(c, 'iron_swarm'), false);
});

test('ships can be built until every dock is taken', () => {
  const c = Campaign.start(rules(), ships, 1);
  Object.assign(c.state, { metal: 1000, crew: 1000 });
  while (buildShip(c, 'iron_swarm'));
  assert.equal(c.state.fleet.length, shipped.ark.docks);
});

/** An Iron Swarm built with only 5 people aboard the ark. `built` is the newest ship of the fleet. */
function builtShort() {
  const c = Campaign.start(rules(), ships, 1),
    built = () => c.state.fleet.at(-1)!;
  Object.assign(c.state, { metal: 1000, crew: 5 });
  assert.ok(buildShip(c, 'iron_swarm'));
  return { c, built };
}
/** An Iron Swarm that is improved so that it takes fewer people to build: `needs` of them. */
function automatedSwarm() {
  const c = Campaign.start(rules(), ships, 1),
    built = () => c.state.fleet.at(-1)!;
  Object.assign(c.state, { metal: 1000, improved: { iron_swarm: ['automation'] } });
  const { crew: needs } = costOf(c, 'iron_swarm');
  assert.ok(needs < swarm.crew);
  return { c, built, needs };
}

test('a ship can be built with less than a full crew', () => {
  const { c, built } = builtShort();
  assert.deepEqual([c.state.crew, built()], [0, { id: 'iron_swarm', crew: 5 }]);
  assert.equal(shortOf(c, built()), swarm.crew - 5);
});

test('with nobody aboard the ark, no more ships can be built', () => {
  const { c } = builtShort();
  assert.deepEqual([canBuild(c, 'iron_swarm'), buildShip(c, 'iron_swarm')], [false, false]);
});

test('a ship that was built short gets the rest of its crew later', () => {
  const { c, built } = builtShort();
  c.state.crew = 20;
  assert.equal(fillCrew(c, built()), swarm.crew - 5);
});

test('a ship that takes fewer people to build flies with the same part of its crew as there are people for', () => {
  const { c, built, needs } = automatedSwarm();
  c.state.crew = needs - 1;
  assert.ok(buildShip(c, 'iron_swarm'));
  assert.deepEqual([c.state.crew, built().crew], [0, Math.floor((swarm.crew * (needs - 1)) / needs)]);
});

test('with one person to build it, such a ship flies with one', () => {
  const { c, built } = automatedSwarm();
  c.state.crew = 1;
  assert.ok(buildShip(c, 'iron_swarm'));
  assert.equal(built().crew, 1);
});

/** What a ship with this crew takes and gets from an ark with so many people, if building takes `times` as many: its crew, and who is left. */
function buildShort(crew: number, has: number, times = 1) {
  const own = rules(),
    c = Campaign.start(
      { ...own, improvements: own.improvements.map((i) => ({ ...i, build: { metal: 1, crew: times } })) },
      ships.map((s) => (s === swarm ? { ...s, crew } : s)),
      1,
    );
  Object.assign(c.state, { crew: has, metal: 1000, improved: times === 1 ? {} : { iron_swarm: ['automation'] } });
  return buildShip(c, 'iron_swarm') ? [c.state.fleet.at(-1)!.crew, c.state.crew] : null;
}

for (const [what, crew, has, times, gets] of [
  ['a crew of 7.5 takes all 7.5', 7.5, 7.5, 1, [7.5, 0]],
  ['a crew of 3.3 built by 3 has 3', 3.3, 3, 1, [3, 0]],
  ['a crew of 8 that takes 24 to build is full with 24', 8, 24, 3, [8, 0]],
  ['the 16 that building takes on top come first, and 4 are left to fly', 8, 20, 3, [4, 0]],
  ['with no more than the 16 on top, nothing is built', 8, 16, 3, null],
] as const) {
  test(`with other rules too, ${what}`, () => {
    assert.deepEqual(buildShort(crew, has, times), gets);
  });
}

test('with other rules too, a ship holds no more than its crew', () => {
  assert.deepEqual(buildShort(0.5, 0.9)?.[0], 0.5);
});

test('the ark crews a ship that has lost some, as far as its people go', () => {
  const c = Campaign.start(rules(), ships, 1),
    [first, second] = c.state.fleet;
  second.crew = 2;
  c.state.crew = 4;
  assert.equal(fillCrew(c, second), 4);
  assert.deepEqual([second.crew, c.state.crew], [6, 0]);
  c.state.crew = 100;
  assert.equal(fillCrew(c, second), raider.crew - 6);
  assert.equal(fillCrew(c, first), 0);
});

test('any ship of the fleet can lead', () => {
  const c = Campaign.start(rules(), ships, 1),
    [first, second] = c.state.fleet;
  putFirst(c, second);
  assert.deepEqual(c.state.fleet, [second, first]);
});

test('the ark crews the whole fleet at once, the first ships first if it has too few people', () => {
  const c = Campaign.start(rules(), ships, 1),
    [first, second] = c.state.fleet;
  first.crew = 3;
  second.crew = 2;
  c.state.crew = swarm.crew - 3 + 4;
  assert.equal(fillAllCrews(c), swarm.crew - 3 + 4);
  assert.deepEqual([first.crew, second.crew, c.state.crew], [swarm.crew, 6, 0]);
  c.state.crew = 100;
  assert.deepEqual([fillAllCrews(c), fillAllCrews(c)], [raider.crew - 6, 0]);
  assert.equal(c.state.crew, 100 - (raider.crew - 6));
});
