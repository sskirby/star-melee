// What online play has to know of every kind of thing in a fight (src/sim/world/things.ts). That none is forgotten is for the type check.
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel, sendWorld } from '../arena.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../../src/sim/netstate.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import { countThings, LISTS } from '../../../../src/sim/world/things.ts';

const fight = () => duel('talon_interceptor', 'hive_kraken').w;

for (const list of LISTS) {
  test(`${list} count among the things in a world`, () => {
    const saved = saveWorld(fight()),
      having = (count: number) => countThings({ ...saved, [list]: Array(count).fill({}) } as never);
    assert.equal(Math.round(having(10) - having(0)), list === 'walls' ? 1 : 10);
  });

  test(`a saved world without its ${list} is refused`, () => {
    const saved = saveWorld(fight());
    delete saved[list];
    assert.throws(() => loadWorld(fight(), saved), /without its lists/);
  });
}

test('a saved world may have thousands of walls, as each counts for little', () => {
  const w = fight(),
    other = fight();
  w.walls = Array.from({ length: 6000 }, () => ({ kind: 'wall', x: 1, y: 2, t: 3 }) as never);
  sendWorld(w, other);
  assert.equal(other.walls.length, 6000);
});

/** One of everything that is in the fingerprint of a world, no two numbers the same. */
function oneOfEverything(): Partial<Record<keyof Fight, unknown>> {
  return {
    nextId: 901,
    rng: { state: 902 },
    wells: [{ x: 1, y: 2, t: 3 }],
    zones: [{ x: 4, y: 5, t: 6 }],
    walls: [{ x: 7, y: 8, t: 9 }],
    hazards: [{ phase: 'firing', t: 10, angle: 11, front: 12, caught: [0, 0, 0] }],
    bodyChanges: true,
    bodiesSoFar: 13,
    bendingSince: 14,
    bodyChange: { since: 15 },
    centralBody: { r: 16 },
    GM: 17,
    powerUpTimer: 18,
    powerUps: [{ id: 19, x: 20, y: 21, presence: 0.22, t: 23 }],
    gates: [{ id: 24, x: 25, y: 26, t: 27 }],
    platforms: [{ id: 28, x: 29, y: 30, angle: 31, hp: 32, aim: 33, rest: 34, presence: 0.35 }],
    convoys: [{ sent: 36, caught: 37, away: 38, t: 39 }],
    mines: [{ id: 40, x: 41, y: 42, hp: 43, fuse: 44, presence: 0.45 }],
    transports: [{ id: 46, x: 47, y: 48, hp: 49 }],
    wrecks: [{ x: 50, y: 51, vx: 52, vy: 53, angle: 54, by: 55, length: 56 }],
    towed: [57],
    wards: [{ x: 58, y: 59, hp: 60, next: 61 }],
    parts: [{ id: 62, x: 63, y: 64, angle: 65, hp: 66, aim: 67, rest: 68 }],
    ships: [
      {
        id: 69,
        x: 70,
        y: 71,
        vx: 72,
        vy: 73,
        angle: 74,
        crew: 75,
        energy: 76,
        hp: 77,
        limpets: [{ id: 78, x: 79, y: 80 }],
        sideShield: 81,
        recalled: 82,
        spool: { back: { x: 83, y: 84 } },
        flagship: { phase: 85, launch: 86, ram: 87 },
      },
    ],
    projectiles: [{ id: 88, x: 89, y: 90, vx: 91, vy: 92 }],
    drones: [{ id: 93, x: 94, y: 95, vx: 96, vy: 97, captives: 98 }],
    asteroids: [{ id: 99, x: 100, y: 101, vx: 102, vy: 103 }],
  };
}

// Players on two releases with the same PROTOCOL_VERSION compare these, so any change of it needs a new version (src/online/protocol.ts).
test('the fingerprint of a world is the same as in the releases with this PROTOCOL_VERSION', () => {
  assert.equal(hashWorld(oneOfEverything() as Fight), 2301509202);
});

test('so is that of a world with nothing on its way in or out', () => {
  const w = oneOfEverything() as Fight;
  for (const thing of [...w.powerUps, ...w.platforms, ...w.mines]) thing.presence = 1;
  Object.assign(w, { bendingSince: null, bodyChange: null, wrecks: [{ ...w.wrecks[0], by: null }] });
  assert.equal(hashWorld(w), 1469354645);
});
