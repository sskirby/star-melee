// What the HUD calls things (src/ui/hud.ts). What it writes into the page: e2e/ui/hud.spec.ts, e2e/ui/overlays.spec.ts, e2e/ui/power-ups.spec.ts, e2e/ui/touch.*.spec.ts and e2e/render/effects.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel } from '../sim/arena.ts';
import { followCrew, modeNames, statusesUnder, type CrewTrail } from '../../../src/ui/hud.ts';
import type { Drone, Ship } from '../../../src/sim/world/entities.ts';

/** A ship that transforms with its primary ability, which has no name (a tweak can do that). */
function transforming(hull?: string) {
  const { s } = duel('variable_kestrel', 'talon_interceptor');
  s.cfg = {
    ...s.cfg,
    primary: { ...s.cfg.secondary!, name: undefined },
    ...(hull && { model: byId(hull).model }),
  } as typeof s.cfg;
  return s;
}

test('a nameless ability that shows its mode on the hull goes by its key, or Fire on its button', () => {
  assert.deepEqual(modeNames(transforming(), 'primary'), { label: 'Primary', button: 'Fire' });
});

test('a nameless ability whose hull does not show its mode has that after its key, and alone on its button', () => {
  assert.deepEqual(modeNames(transforming('talon_interceptor'), 'primary'), {
    label: 'Primary: Fighter',
    button: 'Fighter',
  });
});

test('an ability that shows its mode on the hull keeps its name', () => {
  assert.deepEqual(modeNames(transforming(), 'secondary'), {
    label: 'Variable Transform',
    button: 'Variable Transform',
  });
});

test('an ability without modes is left as it was drawn', () => {
  assert.equal(modeNames(duel('talon_interceptor', 'variable_kestrel').s, 'secondary'), undefined);
});

/** A drone with 2 of its owner's crew aboard. */
const crewedDrone = (id: number, owner: Ship, more: Partial<Drone> = {}) =>
  ({ id, owner, ab: { crewFromShip: true, droneCrew: 2 }, ...more }) as unknown as Drone;

/**
 * A crew bar followed through a fight: `at` a time, with this many crew aboard and these drones of the ship's out (by id,
 * each with 2 of its crew), says how many crew the pale part reaches.
 */
function crewBar() {
  const { s } = duel('bastion_carrier', 'talon_interceptor');
  let trail: CrewTrail | undefined;
  const at = (time: number, crew: number, drones: number[] = [], ship: Ship = s) => {
    ship.crew = crew;
    const out = drones.map((id) => crewedDrone(id, ship));
    return (trail = followCrew(trail, ship, { time, drones: out })).pale;
  };
  at(0, 30);
  return { s, at };
}

/** ...and a frame every tenth of a second from `from` to `to`, with nothing happening. */
const wait = (at: ReturnType<typeof crewBar>['at'], from: number, to: number, crew: number) => {
  let pale = 0;
  for (let t = from + 0.1; t <= to + 0.001; t += 0.1) pale = at(t, crew);
  return pale;
};

test('the crew that a hit took stay pale for half a second', () => {
  const { at } = crewBar();
  at(0.1, 20);
  assert.equal(wait(at, 0.1, 0.5, 20), 30);
});

test('the pale part then drains away', () => {
  const { at } = crewBar();
  at(0.1, 20);
  assert.equal(wait(at, 0.1, 1.5, 20), 20);
});

test('a pause holds the pale part', () => {
  const { at } = crewBar();
  at(0.1, 20);
  at(0.1, 20);
  assert.equal(at(0.1, 20), 30);
});

test('crew who leave in a drone leave no pale part', () => {
  const { at } = crewBar();
  assert.equal(at(0.1, 28, [5]), 28);
});

test('a launch leaves the pale part of an earlier hit', () => {
  const { at } = crewBar();
  at(0.1, 20);
  assert.equal(at(0.2, 18, [5]), 28);
});

test('a drone of another ship that is turned to this one leaves the pale part', () => {
  const { s } = crewBar(),
    other = { ...s },
    was = followCrew(undefined, Object.assign(s, { crew: 30 }), { time: 0, drones: [] });
  const hit = followCrew(was, Object.assign(s, { crew: 20 }), { time: 0.1, drones: [] });
  const turned = crewedDrone(5, s, { launcher: other });
  assert.equal(followCrew(hit, s, { time: 0.2, drones: [turned] }).pale, 30);
});

test('a hit shows while drones are out', () => {
  const { at } = crewBar();
  at(0.1, 28, [5]);
  assert.equal(at(0.2, 20, [5]), 28);
});

test('a hit in the same frame as a launch shows what the hit took', () => {
  const { at } = crewBar();
  at(0.1, 25, [5]);
  assert.equal(wait(at, 0.1, 0.2, 25), 28);
});

test('a hit just after crew come back shows what it took', () => {
  const { at } = crewBar();
  at(0.1, 34);
  assert.equal(at(0.2, 31), 34);
});

for (const [jump, time] of [
  ['on', 9],
  ['back', 0],
] as const) {
  test(`a jump ${jump} in a replay leaves no pale part`, () => {
    const { at } = crewBar();
    at(0.1, 30);
    assert.equal(at(time, 12), 12);
  });
}

test('another ship in the box starts with no pale part', () => {
  const { s, at } = crewBar();
  assert.equal(at(0.1, 12, [], { ...s }), 12);
});

const under = (status: Partial<Record<'invert' | 'scramble' | 'freeze' | 'shutdown', number>>, alive = true) =>
  statusesUnder({ alive, status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0, ...status } }).map((s) => s.words);

for (const [kind, words] of [
  ['invert', 'Reversed 3'],
  ['scramble', 'Scrambled 3'],
  ['freeze', 'Frozen 3'],
  ['shutdown', 'Shut down 3'],
] as const)
  test(`a ship's box says "${words}" with the seconds left rounded up`, () => {
    assert.deepEqual(under({ [kind]: 2.2 }), [words]);
  });

test('a ship under no status has nothing said of it', () => {
  assert.deepEqual(under({}), []);
});

test('two statuses are told together, the worse first', () => {
  assert.deepEqual(under({ invert: 1, shutdown: 2 }), ['Shut down 2', 'Reversed 1']);
});

test('a reversal is not told beside a scramble, which reverses the helm too', () => {
  assert.deepEqual(under({ invert: 3, scramble: 2 }), ['Scrambled 2']);
});

test('a ship that is gone has no status told', () => {
  assert.deepEqual(under({ freeze: 2 }, false), []);
});
