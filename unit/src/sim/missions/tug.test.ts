// Tug of war (src/sim/missions/tug.ts): a wreck that ships hook on a line and tow to a gate, who has it in the end, and one that falls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { countThings } from '../../../../src/sim/world/things.ts';
import { goalOf, shareOfPush, towerOf } from '../../../../src/sim/missions/tug.ts';
import { callWayOut, wayOutOf } from '../../../../src/sim/gates/way-out.ts';
import type { Wreck, Ship, Well } from '../../../../src/sim/world/entities.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import { byId, calm, eventsOf, put, run, playOut, lose } from '../arena.ts';
import { near, readJson } from '../../../support/helpers.ts';
import { FULL_TURN, radians } from '../../../../src/maths/angles.ts';
import { fight, beside, atGate, towedByEnemy } from './tug.set-up.ts';
import { into } from '../gates/way-out.set-up.ts';
import { NO_SIDE, OURS, type Side, THEIRS } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.tugs;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [OURS, OURS, THEIRS, THEIRS],
  GO = { thrust: true },
  ALL_GO = [GO, GO, GO, GO];
/** The gates that the two sides tow to. */
const goals = (w: Fight) => [OURS, THEIRS].map((side) => goalOf(w, side)!);

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const starting = (seed: number) => fight({ seed, rules: calm });

test('the wreck starts as far from one side as from the other', () => {
  for (const w of SEEDS.map(starting)) {
    const [mine, theirs] = goals(w);
    near(w.arena.distance(w.wreck, mine), w.arena.distance(w.wreck, theirs), 1, 'to either gate');
  }
});

test('each side has a gate for the wreck behind it', () => {
  for (const w of SEEDS.map(starting))
    assert.deepEqual(
      goals(w).map((g) => Math.sign(w.arena.dx(w.centralBody, g))),
      [w.ships[0], w.ships[2]].map((s) => Math.sign(w.arena.dx(w.centralBody, s))),
    );
});

test('the wreck starts above or below, and goes one way round or the other', () => {
  const ways = new Set(SEEDS.map(starting).map(({ wreck }) => `${Math.sign(wreck.y)} ${Math.sign(wreck.vx)}`));
  assert.equal(ways.size, 4);
});

test('the wreck starts on an orbit', () => {
  for (const w of SEEDS.map(starting)) {
    const out = w.arena.distance(w.wreck, w.centralBody);
    run(w, 10);
    near(w.arena.distance(w.wreck, w.centralBody), out, 60, 'it stays up');
  }
});

test('the gates for the wreck stay open', () => {
  for (const w of SEEDS.map(starting)) {
    const [mine, theirs] = goals(w);
    run(w, 10);
    assert.deepEqual([mine.t, theirs.t, w.gates.length], [0, 0, 2]);
  }
});

test('a ship that is not close enough does not hook the wreck', () => {
  const w = fight(),
    [a] = w.ships;
  beside(w, a, spec.radius + a.r + spec.reach + 5);
  run(w, 0.1);
  assert.equal(w.wreck.by, null);
});

test('a ship that comes close hooks the wreck', () => {
  const w = fight(),
    [a] = w.ships;
  beside(w, a);
  run(w, 0.1);
  assert.equal(towerOf(w, w.wreck), a);
});

/** How fast a ship of this kind goes to the left after two seconds of thrust, alone and with the wreck. */
function speeds(cfg: ShipConfig) {
  return [false, true].map((tows) => {
    const w = fight({
        teamFleets: [
          [cfg, B],
          [B, A],
        ],
      }),
      [s] = w.ships;
    beside(w, s, tows ? 80 : 1500);
    s.angle = radians(Math.PI);
    w.wreck.length = 0;
    run(w, 2, [GO]);
    assert.equal(w.wreck.by, tows ? s.id : null);
    return -s.vx;
  });
}

test('a ship that tows the wreck is slowed down', () => {
  const [alone, towing] = speeds(A);
  assert.ok(towing < alone * 0.6, `${towing} of ${alone}`);
});

test('a heavy ship is slowed down far less than a light one', () => {
  const [heavy] = ships.toSorted((x, y) => y.mass - x.mass),
    [alone, towing] = speeds(A),
    [fast, slowed] = speeds(heavy);
  assert.ok(slowed / fast > towing / alone + 0.2, `${slowed} of ${fast}`);
});

/** How far a ship turns in a tenth of a second of steering. */
function turned(w: Fight, s: Ship): number {
  const was = s.angle;
  run(w, 0.1, [{ left: true }]);
  return Math.abs(s.angle - was);
}

/** The first ship, which has turned as far as it does `freely`, has just hooked the wreck. */
function hooked() {
  const w = fight(),
    [a] = w.ships;
  a.angle = radians(1);
  const freely = turned(w, a);
  beside(w, a);
  run(w, 0.05);
  return { w, a, freely };
}

/** Then it has steered a moment, turning as far as it does `towing`, and towed the wreck to the left for five seconds. */
function towedAway() {
  const one = hooked(),
    { w, a } = one;
  const towing = turned(w, a);
  a.angle = radians(Math.PI);
  run(w, 5, [GO]);
  return { ...one, towing };
}

test('a ship with the wreck on its line turns more slowly', () => {
  const { w, a, freely } = hooked();
  near(turned(w, a) / freely, spec.turnMultiplier, 0.01, 'of the turn it makes by itself');
});

test('the wreck follows on its line', () => {
  const { w, a } = towedAway(),
    far = w.arena.distance(a, w.wreck);
  assert.ok(far > spec.line * 0.9 && far < spec.line + a.r + 15, `${far} behind`);
  assert.ok(w.wreck.vx < -20, 'it comes along');
});

test('a wreck that is towed comes bow first', () => {
  const { w } = towedAway();
  near(Math.cos(w.wreck.angle), -1, 0.02, 'to the left');
});

test('a jump snaps the line', () => {
  const { w, a } = towedAway();
  w.arena.place(a, w.wreck.x + spec.snaps + 50, w.wreck.y);
  w.drainEvents();
  run(w, 0.02);
  assert.deepEqual([w.wreck.by, a.towing, eventsOf(w, 'snap').length > 0], [null, undefined, true]);
});

test('of two that come close at once the nearer one has it', () => {
  const w = fight(),
    [a, , c] = w.ships;
  beside(w, a, 90);
  w.arena.place(c, w.wreck.x + 80, w.wreck.y);
  run(w, 0.02);
  assert.equal(w.wreck.by, c.id);
});

/** The wreck has just gone through the gate of this side. */
function through(side: Side) {
  const w = fight();
  atGate(w, side);
  run(w, 0.1);
  return w;
}

for (const side of [OURS, THEIRS]) {
  test(`the wreck is side ${side}'s once it goes through its gate, whoever tows it`, () => {
    const w = through(side);
    assert.deepEqual([w.towedBy, w.wrecks.length, w.decided], [side, 0, true]);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  });

  test(`the others leave once side ${side} has the wreck through its gate`, () => {
    assert.deepEqual(
      through(side).ships.map((s) => s.flewOff ?? false),
      SIDES.map((s) => s !== side),
    );
  });

  test(`nothing can take the wreck, or a ship, from side ${side} once it is through its gate`, () => {
    const w = through(side),
      mine = side === THEIRS ? [2, 3] : [0, 1];
    lose(w, ...mine);
    playOut(w);
    assert.deepEqual([w.winner, mine.map((i) => w.ships[i].alive)], [side, [true, true]]);
  });
}

/** One of the others is gone, and the gate that the next one comes through is about to let them in. */
function aboutToComeIn() {
  const w = fight({
    teamFleets: [
      [A, B, A],
      [B, A, B],
    ],
  });
  const incoming = () => w.gates.find((g) => g.player === shipNumber(2) && !g.goal);
  lose(w, 2);
  while (!incoming()) w.step();
  incoming()!.t = 1e-6;
  return w;
}

test('nobody comes in for the others any more in the step in which the wreck goes through', () => {
  const w = aboutToComeIn(),
    g = goalOf(w, OURS)!;
  w.arena.place(w.wreck, g.x, g.y);
  w.step();
  assert.equal(w.towedBy, OURS);
  playOut(w);
  assert.ok(!w.ships[2].alive);
});

test('a wreck that burns once the fight is decided is no news', () => {
  const w = fight({ falls: true }),
    body = w.centralBody;
  lose(w, 0, 1);
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.wreck, body.x + body.r, body.y);
  run(w, 0.1);
  assert.deepEqual([w.wrecks.length, w.towedBy], [0, null]);
});

/** The way out, called by a ship that is as far from our gate for the wreck as that opens, in this direction. */
function wayOutFrom(w: Fight, { x, y }: Point, angle: number) {
  const { away } = campaign.retreat;
  w.arena.place(w.ships[0], x + Math.cos(angle) * away, y + Math.sin(angle) * away);
  callWayOut(w, OURS);
  return wayOutOf(w, OURS)!;
}

test('the way out keeps away from the gates for the wreck', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = fight({ rules: calm, seed, wayOut: campaign.retreat }),
      out = wayOutFrom(w, goalOf(w, OURS)!, (seed / 60) * FULL_TURN);
    for (const one of goals(w)) assert.ok(w.arena.distance(out, one) > out.r + one.r, `seed ${seed}`);
  }
});

/** Sends the wreck to the left into something solid, from just to the right of it. */
function hurlAt(w: Fight & { wreck: Wreck }, thing: Point & { r: number }) {
  w.arena.place(w.wreck, thing.x + thing.r + w.wreck.r + 20, thing.y);
  Object.assign(w.wreck, { vx: -200, vy: 0 });
}

test('the wreck bounces off the central body', () => {
  const w = fight({ rules: calm }),
    { wreck: h, centralBody: body } = w;
  w.arena.place(h, body.r + h.r + 50, 0);
  Object.assign(h, { vx: -200, vy: 0 });
  run(w, 0.6);
  assert.ok(h.alive && h.vx > 0);
});

/** A singularity here that pulls at nothing. */
function singularityAt(w: Fight, { x, y }: Point): Well {
  const well: Well = {
    id: 9999,
    kind: 'well',
    r: 40,
    owner: w.ships[0],
    GM: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 300,
    softening: 50,
    t: 9,
    duration: 9,
    color: '#ffffff',
    alive: true,
  };
  w.wells.push(well);
  return well;
}

test('a wreck that falls bounces off a singularity too', () => {
  const w = fight({ falls: true });
  hurlAt(w, singularityAt(w, { x: 900, y: 600 }));
  run(w, 0.5);
  assert.ok(w.wreck.alive && w.wreck.vx > 0, `${w.wreck.vx}`);
});

const SIX_SEEDS = [1, 2, 3, 4, 5, 6];
/** A wreck that falls, left alone until it is gone, with every ship kept far out of its way. */
function fallen(seed: number) {
  const w = fight({ falls: true, rules: calm, seed });
  for (const s of w.ships) w.arena.place(s, 2200, 1200);
  while (w.wrecks.length && w.time < 120) {
    for (const s of w.ships) put(s, 2200, 1200);
    w.step();
  }
  return w;
}

test('only the side that tows it home has a gate for a wreck that falls', () => {
  for (const seed of SIX_SEEDS) {
    const w = fight({ falls: true, rules: calm, seed });
    assert.deepEqual([!!goalOf(w, OURS), !!goalOf(w, THEIRS)], [true, false]);
  }
});

test('one that falls spirals down in a while and burns up', () => {
  for (const w of SIX_SEEDS.map(fallen)) {
    assert.ok(w.time > 20 && w.time < 60, `down after ${w.time} s`);
    assert.equal(w.towedBy, NO_SIDE);
  }
});

test('once a wreck has burned up, the others have won', () => {
  for (const w of SIX_SEEDS.map(fallen)) {
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, THEIRS]);
  }
});

test('once a wreck has burned up, the ships of the others can still be lost', () => {
  const w = fallen(1);
  lose(w, 2);
  assert.equal(w.ships[2].crew, 0);
});

/** A wreck that falls, with both of the others beaten. */
function othersBeaten() {
  const w = fight({ falls: true });
  lose(w, 2, 3);
  run(w, 5);
  return w;
}

test("the others can't hook a wreck that falls", () => {
  const w = fight({ falls: true }),
    [, , c] = w.ships;
  beside(w, c);
  run(w, 0.1);
  assert.equal(w.wreck.by, null);
});

test("beating the others doesn't end a fight over a wreck that falls", () => {
  assert.equal(othersBeaten().endTimer, null);
});

test('a wreck that falls is saved by hooking it and towing it home, also with the others beaten', () => {
  const w = othersBeaten(),
    [a] = w.ships;
  beside(w, a);
  run(w, 0.1);
  assert.equal(w.wreck.by, a.id);
  atGate(w, OURS);
  w.arena.place(a, w.wreck.x, w.wreck.y + 60);
  run(w, 0.1);
  playOut(w);
  assert.deepEqual([w.towedBy, w.winner], [OURS, OURS]);
});

test('a wreck that falls is lost with nobody left to save it', () => {
  const w = fight({ falls: true });
  lose(w, 0, 1);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});

test('a wreck that falls is not saved by leaving the fight', () => {
  const w = fight({ falls: true, wayOut: campaign.retreat });
  callWayOut(w, OURS);
  run(w, campaign.retreat.openSeconds + 0.1);
  into(w, ...w.ships.slice(0, 2));
  lose(w, 2, 3);
  playOut(w);
  assert.notEqual(w.winner, OURS);
});

test('a gate to tow to is no gate that a ship comes through', () => {
  const w = fight({
      teamFleets: [
        [A, B, A],
        [B, A, B],
      ],
    }),
    { waitSeconds } = w.game.match.gate;
  lose(w, 0);
  run(w, waitSeconds / 2);
  assert.ok(!w.ships[0].alive);
  run(w, waitSeconds / 2 + 0.2);
  assert.ok(w.ships[0].alive);
  assert.ok(w.arena.distance(w.ships[0], goalOf(w, OURS)!) > 200);
  assert.ok(goalOf(w, OURS) && goalOf(w, THEIRS));
});

/** A second of a fight with the wreck on a line, and another that has loaded what the first one saved. */
function copied() {
  const w = fight({ rules: game }),
    copy = fight({ rules: game });
  beside(w, w.ships[0]);
  run(w, 1, [GO]);
  const saved = JSON.parse(JSON.stringify(saveWorld(w)));
  loadWorld(copy, saved);
  return { w, copy, saved };
}

test('it plays the same from a snapshot', () => {
  const { w, copy } = copied();
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const v of [w, copy]) run(v, 2, ALL_GO);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test("the wreck's place is in the world's fingerprint", () => {
  const { w, copy } = copied();
  for (const v of [w, copy]) run(v, 2, ALL_GO);
  assert.equal(hashWorld(copy), hashWorld(w));
  copy.wrecks[0].x += 1;
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

test('a snapshot with a made-up side for the wreck is refused', () => {
  const { copy, saved } = copied();
  assert.throws(() => loadWorld(copy, { ...saved, towedBy: 7 }), /towed/);
});

test('a snapshot of a fight held for a made-up side is refused', () => {
  const { copy, saved } = copied();
  assert.throws(() => loadWorld(copy, { ...saved, safeSide: 7 }), /decided for nobody/);
});

test('the wreck counts among the things in the world', () => {
  const { w } = copied();
  assert.equal(countThings(w), countThings({ ...w, wrecks: [] }) + 1);
});

test('only the ship that tows is slowed down', () => {
  const { w, a, c } = towedByEnemy();
  assert.ok(shareOfPush(w, c) < 1 && shareOfPush(w, a) === 1);
});
