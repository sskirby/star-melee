// Ships with their signatures, for the tests of those.
import assert from 'node:assert/strict';
import { loadConfig, withChange } from '../../../../src/config/config.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { ability, readJson, shipById } from '../../../support/helpers.ts';
import { byId, duel, run, useAgain, weightless } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';

const shipped = loadConfig(readJson),
  { ships } = shipped;
/** This ship with its signature. */
export const signed = (id: string) => withChange(shipById(ships, id), shipById(ships, id).signature!.change);
/** Both kinds of the ship: as it is, and with its signature. */
export const both = <T>(id: string, played: (cfg: ReturnType<typeof signed>) => T): [T, T] => [
  played(byId(id)),
  played(signed(id)),
];

/** A shot of the ship's, from here with this speed, that nothing steers. */
export const shot = (w: Fight, s: Ship, slot: 'primary' | 'secondary', at: Partial<Projectile>): Projectile =>
  Object.assign(spawnProjectile(w, s, { x: 0, y: 0, angle: s.angle, ab: ability(s.cfg, slot, 'projectile') }), {
    homing: null,
    ...at,
  });

/** A Kestrel in Guardian mode that faces along x, and an enemy of this kind far off. */
export const guardian = (enemy: string, bCfg = byId(enemy)) => {
  const at = duel('variable_kestrel', enemy, { aCfg: signed('variable_kestrel'), bCfg, rules: weightless });
  useAbility(at.w, at.s, 'secondary');
  at.s.angle = 0 as Ship['angle'];
  at.t.x = 900;
  return at;
};

/** A Brawler with its signature that has just pivoted where it is, and an enemy far away. */
export const torn = () => {
  const at = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
  at.t.y = 1500;
  useAbility(at.w, at.s, 'secondary');
  return at;
};

/** A Bastion that has all its fighters out. */
export const launched = (aCfg = signed('bastion_carrier'), enemy = 'talon_interceptor') => {
  const at = duel('bastion_carrier', enemy, { aCfg, rules: weightless });
  at.t.y = 1600;
  for (let i = 0; i < 2; i++) useAgain(at.w, at.s, 'secondary', 36);
  at.s.cd.secondary = 0;
  return at;
};

/** An Ark far from its enemy, with an enemy shot and a drone near it and another shot further off. */
export const besieged = (aCfg: ReturnType<typeof signed>, apart = 1000) => {
  const { w, s, t } = duel('ragnarok_ark', 'bastion_carrier', { aCfg, rules: weightless });
  t.x = apart;
  run(w, 0.02, [{}, { secondary: true }]);
  const [drone] = w.drones;
  Object.assign(drone, { x: s.x + 120, y: s.y });
  const near = shot(w, t, 'primary', { x: s.x - 150, y: s.y, vx: 0, vy: 0 }),
    far = shot(w, t, 'primary', { x: s.x, y: s.y + 400, vx: 0, vy: 0 });
  return { w, s, t, drone, near, far };
};

/** A boarder of the enemy's on the hull. */
export const boarded = (aCfg: ReturnType<typeof signed>) => {
  const { w, s, t, near, far } = besieged(aCfg);
  const boarder = {
    ...w.drones[0],
    id: w.nextId++,
    type: 'boarder' as const,
    owner: t,
    attached: s,
    offX: 20,
    offY: 0,
    drain: 9,
    alive: true,
  };
  w.drones = [boarder];
  return { w, s, near, far, boarder };
};

/** A Fold Navigator that has just teleported in behind its enemy, and where from. */
export const teleported = (aCfg = signed('fold_navigator')) => {
  const { w, s, t } = duel('fold_navigator', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 900;
  const from = { x: s.x, y: s.y };
  run(w, 0.05, [{ secondary: true }]);
  run(w, 0.7);
  assert.ok(w.arena.distance(s, from) > 500, 'it is over there');
  return { w, s, t, from };
};

/** A Polite Disagreement with this many knives round it. */
export const knives = (aCfg: ReturnType<typeof signed>, many = 6, apart = 900) => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = apart;
  for (let i = 0; i < many; i++) {
    useAgain(w, s, 'primary', 32);
    run(w, 0.02);
  }
  s.energy = 32;
  return { w, s, t, out: w.projectiles.filter((p) => p.owner === s) };
};

/** This ship with the Mine layer upgrade. */
export const withMineLayer = (cfg: ReturnType<typeof signed>) =>
  ({ ...cfg, gear: { mineLayer: { damage: 3, triggerRadius: 60, lifetime: 9, every: 0.1 } } }) as typeof cfg;

/** A boarder with captives aboard, on its way home over this distance. */
export const homeward = (captives: number, away = 100) => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
  t.x = 1200;
  run(w, 0.02, [{ secondary: true }]);
  const [d, other] = w.drones;
  other.alive = false;
  Object.assign(d, { x: s.x + away, y: s.y, returning: true, captives, vx: -330, vy: 0 });
  return { w, s, t, d };
};
