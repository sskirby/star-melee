// Convoys (src/sim/convoy.ts): transports that cross the arena with an escort, stopping them, who has won, and what the
// campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { willTrip } from '../../../src/ai/projectile.ts';
import { sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { radians } from '../../../src/maths/angles.ts';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { wayOf } from '../../../src/campaign/dominion.ts';
import { battleResult, headingText, hexInfo, holdText, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { damageTransport, underWay } from '../../../src/sim/convoy.ts';
import { arcsOnTo } from '../../../src/sim/beams.ts';
import { damageShip, together } from '../../../src/sim/damage.ts';
import { structures } from '../../../src/sim/platforms.ts';
import { goOff, spawnProjectile } from '../../../src/sim/projectiles.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { byId, calm, run, weightless, withAbility, seated } from './arena.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { flyBattle } from '../campaign/campaign-player.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { wellEquipped } from '../campaign/equipped.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded);
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor'), spec = campaign.convoys, kind = campaign.places.find((p) => p.id === 'convoy')!;
const SIDES = [0, 0, 1], ship = (id: string) => ships.find((s) => s.id === id);
const near = (a: number, b: number, off: number, what = '') => assert.ok(Math.abs(a - b) <= off, `${what}: ${a}, not ${b}`);

/** Two ships after a convoy of side 1, with one ship to escort it. Nobody is hurt, unless they are to be. */
function battle(count = 3, { seed = 2, theirs = [B], ours = [A, B], spec = campaign.convoys } = {}): World {
  const teamFleets = [ours, theirs], w = new World(weightless, teamSeats(teamFleets, SIDES), { seed, teamFleets, convoy: { side: 1, count, spec } });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
const stop = (w: World) => damageTransport(w, w.transports[0], 1e6);
const until = (w: World, done: () => boolean) => { while (!done() && w.time < 120) run(w, 0.1); assert.ok(done()); };
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('transports come in one after another, and fly straight from gate to gate, clear of the central body', () => {
  for (let seed = 1; seed < 6; seed++) {
    const w = battle(3, { seed, spec: { ...spec, aside: seed === 1 ? 9999 : spec.aside } }), [c] = w.convoys, came: number[] = [], { arena, centralBody: body } = w;
    let last: { x: number; y: number } | null = null;
    while (c.away < 1) {
      run(w, 0.1);
      if (w.transports.length + c.away > came.length) came.push(w.time);
      const [t] = w.transports;
      if (!t || c.away) continue;
      assert.ok(arena.distance(t, body) > body.r + 300);
      assert.ok(arena.height / 2 - Math.abs(t.y) >= 150, 'clear of the edge');
      if (last) near(arena.distance(last, t), spec.speed * 0.1, spec.speed * 0.02);
      last = { x: t.x, y: t.y };
    }
    came.forEach((t, k) => near(t, spec.first + k * spec.every, 0.15));
    near(arena.distance(last!, c), 0, spec.speed * 0.2, 'to the far gate');
    near(w.time, spec.first + c.length / spec.speed, 0.3);
  }
});

test('a transport whose engines are shot out is stopped, and leaves through a gate of those who did it', () => {
  const w = battle(), [c] = w.convoys;
  until(w, () => w.transports.length === 1);
  damageTransport(w, w.transports[0], spec.hp - 1);
  assert.deepEqual([w.transports[0].hp, c.caught], [1, 0]);
  w.drainEvents();
  damageTransport(w, w.transports[0], 1);
  assert.deepEqual([c.caught, w.sides[w.gates.at(-1)!.player], w.drainEvents().filter((e) => e.type === 'gate').length], [1, 0, 1]);
  run(w, 0.1);
  assert.equal(w.transports.length, 0);
  assert.equal(underWay(c), 2);
});

test('every ship can hurt a transport, and an escort\'s own weapons do nothing to it', () => {
  for (const side of [0, 1]) for (const cfg of ships) {
    const w = new World(weightless, seated([cfg, cfg], { sides: [0, 1] }), { seed: 1, convoy: { side: 1, count: 1, spec: { ...spec, hp: 1000, first: 0, speed: 1 } } });
    run(w, 0.1);
    const [t] = w.transports, me = w.ships[side], pilot = new AIPilot(w, w.ships[0], 'hard');
    Object.assign(w.ships[1 - side], { x: t.x + 2000, y: -t.y, vx: 0, vy: 0 });
    w.arena.place(me, t.x, t.y - 120);
    Object.assign(me, { vx: 0, vy: 0, angle: Math.PI / 2 });
    for (const s of w.ships) s.invuln = 9999;
    for (let k = 0; k < 120 * 15 && t.hp === 1000; k++) w.step(side ? [{}, { primary: true }] : [pilot.update(), {}]);
    assert.equal(t.hp < 1000, side === 0, `${cfg.id} of side ${side}`);
  }
});

test('one that is stopped in the step in which it would get away is only stopped', () => {
  const w = battle(2), [c] = w.convoys;
  until(w, () => w.transports.length === 2);
  w.transports[0].gone = c.length;
  stop(w);
  run(w, w.dt);
  assert.deepEqual([c.caught, c.away, underWay(c), w.held], [1, 0, 1, false]);
});

test('the last one stopped with nobody left to have it ends nothing by itself', () => {
  const w = battle(1);
  until(w, () => w.transports.length > 0);
  for (const s of w.ships.slice(0, 2)) s.alive = false;
  stop(w);
  run(w, w.dt);
  assert.equal(w.held, false);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

test('a gate is heard when a transport comes in, and when it gets away', () => {
  const w = battle(2, { spec: { ...spec, first: 0 } }), [c] = w.convoys, heard = () => w.drainEvents().filter((e) => e.type === 'gate').map((e) => [w.sides[(e as { player: number }).player]]);
  heard();
  run(w, w.dt);
  assert.deepEqual(heard(), [[1]]);
  w.transports[0].gone = c.length;
  run(w, w.dt);
  assert.deepEqual(heard(), [[1]]);
});

test('claws, light walls, drones and gates know a transport as they do a platform', () => {
  const w = battle(1);
  until(w, () => w.transports.length > 0);
  assert.deepEqual(structures(w), w.transports);
  assert.equal(w.hostileTargets(w.ships[0]).filter((t) => t.kind === 'transport').length, 1);
  assert.equal(w.hostileTargets(w.ships[2]).filter((t) => t.kind === 'transport').length, 0);
});

test('a swarmer goes off on an enemy\'s transport, and not on one of its own side\'s', () => {
  const hive = byId('hive_kraken');
  for (const side of [0, 1]) {
    const w = new World(weightless, seated([hive, hive], { sides: [0, 1] }), { seed: 1, convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1, hp: 100 } } });
    for (const s of w.ships) s.invuln = 9999;
    run(w, 0.1);
    const [t] = w.transports, me = w.ships[side], other = w.ships[1 - side], slot = hive.primary?.type === 'summon' ? 'primary' : 'secondary';
    w.arena.place(me, t.x, t.y - 250);
    w.arena.place(other, t.x + 2000, -t.y);
    for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: Math.PI / 2 });
    run(w, 0.1, side ? [{}, { [slot]: true }] : [{ [slot]: true }, {}]);
    assert.ok(w.drones.length);
    run(w, 6);
    assert.equal(t.hp < 100, side === 0, `side ${side}`);
  }
});

test('the ark\'s volley is for a transport too, once it is the nearest', () => {
  const { help } = campaign, w = battle(1);
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, [me, , foe] = w.ships;
  beat(w, 2);
  w.arena.place(me, t.x, t.y - 400);
  w.arena.place(foe, t.x, t.y + 900);
  Object.assign(me, { vx: 0, vy: 0 });
  assert.ok(sendHelp(w, 'volley', help));
  run(w, 2);
  assert.ok(t.hp < t.maxHp, 'hit');
});

test('where a transport is and its hit points are in a world\'s fingerprint', () => {
  const w = battle(1), was = hashWorld(w);
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, now = hashWorld(w), change = (what: object, k: string) => { const o = what as Record<string, number>, old = o[k]; o[k] = old + 1; const h = hashWorld(w); o[k] = old; return h; };
  assert.notEqual(was, now);
  for (const k of ['x', 'y', 'hp']) assert.notEqual(change(t, k), now, k);
});

/** A shot of the escort's right beside this ship. */
function shotBeside(w: World, me: World['ships'][0]): void {
  const foe = w.ships[2], shot = spawnProjectile(w, foe, { x: 0, y: 0, angle: radians(0), ab: ability(foe.cfg, 'primary', 'projectile') });
  Object.assign(shot, { homing: null, x: me.x, y: me.y - 60, vx: 0, vy: 0 });
}

/** One of each ability that asks for a ship: this pilot of it, close to a transport, with the escort far off or close by. */
function besideTransport(ship: string | ShipConfig, foeNear: boolean): { w: World; me: World['ships'][0]; pilot: AIPilot } {
  const w = battle(1, { ours: [typeof ship === 'string' ? byId(ship) : ship, B], spec: { ...spec, speed: 1, hp: 1e6 } });
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, [me, mate, foe] = w.ships;
  w.arena.place(me, t.x, t.y - 130);
  w.arena.place(mate, t.x + 2000, -t.y);
  w.arena.place(foe, foeNear ? t.x + 90 : t.x + 1800, foeNear ? t.y - 130 : -t.y);
  for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: Math.PI / 2 });
  return { w, me, pilot: new AIPilot(w, me, 'hard') };
}

test('a computer pilot keeps from a transport what does nothing to it', () => {
  const useless = ships.flatMap((s) => (['primary', 'secondary'] as const).filter((slot) => {
    const ab = s[slot];
    return !!ab && ((ab.type === 'summon' && ['boarder', 'leech', 'limpet', 'decoy'].includes(ab.drone)) || (ab.type === 'area' && !ab.subvert) || (ab.type === 'projectile' && !!ab.tether) || (ab.type === 'channel' && !(ab.damagePerSecond > 0) && !ab.trail));
  }).map((slot) => [s, slot] as const));
  useless.push([withAbility('concord_explorer', 'secondary', { subvert: true }), 'secondary']); // (it pushes, but not a transport)
  assert.ok(useless.length >= 5, `${useless.map(([s]) => s.id)}`);
  for (const [ship, slot] of useless) {
    const { w, me, pilot } = besideTransport(ship, false);
    let used = 0;
    for (let k = 0; k < 120 * 6; k++) {
      const input = pilot.update();
      me.energy = me.cfg.energy.max;
      if (input[slot]) used++;
      w.step([input, {}, {}]);
    }
    assert.equal(used, 0, `${ship.id} ${slot}`);
  }
});

test('a computer pilot judges by the kind of its ability what is of use against a transport', () => {
  // What it does with the transport `away` in front of it (or behind), and with a ship in its place.
  const uses = (ship: string | ShipConfig, away: number, more: (w: World, me: World['ships'][0]) => void = () => {}) => [true, false].map((transport) => {
    const { w, me } = besideTransport(ship, false), [t] = w.transports, pilot = new AIPilot(w, me, 'hard');
    if (!transport) { w.transports.length = 0; w.arena.place(w.ships[2], t.x, t.y); Object.assign(w.ships[2], { invuln: 0, angle: 0 }); }
    w.time = 9;
    w.arena.place(me, t.x - away, t.y);
    Object.assign(me, { angle: 0, energy: me.cfg.energy.max, invuln: 0 });
    more(w, me);
    return !!pilot.update().secondary;
  });
  const status = { kind: 'shutdown', duration: 2 } as const, one = shotBeside, two: typeof one = (w, me) => { one(w, me); one(w, me); };
  assert.deepEqual(uses(withAbility('concord_explorer', 'secondary', { status, radius: 400 }), 200, two), [false, true], 'no crew to put a status on, whatever else is near');
  assert.deepEqual(uses('fold_navigator', 700), [false, true], 'no use in getting behind it');
  assert.deepEqual(uses('ragnarok_ark', 250), [false, true], 'nor in a bomb beside it');
  assert.deepEqual(uses('grid_lightjet', -300), [true, true], 'but a light wall stops it');
  assert.deepEqual(uses('polite_disagreement', 400, one), [true, true], 'and one shot of the escort is worth turning round');
});

test('a computer pilot foresees that its lightning arcs on to a transport', () => {
  const { w, me, pilot } = besideTransport('psion_arbiter', false), beam = ability(me.cfg, 'primary', 'beam'), [t] = w.transports;
  w.arena.place(me, t.x - 300, t.y - 80);
  me.angle = radians(0);
  Object.assign(w.spawnAsteroid({ r: 15, x: me.x + 270, y: me.y, vx: 0, vy: 0 }), { hp: 99 });
  assert.equal(arcsOnTo(w, me, beam, me.angle, beam.width, pilot.transportToStop()!), true);
  w.fireBeam(me, beam, me.angle);
  assert.ok(t.hp < t.maxHp);
});

test('a computer pilot aims its bomb at a transport as one that doesn\'t fall', () => {
  const rules = { ...weightless, physics: { ...weightless.physics, gravitationalConstant: 1e9 } }, trips = [false, true].map((transport) => {
    const w = new World(rules, seated([byId('nova_ascendant'), B], { sides: [0, 1] }), { seed: 1, convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1 } } });
    run(w, 0.1);
    const [t] = w.transports, [me] = w.ships, bomb = { ...ability(me.cfg, 'secondary', 'projectile'), gravity: false }, pilot = new AIPilot(w, me, 'hard');
    w.arena.place(me, t.x - 500, t.y);
    Object.assign(me, { vx: 0, vy: 0, angle: radians(0) });
    const at = pilot.transportToStop()!;
    return willTrip(pilot, bomb, transport ? at : { ...at, id: -1 });
  });
  assert.deepEqual(trips, [false, true]);
});

test('a chain reaction goes on from a transport that it stops', () => {
  const lost = [1, 1000].map((hp) => {
    const w = new World(weightless, seated([byId('formic_breaker'), byId('basilica_dreadnought')], { sides: [0, 1] }), { seed: 1, convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1, hp } } });
    run(w, 2);
    const [t] = w.transports, [me, foe] = w.ships, away = Math.sign(t.y);
    w.useAbility(me, 'secondary');
    const [bomb] = w.projectiles, { radius } = bomb.explode!;
    Object.assign(bomb, { x: t.x, y: t.y + away * (radius + t.r - 5), vx: 0, vy: 0 });
    Object.assign(foe, { x: t.x, y: t.y - away * radius });
    together(w, () => goOff(w, bomb));
    return foe.cfg.crew - foe.crew;
  });
  assert.ok(lost[0] > 0, 'it blew up too');
  assert.equal(lost[1], 0, 'too far for the bomb itself');
});

test('a computer pilot flies round the transports of its own side, too', () => {
  const w = battle(1, { spec: { ...spec, speed: 1 } });
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, foe = w.ships[2], pilot = new AIPilot(w, foe, 'hard');
  w.arena.place(foe, t.x, t.y - 200);
  Object.assign(foe, { vx: 0, vy: 150, angle: Math.PI / 2 });
  for (const s of w.ships.slice(0, 2)) w.arena.place(s, t.x, t.y + 900);
  let nearest = Infinity;
  for (let k = 0; k < 120 * 3; k++) { w.step([{}, {}, pilot.update()]); nearest = Math.min(nearest, w.arena.distance(foe, t)); }
  assert.ok(nearest > foe.r + t.r, `${nearest}`);
});

test('homing shots go for the nearest of the enemy\'s ships and transports', () => {
  const w = battle(1), [me, , foe] = w.ships;
  until(w, () => w.transports.length > 0);
  const [t] = w.transports;
  w.arena.place(me, t.x, t.y - 300);
  w.arena.place(foe, t.x, t.y + 300);
  assert.equal(w.lureOf(me), t);
  assert.equal(w.lureOf(foe)?.kind, 'ship', 'but not its own side\'s');
  w.arena.place(foe, t.x, t.y - 400);
  assert.equal(w.lureOf(me), foe);
});

test('it goes on without an escort until no transport is under way, and then it is over', () => {
  const w = battle();
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.deepEqual([w.over, w.endTimer], [false, null]);
  for (let k = 0; k < 3; k++) { until(w, () => w.transports.length > 0); stop(w); run(w, 0.1); }
  end(w);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, true, 0, 3]);
});

test('an escort that is left leaves with the last transport, and who has won goes by whether one was stopped', () => {
  for (const some of [true, false]) {
    const w = battle(2);
    until(w, () => w.transports.length > 0);
    if (some) stop(w);
    until(w, () => w.held);
    const [c] = w.convoys;
    assert.deepEqual([c.caught, c.away, w.ships[2].alive, !!w.ships[2].left], [some ? 1 : 0, some ? 1 : 2, false, true]);
    beat(w, 0, 1); // (nothing is lost in the last moments)
    end(w);
    assert.deepEqual([w.over, w.winner, w.ships[0].alive], [true, some ? 0 : 1, true]);
  }
});

test('once nobody is left to stop them the escort has won, with transports still to come', () => {
  const w = battle(3, { spec: { ...spec, every: 1 } });
  until(w, () => w.transports.length > 0);
  stop(w);
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  assert.equal(w.convoys[0].sent, 1, 'and no more come in');
});

test('the text over the fight counts them, until it is over', () => {
  const w = battle();
  assert.equal(holdText(w), '3 transports to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), '2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1);
  assert.equal(holdText(w), '1 to stop, 1 stopped, 1 got away');
  until(w, () => w.held);
  assert.equal(holdText(w), '');
});

test('it plays the same from a snapshot, and in a replay after going back in it', () => {
  const options = { teamFleets: [[A, B], [B]], convoy: { side: 1, count: 3, spec } };
  const setup = { game: calm, seats: teamSeats(options.teamFleets, SIDES).map((s) => ({ ...s, human: true })), options };
  const w = new World(calm, setup.seats, { ...options, seed: 4 }), recording = new Recording(setup, w), hashes: number[] = [];
  // (What pilots did in the same fight. They draw from its random numbers, which a snapshot would not know of.)
  const flown = new World(calm, setup.seats, { ...options, seed: 4 }), pilots = flown.ships.map((s) => new AIPilot(flown, s, 'hard'));
  let other: World | null = null;
  while (!w.over && w.time < 90) {
    const inputs = pilots.map((p) => p.update());
    flown.step(inputs);
    recording.addInputs(inputs);
    w.step(inputs);
    other?.step(inputs);
    hashes.push(hashWorld(w));
    if (!other && w.transports.length === 2) loadWorld(other = new World(calm, setup.seats, { ...options, seed: 4 }), JSON.parse(JSON.stringify(saveWorld(w))));
    if (other) assert.equal(hashWorld(other), hashes.at(-1), `snapshot at ${w.time}`);
  }
  assert.ok(w.over && other && w.convoys[0].caught);
  const replay = new Replay(recording), toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
  assert.equal(toEnd(), hashes.at(-1));
  replay.seek(0.4);
  while (!replay.ready) replay.catchUp(1000);
  replay.land();
  assert.equal(toEnd(), hashes.at(-1));
});

test('a computer pilot goes for the transports, but turns on an escort that is on top of it', () => {
  const w = battle(1), me = w.ships[0], foe = w.ships[2], pilot = new AIPilot(w, me, 'hard');
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, put = (what: Spot, dx: number) => { w.arena.place(what, t.x + dx, t.y + 100); };
  put(me, 500); put(foe, 1500);
  assert.equal(pilot.transportToStop()?.id, t.id);
  put(foe, 700);
  assert.equal(pilot.transportToStop(), null);
  assert.equal(new AIPilot(w, foe, 'hard').transportToStop(), null, 'and an escort leaves them alone');
  put(foe, 1500);
  stop(w);
  run(w, 0.1);
  assert.equal(pilot.transportToStop(), null);
});
type Spot = { x: number; y: number };

// ---------------------------------------------------------------- in the campaign

/** A campaign with the ark at a convoy that these ships escort. */
function there(guards = [A.id, C.id], change: (rules: CampaignRules) => void = () => {}): Campaign {
  const rules: CampaignRules = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(kind), count: 1 }] };
  change(rules);
  const c = wellEquipped(Campaign.start(rules, ships, 1)), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [guards];
  return c;
}
const beside = (c: Campaign, at: Hex) => hexesOf(c.rules.map).find((h) => hexDistance(h, at) === 1)!;
const full = (c: Campaign) => c.state.fleet.map((s) => s.crew), { transports, all } = kind.options[0].guards!.convoy!, { crew } = kind.options[0].gives as { crew: number };

/** The ark's ships have fought a convoy, lost none, and stopped this many of its transports. */
function stoppedConvoy(stopped: number) {
  const c = there(), had = c.state.crew;
  c.act(0);
  const fought = c.battle!.convoy, came = c.settle([full(c), [A.crew, 0]], 2, true, stopped);
  return { c, had, fought, came };
}
const aces = (c: Campaign) => c.state.fleet.filter((s) => s.name).length;
for (let stopped = 1; stopped <= transports; stopped++) {
  const every = stopped === transports, what = `with ${stopped} of ${transports} transports stopped`;

  test(`${what}, their crew comes aboard, and the convoy is gone`, () => {
    const { c, had, fought } = stoppedConvoy(stopped);
    assert.deepEqual(fought, { side: 1, count: transports, spec });
    assert.equal(c.state.crew - had, stopped * crew);
    assert.equal(c.state.places.length, 0);
  });

  test(`${what}, the fleet ${every ? 'gets an ace' : 'gets no ace'}`, () => {
    assert.equal(aces(stoppedConvoy(stopped).c), every ? all!.aces : 0);
  });

  test(`${what}, the player reads how many were stopped and the crew they brought`, () => {
    const says = outcomeText(stoppedConvoy(stopped).came, ship, campaign.quests.list);
    assert.ok(says.startsWith(every ? 'You stopped every transport. You got 36 crew' : `You stopped ${stopped} of ${transports} transports. You got ${stopped * crew} crew`), says);
  });

  test(`${what}, only the ship that was beaten gives a scan, and both that flew count a win`, () => {
    const { c, came } = stoppedConvoy(stopped);
    assert.deepEqual(came.scanned?.map((s) => s.id), [C.id]);
    assert.ok(c.state.fleet.slice(0, 2).every((s) => s.wins === 1));
  });

  test(`${what}, the result is a stopped convoy, and the campaign can be saved`, () => {
    const { c } = stoppedConvoy(stopped);
    assert.equal(battleResult(c, 'won', true, true).title, 'Convoy stopped');
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  });
}

test('a convoy that got away is gone, with nothing won but scans', () => {
  const c = there(), had = c.state.crew, { ark } = c.state;
  c.act(0);
  const came = c.settle([full(c), [A.crew, 0]], 2, true, 0);
  assert.deepEqual([c.state.crew, c.state.places.length, c.state.fleet.some((s) => s.wins || s.name)], [had, 0, false]);
  assert.match(outcomeText(came, ship, campaign.quests.list), /^Every transport got away\./);
  assert.deepEqual(c.state.ark, ark);
  assert.equal(battleResult(c, 'lost', true, true).title, 'The convoy got away');
  c.state.fleet = [{ id: 'mire_leech', crew: 1 }];
  assert.deepEqual(battleResult(c, 'drawn', false, true), { title: 'Nobody is left', sub: 'The ark falls back.' });
});

test('with every ship of the ark\'s lost, those stopped are still won, and the convoy is off', () => {
  for (const [stopped, left] of [[2, A.crew], [transports, A.crew], [1, 0]]) {
    const c = there(), had = c.state.crew, from = c.state.from = beside(c, c.state.ark);
    c.act(0);
    const came = c.settle([full(c).map(() => 0), [left, 0]], 3, false, stopped);
    assert.deepEqual([c.state.crew - had, c.state.places.length, c.state.fleet.length], [stopped * crew, 0, 0]);
    assert.deepEqual([c.state.ark.row, c.state.ark.col], [from.row, from.col], 'the ark falls back');
    assert.match(outcomeText(came, ship, campaign.quests.list), /^You stopped .* You lost the /);
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  }
});

test('ships that stop a transport and leave before the convoy is through count no win', () => {
  const c = there();
  c.act(0);
  c.settle([full(c), [A.crew, C.crew]], 2, false, 1);
  assert.deepEqual(c.state.fleet.map((s) => s.wins), c.state.fleet.map(() => undefined));
});

test('with none stopped it flies on, with the escort that is left, or for good', () => {
  for (const left of [[A.crew, 0], [0, 0]]) {
    const c = there();
    c.act(0);
    c.settle([full(c).map(() => 0), left], 3, false);
    assert.deepEqual(c.state.places.map((p) => p.guards), left[0] ? [[[A.id]]] : []);
  }
});

/** A convoy that the ark sees from 3 rows away. */
function fromAfar() {
  const c = there(), [p] = c.state.places;
  c.state.ark = { row: (p.row + 3) % c.rules.map.height, col: p.col };
  c.uncover(p);
  return { c, p };
}
/** All that the panel says of it. */
function panelOf({ c, p }: ReturnType<typeof fromAfar>): string {
  const { text, facts } = hexInfo(c, p, ship);
  return [text, ...facts.flat()].join(' ');
}

test('the player reads that the transports are unarmed, and have to be stopped by their engines', () => {
  const said = panelOf(fromAfar());
  assert.match(said, /3 unarmed transports.*shoot out the engines/);
});

test('from afar the player does not read what the transports carry', () => {
  assert.doesNotMatch(panelOf(fromAfar()), /prisoner|12 crew|\bace\b/);
});

test('the choice to fight a convoy says what each transport and all of them bring, and the escort', () => {
  const { c, p } = fromAfar();
  assert.equal(optionText(c, p, kind.options[0], 0), '12 crew for each of the 3 transports that you stop and an ace pilot if you stop them all, escorted by 2 ships');
});

/**
 * A convoy that does not hunt has had 40 turns, with the ark in its way whenever it could be. `each` looks after every
 * turn. `was`: where the convoy started.
 */
function inItsWay(each: (c: Campaign, p: Campaign['state']['places'][number]) => void = () => {}) {
  const c = there(undefined, (rules) => { rules.patrols.huntFrom = 0; }), [p] = c.state.places, was = { row: p.row, col: p.col };
  c.state.ark = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 1)!;
  c.state.alarm = 0;
  for (let k = 0; k < 40; k++) {
    // The ark stands in its way, whenever it can.
    const next: Hex | undefined = wayOf(c, p)[0];
    if (next && !c.placeAt(next)) c.state.ark = { row: next.row, col: next.col };
    assert.ok(c.endTurn());
    each(c, p);
    c.state.alarm = 0;
  }
  return { c, p, was };
}
/** Then the ark moved well out of its way, and a turn passed. */
function wayCleared() {
  const all = inItsWay(), { c, p } = all;
  c.state.ark = { ...hexesOf(c.rules.map).find((h) => hexDistance(h, p) > 4 && !wayOf(c, p).some((w) => hexDistance(w, h) < 2))! };
  c.endTurn();
  return all;
}

test('a convoy never runs into the ark, nor tells where it is', () => {
  inItsWay((c) => assert.deepEqual([c.battle, c.state.trail ?? null], [null, null]));
});

test('a convoy never comes for the ark', () => {
  inItsWay((c, p) => assert.ok(!hexDistance(p, p.goal!) || hexDistance(p.goal!, c.state.ark), 'the ark is never what it is after'));
});

test('a convoy waits while the ark is in its way', () => {
  const { p, was } = inItsWay();
  assert.deepEqual({ row: p.row, col: p.col }, was);
});

test('a convoy goes on once the way is clear', () => {
  const { p, was } = wayCleared();
  assert.equal(hexDistance(p, was), 1);
});

test('where the ark was last seen is nothing to a convoy', () => {
  const { c, p } = wayCleared(), { goal } = p;
  c.state.trail = { ...beside(c, p) };
  c.endTurn();
  assert.deepEqual(p.goal, goal);
});

test('a convoy takes another goal than the hex that the ark is on', () => {
  for (let seed = 1; seed <= 600; seed++) {
    const c = there(), [p] = c.state.places, far = hexesOf(c.rules.map).filter((h) => hexDistance(h, p) > 4);
    c.state.seed = seed;
    c.state.ark = { ...far[seed % far.length] };
    p.goal = seed % 2 ? { ...c.state.ark } : { row: p.row, col: p.col }; // (or it is there, and takes a new one)
    c.endTurn();
    assert.ok(hexDistance(p.goal!, c.state.ark) > 0, `${seed}`);
  }
});

test('a convoy that is headed for the hex where the ark is, or was, isn\'t said to look for it', () => {
  const c = there(), [p] = c.state.places, goal = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 4)!;
  p.goal = { ...goal };
  c.state.ark = { ...goal };
  assert.match(headingText(c, p), /^where the ark is, /);
  c.state.ark = { ...beside(c, goal) };
  c.state.trail = { ...goal };
  assert.match(headingText(c, p), /^(empty|unexplored) space, /);
});

/** A convoy of two, as a mod has it: what one ship escorts, and what each transport (`gives`) and all of them (`all`) bring. */
const modded = (gives: object, all: object, more = {}) => there([A.id], (rules) => { rules.places[0].options = [{ ...kind.options[0], ...more, gives, guards: { ...kind.options[0].guards!, convoy: { transports: 2, all } } }]; });
/** Win that fight, with this many transports stopped. */
const done = (c: Campaign, stopped: number) => { c.act(0); return c.settle([full(c), [0]], 2, true, stopped); };

test('a mod\'s gifts for each transport and for all of them come as one', () => {
  const c = modded({ crew: 1, blueprints: 1 }, { crew: 5, blueprints: 1 }), had = c.state.crew, came = done(c, 2);
  assert.equal(c.state.crew - had, 7);
  assert.equal(new Set(came.blueprints).size, came.blueprints.length, 'none twice');
});

for (const stopped of [0, 1]) {
  test(`a convoy to hold, with ${stopped} transports stopped, is ${stopped ? 'yours' : 'not yours'}`, () => {
    const c = modded({ crew: 1 }, {}, { holds: true }), [p] = c.state.places;
    done(c, stopped);
    assert.equal(!!p.held, stopped > 0);
  });
}

test('a convoy whose transports bring nothing by themselves says what all of them bring', () => {
  const c = modded({}, { aces: 1 }), [p] = c.state.places;
  assert.equal(optionText(c, p, c.kindOf(p).options[0], 0), 'an ace pilot if you stop them all, escorted by 1 ship');
});

test('the player hears which ship has an ace now that every transport was stopped', () => {
  const { c, came } = stoppedConvoy(transports), ace = c.state.fleet.find((s) => s.name)!, says = outcomeText(came, ship, campaign.quests.list);
  assert.ok(says.includes(`The ${ship(ace.id)!.name} is an ace now: ${ace.name}.`), says);
});

test('the player hears of an ace pilot who finds no ship without one', () => {
  const c = there();
  for (const s of c.state.fleet) s.name = 'Ace';
  c.act(0);
  const says = outcomeText(c.settle([full(c), [0, 0]], 2, true, transports), ship, campaign.quests.list);
  assert.ok(says.endsWith('An ace pilot was aboard, but you have no ship without one.'), says);
});

test('computer crews stop some of the transports of a convoy', () => {
  let stopped = 0;
  for (let seed = 1; seed < 5; seed++) {
    const c = there([A.id]);
    c.state.seed = seed;
    c.act(0);
    stopped += flyBattle(game, c.battle!)[3] ?? 0;
  }
  assert.ok(stopped >= 4, `${stopped} of 12`);
});

// ---------------------------------------------------------------- on the screen

/** The real game, in a fight with a convoy that one ship escorts. */
async function convoyFight() {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const c = p.game.campaign.run!, at = c.state.places.find((x) => x.kind === 'convoy')!;
  c.state.ark = { row: at.row, col: at.col };
  at.guards = [[A.id]];
  p.game.campaign.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  return p;
}

test('the screen counts the transports that are to be stopped', async () => {
  assert.equal((await convoyFight()).text('hold-clock'), '3 transports to stop');
});

for (const [some, title, says] of [[true, 'Convoy stopped', 'You stopped every transport'], [false, 'The convoy got away', 'Every transport got away']] as const) {
  test(`after a fight with a convoy, the result says: ${title}`, async () => {
    const p = await convoyFight(), world = p.game.world!;
    p.tickUntil(() => { for (const s of world.ships) s.invuln = 9999; for (const t of world.transports) t.hp = 9999; if (some && world.transports[0]) stop(world); return p.shows('over'); }, 6000);
    p.assertSays('over', title, says);
  });
}

/** A transport is under way, and its escort has let go of a decoy. `s`: a ship that attacks them, `at`: where its seeker is. */
function decoyed() {
  const w = battle(1, { theirs: [byId('red_marlin')] }), marlin = w.ships.find((s) => s.side === 1)!, [s] = w.ships;
  until(w, () => w.transports.length === 1);
  marlin.energy = 99;
  assert.ok(w.useAbility(marlin, 'secondary'));
  const [decoy] = w.drones, [t] = w.transports, at = { x: 0, y: 900 };
  Object.assign(marlin, { x: 50, y: 900 }); Object.assign(decoy, { x: 1000, y: 900 }); Object.assign(t, { x: -300, y: 900 });
  return { w, s, marlin, decoy, t, at };
}

test('a transport close by still counts for a seeker, though its escort has a decoy out', () => {
  const { w, s, t, at } = decoyed();
  assert.equal(w.quarryOf(s, at), t);
});

test('boarders and leeches go for the decoy, never for a transport close by', () => {
  const { w, s, decoy, at } = decoyed();
  assert.equal(w.quarryOf(s, at, true), decoy);
});

test('an escort\'s decoy draws a seeker from a transport that is farther off', () => {
  const { w, s, t, decoy, at } = decoyed();
  t.x = -600;
  assert.equal(w.quarryOf(s, at), decoy);
});

test('with the decoy gone, a seeker goes for the transport, and boarders for the ship', () => {
  const { w, s, marlin, decoy, t, at } = decoyed();
  decoy.alive = false; t.x = -20;
  assert.equal(w.quarryOf(s, at), t);
  assert.equal(w.quarryOf(s, at, true), marlin);
});

test('boarders, leeches and limpets fly past a transport, at the ship that escorts it', () => {
  for (const id of ['ravager_hulk', 'shard_lattice', 'mire_leech']) {
    const w = battle(1, { ours: [byId(id), B] }), [s] = w.ships, escort = w.ships.find((e) => e.side === 1)!;
    until(w, () => w.transports.length === 1);
    s.energy = 99;
    assert.ok(w.useAbility(s, 'secondary'));
    const [d] = w.drones, [t] = w.transports;
    w.arena.place(d, t.x + 300, t.y); w.arena.place(escort, t.x + 800, t.y); Object.assign(d, { vx: 0, vy: 100 });
    assert.equal(w.lureOf(s, d), t, 'the transport is nearer');
    run(w, 0.3);
    assert.ok(d.vx > 0, id);
  }
});
