// The goals of two teams in the real game: picking one on the menu, the fight, and its result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import type { GoalChoice } from '../../src/melee/goals.ts';
import type { MatchFlow } from '../../src/match/match-flow.ts';
import { towIn, burn } from '../../unit/src/melee/goals.set-up.ts';
import { outOfShips, unhurt } from '../../unit/src/sim/arena.ts';
import { teams, toTheEnd } from '../support/melee-game.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, type Side } from '../../src/sim/world/sides.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

const { MELEE_SCREENS } = await import('../../src/melee/ui/melee-ui.tsx'); // (once bare-game.ts can read it)

// ---------------------------------------------------------------- the menu

/** Player 1 with a computer against another, in the menu for two teams, with the options open. */
async function twoTeams(options: Parameters<typeof openGame>[0] = {}) {
  const at = await teams(options);
  at.game.showOptions(true);
  return at;
}
const buttons = (p: BareGame) => p.all('data-goal="').map(words);
const role = (p: BareGame, side: Side) => words(p.all(`data-side="${side}"`)[0]).match(/Attacks|Defends/)?.[0];

test('two teams have a goal to pick', async () => {
  assert.deepEqual(buttons((await twoTeams()).p), ['Last team', 'Tug of war', 'Convoy', 'Tow job']);
});

for (const sides of ['free', 'pve'] as const)
  test(`there is no goal to pick with ${sides} for the sides`, async () => {
    const { p, game } = await twoTeams();
    game.seating.setSides(sides);
    assert.deepEqual(buttons(p), []);
  });

/** Of each goal's button, whether it is pressed in. */
const pressedGoals = (p: BareGame) => p.all('data-goal="').map((b) => b.includes('aria-pressed="true"'));

test('only the goal that was picked looks so', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tug' });
  assert.deepEqual(pressedGoals(p), [false, true, false, false]);
});

/** What the Swap button is called for screen readers. */
const swap = (p: BareGame) => p.all('swap-roles')[0]?.match(/aria-label="([^"]*)"/)?.[1];

for (const [attackers, says] of [
  [BLUE_TEAM, 'Let the orange team attack'],
  [ORANGE_TEAM, 'Let the blue team attack'],
] as const)
  test(`the Swap button says: ${says}`, async () => {
    const { p, game } = await twoTeams();
    game.seating.setGoal({ kind: 'convoy', attackers });
    assert.equal(swap(p), says);
  });

/** From here on this browser only watches. */
function onlyWatch(game: MatchFlow & { render(): void }): void {
  Object.defineProperty(game, 'spectating', { value: true });
  game.render();
}
const goalsGreyedOut = (p: BareGame) => p.all('data-goal="').every((b) => b.includes('disabled'));

test('someone who watches can pick no goal, nor swap', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy' });
  onlyWatch(game);
  assert.ok(goalsGreyedOut(p));
  assert.equal(swap(p), undefined);
  game.seating.setGoal({ kind: 'tug' });
  assert.equal(game.seating.goal.kind, 'convoy');
});

test('the goal is announced to screen readers, the usual one too', async () => {
  const { p, game } = await twoTeams(),
    news = () => MELEE_SCREENS.menuNews(game as never).goal;
  assert.equal(news(), 'Goal: Last team.');
  game.seating.setGoal({ kind: 'convoy', attackers: ORANGE_TEAM });
  assert.equal(news(), 'Goal: Convoy. The orange team attacks.');
  p.assertSays('announcer', 'The orange team attacks.');
});

test('a goal can be picked for two teams only', async () => {
  const { game } = await twoTeams();
  game.seating.setSides('free');
  game.seating.setGoal({ kind: 'tug' });
  assert.equal(game.seating.goal.kind, 'last');
});

test('who attacks is remembered while another goal is picked, for the next visit too', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy', attackers: ORANGE_TEAM });
  game.seating.setGoal({ kind: 'last' });
  const { game: again } = await p.nextVisit();
  assert.deepEqual(again.seating.goal, { kind: 'last', attackers: ORANGE_TEAM });
});

test('the last team flying wins until another goal is picked', async () => {
  const { p, game } = await twoTeams();
  assert.equal(game.seating.hasGoal, false);
  p.assertSays('menu', 'The last team with ships left wins.');
});

test('the menu says how a tug of war is won', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tug' });
  p.assertSays('menu', 'The first team to tow 2 wrecks through its own gate wins.');
});

test('the menu says which team attacks the convoy', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy' });
  p.assertSays('menu', 'Orange team brings 5 transports through. Blue team wins by stopping 3.');
  assert.deepEqual([role(p, BLUE_TEAM), role(p, ORANGE_TEAM)], ['Attacks', 'Defends']);
});

test('the teams can swap who attacks the convoy', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy' });
  game.seating.setGoal({ attackers: ORANGE_TEAM });
  p.assertSays('menu', 'Blue team brings 5 transports through. Orange team wins by stopping 3.');
  assert.deepEqual([role(p, BLUE_TEAM), role(p, ORANGE_TEAM)], ['Defends', 'Attacks']);
});

test('the menu says what each team does in a tow job', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tow' });
  p.assertSays('menu', 'Orange team has to save 2 falling wrecks. Blue team wins if 2 burn up.');
  assert.deepEqual([role(p, BLUE_TEAM), role(p, ORANGE_TEAM)], ['Attacks', 'Defends']);
});

test('the menu says it the other way round once the teams of a tow job swap', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tow', attackers: ORANGE_TEAM });
  p.assertSays('menu', 'Blue team has to save 2 falling wrecks. Orange team wins if 2 burn up.');
  assert.deepEqual([role(p, BLUE_TEAM), role(p, ORANGE_TEAM)], ['Defends', 'Attacks']);
});

test('no team attacks in a tug of war', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tug' });
  assert.deepEqual([role(p, BLUE_TEAM), role(p, ORANGE_TEAM)], [undefined, undefined]);
});

test('the goal is remembered for the next visit', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy', attackers: ORANGE_TEAM });
  const { game: again } = await p.nextVisit();
  assert.deepEqual([again.seating.sides, again.seating.goal], ['teams', { kind: 'convoy', attackers: ORANGE_TEAM }]);
});

// ---------------------------------------------------------------- the fight and its end

async function flown(goal: Partial<GoalChoice>) {
  const { p, game } = await twoTeams();
  game.seating.setGoal(goal);
  game.startMatch({ seed: 5 });
  unhurt(game.world!.ships);
  return { p, game, w: game.world! };
}

test('a fight for the last team flying has neither a wreck nor a convoy', async () => {
  const { w } = await flown({ kind: 'last' });
  assert.deepEqual([w.wrecks.length, w.convoys.length], [0, 0]);
});

test('the score stands over the fight', async () => {
  const { game } = await flown({ kind: 'tug' });
  assert.equal(game.clockText.split('\n')[0], 'First to 2: blue 0, orange 0');
});

/** What the clock says to do about a convoy that blue attacks, with people in these seats (0 and 2 are blue, 1 is orange). */
async function toldTo(...people: number[]) {
  const { game } = await flown({ kind: 'convoy' });
  game.playersHere = () => people.map(shipNumber);
  return game.clockText.split('\n')[0];
}
test('the clock speaks to the side of whoever flies here', async () => {
  assert.deepEqual([await toldTo(0), await toldTo(1)], ['Stop 3 transports', 'Get 3 transports away']);
});

test('the clock takes no side with a person on each team, or nobody', async () => {
  assert.deepEqual([await toldTo(0, 1), await toldTo()], ['5 transports', '5 transports']);
});

test('the clock tells who tows the wreck apart from their partner', async () => {
  const { game, w } = await flown({ kind: 'tug' });
  w.wrecks[0].by = w.ships[0].id;
  assert.ok(game.clockText.endsWith('Tow it into your gate'));
  w.wrecks[0].by = w.ships[2].id;
  assert.ok(game.clockText.endsWith('Your side tows it: cover them'));
});

test('the goal of a melee is gone once another fight begins', async () => {
  const { game } = await flown({ kind: 'tug' });
  game.showMenu();
  game.setMode('duel');
  game.startMatch();
  assert.equal(game.melee.goal, null);
});

for (const attackers of [BLUE_TEAM, ORANGE_TEAM])
  for (const [saved, says] of [
    [true, '2 wrecks saved, 1 burned up'],
    [false, '2 wrecks burned up, 1 saved'],
  ] as const)
    test(`the result says how a tow job ended, side ${attackers} attacking: ${says}`, async () => {
      const f = await flown({ kind: 'tow', attackers }),
        defenders = otherSide(attackers);
      burn(f.w);
      towIn(f.w, defenders);
      if (saved) towIn(f.w, defenders);
      else burn(f.w);
      toTheEnd(f);
      assert.equal(f.w.winner, saved ? defenders : attackers);
      f.p.assertSays('over', says);
    });

test('the result says that the wrecks won it', async () => {
  const f = await flown({ kind: 'tug' });
  f.w.towed = [ORANGE_TEAM, BLUE_TEAM];
  towIn(f.w, BLUE_TEAM);
  toTheEnd(f);
  f.p.assertSays('over', '2 wrecks towed in, against 1');
});

for (const [side, result] of [
  [BLUE_TEAM, '3 of 5 transports stopped'],
  [ORANGE_TEAM, '3 of 5 transports got away'],
] as const)
  test(`the result says: ${result}`, async () => {
    const f = await flown({ kind: 'convoy' }),
      [c] = f.w.convoys;
    if (side === BLUE_TEAM) c.caught = 3;
    else c.away = 3;
    toTheEnd(f);
    f.p.assertSays('over', result);
    assert.equal(f.w.winner, side);
  });

test('the result counts only the transports that got away before the end', async () => {
  const f = await flown({ kind: 'convoy' }),
    [c] = f.w.convoys;
  c.away = 3;
  toTheEnd(f);
  c.away = 4;
  f.game.render();
  f.p.assertSays('over', '3 of 5 transports got away');
});

test('the result counts the ships left where the goal decided nothing', async () => {
  const f = await flown({ kind: 'tug' });
  outOfShips(f.w, ...f.w.ships.filter((s) => s.side === ORANGE_TEAM));
  toTheEnd(f);
  f.p.assertSays('over', 'left');
  f.p.assertNeverSays('over', 'towed in');
});

test('a rematch is about the same thing', async () => {
  const f = await flown({ kind: 'convoy', attackers: ORANGE_TEAM });
  f.w.convoys[0].caught = 3;
  toTheEnd(f);
  f.game.startMatch();
  assert.notEqual(f.game.world, f.w);
  assert.equal(f.game.world!.convoys[0].side, BLUE_TEAM);
});

test('a melee of everyone for themselves after a convoy has none', async () => {
  const { game } = await flown({ kind: 'convoy' });
  game.showMenu();
  game.seating.setSides('free');
  game.startMatch();
  assert.deepEqual([game.world!.convoys.length, game.melee.goal], [0, null]);
});

test('tweaked goals count in a fight', async () => {
  const { game } = await openGame({ tweaks: { 'config/missions.json': { tugs: { mass: 20 } } } });
  game.setMode('melee');
  game.seating.setSides('teams');
  game.seating.setGoal({ kind: 'tug' });
  game.startMatch({ seed: 5 });
  assert.equal(game.world!.tug!.spec.mass, 20);
});

/** The tug of war is picked, and then a tweak takes that mission away. */
async function pickedGoalGone() {
  const { p, game } = await twoTeams(),
    { missions } = game.config;
  game.seating.setGoal({ kind: 'tug' });
  missions.list = missions.list.filter((m) => m.id !== 'tug');
  game.render();
  return { p, game };
}

test('a goal whose mission is gone is not on the menu', async () => {
  assert.deepEqual(buttons((await pickedGoalGone()).p), ['Last team', 'Convoy', 'Tow job']);
});

test('the last team wins a fight for a goal whose mission is gone', async () => {
  const { game } = await pickedGoalGone();
  game.startMatch({ seed: 5 });
  assert.deepEqual([game.world!.wrecks.length, game.melee.goal], [0, null]);
});

test('a goal whose mission is gone is still remembered, for when it is back', async () => {
  const { game } = await pickedGoalGone();
  assert.equal(game.seating.toRemember.goal?.kind, 'tug');
});
