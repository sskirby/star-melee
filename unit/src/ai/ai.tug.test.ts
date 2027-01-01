// How computer pilots fight over a wreck (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { goalOf } from '../../../src/sim/tug.ts';
import { byId, calm } from '../sim/arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { fromDegrees, turned } from '../../../src/maths/angles.ts';
import { battle, towedByFoe } from '../sim/tug.set-up.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

// (One test for what ten whole fights show, as flying them takes seconds.)
test('computers fetch the wreck and tow it home', () => {
  const by = [0, 0],
    hooks: number[] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const w = battle({ rules: game, seed }),
      pilots = w.ships.map((s, i) => new AIPilot(w, s, 'normal'));
    let first = 0;
    while (!w.over && w.time < 90) {
      w.step(pilots.map((p) => p.update()));
      if (w.hulks[0]?.by && !first) first = w.time;
    }
    hooks.push(first);
    if (w.towedBy !== null) by[w.towedBy]++;
  }
  assert.ok(
    hooks.every((t) => t > 0 && t < 15),
    `${hooks}`,
  );
  assert.ok(by[0] + by[1] >= 8, `${by} of 10 towed home, as nobody can be hurt`);
});

test('a computer goes for the enemy that tows the wreck, before one that is nearer', () => {
  const { w, a, c } = towedByFoe();
  assert.equal(new AIPilot(w, a, 'normal').thief(), c);
});

for (const [ship, what, reach] of [
  ['dominion_wedge', 'tractor', 600],
  ['stasis_warden', 'web', 400],
] as const) {
  test(`a computer uses no ${what} on the enemy that tows the wreck while another is nearer, which it would grip instead`, () => {
    const { w, a, c, d } = towedByFoe(),
      holds = () => new AIPilot(w, a, 'normal').think().secondary;
    a.cfg = byId(ship);
    a.energy = a.cfg.energy.max;
    for (const one of [a, c, d]) Object.assign(one, { vx: 0, vy: 0, angle: 0 });
    w.arena.place(a, 0, 1100);
    w.arena.place(c, reach, 1100);
    w.arena.place(d, -reach - 50, 1100);
    assert.equal(holds(), true);
    w.arena.place(d, -reach + 50, 1100);
    assert.equal(holds(), false);
  });
}

test("a computer doesn't go for one of its own side that tows the wreck", () => {
  const { w, d } = towedByFoe();
  assert.equal(new AIPilot(w, d, 'normal').thief(), null);
});

test("a computer doesn't fetch a wreck that an enemy tows", () => {
  const { w, a } = towedByFoe();
  assert.equal(new AIPilot(w, a, 'normal').wreckToFetch(), null);
});

test('a computer with the central body in the way tows the wreck round it, and not into it', () => {
  for (const [cfg, up] of [
    [A, 40],
    [A, -40],
    [B, 40],
    [byId('starwing_brawler'), -40],
  ] as const) {
    const w = battle({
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
    const side = Math.sign(w.arena.dx(goalOf(w, 0)!, body));
    w.arena.place(w.hulk, side * (body.r + 500), up);
    Object.assign(w.hulk, { vx: 0, vy: 0 });
    w.arena.place(s, w.hulk.x + side * 100, w.hulk.y);
    Object.assign(s, { vx: 0, vy: 0 });
    for (let i = 0; !w.over && i < 90 / w.dt; i++) w.step([pilot.update()]);
    assert.equal(w.towedBy, 0, `${cfg.id}, ${up}`);
  }
});

test("a computer doesn't tow the wreck through the gate of the others, also if that is on the short way home or the wreck drifts there", () => {
  for (const side of [0, 1])
    for (const [y, vx, vy] of [
      [150, 0, 0],
      [-150, 0, 0],
      [650, 160, -190],
      [-450, 130, 130],
    ]) {
      const w = battle({ rules: calm }),
        i = side * 2,
        s = w.ships[i],
        pilot = new AIPilot(w, s, 'normal'),
        bad = goalOf(w, 1 - side)!,
        out = Math.sign(w.arena.dx(w.centralBody, bad));
      for (const one of w.ships) w.arena.place(one, 0, 1200);
      w.arena.place(w.hulk, bad.x - out * 700, y);
      w.arena.place(s, w.hulk.x - out * 90, y);
      for (const one of [w.hulk, s]) Object.assign(one, { vx: out * vx, vy });
      while (!w.over && w.time < 90) w.step(w.ships.map((one) => (one === s ? pilot.update() : {})));
      assert.equal(w.towedBy, side, `side ${side}, from ${y}`);
    }
});

test('a computer brings the wreck straight home: when it is nearly there at speed, and from close to the gate of the others', () => {
  /** How long it takes, from so far beside one of the gates, and at what speed away from the middle. */
  const time = (side: number, out: number, y: number, speed: number) => {
    const w = battle({ rules: calm }),
      [s] = w.ships,
      pilot = new AIPilot(w, s, 'normal'),
      g = goalOf(w, side)!,
      way = Math.sign(w.arena.dx(w.centralBody, g));
    for (const one of w.ships) w.arena.place(one, 0, 1250);
    w.arena.place(w.hulk, g.x + way * out, y);
    w.arena.place(s, w.hulk.x + way * 90, y);
    for (const one of [w.hulk, s]) Object.assign(one, { vx: way * speed, vy: 0 });
    while (w.towedBy === null && w.time < 60) w.step(w.ships.map((one) => (one === s ? pilot.update() : {})));
    assert.equal(w.towedBy, 0);
    return w.time;
  };
  for (const [out, y, speed] of [
    [-700, 0, 300],
    [-900, 0, 200],
    [-600, 40, 250],
  ])
    assert.ok(time(0, out, y, speed) < 6, `${out} at ${speed}`);
  const times = [
    [-250, 0],
    [250, 0],
    [0, 250],
    [0, -250],
    [180, 180],
    [180, -180],
    [-180, 180],
    [-180, -180],
  ].map(([out, y]) => time(1, out, y, 0));
  assert.ok(
    times.every((t) => t < 25) && times.reduce((a, b) => a + b) / times.length < 12,
    times.map((t) => t.toFixed(1)).join(' '),
  );
});

test('a computer foresees that the wreck behind it pulls it down, and that it has less of a push', () => {
  const w = battle({ falls: true, rules: calm }),
    { hulk: h, centralBody: body, arena } = w,
    [s] = w.ships,
    pilot = new AIPilot(w, s, 'normal');
  arena.place(s, body.r + 300, 0);
  arena.place(h, body.r + 400, 0);
  const circle = Math.sqrt(w.GM / (body.r + 300));
  Object.assign(s, { vx: 0, vy: circle, angle: 0 });
  h.by = s.id;
  Object.assign(h, { vx: 0, vy: circle });
  assert.ok(!pilot.fallsIn(), 'both on an orbit');
  h.vx = -500;
  assert.ok(pilot.fallsIn(), 'the wreck on its way down');
  /** How fast it can come down and still get away with its engine, nose out. */
  const most = (tows: boolean) => {
    h.by = tows ? s.id : null;
    for (let v = 0; ; v += 5) {
      Object.assign(s, { vx: -v, vy: 0 });
      Object.assign(h, { vx: -v, vy: 0 });
      if (pilot.fallsIn(3)) return v;
    }
  };
  assert.ok(most(true) < most(false) - 10, `${most(true)} and ${most(false)}`);
});

test('the nearest computer of a side fetches the wreck, and meets it further on along its orbit', () => {
  const w = battle({ rules: calm }),
    { hulk: h } = w,
    [near, far] = w.ships;
  w.arena.place(near, h.x - Math.sign(h.vx) * 500, h.y);
  w.arena.place(far, h.x - Math.sign(h.vx) * 900, h.y);
  const at = new AIPilot(w, near, 'normal').wreckToFetch()!;
  assert.ok(w.arena.dx(h, at) * Math.sign(h.vx) > 50, 'where it will be');
  assert.equal(new AIPilot(w, far, 'normal').wreckToFetch(), null);
});

/** The wreck is free. A person on our side is this far from it, at rest, and the computer is twice as far. */
function partnerNearer(gap: number) {
  const w = battle({ rules: calm, people: [0] }),
    { hulk: h } = w,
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
  partner.limpets = Array.from({ length: 5 }, (_, id) => ({ id, does, x: 0, y: 0, r: 8, player: 2, hull: '#ffffff' }));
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
