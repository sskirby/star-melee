// The running score of a melee over its rematches: for everyone on their own, or for two teams, at one keyboard and online.
// (How it is counted and sent: unit/src/match/tally.test.ts. That of a duel: integration/match/results.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nothingToCome, openGame, type BareGame } from '../support/bare-game.ts';
import { destroy, unhurt } from '../../unit/src/sim/arena.ts';
import { browser, meet, room, type Room } from '../../unit/src/online/room.ts';
import { packTally } from '../../src/match/tally.ts';
import type { Fight } from '../../src/sim/fight.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import { addWatcher } from '../../unit/src/online/online-room.ts';
import { all } from '../../unit/src/online/melee.set-up.ts';
import { sides } from '../../unit/src/melee/seats.set-up.ts';
import { BLUE_TEAM, ORANGE_TEAM } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2, playerNumber } from '../../src/config/players.ts';

/** These players lose the ship they fly, which is the last of their team. */
function loseAll(w: Fight, ...who: number[]): void {
  unhurt(w.ships); // (nobody else dies of anything)
  nothingToCome(w, ...who);
  destroy(w, ...who.map((i) => w.ships[i]));
}

// ---------------------------------------------------------------- at one keyboard

/** A melee with this many computers, on the menu. */
async function menu({ computers = 2, teams = false } = {}): Promise<BareGame> {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  if (teams) game.seating.setSides('teams');
  while (game.seating.crowd.length <= computers) game.seating.addSeat('computer');
  while (game.seating.crowd.length > computers + 1)
    game.seating.removeSeat(playerNumber(game.seating.crowd.length - 1));
  return p;
}
/** Play it, or play it again, and have these players lose. */
function play(p: BareGame, ...losers: number[]): void {
  const { game } = p;
  game.startMatch({ seed: 3 });
  loseAll(game.world!, ...losers);
  p.tickUntil(() => game.state === 'over', 600);
}
/** Player 1 won the first of two melees against two computers, and the second of those the other. */
async function oneEach(): Promise<BareGame> {
  const p = await menu();
  play(p, 1, 2);
  play(p, 0, 1);
  return p;
}
/** Two teams, of which blue won the first two of three melees. Player 1 is blue, with the second computer. */
async function blueAhead(): Promise<BareGame> {
  const p = await menu({ teams: true });
  assert.deepEqual(
    p.game.seating.crowd.map((s) => s.side),
    [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM],
  );
  play(p, 1);
  play(p, 1);
  play(p, 0, 2);
  return p;
}

test('the result of a melee has a score for everyone', async () => {
  const p = await menu();
  play(p, 1, 2);
  assert.equal(p.text('tally'), 'You 1 · Computer 2 0 · Computer 3 0');
});

test('the score of a melee goes on over a rematch', async () => {
  assert.equal((await oneEach()).text('tally'), 'You 1 · Computer 2 0 · Computer 3 1');
});

test('a screen reader hears the score of a melee', async () => {
  (await oneEach()).assertSays('announcer', 'Score: You 1, Computer 2 0, Computer 3 1.');
});

test('a melee that nobody survives is a draw', async () => {
  const p = await oneEach();
  play(p, 0, 1, 2);
  assert.equal(p.text('tally'), 'You 1 · Computer 2 0 · Computer 3 1, 1 draw');
});

test('a melee of two has its score as a duel does', async () => {
  const p = await menu({ computers: 1 });
  play(p, 1);
  assert.equal(p.text('tally'), 'You 1 – 0 Computer 2');
});

test('two teams have a score each, whoever of them is left', async () => {
  assert.equal((await blueAhead()).text('tally'), 'Blue team 2 – 1 Orange team');
});

test('a melee in which both teams lose their last ships at once is a draw', async () => {
  const p = await menu({ teams: true });
  play(p, 0, 1, 2);
  assert.equal(p.text('tally'), 'Blue team 0 – 0 Orange team, 1 draw');
});

/** The colour of each name in the score. */
const colours = (p: BareGame) => [...p.html('id="tally"').matchAll(/<bdi style="color:([^"]+)"/g)].map((m) => m[1]);

test('everyone in the score has the colour of their ship', async () => {
  const p = await oneEach();
  assert.deepEqual(colours(p), p.game.colors.slice(0, 3));
});

test('a team in the score has its own colour, whoever of the players is in it', async () => {
  const p = await menu({ teams: true }),
    { blue, orange } = p.game.config.game.render.teamColors;
  p.game.seating.switchSide(playerNumber(2));
  p.game.seating.switchSide(PLAYER_2);
  assert.deepEqual(
    p.game.seating.crowd.map((s) => s.side),
    [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM],
  );
  play(p, 2);
  assert.deepEqual(colours(p), [blue[0], orange[0]]);
});

test('a screen reader hears the score of two teams', async () => {
  (await blueAhead()).assertSays('announcer', 'Score: Blue team 2, Orange team 1.');
});

for (const [what, change] of [
  ['with other ships', (g) => g.seating.reroll(PLAYER_1)],
  ['with a bigger budget', (g) => g.seating.stepBudget(PLAYER_1, 1)],
  ['against a better computer', (g) => g.setSkill(PLAYER_2, 'hard')],
  ['in another arena', (g) => g.setArena({ hazards: 'high' })],
] as [string, (g: BareGame['game']) => void][]) {
  test(`the score of a melee goes on ${what}`, async () => {
    const p = await oneEach();
    p.game.showMenu();
    change(p.game);
    play(p, 1, 2);
    assert.equal(p.text('tally'), 'You 2 · Computer 2 0 · Computer 3 1');
  });
}

test('the score of two teams goes on when they fight about something else', async () => {
  const p = await blueAhead();
  p.game.showMenu();
  p.game.seating.setGoal({ kind: 'tug' });
  play(p, 1);
  assert.equal(p.text('tally'), 'Blue team 3 – 1 Orange team');
});

test('one more in a melee starts its score again', async () => {
  const p = await oneEach();
  p.game.showMenu();
  p.game.seating.addSeat('computer');
  play(p, 1, 2, 3);
  assert.equal(p.text('tally'), 'You 1 · Computer 2 0 · Computer 3 0 · Computer 4 0');
});

test('one less in a melee starts its score again', async () => {
  const p = await oneEach();
  p.game.showMenu();
  p.game.seating.removeSeat(playerNumber(2));
  play(p, 1);
  assert.equal(p.text('tally'), 'You 1 – 0 Computer 2');
});

test('a player who changes sides starts the score of the teams again', async () => {
  const p = await blueAhead();
  p.game.showMenu();
  p.game.seating.switchSide(playerNumber(2));
  play(p, 1, 2);
  assert.equal(p.text('tally'), 'Blue team 1 – 0 Orange team');
});

test('those who go from two teams to everyone on their own start from nothing', async () => {
  const p = await blueAhead();
  p.game.showMenu();
  p.game.seating.setSides('free');
  play(p, 1, 2);
  assert.equal(p.text('tally'), 'You 1 · Computer 2 0 · Computer 3 0');
});

/** A mission that the players of a melee have lost, after they had a score. */
async function missionAfter(): Promise<BareGame> {
  const p = await oneEach();
  p.game.showMenu();
  p.game.seating.setSides('pve');
  play(p, 0, 1, 2);
  return p;
}

test('a mission has no score', async () => {
  const p = await missionAfter();
  assert.equal(p.shows('tally'), false);
  p.assertNeverSays('announcer', 'Score:');
});

test('a mission in between leaves the score of a melee as it was', async () => {
  const p = await missionAfter();
  p.game.showMenu();
  p.game.seating.setSides('free');
  play(p, 1, 2);
  assert.equal(p.text('tally'), 'You 2 · Computer 2 0 · Computer 3 1');
});

// ---------------------------------------------------------------- online

/** What everyone in the room has as the score: each one's wins, then the draws. */
const scores = (r: Room) => all(r).map((g) => packTally(g.tally));
const everyone = (r: Room, ...score: number[]) => all(r).map(() => score);
/** Everyone with a seat is ready, and they play until these have lost. */
function match(r: Room, ...losers: number[]): void {
  begin(r);
  loseAll(r.host.world!, ...losers);
  playToTheEnd(r);
}
const playToTheEnd = (r: Room) => r.runUntil(() => all(r).every((g) => g.state === 'over'), 'the match is over');
/** Somebody comes to the room, and a moment goes by. */
async function comeLate(r: Room, asking?: { token: string }): Promise<FakeGame> {
  const late = await browser();
  r.watch(late, asking);
  r.settle();
  r.run(30);
  return late;
}
function begin(r: Room): void {
  for (const g of all(r)) if (!g.spectating) g.online!.setReady();
  r.settle();
  r.run(30);
  assert.ok(all(r).every((g) => g.state === 'playing'));
}
/** A melee of this many people online: whoever comes after the fourth watches. */
async function online(people: number, { teams = false } = {}): Promise<Room> {
  const r = await room();
  for (let i = 2; i < people; i++) r.watch(await browser(), { token: `token-${i}` }).token = `token-${i}`;
  r.settle();
  r.host.setMode('melee');
  if (teams) r.host.seating.setSides('teams');
  r.settle();
  return r;
}
/** One of three, where the host won once and then the third player. */
async function twoPlayed(): Promise<Room> {
  const r = await online(3);
  match(r, 1, 2);
  match(r, 0, 1);
  return r;
}

test('online everyone in a melee has the same score, over a rematch', async () => {
  const r = await twoPlayed();
  assert.deepEqual(scores(r), everyone(r, 1, 0, 1, 0));
});

test('online whoever watches has the score of a melee too', async () => {
  const r = await online(5);
  match(r, 1, 2, 3);
  match(r, 0, 1, 2);
  assert.deepEqual(scores(r), everyone(r, 1, 0, 0, 1, 0));
});

test('online two teams have a score each', async () => {
  const r = await online(4, { teams: true });
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
  match(r, 1, 3);
  match(r, 1, 3);
  match(r, 0, 2);
  assert.deepEqual(scores(r), everyone(r, 2, 1, 0));
});

test('online whoever comes in the middle of a melee has the score before it', async () => {
  const r = await twoPlayed();
  begin(r);
  const late = await comeLate(r);
  assert.equal(late.state, 'playing');
  assert.deepEqual(scores(r), everyone(r, 1, 0, 1, 0));
});

test('online a melee that whoever came late sees the end of counts for them too', async () => {
  const r = await twoPlayed();
  begin(r);
  await comeLate(r);
  loseAll(r.host.world!, 1, 2);
  playToTheEnd(r);
  assert.deepEqual(scores(r), everyone(r, 2, 0, 1, 0));
});

/** The connection to the third player, the last to come, is gone. */
function loseTheThird(r: Room): void {
  r.links.at(-1)!.drop();
  r.settle();
  r.watchers.pop();
}

test('online a player who is lost in a melee and comes back has its score, which goes on', async () => {
  const r = await twoPlayed();
  begin(r);
  loseTheThird(r);
  const back = await comeLate(r, { token: 'token-2' });
  assert.deepEqual([back.state, back.online!.me], ['playing', 2]);
  loseAll(r.host.world!, 0, 1);
  playToTheEnd(r);
  assert.deepEqual(scores(r), everyone(r, 1, 0, 2, 0));
});

/** The third player reloads the page, and is back in the last seat. */
async function reload(r: Room): Promise<void> {
  r.watchers.shift()!.goingOnline.leave();
  r.settle();
  r.watch(await browser(), { token: 'token-2' });
  r.settle();
}

test('online players who sit in another order take their wins along', async () => {
  const r = await online(4);
  match(r, 0, 1, 3);
  await reload(r);
  match(r, 1, 2, 3);
  assert.deepEqual(scores(r), everyone(r, 1, 0, 0, 1, 0));
});

test('online the score of two teams goes on when the players of one sit in another order', async () => {
  const r = await online(4, { teams: true });
  r.watchers[0].seating.switchSide(playerNumber(2));
  r.settle();
  match(r, 0);
  await reload(r);
  r.watchers[1].seating.switchSide(playerNumber(3));
  r.settle();
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
  match(r, 0);
  assert.deepEqual(scores(r), everyone(r, 0, 2, 0));
});

test('online the score starts again for everyone once somebody new has a seat', async () => {
  const r = await twoPlayed();
  await addWatcher(r);
  match(r, 1, 2, 3);
  assert.deepEqual(scores(r), everyone(r, 1, 0, 0, 0, 0));
});

/** The third player leaves, and somebody else takes the seat. */
async function replaceTheThird(r: Room): Promise<void> {
  r.watchers.shift()!.goingOnline.leave();
  r.settle();
  await addWatcher(r);
}

test('online the score starts again when one player goes and another takes their seat', async () => {
  const r = await twoPlayed();
  await replaceTheThird(r);
  match(r, 1, 2);
  assert.deepEqual(scores(r), everyone(r, 1, 0, 0, 0));
});

test('online the score of two teams starts again when a player changes sides', async () => {
  const r = await online(3, { teams: true });
  match(r, 1);
  r.watchers[0].seating.switchSide(playerNumber(2));
  r.settle();
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
  match(r, 0);
  assert.deepEqual(scores(r), everyone(r, 0, 1, 0));
});

for (const who of ['host', 'guest'] as const) {
  test(`online the score of a melee goes on after the ${who} only looked at another mode`, async () => {
    const r = await twoPlayed();
    r[who].setMode('duel');
    r.settle();
    assert.deepEqual(
      all(r).map((g) => g.mode),
      ['duel', 'duel', 'duel'],
    );
    r[who].setMode('melee');
    r.settle();
    match(r, 1, 2);
    assert.deepEqual(scores(r), everyone(r, 2, 0, 1, 0));
  });
}

test('online a computer that goes and one that comes in its place are the same to the score', async () => {
  const r = await online(2);
  r.host.seating.addSeat('computer');
  match(r, 1, 2);
  r.host.seating.removeSeat(playerNumber(2));
  r.host.seating.addSeat('computer');
  match(r, 1, 2);
  assert.deepEqual(scores(r), everyone(r, 2, 0, 0, 0));
});

test('online the score of a melee does not count for the duels after it', async () => {
  const r = await online(2);
  match(r, 1);
  r.host.setMode('duel');
  r.settle();
  match(r, 0);
  assert.deepEqual(scores(r), everyone(r, 0, 1, 0));
});

test('online a mission leaves the score of a melee as it was, for everyone', async () => {
  const r = await twoPlayed();
  r.host.seating.setSides('pve');
  r.settle();
  match(r, 0, 1, 2);
  r.host.seating.setSides('free');
  r.settle();
  match(r, 1, 2);
  assert.deepEqual(scores(r), everyone(r, 2, 0, 1, 0));
});

test("online the score of a melee has the players' names", async () => {
  const p = await openGame(),
    other = await browser();
  p.game.myName = 'Ana';
  other.myName = 'Bo';
  const r = await meet<BareGame['game'], FakeGame>(p.game, other);
  r.host.online!.sayName();
  r.guest.online!.sayName();
  r.host.setMode('melee');
  r.settle();
  r.ready();
  r.run(30);
  loseAll(p.game.world!, 0);
  r.runUntil(() => p.game.state === 'over', 'the melee is over');
  assert.equal(p.text('tally'), 'You 0 – 1 Bo');
});
