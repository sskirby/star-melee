// Cues for a refused ability, a shield running out, low crew, a hit and the end of a duel
// (src/sim/fight-cues.ts, src/render/fx/hit-flash.ts and the 'refused' event).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultCue, ShipWatch } from '../../../src/sim/fight-cues.ts';
import { HitGlow } from '../../../src/render/fx/hit-flash.ts';
import { isPowered } from '../../../src/sim/abilities.ts';
import { duel, run, weightless } from './arena.ts';
import type { Input, Slot } from '../../../src/config/types.ts';

/** A duel whose refused presses are noted down. */
function refusals(id: string) {
  const d = duel(id, 'iron_swarm', { rules: weightless }); // or it falls to the surface while a test waits
  const seen: Slot[] = [];
  d.w.onEvent = (e) => { if (e.type === 'refused' && e.id === d.s.id) seen.push(e.slot); };
  return { ...d, seen, play: (seconds: number, input: Partial<Input> = {}) => run(d.w, seconds, [input]) };
}

test('pressing an ability without the energy for it is refused once a press, however long it is held', () => {
  const { s, seen, play } = refusals('bastion_carrier');
  s.energy = 0;
  s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, regenPerSecond: 0 } };
  play(0.5, { primary: true });
  assert.deepEqual(seen, ['primary']);
  play(0.1);
  play(0.5, { primary: true, secondary: true });
  assert.deepEqual(seen, ['primary', 'primary', 'secondary']);
});

test('a shot the ship can pay for is not refused, nor is a held key that empties the battery', () => {
  const { s, seen, play } = refusals('bastion_carrier');
  s.energy = s.cfg.primary!.energyCost * 1.5;
  s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, regenPerSecond: 0 } };
  play(2, { primary: true });
  assert.ok(s.energy < s.cfg.primary!.energyCost, 'ran out');
  assert.deepEqual(seen, []);
});

test('a charged shot is refused too', () => {
  const { s, seen, play } = refusals('red_marlin');
  s.energy = 0;
  play(0.1, { primary: true });
  assert.deepEqual(seen, ['primary']);
});

test('a held ability pressed again just after it ran the battery dry is refused, once a press', () => {
  for (const id of ['zealot_lantern', 'stasis_warden', 'grid_lightjet', 'dominion_wedge']) {
    const { s, seen, play } = refusals(id);
    s.energy = 5;
    for (let i = 0; i < 200 && !s.ranDry.secondary; i++) play(0.1, { secondary: true });
    assert.ok(s.ranDry.secondary, `${id} ran dry`);
    assert.deepEqual(seen, [], `${id}: running dry is no refusal`);
    for (let press = 1; press <= 3; press++) {
      play(0.1); // as long as letting go and pressing again takes: the battery charges a little
      play(0.3, { secondary: true });
      assert.equal(seen.length, press, id);
    }
  }
});

test('a held ability with half a second in the battery is not refused', () => {
  const { s, seen, play } = refusals('zealot_lantern');
  const ab = s.cfg.secondary!;
  assert.ok(ab.type === 'channel');
  s.energy = ab.drainPerSecond / 2;
  play(2, { secondary: true });
  assert.deepEqual(seen, []);
});

test('a key held down through a shutdown is not a new press', () => {
  const { s, seen, play } = refusals('bastion_carrier');
  s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, regenPerSecond: 0 } };
  s.energy = 0;
  play(0.1, { primary: true });
  s.status.shutdown = 0.2;
  play(0.5, { primary: true });
  assert.deepEqual(seen, ['primary']);
});

test('a shield running out is noticed once, and one renewed by a held key not at all', () => {
  const { w, s } = duel('tomb_scythe', 'iron_swarm');
  const watch = new ShipWatch(), cues: string[] = [];
  const play = (seconds: number, input: Partial<Input>) => {
    for (let i = 0; i < seconds / w.dt; i++) { run(w, w.dt, [input]); cues.push(...watch.look([s]).map((c) => c.cue)); }
  };
  play(0.1, { secondary: true });
  assert.ok(s.shield > 0);
  play(3, {});
  assert.deepEqual(cues, ['shieldDown']);
  s.energy = s.cfg.energy.max;
  play(3, { secondary: true });
  assert.ok(s.shield > 0, 'still up');
  assert.deepEqual(cues, ['shieldDown']);
});

test('low crew is noticed as it falls below a quarter, and again only once it has been back to half', () => {
  const { s, t } = duel('bastion_carrier', 'iron_swarm');
  const watch = new ShipWatch();
  const at = (share: number) => { s.crew = s.cfg.crew * share; return watch.look([s, t]).map((c) => c.cue); };
  assert.deepEqual([1, 0.25, 0.24, 0.1, 0.4, 0.2].map(at), [[], [], ['lowCrew'], [], [], []]);
  assert.deepEqual([0.5, 0.2].map(at), [[], ['lowCrew']]);
});

test('the alarm goes by the crew that the host tells of, and a shield by what is on screen', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm'), watch = new ShipWatch(), told = { ...s } as typeof s;
  const look = (seen: number, real: number, shield: number) => {
    Object.assign(s, { crew: s.cfg.crew * seen, shield });
    told.crew = s.cfg.crew * real;
    told.shield = 1;
    return watch.look([s], [told]).map((c) => c.cue);
  };
  assert.deepEqual([look(1, 1, 1), look(0.1, 1, 1), look(1, 0.1, 1), look(1, 0.1, 0)], [[], [], ['lowCrew'], ['shieldDown']]);
});

test('a ship that starts a duel low on crew sets off nothing', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm');
  const watch = new ShipWatch();
  s.crew = 1; s.shield = 1;
  assert.deepEqual(watch.look([s]), []);
});

test('a ship that blows up sets off nothing, though its crew and its shield are gone', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm');
  const watch = new ShipWatch();
  s.shield = 1;
  watch.look([s]);
  s.alive = false; s.crew = 0; s.shield = 0;
  assert.deepEqual(watch.look([s]), []);
});

test('a new world whose ships have the same ids as the last one\'s sets off nothing', () => {
  const [{ s: last }, { s: next }] = [duel('tomb_scythe', 'iron_swarm'), duel('tomb_scythe', 'iron_swarm')];
  const watch = new ShipWatch();
  next.id = last.id; next.shield = 1;
  watch.look([next]);
  watch.reset();
  next.shield = 0; next.crew = 1;
  assert.deepEqual(watch.look([next]), []);
});

for (const [when, winners, here, draw, cue] of [
  ['the player here won', [0], [0], false, 'over'],
  ['the player here lost', [1], [0], false, 'over.loss'],
  ['two players at one keyboard: one of them won', [1], [0, 1], false, 'over'],
  ['nobody here was flying', [1], [], false, 'over'],
  ['the player here won with a partner', [0, 2], [2], false, 'over'],
  ['the pair that the player here is not in won', [0, 2], [1], false, 'over.loss'],
  ['nobody won', [], [0], false, 'over.draw'],
  ['nobody won, and it was a duel that sounds its own end', [], [], true, 'over.duel'],
] as const) test(`the end of a duel sounds like what it means to the players at this screen: ${when}`, () => {
  assert.equal(resultCue([...winners], [...here], draw), cue);
});

const TICK = 1 / 60;
/** The glow's level at each frame of `seconds`, with these hits (frame -> damage) and a beam of 5 crew a second held until frame `beamEnds`. */
function glowOver(seconds: number, hits: Record<number, number>, beamEnds = 0, byBeam = beamEnds > 0): number[] {
  const glow = new HitGlow(), levels: number[] = [];
  for (let i = 0; i < seconds / TICK; i++) { if (hits[i]) glow.hit(hits[i], byBeam); levels.push(glow.level); glow.update(TICK, i < beamEnds ? 5 : 0); }
  return levels;
}

test('one hit lights the hull for about an eighth of a second, brighter the harder it is', () => {
  const light = glowOver(0.5, { 0: 1 }), hard = glowOver(0.5, { 0: 6 });
  assert.ok(light[0] > 0.3 && hard[0] === 1 && light[0] < hard[0]);
  for (const lit of [light, hard]) assert.ok(lit[6] > 0 && lit[8] < 1e-6, `lit until 0.12 s: ${lit.slice(0, 10)}`);
});

test('a volley landing all at once is one flash, not a held beam', () => {
  const glow = new HitGlow();
  for (let i = 0; i < 3; i++) glow.hit(1);
  for (let i = 0; i < 8; i++) glow.update(TICK);
  assert.ok(glow.level < 1e-6, `${glow.level}`);
});

/** A hit every 12 frames, as the Zealot Lantern's projector burns: 5 crew a second. */
const beamHits = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i * 12, 1]));

test('a held beam makes the hull glow steadily rather than flicker, and the glow goes out with the beam', () => {
  const levels = glowOver(3, beamHits, 110);
  const during = levels.slice(0, 110);
  assert.ok(Math.max(...during) - Math.min(...during) < 0.01, `${Math.min(...during)} to ${Math.max(...during)}`);
  assert.ok(during[0] > 0.3);
  assert.ok(levels[110 + 8] < 1e-6, `dark within an eighth of a second: ${levels.slice(110, 120)}`);
});

test('a beam that is still held but has slid off the ship stops lighting it', () => {
  const levels = glowOver(3, beamHits, 180); // the last hit is at frame 108
  assert.ok(levels[108 + 12] > 0.3 && levels[108 + 24] < 1e-6, `${levels.slice(108, 134)}`);
});

test('a shot that hits while a held beam misses is one short flash', () => {
  const levels = glowOver(1, { 0: 6 }, 60, false);
  assert.ok(levels[6] > 0 && levels[8] < 1e-6, `${levels.slice(0, 10)}`);
});

test('a hard hit still flashes above the steady glow', () => {
  const levels = glowOver(1, { 0: 1, 12: 1, 24: 6 }, 60);
  assert.ok(levels[24] === 1 && levels[23] < 0.5 && levels[36] < 0.5 && levels[36] > 0.3);
});

// isPowered: whether a phone's button for the ability is lit or dimmed.
/** A ship with a held ability, and the energy it drains in a second. */
function holder(id: string) {
  const d = refusals(id), ab = d.s.cfg.secondary!;
  assert.ok(ab.type === 'channel');
  return { ...d, drain: ab.drainPerSecond, powered: () => isPowered(d.w, d.s, 'secondary') };
}

for (const id of ['zealot_lantern', 'grid_lightjet']) {
  test(`${id}: a held ability is powered with the energy for it, not with a flicker's worth`, () => {
    const { s, drain, powered } = holder(id);
    s.energy = drain / 10;
    assert.equal(powered(), false);
    s.energy = drain;
    assert.equal(powered(), true);
  });

  /** The ability is being held, and the battery has all but run dry. */
  const lastDrops = () => {
    const h = holder(id);
    h.s.energy = h.drain;
    h.play(h.w.dt, { secondary: true });
    h.s.energy = h.drain / 10;
    h.play(h.w.dt, { secondary: true });
    return h;
  };

  test(`${id}: a held ability stays powered while it runs on its last drops`, () => assert.equal(lastDrops().powered(), true));

  test(`${id}: a held ability that has cut out is dim while it is still held, and powered again once let go`, () => {
    const { w, s, drain, play, powered } = lastDrops();
    s.energy = 0;
    play(w.dt, { secondary: true });
    s.energy = drain * 0.6;
    play(w.dt, { secondary: true });
    assert.equal(s.channel, null);
    assert.equal(powered(), false, 'still held, still cut out');
    play(w.dt);
    assert.equal(powered(), true, 'a new press would work');
  });
}

test('a charging shot or lance, and one out there to burst on release, stay powered on an empty battery', () => {
  for (const id of ['red_marlin', 'shard_lattice', 'veiled_crescent']) {
    const { w, s, play } = refusals(id);
    s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, regenPerSecond: 0 } };
    s.energy = s.cfg.primary!.energyCost;
    play(0.2, { primary: true });
    assert.ok(s.energy < s.cfg.primary!.energyCost);
    assert.equal(isPowered(w, s, 'primary'), true, `${id}: held`);
    play(0.1);
    assert.equal(isPowered(w, s, 'primary'), false, `${id}: let go`);
  }
});
