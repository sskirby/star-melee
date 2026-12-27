// What the ark does for its ships in a battle of the campaign, once (src/ark-help.ts): a repair crate, a volley, or a ship
// of the reserve early, called with a key while the fight goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats, type Seat } from '../src/seats.ts';
import { AIPilot } from '../src/ai.ts';
import { degrees, toRadians } from '../src/angles.ts';
import { canHelp, crewCallsFor, HELP_KINDS, nextInReserve, sendHelp, type HelpKind } from '../src/ark-help.ts';
import { Campaign, crewLeft, flewIn } from '../src/campaign.ts';
import { hashWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { World } from '../src/sim.ts';
import { loadConfig } from '../src/config.ts';
import { framed } from '../src/framing.ts';
import { controlsFor } from '../src/key-layouts.ts';
import { byId, calm, config, hold, run, weightless } from './arena.ts';
import { openWell, spawnProjectile } from '../src/sim/projectiles.ts';
import { openGame } from './bare-game.ts';
import { ability, readJson, wellEquipped } from './helpers.ts';
import type { ControlsConfig, PlayerKeys } from '../src/types.ts';

const { campaign, ships } = await loadConfig(readJson), { help } = campaign;
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');

/** Ships of the ark against two of the Dominion, three seats at most on its side: a fourth ship is in reserve. */
function battle(ours = [A, B, C, A], rules = weightless) {
  const teamFleets = [ours, [B, B]], seats: Seat[] = teamSeats(teamFleets, [...ours.slice(0, 3).map(() => 0), 1, 1]);
  if (ours.length > 3) seats.push({ ship: ours[3], side: 0, empty: true });
  const w = new World(rules, seats, { seed: 2, teamFleets });
  for (const s of w.ships) s.invuln = 0;
  return w;
}

test('a repair crate appears by the ship, clear of the planet, and gives half a crew to whoever touches it', () => {
  const { r } = battle().centralBody;
  for (const [x, y, angle] of [[0, 700, 0], [r + 80, 0, 180], [0, -r - 80, 90]]) {
    const w = battle(), [s] = w.ships;
    Object.assign(s, { x, y, angle: toRadians(degrees(angle)), crew: 1, vx: 0, vy: 0 });
    assert.ok(sendHelp(w, 'crate', help));
    const [crate] = w.powerUps;
    assert.ok(w.arena.distance(crate, w.centralBody) > w.centralBody.r + crate.r, 'not in the planet');
    assert.ok(w.arena.distance(crate, s) < 300);
    run(w, w.game.powerUps.arrivalSeconds + 0.1);
    Object.assign(s, { x: crate.x, y: crate.y });
    run(w, 0.1);
    assert.equal(s.crew, 1 + Math.round(s.crewMax * help.crate.crewShare));
    assert.equal(w.powerUps.length, 0);
  }
});

test('a volley flies past the ship at the nearest enemy, through its own ships', () => {
  const w = battle(), [s, partner, third, foe, other] = w.ships;
  Object.assign(s, { x: -1500, y: 900 }); Object.assign(partner, { x: -1400, y: 900 }); Object.assign(third, { x: -1450, y: 950 });
  Object.assign(foe, { x: -900, y: 900 }); Object.assign(other, { x: 1500, y: -900 });
  const before = w.ships.map((x) => x.crew);
  assert.ok(sendHelp(w, 'volley', help));
  assert.equal(w.projectiles.length, help.volley.rows * help.volley.shells);
  hold(w, help.volley.seconds, [{}], ...w.ships);
  assert.deepEqual([s, partner, third, other].map((x) => x.crew), [0, 1, 2, 4].map((i) => before[i]));
  assert.ok(foe.crew < before[3], 'hit');
  // For another ship it comes from behind that one.
  Object.assign(third, { x: 1300, y: -900 });
  w.projectiles.length = 0;
  assert.ok(sendHelp(w, 'volley', help, 2));
  assert.ok(w.projectiles.every((shell) => w.arena.distance(shell, third) < w.arena.distance(shell, s)));
});

test('a ship called early is a fourth beside the three, and the fleet counts it', () => {
  const w = battle(), spare = w.ships.at(-1)!;
  run(w, 8);
  assert.ok(!spare.alive, 'nobody comes by themselves');
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  assert.equal(nextInReserve(w)?.id, A.id);
  assert.equal(flewIn(w, 0), 3);
  assert.ok(sendHelp(w, 'reserve', help));
  assert.ok(!canHelp(w, 'reserve'), 'only one seat');
  run(w, w.game.match.gate.openSeconds + 1);
  assert.ok(w.ships.at(-1)!.alive);
  assert.equal(w.ships.at(-1)!.nth, 3);
  assert.equal(flewIn(w, 0), 4);
  assert.equal(crewLeft(w, 0).length, 4);
  w.ships[0].alive = false; w.ships[0].lostFor = 0;
  run(w, 8);
  assert.ok(!w.ships[0].alive, 'nobody is left for the first seat');
});

test('the empty seat keeps no battle going: without the others and a reserve, it is lost', () => {
  const w = battle();
  // (Everyone at once, the first to come after them too.)
  w.fleets[0] = w.fleets[1] = w.fleets[2] = w.fleets[5] = [A, B, C];
  for (const s of w.ships.slice(0, 3)) s.alive = false;
  assert.deepEqual(w.sidesLeft(), [1]);
  assert.ok(!framed(w).includes(w.ships[5]), 'nor does the camera look at it');
  assert.ok(!canHelp(w, 'crate') && !canHelp(w, 'volley') && !canHelp(w, 'reserve'), 'and there is nobody to help');
});

test('with no more than three ships there is none to send, and nothing can be called once it is decided', () => {
  const w = battle([A, B, C]);
  assert.equal(w.ships.length, 5);
  assert.ok(!canHelp(w, 'reserve') && canHelp(w, 'crate') && canHelp(w, 'volley'));
  w.endTimer = 1;
  assert.ok(!sendHelp(w, 'crate', help));
  assert.equal(w.powerUps.length, 0);
});

test('a crew that flies by itself calls for a crate at half its people', () => {
  const w = battle(), [s] = w.ships;
  assert.equal(crewCallsFor(w, help), null);
  s.crew = Math.floor(s.crewMax / 2);
  assert.equal(crewCallsFor(w, help), 'crate');
});

test('a replay has the ark\'s help in it at the same moment, also after a jump back', () => {
  for (const kind of HELP_KINDS) {
    const options = { teamFleets: [[A, B, C, A], [B, B]] }, seats = teamSeats(options.teamFleets, [0, 0, 0, 1, 1, 0]).map((s, i) => ({ ...s, human: !i, empty: i === 5 }));
    const setup = { game: config, seats, options, help };
    const world = new World(config, seats, { ...options, seed: 7 }), recording = new Recording(setup, world);
    const pilots = world.ships.map((s, i) => (i ? new AIPilot(world, s) : null));
    const play = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        const keys = pilots.map((p) => p?.update() ?? { thrust: true });
        recording.addInputs(keys);
        world.step(keys);
      }
    };
    play(200);
    assert.ok(recording.call(kind));
    const called = recording.steps;
    play(400);
    const end = hashWorld(world), replay = new Replay(recording);
    const toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
    assert.equal(toEnd(), end, kind);
    for (const from of [called - 100, called + 100]) {
      replay.seek(from / recording.steps);
      while (!replay.ready) replay.catchUp(1000);
      replay.land();
      assert.equal(toEnd(), end, `${kind}, again from step ${from}`);
    }
  }
});

/** The real game in a battle with the Dominion's flagship, which the player flies, or the crew does. */
async function flown({ fleet = 4, crewFlies = false, safe = true, parts }: { fleet?: number; crewFlies?: boolean; safe?: boolean; /** What the ark has (everything, if left out). */ parts?: string[] } = {}) {
  const p = await openGame();
  p.game.setMode('campaign');
  p.game.startMatch();
  p.game.campaign.startNew(7);
  const c = wellEquipped(p.game.campaign.run!), [first] = c.state.fleet;
  if (parts) c.state.refits = parts;
  while (c.state.fleet.length < fleet) c.state.fleet.push({ ...first });
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
  p.game.startsIn = 0;
  const world = p.game.world!;
  if (safe) for (const s of world.ships) s.invuln = 999;
  p.tick();
  return { p, world };
}

test('a key asks the ark for help while the fight goes on, 1 to 3 pick, and that is all for this battle', async () => {
  const { p, world } = await flown();
  assert.equal(p.text('btn-ark'), 'Call the ark (E)');
  assert.ok(!p.shows('btn-help-crate'));
  p.press('Digit1');
  assert.equal(world.powerUps.length, 0, 'not before the ark is asked');
  p.press('KeyE');
  const name = nextInReserve(world)!.name, before = world.time;
  assert.deepEqual(['btn-help-crate', 'btn-help-volley', 'btn-help-reserve', 'btn-ark'].map((id) => p.text(id)), ['Repair crate (1)', 'Volley (2)', `Send in ${name} (3)`, 'Not now (E)']);
  p.tick(10);
  assert.ok(world.time > before, 'no pause');
  p.press('KeyE');
  assert.ok(!p.shows('btn-help-crate'));
  p.press('KeyE');
  p.press('Digit3');
  assert.ok(!world.ships.some((s) => s.onCall === 'free'), 'called');
  assert.ok(!p.shows('btn-ark') && !p.shows('btn-help-crate'), 'once in a battle');
  p.press('KeyE');
  p.press('Digit1');
  assert.equal(world.powerUps.length, 0);
});

test('the ark has no ship to send when all of them are in the fight', async () => {
  const { p, world } = await flown({ fleet: 3 });
  p.press('KeyE');
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  p.press('Digit3');
  assert.equal(p.game.campaign.help, 'asked', 'it can still do something else');
  p.press('Digit2');
  assert.equal(p.game.campaign.help, 'used');
  assert.ok(world.projectiles.length >= help.volley.rows * help.volley.shells);
});

test('by touch the crate has its own name too, and the reserve is only gone if it is', async () => {
  const { p, world } = await flown();
  p.game.touchUi = true;
  Object.assign(p.game.setup!, { help: { ...help, crate: { ...help.crate, name: 'Med kit' } } });
  p.game.campaign.askArk();
  assert.deepEqual(['btn-help-crate', 'btn-help-reserve'].map((id) => p.text(id)), ['Med kit', 'Reserve']);
  p.game.campaign.retreat();
  assert.equal(world.leaving, 0);
  assert.equal(p.text('btn-help-reserve'), 'Reserve stays home');
});

test('a crew that flies has no button for it, and calls by itself', async () => {
  const { p, world } = await flown({ crewFlies: true });
  assert.ok(!p.shows('btn-ark'));
  assert.equal(p.game.campaign.help, 'ready');
  world.ships[0].crew = 1;
  p.tick(2);
  assert.equal(p.game.campaign.help, 'used');
});

test('without any part for it the ark can\'t be called, and otherwise only for what it has', async () => {
  const { p } = await flown({ parts: ['bay-2'] });
  assert.ok(!p.shows('btn-ark'));
  p.press('KeyE');
  assert.equal(p.game.campaign.help, null);
  const some = await flown({ parts: ['guns'] });
  some.p.press('KeyE');
  assert.deepEqual(['btn-help-crate', 'btn-help-volley', 'btn-help-reserve'].map((id) => some.p.shows(id)), [false, true, false]);
  some.p.press('Digit1');
  assert.deepEqual([some.p.game.campaign.help, some.world.powerUps.length], ['asked', 0]);
  some.p.press('Digit2');
  assert.equal(some.p.game.campaign.help, 'used');
});

test('with battle stations it can be called twice', async () => {
  const { p, world } = await flown({ parts: ['crates', 'guns', 'standby'] });
  p.press('KeyE');
  p.press('Digit2');
  assert.deepEqual([p.game.campaign.help, p.text('btn-ark')], ['ready', 'Call the ark (E)']);
  p.press('KeyE');
  p.press('Digit1');
  assert.deepEqual([p.game.campaign.help, p.shows('btn-ark'), world.powerUps.length], ['used', false, 1]);
});

test('a crew that may call twice waits with the second crate until the first is gone', () => {
  const w = battle([A, B, C, C]);
  w.ships[0].crew = 1;
  assert.ok(sendHelp(w, 'crate', help));
  assert.equal(crewCallsFor(w, help), null);
  w.powerUps = [];
  assert.equal(crewCallsFor(w, help), 'crate');
});

test('a second call can bring a second ship of the reserve, and with nobody left to send there is nothing to call for', async () => {
  const { p, world } = await flown({ fleet: 5, parts: ['scramble', 'standby'] });
  for (const left of [2, 1]) {
    p.press('KeyE');
    assert.match(p.text('btn-help-reserve'), /^Send in /, `${left} calls left`);
    p.press('Digit3');
    for (let i = 0; i < 60 * 5; i++) world.step([]);
    assert.equal(world.ships.filter((s) => !s.side && s.alive).length, 4 - left);
  }
  assert.ok(!p.shows('btn-ark'));
  assert.ok(!(await flown({ fleet: 3, parts: ['bay-2', 'bay-3', 'scramble'] })).p.shows('btn-ark'), 'nobody in reserve from the start');
  assert.ok((await flown({ fleet: 3, parts: ['bay-2', 'bay-3', 'scramble', 'guns'] })).p.shows('btn-ark'), 'but there is a volley');
});

test('the crew calls for what the ark has, one thing at a time, and nobody gets what it hasn\'t', () => {
  const w = battle([A, B, C, C]), only = (...kinds: HelpKind[]) => ({ ...help, kinds });
  w.ships[0].crew = 1;
  assert.equal(sendHelp(w, 'crate', only('volley')), false);
  assert.deepEqual([only('volley'), only('volley', 'reserve'), only('reserve', 'crate')].map((has) => crewCallsFor(w, has)), ['volley', 'reserve', 'crate']);
  assert.ok(sendHelp(w, 'reserve', help));
  assert.equal(crewCallsFor(w, help), null, 'not while that ship is on its way');
  const v = battle();
  v.ships[0].crew = 1;
  v.ships.find((s) => s.side)!.onCall = 'called';
  assert.equal(crewCallsFor(v, only('volley')), 'volley', 'whoever of the enemies is still to come');
  assert.ok(sendHelp(v, 'volley', help));
  v.step([]);
  assert.equal(crewCallsFor(v, only('volley')), null, 'nor two volleys at once');
});

test('the buttons keep up with the fight: no reserve is offered that has come in already, and none once it is decided', async () => {
  const { p, world } = await flown();
  p.press('KeyE');
  p.strike(1); // whose place the fourth ship takes
  p.tick(60 * 5);
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  world.endTimer = 1;
  p.tick();
  assert.ok(!p.shows('ark-bar'));
});

test('other fights have no ark, and neither has the next battle an old call', async () => {
  const { p } = await flown();
  p.press('KeyE');
  p.press('Digit2');
  p.game.quitMatch();
  p.game.startMatch();
  p.game.campaign.startBattle();
  assert.equal(p.game.campaign.help, 'ready');
  p.game.quitMatch();
  p.game.setMode('duel');
  p.game.startMatch();
  p.tick();
  assert.equal(p.game.campaign.help, null);
  assert.ok(!p.shows('ark-bar'));
});

test('a replay of a fight that the crew flew has the crate it called for, seen by the pilots at the same moment', async () => {
  const { p, world } = await flown({ crewFlies: true, safe: false }), recording = p.game.recording!;
  p.tickUntil(() => p.game.campaign.help === 'used', 60 * 60);
  p.tick(120);
  assert.equal(p.game.state, 'playing');
  const replay = new Replay(recording);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
});

test('a ship called while others are lost comes after theirs, and is the one that was named', () => {
  for (const [reserve, dead] of [[1, 0.5], [1, 2], [1, 2.9], [2, 0], [2, 0.5], [2, 2], [2, 2.9]]) {
    const w = battle([A, B, C, C, A].slice(0, 3 + reserve)), what = `${reserve} in reserve, lost for ${dead} s`;
    run(w, 8); // (longer than anyone who is lost waits)
    w.ships[0].alive = false; w.ships[0].lostFor = dead;
    run(w, w.dt / 2);
    const named = nextInReserve(w);
    assert.equal(named?.id, reserve === 2 ? A.id : undefined, what);
    const seat = w.ships[5];
    assert.equal(sendHelp(w, 'reserve', help), reserve === 2, what);
    if (seat) { seat.lostFor = 0; assert.ok(!framed(w).includes(seat), 'the camera waits for it'); seat.lostFor = Math.min(1.5, w.ships[0].lostFor); }
    run(w, 6);
    assert.equal(w.ships[0].cfg.id, C.id, what);
    assert.ok(w.ships[0].alive, what);
    if (named) assert.deepEqual([w.ships[5].alive, w.ships[5].cfg.id], [true, named.id], what);
  }
});

test('a volley is not for a cloaked ship, reaches across the arena, and gets past a planet behind the ship', () => {
  const lost = (from: number, to: number, cloak = 0, behind = 0) => {
    const w = battle(), [s, partner, third, foe, other] = w.ships, y = behind ? 0 : 1000;
    Object.assign(s, { x: from, y }); Object.assign(foe, { x: to, y, cloak }); Object.assign(other, { cloak: 99, x: 0, y: -1300 });
    Object.assign(partner, { x: -200, y: -1200 }); Object.assign(third, { x: 200, y: -1200 });
    const crew = foe.crew;
    if (!canHelp(w, 'volley')) return null;
    sendHelp(w, 'volley', help);
    hold(w, help.volley.seconds, [{}], ...w.ships);
    return crew - foe.crew;
  };
  assert.equal(lost(-1000, 0, 99), null);
  for (const away of [600, 1650, 2300]) assert.ok(lost(-1200, -1200 + away)! > 0, `${away} away`);
  const { r } = battle().centralBody;
  for (const gap of [40, 200, 400]) assert.ok(lost(r + gap, r + gap + 600, 0, 1)! > 0, `the planet ${gap} behind`);
});

test('a crate called on the way into the planet circles it instead', () => {
  for (const [away, speed] of [[500, 200], [700, 300], [900, 300], [1200, 400]]) {
    const w = battle([A, B, C, A], calm), [s] = w.ships;
    for (const x of w.ships) x.invuln = 99;
    Object.assign(s, { x: away, y: 0, vx: -speed, vy: 0, angle: Math.PI });
    sendHelp(w, 'crate', help);
    const [crate] = w.powerUps;
    for (const x of w.ships) Object.assign(x, { x: -2000, y: -1300 });
    hold(w, 6, [{}], ...w.ships);
    assert.ok(crate.alive, `${away} away at ${speed}`);
  }
});

test('a crate doesn\'t keep the arena\'s own power-ups away, and pilots find it beside one', () => {
  const rules = { ...weightless, powerUps: { ...weightless.powerUps, enabled: true } }, first = (call: boolean) => {
    const w = battle([A, B, C, A], rules), [s] = w.ships;
    if (call) { sendHelp(w, 'crate', help); w.powerUps[0].t = 0.1; }
    for (let i = 0; i < 60 / w.dt; i++) { hold(w, w.dt, [{}], ...w.ships); if (w.powerUps.some((p) => !p.sent)) return { w, s, at: w.time }; }
    throw new Error('none came');
  };
  const { w, s, at } = first(false);
  assert.ok(Math.abs(first(true).at - at) < 0.1);
  w.powerUps[0].what = { name: 'Nothing', weight: 1, color: '#ffffff' };
  assert.equal(new AIPilot(w, s).powerUpToFetch(), null);
  s.crew = 1;
  sendHelp(w, 'crate', help);
  delete w.powerUps[1].presence;
  assert.ok(new AIPilot(w, s).powerUpToFetch());
});

test('a rebel who was just lost does not hold up the ship that the ark sends', async () => {
  const { world } = await flown(), seat = world.ships.findIndex((s) => s.onCall === 'free'), { waitSeconds, openSeconds } = world.game.match.gate;
  const rebel = world.ships.find((s) => s.side === 0 && s.player === 2)!;
  world.fleets[rebel.player] = [rebel.cfg];
  Object.assign(rebel, { alive: false, nth: 0, lostFor: 0 });
  assert.ok(sendHelp(world, 'reserve', help));
  assert.equal(world.ships[seat].lostFor, waitSeconds - openSeconds);
});

test('the empty seat is on no screen until its ship is there: not in the boxes, the pause menu or the result', async () => {
  for (const [fleet, dots] of [[4, 1], [5, 2], [8, 0]]) {
    const { p, world } = await flown({ fleet }), seats = () => (p.text('hud').match(/Wing \d/g) ?? []).length;
    const left = () => p.all('data-left')[0], full = () => (left().match(/size-2/g) ?? []).length;
    assert.equal(seats(), 2);
    assert.match(left(), new RegExp(`data-left="${fleet - 3}"`));
    if (dots) assert.equal(full(), dots); else assert.match(left(), />5</);
    p.press('Escape');
    assert.equal((p.html('id="pause"').match(/pause-ship/g) ?? []).length, 6);
    p.press('Escape');
    p.press('KeyE');
    p.press('Digit3');
    p.tick(30);
    assert.equal(seats(), 2, 'still on its way');
    p.tick(120);
    assert.equal(seats(), 3);
    assert.match(left(), new RegExp(`data-left="${fleet - 4}"`));
    if (dots) assert.equal(full(), dots);
    assert.equal(world.ships.length, 7);
  }
  const { p } = await flown();
  p.destroy(3, 4, 5);
  assert.match(p.html('id="over"'), /You, Wing 2 and Wing 3</);
});

test('there is no help in a quest\'s duel, and none before "Go!"', async () => {
  const c = wellEquipped(Campaign.start(campaign, ships, 3)), [first] = c.state.fleet;
  while (c.state.fleet.length < 5) c.state.fleet.push({ ...first });
  const card = campaign.quests.list.find((q) => q.id === 'last-duel')!, step = card.steps.findIndex((s) => s.fight);
  c.state.quests = [{ id: card.id, ship: 'kharr_raptor', step, at: { ...c.state.ark }, until: 99, guards: [] }];
  assert.ok(c.fightFor(c.state.quests[0]) !== false);
  const { help: none, seats } = c.battle!;
  assert.deepEqual([none, seats.map((s) => [s.side, s.empty])], [undefined, [[0, undefined], [1, undefined]]]);

  const { p } = await flown();
  p.game.startsIn = 1;
  p.press('KeyE');
  assert.equal(p.game.campaign.help, 'ready');

  // Nor while it counts down after a pause, with what the ark can do on offer from before it: the buttons are away then.
  p.game.startsIn = 0;
  p.press('KeyE');
  assert.equal(p.game.campaign.help, 'asked');
  p.game.config.campaign.countdown = 3;
  p.press('Escape');
  p.press('Escape');
  p.press('Digit1');
  assert.deepEqual([p.game.countdown, p.game.campaign.help], ['3', 'asked']);
  p.game.startsIn = 0;
  p.press('Digit1');
  assert.equal(p.game.campaign.help, 'used');
});

test('the ark\'s key gives way to whoever else has it, and says so', async () => {
  const { p } = await flown(), { controls } = p.game.config, [one, ...others] = controls.players;
  const set = (more: object) => { Object.assign(p.game.config.controls, more); };
  const shipped = { ...controls };
  assert.equal(p.game.campaign.arkKey, 'KeyE');
  assert.ok(p.down('KeyE').defaultPrevented, 'the browser does nothing with it');
  p.up('KeyE');
  set({ ark: 'ArrowLeft' });
  assert.ok(!('left' in p.game.steering.at(-1)!), 'an arrow that calls the ark moves no highlight');
  set(shipped);
  for (const other of [{ mute: 'KeyE' }, { mode: 'KeyE' }, { players: [{ ...one, secondary: 'KeyE' }, ...others] }]) {
    set(other);
    assert.equal(p.game.campaign.arkKey, undefined);
    set(shipped);
  }
});

/** The keys for what the ark can do, in a battle with some keys changed. */
async function helpKeysWith(change: (one: PlayerKeys, two: PlayerKeys) => Partial<ControlsConfig>): Promise<(string | undefined)[]> {
  const { p } = await flown(), { controls } = p.game.config;
  Object.assign(controls, change(controls.players[0], controls.players[1]));
  return [0, 1, 2].map((i) => p.game.campaign.helpKey(i));
}
const NEXT_THREE = ['Digit4', 'Digit5', 'Digit6'];

for (const use of ['mute', 'ark', 'pause', 'mode', 'retreat'] as const) {
  test(`4 to 6 pick what the ark does if one of 1 to 3 is the key for ${use}`, async () => {
    assert.deepEqual(await helpKeysWith(() => ({ [use]: 'Digit1' })), NEXT_THREE);
  });
}

for (const key of ['Digit1', 'Digit2', 'Digit3']) {
  test(`4 to 6 pick what the ark does if a player flies with ${key}`, async () => {
    assert.deepEqual(await helpKeysWith((one, two) => ({ players: [{ ...one, primary: key }, two] })), NEXT_THREE);
  });
}

test('7 to 9 pick what the ark does if players fly with one of 1 to 3 and one of 4 to 6', async () => {
  const keys = await helpKeysWith((one, two) => ({ players: [{ ...one, primary: 'Digit1' }, { ...two, primary: 'Digit5' }] }));
  assert.deepEqual(keys, ['Digit7', 'Digit8', 'Digit9']);
});

test('what the ark does has whichever digits are free if no three together are', async () => {
  const keys = await helpKeysWith((one, two) => ({ players: [{ ...one, primary: 'Digit1' }, { ...two, primary: 'Digit5' }], mute: 'Digit9' }));
  assert.deepEqual(keys, ['Digit2', 'Digit3', 'Digit4']);
});

test('far apart, the buttons for the ark\'s help name the keys that pick them', async () => {
  const { p } = await flown();
  p.game.pickKeyLayout('apart');
  p.press('KeyA');
  assert.deepEqual(['btn-help-crate', 'btn-help-volley', 'btn-ark'].map((id) => p.text(id)), ['Repair crate (4)', 'Volley (5)', 'Not now (A)']);
});

test('far apart, 4 asks the ark for a crate and 2, which is thrust, for nothing', async () => {
  const { p, world } = await flown();
  p.game.pickKeyLayout('apart');
  p.press('KeyA');
  p.press('Digit2');
  assert.ok(p.shows('btn-help-crate'));
  p.press('Digit4');
  assert.equal(world.powerUps.length, 1);
});

test('keys saved before the ark had one: E stays what it was, and the ark goes without', async () => {
  const { controls } = await loadConfig(readJson), [one, ...others] = controls.players, players = [{ ...one, secondary: 'KeyE' }, ...others];
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: { players } }, controls).ark, undefined);
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: { mode: 'KeyE' } }, controls).ark, undefined);
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: {} }, controls).ark, 'KeyE');
  // A tweak that does the same is no problem to report.
  const problems: unknown[] = [];
  await loadConfig(async (file) => { const json = await readJson(file); return file.endsWith('controls.json') ? { ...json as object, players } : json; }, (found) => { problems.push(...found); });
  assert.deepEqual(problems, []);
});

test('a repair crate doesn\'t appear on a singularity', () => {
  const sent = (hole?: { x: number; y: number }) => {
    const w = battle(), [s] = w.ships;
    Object.assign(s, { x: 0, y: 700, crew: 1, vx: 0, vy: 0 });
    if (hole) openWell(w, spawnProjectile(w, s, { ...hole, angle: s.angle, speed: 0, ab: ability(byId('singularity_frigate'), 'secondary', 'projectile') }));
    assert.ok(sendHelp(w, 'crate', help));
    const { x, y, r } = w.powerUps[0];
    return { w, x, y, r };
  };
  const { x, y } = sent(), other = sent({ x, y });
  assert.ok(other.w.clearOfBodies(other, other.r));
});
