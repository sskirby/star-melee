// Settings of a file that contradict each other are pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TweakFiles } from '../../../src/config/types.ts';
import { assertPointsOut, assertRefused, fsRead, GAME, harmless, load } from './schema.set-up.ts';
import { CAMPAIGN, shippedCampaign } from './tweaks.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

/** The places of campaign.json, with the convoy's fight one to hold out in too. */
function convoyToHoldOut() {
  const { places } = fsRead('config/campaign.json') as { places: { id: string; options: { guards?: object }[] }[] },
    at = places.findIndex((p) => p.id === 'convoy');
  const holdOut = places
    .flatMap((p) => p.options)
    .map((o) => (o.guards as { holdOut?: object } | undefined)?.holdOut)
    .find(Boolean);
  assert.ok(holdOut);
  Object.assign(places[at].options[0].guards!, { holdOut });
  return places;
}

test('a fight of the campaign to hold out in is said not to go with a convoy', () => {
  assertPointsOut(
    { 'config/campaign.json': { places: convoyToHoldOut() } },
    'guards.holdOut does nothing with a convoy',
  );
});

test('a ship whose limpets are not said to do anything is reported', () => {
  assertPointsOut(
    { 'config/ships/bastion_carrier.json': { secondary: { drone: 'limpet' } } },
    'bastion_carrier.json: secondary.limpet is missing',
  );
});

const NOVA = 'config/ships/nova_ascendant.json',
  CRESCENT = 'config/ships/veiled_crescent.json';
const [upgradeA, upgradeB] = shipped.gauntlet.upgrades,
  fight = shipped.gauntlet.fights[0],
  { multiply: _multiply, ...idle } = upgradeA;
const kinds = [{ name: 'Rage', weight: 1, color: '#ff0000', damageMultiplier: 3 }];
/** Lines of what is pointed out, all in the same file. */
const inFile = (file: string, ...lines: string[]) => lines.map((line) => `${file}: ${line}`);
// Settings that contradict each other are pointed out, but can be played with. These are all that is said of them:
for (const [what, files, lines] of [
  [
    'two ranges that are the wrong way round',
    { [GAME]: { asteroids: { minRadius: 50, count: [9, 3] } } },
    inFile(
      GAME,
      'asteroids.count[0] (9) must not be more than asteroids.count[1] (3)',
      'asteroids.minRadius (50) must not be more than asteroids.maxRadius (34)',
    ),
  ],
  ['a note where hazards are', { [GAME]: { hazardMultipliers: { _why: 0 } } }, []],
  [
    'auto-aim switched off',
    { [NOVA]: { primary: { autoAim: false } } },
    inFile(
      NOVA,
      'primary.everyShot does nothing without autoAim',
      'primary.everyAsteroid does nothing without autoAim',
    ),
  ],
  [
    'a glow without a charge',
    { [CRESCENT]: { primary: { chargeTime: 0, firesOnRelease: false } } },
    inFile(CRESCENT, 'primary.glowRadius does nothing without chargeTime'),
  ],
  [
    'a price for a glow of no size',
    { [CRESCENT]: { primary: { glowRadius: 0 } } },
    inFile(CRESCENT, 'primary.glowCost does nothing without glowRadius'),
  ],
  [
    'an arc for a beam that does no damage',
    { 'config/ships/concord_explorer.json': { primary: { damagePerSecond: 0 } } },
    inFile(
      'config/ships/concord_explorer.json',
      'primary.trackArc does nothing without damagePerSecond, or with a trail',
    ),
  ],
  [
    'a proximity beyond the blast',
    { [NOVA]: { secondary: { explode: { proximity: 300 } } } },
    inFile(NOVA, 'secondary.explode.proximity (300) must not be more than explode.radius (240); the rest does nothing'),
  ],
  [
    'a proximity with a fuse',
    { [NOVA]: { secondary: { fuse: true } } },
    inFile(NOVA, 'secondary.explode.proximity does nothing with a fuse'),
  ],
  [
    'two arena rules of one id, and one with the id of the surprise',
    {
      [GAME]: {
        arenaRules: ['fast', 'fast', 'surprise'].map((id) => ({
          id,
          name: 'Fast',
          text: 'Faster.',
          multiply: { thrust: 2 },
        })),
      },
    },
    inFile(
      GAME,
      'arenaRules[1].id is the same as arenaRules[0].id, which is then used for both',
      'arenaRules[2].id is "surprise", which stands for any of them, so it is never the only one',
    ),
  ],
  ['power-ups that are switched off, however they are', { [GAME]: { powerUps: { enabled: false, radius: 400 } } }, []],
  [
    'a power-up whose multipliers have no time',
    { [GAME]: { powerUps: { kinds } } },
    inFile(GAME, 'powerUps.kinds[0] ("Rage") has multipliers that do nothing: they need seconds, how long they last'),
  ],
  [
    'power-ups that have their time',
    {
      [GAME]: {
        powerUps: {
          kinds: [
            { ...kinds[0], seconds: 5 },
            { name: 'Ward', weight: 1, color: '#ff0000', shieldSeconds: 3, thrustMultiplier: 2 },
          ],
        },
      },
    },
    [],
  ],
  [
    'a smallest budget above the others',
    { 'config/teams.json': { minBudget: 400 } },
    inFile(
      'config/teams.json',
      'minBudget (400) must not be more than maxBudget (300)',
      'minBudget (400) must not be more than defaultBudget (60)',
    ),
  ],
  [
    'a usual budget above the largest',
    { 'config/teams.json': { defaultBudget: 400 } },
    inFile('config/teams.json', 'defaultBudget (400) must not be more than maxBudget (300)'),
  ],
  [
    'a gauntlet fight and two upgrades of one name',
    {
      'config/gauntlet.json': {
        fights: [{ ...fight, score: [20, 10] }],
        upgrades: [upgradeA, upgradeB, { ...upgradeB, id: upgradeA.id }],
      },
    },
    inFile(
      'config/gauntlet.json',
      'fights[0].score[0] (20) must not be more than fights[0].score[1] (10)',
      'upgrades[2].id is the same as upgrades[0].id, so the two share one limit',
    ),
  ],
  [
    'a boss and a mission that are not there',
    {
      'config/gauntlet.json': {
        fights: [{ ...fight, stops: ['boss', 'mission'], boss: { id: 'borg', worth: 9 } }],
        missions: [{ id: 'picnic', worth: 9 }],
      },
    },
    inFile(
      'config/gauntlet.json',
      ...[
        ['missions[0]', 'picnic'],
        ['fights[0].boss', 'borg'],
      ].map(
        ([at, id]) =>
          `${at}.id ("${id}") is not a mission, so a plain fight comes in its place: one of flagship, kraken, jump-ship, hold-out, storm, tug, convoy, tow`,
      ),
    ),
  ],
  [
    'stops of a gauntlet for a boss and a mission that nothing says more of',
    { 'config/gauntlet.json': { fights: [{ ...fight, stops: ['boss', 'mission'] }], missions: [] } },
    inFile(
      'config/gauntlet.json',
      'fights[0].stops has a boss, but no `boss` says which, so a ship comes in its place',
      'fights[0].stops has a mission, but there are no `missions`, so a ship comes in its place',
    ),
  ],
  [
    'upgrades that change nothing',
    { 'config/gauntlet.json': { upgrades: [upgradeB, idle, { ...idle, id: 'c', fit: {} }] } },
    inFile(
      'config/gauntlet.json',
      ...[1, 2].map(
        (i) => `upgrades[${i}] ("${upgradeA.name}") does nothing, so it is never offered: it needs multiply or fit`,
      ),
    ),
  ],
] as [string, TweakFiles, string[]][]) {
  test(`settings that contradict each other are pointed out: ${what}`, () =>
    assert.equal(harmless(files), lines.join('\n')));
}

// And these are among what is said:
for (const [what, files, says] of [
  [
    'a gate that opens for longer than it waits',
    { [GAME]: { match: { gate: { waitSeconds: 1 } } } },
    'match.gate.openSeconds (1.5) must not be more than match.gate.waitSeconds (1)',
  ],
  [
    'a camera whose least view is its largest',
    { [GAME]: { render: { camera: { maxViewHeight: 600 } } } },
    'minViewHeight (700) must not be more than render.camera.maxViewHeight (600)',
  ],
  [
    'an input delay above the largest',
    { 'config/net.json': { minInputDelayMs: 500 } },
    'minInputDelayMs (500) must not be more than maxInputDelayMs (400)',
  ],
  [
    'solar flares the wrong way round',
    { [GAME]: { centralBody: { solarFlares: { interval: [9, 2] } } } },
    'solarFlares.interval[0] (9) must not be more than',
  ],
  [
    'the time between power-ups the wrong way round',
    { [GAME]: { powerUps: { interval: [9, 2] } } },
    'powerUps.interval[0] (9) must not be more than',
  ],
  [
    'the time to the first power-up the wrong way round',
    { [GAME]: { powerUps: { firstInterval: [9, 2] } } },
    'powerUps.firstInterval[0] (9) must not be more than',
  ],
  [
    'power-up orbits the wrong way round',
    { [GAME]: { powerUps: { orbitRadii: [4, 3] } } },
    'powerUps.orbitRadii[0] (4) must not be more than',
  ],
  // Power-ups that would be gone as they arrive.
  [
    'power-ups that orbit too near the central body',
    { [GAME]: { powerUps: { orbitRadii: [1, 3] } } },
    'powerUps.orbitRadii[0] (1) is so near the central body that a power-up can touch it',
  ],
  [
    'power-ups too big for their orbits',
    { [GAME]: { powerUps: { radius: 400 } } },
    'powerUps.orbitRadii[0] ',
    'can touch it',
  ],
  ['power-ups round a body of no size', { [GAME]: { centralBody: { radius: 0, mass: 0 } } }, 'can touch it'],
  [
    'boulders of a storm the wrong way round',
    {
      'config/campaign.json': {
        flagship: {
          escorts: {
            setting: { storm: { seconds: 9, asteroids: 2, speed: 2, boulders: { share: 0.1, radius: [75, 50] } } },
          },
        },
      },
    },
    'flagship.escorts.setting.storm.boulders.radius[0] (75) must not be more than',
  ],
] as [string, TweakFiles, ...string[]][]) {
  test(`settings that contradict each other are pointed out: ${what}`, () => assertPointsOut(files, ...says));
}

for (const field of ['debrisSpeed', 'debrisSpin', 'debrisLife']) {
  test(`${field} of an explosion the wrong way round is pointed out`, () => {
    assert.equal(
      harmless({ [GAME]: { render: { explosion: { [field]: [9, 2] } } } }),
      `${GAME}: render.explosion.${field}[0] (9) must not be more than render.explosion.${field}[1] (2)`,
    );
  });
}

/** The campaign's places, quests and flagship, with fewer guards further on than at first wherever one of each has them. */
function fewerFurtherOn() {
  const { places, quests, flagship } = shippedCampaign();
  const guarded = places.findIndex((p) => p.options[0]?.guards),
    hunt = quests.list.findIndex((q) => q.steps[0].fight);
  const fewer = { places, quests, flagship };
  fewer.places[guarded].options[0].guards!.ships =
    fewer.quests.list[hunt].steps[0].fight!.guards.ships =
    fewer.flagship.escorts.ships =
      [3, 1];
  return fewer;
}

// (How many guards there are goes from the one number to the other.)
test('there may be fewer guards further on', () => {
  assert.equal(harmless({ [CAMPAIGN]: fewerFurtherOn() }), '');
});

test('a range from a number to the same number is fine', () => {
  assert.equal(harmless({ [GAME]: { asteroids: { count: [4, 4] } } }), '');
});

test('a range with something that is no number in it is refused', () => {
  assertRefused({ [GAME]: { asteroids: { count: ['9', 3] } } }, 'asteroids.count[0] must be a whole number');
  assertRefused(
    { [GAME]: { asteroids: { count: [{ toString: 1 }, 3] } } },
    'asteroids.count[0] must be a whole number, not an object',
  );
});
