// What ships' signatures (`signature` in config/ships) have in common in the fight, and those of a few ships with no file of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../../src/config/config.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { ability, readJson } from '../../../support/helpers.ts';
import { byId, duel, run, put, crewLost, decoyAt, weightless, withAbility, seated, sendWorld } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import type { Input } from '../../../../src/config/types.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { signed, both, shot, torn, knives, homeward } from './signatures.set-up.ts';
import { ownSide } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

const shipped = loadConfig(readJson),
  { ships } = shipped;

/** A world with a tear, a side shield that has taken a hit, and fighters called back. */
function marked() {
  const { w, s } = torn();
  s.sideShield = 2;
  s.recalled = true;
  return { w, s };
}

test('what these leave on a ship or in the world comes along in a snapshot', () => {
  const { w } = marked();
  const other = duel('starwing_brawler', 'talon_interceptor', {
    aCfg: signed('starwing_brawler'),
    rules: weightless,
  }).w;
  sendWorld(w, other);
  assert.deepEqual([other.ships[0].sideShield, other.ships[0].recalled, other.zones[0].pace], [2, true, 0.35]);
});

test('a side shield and fighters called back count in the fingerprint of the world', () => {
  const { w, s } = marked();
  const hash = hashWorld(w);
  s.sideShield = 1;
  assert.notEqual(hashWorld(w), hash);
  s.sideShield = 2;
  s.recalled = false;
  assert.notEqual(hashWorld(w), hash);
});

test('a setting of these that is left out changes nothing', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', {
    aCfg: withAbility('talon_interceptor', 'secondary', {}),
  });
  const p = shot(w, s, 'secondary', {});
  assert.deepEqual([p.piercesRocks, p.hitPoints, p.hits], [false, 1, null]);
});

test('Last word: the Subverter sends every circling knife at the enemy at once, from out of their reach', () => {
  const [plain, word] = both('polite_disagreement', (aCfg) => {
    const { w, s, t, out } = knives(aCfg);
    run(w, 0.02, [{ secondary: true }]);
    const off = out.filter((p) => p.launched).length;
    run(w, 3);
    return [out.length, off, crewLost(t) > 0, s.alive];
  });
  assert.deepEqual(
    [plain, word],
    [
      [6, 0, false, true],
      [6, 6, true, true],
    ],
  );
});

test('Last word: the knives stay where they are if there is nobody to see', () => {
  const { w, t, out } = knives(signed('polite_disagreement'));
  t.cloak = 5;
  run(w, 0.02, [{ secondary: true }]);
  assert.equal(
    out.some((p) => p.launched),
    false,
  );
});

test('Last word: the knives go for a decoy', () => {
  const { w, s, t, out } = knives(signed('polite_disagreement'));
  decoyAt(w, t, { x: s.x, y: s.y + 700 }, 9);
  run(w, 0.02, [{ secondary: true }]);
  assert.ok(
    out.every((p) => p.launched && p.vy > 200),
    'up to the decoy',
  );
});

test('Long web: the web reaches twice as far', () => {
  const [plain, long] = both('stasis_warden', (cfg) => ability(cfg, 'secondary', 'channel').range);
  assert.equal(long, 2 * plain);
});

test('captives count in the fingerprint of the world', () => {
  const { w, d } = homeward(2),
    before = hashWorld(w);
  d.captives = 3;
  assert.notEqual(hashWorld(w), before);
});

test('every ship has a signature, one that fits it as the game ships it', () => {
  assert.deepEqual(
    ships.filter((s) => !s.signature).map((s) => s.id),
    [],
  );
});

test("Last word: only the ship's own knives go", () => {
  const { w, s, t, out } = knives(signed('polite_disagreement'), 2),
    theirs = Object.assign(
      spawnProjectile(w, t, { x: t.x, y: t.y, angle: t.angle, ab: ability(s.cfg, 'primary', 'projectile') }),
      { lifetime: 99 },
    );
  useAbility(w, s, 'secondary');
  assert.deepEqual([out.every((p) => p.launched), theirs.launched], [true, false]);
});

/**
 * A ship in this seat uses its ability as a Red Marlin, off to its right, launches a decoy, with a Wedge to its left:
 * which of its shots head left.
 */
function shotsAsADecoyLaunches(id: string, slot: 'primary' | 'secondary', seat: 0 | 2): boolean[] {
  const others = [byId('red_marlin'), byId('dominion_wedge')],
    cfgs = seat ? [...others, signed(id)] : [signed(id), ...others],
    w = new Fight(weightless, seated(cfgs, { sides: [0, 1, 2].map(shipNumber).map(ownSide) }), { seed: 2 });
  const s = w.ships[seat],
    marlin = w.ships.find((x) => x.cfg.id === 'red_marlin')!,
    wedge = w.ships.find((x) => x.cfg.id === 'dominion_wedge')!;
  put(s, 0, 400, { angle: radians(0) });
  put(marlin, 700, 400);
  put(wedge, -550, 400);
  if (slot === 'secondary') {
    useAbility(w, s, 'primary');
    s.energy = 32;
  }
  const keys = new Map<Ship, Partial<Input>>([
    [marlin, { secondary: true }],
    [s, { [slot]: true }],
  ]);
  w.step(w.ships.map((x) => keys.get(x) ?? {}));
  assert.ok(w.drones.length, 'there is a decoy');
  return w.projectiles.filter((p) => p.owner === s).map((p) => p.vx < -100);
}

for (const [what, id, slot] of [
  ['missile', 'hex_bloom', 'primary'],
  ['knife', 'polite_disagreement', 'secondary'],
] as const)
  test(`a decoy launched in the same step draws no ${what}, whoever is player 1`, () => {
    assert.deepEqual([shotsAsADecoyLaunches(id, slot, 0), shotsAsADecoyLaunches(id, slot, 2)], [[true], [true]]);
  });
