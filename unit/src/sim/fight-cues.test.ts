// Cues for a refused ability, a shield running out, low crew, a hit and the end of a duel
// (src/sim/fight-cues.ts and the 'refused' event).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultCue, ShipWatch } from '../../../src/sim/fight-cues.ts';
import { isPowered } from '../../../src/sim/abilities/use.ts';
import { duel, run, eventsOf, weightless } from './arena.ts';
import type { Input } from '../../../src/config/types.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/world.ts';

/** A duel with the means to hold keys of the first ship, and to tell which of its presses were refused. */
function refusals(id: string) {
  const d = duel(id, 'iron_swarm', { rules: weightless }); // or it falls to the surface while a test waits
  return {
    ...d,
    refused: () =>
      eventsOf(d.w, 'refused')
        .filter((e) => e.id === d.s.id)
        .map((e) => e.slot),
    play: (seconds: number, input: Partial<Input> = {}) => run(d.w, seconds, [input]),
  };
}

/** This ship's battery doesn't charge from now on. */
const stopRecharging = (ship: Ship) => {
  ship.cfg = { ...ship.cfg, energy: { ...ship.cfg.energy, regenPerSecond: 0 } };
};

test('pressing an ability without the energy for it is refused once a press, however long it is held', () => {
  const { s, refused, play } = refusals('bastion_carrier');
  s.energy = 0;
  stopRecharging(s);
  play(0.5, { primary: true });
  assert.deepEqual(refused(), ['primary']);
  play(0.1);
  play(0.5, { primary: true, secondary: true });
  assert.deepEqual(refused(), ['primary', 'primary', 'secondary']);
});

test('a shot the ship can pay for is not refused, nor is a held key that empties the battery', () => {
  const { s, refused, play } = refusals('bastion_carrier');
  s.energy = s.cfg.primary!.energyCost * 1.5;
  stopRecharging(s);
  play(2, { primary: true });
  assert.ok(s.energy < s.cfg.primary!.energyCost, 'ran out');
  assert.deepEqual(refused(), []);
});

test('a charged shot is refused too', () => {
  const { s, refused, play } = refusals('red_marlin');
  s.energy = 0;
  play(0.1, { primary: true });
  assert.deepEqual(refused(), ['primary']);
});

for (const id of ['zealot_lantern', 'stasis_warden', 'grid_lightjet', 'dominion_wedge'])
  test(`${id}: a held ability pressed again just after it ran the battery dry is refused, once a press`, () => {
    const { s, refused, play } = refusals(id);
    s.energy = 5;
    for (let i = 0; i < 200 && !s.ranDry.secondary; i++) play(0.1, { secondary: true });
    assert.ok(s.ranDry.secondary, `${id} ran dry`);
    assert.deepEqual(refused(), [], `${id}: running dry is no refusal`);
    for (let press = 1; press <= 3; press++) {
      play(0.1); // as long as letting go and pressing again takes: the battery charges a little
      play(0.3, { secondary: true });
      assert.equal(refused().length, press, id);
    }
  });

test('a held ability with half a second in the battery is not refused', () => {
  const { s, refused, play } = refusals('zealot_lantern');
  const ab = s.cfg.secondary!;
  assert.ok(ab.type === 'channel');
  s.energy = ab.drainPerSecond / 2;
  play(2, { secondary: true });
  assert.deepEqual(refused(), []);
});

test('a key held down through a shutdown is not a new press', () => {
  const { s, refused, play } = refusals('bastion_carrier');
  stopRecharging(s);
  s.energy = 0;
  play(0.1, { primary: true });
  s.status.shutdown = 0.2;
  play(0.5, { primary: true });
  assert.deepEqual(refused(), ['primary']);
});

/** A watch on a ship that notes down every cue it gives, looking after every step that is played. */
function watched(w: Fight, s: Ship) {
  const watch = new ShipWatch(),
    cues: string[] = [];
  const play = (seconds: number, input: Partial<Input>) => {
    for (let i = 0; i < seconds / w.dt; i++) {
      w.step([input]);
      cues.push(...watch.look([s]).map((c) => c.cue));
    }
  };
  return { cues, play };
}

test('a shield running out is noticed once, and one renewed by a held key not at all', () => {
  const { w, s } = duel('tomb_scythe', 'iron_swarm');
  const { cues, play } = watched(w, s);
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
  const at = (share: number) => {
    s.crew = s.cfg.crew * share;
    return watch.look([s, t]).map((c) => c.cue);
  };
  assert.deepEqual([1, 0.25, 0.24, 0.1, 0.4, 0.2].map(at), [[], [], ['lowCrew'], [], [], []]);
  assert.deepEqual([0.5, 0.2].map(at), [[], ['lowCrew']]);
});

test('the alarm goes by the crew that the host tells of, and a shield by what is on screen', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm'),
    watch = new ShipWatch(),
    told = { ...s } as typeof s;
  const look = (seen: number, real: number, shield: number) => {
    Object.assign(s, { crew: s.cfg.crew * seen, shield });
    told.crew = s.cfg.crew * real;
    told.shield = 1;
    return watch.look([s], [told]).map((c) => c.cue);
  };
  assert.deepEqual(
    [look(1, 1, 1), look(0.1, 1, 1), look(1, 0.1, 1), look(1, 0.1, 0)],
    [[], [], ['lowCrew'], ['shieldDown']],
  );
});

test('a ship that starts a duel low on crew sets off nothing', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm');
  const watch = new ShipWatch();
  s.crew = 1;
  s.shield = 1;
  assert.deepEqual(watch.look([s]), []);
});

test('a ship that blows up sets off nothing, though its crew and its shield are gone', () => {
  const { s } = duel('tomb_scythe', 'iron_swarm');
  const watch = new ShipWatch();
  s.shield = 1;
  watch.look([s]);
  s.alive = false;
  s.crew = 0;
  s.shield = 0;
  assert.deepEqual(watch.look([s]), []);
});

test("a new world whose ships have the same ids as the last one's sets off nothing", () => {
  const [{ s: last }, { s: next }] = [duel('tomb_scythe', 'iron_swarm'), duel('tomb_scythe', 'iron_swarm')];
  const watch = new ShipWatch();
  next.id = last.id;
  next.shield = 1;
  watch.look([next]);
  watch.reset();
  next.shield = 0;
  next.crew = 1;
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
] as const)
  test(`the end of a duel sounds like what it means to the players at this screen: ${when}`, () => {
    assert.equal(resultCue([...winners], [...here], { moreToCome: draw }), cue);
  });

// isPowered: whether a phone's button for the ability is lit or dimmed.
/** A ship with a held ability, and the energy it drains in a second. */
function holder(id: string) {
  const d = refusals(id),
    ab = d.s.cfg.secondary!;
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

  test(`${id}: a held ability stays powered while it runs on its last drops`, () =>
    assert.equal(lastDrops().powered(), true));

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

for (const id of ['red_marlin', 'shard_lattice', 'veiled_crescent'])
  test(`${id}: a charging shot or lance, and one out there to burst on release, stays powered on an empty battery`, () => {
    const { w, s, play } = refusals(id);
    stopRecharging(s);
    s.energy = s.cfg.primary!.energyCost;
    play(0.2, { primary: true });
    assert.ok(s.energy < s.cfg.primary!.energyCost);
    assert.equal(isPowered(w, s, 'primary'), true, `${id}: held`);
    play(0.1);
    assert.equal(isPowered(w, s, 'primary'), false, `${id}: let go`);
  });
