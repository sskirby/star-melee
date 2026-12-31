// The missions of a melee with PvE picked (src/fight-setup/missions.ts): what a fight of each has in it, the menu that offers them, how they end
// and are remembered, and the same online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../../../integration/support/bare-game.ts';
import { room, shipped, browser, type Room } from '../online/room.ts';
import { parseLocalChoices } from '../../../src/match/choices.ts';
import { checkMission, isDone, missionFight, missionOf, missionRules, OURS, THEIRS, type MissionChoice } from '../../../src/fight-setup/missions.ts';
import type { MatchFlow } from '../../../src/match/match-flow.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { NORMAL_CUSTOM, type CustomHazards } from '../../../src/sim/custom-hazards.ts';
import { teamColors } from '../../../src/sim/sides.ts';
import { World } from '../../../src/sim/sim.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import type { Skill } from '../../../src/config/types.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const { rematchCrowdNote } = await import('../../../src/melee/ui/melee-ui.tsx'); // (once bare-game.ts can read it)
const loaded = loadConfig(readJson), { campaign, missions: { list }, ships, game: rules } = loaded, mine = missionRules(loaded), ours = ships.slice(0, 5);
const fight = (id: string, { players = 1, level = 'normal' as Skill, seed = 3 } = {}) => missionFight(mine, ships, { id, level }, ours, players, seed);
const theirs = (f: ReturnType<typeof fight>) => f.seats.filter((s) => s.side === THEIRS);
const crewOf = (id: string, players: number, level: Skill = 'normal') => fight(id, { players, level }).teamFleets[THEIRS][0].crew;

// ---------------------------------------------------------------- what is in a fight

for (const { id } of list) {
  for (const level of SKILLS) {
    for (const players of [1, 2, 3, 4]) {
      test(`${id}, ${level}, can be flown by ${players}`, () => {
        const { seats, setting, ...options } = fight(id, { players, level });
        const w = new World(rules, seats, { ...options, seed: 3, theme: battleTheme(rules, 'normal', 3, setting) });
        assert.equal(w.sides.filter((s) => s === OURS).length, players);
        assert.ok(seats.length <= players + 5, `${seats.length} ships at once`);
        for (let i = 0; i < 60; i++) w.step([]);
        assert.equal(w.over, false);
      });
    }
  }
}

test('the flagship is what the campaign has, in parts, with a crew for the number of players', () => {
  const [boss] = theirs(fight('flagship'));
  assert.equal(boss.name, campaign.flagship.name);
  assert.equal(boss.ship.flagship, campaign.flagship.fit);
  assert.ok(crewOf('flagship', 4) > 2 * crewOf('flagship', 1));
});

test('the Kraken is larger than its ship, with a crew for how hard it is', () => {
  const [boss] = theirs(fight('kraken')), kraken = ships.find((s) => s.id === 'hive_kraken')!;
  assert.equal(boss.name, 'The Kraken');
  assert.ok(boss.ship.radius > 1.5 * kraken.radius);
  assert.ok(crewOf('kraken', 1, 'easy') < crewOf('kraken', 1) && crewOf('kraken', 1) < crewOf('kraken', 1, 'hard'));
});

test('the enemies of a hold-out come one after another', () => {
  const arrivals = theirs(fight('hold-out', { players: 2 })).map((s) => s.arrives!);
  assert.deepEqual(arrivals, arrivals.map((_, i) => i * 8));
});

test('a hold-out goes on until its time is over, though no enemy may be left', () => {
  assert.deepEqual(fight('hold-out').holdOut, { side: OURS, seconds: 60, toTheEnd: true });
});

test('no two ships of a mission start in the same place, however many there are', () => {
  for (const { id } of list) {
    const { seats, setting, ...options } = fight(id, { players: 4, level: 'hard' });
    const { arena, ships: all } = new World(rules, seats, { ...options, seed: 3, theme: battleTheme(rules, 'normal', 3, setting) });
    for (const s of all) for (const o of all) if (s !== o) assert.ok(arena.distance(s, o) > s.r + o.r + 100, `${id}: ${s.player} and ${o.player}`);
  }
});

test('nobody in a mission has the colour of another', () => {
  const { seats } = fight('hold-out', { players: 4, level: 'hard' }), colors = teamColors(rules.render, seats.map((s) => s.side));
  assert.equal(new Set(colors).size, seats.length);
});

test('a storm has more rocks the harder it is, and the more players there are', () => {
  const rocks = (players: number, level: Skill) => fight('storm', { players, level }).setting!.storm!.asteroids;
  assert.ok(rocks(1, 'easy') < rocks(1, 'normal') && rocks(1, 'normal') < rocks(1, 'hard'));
  assert.ok(rocks(1, 'hard') < rocks(4, 'hard'));
});

test('the rocks come for the jump ship sooner the harder it is, and the more players there are', () => {
  const wait = (players: number, level: Skill) => fight('jump-ship', { players, level }).ward!.spec.rocks.every[0];
  assert.ok(wait(1, 'easy') > wait(1, 'normal') && wait(1, 'normal') > wait(1, 'hard'));
  assert.ok(wait(1, 'hard') > wait(4, 'hard'));
});

test('the same seed draws the same enemies, and another one others', () => {
  const drawn = (seed: number) => fight('hold-out', { seed }).teamFleets[THEIRS].map((s) => s.id).join();
  assert.equal(drawn(3), drawn(3));
  assert.notEqual(drawn(3), drawn(4));
});

test('with no ship of such a score, the nearest are drawn', () => {
  const few = ships.filter((s) => s.score > 25), f = missionFight(mine, few, { id: 'hold-out', level: 'normal' }, few, 1, 3);
  const least = Math.min(...few.map((s) => s.score));
  assert.ok(f.teamFleets[THEIRS].every((s) => s.score === least));
});

test('a mission that is gone from the config is the first one instead', () => {
  assert.equal(missionOf(mine, { id: 'gone', level: 'hard' }).id, list[0].id);
});

const NOT_MISSIONS: [string, unknown][] = [['nothing', null], ['text', 'kraken'], ['one that there isn\'t', { id: 'x', level: 'easy' }], ['no level', { id: 'kraken' }], ['a level that there isn\'t', { id: 'kraken', level: 'mad' }]];
for (const [name, sent] of NOT_MISSIONS) test(`${name} is no choice of a mission`, () => { assert.equal(checkMission(mine, sent), null); });

// ---------------------------------------------------------------- the menu

/** The menu on PvE. */
async function pve(options?: Parameters<typeof openGame>[0]) {
  const p = await openGame(options), { game } = p;
  game.setMode('melee');
  game.seating.setSides('pve');
  return { p, game };
}
test('a screen reader hears which mission is picked, and how hard it is', async () => {
  const { p, game } = await pve();
  game.seating.setMission({ id: 'kraken', level: 'hard' });
  p.assertSays('announcer', 'Mission: The Kraken, hard.');
});

test('the menu of a free-for-all says that it is everyone for themselves', async () => {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.seating.setSides('free');
  p.assertSays('menu', 'Everyone for themselves', 'The last with ships left wins.');
});

/** The boxes of the teams. */
const teamBoxes = (p: BareGame) => p.all('data-side="');
/** The missions that the menu shows as picked. */
const picked = (p: BareGame) => p.all('data-mission="').filter((b) => b.includes('aria-pressed="true"')).map(words);
const sides = ({ seating }: MatchFlow) => seating.crowd.map((c) => c.side);

test('PvE has everyone on one team, beside the missions', async () => {
  const { p, game } = await pve();
  assert.deepEqual(sides(game), [0, 0, 0]);
  assert.equal(teamBoxes(p).length, 1);
  p.assertSays('mission', 'Mission', 'Easy', 'Normal', 'Hard', 'The flagship', 'The Kraken', 'Protect the jump ship', 'Hold out', 'Ride out the storm');
});

test('nobody can change sides in PvE', async () => {
  const { p, game } = await pve();
  p.assertNeverSays('menu', 'other team');
  assert.equal(game.seating.maySwitchSide(0), false);
});

test('the flagship is picked to start with', async () => {
  const { p, game } = await pve();
  assert.deepEqual(picked(p).map((t) => t.startsWith('The flagship')), [true]);
  assert.deepEqual(game.seating.mission, { id: 'flagship', level: 'normal' });
});

test('only the mission picked last is', async () => {
  const { p, game } = await pve();
  game.seating.setMission({ id: 'kraken' });
  assert.deepEqual(picked(p).map((t) => t.startsWith('The Kraken')), [true]);
});

test('how hard it is stays when another mission is picked', async () => {
  const { game } = await pve();
  game.seating.setMission({ level: 'hard' });
  game.seating.setMission({ id: 'storm' });
  assert.deepEqual(game.seating.mission, { id: 'storm', level: 'hard' });
});

test('a mission can be flown alone', async () => {
  const { game } = await pve();
  game.seating.removeSeat(2);
  game.seating.removeSeat(1);
  assert.equal(game.seating.crowd.length, 1);
  assert.equal(game.seating.fleets[0].budget, game.config.teams.defaultBudget);
});

test('someone alone in PvE gets an opponent for a melee without it', async () => {
  const { game } = await pve();
  game.seating.removeSeat(2);
  game.seating.removeSeat(1);
  game.seating.setSides('teams');
  assert.deepEqual(sides(game), [0, 1]);
  assert.equal(game.seating.fleets.length, 2);
});

/** Player 1 against player 2, with a computer each, and 10 points more for the second team. */
async function twoTeams() {
  const p = await openGame(), { game } = p;
  game.setMode('melee');
  game.seating.addSeat('computer');
  game.setHuman(1, true);
  game.seating.setSides('teams');
  if (game.seating.crowd[1].side === 0) game.seating.switchSide(1);
  game.seating.stepSideBudget(1, 1);
  return { p, game };
}
const teamsOf = (g: MatchFlow) => [sides(g), g.seating.fleets.map((f) => [f.budget, f.team])];

test('after a look at PvE the two teams are as they were', async () => {
  const { game } = await twoTeams(), before = teamsOf(game);
  game.seating.setSides('pve');
  assert.deepEqual(sides(game), [0, 0, 0, 0]);
  game.seating.setSides('teams');
  assert.deepEqual(teamsOf(game), before);
});

test('four who began with PvE are two against two in a melee of two teams', async () => {
  const { game } = await pve();
  game.seating.addSeat('computer');
  game.seating.setSides('teams');
  assert.deepEqual(sides(game).toSorted(), [0, 0, 1, 1]);
});

test('what a team with a mission may spend is no handicap for two teams, on the next visit either', async () => {
  const { game } = await twoTeams(), { extra } = game.seating.fleets[1];
  assert.ok(extra > 0);
  game.seating.setSides('pve');
  game.seating.stepSideBudget(0, 1);
  assert.deepEqual(game.localChoices.extras, [0, extra]);
});

test('more to spend in a mission is not for the blue team, though there were no teams before', async () => {
  const { game } = await pve();
  game.seating.stepSideBudget(0, 1);
  game.seating.setSides('teams');
  assert.deepEqual(game.seating.fleets.map((f) => f.extra), [0, 0]);
});

test('the handicap of the blue team is not for a team with a mission', async () => {
  const { game } = await twoTeams();
  game.seating.stepSideBudget(0, 1);
  game.seating.setSides('pve');
  assert.equal(game.seating.fleets[0].extra, 0);
});

for (const mode of ['melee', 'duel'] as const) test(`who was on which team is remembered by whoever leaves from ${mode} after a look at PvE`, async () => {
  const { p, game } = await twoTeams(), before = sides(game);
  game.seating.setSides('pve');
  game.setMode(mode);
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  again.setMode('melee');
  assert.deepEqual([again.seating.sides, sides(again)], ['pve', [0, 0, 0, 0]]);
  again.seating.setSides('teams');
  assert.deepEqual(sides(again), before);
});

test('the mission is remembered for the next visit', async () => {
  const { p, game } = await pve();
  game.seating.removeSeat(2);
  game.seating.removeSeat(1);
  game.seating.setMission({ id: 'storm', level: 'easy' });
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual([again.seating.sides, again.seating.mission, again.seating.crowd.length], ['pve', { id: 'storm', level: 'easy' }, 1]);
});

test('a remembered mission that makes no sense is left out', () => {
  assert.equal(parseLocalChoices('{"mission":{"id":3,"level":"easy"}}').mission, undefined);
  assert.equal(parseLocalChoices('{"mission":{"id":"x","level":"mad"}}').mission, undefined);
});

// ---------------------------------------------------------------- the fight and its end

/** A mission flown by player 1 and two computers. */
async function flown(id: string, change: Partial<MissionChoice> = {}) {
  const { p, game } = await pve();
  game.seating.setMission({ id, ...change });
  game.startMatch({ seed: 5 });
  return { p, game, w: game.world! };
}
function toTheEnd({ p, game }: { p: BareGame; game: MatchFlow }) { for (let i = 0; i < 600 && game.state !== 'over'; i++) p.tick(1 / 60); assert.equal(game.state, 'over'); }
/** The box of ship i during the fight. */
const box = (p: BareGame, i: number) => p.all(`class="p${i} `)[0];
/** The ships named on the result screen. */
const shipsListed = (p: BareGame) => p.all('data-tip-ship="');
/** Nobody of this side is left, nor to come. */
function lose(w: World, side: number) {
  for (const s of w.ships) if (s.side === side) { (w.fleets as unknown as unknown[][])[s.player].length = s.nth + 1; s.arriving = 0; s.crew = 0; s.alive = false; }
}

test('the players come first in a mission, and its enemies are the computer\'s', async () => {
  const { game, w } = await flown('kraken');
  assert.deepEqual(w.sides, [0, 0, 0, 1]);
  assert.deepEqual(game.controllers.map((c) => 'human' in c), [true, false, false, false]);
  assert.equal(game.fightCrowd!.length, 4);
});

test('the box of the Kraken says its name once', async () => {
  const { p } = await flown('kraken');
  assert.equal(words(box(p, 3)).split('The Kraken').length - 1, 1);
});

test('the enemies of a hold-out have no dots for ships that may never come', async () => {
  const { p } = await flown('hold-out');
  assert.ok(box(p, 0).includes('ships-left'));
  assert.ok(!box(p, 3).includes('ships-left'));
});

test('the enemies after the third have no box on a low screen', async () => {
  const { p, game, w } = await flown('hold-out', { level: 'hard' });
  p.tickUntil(() => w.ships.every((s) => !s.onCall), 2000); // (they come one by one)
  game.render();
  const low = w.sides.flatMap((side, i) => (side === THEIRS ? [box(p, i).includes('max-height:600px')] : []));
  assert.deepEqual(low, [false, false, false, true]);
});

test('the ship of the player is pointed out in a mission', async () => {
  const { game } = await flown('kraken');
  assert.deepEqual([...game.renderer.pointedOut!], [0]);
});

/** A mission in an arena with these hazards, picked one by one. */
async function flownIn(id: string, hazards: Partial<CustomHazards>) {
  const { game } = await pve();
  game.setArena({ hazards: { ...NORMAL_CUSTOM, ...hazards } });
  game.seating.setMission({ id });
  game.startMatch({ seed: 5 });
  return game.world!;
}

test('there are rocks in the storm, though the arena is to have none', async () => {
  assert.ok((await flownIn('storm', { asteroids: 'none' })).theme.asteroidCount > 0);
});

for (const asteroids of ['none', 'few', 'packed'] as const) test(`a storm is as bad as ever in an arena with ${asteroids} for its asteroids`, async () => {
  const [w, usual] = [await flownIn('storm', { asteroids }), await flownIn('storm', {})];
  assert.deepEqual([w.theme.asteroidCount, w.game.asteroids.respawnDelay], [usual.theme.asteroidCount, usual.game.asteroids.respawnDelay]);
});

for (const centre of ['any', 'star', 'blackHole'] as const) test(`the jump ship is round a planet, with ${centre} picked for the centre`, async () => {
  assert.equal((await flownIn('jump-ship', { centre })).theme.centralBody.kind ?? 'planet', 'planet');
});

test('beating the Kraken completes the mission', async () => {
  const f = await flown('kraken');
  lose(f.w, THEIRS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission complete!', 'The Kraken is dead', 'ships left.', 'Your team', 'Enemies', 'Try it again', 'Change mission');
  assert.deepEqual(f.game.current!.winners(), [0, 1, 2]);
});

test('a mission won with the last ship says that one is left', async () => {
  const f = await flown('kraken');
  (f.w.fleets as unknown as unknown[][])[0].length = 3; // (the three that fly, and none to come)
  for (const s of f.w.ships.slice(1, 3)) { s.crew = 0; s.alive = false; }
  lose(f.w, THEIRS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission complete!', 'with 1 ship left.');
});

test('a mission has failed once the team is out of ships', async () => {
  const f = await flown('kraken');
  lose(f.w, OURS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission failed', 'Your fleet is out of ships.');
  assert.deepEqual(f.game.current!.winners(), [-1]);
});

test('someone who only watches is told of the players\' fleet, not of theirs', async () => {
  const f = await flown('kraken');
  lose(f.w, OURS);
  toTheEnd(f);
  f.game.playersHere = () => []; // (as for a spectator)
  f.game.render();
  f.p.assertSays('over', 'Mission failed', 'Their fleet is out of ships.', 'The team');
});

test('a mission has failed when the ship to protect is lost, whoever is left', async () => {
  const f = await flown('jump-ship');
  f.w.wards = [];
  toTheEnd(f);
  f.p.assertSays('over', 'Mission failed', 'The ship was destroyed.');
  assert.deepEqual(f.game.current!.winners(), [-1]);
});

for (const [id, says] of [['jump-ship', 'The ship got away safely'], ['hold-out', 'You held out'], ['storm', 'You rode out the storm']]) {
  test(`lasting for a minute completes the mission: ${id}`, async () => {
    const f = await flown(id);
    f.w.time = 59.9;
    toTheEnd(f);
    f.p.assertSays('over', 'Mission complete!', says);
  });
}

test('the enemies who never came are not listed after a hold-out', async () => {
  const f = await flown('hold-out');
  f.w.time = 59.9;
  toTheEnd(f);
  // (The first was there from the start, and time was short for the others.)
  assert.ok(f.w.fleets[3].length > 1);
  assert.equal(shipsListed(f.p).length, f.w.fleets[0].length + 1);
});

test('another try is at the same mission', async () => {
  const f = await flown('kraken', { level: 'hard' });
  lose(f.w, OURS);
  toTheEnd(f);
  f.game.startMatch();
  assert.deepEqual(f.game.melee.mission, { id: 'kraken', level: 'hard' });
  assert.notEqual(f.game.world, f.w);
});

test('a melee after a mission has none', async () => {
  const f = await flown('kraken');
  f.game.showMenu();
  f.game.seating.setSides('teams');
  f.game.startMatch();
  assert.equal(f.game.melee.mission, null);
  assert.equal(f.game.fightCrowd!.length, 3);
});

// ---------------------------------------------------------------- online

/** A room of this many, where the host has picked PvE. */
async function online(people: number): Promise<Room> {
  const r = await room();
  for (let i = 2; i < people; i++) r.watch(await browser());
  r.settle();
  for (const g of r.all((x) => x)) g.seating.mission = { id: 'flagship', level: 'normal' }; // (not what an earlier test left behind)
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  return r;
}
const all = (r: Room) => r.all((g) => g);
const ready = (r: Room) => { for (const g of all(r)) g.online!.setReady(); r.settle(); };
/** Notes what each page's world is like after every step: what it was for this one at that step. */
function hashesOf(r: Room): (g: MatchFlow, tick: number) => string | number {
  const seen = new Map(all(r).map((g) => [g as MatchFlow, new Map<number, string | number>()]));
  for (const g of all(r)) {
    const hostTicks = g.online!.hostTicks!, was = hostTicks.onTick;
    hostTicks.onTick = (t, a, b) => { was?.(t, a, b); seen.get(g)!.set(t, hashWorld(hostTicks.world)); };
  }
  return (g, tick) => { const hash = seen.get(g)!.get(tick); assert.ok(hash !== undefined, `step ${tick} was seen`); return hash; };
}
const alike = (r: Room) => { for (const g of all(r)) assert.deepEqual([g.seating.sides, g.seating.mission, sides(g), g.seating.fleets.map((f) => f.team)], [r.host.seating.sides, r.host.seating.mission, sides(r.host), r.host.seating.fleets.map((f) => f.team)]); };

/** These browsers were never here before. */
function nothingSaved(): void { globalThis.localStorage = { getItem: () => null, setItem() {} } as unknown as Storage; }

test('online everyone follows a host who never picked a mission', async () => {
  nothingSaved();
  const r = await room();
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  alike(r);
  ready(r);
  assert.deepEqual(r.all((g) => g.state), ['playing', 'playing']);
});

test('online a guest who never picked a mission can ask for PvE', async () => {
  nothingSaved();
  const r = await room();
  r.host.setMode('melee');
  r.settle();
  r.guest.seating.setSides('pve');
  r.settle();
  assert.equal(r.guest.seating.sides, 'pve');
  alike(r);
});

test('online the other team keeps its extra budget while the room looks at PvE', async () => {
  const r = await room();
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.host.seating.stepSideBudget(1, 1);
  const before = r.host.seating.fleets.map((f) => f.budget);
  r.host.seating.setSides('pve');
  r.host.seating.setSides('teams');
  assert.deepEqual(r.host.seating.fleets.map((f) => f.budget), before);
});

test('online two teams are as they were, also after a mission', async () => {
  const r = await room();
  r.host.setMode('melee');
  for (const _ of [1, 2]) r.host.online!.melee!.addComputer();
  r.settle();
  r.host.seating.setSides('teams');
  if (r.host.seating.crowd[1].side !== r.host.seating.crowd[0].side) r.host.seating.switchSide(2);
  if (r.host.seating.crowd[1].side !== r.host.seating.crowd[0].side) r.guest.seating.switchSide(1);
  r.settle();
  const before = sides(r.host);
  r.host.seating.setSides('pve');
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  lose(r.host.world!, THEIRS);
  for (let i = 0; i < 1000 && r.host.state !== 'over'; i++) r.run(1);
  r.host.showMenu();
  r.host.seating.setSides('teams');
  assert.deepEqual(sides(r.host), before);
});

test('online everyone sees the team and the mission that the host picked', async () => {
  const r = await online(3);
  r.host.seating.setMission({ id: 'storm', level: 'easy' });
  r.settle();
  assert.deepEqual(sides(r.host), [0, 0, 0]);
  alike(r);
});

test('online any player can pick another mission', async () => {
  const r = await online(3);
  r.watchers[0].seating.setMission({ id: 'kraken' });
  r.settle();
  assert.equal(r.host.seating.mission.id, 'kraken');
  alike(r);
});

test('online another mission asks everyone again whether they are ready', async () => {
  const r = await online(3);
  r.guest.online!.setReady();
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
  r.host.seating.setMission({ level: 'hard' });
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, false);
});

test('online a ready that crosses a change of the mission doesn\'t count', async () => {
  const r = await online(2);
  r.host.seating.setMission({ id: 'storm' });
  r.guest.online!.setReady();
  r.settle();
  assert.equal(!!r.host.seating.crowd[1].ready, false);
});

for (const { id } of shipped.missions.list) {
  test(`online everyone flies the same fight: ${id}`, async () => {
    const r = await online(3);
    r.host.seating.setMission({ id });
    r.settle();
    ready(r);
    const hashAt = hashesOf(r);
    r.run(200);
    for (const g of all(r)) {
      assert.equal(g.state, 'playing');
      assert.equal(g.world!.sides.join(), r.host.world!.sides.join());
      assert.equal(g.online!.hostTicks!.resyncs, 0);
      assert.ok(g.online!.hostTicks!.tick > 100);
    }
    assert.equal(hashAt(r.guest, 100), hashAt(r.host, 100));
  });
}

/** Two people in the middle of a fight with the Kraken. */
async function atTheKraken(level: Skill = 'normal') {
  const r = await online(2);
  r.host.seating.setMission({ id: 'kraken', level });
  r.settle();
  ready(r);
  return r;
}

test('online the host\'s computer flies the enemies', async () => {
  const r = await atTheKraken(), pressed = new Set<number>();
  for (let i = 0; i < 120; i++) { r.run(1); for (const keys of r.guest.online!.hostTicks!.inputs[2].values()) pressed.add(keys); }
  assert.ok(pressed.size > 1, `keys ${[...pressed]}`);
});

test('online the enemies are no players', async () => {
  assert.deepEqual((await atTheKraken()).guest.people(), [0, 1]);
});

for (const level of SKILLS) test(`online the enemies of a mission on ${level} fly as well as its level says`, async () => {
  const r = await atTheKraken(level), { skill } = list[1].levels[SKILLS.indexOf(level)];
  r.run(10);
  assert.equal(r.host.online!.melee!.pilots[2]!.skill, skill);
});

test('online another mission is no rematch', async () => {
  const r = await atTheKraken();
  lose(r.host.world!, THEIRS);
  lose(r.guest.world!, THEIRS);
  for (let i = 0; i < 1000 && all(r).some((g) => g.state !== 'over'); i++) r.run(1);
  assert.equal(r.host.online!.sameAgain, true);
  r.host.seating.mission = { id: 'storm', level: 'normal' };
  assert.equal(r.host.online!.sameAgain, false);
});

test('online a host who is left alone after a mission isn\'t told that nobody is there to play', async () => {
  const r = await atTheKraken();
  lose(r.host.world!, THEIRS);
  for (let i = 0; i < 1000 && r.host.state !== 'over'; i++) r.run(1);
  r.guest.leaveOnline();
  r.settle();
  assert.equal(r.host.seating.crowd.length, 1);
  assert.notEqual(rematchCrowdNote(r.host as never), 'Everyone else has left.');
});

for (const [what, file, tweak] of [
  ['missions', 'config/missions.json', { list: list.slice(1) }],
  ['ship to protect', 'config/missions.json', { wards: { ship: 'iron_swarm' } }],
  ['flagship', 'config/campaign.json', { flagship: { ship: 'iron_swarm' } }],
] as const) {
  test(`online a guest is told of the host\'s tweaks if they are only to the ${what}`, async () => {
    const r = await room({ host: { [file]: tweak } });
    r.settleTo(() => r.guest.online!.settled, 'the guest has the tweaks');
    r.host.setMode('melee');
    r.host.seating.setSides('pve');
    r.settle();
    assert.deepEqual([!!r.guest.online!.hostTweaks, r.guest.fightTweaked, r.host.fightTweaked], [true, 'yes', 'yes']);
    assert.equal(r.guest.coop.keepsRuns, true); // (no gauntlet goes by them)
  });
}

test('online a guest\'s own tweaks to the missions are not in use', async () => {
  const r = await room({ guest: { 'config/missions.json': { list: list.slice(1) } } });
  r.settleTo(() => r.guest.online!.settled, 'the guest has the host\'s config');
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  assert.equal(r.guest.fightTweaked, 'no');
});

test('online a host whose tweak takes the picked mission away has everyone on the first that is left', async () => {
  const r = await online(2);
  r.host.useGameConfig({ ...shipped, missions: { ...shipped.missions, list: list.slice(1) } });
  assert.equal(r.host.seating.mission.id, list[1].id);
});

test('online who comes in the middle of a mission sees it as it is', async () => {
  const r = await online(4);
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late);
  r.settle();
  r.run(20);
  const g = all(r).at(-1)!;
  assert.deepEqual([g.state, g.seating.sides, g.melee.mission?.id, g.world!.sides.join()], ['playing', 'pve', 'kraken', r.host.world!.sides.join()]);
});

test('online a mission that was won is so for everyone, and they can go again', async () => {
  const r = await online(2);
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  r.run(20);
  lose(r.host.world!, THEIRS);
  for (let i = 0; i < 1000 && all(r).some((g) => g.state !== 'over'); i++) r.run(1);
  for (const g of all(r)) assert.equal(isDone(g.world!), true);
  ready(r);
  r.run(10);
  for (const g of all(r)) assert.deepEqual([g.state, g.melee.mission?.id], ['playing', 'kraken']);
});

for (const [name, id, state] of [['a guest flies the mission that the host starts', 'kraken', 'playing'], ['a guest stays out of a mission that there isn\'t', 'x', 'menu']]) {
  test(`online ${name}`, async () => {
    const r = await online(2);
    r.guest.online!.receive({ type: 'match', start: { ...startOf(r), mission: { id, level: 'easy' } }, duels: [], n: 0, p: false, by: -1, goes: 0, ended: false, round: 1, tally: [0], you: 1 } as never);
    assert.equal(r.guest.state, state);
  });
}
function startOf(r: Room) {
  const { pilotInfo } = r.host.online!.melee!, [{ team }] = r.host.seating.fleets, { net } = r.host.config;
  return { seed: 1, mode: 'melee', ships: team.slice(0, 2), teams: [team], arena: r.host.arena, delayTicks: 3, tune: net, hashEvery: 60, countdown: 0, pilots: pilotInfo };
}
