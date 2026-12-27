// The missions of a melee with PvE picked (src/missions.ts): what a fight of each has in it, the menu that offers them, how they end
// and are remembered, and the same online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { room, shipped, browser, type Room } from './room.ts';
import { parseLocalChoices } from '../src/choices.ts';
import { checkMission, isDone, missionFight, missionOf, OURS, THEIRS, type MissionChoice } from '../src/missions.ts';
import type { MatchFlow } from '../src/match-flow.ts';
import { hashWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import { SKILLS, type Skill } from '../src/skill.ts';
import { battleTheme } from '../src/terrain.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';

const { campaign, ships, game: rules } = await loadConfig(readJson), ours = ships.slice(0, 5);
const fight = (id: string, { players = 1, level = 'normal' as Skill, seed = 3 } = {}) => missionFight(campaign, ships, { id, level }, ours, players, seed);
const theirs = (f: ReturnType<typeof fight>) => f.seats.filter((s) => s.side === THEIRS);
const crewOf = (id: string, players: number, level: Skill = 'normal') => fight(id, { players, level }).teamFleets[THEIRS][0].crew;

// ---------------------------------------------------------------- what is in a fight

for (const { id } of campaign.missions) {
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

test('the enemies of a hold-out come one after another, and go on coming until the end', () => {
  const f = fight('hold-out', { players: 2 }), arrivals = theirs(f).map((s) => s.arrives!);
  assert.deepEqual(arrivals, arrivals.map((_, i) => i * 8));
  assert.deepEqual(f.holdOut, { side: OURS, seconds: 60, toTheEnd: true });
});

test('the same seed draws the same enemies, and another one others', () => {
  const drawn = (seed: number) => fight('hold-out', { seed }).teamFleets[THEIRS].map((s) => s.id).join();
  assert.equal(drawn(3), drawn(3));
  assert.notEqual(drawn(3), drawn(4));
});

test('with no ship of such a score, the nearest are drawn', () => {
  const few = ships.filter((s) => s.score > 25), f = missionFight(campaign, few, { id: 'hold-out', level: 'normal' }, few, 1, 3);
  const least = Math.min(...few.map((s) => s.score));
  assert.ok(f.teamFleets[THEIRS].every((s) => s.score === least));
});

test('a mission that is gone from the config is the first one instead', () => {
  assert.equal(missionOf(campaign, { id: 'gone', level: 'hard' }).id, campaign.missions[0].id);
});

const NOT_MISSIONS: [string, unknown][] = [['nothing', null], ['text', 'kraken'], ['one that there isn\'t', { id: 'x', level: 'easy' }], ['no level', { id: 'kraken' }], ['a level that there isn\'t', { id: 'kraken', level: 'mad' }]];
for (const [name, sent] of NOT_MISSIONS) test(`${name} is no choice of a mission`, () => { assert.equal(checkMission(campaign, sent), null); });

// ---------------------------------------------------------------- the menu

/** The menu on PvE. */
async function pve(options?: Parameters<typeof openGame>[0]) {
  const p = await openGame(options), { game } = p;
  game.setMode('melee');
  game.setSides('pve');
  return { p, game };
}
const picked = (p: BareGame) => p.all('data-mission="').filter((b) => b.includes('aria-pressed="true"')).map(words);
const sides = (g: { crowd: { side?: number }[] }) => g.crowd.map((c) => c.side);

test('PvE has everyone on one team, beside the missions', async () => {
  const { p, game } = await pve();
  assert.deepEqual(sides(game), [0, 0, 0]);
  assert.equal(p.all('data-side="').length, 1);
  p.assertSays('mission', 'Mission', 'Easy', 'Normal', 'Hard', 'The flagship', 'The Kraken', 'Protect the jump ship', 'Hold out', 'Ride out the storm');
});

test('nobody can change sides in PvE', async () => {
  const { p, game } = await pve();
  p.assertNeverSays('menu', 'other team');
  assert.equal(game.maySwitchSide(0), false);
});

test('the flagship is picked to start with, and another mission once it is pressed', async () => {
  const { p, game } = await pve();
  assert.ok(picked(p)[0].startsWith('The flagship'));
  game.setMission({ id: 'kraken' });
  assert.deepEqual(picked(p).map((t) => t.startsWith('The Kraken')), [true]);
});

test('how hard it is stays when another mission is picked', async () => {
  const { game } = await pve();
  game.setMission({ level: 'hard' });
  game.setMission({ id: 'storm' });
  assert.deepEqual(game.mission, { id: 'storm', level: 'hard' });
});

test('a mission can be flown alone', async () => {
  const { game } = await pve();
  game.removeSeat(2);
  game.removeSeat(1);
  assert.equal(game.crowd.length, 1);
  assert.equal(game.fleets[0].budget, game.config.teams.meleeBudget);
});

test('someone alone in PvE gets an opponent for a melee without it', async () => {
  const { game } = await pve();
  game.removeSeat(2);
  game.removeSeat(1);
  game.setSides('teams');
  assert.deepEqual(sides(game), [0, 1]);
  assert.equal(game.fleets.length, 2);
});

test('the mission is remembered for the next visit', async () => {
  const { p, game } = await pve();
  game.removeSeat(2);
  game.removeSeat(1);
  game.setMission({ id: 'storm', level: 'easy' });
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual([again.sides, again.mission, again.crowd.length], ['pve', { id: 'storm', level: 'easy' }, 1]);
});

test('a remembered mission that makes no sense is left out', () => {
  assert.equal(parseLocalChoices('{"mission":{"id":3,"level":"easy"}}').mission, undefined);
  assert.equal(parseLocalChoices('{"mission":{"id":"x","level":"mad"}}').mission, undefined);
});

// ---------------------------------------------------------------- the fight and its end

/** A mission flown by player 1 and two computers. */
async function flown(id: string, change: Partial<MissionChoice> = {}) {
  const { p, game } = await pve();
  game.setMission({ id, ...change });
  game.startMatch({ seed: 5 });
  return { p, game, w: game.world! };
}
function toTheEnd({ p, game }: { p: BareGame; game: MatchFlow }) { for (let i = 0; i < 600 && game.state !== 'over'; i++) p.tick(1 / 60); assert.equal(game.state, 'over'); }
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

test('beating the Kraken completes the mission', async () => {
  const f = await flown('kraken');
  lose(f.w, THEIRS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission complete!', 'The Kraken is dead', 'ships left.', 'Your team', 'Enemies', 'Try it again', 'Change mission');
  assert.deepEqual(f.game.current!.winners(), [0, 1, 2]);
});

test('a mission has failed once the team is out of ships', async () => {
  const f = await flown('kraken');
  lose(f.w, OURS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission failed', 'Your fleet is out of ships.');
  assert.deepEqual(f.game.current!.winners(), [-1]);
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
  assert.equal(f.p.all('data-tip-ship="').length, f.w.fleets[0].length + 1);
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
  f.game.setSides('teams');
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
  r.host.setMode('melee');
  r.host.setSides('pve');
  r.settle();
  return r;
}
const all = (r: Room) => r.all((g) => g);
const ready = (r: Room) => { for (const g of all(r)) g.online!.setReady(); r.settle(); };
const alike = (r: Room) => { for (const g of all(r)) assert.deepEqual([g.sides, g.mission, sides(g), g.fleets.map((f) => f.team)], [r.host.sides, r.host.mission, sides(r.host), r.host.fleets.map((f) => f.team)]); };

test('online everyone sees the team and the mission that the host picked', async () => {
  const r = await online(3);
  r.host.setMission({ id: 'storm', level: 'easy' });
  r.settle();
  assert.deepEqual(sides(r.host), [0, 0, 0]);
  alike(r);
});

test('online any player can pick another mission', async () => {
  const r = await online(3);
  r.watchers[0].setMission({ id: 'kraken' });
  r.settle();
  assert.equal(r.host.mission.id, 'kraken');
  alike(r);
});

test('online another mission asks everyone again whether they are ready', async () => {
  const r = await online(3);
  r.guest.online!.setReady();
  r.settle();
  assert.equal(r.host.crowd[1].ready, true);
  r.host.setMission({ level: 'hard' });
  r.settle();
  assert.equal(r.host.crowd[1].ready, false);
});

for (const { id } of shipped.campaign.missions) {
  test(`online everyone flies the same fight: ${id}`, async () => {
    const r = await online(3);
    r.host.setMission({ id });
    r.settle();
    ready(r);
    r.run(200);
    for (const g of all(r)) {
      assert.equal(g.state, 'playing');
      assert.equal(g.world!.sides.join(), r.host.world!.sides.join());
      assert.equal(g.online!.lock!.resyncs, 0);
      assert.ok(g.online!.lock!.tick > 100);
    }
    const [a, b] = all(r).map((g) => g.online!.lock!), at = Math.min(a.tick, b.tick);
    if (a.tick === at && b.tick === at) assert.equal(hashWorld(a.world), hashWorld(b.world));
  });
}

test('online the host\'s computer flies the enemies, who are no players', async () => {
  const r = await online(2);
  r.host.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  const [, , boss] = r.guest.world!.ships, from = { x: boss.x, y: boss.y };
  r.run(120);
  assert.ok(r.guest.world!.ships[2].x !== from.x || boss.y !== from.y);
  assert.deepEqual(r.guest.people(), [0, 1]);
});

test('online who comes in the middle of a mission sees it as it is', async () => {
  const r = await online(4);
  r.host.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late);
  r.settle();
  r.run(20);
  const g = all(r).at(-1)!;
  assert.deepEqual([g.state, g.sides, g.melee.mission?.id, g.world!.sides.join()], ['playing', 'pve', 'kraken', r.host.world!.sides.join()]);
});

test('online a mission that was won is so for everyone, and they can go again', async () => {
  const r = await online(2);
  r.host.setMission({ id: 'kraken' });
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

for (const [what, id, state] of [['a mission', 'kraken', 'playing'], ['one that there isn\'t', 'x', 'menu']]) {
  test(`online a match with ${what} from the host leaves a guest in this state: ${state}`, async () => {
    const r = await online(2);
    r.guest.online!.receive({ type: 'match', start: { ...startOf(r), mission: { id, level: 'easy' } }, duels: [], n: 0, p: false, by: -1, goes: 0, ended: false, round: 1, budgets: [], tally: [0, 0, 0], you: 1 } as never);
    assert.equal(r.guest.state, state);
  });
}
function startOf(r: Room) {
  const { pilotInfo } = r.host.online!.melee!, [{ team }] = r.host.fleets, { net } = r.host.config;
  return { seed: 1, mode: 'melee', ships: team.slice(0, 2), teams: [team], arena: r.host.arena, delayTicks: 3, tune: net, hashEvery: 60, countdown: 0, pilots: pilotInfo };
}
