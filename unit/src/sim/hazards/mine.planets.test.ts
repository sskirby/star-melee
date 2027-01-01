// The minefields round some planets in fights outside the campaign (src/sim/hazards/mine.ts, game.json centralBody.minefield).
// What mines do: unit/src/sim/hazards/mine.test.ts. Where the campaign has them: unit/src/campaign/campaign-fight.mines.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withHazardLevel } from '../../../../src/sim/world/hazard-level.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, calm, config, oneBody } from '../arena.ts';
import type { GameConfig, MinefieldConfig, Positive } from '../../../../src/config/types.ts';

const shipped = config.centralBody.minefield!;
const pair = [byId('iron_swarm'), byId('chrome_raider')];
/** These rules, with minefields like this. */
const withField = (game: GameConfig, more: Partial<MinefieldConfig>): GameConfig => ({
  ...game,
  centralBody: { ...game.centralBody, minefield: { ...shipped, ...more } },
});
/** These rules, with so many defense platforms round every planet. */
const withPlatforms = (game: GameConfig, perPlanet: number): GameConfig => ({
  ...game,
  centralBody: { ...game.centralBody, defensePlatforms: { ...game.centralBody.defensePlatforms!, perPlanet } },
});
/** How many mines each of so many matches has. */
const counts = (game: GameConfig, matches: number, opts = {}) =>
  Array.from({ length: matches }, (_, seed) => new Fight(game, pair, { seed, ...opts }).mines.length);

test('three planets in ten have a minefield', () => {
  const all = counts(oneBody(config), 400),
    share = all.filter((n) => n > 0).length / all.length;
  assert.ok(share > 0.23 && share < 0.37, `${share}`);
});

test('a minefield has as many mines as the config says', () => {
  assert.ok(counts(withField(calm, { share: 1, count: 5 }), 20).includes(5));
});

test('few mines are missing where ships start and asteroids are, and there are never too many', () => {
  const all = counts(withField(oneBody(config), { share: 1 }), 40);
  assert.ok(
    all.every((n) => n <= shipped.count && n >= shipped.count / 2),
    all.join(),
  );
});

test('its mines are what the config says', () => {
  const [m] = new Fight(withField(oneBody(config), { share: 1, damage: 7, trigger: 50 as Positive }), pair, { seed: 1 })
    .mines;
  assert.deepEqual([m.spec.damage, m.spec.trigger], [7, 50]);
});

test('no mine is laid inside a defense platform', () => {
  const crowded = withPlatforms(withField(oneBody(config), { share: 1, count: 40 }), 3);
  for (let seed = 0; seed < 20; seed++) {
    const w = new Fight(crowded, pair, { seed });
    assert.ok(!w.mines.some((m) => w.platforms.some((p) => w.arena.touching(m, p))), `${seed}`);
  }
});

for (const type of ['star', 'blackHole']) {
  test(`a ${type} has no mines`, () => {
    assert.equal(Math.max(...counts(withField(oneBody(config, type), { share: 1 }), 10)), 0);
  });
}

test('there are no mines in an endless fight, such as practice', () => {
  assert.equal(Math.max(...counts(withField(oneBody(config), { share: 1 }), 5, { endless: true })), 0);
});

test("whether a planet has mines doesn't change the match's other draws", () => {
  const drawn = (share: number) => new Fight(withField(oneBody(config), { share }), pair, { seed: 4 }).rng();
  assert.equal(drawn(1), drawn(0));
});

test('having a platform makes a planet no likelier to have mines', () => {
  const worlds = Array.from({ length: 600 }, (_, seed) => new Fight(oneBody(config), pair, { seed })),
    guarded = worlds.filter((w) => w.platforms.length);
  const share = guarded.filter((w) => w.mines.length).length / guarded.length;
  assert.ok(share > 0.22 && share < 0.38, `${share}`);
});

for (const level of ['low', 'high'] as const) {
  test(`${level} hazards change how many planets have a minefield`, () => {
    const share = withHazardLevel(config, level).centralBody.minefield!.share;
    assert.equal(share, shipped.share * config.hazardMultipliers![level]);
  });
}

test('however big the hazard multiplier, no more than all planets have one', () => {
  const game = withHazardLevel({ ...config, hazardMultipliers: { ...config.hazardMultipliers, high: 1000 } }, 'high');
  assert.equal(game.centralBody.minefield!.share, 1);
});
