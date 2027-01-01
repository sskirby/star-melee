// Hazards that a player picks one by one (src/sim/world/custom-hazards.ts), and the special rules (src/melee/arena-choice.ts):
// what they make of a fight. The panel itself: integration/melee/arena-panel.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCustom, counts, NORMAL_CUSTOM, type CustomHazards } from '../../../../src/sim/world/custom-hazards.ts';
import { MOST_ASTEROIDS, withHazardLevel } from '../../../../src/sim/world/hazard-level.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, config, run } from '../arena.ts';
import type { GameConfig } from '../../../../src/config/types.ts';

const pair = [byId('iron_swarm'), byId('chrome_raider')];
const custom = (more: Partial<CustomHazards>): CustomHazards => ({ ...NORMAL_CUSTOM, ...more });
const rules = (more: Partial<CustomHazards>, game: GameConfig = config) => withHazardLevel(game, custom(more));
/** So many fights with these hazards. */
const fights = (more: Partial<CustomHazards>, n = 40) =>
  Array.from({ length: n }, (_, seed) => new Fight(config, pair, { seed, hazardLevel: custom(more) }));

/** What differs between these fights in what `of` looks at. */
const distinct = <T>(all: readonly Fight[], of: (w: Fight) => T): T[] => [...new Set(all.map(of))];

test('hazards left as they are make a normal match', () => {
  assert.deepEqual(rules({}), config);
});

for (const centre of ['planet', 'star', 'blackHole'] as const)
  test(`with ${centre} picked, every fight is round one`, () => {
    assert.deepEqual(
      distinct(fights({ centre }), (w) => w.theme.centralBody.kind),
      [centre],
    );
  });

test('the three sizes share out those that a match can roll, from the smallest up', () => {
  const [lo, hi] = config.variety.centralBodyRadiusMultiplier,
    range = (size: CustomHazards['size']) => rules({ size }).variety.centralBodyRadiusMultiplier;
  const [small, medium, large] = (['small', 'medium', 'large'] as const).map(range);
  assert.deepEqual([small[0], small[1], medium[1], large[1]], [lo, medium[0], large[0], hi]);
  assert.ok(small[0] < small[1] && medium[0] < medium[1] && large[0] < large[1]);
});

for (const layout of ['belt', 'shower'] as const)
  test(`with a ${layout} picked, the asteroids always come as one`, () => {
    assert.deepEqual(
      distinct(fights({ layout }), (w) => w.theme.asteroidField.layout),
      [layout],
    );
  });

test('with no asteroids, none are there or come later', () => {
  const [w] = fights({ asteroids: 'none' }, 1);
  run(w, 5);
  assert.equal(w.asteroids.length, 0);
});

test('the more asteroids are picked, the more there are, and the sooner they come back', () => {
  const [lo, hi] = config.asteroids.count,
    { respawnDelay } = config.asteroids;
  for (const [asteroids, m] of Object.entries(config.customHazards.asteroidMultipliers) as ['few', number][]) {
    const a = rules({ asteroids }).asteroids;
    assert.deepEqual(
      [a.count, a.respawnDelay],
      [[Math.round(lo * m), Math.round(hi * m)], respawnDelay / m],
      asteroids,
    );
  }
});

test('however many asteroids a mod has, no more are packed in than the game can move', () => {
  const full = { ...config, asteroids: { ...config.asteroids, count: [400, 500] as [number, number] } };
  assert.deepEqual(rules({ asteroids: 'packed' }, full).asteroids.count, [MOST_ASTEROIDS, MOST_ASTEROIDS]);
});

test('a minefield that is on is round every planet, and one that is off round none', () => {
  assert.ok(fights({ centre: 'planet', minefield: 'on' }).every((w) => w.mines.length));
  assert.ok(fights({ centre: 'planet', minefield: 'off' }).every((w) => !w.mines.length));
});

test('a planet has exactly as many platforms as were picked', () => {
  const platforms = (n: CustomHazards['platforms']) =>
    distinct(fights({ centre: 'planet', platforms: n }), (w) => w.platforms.length);
  assert.deepEqual([platforms('none'), platforms('one'), platforms('two')], [[0], [1], [2]]);
});

for (const centre of ['star', 'blackHole'] as const)
  test(`a ${centre} throws nothing with flares and jets off`, () => {
    assert.deepEqual(
      fights({ centre, flares: 'off' }, 5).map((w) => w.hazards.length),
      [0, 0, 0, 0, 0],
    );
  });

test('flares and jets come sooner when often is picked, and later when rare is', () => {
  const calm = (flares: CustomHazards['flares']) => {
    const { solarFlares, ionJets } = rules({ flares }).centralBody;
    return [solarFlares!.interval[0], ionJets!.interval[0]];
  };
  const [often, normal, rare] = [calm('often'), calm('normal'), calm('rare')];
  for (const i of [0, 1]) assert.ok(often[i] < normal[i] && normal[i] < rare[i], `${often[i]} ${normal[i]} ${rare[i]}`);
});

test('power-ups can be off, or come sooner', () => {
  const many = rules({ powerUps: 'many' }).powerUps,
    m = config.customHazards.powerUpMultiplier;
  assert.equal(rules({ powerUps: 'off' }).powerUps.enabled, false);
  assert.deepEqual(
    [many.firstInterval, many.interval],
    [config.powerUps.firstInterval.map((s) => s / m), config.powerUps.interval.map((s) => s / m)],
  );
});

test('the config itself is left as it was', () => {
  const before = structuredClone(config);
  rules({
    centre: 'star',
    size: 'large',
    layout: 'belt',
    asteroids: 'packed',
    minefield: 'on',
    platforms: 'two',
    flares: 'off',
    powerUps: 'many',
  });
  assert.deepEqual(config, before);
});

test('a kind of body that a mod left out leaves the others', () => {
  const planets = {
    ...config,
    variety: {
      ...config.variety,
      centralBodyTypes: config.variety.centralBodyTypes.filter((t) => !t.kind || t.kind === 'planet'),
    },
  };
  assert.deepEqual(rules({ centre: 'star' }, planets).variety.centralBodyTypes, planets.variety.centralBodyTypes);
});

test('only planets have mines and platforms to pick, and only the others flares', () => {
  const picks = (centre: CustomHazards['centre']) =>
    (['minefield', 'platforms', 'flares'] as const).filter((key) => counts(key, custom({ centre })));
  assert.deepEqual(
    [picks('planet'), picks('star'), picks('any')],
    [['minefield', 'platforms'], ['flares'], ['minefield', 'platforms', 'flares']],
  );
});

for (const [name, v] of Object.entries({
  nothing: undefined,
  'a level': 'high',
  'a list': [],
  'one word wrong': custom({ size: 'huge' as 'large' }),
  'one missing': { ...NORMAL_CUSTOM, size: undefined },
})) {
  test(`${name} is not a set of custom hazards`, () => assert.equal(checkCustom(v), null));
}
