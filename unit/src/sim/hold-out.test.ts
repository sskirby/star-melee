// Battles that are won by lasting (src/sim/hold-out.ts): ships that keep coming in through gates, the clock, who has won,
// and what the campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-battle.ts';
import { battleResult, holdText, optionText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { starters } from '../../../src/sim/sides.ts';
import { World } from '../../../src/sim/sim.ts';
import type { HoldOut } from '../../../src/sim/hold-out.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import type { CampaignGuards } from '../../../src/config/types.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { byId, calm, run, weightless, seated } from './arena.ts';
import { openGame, type BareGame } from '../../../integration/support/bare-game.ts';
import { worldOf } from '../campaign/campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from '../campaign/equipped.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded);
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');

const SIDES = [0, 0, 1, 1];
/** Two ships that have to last ten seconds, against two that come in after `arrivals`. */
function battle({ arrivals = [0, 0, 0, 5], theirs = [B, C], ...holdOut }: Partial<HoldOut> & { arrivals?: number[]; theirs?: typeof A[] } = {}): World {
  const teamFleets = [[A, B], theirs];
  const w = new World(weightless, seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals }), { seed: 2, teamFleets, holdOut: { side: 0, seconds: 10, ...holdOut }, ...(holdOut.exit && { wayOut: campaign.retreat }) });
  for (const s of w.ships) s.invuln = 999;
  return w;
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('ships come in through gates, each at its own time', () => {
  const w = battle({ arrivals: [0, 0, 3, 6] }), alive = () => w.ships.map((s) => s.alive);
  assert.deepEqual(alive(), [true, true, false, false]);
  assert.deepEqual(w.sidesLeft(), [0, 1], 'though none of theirs is there yet');
  const came = [0, 0];
  while (w.time < 9) { run(w, 0.1); [2, 3].forEach((i, k) => { if (w.ships[i].alive) came[k] ||= w.time; }); }
  came.forEach((t, k) => assert.ok(Math.abs(t - [3, 6][k]) < 0.2, `${k}: ${t}`));
  assert.deepEqual(w.ships.slice(2).map((s) => [s.cfg.id, s.nth]), [[B.id, 0], [C.id, 1]]);
});

test('beating one early brings none of the others early, and a ship that is left over takes its place', () => {
  const SIX = [0, 0, 0, 1, 1, 1], arrivals = [0, 0, 0, 0, 6, 12];
  for (const extra of [0, 1]) {
    const teamFleets = [[A, A, A], [A, B, C, A].slice(0, 3 + extra)], came: [number, number][] = [];
    const w = new World(weightless, seated(starters(teamFleets, SIX), { sides: SIX, arrivals }), { seed: 2, teamFleets, holdOut: { side: 0, seconds: 30 } });
    for (const s of w.ships) s.invuln = 999;
    run(w, 1);
    beat(w, 3);
    for (let there = 0; w.time < 20;) {
      run(w, 0.1);
      const now = w.ships.filter((s) => s.side === 1 && s.alive).length;
      if (now > there) came.push([Math.round(w.time), now]);
      there = now;
    }
    assert.deepEqual(came, extra ? [[1 + weightless.match.gate.waitSeconds, 1], [6, 2], [12, 3]] : [[6, 1], [12, 2]]);
  }
});

/** A moment before the time is up. */
function lastMoments(): World {
  const w = battle();
  run(w, 9.8);
  return w;
}
/** The time has just run out. */
function timeUp(): World {
  const w = lastMoments();
  w.drainEvents();
  run(w, 0.4);
  return w;
}
/** And the fight's last moments are over. */
function heldOut(): World {
  const w = timeUp();
  end(w);
  return w;
}

test('until the time is up everybody is still fighting', () => {
  const w = lastMoments();
  assert.deepEqual([w.held, w.ships.map((s) => s.alive)], [false, [true, true, true, true]]);
});

test('once the time is up the enemies who are left fly off', () => {
  const w = timeUp();
  assert.deepEqual([w.held, w.ships.map((s) => s.alive), w.ships.map((s) => !!s.left)], [true, [true, true, false, false], [false, false, true, true]]);
});

test('each enemy who flies off goes through a gate, which can be heard', () => {
  const w = timeUp();
  assert.equal(w.gates.length, 2, 'each through a gate that closes behind it');
  assert.deepEqual(w.drainEvents().flatMap((e) => (e.type === 'gate' ? [e.player] : [])), [2, 3]);
});

test('a battle that lasted until the time was up is won', () => {
  const w = heldOut();
  assert.deepEqual([w.over, w.winner], [true, 0]);
});

test('enemies who flew off don\'t come back, and don\'t count as beaten', () => {
  const w = heldOut();
  assert.equal(w.ships.filter((s) => s.alive).length, 2, 'and nobody comes back');
  assert.ok(crewLeft(w, 1).every((n) => n > 0), 'they weren\'t beaten');
});

test('either side can be the one that has to last, with more ships of the other\'s still to come', () => {
  const w = new World(weightless, seated([A, A], { reserves: [[A], []] }), { seed: 2, holdOut: { side: 1, seconds: 2 } });
  for (const s of w.ships) s.invuln = 999;
  run(w, 2.1);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, true, 1]);
});

test('beating them all before that wins too, unless it goes on to the end', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd });
    run(w, 1);
    beat(w, 2, 3);
    end(w);
    assert.deepEqual([w.over, w.held], [!toTheEnd, false]);
    run(w, 10);
    assert.deepEqual([w.over, w.held, w.winner], [true, toTheEnd, 0]);
  }
});

test('nobody of the side that has lasted is lost in the last moments', () => {
  const w = battle();
  run(w, 10.1);
  assert.ok(w.held && !w.over);
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.winner, w.ships.slice(0, 2).map((s) => s.alive)], [0, [true, true]]);
});

test('a last ship that is lost in the very step the time runs out has not lasted', () => {
  const w = battle();
  while (w.time + w.dt < 10) w.step([]);
  assert.equal(w.held, false);
  beat(w, 0, 1);
  w.step([]);
  assert.ok(w.time >= 10);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
});

test('a battle that is decided just before the time is up is not one that was held', () => {
  const w = battle({ arrivals: [0, 0, 0, 0] });
  run(w, 9.5);
  beat(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '', 'and the clock is gone');
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 0]);
});

test('beating those who are there is not enough while more are to come', () => {
  const w = battle({ arrivals: [0, 0, 0, 8] });
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.equal(w.over, false);
});

test('whoever has to last loses with their last ship, however long the clock still runs', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ toTheEnd });
    run(w, 1);
    beat(w, 0, 1);
    run(w, 11 + w.game.match.endDelay);
    assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  }
});

test('a last ship that is lost with the last enemy is no win, though it had to go on to the end', () => {
  const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd: true });
  run(w, 1);
  beat(w, 0, 1, 2, 3);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, -1]);
});

test('a battle that nobody has to last ends as ever, whoever comes in late', () => {
  const teamFleets = [[A, B], [B, C]], w = new World(calm, teamSeats(teamFleets, SIDES), { seed: 2, teamFleets });
  assert.deepEqual([w.held, w.late, holdText(w)], [false, [false, false, false, false], '']);
});

test('it plays the same in a replay, also after going back in it', () => {
  const options = { teamFleets: [[A, B], [B, C]], holdOut: { side: 0, seconds: 8 } };
  const setup = { game: calm, seats: teamSeats(options.teamFleets, SIDES).map((s, i) => ({ ...s, human: true, arrives: [0, 0, 2, 5][i] })), options };
  const w = new World(calm, setup.seats, { ...options, seed: 4 }), recording = new Recording(setup, w), hashes: number[] = [];
  while (!w.over && w.time < 20) {
    const inputs = w.ships.map((_, i) => ({ left: i === 0, right: false, thrust: hashes.length % 90 < 30, primary: true, secondary: false }));
    recording.addInputs(inputs);
    w.step(inputs);
    hashes.push(hashWorld(w));
  }
  assert.ok(w.held);
  const replay = new Replay(recording);
  const toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
  assert.equal(toEnd(), hashes.at(-1));
  for (const from of [60, hashes.length - 40]) {
    replay.seek(from / recording.steps);
    while (!replay.ready) replay.catchUp(1000);
    replay.land();
    assert.equal(toEnd(), hashes.at(-1), `again from step ${from}`);
  }
});

// ---------------------------------------------------------------- with a way out to reach

/** The same battle, but whoever lasts has to leave through a gate then: the time is just up. */
function wayOutOpen(): World {
  const w = battle({ arrivals: [0, 0, 0, 0], exit: true });
  run(w, 10.1);
  return w;
}
/** Puts this ship in front of the gate, flying into it. */
function fliesIn(w: World, i: number): void {
  const [gate] = w.gates.filter((g) => g.exit);
  Object.assign(w.ships[i], { x: gate.x, y: gate.y, vx: 0, vy: 0 });
}

test('with a way out to reach, the enemies stay when the time is up, and a gate opens', () => {
  const w = wayOutOpen();
  assert.deepEqual(w.ships.map((s) => s.alive), [true, true, true, true]);
  assert.deepEqual([w.gates.filter((g) => g.exit).length, w.endTimer], [1, null]);
});

test('whoever reaches the way out has won, with the crew it has', () => {
  const w = wayOutOpen(), { crew } = w.ships[0];
  for (let i = 0; i < 600 && !w.ships[0].left; i++) { fliesIn(w, 0); w.step([]); }
  assert.ok(w.ships[0].left);
  beat(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, resultOf(w).crew.slice(0, 2)], [true, 0, [crew, 0]]);
});

test('whoever is beaten before the way out has lost, though they lasted', () => {
  const w = wayOutOpen();
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

test('a shower comes from outside, whatever the arena would have had', () => {
  for (let seed = 1; seed < 9; seed++) assert.equal(battleTheme(game, 'normal', seed, { shower: true })?.asteroidField.layout, 'shower');
  assert.equal(battleTheme(game, 'normal', 1, { shower: false, asteroids: 1 }), undefined);
});

// ---------------------------------------------------------------- in the campaign

const station = campaign.places.find((p) => p.id === 'station')!, { holdOut } = station.options[0].guards!;

/** A campaign with the ark at a station that these ships are after. */
function there(guards: string[], over: Partial<CampaignGuards> = {}): Campaign {
  const rules: CampaignRules = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(station), count: 1 }] };
  Object.assign(rules.places[0].options[0].guards!, over);
  const c = wellEquipped(Campaign.start(rules, ships, 1)), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.visited = true;
  p.guards = [guards];
  return c;
}

test('at a station the ships come one after the other, and the clock is for the ark\'s side', () => {
  const c = there([A.id, B.id, C.id]);
  c.act(0);
  const { seats, holdOut: rule } = c.battle!;
  assert.deepEqual(rule, { side: 0, seconds: holdOut!.seconds });
  assert.deepEqual(seats.filter((s) => s.side).map((s) => s.arrives), [0, 1, 2].map((k) => holdOut!.first + k * holdOut!.every));
  assert.ok(seats.every((s) => s.side || !s.arrives));
  const w = worldOf(game, c.battle!);
  assert.equal(holdText(w), `Hold out: ${holdOut!.seconds} s`);
});

/** What the choice to fight at the station is said to be, when the enemies are these. */
function fightSays(over: Partial<CampaignGuards> = {}): string {
  const c = there([C.id, B.id]), [option] = station.options;
  return optionText(c, c.state.places[0], { ...option, guards: { ...option.guards!, ...over } }, 0);
}
/** The station's battle was held, with one of the two enemies beaten. */
function heldStation() {
  const c = there([C.id, B.id]);
  c.act(0);
  return { c, came: c.settle([c.state.fleet.map((s) => s.crew), [0, B.crew]], 2, true) };
}

test('the choice says that the ships can be held off for the time, or beaten', () => {
  const says = fightSays();
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds, or beat'), says);
});

test('where the fight goes to the end, the choice says only that the ships are to be held off', () => {
  const says = fightSays({ holdOut: { ...holdOut!, toTheEnd: true } });
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds'), says);
});

test('after holding out, only the enemy ships that were beaten give a scan', () => {
  assert.deepEqual(heldStation().came.scanned?.map((s) => s.id), [C.id]);
});

test('holding out wins what the station has, and empties it', () => {
  const { c } = heldStation();
  assert.ok(c.choices.length > 0, 'the scientists are aboard');
  assert.equal(c.state.places.length, 0);
});

test('a battle that was held counts towards an ace for those who flew', () => {
  const { c } = heldStation();
  assert.ok(c.state.fleet.every((s, i) => (s.wins ?? 0) === (i < 2 ? 1 : 0)));
});

test('the result says whether you held out or beat them all', () => {
  const { c } = heldStation();
  assert.equal(battleResult(c, 'won', true).title, 'You held out');
  assert.equal(battleResult(c, 'won').title, 'Battle won');
});

test('the ship of the ark\'s that flew keeps the crew it has at the end', () => {
  const w = battle();
  run(w, 1);
  w.ships[0].crew = 3;
  run(w, 12);
  assert.deepEqual([crewLeft(w, 0), flewIn(w, 0)], [[3, B.crew], 2]);
});

test('Shower season is won by a ship that is still there when the time is up, and by nothing else', () => {
  const card = campaign.quests.list.find((q) => q.id === 'shower-season')!, step = card.steps.findIndex((s) => s.fight);
  for (const [held, left] of [[true, A.crew], [false, A.crew], [false, 0]] as const) {
    const c = Campaign.start({ ...structuredClone(campaign), terrain: [] }, ships, 3);
    c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 99, guards: [A.id] }];
    c.fightFor(c.state.quests[0]);
    const { setting, holdOut: rule } = c.battle!;
    assert.deepEqual([setting?.shower, rule?.toTheEnd, !!setting?.storm], [true, true, true]);
    assert.ok(setting!.storm!.seconds < rule!.seconds, 'at its worst before the time is up');
    const { crew } = c.state, came = c.settle([held ? c.state.fleet.map((s) => s.crew) : c.state.fleet.map(() => 0), [left]], undefined, held);
    assert.deepEqual([came.won ?? false, c.state.crew - crew >= card.gives!.crew!], [held, held]);
    assert.equal(c.state.quests.length, 0);
  }
});

// ---------------------------------------------------------------- on the screen

/** The ships that the result strikes out. */
const struckOut = (p: BareGame) => [...p.html('id="over"').matchAll(/lost line-through[^>]*>([^<]+)/g)].map((m) => m[1]);

// (One test for the clock and the result, as the fight takes seconds.)
test('the clock counts down over the fight, and the result strikes out only the ships that were beaten', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const c = wellEquipped(p.game.campaign.run!), at = c.state.places.find((x) => x.kind === 'station')!;
  c.state.ark = { row: at.row, col: at.col };
  Object.assign(at, { visited: true, guards: [[A.id, B.id]] });
  p.game.campaign.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  assert.equal(p.text('hold-clock'), 'Hold out: 60 s');
  const { world } = p.game;
  /** Nobody is lost, whenever they come in. */
  const safely = (done: () => boolean) => p.tickUntil(() => { for (const s of world!.ships) s.invuln = 999; return done(); }, 6000);
  safely(() => world!.time > 30);
  p.game.render();
  assert.equal(p.text('hold-clock'), 'Hold out: 30 s');
  const first = world!.ships.findIndex((s) => s.side === 1);
  world!.ships[first].invuln = 0;
  damageShip(world!, world!.ships[first], 999);
  safely(() => p.shows('over'));
  p.assertSays('over', 'You held out');
  assert.deepEqual(struckOut(p), [A.name]);
});

/** The real game in the battle of Shower season, with this many ships of the Dominion. */
async function shower(theirs: number) {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const { state } = wellEquipped(p.game.campaign.run!), card = campaign.quests.list.find((q) => q.id === 'shower-season')!;
  state.quests = [{ id: card.id, step: card.steps.findIndex((s) => s.fight), at: { ...state.ark }, until: 99, guards: Array(theirs).fill(A.id) }];
  p.game.campaign.onMap((c) => c.fightFor(c.state.quests![0]));
  p.game.startsIn = 0;
  const world = p.game.world!;
  const safely = (done: () => boolean) => p.tickUntil(() => { for (const s of world.ships) s.invuln = 999; return done(); }, 6000);
  return { p, world, safely };
}

test('where nobody of theirs is there at the start, only the ships still to come after the first have a dot', async () => {
  for (const theirs of [1, 2]) {
    const { p, world, safely } = await shower(theirs), dots = () => (p.all('data-left')[0]?.match(/size-2/g) ?? []).length;
    safely(() => world.ships.some((s) => s.side === 1 && s.alive));
    p.game.render();
    assert.equal(dots(), theirs - 1);
  }
});

test('a ship that never came is not struck out', async () => {
  const { p, world } = await shower(1);
  for (const s of world.ships) if (s.side === 0) { s.invuln = 0; damageShip(world, s, 999); }
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(p.html('id="over"').match(/lost line-through/g)?.length, 3);
});

// (One test, as getting to the replay takes seconds.)
test('the clock is there in the fight alone, not over a pause or a replay', async () => {
  const { p, world, safely } = await shower(1);
  p.tick(1);
  assert.ok(p.shows('hold-clock'));
  p.press('Escape');
  assert.equal(p.shows('hold-clock'), false);
  p.press('Escape');
  assert.ok(p.shows('hold-clock'));
  safely(() => p.shows('over'));
  assert.ok(world.held);
  p.press('KeyR');
  assert.ok(p.game.rewatch.replay);
  assert.equal(p.shows('hold-clock'), false);
});
