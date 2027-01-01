// Shots that meet: what is shot down, what flies on, and what a shot does where it shoots another down.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { weightless, byId, duel, run, withAbility, put, crewLost, eventsOf } from '../arena.ts';
import { gather, shotsOf } from '../projectile/projectile.set-up.ts';
import type { Slot } from '../../../../src/config/types.ts';

test('two shots that can be shot down take each other out', () => {
  const { w, s, t } = duel('talon_interceptor', 'talon_interceptor');
  w.useAbility(s, 'secondary');
  w.useAbility(t, 'secondary');
  const [a, b] = w.projectiles;
  Object.assign(a, { x: 0, y: 900 });
  Object.assign(b, { x: a.r + b.r, y: 900 });
  w.collide();
  assert.deepEqual([a.alive, b.alive], [false, false]);
});

/** A Teardrop whose needles pierce but can't be shot down, which only a mod has. */
const unstopped = withAbility('teardrop_probe', 'primary', { stoppedByShots: false });

/** Puts player 1's shot in the middle of two of player 2's, and says what is left. `first`: which of them fired first. */
function meetsTwo(id: string, slot: Slot, enemy: string, enemySlot: Slot, { first = true, aCfg = byId(id) } = {}) {
  const { w, s, t } = duel(id, enemy, { aCfg, rules: weightless });
  const fire = [
    () => w.useAbility(s, slot),
    () => {
      w.useAbility(t, enemySlot);
      t.cd[enemySlot] = 0;
      w.useAbility(t, enemySlot);
    },
  ];
  for (const f of first ? fire : fire.reverse()) f();
  gather(w, { x: 0, y: 900 });
  const [shot] = shotsOf(w, s);
  w.collide();
  return { shot, left: shotsOf(w, t).filter((p) => p.alive).length };
}

test('a bolt that shoots down a missile is used up, whichever of them was fired first', () => {
  for (const first of [true, false]) {
    const bolt = meetsTwo('talon_interceptor', 'primary', 'talon_interceptor', 'secondary', { first });
    assert.deepEqual([bolt.shot.alive, bolt.left], [false, 1], 'a bolt stops at the first missile');
  }
});

test('a bolt that shoots down a mine is used up', () => {
  const mine = meetsTwo('talon_interceptor', 'primary', 'mine_layer', 'secondary');
  assert.deepEqual([mine.shot.alive, mine.left], [false, 1], 'and at the first mine');
});

test('flak that shoots down a missile flies on', () => {
  const flak = meetsTwo('torch_corvette', 'primary', 'talon_interceptor', 'secondary');
  assert.deepEqual([flak.shot.alive, flak.left], [true, 0]);
});

test('a piercing shot that shoots down a missile flies on', () => {
  const piercing = meetsTwo('teardrop_probe', 'primary', 'talon_interceptor', 'secondary', { aCfg: unstopped });
  assert.deepEqual([piercing.shot.alive, piercing.left], [true, 0]);
});

test('fast shots that fly at each other never skip past one another between two steps', () => {
  for (const id of ['teardrop_probe', 'talon_interceptor'])
    for (const beside of [0, 5])
      for (let start = 0; start < 20; start++) {
        const { w, s, t } = duel('teardrop_probe', id, { rules: weightless });
        w.useAbility(s, 'primary');
        w.useAbility(t, 'primary');
        const [needle] = shotsOf(w, s),
          [shot] = shotsOf(w, t);
        w.projectiles = [needle, shot];
        put(needle, 0, 900, { vx: 900 });
        put(shot, 200 + start * 0.8, 900 + beside, { vx: -900 });
        run(w, 0.2);
        assert.deepEqual([needle.alive, shot.alive], [false, false], `${id}, ${beside} beside, from ${shot.x}`);
      }
});

/** Player 1's shot where player 2's needle is: which are left. */
function meetsNeedle(id: string, slot: Slot = 'primary', { first = true, aCfg = byId(id) } = {}) {
  const { w, s, t } = duel(id, 'teardrop_probe', { aCfg, rules: weightless });
  const fire = [() => w.useAbility(s, slot), () => w.useAbility(t, 'primary')];
  for (const f of first ? fire : fire.reverse()) f();
  const [shot] = shotsOf(w, s),
    [needle] = shotsOf(w, t);
  w.projectiles = w.projectiles.filter((p) => p === shot || p === needle); // (some fire several)
  gather(w, { x: 0, y: 900 });
  w.collide();
  return [shot.alive, needle.alive];
}
/** Whether the other shot and then the needle are left when they meet. */
const MEETINGS: [string, () => boolean[], boolean[]][] = [
  [
    'a needle and a bolt fired before it take each other out',
    () => meetsNeedle('talon_interceptor', 'primary', { first: true }),
    [false, false],
  ],
  [
    'a needle and a bolt fired after it take each other out',
    () => meetsNeedle('talon_interceptor', 'primary', { first: false }),
    [false, false],
  ],
  ['two needles take each other out', () => meetsNeedle('teardrop_probe'), [false, false]],
  ['a needle and a missile take each other out', () => meetsNeedle('talon_interceptor', 'secondary'), [false, false]],
  [
    'a shot that pierces flies on through a needle',
    () => meetsNeedle('teardrop_probe', 'primary', { aCfg: unstopped }),
    [true, false],
  ],
  ['flak flies on through a needle', () => meetsNeedle('torch_corvette'), [true, false]],
];
for (const [name, met, left] of MEETINGS) test(name, () => assert.deepEqual(met(), left));

test('a beam destroys the first needle in its way, and stops there', () => {
  const { w, s, t } = duel('nova_ascendant', 'teardrop_probe', { rules: weightless });
  w.useAbility(t, 'primary');
  const [needle] = w.projectiles;
  put(needle, 125, 400);
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.equal(needle.alive, false);
  assert.equal(crewLost(t), 0);
});

/** A shot that meets an enemy missile, and what is left of the two. */
function meetsMissile(id: string, slot: Slot, aCfg = byId(id), enemy = 'talon_interceptor') {
  const { w, s, t } = duel(id, enemy, { aCfg, rules: weightless });
  w.useAbility(s, slot);
  const [shot] = w.projectiles;
  w.useAbility(t, 'secondary');
  gather(w, { x: 0, y: 900 });
  w.collide();
  const [missile] = shotsOf(w, t);
  return { w, shot, missile };
}

test('a gravity charge that shoots a missile down leaves its well there', () => {
  const { w, shot, missile } = meetsMissile('singularity_frigate', 'secondary');
  assert.deepEqual([shot.alive, missile.alive, w.wells.length], [false, false, 1]);
});

test('a storm that shoots a missile down starts there', () => {
  const { w, shot, missile } = meetsMissile('psion_arbiter', 'secondary');
  assert.deepEqual([shot.alive, missile.alive, w.zones.length], [false, false, 1]);
});

test('a disruptor that shoots a missile down goes off there', () => {
  const { w, shot, missile } = meetsMissile('formic_breaker', 'secondary');
  assert.deepEqual([shot.alive, missile.alive], [false, false]);
  assert.ok(eventsOf(w, 'explosion').some((e) => e.what === 'blast'));
});

test('a disc that shoots a missile down turns back', () => {
  const { shot, missile } = meetsMissile('grid_lightjet', 'primary');
  assert.deepEqual([shot.alive, shot.returning, missile.alive], [true, true, false]);
});

test('a bomb on a timer flies on past a missile', () => {
  const { shot, missile } = meetsMissile('ragnarok_ark', 'secondary');
  assert.deepEqual([shot.alive, missile.alive], [true, false]);
});

// Two that only a mod has.
test('a mine for a ship flies on past a missile', () => {
  const { shot, missile } = meetsMissile(
    'mine_layer',
    'secondary',
    withAbility('mine_layer', 'secondary', { shootable: false }),
  );
  assert.deepEqual([shot.alive, missile.alive], [true, false]);
});

test('a shell that hits a missile bursts there', () => {
  const { w, shot, missile } = meetsMissile(
    'bastion_carrier',
    'primary',
    withAbility('bastion_carrier', 'primary', { destroysProjectiles: false }),
  );
  assert.deepEqual([shot.alive, missile.alive, w.zones.length], [false, false, 1]);
});

test('a nova bomb that is hit goes off, and its blast takes what the shot carried with it', () => {
  const { w, shot, missile } = meetsMissile('singularity_frigate', 'secondary', undefined, 'nova_ascendant');
  assert.deepEqual([shot.alive, missile.alive, w.wells.length], [false, false, 0]);
});

// Which only a mod has.
test('a flak shell that can be shot down bursts when it is hit, and takes what the shot carried with it', () => {
  const { w, s, t } = duel('singularity_frigate', 'bastion_carrier', {
    bCfg: withAbility('bastion_carrier', 'primary', { destroysProjectiles: false, shootable: true }),
    rules: weightless,
  });
  w.useAbility(s, 'secondary');
  w.useAbility(t, 'primary');
  gather(w, { x: 0, y: 900 });
  w.collide();
  assert.deepEqual([w.zones.length, w.wells.length], [1, 0]);
});
