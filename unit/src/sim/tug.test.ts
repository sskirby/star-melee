// Tug of war (src/sim/tug.ts): a wreck that ships hook on a line and tow to a gate, who has it in the end, one that falls,
// how computers go about it, and what the campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { battleResult, hexInfo, holdText, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { hexDistance } from '../../../src/maths/hex.ts';
import { questsOf, stepOf } from '../../../src/campaign/quests.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { bodiesIn } from '../../../src/sim/things.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { goalOf, shareOfPush, towerOf } from '../../../src/sim/tug.ts';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import type { Hulk, Ship } from '../../../src/sim/entities.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { flyBattle, worldOf } from '../campaign/campaign-player.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { wellEquipped } from '../campaign/equipped.ts';
import { FULL_TURN, fromDegrees, turned } from '../../../src/maths/angles.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded), spec = campaign.tugs, kind = campaign.places.find((p) => p.id === 'tug')!;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1], GO = { thrust: true };

/** Two against two with a wreck between them. Nobody is hurt, unless they are to be. `people`: the seats that aren't computers. */
function battle({ falls = false, people = [], rules = weightless as GameConfig, seed = 2, teamFleets = [[A, B], [B, A]] as ShipConfig[][], ...more }: WorldOptions & { falls?: boolean; people?: number[]; rules?: GameConfig; teamFleets?: ShipConfig[][] } = {}): World & { hulk: Hulk } {
  const w = new World(rules, teamSeats(teamFleets, SIDES).map((seat, i) => ({ ...seat, human: people.includes(i) })), { seed, teamFleets, tug: { side: 0, spec, ...(falls ? { falls } : {}) }, ...more });
  for (const s of w.ships) s.invuln = 9999;
  return Object.assign(w, { hulk: w.hulks[0] });
}
/** Put a ship this far to the left of the wreck, both at rest. */
function beside(w: World & { hulk: Hulk }, s: Ship, off = 80): void {
  w.arena.place(s, w.hulk.x - off, w.hulk.y);
  Object.assign(s, { vx: 0, vy: 0 });
  Object.assign(w.hulk, { vx: 0, vy: 0 });
}
/** Put the wreck just outside the gate of a side, on its way in. */
function atGate(w: World & { hulk: Hulk }, side: number): void {
  const g = goalOf(w, side)!;
  w.arena.place(w.hulk, g.x, g.y - g.r - 5);
  Object.assign(w.hulk, { vx: 0, vy: 200 });
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('the wreck starts as far from one side as from the other, on an orbit, and each side has a gate behind it that stays open', () => {
  const ways = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const w = battle({ seed, rules: calm }), { hulk: h, arena, centralBody: body } = w, [mine, theirs] = [0, 1].map((side) => goalOf(w, side)!);
    assert.ok(Math.abs(arena.distance(h, mine) - arena.distance(h, theirs)) < 1);
    assert.deepEqual([mine, theirs].map((g) => Math.sign(arena.dx(body, g))), [w.ships[0], w.ships[2]].map((s) => Math.sign(arena.dx(body, s))));
    ways.add(`${Math.sign(h.y)} ${Math.sign(h.vx)}`);
    const out = arena.distance(h, body);
    run(w, 10);
    assert.ok(Math.abs(arena.distance(h, body) - out) < 60, 'it stays up');
    assert.deepEqual([mine.t, theirs.t, w.gates.length], [0, 0, 2]);
  }
  assert.equal(ways.size, 4, 'above or below, one way round or the other');
});

test('a ship that comes close hooks it, and tows all of its mass: a heavy one is hardly slowed', () => {
  const w = battle(), [a] = w.ships, [heavy] = ships.toSorted((x, y) => y.mass - x.mass);
  beside(w, a, spec.radius + a.r + spec.reach + 5);
  run(w, 0.1);
  assert.equal(w.hulk.by, null, 'not close enough');
  beside(w, a);
  run(w, 0.1);
  assert.equal(towerOf(w, w.hulk), a);
  /** How fast it goes to the left after two seconds of thrust, alone and with the wreck. */
  const speeds = (cfg: ShipConfig) => [false, true].map((tows) => {
    const v = battle({ teamFleets: [[cfg, B], [B, A]] }), [s] = v.ships;
    beside(v, s, tows ? 80 : 1500);
    s.angle = Math.PI as Ship['angle'];
    v.hulk.length = 0;
    run(v, 2, [GO]);
    assert.equal(v.hulk.by, tows ? s.id : null);
    return -s.vx;
  });
  const [alone, towing] = speeds(A), [fast, slowed] = speeds(heavy);
  assert.ok(towing < alone * 0.6, `${towing} of ${alone}`);
  assert.ok(slowed / fast > towing / alone + 0.2, `${slowed} of ${fast}`);
});

test('the wreck follows on its line, and the ship turns more slowly until it is rid of it', () => {
  const w = battle(), [a] = w.ships, turned = (s: Ship) => { const was = s.angle; run(w, 0.1, [{ left: true }]); return Math.abs(s.angle - was); };
  a.angle = 1 as Ship['angle'];
  const freely = turned(a);
  beside(w, a);
  run(w, 0.05);
  assert.ok(Math.abs(turned(a) / freely - spec.turnMultiplier) < 0.01);
  a.angle = Math.PI as Ship['angle'];
  run(w, 5, [GO]);
  const far = w.arena.distance(a, w.hulk);
  assert.ok(far > spec.line * 0.9 && far < spec.line + a.r + 15, `${far} behind`);
  assert.ok(w.hulk.vx < -20, 'it comes along');
  assert.ok(Math.abs(Math.cos(w.hulk.angle) + 1) < 0.02, 'bow first');
  w.arena.place(a, w.hulk.x + spec.snaps + 50, w.hulk.y);
  w.drainEvents();
  run(w, 0.02);
  assert.deepEqual([w.hulk.by, a.towing, w.drainEvents().some((e) => e.type === 'snap')], [null, undefined, true], 'a jump snaps the line');
});

test('losing the ship that tows it lets it go for others to grab', () => {
  const w = battle(), [a, , c] = w.ships;
  beside(w, a);
  run(w, 0.1);
  w.arena.place(c, w.hulk.x + 100, w.hulk.y);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id, 'nobody takes it from a line');
  assert.equal(holdText(w), 'Tow it into your gate');
  beat(w, 0);
  run(w, 0.05);
  assert.equal(w.hulk.by, c.id);
  assert.equal(holdText(w), 'They have the wreck: stop them');
});

test('of two that come close at once the nearer one has it', () => {
  const w = battle(), [a, , c] = w.ships;
  beside(w, a, 90);
  w.arena.place(c, w.hulk.x + 80, w.hulk.y);
  run(w, 0.02);
  assert.equal(w.hulk.by, c.id);
});

test('the wreck is whose gate it goes through, whoever tows it, and the others leave', () => {
  for (const side of [0, 1]) {
    const w = battle();
    atGate(w, side);
    run(w, 0.1);
    assert.deepEqual([w.towedBy, w.hulks.length, w.held], [side, 0, true]);
    assert.deepEqual(w.ships.map((s) => s.left ?? false), SIDES.map((s) => s !== side));
    end(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  }
});

test('beating the others wins too, and once it is decided the wreck changes nothing', () => {
  const w = battle();
  beat(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '');
  atGate(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, w.towedBy], [true, 0, null]);
});

test('nothing can take the wreck, or a ship, from those who have it through their gate', () => {
  for (const side of [0, 1]) {
    const w = battle(), mine = side ? [2, 3] : [0, 1];
    atGate(w, side);
    run(w, 0.1);
    beat(w, ...mine);
    end(w);
    assert.deepEqual([w.winner, mine.map((i) => w.ships[i].alive)], [side, [true, true]]);
  }
});

test('nobody comes in for the others any more in the step in which the wreck goes through', () => {
  const w = battle({ teamFleets: [[A, B, A], [B, A, B]] });
  const incoming = () => w.gates.find((g) => g.player === 2 && !g.goal);
  beat(w, 2);
  while (!incoming()) w.step();
  incoming()!.t = 1e-6;
  const g = goalOf(w, 0)!;
  w.arena.place(w.hulk, g.x, g.y);
  w.step();
  assert.equal(w.towedBy, 0);
  end(w);
  assert.ok(!w.ships[2].alive);
});

test('a wreck that burns once the fight is decided is no news', () => {
  const w = battle({ falls: true }), body = w.centralBody;
  beat(w, 0, 1);
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.hulk, body.x + body.r, body.y);
  run(w, 0.1);
  assert.deepEqual([w.hulks.length, w.towedBy], [0, null]);
});

test('the way out keeps away from the gates for the wreck', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = battle({ rules: calm, seed, wayOut: campaign.retreat }), g = goalOf(w, 0)!, way = (seed / 60) * FULL_TURN;
    w.arena.place(w.ships[0], g.x + Math.cos(way) * campaign.retreat.away, g.y + Math.sin(way) * campaign.retreat.away);
    callWayOut(w, 0);
    const out = wayOutOf(w, 0)!;
    for (const one of [g, goalOf(w, 1)!]) assert.ok(w.arena.distance(out, one) > out.r + one.r, `seed ${seed}`);
  }
});

test('it bounces off the central body', () => {
  const w = battle({ rules: calm }), { hulk: h, centralBody: body } = w;
  w.arena.place(h, body.r + h.r + 50, 0);
  Object.assign(h, { vx: -200, vy: 0 });
  run(w, 0.6);
  assert.ok(h.alive && h.vx > 0);
  // And off a singularity, also if it is one that falls.
  const v = battle({ falls: true }), [s] = v.ships, hole = { id: 9999, kind: 'well' as const, r: 40, owner: s, GM: 0, x: 900, y: 600, vx: 0, vy: 0, radius: 300, softening: 50, t: 9, duration: 9, color: '#ffffff', alive: true };
  v.wells.push(hole);
  v.arena.place(v.hulk, hole.x + hole.r + v.hulk.r + 20, hole.y);
  Object.assign(v.hulk, { vx: -200, vy: 0 });
  run(v, 0.5);
  assert.ok(v.hulk.alive && v.hulk.vx > 0, `${v.hulk.vx}`);
});

test('one that falls spirals down in a while, burns up, and then the others have won', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const w = battle({ falls: true, rules: calm, seed });
    assert.deepEqual([!!goalOf(w, 0), !!goalOf(w, 1)], [true, false]);
    for (const s of w.ships) w.arena.place(s, 2200, 1200);
    while (w.hulks.length && w.time < 120) { for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, x: 2200, y: 1200 }); w.step(); }
    assert.ok(w.time > 20 && w.time < 60, `down after ${w.time} s`);
    assert.equal(w.towedBy, -1);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1]);
  }
});

/** A wreck that falls, with both of the others beaten. */
function othersBeaten() {
  const w = battle({ falls: true });
  beat(w, 2, 3);
  run(w, 5);
  return w;
}

test('the others can\'t hook a wreck that falls', () => {
  const w = battle({ falls: true }), [, , c] = w.ships;
  beside(w, c);
  run(w, 0.1);
  assert.equal(w.hulk.by, null);
});

test('beating the others doesn\'t end a fight over a wreck that falls', () => {
  assert.equal(othersBeaten().endTimer, null);
});

test('a wreck that falls is saved by hooking it and towing it home, also with the others beaten', () => {
  const w = othersBeaten(), [a] = w.ships;
  beside(w, a);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id);
  atGate(w, 0);
  w.arena.place(a, w.hulk.x, w.hulk.y + 60);
  run(w, 0.1);
  end(w);
  assert.deepEqual([w.towedBy, w.winner], [0, 0]);
});

test('a wreck that falls is lost with nobody left to save it', () => {
  const lost = battle({ falls: true });
  beat(lost, 0, 1);
  end(lost);
  assert.deepEqual([lost.over, lost.winner], [true, 1]);
});

test('a wreck that falls is not saved by leaving the battle', () => {
  const gone = battle({ falls: true, wayOut: campaign.retreat });
  callWayOut(gone, 0);
  run(gone, campaign.retreat.openSeconds + 0.1);
  for (const s of gone.ships.slice(0, 2)) { const g = gone.gates.find((x) => x.exit)!; gone.arena.place(s, g.x, g.y); }
  beat(gone, 2, 3);
  end(gone);
  assert.notEqual(gone.winner, 0);
});

test('a gate to tow to is no gate that a ship comes through', () => {
  const w = battle({ teamFleets: [[A, B, A], [B, A, B]] }), { waitSeconds } = w.game.match.gate;
  beat(w, 0);
  run(w, waitSeconds / 2);
  assert.ok(!w.ships[0].alive);
  run(w, waitSeconds / 2 + 0.2);
  assert.ok(w.ships[0].alive);
  assert.ok(w.arena.distance(w.ships[0], goalOf(w, 0)!) > 200);
  assert.ok(goalOf(w, 0) && goalOf(w, 1));
});

test('it plays the same from a snapshot, and a made-up side is refused', () => {
  const w = battle({ rules: game }), copy = battle({ rules: game });
  beside(w, w.ships[0]);
  run(w, 1, [GO]);
  const saved = JSON.parse(JSON.stringify(saveWorld(w)));
  loadWorld(copy, saved);
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const v of [w, copy]) run(v, 2, [GO, GO, GO, GO]);
  assert.equal(hashWorld(copy), hashWorld(w));
  copy.hulks[0].x += 1;
  assert.notEqual(hashWorld(copy), hashWorld(w));
  assert.throws(() => loadWorld(copy, { ...saved, towedBy: 7 }), /towed/);
  assert.equal(bodiesIn(w), bodiesIn({ ...w, hulks: [] }) + 1);
});

// (One test for what ten whole fights show, as flying them takes seconds.)
test('computers fetch the wreck and tow it home', () => {
  const by = [0, 0], hooks: number[] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const w = battle({ rules: game, seed }), pilots = w.ships.map((s, i) => new AIPilot(w, s, 'normal'));
    let first = 0;
    while (!w.over && w.time < 90) { w.step(pilots.map((p) => p.update())); if (w.hulks[0]?.by && !first) first = w.time; }
    hooks.push(first);
    if (w.towedBy !== null) by[w.towedBy]++;
  }
  assert.ok(hooks.every((t) => t > 0 && t < 15), `${hooks}`);
  assert.ok(by[0] + by[1] >= 8, `${by} of 10 towed home, as nobody can be hurt`);
});

/** One of the others has the wreck on its line. `d`, the other of them, is near the first of ours. */
function towedByFoe() {
  const w = battle({ rules: game }), [a, , c, d] = w.ships;
  beside(w, c);
  run(w, 0.05);
  w.arena.place(d, a.x + 150, a.y);
  return { w, a, c, d };
}

test('a computer goes for the enemy that tows the wreck, before one that is nearer', () => {
  const { w, a, c } = towedByFoe();
  assert.equal(new AIPilot(w, a, 'normal').thief(), c);
});

for (const [ship, what, reach] of [['dominion_wedge', 'tractor', 600], ['stasis_warden', 'web', 400]] as const) {
  test(`a computer uses no ${what} on the enemy that tows the wreck while another is nearer, which it would grip instead`, () => {
    const { w, a, c, d } = towedByFoe(), holds = () => new AIPilot(w, a, 'normal').think().secondary;
    a.cfg = byId(ship); a.energy = a.cfg.energy.max;
    for (const one of [a, c, d]) Object.assign(one, { vx: 0, vy: 0, angle: 0 });
    w.arena.place(a, 0, 1100); w.arena.place(c, reach, 1100); w.arena.place(d, -reach - 50, 1100);
    assert.equal(holds(), true);
    w.arena.place(d, -reach + 50, 1100);
    assert.equal(holds(), false);
  });
}

test('a computer doesn\'t go for one of its own side that tows the wreck', () => {
  const { w, d } = towedByFoe();
  assert.equal(new AIPilot(w, d, 'normal').thief(), null);
});

test('a computer doesn\'t fetch a wreck that an enemy tows', () => {
  const { w, a } = towedByFoe();
  assert.equal(new AIPilot(w, a, 'normal').wreckToFetch(), null);
});

test('only the ship that tows is slowed down', () => {
  const { w, a, c } = towedByFoe();
  assert.ok(shareOfPush(w, c) < 1 && shareOfPush(w, a) === 1);
});

test('a computer with the central body in the way tows the wreck round it, and not into it', () => {
  for (const [cfg, up] of [[A, 40], [A, -40], [B, 40], [byId('starwing_brawler'), -40]] as const) {
    const w = battle({ falls: true, rules: calm, teamFleets: [[cfg, B], [B, A]] }), [s] = w.ships, pilot = new AIPilot(w, s, 'normal'), body = w.centralBody;
    const side = Math.sign(w.arena.dx(goalOf(w, 0)!, body));
    w.arena.place(w.hulk, side * (body.r + 500), up);
    Object.assign(w.hulk, { vx: 0, vy: 0 });
    w.arena.place(s, w.hulk.x + side * 100, w.hulk.y);
    Object.assign(s, { vx: 0, vy: 0 });
    for (let i = 0; !w.over && i < 90 / w.dt; i++) w.step([pilot.update()]);
    assert.equal(w.towedBy, 0, `${cfg.id}, ${up}`);
  }
});

test('a computer doesn\'t tow the wreck through the gate of the others, also if that is on the short way home or the wreck drifts there', () => {
  for (const side of [0, 1]) for (const [y, vx, vy] of [[150, 0, 0], [-150, 0, 0], [650, 160, -190], [-450, 130, 130]]) {
    const w = battle({ rules: calm }), i = side * 2, s = w.ships[i], pilot = new AIPilot(w, s, 'normal'), bad = goalOf(w, 1 - side)!, out = Math.sign(w.arena.dx(w.centralBody, bad));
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
    const w = battle({ rules: calm }), [s] = w.ships, pilot = new AIPilot(w, s, 'normal'), g = goalOf(w, side)!, way = Math.sign(w.arena.dx(w.centralBody, g));
    for (const one of w.ships) w.arena.place(one, 0, 1250);
    w.arena.place(w.hulk, g.x + way * out, y);
    w.arena.place(s, w.hulk.x + way * 90, y);
    for (const one of [w.hulk, s]) Object.assign(one, { vx: way * speed, vy: 0 });
    while (w.towedBy === null && w.time < 60) w.step(w.ships.map((one) => (one === s ? pilot.update() : {})));
    assert.equal(w.towedBy, 0);
    return w.time;
  };
  for (const [out, y, speed] of [[-700, 0, 300], [-900, 0, 200], [-600, 40, 250]]) assert.ok(time(0, out, y, speed) < 6, `${out} at ${speed}`);
  const times = [[-250, 0], [250, 0], [0, 250], [0, -250], [180, 180], [180, -180], [-180, 180], [-180, -180]].map(([out, y]) => time(1, out, y, 0));
  assert.ok(times.every((t) => t < 25) && times.reduce((a, b) => a + b) / times.length < 12, times.map((t) => t.toFixed(1)).join(' '));
});

test('a computer foresees that the wreck behind it pulls it down, and that it has less of a push', () => {
  const w = battle({ falls: true, rules: calm }), { hulk: h, centralBody: body, arena } = w, [s] = w.ships, pilot = new AIPilot(w, s, 'normal');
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
    for (let v = 0; ; v += 5) { Object.assign(s, { vx: -v, vy: 0 }); Object.assign(h, { vx: -v, vy: 0 }); if (pilot.fallsIn(3)) return v; }
  };
  assert.ok(most(true) < most(false) - 10, `${most(true)} and ${most(false)}`);
});

test('the nearest computer of a side fetches the wreck, and meets it further on along its orbit', () => {
  const w = battle({ rules: calm }), { hulk: h } = w, [near, far] = w.ships;
  w.arena.place(near, h.x - Math.sign(h.vx) * 500, h.y);
  w.arena.place(far, h.x - Math.sign(h.vx) * 900, h.y);
  const at = new AIPilot(w, near, 'normal').wreckToFetch()!;
  assert.ok(w.arena.dx(h, at) * Math.sign(h.vx) > 50, 'where it will be');
  assert.equal(new AIPilot(w, far, 'normal').wreckToFetch(), null);
});

/** The wreck is free. A person on our side is this far from it, at rest, and the computer is twice as far. */
function partnerNearer(gap: number) {
  const w = battle({ rules: calm, people: [0] }), { hulk: h } = w, [partner, s] = w.ships, side = -Math.sign(h.vx);
  w.arena.placeFrom(partner, h, fromDegrees(90 + side * 30), gap);
  w.arena.placeFrom(s, h, fromDegrees(90 + side * 30), gap * 2);
  for (const one of [partner, s]) Object.assign(one, { vx: 0, vy: 0 });
  /** The partner flies this way, from straight at the wreck, at this share of its top speed. */
  const flies = (share: number, off = 0) => { const way = turned(w.arena.bearing(partner, h), fromDegrees(off)), v = partner.cfg.maxSpeed * share; Object.assign(partner, { vx: Math.cos(way) * v, vy: Math.sin(way) * v }); };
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
  const { partner, flies, fetches } = partnerNearer(500), does = ability(byId('mire_leech'), 'secondary', 'summon').limpet!;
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

// ---------------------------------------------------------------- the campaign

/** The shipped campaign with other guards at the wreck, or in the quest. */
const changed = (place: object, quest: object = {}) => ({
  ...campaign, places: campaign.places.map((p) => (p === kind ? { ...p, options: p.options.map((o) => ({ ...o, guards: { ...o.guards!, ...place } })) } : p)),
  quests: { ...campaign.quests, list: campaign.quests.list.map((q) => (q.id === 'tow-job' ? { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, ...quest } } } : s)) } : q)) },
});
/** The tow job, with the ark where its fight is. */
const TOW_JOB = (c: Campaign) => ({ id: 'tow-job', step: 1, at: { ...c.state.ark }, until: 9, ship: 'nova_ascendant', guards: ['chrome_raider'] });

/** An ark at the wreck, with three ships. */
function atWreck(rules = campaign) {
  const c = wellEquipped(Campaign.start(rules, ships, 3)), y = c.state.places.find((p) => p.kind === 'tug')!;
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.ark = { row: y.row, col: y.col };
  c.uncover(y);
  return { c, y };
}

/** The ark's ships have won the tug of war over the wreck. `metal` and `ships`: what the ark had before. */
function wonTug() {
  const { c, y } = atWreck();
  c.act(0);
  const metal = c.state.metal, count = c.state.fleet.length, came = c.settle([[8, 8, 8], [9, 9]], 3, true);
  return { c, y, metal, count, came };
}

test('a wreck on the map says what the battle is about', () => {
  const { c, y } = atWreck(), [option] = kind.options;
  assert.equal(optionText(c, y, option, 0), '40 metal and 1 blueprint, 2 ships to beat');
  assert.ok(hexInfo(c, y, (id) => ships.find((s) => s.id === id)).facts.some(([what]) => what === 'Tug of war'));
});

test('going for a wreck on the map begins a tug of war', () => {
  const { c } = atWreck();
  assert.ok(c.act(0));
  assert.deepEqual(c.battle!.tug, { side: 0, spec });
});

test('whoever tows a wreck away has what it holds', () => {
  const { c, metal, count, came } = wonTug();
  assert.equal(c.state.metal - metal, 40);
  assert.equal(came.blueprints.length, 1);
  assert.equal(c.state.fleet.length, count);
});

test('a wreck that was towed away is gone from the map, and the result says so', () => {
  const { c, y } = wonTug();
  assert.ok(!c.state.places.includes(y));
  assert.equal(battleResult(c, 'won', true, false, false, false, 0).title, 'Towed away');
});

/** The others have towed the wreck away, with our ships unhurt. `metal` and `ark`: as before. */
function theyTowed() {
  const { c, y } = atWreck();
  c.act(0);
  const { metal, ark } = c.state, came = c.settle([[8, 8, 8], [9, 9]], 3, false, 0, [], true);
  return { c, y, metal, ark, came };
}

test('a wreck that the others tow away brings nothing', () => {
  const { c, metal, came } = theyTowed();
  assert.deepEqual([c.state.metal, came.blueprints], [metal, []]);
});

test('after the others have towed a wreck away, our ships are home and the ark stays', () => {
  const { c, ark } = theyTowed();
  assert.deepEqual([c.state.fleet.length, c.state.ark, c.state.battle], [3, ark, null]);
});

test('a wreck that the others tow away is gone from the map', () => {
  const { c, y } = theyTowed();
  assert.ok(!c.state.places.includes(y));
});

test('the player reads that the Dominion has towed the wreck away', () => {
  const { c, y, came } = theyTowed(), says = outcomeText(came, (id) => ships.find((s) => s.id === id), campaign.quests.list);
  assert.ok(says.includes(`The Dominion has towed ${y.name} away`), says);
  assert.equal(battleResult(c, 'lost', true, false, false, false, 1).title, 'They got the wreck');
});

test('if they tow it away as our last ship is lost, the ark falls back', () => {
  const { c, y } = atWreck();
  c.act(0);
  c.settle([[0, 0, 0], [9, 9]], 3, false, 0, [], true);
  assert.ok(hexDistance(c.state.ark, y) > 0);
  assert.equal(c.state.fleet.length, 0);
});

test('the panel tells of the wreck only if it is sure that somebody is after it, and nothing else is the twist', () => {
  const told = (guards: object) => { const { c, y } = atWreck(changed(guards)); assert.ok(y.guards[0].length); return hexInfo(c, y, (id) => ships.find((s) => s.id === id)).facts.some(([what]) => what === 'Tug of war'); };
  assert.deepEqual([{}, { chance: 0.999 }, { holdOut: { seconds: 30, first: 0, every: 10 } }].map(told), [true, false, false]);
});

test('at a place no wreck falls, and what lies in wait in the terrain leaves it alone', () => {
  const { c } = atWreck(changed({ tug: { falls: true } })), waits = campaign.terrain.find((t) => t.battle?.ambush)!;
  c.state.terrain = [{ kind: waits.id, hexes: [{ ...c.state.ark }] }];
  c.act(0);
  assert.deepEqual([c.battle!.tug, c.battle!.ambush, c.battle!.seats.some((s) => s.arrives)], [{ side: 0, spec }, undefined, false]);
});

test('a tow job with a time to last, as a mod may have it, is about that, and is won by beating them too', () => {
  const c = Campaign.start(changed({}, { holdOut: { seconds: 60, first: 0, every: 10 } }), ships, 3);
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  c.fightFor(questsOf(c)[0]);
  assert.equal(c.battle!.tug, undefined);
  assert.deepEqual(c.settle([[8, 8, 8], [0]], 3, false).quests?.map((q) => q.how), ['done']);
});

test('the tow job: find the ship, tow it out, and it is yours, or it is gone', () => {
  for (const saved of [true, false]) {
    const c = Campaign.start(campaign, ships, 3);
    c.state.terrain = [];
    c.state.places = c.state.places.filter((p) => hexDistance(p, c.state.ark) > 0);
    c.state.quests = [TOW_JOB(c)];
    const [q] = questsOf(c);
    assert.ok(stepOf(c, q).fight!.guards.tug!.falls);
    assert.ok(c.fightFor(q));
    assert.deepEqual(c.battle!.tug, { side: 0, spec, falls: true });
    const n = c.state.fleet.length, came = c.settle([[8, 8, 8], saved ? [9] : [0]], 3, saved);
    assert.equal(c.state.fleet.length, n + (saved ? 1 : 0), 'beating the guard is not enough');
    assert.deepEqual(came.quests?.map((one) => one.how), [saved ? 'done' : 'failed']);
  }
});

test('computers fly the campaign\'s own battle for it to its end', () => {
  const { c } = atWreck();
  c.act(0);
  assert.ok(worldOf(game, c.battle!).hulks.length);
  const [[ours, theirs]] = flyBattle(game, c.battle!);
  assert.ok(ours.length && theirs.length);
});

test('in the game: the wreck is brought home, or it is gone from the map', async () => {
  for (const side of [0, 1]) {
    const p = await openGame(), { game: g } = p;
    g.setMode('campaign');
    setOut(g, 3);
    const c = g.campaign.run!, y = c.state.places.find((p) => p.kind === 'tug')!;
    c.state.terrain = [];
    c.state.ark = { row: y.row, col: y.col };
    g.campaign.onMap((one) => one.act(0));
    g.startsIn = 0;
    const w = g.world as World & { hulk: Hulk };
    w.hulk = w.hulks[0];
    atGate(w, side);
    for (let i = 0; i < 60 * 6 && g.state === 'playing'; i++) g.tick(1 / 60);
    assert.equal(g.state, 'over');
    assert.match(p.text('over'), side ? /They got the wreck/ : /Towed away/);
    assert.equal('towedOff' in g.campaign.news!, side === 1);
    assert.ok(!c.state.places.includes(y));
  }
});

test('in the game: a ship that burns up is a tow job lost', async () => {
  const p = await openGame(), { game: g } = p;
  g.setMode('campaign');
  setOut(g, 3);
  const c = g.campaign.run!;
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  const n = c.state.fleet.length;
  g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]));
  g.startsIn = 0;
  const w = g.world!, body = w.centralBody;
  w.arena.place(w.hulks[0], body.x + body.r, body.y);
  for (let i = 0; i < 60 * 6 && g.state === 'playing'; i++) g.tick(1 / 60);
  assert.equal(g.state, 'over');
  assert.match(p.text('over'), /It burned up/);
  assert.ok(c.state.fleet.length <= n && !c.state.fleet.some((s) => s.id === 'nova_ascendant'));
  assert.deepEqual(c.state.quests, []);
});
