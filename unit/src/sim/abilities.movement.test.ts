// Ways of moving and hiding: cloaks, flips, folds and blinks, rewind, holo-fields,
// transforming, dives and the improbability drive.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { ability } from '../../support/helpers.ts';
import { still, weightless, byId, duel, run, hold, withAbility } from './arena.ts';
import type { SimEvent } from '../../../src/sim/sim.ts';
import { degrees, normAngle, radians, toRadians, fromDegrees } from '../../../src/maths/angles.ts';
import { speedOf } from '../../../src/sim/motion.ts';
import { jump } from '../../../src/sim/abilities.ts';
import { makeRng } from '../../../src/maths/util.ts';

test('cloak hides the ship and attacking reveals it', () => {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  for (let i = 0; i < 10; i++) w.step([{}]);
  s.energy = s.cfg.energy.max;
  w.step([{ primary: true }]);
  assert.equal(s.cloak, 0);
});

test("the brawler's flip reverses its course and keeps its nose where it was", () => {
  const brawler = byId('starwing_brawler');
  assert.equal(ability(brawler, 'secondary', 'maneuver').velocity, 'reverse');
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000;
  s.y = 600;
  s.angle = radians(0.4);
  s.vx = 200;
  s.vy = 50;
  s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - 0.4) < 1e-9);
  assert.equal(s.vx, -200);
  assert.equal(s.vy, -50);
});

test('a reversal sends the ship back the way it came whatever its turn', () => {
  const brawler = withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity: 'reverse' });
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000;
  s.y = 600;
  s.angle = radians(0);
  s.vx = 200;
  s.vy = 50;
  s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - Math.PI / 2) < 1e-9);
  assert.equal(s.vx, -200);
  assert.equal(s.vy, -50);
});

test('a velocity-rotating flip turns the ship and its course together', () => {
  const brawler = withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity: 'rotate' });
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000;
  s.y = 600;
  s.angle = radians(0);
  s.vx = 200;
  s.vy = 50;
  s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(s.vx + 50) < 1e-9 && Math.abs(s.vy - 200) < 1e-9);
});

/** The velocity of a ship that flew at (200, 50), after a quarter turn by a maneuver of this kind. */
function courseAfter(velocity: 'keep' | 'stop'): [number, number] {
  const w = new World(still, [withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity })], {
      seed: 1,
    }),
    s = w.ships[0];
  s.vx = 200;
  s.vy = 50;
  s.energy = 99;
  w.useAbility(s, 'secondary');
  return [s.vx, s.vy];
}

test('a flip that keeps its course drifts on as before', () => assert.deepEqual(courseAfter('keep'), [200, 50]));

test('a flip that stops leaves the ship at rest', () => assert.deepEqual(courseAfter('stop'), [0, 0]));

/** What a ship tells the screen and the sound as it uses its special. */
function told(ship: string): string[] {
  const { w } = duel(ship, 'dominion_wedge'),
    events: string[] = [];
  w.onEvent = (e: SimEvent) => {
    events.push(e.type);
  };
  w.step([{ secondary: true }]);
  return events;
}
const SHOWN = { buff: 'wraithsong_corsair', transform: 'variable_kestrel', impact: 'starwing_brawler' };
for (const [event, ship] of Object.entries(SHOWN))
  test(`the special of ${ship} is shown: ${event}`, () => assert.ok(told(ship).includes(event)));

test('a holo-field lets some shots pass through', () => {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  s.cfg = { ...s.cfg, energy: { max: 999, regenPerSecond: 999 } };
  t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 99 };
  let phased = 0,
    hits = 0;
  for (let i = 0; i < 400; i++) {
    t.x = 250;
    t.y = 400;
    t.vx = t.vy = 0;
    s.x = 0;
    s.y = 400;
    s.vx = s.vy = 0;
    s.angle = radians(0);
    t.crew = 99;
    w.step([{ primary: true }]);
    const ev = w.drainEvents();
    phased += ev.filter((e) => e.type === 'phase').length;
    hits += ev.filter((e) => e.type === 'hit' && e.id === t.id).length;
  }
  // evadeChance 0.6: well over half the shots should pass through.
  assert.ok(phased > hits, `phased ${phased}, hit ${hits}`);
  assert.ok(hits > 0);
});

test("folding space lands behind the enemy and keeps the ship's own velocity and facing", () => {
  const { w, s, t } = duel('fold_navigator', 'iron_swarm', { rules: weightless });
  const fold = ability(s.cfg, 'secondary', 'teleport');
  Object.assign(t, { x: 1200, y: -600, angle: toRadians(degrees(90)), vx: 100, vy: 0 });
  Object.assign(s, { angle: toRadians(degrees(200)), vx: -50, vy: 80 });
  let landed = false;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'blink') landed = true;
  };
  w.step([{ secondary: true }]);
  for (let i = 0; i < fold.spoolTime / w.dt + 2 && !landed; i++) w.step([{}]);
  assert.ok(landed);
  const behind = w.arena.pointFrom(t, t.angle, -fold.behindDistance);
  assert.ok(w.arena.distance(s, behind) < 5, `${w.arena.distance(s, behind)} from just behind the enemy`);
  assert.ok(Math.abs(normAngle(s.angle - toRadians(degrees(200)))) < 0.001, 'its own facing');
  assert.deepEqual([s.vx, s.vy].map(Math.round), [-50, 80], 'its own velocity');
});

test('folding space does not find a cloaked enemy: the jump goes somewhere random', () => {
  const landings = [1, 2, 3].map((seed) => {
    const { w, s, t } = duel('fold_navigator', 'kharr_raptor');
    w.rng = makeRng(seed);
    t.x = 1200;
    t.y = -600;
    w.step([{ secondary: true }, { secondary: true }]);
    assert.ok(t.cloak > 0, 'cloaked while the jump spools up');
    const fold = ability(s.cfg, 'secondary', 'teleport');
    for (let i = 0; i < fold.spoolTime / w.dt + 2; i++) w.step([{}]);
    assert.ok(w.arena.distance(s, { x: 0, y: 400 }) > 50, 'it still jumps');
    assert.ok(Math.abs(w.arena.distance(s, t) - fold.behindDistance) > 30, 'not to just behind the enemy');
    return s.x;
  });
  assert.equal(new Set(landings).size, 3, 'and not to the same place each time');
});

test('a shot turned by the effector goes back the way it came if its maker is cloaked', () => {
  const headingOf = (cloaked: boolean) => {
    const { w, s, t } = duel('polite_disagreement', 'kharr_raptor');
    t.x = 700;
    w.step([{}, { primary: true }]);
    const shot = w.projectiles[0];
    Object.assign(shot, { x: s.x, y: s.y + 100, vx: 0, vy: -600 });
    t.cloak = cloaked ? 3 : 0;
    w.step([{ secondary: true }]);
    assert.equal(shot.owner, s);
    return shot.angle;
  };
  assert.ok(Math.abs(headingOf(false)) < 0.3, 'at the enemy it can see, to the right');
  assert.ok(Math.abs(headingOf(true) - Math.PI / 2) < 0.1, 'back up');
});

test('rewind puts the ship back where it was seconds ago', () => {
  const { w, s } = duel('paradox_box', 'iron_swarm');
  s.x = 600;
  s.y = 600;
  s.vx = 100;
  s.vy = 0;
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i < 4 / w.dt; i++) {
    w.step([{}]);
    path.push({ x: s.x, y: s.y });
  }
  const then = path[path.length - 1 - Math.round(ability(s.cfg, 'secondary', 'rewind').seconds / w.dt)];
  s.crew -= 3;
  w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, then) < 10, `${w.arena.distance(s, then)} from where it was`);
  assert.equal(s.crew, s.cfg.crew - 3); // time travel doesn't bring the crew back
});

/** A Variable Kestrel that has just transformed, its key still down. */
function transformed() {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'transform');
  w.step([{ secondary: true }]);
  return { w, s, t, ab };
}

test('a transformation flips once per press, not again while the key is held', () => {
  const { w, s } = transformed();
  assert.equal(s.mode, 1);
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(s.mode, 1);
});

test('a second press transforms a ship back', () => {
  const { w, s } = transformed();
  run(w, 1); // past its cooldown
  w.step([{ secondary: true }]);
  assert.equal(s.mode, 0);
});

test('a transformed ship turns faster', () => {
  const { w, s, ab } = transformed(),
    a0 = s.angle;
  w.step([{ left: true }]);
  assert.ok(Math.abs(s.angle - a0 - fromDegrees(s.cfg.turnRate * ab.turnMultiplier) * w.dt) < 1e-9);
});

test("a transformed ship's gunpod hits harder", () => {
  const { w, s, t, ab } = transformed(),
    gun = ability(s.cfg, 'primary', 'projectile');
  const hits: number[] = [];
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'hit') hits.push(e.amount);
  };
  hold(w, 0.4, [{ primary: true }], s, t);
  assert.ok(hits.length > 0);
  for (const amount of hits) assert.equal(amount, gun.damage * ab.damageMultiplier);
});

test('the gunpod reaches twice as far in fighter mode as in Guardian mode', () => {
  const lasts = (mode: 0 | 1) => {
    const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', {
      aCfg: withAbility('variable_kestrel', 'primary', { jitter: degrees(0) }),
      rules: weightless,
    });
    const gun = ability(s.cfg, 'primary', 'projectile');
    s.y = t.y = 900; // clear of the central body
    t.x = s.x + 700;
    if (mode) {
      w.step([{ secondary: true }]);
      w.step([{}]);
    }
    w.step([{ primary: true }]);
    const { lifetime } = w.projectiles[0];
    hold(w, 1.5, [{}], s, t);
    assert.equal(t.crew, t.cfg.crew - (mode ? 0 : gun.damage * gun.salvo!.count), `mode ${mode}`);
    return lifetime;
  };
  assert.equal(lasts(0), 2 * lasts(1));
});

test('a burst that a transformation falls in goes on as it began, with the damage and the range of the first round', () => {
  for (const mode of [0, 1]) {
    const { w, s } = duel('variable_kestrel', 'dominion_wedge', { rules: weightless });
    if (mode) {
      w.step([{ secondary: true }]);
      run(w, 1, [{}]);
    }
    s.angle = radians(Math.PI / 2); // away from the enemy
    w.step([{ primary: true }]);
    w.step([{ secondary: true }]);
    assert.equal(s.mode, 1 - mode);
    run(w, 0.3, [{}]);
    assert.deepEqual(
      w.projectiles.map((p) => [p.damage, p.lifetime]),
      Array(3).fill(mode ? [2, 0.55] : [1, 1.1]),
    );
  }
});

for (const kind of ['swap', 'petunias', 'whale', 'tea', 'spin', 'jump']) {
  test(`the improbability drive can ${kind}`, () => {
    const cfg = withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
    const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg: cfg });
    t.x = 500;
    t.vx = 80;
    w.step([{}, { secondary: true }]); // a torpedo in flight for the petunias
    assert.equal(w.projectiles.length, 1);
    s.energy = 15;
    const before = { s: [s.x, s.y], t: [t.x, t.y, t.vx, t.angle], rocks: w.asteroids.length };
    let seen: string | null = null;
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'improbable') seen = e.kind;
    };
    w.step([{ secondary: true }]);
    assert.equal(seen, kind);
    if (kind === 'swap') {
      assert.ok(Math.abs(s.x - before.t[0]) < 5 && Math.abs(t.x - before.s[0]) < 5);
    }
    if (kind === 'petunias') assert.equal(w.projectiles.length, 0);
    if (kind === 'whale') assert.equal(w.asteroids.length, before.rocks + 1);
    if (kind === 'tea') assert.ok(s.energy > s.cfg.energy.max - 1);
    if (kind === 'spin') {
      assert.ok(t.vx < 0);
      assert.ok(Math.abs(Math.abs(t.angle - before.t[3]) - Math.PI) < 1e-9);
    }
    if (kind === 'jump') assert.ok(w.arena.distance(s, t) >= ability(cfg, 'secondary', 'improbability').jumpDistance);
  });
}

test('the improbability drive does not find a cloaked enemy: what needs one comes out as tea', () => {
  for (const kind of ['swap', 'petunias', 'whale', 'spin', 'jump'] as const) {
    const cfg = withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
    const { w, s, t } = duel('golden_improbability', 'kharr_raptor', { aCfg: cfg });
    t.x = 500;
    t.vx = 80;
    w.step([{}, { secondary: true }]);
    assert.ok(t.cloak > 0);
    s.energy = 15;
    const seen: SimEvent[] = [];
    w.onEvent = (e) => {
      if (e.type === 'improbable') seen.push(e);
    };
    const vx = t.vx;
    w.step([{ secondary: true }]);
    assert.equal(seen.length, 1);
    assert.ok(seen[0].type === 'improbable' && seen[0].kind === (kind === 'jump' ? 'jump' : 'tea'), kind);
    assert.ok(
      w.arena.distance(seen[0] as { x: number; y: number }, s) < 5,
      `${kind}: shown at the ship that used it, not at the hidden one`,
    );
    assert.ok(
      Math.abs(t.x - 500) < 5 && Math.abs(t.vx - vx) < 5 && t.cloak > 0 && !w.asteroids.length,
      `${kind}: the cloaked ship is left alone`,
    );
  }
});

test('a strong-interaction dive hurts what it passes through', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 200;
  w.step([{ secondary: true }]);
  assert.ok(s.x > 300);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'secondary', 'blink').pathDamage);
});

test('a dive also hurts what the ship overlaps where it sets off and where it lands', () => {
  const dive = ability(byId('teardrop_probe'), 'secondary', 'blink');
  const hurt = (ahead: number) => {
    const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
    t.x = s.x + ahead;
    t.y = s.y;
    w.step([{ secondary: true }]);
    return t.cfg.crew - t.crew;
  };
  const { s, t } = duel('teardrop_probe', 'dominion_wedge');
  const reach = t.r + s.r * 0.7; // how near the path a centre has to be: the dive is a little narrower than the hull
  assert.equal(hurt(dive.distance + reach - 2), dive.pathDamage, 'centre past the landing spot, within reach of it');
  assert.equal(hurt(dive.distance + reach + 2), 0, 'just out of reach of the landing spot');
  assert.equal(hurt(-(reach - 2)), dive.pathDamage, 'centre behind the start, within reach of it');
  assert.equal(hurt(-(reach + 2)), 0, 'just out of reach behind');
});

test('every blink says which ability caused it, whatever else the ship did in the same step', () => {
  const causes = (id: string, slot: 'primary' | 'secondary', patch: object = {}, input: object = {}) => {
    const { w, s, t } = duel(id, 'iron_swarm', { aCfg: withAbility(id, slot, patch) });
    const seen: { id: number; by: string }[] = [];
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'blink') seen.push({ id: e.id, by: e.by.type });
    };
    run(w, 1, [{}]); // (somewhere to rewind to)
    s.energy = s.cfg.energy.max;
    w.useAbility(s, slot);
    run(w, 1, [input]);
    return seen.map((e) => `${e.id === s.id ? 'self' : e.id === t.id ? 'enemy' : '?'}: ${e.by}`);
  };
  assert.deepEqual(
    causes('chrome_raider', 'secondary', {}, { primary: true }),
    ['self: teleport'],
    'firing as the jump lands',
  );
  assert.deepEqual(causes('fold_navigator', 'secondary'), ['self: teleport']);
  assert.deepEqual(causes('teardrop_probe', 'secondary'), ['self: blink']);
  assert.deepEqual(causes('golden_improbability', 'secondary', { effects: [{ kind: 'swap', weight: 1 }] }), [
    'self: improbability',
    'enemy: improbability',
  ]);
  assert.deepEqual(causes('golden_improbability', 'secondary', { effects: [{ kind: 'jump', weight: 1 }] }), [
    'self: improbability',
  ]);
});

test('a cloak runs out after its time', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', { rules: weightless });
  w.step([{ secondary: true }]);
  const { duration } = ability(s.cfg, 'secondary', 'cloak');
  let shown = 0;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'decloak') shown++;
  };
  run(w, duration - 0.1);
  assert.ok(s.cloak > 0 && shown === 0);
  run(w, 0.2);
  assert.deepEqual([s.cloak, shown], [0, 1]);
});

test('being hit reveals a cloaked ship', () => {
  const { w, t } = duel('iron_swarm', 'kharr_raptor');
  w.step([{}, { secondary: true }]);
  run(w, 1, [{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.equal(t.cloak, 0);
});

test('the first shot out of a cloak hits harder, and only the first', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge');
  const { damage } = ability(s.cfg, 'primary', 'projectile');
  const { firstShotMultiplier } = ability(s.cfg, 'secondary', 'cloak');
  const volley = () => {
    w.projectiles = [];
    w.step([{}]);
    s.cd.primary = 0;
    w.step([{ primary: true }]);
    return w.projectiles.map((p) => p.damage);
  };
  w.step([{ secondary: true }]);
  const [first, second] = [volley(), volley()];
  assert.ok(first.length > 0 && second.length > 0);
  assert.ok(
    first.every((d) => d === damage * firstShotMultiplier),
    `${first}`,
  );
  assert.ok(
    second.every((d) => d === damage),
    `${second}`,
  );
});

const boost = { thrustMultiplier: 3, maxSpeedMultiplier: 1.6, turnMultiplier: 2, damageMultiplier: 4, duration: 1.5 };

/** A ship with a buff to use, and ways to measure what the buff changes. */
function withBoost() {
  const { w, s } = duel('iron_swarm', 'dominion_wedge', {
    aCfg: withAbility('iron_swarm', 'secondary', boost),
    rules: weightless,
  });
  const { thrust, turnRate, maxSpeed } = s.cfg;
  /** One step of thrust and one of turning, from rest and clear of the slingshot zone: how much faster and how far round, and the damage of a shot. */
  const measure = () => {
    s.x = -1500;
    s.y = 900;
    s.vx = s.vy = 0;
    s.angle = radians(0);
    s.cd.primary = 0;
    w.projectiles = [];
    w.step([{ thrust: true }]);
    const gained = speedOf(s);
    w.step([{ left: true }]);
    const turned = s.angle;
    w.step([{ primary: true }]);
    return [
      gained / (thrust * w.dt),
      turned / (toRadians(turnRate) * w.dt),
      w.projectiles[0].damage / ability(s.cfg, 'primary', 'projectile').damage,
    ].map((x) => Math.round(x * 1e6) / 1e6);
  };
  /** The speed a second of thrust reaches, over the ship's own top speed. */
  const topSpeed = () => {
    s.x = -1500;
    s.y = 900;
    s.vx = maxSpeed * 0.9;
    s.vy = 0;
    s.angle = radians(0);
    run(w, 1, [{ thrust: true }]);
    return s.vx / maxSpeed;
  };
  return { w, s, measure, topSpeed };
}

test('before its buff a ship thrusts, turns and hits as its config says, up to its own top speed', () => {
  const { measure, topSpeed } = withBoost();
  assert.deepEqual(measure(), [1, 1, 1]);
  assert.ok(Math.abs(topSpeed() - 1) < 1e-9);
});

test('a buff multiplies thrust, turning and damage', () => {
  const { w, measure } = withBoost();
  w.step([{ secondary: true }]);
  assert.deepEqual(measure(), [3, 2, 4]);
});

test('a buff raises top speed', () => {
  const { w, topSpeed } = withBoost();
  w.step([{ secondary: true }]);
  assert.ok(Math.abs(topSpeed() - 1.6) < 1e-9);
});

test('a buff ends after its time', () => {
  const { w, s, measure } = withBoost();
  w.step([{ secondary: true }]);
  run(w, boost.duration + 0.1);
  assert.equal(s.buff, null);
  assert.deepEqual(measure(), [1, 1, 1]);
});

test('phasing out stops the ship dead and lets it hang there, whatever the gravity', () => {
  const { w, s } = duel('veiled_crescent', 'dominion_wedge');
  s.vx = 200;
  s.vy = -100;
  w.useAbility(s, 'secondary');
  const { x, y } = s;
  run(w, ability(s.cfg, 'secondary', 'buff').duration - 0.1);
  assert.deepEqual([s.x, s.y], [x, y]);
  run(w, 0.5);
  assert.ok(s.y < y, 'falls again afterwards');
});

test('a blink always lands clear of the central body, and wraps round the arena', () => {
  const { w, s } = duel('umbral_weaver', 'dominion_wedge');
  const { distance } = ability(s.cfg, 'secondary', 'blink');
  let carried = 0;
  for (let from = 130; from <= 560; from += 10) {
    for (let off = -30; off <= 30; off += 5) {
      Object.assign(s, { x: -from, y: 0, vx: 0, vy: 0, angle: toRadians(degrees(off)), energy: 99 });
      s.cd.secondary = 0;
      assert.ok(w.useAbility(s, 'secondary'));
      const gap = w.arena.distance(s, w.centralBody) - w.centralBody.r - s.r;
      assert.ok(gap > 0, `from ${from} away, ${off} degrees off: ${gap}`);
      const jumped = Math.hypot(s.x + from, s.y);
      assert.ok(jumped > distance - 1e-6);
      if (jumped > distance + 1) carried++;
    }
  }
  assert.ok(carried > 50, `${carried} would have landed in it`);
  Object.assign(s, { x: w.arena.width / 2 - 100, y: 600, angle: radians(0), energy: 99 });
  s.cd.secondary = 0;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.x - (-w.arena.width / 2 + distance - 100)) < 1e-6, `${s.x}`);
});

test('a ship is untouchable for a moment after a blink or a rewind', () => {
  for (const [id, type] of [
    ['umbral_weaver', 'blink'],
    ['paradox_box', 'rewind'],
  ] as const) {
    const { w, s } = duel(id, 'dominion_wedge');
    run(w, 1);
    s.energy = 99;
    w.useAbility(s, 'secondary');
    w.damageShip(s, 5);
    assert.equal(s.crew, s.cfg.crew, id);
    run(w, ability(s.cfg, 'secondary', type).invulnerableTime + 0.05);
    w.damageShip(s, 5);
    assert.equal(s.crew, s.cfg.crew - 5, `${id}, once it wears off`);
  }
});

test('jumps land clear of the central body, and random ones away from the enemy too', () => {
  const { w, s, t } = duel('chrome_raider', 'dominion_wedge');
  const random = ability(s.cfg, 'secondary', 'teleport');
  const clear = () => w.arena.distance(s, w.centralBody) - w.centralBody.r - s.r;
  for (let i = 0; i < 3000; i++) {
    Object.assign(t, { x: w.rng.range(-2400, 2400), y: w.rng.range(-1350, 1350) });
    jump(w, s, random, random);
    assert.ok(clear() > 100, `jump ${i}: ${clear()} from the central body`);
    assert.ok(
      w.arena.distance(s, t) >= random.minDistanceFromEnemy,
      `jump ${i}: ${w.arena.distance(s, t)} from the enemy`,
    );
  }
  // Behind an enemy flying away from the planet is inside the planet: the jump goes somewhere else instead.
  const fold = ability(byId('fold_navigator'), 'secondary', 'teleport');
  for (let deg = 0; deg < 360; deg += 10) {
    const out = toRadians(degrees(deg));
    for (const from of [150, 220, 300]) {
      Object.assign(t, { ...w.arena.pointFrom(w.centralBody, out, from), angle: out });
      jump(w, s, fold, fold);
      assert.ok(clear() > 0, `enemy ${from} out at ${deg} degrees: ${clear()}`);
      assert.ok(w.arena.distance(s, t) >= fold.minDistanceFromEnemy);
    }
  }
});

test('rewinding wipes out the stretch of history it undid', () => {
  const { w, s } = duel('paradox_box', 'dominion_wedge', { rules: weightless });
  s.x = -1000;
  s.y = 600;
  s.vx = 200;
  run(w, 4);
  s.energy = 99;
  w.useAbility(s, 'secondary');
  const landed = { x: s.x, y: s.y };
  s.vx = 0;
  s.vy = 200;
  run(w, 1);
  s.energy = 99;
  w.useAbility(s, 'secondary');
  // Only a second has passed since, so it goes back to where it landed, not into the undone flight.
  assert.ok(w.arena.distance(s, landed) < 30, `${w.arena.distance(s, landed)} from where it landed`);
});

test('the improbability drive picks its effects by their weights', () => {
  const effects = [
    { kind: 'tea', weight: 0 },
    { kind: 'spin', weight: 3 },
    { kind: 'petunias', weight: 1 },
  ];
  const { w, s } = duel('golden_improbability', 'dominion_wedge', {
    aCfg: withAbility('golden_improbability', 'secondary', { effects }),
  });
  const seen: Record<string, number> = { tea: 0, spin: 0, petunias: 0 };
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'improbable') seen[e.kind]++;
  };
  for (let i = 0; i < 400; i++) {
    s.energy = 99;
    s.cd.secondary = 0;
    w.useAbility(s, 'secondary');
  }
  assert.equal(seen.tea, 0);
  assert.ok(seen.petunias > 60 && seen.petunias < 140, `a quarter of 400: ${seen.petunias}`);
});
