// The little fights on the How to play screen (src/render/miniature.ts): what happens in them, and when they are drawn. That
// they show on the page: e2e/ui/how-to-play.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import type { HazardScenario as Scenario } from '../../../src/render/miniature.ts';
import type { Config } from '../../../src/config/types.ts';
import { readJson, near } from '../../support/helpers.ts';
import { degrees } from '../../../src/maths/angles.ts';

const { HazardScenario, hasHazard } = await import('../../../src/render/miniature.ts'); // (once bare-game.ts has made a page: some of what it needs looks for one as it loads)

const config = loadConfig(readJson);
const DT = 1 / 60;
/** Plays until the hazard has let go this many seconds ago. */
function playTo(s: Scenario, since: number): void {
  while (s.since < since) assert.equal(s.play(DT), false);
}

for (const hazard of ['flare', 'jets'] as const) {
  /** The picture of this hazard, played until it has let go this many seconds ago (below 0: that long before it does). */
  const scenario = (since?: number) => {
    const s = new HazardScenario(config, hazard),
      first = s.world,
      [ship] = first.ships,
      {
        hazards: [h],
        centralBody: body,
      } = first;
    if (since !== undefined) playTo(s, since);
    return { s, first, ship, h, body };
  };

  test(`the picture of the ${hazard} starts with the hazard's warning, and a ship below it`, () => {
    const { ship, h, body } = scenario();
    assert.deepEqual([h.type, h.phase], [hazard, 'warning']);
    assert.ok(ship.y < body.y - 100, 'it starts below');
  });

  test(`a ship flies into the middle of the marked path of the ${hazard} while it is still warned of`, () => {
    const { ship, h, body } = scenario(-0.1);
    assert.equal(h.phase, 'warning');
    assert.ok(ship.thrusting);
    near(ship.y, body.y, 20, 'and is in the middle of it in time');
  });

  test(`a ship that the ${hazard} catches ${hazard === 'flare' ? 'loses its engine' : 'is flung away'}, and lives`, () => {
    const { s, ship } = scenario(-0.1),
      { x } = ship;
    playTo(s, 0.6);
    if (hazard === 'flare') {
      assert.ok(ship.status.shutdown > 0);
      assert.equal(ship.thrusting, false, 'its engine is out');
    } else assert.ok(ship.x > x + 100, 'flung away');
    assert.ok(ship.alive);
  });

  test(`after the ship is caught by the ${hazard}, it all starts again`, () => {
    const { s, first } = scenario(0.6);
    let again = false;
    for (let t = 0; t < 3 && !again; t += DT) again = s.play(DT);
    assert.ok(again);
    assert.notEqual(s.world, first);
    assert.equal(s.world.hazards[0].phase, 'warning');
  });
}

test('standing still, it shows the ship as it is caught', () => {
  const s = new HazardScenario(config, 'flare');
  s.toStill();
  assert.equal(s.world.hazards[0].phase, 'firing');
  assert.ok(s.world.ships[0].status.shutdown > 0);
  assert.deepEqual(s.world.drainEvents(), [], 'with no sparks left to hang over it');
});

test('the jets meet the ship however fast they turn', () => {
  for (const speed of [-20, 0, 40]) {
    const c = structuredClone(config);
    c.game.centralBody.ionJets!.precessionDegreesPerSecond = degrees(speed);
    const s = new HazardScenario(c, 'jets'),
      [ship] = s.world.ships,
      { x } = ship;
    playTo(s, 0.6);
    assert.ok(ship.x > x + 100, `${speed} degrees a second`);
  }
});

for (const [game, change, has] of [
  ['the game as it is has a picture of both hazards', () => {}, [true, true]],
  [
    'a game without solar flares has no picture of the flare',
    (c) => {
      delete c.game.centralBody.solarFlares;
    },
    [false, true],
  ],
  [
    'a game without black holes has no picture of the jets',
    (c) => {
      c.game.variety.centralBodyTypes = c.game.variety.centralBodyTypes.filter((t) => t.kind !== 'blackHole');
    },
    [true, false],
  ],
  [
    'a game that never draws a star has no picture of the flare',
    (c) => {
      for (const t of c.game.variety.centralBodyTypes) if (t.kind === 'star') t.weight = 0;
    },
    [false, true],
  ],
  [
    'a game without central body types has no picture of either',
    (c) => {
      c.game.variety.centralBodyTypes = [];
    },
    [false, false],
  ],
] satisfies [string, (c: Config) => void, boolean[]][])
  test(game, () => {
    const c = structuredClone(config);
    change(c);
    assert.deepEqual(
      (['flare', 'jets'] as const).map((hazard) => hasHazard(c, hazard)),
      has,
    );
  });
