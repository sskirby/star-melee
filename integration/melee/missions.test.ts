// Playing a mission outside the campaign: picking it on the menu, the fight, and its result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { type MissionChoice } from '../../src/fight-setup/missions.ts';
import type { MatchFlow } from '../../src/match/match-flow.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { NORMAL_CUSTOM, type CustomHazards } from '../../src/sim/world/custom-hazards.ts';
import { lose, atTheKraken } from '../../unit/src/online/missions.set-up.ts';
import { pve, toTheEnd } from '../support/melee-game.ts';
import { sides } from '../../unit/src/melee/seats.set-up.ts';
import { towIn } from '../../unit/src/melee/goals.set-up.ts';
import { run, unhurt } from '../../unit/src/sim/arena.ts';
import { BLUE_TEAM, ORANGE_TEAM, OURS, type Side, THEIRS } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2, playerNumber } from '../../src/config/players.ts';

const { rematchCrowdNote } = await import('../../src/melee/ui/melee-ui.tsx'); // (once bare-game.ts can read it)

// ---------------------------------------------------------------- the menu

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
const picked = (p: BareGame) =>
  p
    .all('data-mission="')
    .filter((b) => b.includes('aria-pressed="true"'))
    .map(words);

test('PvE has everyone on one team, beside the missions', async () => {
  const { p, game } = await pve();
  assert.deepEqual(sides(game), [OURS, OURS, OURS]);
  assert.equal(teamBoxes(p).length, 1);
  p.assertSays(
    'mission',
    'Mission',
    'Easy',
    'Normal',
    'Hard',
    'The flagship',
    'The Kraken',
    'Protect the jump ship',
    'Hold out',
    'Ride out the storm',
  );
});

test('the missions of two teams are not among those of PvE', async () => {
  const { p } = await pve();
  assert.equal(p.all('data-mission="').length, 5);
});

test('nobody can change sides in PvE', async () => {
  const { p, game } = await pve();
  p.assertNeverSays('menu', 'other team');
  assert.equal(game.seating.maySwitchSide(PLAYER_1), false);
});

test('the flagship is picked to start with', async () => {
  const { p, game } = await pve();
  assert.deepEqual(
    picked(p).map((t) => t.startsWith('The flagship')),
    [true],
  );
  assert.deepEqual(game.seating.mission, { id: 'flagship', level: 'normal' });
});

test('only the mission picked last is', async () => {
  const { p, game } = await pve();
  game.seating.setMission({ id: 'kraken' });
  assert.deepEqual(
    picked(p).map((t) => t.startsWith('The Kraken')),
    [true],
  );
});

test('how hard it is stays when another mission is picked', async () => {
  const { game } = await pve();
  game.seating.setMission({ level: 'hard' });
  game.seating.setMission({ id: 'storm' });
  assert.deepEqual(game.seating.mission, { id: 'storm', level: 'hard' });
});

/** The two computers leave. */
function flyAlone({ seating }: MatchFlow): void {
  seating.removeSeat(playerNumber(2));
  seating.removeSeat(PLAYER_2);
}

test('a mission can be flown alone', async () => {
  const { game } = await pve();
  flyAlone(game);
  assert.equal(game.seating.crowd.length, 1);
  assert.equal(game.seating.fleets[0].budget, game.config.teams.defaultBudget);
});

test('someone alone in PvE gets an opponent for a melee without it', async () => {
  const { game } = await pve();
  flyAlone(game);
  game.seating.setSides('teams');
  assert.deepEqual(sides(game), [BLUE_TEAM, ORANGE_TEAM]);
  assert.equal(game.seating.fleets.length, 2);
});

/** Player 1 against player 2, with a computer each, and 10 points more for the second team. */
async function twoTeams() {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  game.seating.addSeat('computer');
  game.choosePilot(PLAYER_2, 'human');
  game.seating.setSides('teams');
  if (game.seating.crowd[1].side === BLUE_TEAM) game.seating.switchSide(PLAYER_2);
  game.seating.stepSideBudget(ORANGE_TEAM, 1);
  return { p, game };
}
const teamsOf = (g: MatchFlow) => [sides(g), g.seating.fleets.map((f) => [f.budget, f.team])];

test('after a look at PvE the two teams are as they were', async () => {
  const { game } = await twoTeams(),
    before = teamsOf(game);
  game.seating.setSides('pve');
  assert.deepEqual(sides(game), [OURS, OURS, OURS, OURS]);
  game.seating.setSides('teams');
  assert.deepEqual(teamsOf(game), before);
});

test('four who began with PvE are two against two in a melee of two teams', async () => {
  const { game } = await pve();
  game.seating.addSeat('computer');
  game.seating.setSides('teams');
  assert.deepEqual(sides(game).toSorted(), [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
});

test('what a team with a mission may spend is no handicap for two teams, on the next visit either', async () => {
  const { game } = await twoTeams(),
    { extra } = game.seating.fleets[1];
  assert.ok(extra > 0);
  game.seating.setSides('pve');
  game.seating.stepSideBudget(OURS, 1);
  assert.deepEqual(game.localChoices.extras, [0, extra]);
});

test('more to spend in a mission is not for the blue team, though there were no teams before', async () => {
  const { game } = await pve();
  game.seating.stepSideBudget(OURS, 1);
  game.seating.setSides('teams');
  assert.deepEqual(
    game.seating.fleets.map((f) => f.extra),
    [0, 0],
  );
});

test('the handicap of the blue team is not for a team with a mission', async () => {
  const { game } = await twoTeams();
  game.seating.stepSideBudget(BLUE_TEAM, 1);
  game.seating.setSides('pve');
  assert.equal(game.seating.fleets[0].extra, 0);
});

for (const mode of ['melee', 'duel'] as const)
  test(`who was on which team is remembered by whoever leaves from ${mode} after a look at PvE`, async () => {
    const { p, game } = await twoTeams(),
      before = sides(game);
    game.seating.setSides('pve');
    game.setMode(mode);
    const { game: again } = await p.nextVisit();
    again.setMode('melee');
    assert.deepEqual([again.seating.sides, sides(again)], ['pve', [OURS, OURS, OURS, OURS]]);
    again.seating.setSides('teams');
    assert.deepEqual(sides(again), before);
  });

test('the mission is remembered for the next visit', async () => {
  const { p, game } = await pve();
  flyAlone(game);
  game.seating.setMission({ id: 'storm', level: 'easy' });
  const { game: again } = await p.nextVisit();
  assert.deepEqual(
    [again.seating.sides, again.seating.mission, again.seating.crowd.length],
    ['pve', { id: 'storm', level: 'easy' }, 1],
  );
});

// ---------------------------------------------------------------- the fight and its end

/** A mission flown by player 1 and two computers. */
async function flown(id: string, change: Partial<MissionChoice> = {}) {
  const { p, game } = await pve();
  game.seating.setMission({ id, ...change });
  game.startMatch({ seed: 5 });
  return { p, game, w: game.world! };
}
/** Play on as the minute that a mission may last runs out. */
function lastTheMinute(f: Awaited<ReturnType<typeof flown>>): void {
  f.w.time = 59.9;
  toTheEnd(f);
}
const countsShipsLeft = (p: BareGame, i: number) => p.hudBox(i).includes('ships-left');
/** Of each enemy's box, whether a low screen leaves it out. */
const enemiesLeftOutWhenLow = (p: BareGame, w: Fight) =>
  w.sides.flatMap((side, i) => (side === THEIRS ? [p.hudBox(i).includes('max-height:600px')] : []));
/** The ships named on the result screen. */
const shipsListed = (p: BareGame) => p.all('data-tip-ship="');

test("the players come first in a mission, and its enemies are the computer's", async () => {
  const { game, w } = await flown('kraken');
  assert.deepEqual(w.sides, [OURS, OURS, OURS, THEIRS]);
  assert.deepEqual(
    game.flyers.controllers.map((c) => 'human' in c),
    [true, false, false, false],
  );
  assert.equal(game.flyers.crowd!.length, 4);
});

test('the box of the Kraken says its name once', async () => {
  const { p } = await flown('kraken');
  assert.equal(words(p.hudBox(3)).split('The Kraken').length - 1, 1);
});

test('the enemies of a hold-out have no dots for ships that may never come', async () => {
  const { p } = await flown('hold-out');
  assert.ok(countsShipsLeft(p, 0));
  assert.ok(!countsShipsLeft(p, 3));
});

test('the enemies after the third have no box on a low screen', async () => {
  const { p, game, w } = await flown('hold-out', { level: 'hard' });
  p.tickUntil(() => w.ships.every((s) => !s.onCall), 2000); // (they come one by one)
  game.render();
  assert.deepEqual(enemiesLeftOutWhenLow(p, w), [false, false, false, true]);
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

for (const asteroids of ['none', 'few', 'packed'] as const)
  test(`a storm is as bad as ever in an arena with ${asteroids} for its asteroids`, async () => {
    const [w, usual] = [await flownIn('storm', { asteroids }), await flownIn('storm', {})];
    assert.deepEqual(
      [w.theme.asteroidCount, w.game.asteroids.respawnDelay],
      [usual.theme.asteroidCount, usual.game.asteroids.respawnDelay],
    );
  });

for (const centre of ['any', 'star', 'blackHole'] as const)
  test(`the jump ship is round a planet, with ${centre} picked for the centre`, async () => {
    assert.equal((await flownIn('jump-ship', { centre })).theme.centralBody.kind ?? 'planet', 'planet');
  });

test('beating the Kraken completes the mission', async () => {
  const f = await flown('kraken');
  lose(f.w, THEIRS);
  toTheEnd(f);
  f.p.assertSays(
    'over',
    'Mission complete!',
    'The Kraken is dead',
    'ships left.',
    'Your team',
    'Enemies',
    'Try it again',
    'Change mission',
  );
  assert.deepEqual(f.game.current!.winners(), [0, 1, 2]);
});

/** Of the players' fleet only the ship of player 1 is left. */
function onlyPlayerOneLeft(w: Fight): void {
  (w.fleets as unknown as unknown[][])[0].length = 3; // (the three that fly, and none to come)
  for (const s of w.ships.slice(1, 3)) {
    s.crew = 0;
    s.alive = false;
  }
}

test('a mission won with the last ship says that one is left', async () => {
  const f = await flown('kraken');
  onlyPlayerOneLeft(f.w);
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

/** Nobody at this browser flies, as for a spectator. */
function onlyWatch(game: BareGame['game']): void {
  game.playersHere = () => [];
  game.render();
}

test("someone who only watches is told of the players' fleet, not of theirs", async () => {
  const f = await flown('kraken');
  lose(f.w, OURS);
  toTheEnd(f);
  onlyWatch(f.game);
  f.p.assertSays('over', 'Mission failed', 'Their fleet is out of ships.', 'The team');
});

test('a mission has failed when the ship to protect is lost, whoever is left', async () => {
  const f = await flown('jump-ship');
  f.w.wards = [];
  toTheEnd(f);
  f.p.assertSays('over', 'Mission failed', 'The ship was destroyed.');
  assert.deepEqual(f.game.current!.winners(), [-1]);
});

test('a mission that failed for want of ships still says so when the ship to protect goes behind the result', async () => {
  const f = await flown('jump-ship');
  lose(f.w, OURS);
  toTheEnd(f);
  f.w.wards = [];
  f.game.render();
  f.p.assertSays('over', 'Mission failed', 'Your fleet is out of ships.');
});

for (const [id, says] of [
  ['jump-ship', 'The ship got away safely'],
  ['hold-out', 'You held out'],
  ['storm', 'You rode out the storm'],
]) {
  test(`lasting for a minute completes the mission: ${id}`, async () => {
    const f = await flown(id);
    lastTheMinute(f);
    f.p.assertSays('over', 'Mission complete!', says);
  });
}

/** A mission of two teams is one against the computer as well, with enemies, and is flown by everyone. */
async function flownTogether(id: string) {
  const { p, game } = await pve(),
    { list } = game.config.missions,
    { levels, foe, score } = list.find((m) => m.id === 'hold-out')!;
  Object.assign(list.find((m) => m.id === id)!, { playedBy: 'both', levels, foe, score });
  game.seating.setMission({ id });
  game.startMatch({ seed: 5 });
  unhurt(game.world!.ships);
  return { p, game, w: game.world! };
}
/** So many wrecks go through the gate of this side. */
function towAll(w: Fight, side: Side, wrecks: number): void {
  for (let i = 0; i < wrecks; i++) {
    w.step([]);
    run(w, 8);
    towIn(w, side);
  }
}

test('a tug of war against the computer that is won says how', async () => {
  const f = await flownTogether('tug');
  towAll(f.w, OURS, 2);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission complete!', '2 wrecks towed in, against 0, with');
});

test('a tug of war against the computer that is lost says how', async () => {
  const f = await flownTogether('tug');
  towAll(f.w, THEIRS, 2);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission failed', '2 wrecks towed in, against 0.');
});

test('a tug of war against the computer that is won by beating everyone says so', async () => {
  const f = await flownTogether('tug');
  lose(f.w, THEIRS);
  toTheEnd(f);
  f.p.assertSays('over', 'Mission complete!', 'The enemies are beaten');
});

test('the enemies who never came are not listed after a hold-out', async () => {
  const f = await flown('hold-out');
  lastTheMinute(f);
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
  assert.equal(f.game.flyers.crowd!.length, 3);
});

test("online a host who is left alone after a mission isn't told that nobody is there to play", async () => {
  const r = await atTheKraken();
  lose(r.host.world!, THEIRS);
  r.runUntil(() => r.host.state === 'over', 'the mission is over');
  r.guest.goingOnline.leave();
  r.settle();
  assert.equal(r.host.seating.crowd.length, 1);
  assert.notEqual(rematchCrowdNote(r.host as never), 'Everyone else has left.');
});
