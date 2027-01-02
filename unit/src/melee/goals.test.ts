// What two teams of a melee can fight about (src/melee/goals.ts): a tug of war for several wrecks, a convoy that one team attacks, and a tow job that
// one team is there to stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, run, weightless, sendWorld, playOut } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { missionRules } from '../../../src/fight-setup/missions.ts';
import type { MissionTasks } from '../../../src/config/mission-types.ts';
import { goalFight, goalIntro, goalKinds, goalText, hasAttackers, type GoalChoice } from '../../../src/melee/goals.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { damageTransport } from '../../../src/sim/tasks/convoy.ts';
import { damageShip } from '../../../src/sim/ship/hull.ts';
import { goalOf } from '../../../src/sim/tasks/wreck.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { towIn, burn } from './goals.set-up.ts';
import { BLUE_TEAM, ORANGE_TEAM, otherSide, type Side } from '../../../src/sim/world/sides.ts';
const config = loadConfig(readJson),
  { missions, ships } = config,
  rules = missionRules(config),
  A = byId('iron_swarm'),
  B = byId('chrome_raider');
const TUG: GoalChoice = { kind: 'tug', attackers: BLUE_TEAM },
  CONVOY: GoalChoice = { kind: 'convoy', attackers: BLUE_TEAM },
  TOW: GoalChoice = { kind: 'tow', attackers: BLUE_TEAM };

/** Two teams, with two ships each, fight about this. Nobody is hurt, unless they are to be. */
function fight(goal: GoalChoice, sides = [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]): Fight {
  const teamFleets = [
      [A, B],
      [B, A],
    ],
    w = new Fight(weightless, teamSeats(teamFleets, sides), {
      seed: 2,
      teamFleets,
      ...goalFight(rules, ships, goal, sides),
    });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
/** The next transport comes, and is stopped... */
function stopOne(w: Fight): void {
  nextComes(w);
  damageTransport(w, w.transports[0], 1e6);
  run(w, 0.02);
}
/** ...or gets away. */
function letThrough(w: Fight): void {
  nextComes(w);
  w.transports[0].travelled = 1e6;
  run(w, 0.02);
}
function nextComes(w: Fight): void {
  w.convoys[0].t = 0;
  run(w, 0.02);
  assert.equal(w.transports.length, 1);
}
/** All ships of a side are lost. */
function lose(w: Fight, side: Side): void {
  for (const s of w.ships)
    if (s.side === side) {
      s.invuln = 0;
      damageShip(w, s, 999);
    }
}
/** The ship comes up behind the wreck, close enough to hook it. */
function reachesWreck(w: Fight, ship: Ship): void {
  const [wreck] = w.wrecks;
  w.arena.place(ship, wreck.x - 80, wreck.y);
  run(w, 0.02);
}

// ---------------------------------------------------------------- a tug of war for several wrecks

test('the first wreck that is towed in decides nothing, and the next one drifts there', () => {
  const w = fight(TUG),
    [first] = w.wrecks;
  towIn(w, ORANGE_TEAM);
  assert.deepEqual([w.decided, w.towed, w.wrecks.length], [false, [ORANGE_TEAM], 1]);
  assert.notEqual(w.wrecks[0].id, first.id);
});

test('a wreck for each team is no win for either', () => {
  const w = fight(TUG);
  towIn(w, BLUE_TEAM);
  towIn(w, ORANGE_TEAM);
  assert.equal(w.decided, false);
});

for (const side of [BLUE_TEAM, ORANGE_TEAM])
  test(`the second wreck wins the tug of war for side ${side}`, () => {
    const w = fight(TUG);
    towIn(w, otherSide(side));
    towIn(w, side);
    towIn(w, side);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  });

test('the ship that towed a wreck in turns as fast as ever again', () => {
  const w = fight(TUG),
    [a] = w.ships;
  reachesWreck(w, a);
  assert.ok(a.towing);
  towIn(w, BLUE_TEAM);
  assert.equal(a.towing, undefined);
});

test('the ship that tows a wreck through its gate turns as fast as ever again', () => {
  const w = fight(TUG),
    [a] = w.ships,
    [wreck] = w.wrecks,
    gate = goalOf(w, BLUE_TEAM)!;
  reachesWreck(w, a);
  assert.ok(a.towing);
  w.arena.place(wreck, gate.x, gate.y);
  w.arena.place(a, gate.x - 80, gate.y);
  run(w, 0.02);
  assert.deepEqual([w.towed, a.towing], [[BLUE_TEAM], undefined]);
});

for (const [who, both, winner] of [
  ['a team', false, 1],
  ['both teams', true, -1],
] as const)
  test(`${who} without ships can't win by a wreck that comes in at that very moment: the winner is ${winner}`, () => {
    const w = fight(TUG);
    towIn(w, BLUE_TEAM);
    lose(w, BLUE_TEAM);
    if (both) lose(w, ORANGE_TEAM);
    towIn(w, BLUE_TEAM);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, winner]);
  });

test('a team without ships loses the tug of war, though it is ahead', () => {
  const w = fight(TUG);
  towIn(w, BLUE_TEAM);
  lose(w, BLUE_TEAM);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, ORANGE_TEAM]);
});

// ---------------------------------------------------------------- a convoy between two teams

for (const attackers of [BLUE_TEAM, ORANGE_TEAM]) {
  test(`three stopped transports win for the attackers, side ${attackers}`, () => {
    const w = fight({ kind: 'convoy', attackers });
    for (let i = 0; i < 2; i++) {
      stopOne(w);
      letThrough(w);
    }
    assert.equal(w.decided, false);
    stopOne(w);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, attackers]);
  });

  test(`three transports that got away win for the defenders, against side ${attackers}`, () => {
    const w = fight({ kind: 'convoy', attackers });
    for (let i = 0; i < 2; i++) {
      letThrough(w);
      stopOne(w);
    }
    assert.equal(w.decided, false);
    letThrough(w);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, otherSide(attackers)]);
  });

  for (const side of [BLUE_TEAM, ORANGE_TEAM])
    test(`side ${side} without ships loses the convoy, side ${attackers} attacking`, () => {
      const w = fight({ kind: 'convoy', attackers });
      lose(w, side);
      playOut(w);
      assert.deepEqual([w.over, w.winner], [true, otherSide(side)]);
    });
}

test('attackers whose last ship is lost as they stop the third transport have lost', () => {
  const w = fight(CONVOY);
  stopOne(w);
  stopOne(w);
  nextComes(w);
  damageTransport(w, w.transports[0], 1e6);
  lose(w, BLUE_TEAM);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, ORANGE_TEAM]);
});

// ---------------------------------------------------------------- a tow job that the other team is there to stop

for (const attackers of [BLUE_TEAM, ORANGE_TEAM]) {
  test(`two saved wrecks win for the defenders, against side ${attackers}`, () => {
    const w = fight({ kind: 'tow', attackers });
    burn(w);
    towIn(w, otherSide(attackers));
    assert.equal(w.decided, false);
    towIn(w, otherSide(attackers));
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, otherSide(attackers)]);
  });

  test(`two wrecks that burn up win for the attackers, side ${attackers}`, () => {
    const w = fight({ kind: 'tow', attackers });
    burn(w);
    towIn(w, otherSide(attackers));
    assert.equal(w.decided, false);
    burn(w);
    playOut(w);
    assert.deepEqual([w.over, w.winner], [true, attackers]);
  });

  for (const side of [BLUE_TEAM, ORANGE_TEAM])
    test(`side ${side} without ships loses the tow job, side ${attackers} attacking`, () => {
      const w = fight({ kind: 'tow', attackers });
      lose(w, side);
      playOut(w);
      assert.deepEqual([w.over, w.winner], [true, otherSide(side)]);
    });
}

test('the next wreck falls once one has burned up', () => {
  const w = fight(TOW),
    [first] = w.wrecks;
  burn(w);
  assert.equal(w.wrecks.length, 1);
  assert.notEqual(w.wrecks[0].id, first.id);
});

for (const attackers of [BLUE_TEAM, ORANGE_TEAM])
  test(`the attackers, side ${attackers}, cannot be hurt any more once enough wrecks burned up`, () => {
    const w = fight({ kind: 'tow', attackers });
    burn(w);
    burn(w);
    lose(w, attackers);
    assert.deepEqual(
      w.ships.filter((s) => s.side === attackers).map((s) => s.alive),
      [true, true],
    );
  });

test('attackers whose last ship is lost as the second wreck burns up have lost', () => {
  const w = fight(TOW);
  burn(w);
  lose(w, BLUE_TEAM);
  burn(w);
  playOut(w);
  assert.deepEqual([w.over, w.winner], [true, ORANGE_TEAM]);
});

test('only the defenders have a gate to tow a wreck to', () => {
  const w = fight(TOW);
  const firstDefender = w.sides.indexOf(ORANGE_TEAM);
  assert.deepEqual(
    [BLUE_TEAM, ORANGE_TEAM].map((side) => goalOf(w, side)?.player),
    [undefined, firstDefender],
  );
});

test('an attacker does not hook the wreck', () => {
  const w = fight(TOW),
    [a] = w.ships;
  reachesWreck(w, a);
  assert.equal(a.towing, undefined);
});

/** A tow job of so many wrecks, of which so many are to burn up. */
const towJob = (wrecks: number, burned: number) => withTasks('tow', { towJob: { wrecks, burned } });
/** The rules, with these tasks for this mission. */
const withTasks = (id: string, tasks: MissionTasks) => ({
  ...rules,
  list: missions.list.map((m) => (m.id === id ? { ...m, tasks } : m)),
});

test('no more wrecks are to burn up than there are', () => {
  const { wins, burns } = goalFight(towJob(2, 9), ships, TOW, [BLUE_TEAM, ORANGE_TEAM]).tug!;
  assert.deepEqual([wins, burns], [1, 2]);
});

test('the menu can say it of a single wreck', () => {
  assert.equal(goalIntro(towJob(1, 1), TOW), 'Orange team has to save 1 falling wreck. Blue team wins if 1 burns up.');
});

// ---------------------------------------------------------------- tweaks, and what is saved

/** A convoy of so many transports, of which so many are to be stopped. */
const tweaked = (transports: number, stop: number) =>
  withTasks('convoy', { convoy: { transports, stop, hp: { one: 8, more: 8 } } });

test('no more transports are to be stopped than there are', () => {
  assert.equal(goalFight(tweaked(2, 9), ships, CONVOY, [BLUE_TEAM, ORANGE_TEAM]).convoy!.wins, 2);
  assert.ok(goalIntro(tweaked(2, 9), CONVOY).endsWith('by stopping 2.'));
});

test('one transport is no "transports"', () => {
  assert.ok(goalIntro(tweaked(1, 1), CONVOY).startsWith('Orange team brings 1 transport through.'));
});

test('the defenders cannot be hurt any more once enough transports got away', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) letThrough(w);
  lose(w, ORANGE_TEAM);
  assert.deepEqual(
    w.ships.map((s) => s.alive),
    [false, false, true, true],
  );
});

test('a mission can have a wreck of its own in place of the usual one', () => {
  const heavy = withTasks('tug', { tugOfWar: { wrecks: 1, wreck: { mass: 99 } } }),
    { spec } = goalFight(heavy, ships, TUG, [BLUE_TEAM, ORANGE_TEAM]).tug!;
  assert.deepEqual(spec, { ...missions.tugs, mass: 99 });
});

test('a mission can have transports of its own in place of the usual ones', () => {
  const fast = withTasks('convoy', {
      convoy: { transports: 1, stop: 1, hp: { one: 8, more: 8 }, transport: { speed: 300 } },
    }),
    { spec } = goalFight(fast, ships, CONVOY, [BLUE_TEAM, ORANGE_TEAM]).convoy!;
  assert.deepEqual(spec, { ...missions.convoys, speed: 300, hp: 8 });
});

const without = (id: string) => ({ list: missions.list.filter((m) => m.id !== id) });
/** This mission is only for everyone together from now on. */
const onlyPve = (id: string) => ({
  list: missions.list.map((m) => (m.id === id ? { ...m, playedBy: 'pve' as const } : m)),
});

test('two teams can pick the missions that are for them, after the last team', () => {
  assert.deepEqual(goalKinds(missions), ['last', 'tug', 'convoy', 'tow']);
});

for (const [name, left] of [
  ['is gone', without('tug')],
  ['is not for two teams', onlyPve('tug')],
] as const)
  test(`a mission that ${name} can't be picked by them`, () => {
    assert.deepEqual(goalKinds(left), ['last', 'convoy', 'tow']);
  });

test('a fight over a mission that is gone is about the last team flying', () => {
  assert.deepEqual(goalFight({ ...rules, ...without('tug') }, ships, TUG, [BLUE_TEAM, ORANGE_TEAM]), {});
});

test('a transport takes more, the more attackers there are', () => {
  const hp = (sides: Side[]) => goalFight(rules, ships, CONVOY, sides).convoy!.spec.hp;
  assert.deepEqual(
    [
      hp([BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]),
      hp([BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM]),
      hp([BLUE_TEAM, BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM]),
    ],
    [8, 16, 24],
  );
});

test('the wrecks towed in so far are part of a saved world', () => {
  const w = fight(TUG),
    copy = fight(TUG);
  towIn(w, ORANGE_TEAM);
  sendWorld(w, copy);
  assert.deepEqual([copy.towed, hashWorld(copy)], [[ORANGE_TEAM], hashWorld(w)]);
  copy.towed = [BLUE_TEAM];
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

for (const towed of [undefined, [7]])
  test(`a saved world with ${towed ? 'a wreck towed in by nobody' : 'no list of the wrecks towed in'} is refused`, () => {
    assert.throws(() => loadWorld(fight(TUG), { ...saveWorld(fight(TUG)), towed }), /wreck/);
  });

// ---------------------------------------------------------------- what stands over the fight

/** This ship has the wreck on its hook. */
const hasWreck = (w: Fight, ship: Ship) => {
  w.wrecks[0].by = ship.id;
};
/** What stands over it for these players, all on this side. */
const says = (w: Fight, own: Side | null, ...here: number[]) => goalText(w, own, here).split('\n');

test('the score of the tug of war stands over it', () => {
  const w = fight(TUG);
  towIn(w, ORANGE_TEAM);
  assert.deepEqual(says(w, BLUE_TEAM, 0), ['First to 2: blue 0, orange 1', 'Fly to the wreck to hook it']);
});

test('who has the wreck is said from where each player is', () => {
  const w = fight(TUG);
  hasWreck(w, w.ships[2]);
  const doing = (own: Side | null, ...here: number[]) => says(w, own, ...here)[1];
  assert.equal(doing(ORANGE_TEAM, 2), 'Tow it into your gate');
  assert.equal(doing(ORANGE_TEAM, 3), 'Your side tows it: cover them');
  assert.equal(doing(BLUE_TEAM, 0), 'They have the wreck: stop them');
  assert.equal(doing(null), 'Orange team has the wreck');
});

test('each team is told what to do about the convoy, and how it stands', () => {
  const w = fight(CONVOY);
  stopOne(w);
  letThrough(w);
  letThrough(w);
  assert.deepEqual(says(w, BLUE_TEAM, 0), ['Stop 3 transports', '1 stopped, 2 got away']);
  assert.equal(says(w, ORANGE_TEAM, 2)[0], 'Get 3 transports away');
  assert.equal(says(w, null)[0], '5 transports');
});

test('how the tow job stands is said over it', () => {
  const w = fight(TOW);
  towIn(w, ORANGE_TEAM);
  burn(w);
  assert.equal(says(w, BLUE_TEAM, 0)[0], '1 of 2 saved, 1 of 2 burned up');
});

for (const [who, own, free, towed] of [
  ['a defender', ORANGE_TEAM, 'Hook the wreck before it falls', 'Your side tows it: cover them'],
  ['an attacker', BLUE_TEAM, 'Keep them off the wreck', 'They have the wreck: stop them'],
  ['a watcher', null, 'The wreck is falling', 'Orange team has the wreck'],
] as const)
  test(`${who} is told what to do about a wreck that falls`, () => {
    const w = fight(TOW),
      before = says(w, own)[1];
    hasWreck(w, w.ships[2]);
    assert.deepEqual([before, says(w, own)[1]], [free, towed]);
  });

test('nothing stands over a fight that a team has no ships left for', () => {
  const w = fight(TUG);
  lose(w, ORANGE_TEAM);
  run(w, 0.05);
  assert.equal(goalText(w, BLUE_TEAM, [0]), '');
});

test('nothing stands over a fight that is decided', () => {
  const w = fight(CONVOY);
  for (let i = 0; i < 3; i++) stopOne(w);
  assert.equal(goalText(w, BLUE_TEAM, [0]), '');
});

for (const [kind, has] of [
  ['last', false],
  ['tug', false],
  ['convoy', true],
  ['tow', true],
] as const)
  test(`one team ${has ? 'attacks' : 'does the same as the other'} in: ${kind}`, () =>
    assert.equal(hasAttackers(missions, kind), has));

test('a note among the tasks of a tug of war makes nobody the attacker', () => {
  const tasks = { ...missions.list.find((m) => m.id === 'tug')!.tasks, _note: 'two wrecks' };
  assert.equal(hasAttackers({ list: [{ ...missions.list[0], id: 'tug', playedBy: 'teams', tasks }] }, 'tug'), false);
});
