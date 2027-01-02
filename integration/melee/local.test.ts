// A melee at one keyboard: the seats and their keys in the menu, the fight, its result, and what is remembered. (Online: unit/src/online/melee.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, teamTweaker, type BareGame } from '../support/bare-game.ts';
import { parseLocalChoices } from '../../src/match/choices.ts';
import { assertStarts } from '../../unit/support/says.ts';
import { melee } from '../support/melee-game.ts';
import { budgets } from '../../unit/src/melee/seats.set-up.ts';
import { BOTH_PLAYERS, PLAYER_1, PLAYER_2, playerNumber } from '../../src/config/players.ts';

/** A melee with player 2 in the second seat, ahead of the two computers. */
async function withPlayer2() {
  const m = await melee();
  m.game.seating.addSeat('player 2');
  return m;
}
/** Who has each seat. */
const seats = ({ game }: BareGame) => game.seating.crowd.map(({ human, skill }) => (human ? 'person' : skill));
/** Everything of these players is lost, and the melee ends. */
function lose(p: BareGame, ...who: number[]) {
  const { game } = p,
    w = game.world!;
  for (const i of who) {
    w.ships[i].nth = w.fleets[i].length - 1;
    w.damageShip(w.ships[i], 1000);
  }
  p.tickUntil(() => game.state !== 'playing', 60 * 10);
  assert.equal(game.state, 'over');
}

test('a melee starts with player 1 and two computers', async () => {
  const { p } = await melee();
  assert.deepEqual(seats(p), ['person', 'normal', 'normal']);
  assertStarts(p.playerColumns()[0], 'Player 1');
  assert.ok(p.playerColumns()[0].includes('new team'), p.playerColumns()[0]);
  assertStarts(p.playerColumns()[1], 'Computer 2✕EasyNormalHard');
});

test('a melee starts with one open seat, for player 2 or a computer', async () => {
  const { p } = await melee();
  p.assertSays('open-seats', '1 open seat');
  assert.deepEqual(p.buttons('open-seats'), ['Add player 2', 'Add computer']);
});

test('player 2 joins ahead of the computers, which move up', async () => {
  const { p } = await withPlayer2();
  assertStarts(p.playerColumns()[1], 'Player 2');
  assert.ok(p.playerColumns()[1].includes('✕'), p.playerColumns()[1]);
  assertStarts(p.playerColumns()[3], 'Computer 4');
});

test('a full melee has no open seat, and a budget to change for every seat', async () => {
  const { p } = await withPlayer2();
  assert.equal(p.shows('open-seats'), false);
  assert.equal(p.all('title="Bigger budget"').length, 4);
});

test('a full melee takes no more', async () => {
  const { game } = await withPlayer2();
  game.seating.addSeat('computer');
  assert.equal(game.seating.crowd.length, 4);
});

test('a seat left beside player 2 is only for a computer: one more person at most', async () => {
  const { p, game } = await withPlayer2();
  game.seating.removeSeat(playerNumber(3));
  assert.deepEqual(p.buttons('open-seats'), ['Add computer']);
  game.seating.addSeat('player 2');
  assert.deepEqual(seats(p), ['person', 'person', 'normal']);
});

test("any seat but player 1's can be emptied, down to two", async () => {
  const { p, game } = await melee();
  assert.doesNotMatch(p.playerColumns()[0], /✕/);
  game.seating.removeSeat(PLAYER_1);
  assert.equal(game.seating.crowd.length, 3);
  game.seating.removeSeat(PLAYER_2);
  assert.deepEqual(seats(p), ['person', 'normal']);
  assert.doesNotMatch(p.text('players'), /✕/);
  game.seating.removeSeat(PLAYER_2);
  assert.equal(game.seating.crowd.length, 2);
});

/** What a browser remembers of a menu that was on `mode`, with these seats. */
const rememberedSeats = (mode: string, crowd: object[]) => ({
  'starMelee.picks': JSON.stringify({ mode, players: [], crowd }),
});
const TWO_PEOPLE = rememberedSeats('melee', [{ human: true }, { human: true, skill: 'hard' }]);

test('a second person who is remembered has their seat at a keyboard', async () => {
  assert.deepEqual(seats(await openGame({ saved: TWO_PEOPLE })), ['person', 'person']);
});

test('by touch alone a remembered player 2 is a computer', async () => {
  assert.deepEqual(seats(await openGame({ saved: TWO_PEOPLE, touch: true })), ['person', 'hard']);
});

test('by touch alone there is no way to add a player 2', async () => {
  const p = await openGame({ saved: TWO_PEOPLE, touch: true });
  assert.deepEqual(p.buttons('open-seats'), ['Add computer']);
  p.game.seating.addSeat('player 2');
  assert.deepEqual(seats(p), ['person', 'hard']);
});

test('by touch alone a remembered player 2 is a computer though the menu was on something else', async () => {
  const p = await openGame({ saved: rememberedSeats('duel', [{}, { human: true }]), touch: true });
  p.game.setMode('melee');
  assert.deepEqual(seats(p), ['person', 'normal']);
});

/** Each seat's team, budget, who flies it and how many of its ships are kept. */
const teamsOf = ({ game }: BareGame) =>
  game.seating.crowd.map((s) => [s.team.join(), s.budget, s.human, game.seating.keptOf(s).length].join(' '));

test("player 2's keys and player 1's special key change no seat while player 2 is not there", async () => {
  const { p } = await melee(),
    before = teamsOf(p);
  for (const key of ['Semicolon', 'Quote', 'KeyG', 'KeyI', 'KeyL']) p.press(key);
  assert.deepEqual(teamsOf(p), before);
});

test("player 1's keep key keeps a ship of their own team", async () => {
  const { p, game } = await melee();
  p.press('KeyF');
  assert.deepEqual(game.seating.keptOf(game.seating.crowd[0]), [0]);
});

test("nobody keeps a computer's ships", async () => {
  const { game } = await melee();
  game.seating.toggleKeep(PLAYER_2, 0);
  assert.deepEqual(game.seating.keptOf(game.seating.crowd[1]), []);
});

test("player 2's keep key keeps a ship of their own team", async () => {
  const { p, game } = await withPlayer2();
  p.press('Semicolon');
  assert.deepEqual(game.seating.keptOf(game.seating.crowd[1]), [0]);
});

test("player 2's keys change the budget of their own team", async () => {
  const { p, game } = await withPlayer2();
  for (const key of ['KeyI', 'KeyL']) p.press(key);
  assert.ok(game.seating.crowd[1].budget > game.seating.crowd[0].budget);
});

test('once player 2 has moved up to their budget, their column says which keys change it', async () => {
  const { p } = await withPlayer2();
  p.press('KeyI');
  assert.ok(p.playerColumns()[1].includes('J/L budget'), p.playerColumns()[1]);
});

test('a melee offers player 2 no human/CPU switch, as the special key does nothing there', async () => {
  const { p } = await withPlayer2();
  p.assertNeverSays('players', 'human/CPU');
});

test('a screen reader hears of every seat in turn', async () => {
  const { p } = await withPlayer2();
  p.assertSays('announcer', 'Player 1: ', 'Player 2: ', 'Computer 3: ', 'Computer 4: ');
});

/** A melee with player 2, a hard computer and a changed budget, then a duel with another ship, and the next visit. `left`: the budgets as they were set. */
async function nextVisit() {
  const { p, game } = await withPlayer2();
  game.setSkill(playerNumber(2), 'hard');
  game.seating.stepBudget(playerNumber(3), 1);
  const left = game.seating.crowd.map((s) => s.budget);
  game.setMode('duel');
  game.choose(PLAYER_1, game.config.ships[5].id); // (the duel's picks are others)
  game.setMode('melee');
  return Object.assign(await p.nextVisit(), { left });
}

test('the next visit is on the melee again', async () => {
  assert.equal((await nextVisit()).game.mode, 'melee');
});

test('who flies each seat, and how well, is remembered', async () => {
  assert.deepEqual(seats(await nextVisit()), ['person', 'person', 'hard', 'normal']);
});

test('a budget that was changed is remembered for its own seat', async () => {
  const {
    game,
    left: [usual, , , changed],
  } = await nextVisit();
  assert.notEqual(changed, usual);
  assert.deepEqual(
    game.seating.crowd.map((s) => s.budget),
    [usual, usual, usual, changed],
  );
});

test("the duel's picks are remembered apart from the seats of a melee", async () => {
  const { game } = await nextVisit();
  game.setMode('duel');
  assert.equal(game.picks[0].ship, game.config.ships[5].id);
});

test('what makes no sense in a remembered seat is left out', () => {
  assert.deepEqual(
    parseLocalChoices('{"players":[],"crowd":[null,{"human":1,"skill":"godlike","budget":"x"},{"human":true}]}').crowd,
    [{}, {}, { human: true }],
  );
});

const visitWithCrowd = (crowd: object[]) => openGame({ saved: rememberedSeats('melee', crowd) });

test('of more remembered seats than four only four are taken, and none past the second for a person', async () => {
  const odd = await visitWithCrowd([{}, {}, {}, { human: true }, {}, {}]);
  assert.deepEqual(seats(odd), ['person', 'normal', 'normal', 'normal']);
});

test('a melee has at least two seats, even if none are remembered', async () => {
  assert.deepEqual(seats(await visitWithCrowd([])), ['person', 'normal']);
});

/** The seats as this browser remembers them. */
const remembered = (p: BareGame) => parseLocalChoices(p.page.localStorage.all()['starMelee.picks']).crowd;

test('a budget nobody changed is not remembered, so that a tweak of the usual one counts', async () => {
  const { p, game } = await withPlayer2();
  game.setSkill(playerNumber(3), 'hard');
  assert.deepEqual(
    remembered(p)!.map((s) => s.budget),
    [undefined, undefined, undefined, undefined],
  );
});

test('the remembered seats are kept by a visit that never looks at them', async () => {
  const { p, game } = await withPlayer2();
  game.setSkill(playerNumber(3), 'hard');
  game.setMode('duel');
  const q = await p.nextVisit();
  assert.equal(q.game.seating.crowd.length, 0);
  q.game.choosePilot(PLAYER_2, 'human');
  assert.deepEqual(remembered(q), remembered(p));
});

test('the teams of the seats stay as they are through other modes', async () => {
  const { game } = await melee(),
    teams = game.seating.crowd.map((s) => s.team.join());
  game.setMode('duel');
  game.setMode('melee');
  assert.deepEqual(
    game.seating.crowd.map((s) => s.team.join()),
    teams,
  );
});

test('a target in the duel is no matter to the seats of a melee', async () => {
  const p = await openGame(),
    { game } = p;
  game.setTarget();
  game.setMode('melee');
  game.seating.addSeat('player 2');
  const q = await p.nextVisit();
  assert.deepEqual(seats(q), ['person', 'person', 'normal', 'normal']);
  q.goOnline();
  q.game.goingOnline.leave();
  assert.deepEqual(seats(q), ['person', 'person', 'normal', 'normal']);
  q.game.setMode('duel');
  assert.deepEqual(
    q.game.picks.map((s) => [s.human, !!s.target]),
    [
      [true, false],
      [false, true],
    ],
  );
});

/** A fight of player 1, player 2, a computer and an easy one. `teams`: what each seat had before it. */
async function fourInTheFight() {
  const { p, game } = await withPlayer2();
  game.setSkill(playerNumber(3), 'easy');
  const teams = game.seating.crowd.map((s) => s.team);
  game.startMatch({ seed: 3 });
  game.startsIn = 0; // (past the countdown)
  return { p, game, teams };
}
const isBig = (p: BareGame, i: number) => p.hudBox(i).includes('w-[274px]');
const isMirrored = (p: BareGame, i: number) =>
  /<[^>]*data-slot="primary"[^>]*>/.exec(p.hudBox(i))![0].includes('flex-row-reverse');
/** Who flies each ship of the fight: the number of a player's keys, or how well the computer does. */
const pilotsOf = (game: BareGame['game']) =>
  game.flyers.controllers.map((c) => {
    if ('human' in c) return c.human;
    return 'ai' in c ? c.ai.skill : '';
  });

test("every seat's whole team is in the fight at once", async () => {
  const { game, teams } = await fourInTheFight();
  assert.deepEqual(
    game.world!.fleets.map((f) => f.map((s) => s.id)),
    teams,
  );
});

test('the people fly with their own keys, and the computers with the skill they were given', async () => {
  const { game } = await fourInTheFight();
  assert.deepEqual(pilotsOf(game), [0, 1, 'normal', 'easy']);
});

test("player 2's thrust key moves their ship and not player 1's", async () => {
  const { p, game } = await fourInTheFight(),
    [one, two] = game.world!.ships;
  p.down('KeyI');
  p.tick();
  assert.deepEqual([one.thrusting, two.thrusting], [false, true]);
});

test("the boxes in the fight name the seats in order, with the computer's skill", async () => {
  const { p } = await fourInTheFight();
  p.assertSays('hud', 'P1', 'P2', 'Computer 3', 'Computer 4 (Easy)');
});

test('both players have their keys in their box', async () => {
  const { p } = await fourInTheFight();
  assert.equal(p.all('class="ability').length, 4);
});

test("player 2's box is as big as player 1's, and bigger than a computer's", async () => {
  const { p } = await fourInTheFight();
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => isBig(p, i)),
    [true, true, false, false],
  );
});

test("player 2's box is mirrored to the last line", async () => {
  const { p } = await fourInTheFight();
  assert.deepEqual([isMirrored(p, 0), isMirrored(p, 1)], [false, true]);
});

/** A melee that player 1 has just won. `teams`: what each seat had before it. */
async function won() {
  const { p, game } = await melee();
  const teams = game.seating.crowd.map((s) => s.team.join());
  game.startMatch({ seed: 3 });
  lose(p, 1, 2);
  return { p, game, teams };
}

test('the result of a melee lists the winner before the others', async () => {
  const { p } = await won();
  p.assertSays('over', 'You win!', 'Computer 2', 'Computer 3');
});

test('a rematch of a melee has the same teams', async () => {
  const { game, teams } = await won();
  game.startMatch();
  assert.deepEqual(
    game.world!.fleets.map((f) => f.map((s) => s.id).join()),
    teams,
  );
});

type Change = (game: BareGame['game']) => void;
const join: Change = (game) => game.seating.addSeat('player 2'),
  part: Change = (game) => game.seating.removeSeat(PLAYER_2);
const everyoneButPlayer1 = (game: BareGame['game']) => game.seating.crowd.map((_, i) => i).slice(1);

// Who wins is named by their seat, whoever sat there in an earlier fight.
for (const { after, earlier, since, lost, says } of [
  { after: 'a fight that player 1 won', earlier: [], since: [], lost: [0, 1], says: 'Computer 3 wins!' },
  { after: 'a fight before player 2 joined', earlier: [], since: [join], lost: [0, 2, 3], says: 'Player 2 wins!' },
  { after: 'a fight before player 2 left', earlier: [join], since: [part], lost: [0, 2], says: 'Computer 2 wins!' },
]) {
  test(`after ${after}, the result says "${says}"`, async () => {
    const { p, game } = await melee();
    for (const change of earlier) change(game);
    game.startMatch({ seed: 3 });
    lose(p, ...everyoneButPlayer1(game));
    game.showMenu();
    for (const change of since) change(game);
    game.startMatch({ seed: 3 });
    lose(p, ...lost);
    assert.ok(p.text('over').includes(says), p.text('over'));
  });
}

/** A duel, started from the menu after a melee. */
async function duelAfterMelee() {
  const { p, game } = await won();
  game.showMenu();
  game.setMode('duel');
  game.startMatch({ seed: 3 });
  return { p, game };
}

test("a duel after a melee has no crowd, nor a computer's name in the fight", async () => {
  const { p, game } = await duelAfterMelee();
  assert.equal(game.flyers.crowd, null);
  p.assertNeverSays('hud', 'Computer');
});

test("the result of a duel after a melee has no computer's name", async () => {
  const { p } = await duelAfterMelee();
  p.destroy(0);
  p.assertNeverSays('over', 'Computer 2');
});

test('looking for others online, or playing with them, leaves the teams of the seats as they were', async () => {
  const { p, game } = await melee();
  game.seating.addSeat('player 2');
  game.seating.toggleKeep(PLAYER_1, 0);
  const before = teamsOf(p);
  game.goingOnline.leave(); // (Cancel in the dialog, before anyone came)
  assert.deepEqual(teamsOf(p), before);
  for (const me of BOTH_PLAYERS) {
    p.goOnline(me);
    game.goingOnline.leave();
    assert.deepEqual([game.mode, ...teamsOf(p)], ['melee', ...before]);
  }
});

/** What the ships of player 1's team are worth together. */
const firstTeamWorth = (game: BareGame['game']) =>
  game.seating.crowd[0].team.reduce((sum, id) => sum + game.ship(id).score, 0);
function toOnlineAndBack(p: BareGame): void {
  p.goOnline();
  p.game.goingOnline.leave();
}

test('the seats follow a tweak of the usual budget at once, but for a budget that was chosen', async () => {
  const { p, game } = await melee();
  game.seating.stepBudget(PLAYER_2, 1);
  const chosen = game.seating.crowd[1].budget;
  teamTweaker(game)({ defaultBudget: 120 });
  assert.deepEqual(budgets(game), [120, chosen, 120]);
  assert.ok(firstTeamWorth(game) > 60, 'with ships to match');
  game.seating.addSeat('computer');
  assert.deepEqual(
    remembered(p)!.map((s) => s.budget),
    [undefined, chosen, undefined, undefined],
  );
});

test('back from online play the seats follow tweaks made there, but for a budget that was chosen', async () => {
  const { p, game } = await melee();
  game.seating.stepBudget(PLAYER_2, 1);
  const chosen = game.seating.crowd[1].budget;
  p.goOnline();
  const { teams } = game.ownRuleset.rules;
  teams.defaultBudget = 120;
  game.goingOnline.leave();
  assert.deepEqual(budgets(game), [120, chosen, 120]);
  assert.ok(firstTeamWorth(game) > 60, 'with ships to match');
  assert.ok(firstTeamWorth(game) > chosen, 'with teams to match');
  teams.maxBudget = 50;
  toOnlineAndBack(p);
  assert.deepEqual(budgets(game), [50, 50, 50]);
});

test('only a host brings it: a guest whose menu was on it asks for nothing', async () => {
  const { p } = await melee(),
    sent: string[] = [];
  p.goOnline(PLAYER_2, (m) => sent.push(m.type));
  assert.ok(!sent.includes('ask-mode'), sent.join());
});

test('a host brings the melee online with only their own seat', async () => {
  const { p, game } = await withPlayer2();
  p.goOnline();
  assert.equal(game.mode, 'melee');
  assert.deepEqual(seats(p), ['person']);
  assert.ok(game.online!.melee);
});

test('a host who leaves online play has the seats of this keyboard back', async () => {
  const { p, game } = await withPlayer2();
  p.goOnline();
  game.goingOnline.leave();
  assert.equal(game.mode, 'melee');
  assert.deepEqual(seats(p), ['person', 'person', 'normal', 'normal']);
});

test('a guest whose menu was on a melee plays what the host has picked', async () => {
  const { p, game } = await withPlayer2();
  p.goOnline(PLAYER_2);
  assert.deepEqual([game.mode, game.seating.crowd.length], ['duel', 0]);
});

test('a guest has no seats until the host says who sits there', async () => {
  const { p, game } = await withPlayer2();
  p.goOnline(PLAYER_2);
  game.setMode('melee', { fromNet: true });
  assert.deepEqual(game.seating.crowd, []);
});

test('a guest whose own menu was on two teams joins without any', async () => {
  const { p, game } = await melee();
  game.seating.setSides('teams');
  p.goOnline(PLAYER_2);
  assert.equal(game.seating.sides, 'free');
});

test('a guest who connected again before leaving still has the seats of this keyboard back, with their ships', async () => {
  const { p, game } = await withPlayer2(),
    before = game.seating.crowd.map((s) => s.team);
  p.goOnline(PLAYER_2);
  game.online!.close();
  p.goOnline(PLAYER_2);
  game.goingOnline.leave();
  assert.deepEqual(
    game.seating.crowd.map((s) => s.team),
    before,
  );
});

test('a guest who leaves finds the seats of this keyboard again', async () => {
  const { p, game } = await withPlayer2();
  p.goOnline(PLAYER_2);
  game.goingOnline.leave({ quiet: true });
  game.setMode('melee');
  assert.equal(game.seating.crowd.length, 4);
});

test('over a melee at one keyboard, each ship says who flies it', async () => {
  const { p, game } = await melee();
  game.setSkill(playerNumber(2), 'hard');
  game.startMatch({ seed: 3 });
  p.assertSays('hud', 'P1', '(you)', 'Computer 2', 'Computer 3', '(Hard)');
  p.assertNeverSays('hud', '(CPU)');
});

test('the result of a melee calls two at one keyboard by their numbers', async () => {
  const { p, game } = await withPlayer2();
  game.startMatch({ seed: 3 });
  const [first, second] = game.world!.fleets.map(([ship]) => ship.name);
  lose(p, 1, 2, 3);
  p.assertSays('over', `Player 1${first}`, `Player 2${second}`, 'Computer 3');
});
