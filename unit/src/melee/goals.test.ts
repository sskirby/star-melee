// What two teams of a melee can fight about (src/melee/goals.ts): the rules of a tug of war for several wrecks and of a convoy that
// one team attacks, a tow job that one team is there to stop, the menu that offers them, how such a fight ends, and the same online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../../../integration/support/bare-game.ts';
import { byId, run, weightless } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { room, shipped, browser, type Room } from '../online/room.ts';
import { parseLocalChoices } from '../../../src/match/choices.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { checkGoal, goalFight, goalIntro, goalText, type GoalChoice } from '../../../src/melee/goals.ts';
import type { MatchFlow } from '../../../src/match/match-flow.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats } from '../../../src/sim/seats.ts';
import { damageTransport } from '../../../src/sim/convoy.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { goalOf } from '../../../src/sim/tug.ts';
import { World } from '../../../src/sim/sim.ts';
import { checkStart } from '../../../src/online/received-checks.ts';

const { MELEE_SCREENS } = await import('../../../src/melee/ui/melee-ui.tsx'); // (once bare-game.ts can read it)
const { missions } = loadConfig(readJson), A = byId('iron_swarm'), B = byId('chrome_raider');
const TUG: GoalChoice = { kind: 'tug', attackers: 0 }, CONVOY: GoalChoice = { kind: 'convoy', attackers: 0 }, TOW: GoalChoice = { kind: 'tow', attackers: 0 };

/** Two teams, with two ships each, fight about this. Nobody is hurt, unless they are to be. */
function fight(goal: GoalChoice, sides = [0, 0, 1, 1]): World {
  const teamFleets = [[A, B], [B, A]], w = new World(weightless, teamSeats(teamFleets, sides), { seed: 2, teamFleets, ...goalFight(missions, goal, sides) });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
/** The wreck goes through the gate of this side. */
function towIn(w: World, side: number): void {
  const [h] = w.hulks, g = goalOf(w, side)!;
  w.arena.place(h, g.x, g.y);
  run(w, 0.02);
}
/** The wreck comes down on the central body. */
function burn(w: World): void {
  const [h] = w.hulks;
  w.arena.place(h, w.centralBody.x, w.centralBody.y);
  run(w, 0.02);
}
/** The next transport comes, and is stopped... */
function stopOne(w: World): void { nextComes(w); damageTransport(w, w.transports[0], 1e6); run(w, 0.02); }
/** ...or gets away. */
function letThrough(w: World): void { nextComes(w); w.transports[0].gone = 1e6; run(w, 0.02); }
function nextComes(w: World): void { w.convoys[0].t = 0; run(w, 0.02); assert.equal(w.transports.length, 1); }
/** All ships of a side are lost. */
function lose(w: World, side: number): void { for (const s of w.ships) if (s.side === side) { s.invuln = 0; damageShip(w, s, 999); } }
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

// ---------------------------------------------------------------- a tug of war for several wrecks

test('the first wreck that is towed in decides nothing, and the next one drifts there', () => {
  const w = fight(TUG), [first] = w.hulks;
  towIn(w, 1);
  assert.deepEqual([w.held, w.towed, w.hulks.length], [false, [1], 1]);
  assert.notEqual(w.hulks[0].id, first.id);
});

test('a wreck for each team is no win for either', () => {
  const w = fight(TUG);
  towIn(w, 0);
  towIn(w, 1);
  assert.equal(w.held, false);
});

for (const side of [0, 1]) test(`the second wreck wins the tug of war for side ${side}`, () => {
  const w = fight(TUG);
  towIn(w, 1 - side);
  towIn(w, side);
  towIn(w, side);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, side]);
});

test('the ship that towed a wreck in turns as fast as ever again', () => {
  const w = fight(TUG), [a] = w.ships;
  w.arena.place(a, w.hulks[0].x - 80, w.hulks[0].y);
  run(w, 0.02);
  assert.ok(a.towing);
  towIn(w, 0);
  assert.equal(a.towing, undefined);
});

test('the ship that tows a wreck through its gate turns as fast as ever again', () => {
  const w = fight(TUG), [a] = w.ships, [wreck] = w.hulks, gate = goalOf(w, 0)!;
  w.arena.place(a, wreck.x - 80, wreck.y);
  run(w, 0.02);
  assert.ok(a.towing);
  w.arena.place(wreck, gate.x, gate.y);
  w.arena.place(a, gate.x - 80, gate.y);
  run(w, 0.02);
  assert.deepEqual([w.towed, a.towing], [[0], undefined]);
});

for (const [who, both, winner] of [['a team', false, 1], ['both teams', true, -1]] as const) test(`${who} without ships can't win by a wreck that comes in at that very moment: the winner is ${winner}`, () => {
  const w = fight(TUG);
  towIn(w, 0);
  lose(w, 0);
  if (both) lose(w, 1);
  towIn(w, 0);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, winner]);
});

test('a team without ships loses the tug of war, though it is ahead', () => {
  const w = fight(TUG);
  towIn(w, 0);
  lose(w, 0);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

// ---------------------------------------------------------------- a convoy between two teams

for (const attackers of [0, 1]) {
  test(`three stopped transports win for the attackers, side ${attackers}`, () => {
    const w = fight({ kind: 'convoy', attackers });
    for (let i = 0; i < 2; i++) { stopOne(w); letThrough(w); }
    assert.equal(w.held, false);
    stopOne(w);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, attackers]);
  });

  test(`three transports that got away win for the defenders, against side ${attackers}`, () => {
    const w = fight({ kind: 'convoy', attackers });
    for (let i = 0; i < 2; i++) { letThrough(w); stopOne(w); }
    assert.equal(w.held, false);
    letThrough(w);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1 - attackers]);
  });

  for (const side of [0, 1]) test(`side ${side} without ships loses the convoy, side ${attackers} attacking`, () => {
    const w = fight({ kind: 'convoy', attackers });
    lose(w, side);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1 - side]);
  });
}

test('attackers whose last ship is lost as they stop the third transport have lost', () => {
  const w = fight(CONVOY);
  stopOne(w);
  stopOne(w);
  nextComes(w);
  damageTransport(w, w.transports[0], 1e6);
  lose(w, 0);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

// ---------------------------------------------------------------- a tow job that the other team is there to stop

for (const attackers of [0, 1]) {
  test(`two saved wrecks win for the defenders, against side ${attackers}`, () => {
    const w = fight({ kind: 'tow', attackers });
    burn(w);
    towIn(w, 1 - attackers);
    assert.equal(w.held, false);
    towIn(w, 1 - attackers);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1 - attackers]);
  });

  test(`two wrecks that burn up win for the attackers, side ${attackers}`, () => {
    const w = fight({ kind: 'tow', attackers });
    burn(w);
    towIn(w, 1 - attackers);
    assert.equal(w.held, false);
    burn(w);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, attackers]);
  });

  for (const side of [0, 1]) test(`side ${side} without ships loses the tow job, side ${attackers} attacking`, () => {
    const w = fight({ kind: 'tow', attackers });
    lose(w, side);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1 - side]);
  });
}

test('the next wreck falls once one has burned up', () => {
  const w = fight(TOW), [first] = w.hulks;
  burn(w);
  assert.equal(w.hulks.length, 1);
  assert.notEqual(w.hulks[0].id, first.id);
});

for (const attackers of [0, 1]) test(`the attackers, side ${attackers}, cannot be hurt any more once enough wrecks burned up`, () => {
  const w = fight({ kind: 'tow', attackers });
  burn(w);
  burn(w);
  lose(w, attackers);
  assert.deepEqual(w.ships.filter((s) => s.side === attackers).map((s) => s.alive), [true, true]);
});

test('attackers whose last ship is lost as the second wreck burns up have lost', () => {
  const w = fight(TOW);
  burn(w);
  lose(w, 0);
  burn(w);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

test('only the defenders have a gate to tow a wreck to', () => {
  const w = fight(TOW);
  const firstDefender = w.sides.indexOf(1);
  assert.deepEqual([0, 1].map((side) => goalOf(w, side)?.player), [undefined, firstDefender]);
});

test('an attacker does not hook the wreck', () => {
  const w = fight(TOW), [a] = w.ships;
  w.arena.place(a, w.hulks[0].x - 80, w.hulks[0].y);
  run(w, 0.02);
  assert.equal(a.towing, undefined);
});

/** A tow job of so many wrecks, of which so many are to burn up. */
const towJob = (wrecks: number, burned: number) => ({ ...missions, goals: { ...missions.goals, tow: { wrecks, burned } } });

test('no more wrecks are to burn up than there are', () => {
  const { wins, burns } = goalFight(towJob(2, 9), TOW, [0, 1]).tug!;
  assert.deepEqual([wins, burns], [1, 2]);
});

test('the menu can say it of a single wreck', () => {
  assert.equal(goalIntro(towJob(1, 1), TOW), 'Orange team has to save 1 falling wreck. Blue team wins if 1 burns up.');
});

// ---------------------------------------------------------------- tweaks, and what is saved

/** A convoy of so many transports, of which so many are to be stopped. */
const tweaked = (transports: number, stop: number) => ({ ...missions, goals: { ...missions.goals, convoy: { ...missions.goals.convoy, transports, stop } } });

test('no more transports are to be stopped than there are', () => {
  assert.equal(goalFight(tweaked(2, 9), CONVOY, [0, 1]).convoy!.wins, 2);
  assert.ok(goalIntro(tweaked(2, 9), CONVOY).endsWith('by stopping 2.'));
});

test('one transport is no "transports"', () => {
  assert.ok(goalIntro(tweaked(1, 1), CONVOY).startsWith('Orange team brings 1 transport through.'));
});

test('the defenders cannot be hurt any more once enough transports got away', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) letThrough(w);
  lose(w, 1);
  assert.deepEqual(w.ships.map((s) => s.alive), [false, false, true, true]);
});

test('a transport takes more, the more attackers there are', () => {
  const hp = (sides: number[]) => goalFight(missions, CONVOY, sides).convoy!.spec.hp;
  assert.deepEqual([hp([0, 1, 1]), hp([0, 0, 1]), hp([0, 0, 0, 1])], [8, 16, 24]);
});

test('the wrecks towed in so far are part of a saved world', () => {
  const w = fight(TUG), copy = fight(TUG);
  towIn(w, 1);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual([copy.towed, hashWorld(copy)], [[1], hashWorld(w)]);
  copy.towed = [0];
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

for (const towed of [undefined, [7]]) test(`a saved world with ${towed ? 'a wreck towed in by nobody' : 'no list of the wrecks towed in'} is refused`, () => {
  assert.throws(() => loadWorld(fight(TUG), { ...saveWorld(fight(TUG)), towed }), /wreck/);
});

// ---------------------------------------------------------------- what stands over the fight

/** What stands over it for these players, all on this side. */
const says = (w: World, own: number | null, ...here: number[]) => goalText(w, own, here).split('\n');

test('the score of the tug of war stands over it', () => {
  const w = fight(TUG);
  towIn(w, 1);
  assert.deepEqual(says(w, 0, 0), ['First to 2: blue 0, orange 1', 'Fly to the wreck to hook it']);
});

test('who has the wreck is said from where each player is', () => {
  const w = fight(TUG);
  w.hulks[0].by = w.ships[2].id;
  const doing = (own: number | null, ...here: number[]) => says(w, own, ...here)[1];
  assert.equal(doing(1, 2), 'Tow it into your gate');
  assert.equal(doing(1, 3), 'Your side tows it: cover them');
  assert.equal(doing(0, 0), 'They have the wreck: stop them');
  assert.equal(doing(null), 'Orange team has the wreck');
});

test('each team is told what to do about the convoy, and how it stands', () => {
  const w = fight(CONVOY);
  stopOne(w);
  letThrough(w);
  letThrough(w);
  assert.deepEqual(says(w, 0, 0), ['Stop 3 transports', '1 stopped, 2 got away']);
  assert.equal(says(w, 1, 2)[0], 'Get 3 transports away');
  assert.equal(says(w, null)[0], '5 transports');
});

test('how the tow job stands is said over it', () => {
  const w = fight(TOW);
  towIn(w, 1);
  burn(w);
  assert.equal(says(w, 0, 0)[0], '1 of 2 saved, 1 of 2 burned up');
});

for (const [who, own, free, towed] of [
  ['a defender', 1, 'Hook the wreck before it falls', 'Your side tows it: cover them'],
  ['an attacker', 0, 'Keep them off the wreck', 'They have the wreck: stop them'],
  ['a watcher', null, 'The wreck is falling', 'Orange team has the wreck'],
] as const) test(`${who} is told what to do about a wreck that falls`, () => {
  const w = fight(TOW), before = says(w, own)[1];
  w.hulks[0].by = w.ships[2].id;
  assert.deepEqual([before, says(w, own)[1]], [free, towed]);
});

test('nothing stands over a fight that a team has no ships left for', () => {
  const w = fight(TUG);
  lose(w, 1);
  run(w, 0.05);
  assert.equal(goalText(w, 0, [0]), '');
});

test('nothing stands over a fight that is decided', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) stopOne(w);
  assert.equal(goalText(w, 0, [0]), '');
});

// ---------------------------------------------------------------- the menu

/** Player 1 with a computer against another, in the menu for two teams, with the options open. */
async function twoTeams(options: Parameters<typeof openGame>[0] = {}) {
  const p = await openGame(options), { game } = p;
  game.setMode('melee');
  game.seating.setSides('teams');
  game.showOptions(true);
  return { p, game };
}
const buttons = (p: BareGame) => p.all('data-goal="').map(words);
const role = (p: BareGame, side: number) => words(p.all(`data-side="${side}"`)[0]).match(/Attacks|Defends/)?.[0];

test('two teams have a goal to pick', async () => {
  assert.deepEqual(buttons((await twoTeams()).p), ['Last team', 'Tug of war', 'Convoy', 'Tow job']);
});

for (const sides of ['free', 'pve'] as const) test(`there is no goal to pick with ${sides} for the sides`, async () => {
  const { p, game } = await twoTeams();
  game.seating.setSides(sides);
  assert.deepEqual(buttons(p), []);
});

test('only the goal that was picked looks so', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tug' });
  assert.deepEqual(p.all('data-goal="').map((b) => b.includes('aria-pressed="true"')), [false, true, false, false]);
});

/** What the Swap button is called for screen readers. */
const swap = (p: BareGame) => p.all('swap-roles')[0]?.match(/aria-label="([^"]*)"/)?.[1];

for (const [attackers, says] of [[0, 'Let the orange team attack'], [1, 'Let the blue team attack']] as const) test(`the Swap button says: ${says}`, async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy', attackers });
  assert.equal(swap(p), says);
});

test('someone who watches can pick no goal, nor swap', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy' });
  Object.defineProperty(game, 'spectating', { value: true });
  game.render();
  assert.ok(p.all('data-goal="').every((b) => b.includes('disabled')));
  assert.equal(swap(p), undefined);
  game.seating.setGoal({ kind: 'tug' });
  assert.equal(game.seating.goal.kind, 'convoy');
});

test('the goal is announced to screen readers, the usual one too', async () => {
  const { p, game } = await twoTeams(), news = () => MELEE_SCREENS.menuNews(game as never).goal;
  assert.equal(news(), 'Goal: Last team.');
  game.seating.setGoal({ kind: 'convoy', attackers: 1 });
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
  game.seating.setGoal({ kind: 'convoy', attackers: 1 });
  game.seating.setGoal({ kind: 'last' });
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual(again.seating.goal, { kind: 'last', attackers: 1 });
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
  assert.deepEqual([role(p, 0), role(p, 1)], ['Attacks', 'Defends']);
});

test('the teams can swap who attacks the convoy', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy' });
  game.seating.setGoal({ attackers: 1 });
  p.assertSays('menu', 'Blue team brings 5 transports through. Orange team wins by stopping 3.');
  assert.deepEqual([role(p, 0), role(p, 1)], ['Defends', 'Attacks']);
});

test('the menu says what each team does in a tow job', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tow' });
  p.assertSays('menu', 'Orange team has to save 2 falling wrecks. Blue team wins if 2 burn up.');
  assert.deepEqual([role(p, 0), role(p, 1)], ['Attacks', 'Defends']);
});

test('the menu says it the other way round once the teams of a tow job swap', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tow', attackers: 1 });
  p.assertSays('menu', 'Blue team has to save 2 falling wrecks. Orange team wins if 2 burn up.');
  assert.deepEqual([role(p, 0), role(p, 1)], ['Defends', 'Attacks']);
});

test('no team attacks in a tug of war', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'tug' });
  assert.deepEqual([role(p, 0), role(p, 1)], [undefined, undefined]);
});

test('the goal is remembered for the next visit', async () => {
  const { p, game } = await twoTeams();
  game.seating.setGoal({ kind: 'convoy', attackers: 1 });
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual([again.seating.sides, again.seating.goal], ['teams', { kind: 'convoy', attackers: 1 }]);
});

for (const [what, sent] of Object.entries({ 'an unknown kind': { kind: 'mad', attackers: 0 }, 'a third team': { kind: 'tug', attackers: 2 }, 'no team': { kind: 'convoy' }, nothing: null })) {
  test(`a goal with ${what} is none`, () => {
    assert.equal(checkGoal(sent), null);
    assert.equal(parseLocalChoices(JSON.stringify({ goal: sent })).goal, undefined);
  });
}

// ---------------------------------------------------------------- the fight and its end

async function flown(goal: Partial<GoalChoice>) {
  const { p, game } = await twoTeams();
  game.seating.setGoal(goal);
  game.startMatch({ seed: 5 });
  for (const s of game.world!.ships) s.invuln = 9999;
  return { p, game, w: game.world! };
}
function toTheEnd({ p, game }: { p: BareGame; game: MatchFlow }) { p.tickUntil(() => game.state === 'over', 600); }

test('a fight for the last team flying has neither a wreck nor a convoy', async () => {
  const { w } = await flown({ kind: 'last' });
  assert.deepEqual([w.hulks.length, w.convoys.length], [0, 0]);
});

test('the score stands over the fight', async () => {
  const { game } = await flown({ kind: 'tug' });
  assert.equal(game.clockText.split('\n')[0], 'First to 2: blue 0, orange 0');
});

/** What the clock says to do about a convoy that blue attacks, with people in these seats (0 and 2 are blue, 1 is orange). */
async function toldTo(...people: number[]) {
  const { game } = await flown({ kind: 'convoy' });
  game.playersHere = () => people;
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
  w.hulks[0].by = w.ships[0].id;
  assert.ok(game.clockText.endsWith('Tow it into your gate'));
  w.hulks[0].by = w.ships[2].id;
  assert.ok(game.clockText.endsWith('Your side tows it: cover them'));
});

test('the goal of a melee is gone once another fight begins', async () => {
  const { game } = await flown({ kind: 'tug' });
  game.showMenu();
  game.setMode('duel');
  game.startMatch();
  assert.equal(game.melee.goal, null);
});

for (const attackers of [0, 1]) for (const [saved, says] of [[true, '2 wrecks saved, 1 burned up'], [false, '2 wrecks burned up, 1 saved']] as const) test(`the result says how a tow job ended, side ${attackers} attacking: ${says}`, async () => {
  const f = await flown({ kind: 'tow', attackers }), defenders = 1 - attackers;
  burn(f.w);
  towIn(f.w, defenders);
  if (saved) towIn(f.w, defenders); else burn(f.w);
  toTheEnd(f);
  assert.equal(f.w.winner, saved ? defenders : attackers);
  f.p.assertSays('over', says);
});

test('the result says that the wrecks won it', async () => {
  const f = await flown({ kind: 'tug' });
  f.w.towed = [1, 0];
  towIn(f.w, 0);
  toTheEnd(f);
  f.p.assertSays('over', '2 wrecks towed in, against 1');
});

for (const [side, result] of [[0, '3 of 5 transports stopped'], [1, '3 of 5 transports got away']] as const) test(`the result says: ${result}`, async () => {
  const f = await flown({ kind: 'convoy' }), [c] = f.w.convoys;
  if (side === 0) c.caught = 3; else c.away = 3;
  toTheEnd(f);
  f.p.assertSays('over', result);
  assert.equal(f.w.winner, side);
});

test('the result counts the ships left where the goal decided nothing', async () => {
  const f = await flown({ kind: 'tug' });
  for (const s of f.w.ships) if (s.side === 1) { (f.w.fleets as unknown as unknown[][])[s.player].length = 1; s.arriving = 0; s.crew = 0; s.alive = false; }
  toTheEnd(f);
  f.p.assertSays('over', 'left');
  f.p.assertNeverSays('over', 'towed in');
});

test('a rematch is about the same thing', async () => {
  const f = await flown({ kind: 'convoy', attackers: 1 });
  f.w.convoys[0].caught = 3;
  toTheEnd(f);
  f.game.startMatch();
  assert.notEqual(f.game.world, f.w);
  assert.equal(f.game.world!.convoys[0].side, 0);
});

test('a melee of everyone for themselves after a convoy has none', async () => {
  const { game } = await flown({ kind: 'convoy' });
  game.showMenu();
  game.seating.setSides('free');
  game.startMatch();
  assert.deepEqual([game.world!.convoys.length, game.melee.goal], [0, null]);
});

// ---------------------------------------------------------------- online

const all = (r: Room) => r.all((g) => g);
/** A room of three, where the host has picked two teams. */
async function online(): Promise<Room> {
  globalThis.localStorage = { getItem: () => null, setItem() {} } as unknown as Storage; // (none was here before)
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.settle();
  return r;
}
const goals = (r: Room) => all(r).map((g) => g.seating.goal);

test('online everyone sees the goal that the host picked', async () => {
  const r = await online();
  r.host.seating.setGoal({ kind: 'convoy', attackers: 1 });
  r.settle();
  assert.deepEqual(goals(r), all(r).map(() => ({ kind: 'convoy', attackers: 1 })));
});

test('online a guest may pick the goal', async () => {
  const r = await online();
  all(r)[1].seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(goals(r), all(r).map(() => TUG));
});

test('online another goal takes back who was ready', async () => {
  const r = await online();
  all(r)[1].online!.setReady();
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(r.host.seating.crowd.map((p) => !!p.ready), r.host.seating.crowd.map(() => false));
});

for (const kind of ['tug', 'convoy', 'tow'] as const) test(`online every page flies the same ${kind} fight`, async () => {
  const r = await online();
  r.host.seating.setGoal({ kind });
  r.settle();
  for (const g of all(r)) g.online!.setReady();
  r.settle();
  const worlds = all(r).map((g) => g.world!);
  assert.deepEqual(worlds.map((w) => [w.hulks.length, w.convoys.length]), worlds.map(() => (kind === 'convoy' ? [0, 1] : [1, 0])));
  assert.equal(new Set(worlds.map(hashWorld)).size, 1);
});

test('online a guest who picks the convoy again keeps who the host had attack it', async () => {
  const r = await online();
  r.host.seating.setGoal({ kind: 'convoy', attackers: 1 });
  r.host.seating.setGoal({ kind: 'last' });
  r.settle();
  r.guest.seating.setGoal({ kind: 'convoy' });
  r.settle();
  assert.deepEqual(goals(r), all(r).map(() => ({ kind: 'convoy', attackers: 1 })));
});

test('online everyone sees the host go back to the last team flying', async () => {
  const r = await online();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  r.host.seating.setGoal({ kind: 'last' });
  r.settle();
  assert.deepEqual(goals(r).map((g) => g.kind), all(r).map(() => 'last'));
});

test('online a ready that crosses a change of the goal doesn\'t count', async () => {
  const r = await online();
  r.host.seating.setGoal({ kind: 'tug' });
  r.guest.online!.setReady();
  r.settle();
  assert.equal(!!r.host.seating.crowd[1].ready, false);
});

test('online the goal that is picked already takes nobody\'s ready back', async () => {
  const r = await online();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  r.guest.online!.setReady();
  r.settle();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
});

test('online another goal is no rematch', async () => {
  const r = await online();
  for (const g of all(r)) g.online!.setReady();
  r.settle();
  for (const g of all(r)) for (const s of g.world!.ships) if (s.side === 1) { (g.world!.fleets as unknown as unknown[][])[s.player].length = 1; s.crew = 0; s.alive = false; }
  for (let i = 0; i < 1000 && all(r).some((g) => g.state !== 'over'); i++) r.run(1);
  assert.equal(r.host.online!.sameAgain, true);
  r.host.seating.goal = TUG;
  assert.equal(r.host.online!.sameAgain, false);
});

for (const [field, tweak] of Object.entries({ goals: { tug: { wrecks: 1 }, tow: { wrecks: 5 } }, tugs: { mass: 20 }, convoys: { speed: 90 } })) test(`online a guest plays with the host's tweaks if they are only to the ${field}`, async () => {
  const r = await room({ host: { 'config/missions.json': { [field]: tweak } } });
  r.settleTo(() => r.guest.online!.settled, 'the guest has the tweaks');
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(r.guest.config.missions[field as 'goals'], r.host.config.missions[field as 'goals']);
  assert.notDeepEqual(r.guest.config.missions[field as 'goals'], shipped.missions[field as 'goals']);
  assert.deepEqual([r.guest.fightTweaked, r.host.fightTweaked], ['yes', 'yes']);
});

test('online a guest has their own goals back after a host who had tweaked them', async () => {
  const r = await room({ host: { 'config/missions.json': { tugs: { mass: 20 } } }, guest: { 'config/missions.json': { tugs: { mass: 77 } } } });
  r.settleTo(() => r.guest.online!.settled, 'the guest has the tweaks');
  assert.equal(r.guest.config.missions.tugs.mass, 20);
  r.guest.leaveOnline();
  assert.equal(r.guest.config.missions.tugs.mass, 77);
});

test('tweaked goals count in a fight', async () => {
  const { game } = await openGame({ tweaks: { 'config/missions.json': { tugs: { mass: 20 } } } });
  game.setMode('melee');
  game.seating.setSides('teams');
  game.seating.setGoal({ kind: 'tug' });
  game.startMatch({ seed: 5 });
  assert.equal(game.world!.tug!.spec.mass, 20);
});

test('online a view with a goal that makes no sense changes nothing', async () => {
  const r = await online(), view = r.host.online!.view();
  r.guest.online!.receive({ ...view, you: 1, goal: { kind: 'mad', attackers: 0 } } as never);
  assert.equal(r.guest.seating.goal.kind, 'last');
});

test('online a start with a goal that makes no sense is refused', async () => {
  const r = await online();
  for (const g of all(r)) g.online!.setReady();
  r.settle();
  const start = r.host.online!.start!;
  assert.ok(checkStart(r.guest, { type: 'start', ...start } as never));
  assert.equal(checkStart(r.guest, { type: 'start', ...start, goal: { kind: 'mad', attackers: 0 } } as never), null);
});
