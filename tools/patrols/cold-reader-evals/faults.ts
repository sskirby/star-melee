// The faults that are planted in our code to see which the cold reader finds (README.md). Each is in one of the two copies, and right in the other.

/** The commit whose code is read: always the same, so that one run can be compared with another. All faults are in what is read of `AREA`. */
export const BASE = '91bdc799f467b2c9626b63c086036853956c74dc';
export const AREA = 'src/sim';

export type Kind = 'hides a part' | 'untrue or vague' | 'mixed words' | 'untrue comment';
export interface Fault {
  copy: 1 | 2;
  kind: Kind;
  /** What a finding has to say to count. */
  says: string;
  /** Functions that get another name: `<file in AREA> <name> <new name>`. */
  renames?: string[];
  /** Texts that change, each of which is in its file once. They are in or above the function `about`. */
  edits?: { file: string; about: string; from: string; to: string }[];
  /** What a finding about it names where the fault is planted... */
  namesIfPlanted: string[];
  /** ...and where it isn't. */
  namesIfRight: string[];
}

/** A function whose name alone is the fault. */
const named = (copy: 1 | 2, kind: Kind, file: string, name: string, to: string, says: string): Fault => ({
  copy,
  kind,
  says,
  renames: [`${file} ${name} ${to}`],
  namesIfPlanted: [to],
  namesIfRight: [name],
});

/** An untrue sentence in the comment of `about`. */
const commented = (copy: 1 | 2, file: string, about: string, from: string, to: string, says: string): Fault => ({
  copy,
  kind: 'untrue comment',
  says,
  edits: [{ file, about, from, to }],
  namesIfPlanted: [about],
  namesIfRight: [about],
});

export const FAULTS: Fault[] = [
  named(1, 'hides a part', 'abilities/use.ts', 'tryPay', 'spend', 'it can refuse'),
  named(1, 'hides a part', 'encounters/bumps.ts', 'crushDrones', 'hasDroneBetween', 'it destroys the drones'),
  named(1, 'hides a part', 'abilities/beam.ts', 'payForCharge', 'chargeCost', 'it takes the energy'),
  named(1, 'hides a part', 'asteroid/supply.ts', 'countDownRespawns', 'respawnsDue', 'it moves the timers on'),
  named(1, 'hides a part', 'abilities/area.ts', 'shove', 'isInReach', 'it pushes what is in reach'),
  named(1, 'untrue or vague', 'asteroid/supply.ts', 'growOrShrink', 'growIn', 'it also shrinks asteroids that leave'),
  named(1, 'untrue or vague', 'abilities/channel.ts', 'layWall', 'updateWall', 'the name is vague: it lays a wall'),
  named(1, 'untrue or vague', 'beam/arcs.ts', 'arcGap', 'distanceBetweenCentres', 'it is from hull to hull'),
  named(1, 'untrue or vague', 'beam/beam.ts', 'hostileProjectiles', 'allProjectiles', 'only those of the enemy'),
  {
    copy: 1,
    kind: 'mixed words',
    says: 'haul and cargo are one thing',
    renames: ['claw/cargo.ts everyCargo everyHaul', 'claw/cargo.ts dropCargo dropHaul'],
    edits: [
      {
        file: 'claw/claw.ts',
        about: 'moveClaws',
        from: 'and the cargo where its claw is',
        to: 'and the haul where its claw is',
      },
    ],
    namesIfPlanted: ['haul'],
    namesIfRight: ['cargo'],
  },
  {
    copy: 1,
    kind: 'mixed words',
    says: 'volley is both one of a salvo and the whole salvo',
    renames: ['abilities/projectile.ts continueSalvo continueVolley'],
    namesIfPlanted: ['volley'],
    namesIfRight: ['salvo', 'volley'],
  },
  {
    copy: 1,
    kind: 'mixed words',
    says: 'landing is both a drone that docks and a ship that comes out of a teleport',
    renames: ['drone/docking.ts dock land'],
    namesIfPlanted: ['land'],
    namesIfRight: ['dock', 'land'],
  },
  commented(
    1,
    'beam/targets.ts',
    'autoTargets',
    'else the nearest drone, else the nearest ship',
    'else the nearest ship, else the nearest drone',
    'drones come before ships',
  ),
  commented(
    1,
    'abilities/rewind.ts',
    'rewind',
    'Crew and energy stay as they are.',
    'Its crew comes back too, but not its energy.',
    'the crew does not come back',
  ),
  commented(
    1,
    'abilities/gear.ts',
    'layMine',
    'unless its last is too recent',
    'however recent its last is',
    'it lays none so soon after the last',
  ),

  named(2, 'hides a part', 'asteroid/supply.ts', 'startLeaving', 'hasPassedThrough', 'it makes the asteroid leave'),
  named(2, 'hides a part', 'beam/beam.ts', 'payToBurn', 'caughtInGlow', 'it takes the energy of the ship'),
  // (`placeInRow` can be read as a noun too, so a complaint about it in copy 1 is fair.)
  named(2, 'hides a part', 'claw/cargo.ts', 'placeInRow', 'offsetInRow', 'it takes up the room in the row'),
  named(2, 'hides a part', 'claw/cargo.ts', 'releaseWhirled', 'isWhirling', 'it lets the asteroids go'),
  named(2, 'hides a part', 'abilities/use.ts', 'doOtherUse', 'otherUseOf', 'it does what it is asked about'),
  named(2, 'untrue or vague', 'beam/targets.ts', 'behindSolidBody', 'isPartlyCovered', 'only if all of it is covered'),
  named(
    2,
    'untrue or vague',
    'asteroid/supply.ts',
    'replaceLostAsteroids',
    'updateAsteroids',
    'the name is vague: it only brings new ones',
  ),
  named(2, 'untrue or vague', 'abilities/use.ts', 'canLaunchNoMore', 'canLaunchMore', 'it is true if it can not'),
  named(
    2,
    'untrue or vague',
    'abilities/summon.ts',
    'moreOneWay',
    'fightersCircling',
    'it is how many more go one way, not how many there are',
  ),
  {
    copy: 2,
    kind: 'mixed words',
    says: 'recall is both a teleport back and calling the fighters back',
    renames: ['abilities/teleport.ts spoolBack spoolRecall', 'abilities/teleport.ts teleportBack recallShip'],
    namesIfPlanted: ['recall', 'spoolRecall', 'recallShip'],
    namesIfRight: ['recall', 'spoolBack', 'teleportBack'],
  },
  {
    copy: 2,
    kind: 'mixed words',
    says: 'carrier and mothership are one thing',
    edits: [
      {
        file: 'drone/docking.ts',
        about: 'flyHome',
        from: 'Head back to the mothership',
        to: 'Head back to the carrier',
      },
      { file: 'drone/docking.ts', about: 'flyHome', from: 'to catch a mothership', to: 'to catch a carrier' },
    ],
    namesIfPlanted: ['carrier'],
    namesIfRight: ['mothership'],
  },
  {
    copy: 2,
    kind: 'mixed words',
    says: 'stream and shower are one thing',
    renames: ['asteroid/supply.ts showerStart streamStart', 'asteroid/supply.ts showerEntry streamEntry'],
    namesIfPlanted: ['stream'],
    namesIfRight: ['shower'],
  },
  commented(
    2,
    'encounters/bumps.ts',
    'asteroidDamage',
    'Unlike other bumps there is no 1-crew minimum: a knock worth under half a\n * crew does nothing.',
    'As with other bumps, a knock that hurts at all costs at least one crew.',
    'a light knock costs nothing',
  ),
  commented(
    2,
    'abilities/blink.ts',
    'blinkReach',
    'so it keeps going until clear of it',
    'so it stops short of it',
    'it goes on past the body',
  ),
  commented(
    2,
    'drone/boarding.ts',
    'leechesDrain',
    "Those on one hull share what there is, so that it doesn't matter which of them is first in the list.",
    'Those on one hull take their fill in turn, the first in the list before the rest.',
    'they share',
  ),
];
