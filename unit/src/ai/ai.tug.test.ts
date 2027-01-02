// How computer pilots fight over a wreck (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { goalOf } from '../../../src/sim/missions/tug.ts';
import { byId, calm, put } from '../sim/arena.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { fromDegrees, radians, turned } from '../../../src/maths/angles.ts';
import { fight, towedByEnemy } from '../sim/missions/tug.set-up.ts';
import { otherSide, OURS, type Side, THEIRS } from '../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** Ten fights of computers, each for up to 90 seconds: when the wreck was first hooked in each, and how often each side towed it home. */
function tenFights() {
  const by = [0, 0],
    hooks: number[] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const w = fight({ rules: game, seed }),
      pilots = w.ships.map((s) => new AIPilot(w, s, 'normal'));
    let first = 0;
    while (!w.over && w.time < 90) {
      w.step(pilots.map((p) => p.update()));
      if (w.wrecks[0]?.by && !first) first = w.time;
    }
    hooks.push(first);
    if (w.towedBy !== null) by[w.towedBy]++;
  }
  return { hooks, by };
}

// (One test for what ten whole fights show, as flying them takes seconds.)
test('computers fetch the wreck and tow it home', () => {
  const { hooks, by } = tenFights();
  assert.ok(
    hooks.every((t) => t > 0 && t < 15),
    `${hooks}`,
  );
  assert.ok(by[0] + by[1] >= 8, `${by} of 10 towed home, as nobody can be hurt`);
});

test('a computer goes for the enemy that tows the wreck, before one that is nearer', () => {
  const { w, a, c } = towedByEnemy();
  assert.equal(new AIPilot(w, a, 'normal').wreckThief(), c);
});

for (const [ship, what, reach] of [
  ['dominion_wedge', 'tractor', 600],
  ['stasis_warden', 'web', 400],
] as const) {
  test(`a computer uses no ${what} on the enemy that tows the wreck while another is nearer, which it would grip instead`, () => {
    const { w, a, c, d } = towedByEnemy(),
      holds = () => new AIPilot(w, a, 'normal').think().secondary;
    a.cfg = byId(ship);
    a.energy = a.cfg.energy.max;
    put(a, 0, 1100, { angle: radians(0) });
    put(c, reach, 1100, { angle: radians(0) });
    put(d, -reach - 50, 1100, { angle: radians(0) });
    assert.equal(holds(), true);
    w.arena.place(d, -reach + 50, 1100);
    assert.equal(holds(), false);
  });
}

test("a computer doesn't go for one of its own side that tows the wreck", () => {
  const { w, d } = towedByEnemy();
  assert.equal(new AIPilot(w, d, 'normal').wreckThief(), null);
});

test("a computer doesn't fetch a wreck that an enemy tows", () => {
  const { w, a } = towedByEnemy();
  assert.equal(new AIPilot(w, a, 'normal').wreckToFetch(), null);
});

/** Whether the wreck, which starts beyond the central body this far above its middle, is towed home by this ship's computer. */
function towsHomeRound(cfg: ShipConfig, up: number): number | null {
  const w = fight({
      falls: true,
      rules: calm,
      teamFleets: [
        [cfg, B],
        [B, A],
      ],
    }),
    [s] = w.ships,
    pilot = new AIPilot(w, s, 'normal'),
    body = w.centralBody;
  const side = Math.sign(w.arena.dx(goalOf(w, OURS)!, body));
  put(w.wreck, side * (body.r + 500), up);
  put(s, w.wreck.x + side * 100, w.wreck.y);
  for (let i = 0; !w.over && i < 90 / w.dt; i++) w.step([pilot.update()]);
  return w.towedBy;
}

for (const [cfg, where, up] of [
  [A, 'above', 40],
  [A, 'below', -40],
  [B, 'above', 40],
  [byId('starwing_brawler'), 'below', -40],
] as const) {
  test(`a computer ${cfg.name} tows the wreck round the central body from ${where} its middle, and not into it`, () => {
    assert.equal(towsHomeRound(cfg, up), 0);
  });
}

/** Flies the ships until somebody has the wreck home, or for so long: only `pilot`'s ship is flown. */
function towAlone(w: ReturnType<typeof fight>, pilot: AIPilot, done: () => boolean) {
  while (!done()) w.step(w.ships.map((one) => (one === pilot.ship ? pilot.update() : {})));
}

/** Which side the wreck counts for when a computer of `side` tows it from this far short of the others' gate, drifting so. */
function towedPastTheirGate(side: Side, y: number, [vx, vy]: [number, number]): number | null {
  const w = fight({ rules: calm }),
    s = w.ships[side * 2],
    pilot = new AIPilot(w, s, 'normal'),
    bad = goalOf(w, otherSide(side))!,
    out = Math.sign(w.arena.dx(w.centralBody, bad));
  for (const one of w.ships) w.arena.place(one, 0, 1200);
  w.arena.place(w.wreck, bad.x - out * 700, y);
  w.arena.place(s, w.wreck.x - out * 90, y);
  for (const one of [w.wreck, s]) Object.assign(one, { vx: out * vx, vy });
  towAlone(w, pilot, () => w.over || w.time >= 90);
  return w.towedBy;
}

const PAST_THEIR_GATE: [string, number, [number, number]][] = [
  ['that is below the short way home', 150, [0, 0]],
  ['that is above the short way home', -150, [0, 0]],
  ['which the wreck drifts to from below', 650, [160, -190]],
  ['which the wreck drifts to from above', -450, [130, 130]],
];

for (const side of [OURS, THEIRS])
  for (const [what, y, drift] of PAST_THEIR_GATE) {
    test(`a computer of side ${side} doesn't tow the wreck through the gate of the others, ${what}`, () => {
      assert.equal(towedPastTheirGate(side, y, drift), side);
    });
  }

/** How long it takes a computer to tow the wreck home, from so far beside the gate of `side`, and at what speed away from the middle. */
function secondsHome(side: Side, [out, y]: [number, number], speed = 0): number {
  const w = fight({ rules: calm }),
    [s] = w.ships,
    pilot = new AIPilot(w, s, 'normal'),
    g = goalOf(w, side)!,
    way = Math.sign(w.arena.dx(w.centralBody, g));
  for (const one of w.ships) w.arena.place(one, 0, 1250);
  w.arena.place(w.wreck, g.x + way * out, y);
  w.arena.place(s, w.wreck.x + way * 90, y);
  for (const one of [w.wreck, s]) Object.assign(one, { vx: way * speed, vy: 0 });
  towAlone(w, pilot, () => w.towedBy !== null || w.time >= 60);
  assert.equal(w.towedBy, OURS);
  return w.time;
}

for (const [out, y, speed] of [
  [-700, 0, 300],
  [-900, 0, 200],
  [-600, 40, 250],
]) {
  test(`a computer brings the wreck straight home when it nears the gate at ${speed}`, () => {
    const seconds = secondsHome(OURS, [out, y], speed);
    assert.ok(seconds < 6, `${seconds}`);
  });
}

test('a computer brings the wreck straight home from close to the gate of the others', () => {
  const beside: [number, number][] = [
    [-250, 0],
    [250, 0],
    [0, 250],
    [0, -250],
    [180, 180],
    [180, -180],
    [-180, 180],
    [-180, -180],
  ];
  const times = beside.map((from) => secondsHome(THEIRS, from));
  assert.ok(
    times.every((t) => t < 25) && times.reduce((a, b) => a + b) / times.length < 12,
    times.map((t) => t.toFixed(1)).join(' '),
  );
});

/** A computer of ours on an orbit round the central body, with the wreck on its line on a like one, further out. */
function towingOnAnOrbit() {
  const w = fight({ falls: true, rules: calm }),
    { wreck: h, centralBody: body, arena } = w,
    [s] = w.ships,
    pilot = new AIPilot(w, s, 'normal');
  arena.place(s, body.r + 300, 0);
  arena.place(h, body.r + 400, 0);
  const circle = Math.sqrt(w.GM / (body.r + 300));
  Object.assign(s, { vx: 0, vy: circle, angle: 0 });
  h.by = s.id;
  Object.assign(h, { vx: 0, vy: circle });
  return { s, h, pilot };
}

test('a computer foresees that the wreck behind it, on its way down, pulls it down', () => {
  const { h, pilot } = towingOnAnOrbit();
  assert.ok(!pilot.fallsIn(), 'both on an orbit');
  h.vx = -500;
  assert.ok(pilot.fallsIn(), 'the wreck on its way down');
});

/** How fast the ship can come down, the wreck beside it, and still get away with its engine, nose out. */
function fastestItGetsAwayFrom({ s, h, pilot }: ReturnType<typeof towingOnAnOrbit>): number {
  for (let v = 0; ; v += 5) {
    Object.assign(s, { vx: -v, vy: 0 });
    Object.assign(h, { vx: -v, vy: 0 });
    if (pilot.fallsIn(3)) return v;
  }
}

test('a computer foresees that it has less of a push with the wreck behind it', () => {
  const towing = towingOnAnOrbit(),
    free = towingOnAnOrbit();
  free.h.by = null;
  const withWreck = fastestItGetsAwayFrom(towing),
    without = fastestItGetsAwayFrom(free);
  assert.ok(withWreck < without - 10, `${withWreck} and ${without}`);
});

/** The wreck is free, with one of ours 500 behind it on its orbit and the other 900 behind. */
function nearAndFar() {
  const w = fight({ rules: calm }),
    { wreck: h } = w,
    [near, far] = w.ships;
  w.arena.place(near, h.x - Math.sign(h.vx) * 500, h.y);
  w.arena.place(far, h.x - Math.sign(h.vx) * 900, h.y);
  const fetched = (s: Ship) => new AIPilot(w, s, 'normal').wreckToFetch();
  return { w, h, near, far, fetched };
}

test('only the computer of a side that is nearest fetches the wreck', () => {
  const { near, far, fetched } = nearAndFar();
  assert.ok(fetched(near));
  assert.equal(fetched(far), null);
});

test('a computer meets the wreck further on along its orbit', () => {
  const { w, h, near, fetched } = nearAndFar();
  assert.ok(w.arena.dx(h, fetched(near)!) * Math.sign(h.vx) > 50, 'where it will be');
});

/** The wreck is free. A person on our side is this far from it, at rest, and the computer is twice as far. */
function partnerNearer(gap: number) {
  const w = fight({ rules: calm, people: [0] }),
    { wreck: h } = w,
    [partner, s] = w.ships,
    side = -Math.sign(h.vx);
  w.arena.placeFrom(partner, h, fromDegrees(90 + side * 30), gap);
  w.arena.placeFrom(s, h, fromDegrees(90 + side * 30), gap * 2);
  for (const one of [partner, s]) Object.assign(one, { vx: 0, vy: 0 });
  /** The partner flies this way, from straight at the wreck, at this share of its top speed. */
  const flies = (share: number, off = 0) => {
    const way = turned(w.arena.bearing(partner, h), fromDegrees(off)),
      v = partner.cfg.maxSpeed * share;
    Object.assign(partner, { vx: Math.cos(way) * v, vy: Math.sin(way) * v });
  };
  return { w, partner, flies, fetches: () => new AIPilot(w, s, 'normal').wreckToFetch() !== null };
}

test('a computer fetches the wreck when a person who is nearer flies away from it', () => {
  const { flies, fetches } = partnerNearer(500);
  flies(0.8, 180);
  assert.equal(fetches(), true);
});

test('a computer fetches the wreck when a person who is nearer hardly moves', () => {
  const { flies, fetches } = partnerNearer(500);
  flies(0.2);
  assert.equal(fetches(), true);
});

test('a computer leaves the wreck to a person who is nearer and flies there, if not quite straight', () => {
  const { flies, fetches } = partnerNearer(500);
  flies(0.8, 40);
  assert.equal(fetches(), false);
});

test('a computer fetches the wreck when a person who is nearer flies past it', () => {
  const { flies, fetches } = partnerNearer(500);
  flies(0.8, 80);
  assert.equal(fetches(), true);
});

test('a computer leaves the wreck to a person who flies there slowly, with limpets on their hull', () => {
  const { partner, flies, fetches } = partnerNearer(500),
    does = ability(byId('mire_leech'), 'secondary', 'summon').limpet!;
  partner.limpets = Array.from({ length: 5 }, (_, id) => ({
    id,
    does,
    x: 0,
    y: 0,
    r: 8,
    player: shipNumber(2),
    hull: '#ffffff',
  }));
  flies(0.25);
  assert.equal(fetches(), false);
});

test('a computer leaves the wreck to a computer that is nearer, wherever that flies', () => {
  const { w, flies, fetches } = partnerNearer(500);
  w.seats[0].human = false;
  flies(0.8, 180);
  assert.equal(fetches(), false);
});

test('a computer leaves the wreck to a person who is right by it, whatever they do', () => {
  const { flies, fetches } = partnerNearer(250);
  flies(0.8, 180);
  assert.equal(fetches(), false);
});
