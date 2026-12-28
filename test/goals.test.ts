// What two teams of a melee can fight about (src/goals.ts): the rules of a tug of war for several wrecks and of a convoy that
// one team attacks, the menu that offers them, how such a fight ends, and the same online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { byId, run, weightless } from './arena.ts';
import { readJson } from './helpers.ts';
import { room, browser, type Room } from './room.ts';
import { parseLocalChoices } from '../src/choices.ts';
import { loadConfig } from '../src/config.ts';
import { checkGoal, goalFight, goalText, type GoalChoice } from '../src/goals.ts';
import type { MatchFlow } from '../src/match-flow.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { teamSeats } from '../src/seats.ts';
import { damageTransport } from '../src/sim/convoy.ts';
import { damageShip } from '../src/sim/damage.ts';
import { goalOf } from '../src/sim/tug.ts';
import { World } from '../src/sim.ts';

const { campaign } = await loadConfig(readJson), A = byId('iron_swarm'), B = byId('chrome_raider');
const TUG: GoalChoice = { kind: 'tug', attackers: 0 }, CONVOY: GoalChoice = { kind: 'convoy', attackers: 0 };

/** Two teams, with two ships each, fight about this. Nobody is hurt, unless they are to be. */
function fight(goal: GoalChoice, sides = [0, 0, 1, 1]): World {
  const teamFleets = [[A, B], [B, A]], w = new World(weightless, teamSeats(teamFleets, sides), { seed: 2, teamFleets, ...goalFight(campaign, goal, sides) });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
/** The wreck goes through the gate of this side. */
function towIn(w: World, side: number): void {
  const [h] = w.hulks, g = goalOf(w, side)!;
  w.arena.place(h, g.x, g.y);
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

  test(`a team without ships loses the convoy, side ${attackers} attacking`, () => {
    for (const side of [0, 1]) {
      const w = fight({ kind: 'convoy', attackers });
      lose(w, side);
      end(w);
      assert.deepEqual([w.over, w.winner], [true, 1 - side]);
    }
  });
}

test('the defenders cannot be hurt any more once enough transports got away', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) letThrough(w);
  lose(w, 1);
  assert.deepEqual(w.ships.map((s) => s.alive), [false, false, true, true]);
});

test('a transport takes more, the more attackers there are', () => {
  const hp = (sides: number[]) => goalFight(campaign, CONVOY, sides).convoy!.spec.hp;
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

test('nothing stands over a fight that is decided', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) stopOne(w);
  assert.equal(goalText(w, 0, [0]), '');
});

// ---------------------------------------------------------------- the menu

/** Player 1 with a computer against another, in the menu for two teams. */
async function twoTeams(options: Parameters<typeof openGame>[0] = {}) {
  const p = await openGame(options), { game } = p;
  game.setMode('melee');
  game.setSides('teams');
  return { p, game };
}
const buttons = (p: BareGame) => p.all('data-goal="').map(words);
const role = (p: BareGame, side: number) => words(p.all(`data-side="${side}"`)[0]).match(/Attacks|Defends/)?.[0];

test('two teams have a goal to pick, and nobody else does', async () => {
  const { p, game } = await twoTeams();
  assert.deepEqual(buttons(p), ['Last team flying', 'Tug of war', 'Convoy']);
  for (const sides of ['free', 'pve'] as const) {
    game.setSides(sides);
    assert.deepEqual(buttons(p), [], sides);
  }
});

test('the last team flying wins until another goal is picked', async () => {
  const { p, game } = await twoTeams();
  assert.equal(game.hasGoal, false);
  p.assertSays('menu', 'The last team with ships left wins.');
});

test('the menu says how a tug of war is won', async () => {
  const { p, game } = await twoTeams();
  game.setGoal({ kind: 'tug' });
  p.assertSays('menu', 'The first team to bring in 2 wrecks wins');
});

test('the menu says which team attacks the convoy', async () => {
  const { p, game } = await twoTeams();
  game.setGoal({ kind: 'convoy' });
  p.assertSays('menu', 'Orange team brings 5 transports through. Blue team wins by stopping 3 of them.');
  assert.deepEqual([role(p, 0), role(p, 1)], ['Attacks', 'Defends']);
});

test('the teams can swap who attacks the convoy', async () => {
  const { p, game } = await twoTeams();
  game.setGoal({ kind: 'convoy' });
  game.setGoal({ attackers: 1 });
  assert.deepEqual([role(p, 0), role(p, 1)], ['Defends', 'Attacks']);
});

test('no team attacks without a convoy', async () => {
  const { p, game } = await twoTeams();
  game.setGoal({ kind: 'tug' });
  assert.deepEqual([role(p, 0), role(p, 1)], [undefined, undefined]);
});

test('the goal is remembered for the next visit', async () => {
  const { p, game } = await twoTeams();
  game.setGoal({ kind: 'convoy', attackers: 1 });
  const { game: again } = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual([again.sides, again.goal], ['teams', { kind: 'convoy', attackers: 1 }]);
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
  game.setGoal(goal);
  game.startMatch({ seed: 5 });
  for (const s of game.world!.ships) s.invuln = 9999;
  return { p, game, w: game.world! };
}
function toTheEnd({ p, game }: { p: BareGame; game: MatchFlow }) { for (let i = 0; i < 600 && game.state !== 'over'; i++) p.tick(1 / 60); assert.equal(game.state, 'over'); }

test('a fight for the last team flying has neither a wreck nor a convoy', async () => {
  const { w } = await flown({ kind: 'last' });
  assert.deepEqual([w.hulks.length, w.convoys.length], [0, 0]);
});

test('the score stands over the fight', async () => {
  const { game } = await flown({ kind: 'tug' });
  assert.equal(game.clockText.split('\n')[0], 'First to 2: blue 0, orange 0');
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
  game.setSides('free');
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
  r.host.setSides('teams');
  r.settle();
  return r;
}
const goals = (r: Room) => all(r).map((g) => g.goal);

test('online everyone sees the goal that the host picked', async () => {
  const r = await online();
  r.host.setGoal({ kind: 'convoy', attackers: 1 });
  r.settle();
  assert.deepEqual(goals(r), all(r).map(() => ({ kind: 'convoy', attackers: 1 })));
});

test('online a guest may pick the goal', async () => {
  const r = await online();
  all(r)[1].setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(goals(r), all(r).map(() => TUG));
});

test('online another goal takes back who was ready', async () => {
  const r = await online();
  all(r)[1].online!.setReady();
  r.settle();
  assert.equal(r.host.crowd[1].ready, true);
  r.host.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(r.host.crowd.map((p) => !!p.ready), r.host.crowd.map(() => false));
});

for (const kind of ['tug', 'convoy'] as const) test(`online every page flies the same ${kind} fight`, async () => {
  const r = await online();
  r.host.setGoal({ kind });
  r.settle();
  for (const g of all(r)) g.online!.setReady();
  r.settle();
  const worlds = all(r).map((g) => g.world!);
  assert.deepEqual(worlds.map((w) => [w.hulks.length, w.convoys.length]), worlds.map(() => (kind === 'tug' ? [1, 0] : [0, 1])));
  assert.equal(new Set(worlds.map(hashWorld)).size, 1);
});
