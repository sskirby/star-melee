// What two teams of a melee can fight about (src/melee/goals.ts): a tug of war for several wrecks, a convoy that one team attacks, and a tow job that
// one team is there to stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, run, weightless } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { goalFight, goalIntro, goalText, type GoalChoice } from '../../../src/melee/goals.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { damageTransport } from '../../../src/sim/missions/convoy.ts';
import { damageShip } from '../../../src/sim/ship/hull.ts';
import { goalOf } from '../../../src/sim/missions/tug.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { towIn, burn } from './goals.set-up.ts';
const { missions } = loadConfig(readJson),
  A = byId('iron_swarm'),
  B = byId('chrome_raider');
const TUG: GoalChoice = { kind: 'tug', attackers: 0 },
  CONVOY: GoalChoice = { kind: 'convoy', attackers: 0 },
  TOW: GoalChoice = { kind: 'tow', attackers: 0 };

/** Two teams, with two ships each, fight about this. Nobody is hurt, unless they are to be. */
function fight(goal: GoalChoice, sides = [0, 0, 1, 1]): Fight {
  const teamFleets = [
      [A, B],
      [B, A],
    ],
    w = new Fight(weightless, teamSeats(teamFleets, sides), {
      seed: 2,
      teamFleets,
      ...goalFight(missions, goal, sides),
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
  w.transports[0].gone = 1e6;
  run(w, 0.02);
}
function nextComes(w: Fight): void {
  w.convoys[0].t = 0;
  run(w, 0.02);
  assert.equal(w.transports.length, 1);
}
/** All ships of a side are lost. */
function lose(w: Fight, side: number): void {
  for (const s of w.ships)
    if (s.side === side) {
      s.invuln = 0;
      damageShip(w, s, 999);
    }
}
const end = (w: Fight) => run(w, w.game.match.endDelay + 0.1);
/** The ship comes up behind the wreck, close enough to hook it. */
function reachesWreck(w: Fight, ship: Ship): void {
  const [wreck] = w.hulks;
  w.arena.place(ship, wreck.x - 80, wreck.y);
  run(w, 0.02);
}

// ---------------------------------------------------------------- a tug of war for several wrecks

test('the first wreck that is towed in decides nothing, and the next one drifts there', () => {
  const w = fight(TUG),
    [first] = w.hulks;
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

for (const side of [0, 1])
  test(`the second wreck wins the tug of war for side ${side}`, () => {
    const w = fight(TUG);
    towIn(w, 1 - side);
    towIn(w, side);
    towIn(w, side);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  });

test('the ship that towed a wreck in turns as fast as ever again', () => {
  const w = fight(TUG),
    [a] = w.ships;
  reachesWreck(w, a);
  assert.ok(a.towing);
  towIn(w, 0);
  assert.equal(a.towing, undefined);
});

test('the ship that tows a wreck through its gate turns as fast as ever again', () => {
  const w = fight(TUG),
    [a] = w.ships,
    [wreck] = w.hulks,
    gate = goalOf(w, 0)!;
  reachesWreck(w, a);
  assert.ok(a.towing);
  w.arena.place(wreck, gate.x, gate.y);
  w.arena.place(a, gate.x - 80, gate.y);
  run(w, 0.02);
  assert.deepEqual([w.towed, a.towing], [[0], undefined]);
});

for (const [who, both, winner] of [
  ['a team', false, 1],
  ['both teams', true, -1],
] as const)
  test(`${who} without ships can't win by a wreck that comes in at that very moment: the winner is ${winner}`, () => {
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
    for (let i = 0; i < 2; i++) {
      stopOne(w);
      letThrough(w);
    }
    assert.equal(w.held, false);
    stopOne(w);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, attackers]);
  });

  test(`three transports that got away win for the defenders, against side ${attackers}`, () => {
    const w = fight({ kind: 'convoy', attackers });
    for (let i = 0; i < 2; i++) {
      letThrough(w);
      stopOne(w);
    }
    assert.equal(w.held, false);
    letThrough(w);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1 - attackers]);
  });

  for (const side of [0, 1])
    test(`side ${side} without ships loses the convoy, side ${attackers} attacking`, () => {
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

  for (const side of [0, 1])
    test(`side ${side} without ships loses the tow job, side ${attackers} attacking`, () => {
      const w = fight({ kind: 'tow', attackers });
      lose(w, side);
      end(w);
      assert.deepEqual([w.over, w.winner], [true, 1 - side]);
    });
}

test('the next wreck falls once one has burned up', () => {
  const w = fight(TOW),
    [first] = w.hulks;
  burn(w);
  assert.equal(w.hulks.length, 1);
  assert.notEqual(w.hulks[0].id, first.id);
});

for (const attackers of [0, 1])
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
  lose(w, 0);
  burn(w);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

test('only the defenders have a gate to tow a wreck to', () => {
  const w = fight(TOW);
  const firstDefender = w.sides.indexOf(1);
  assert.deepEqual(
    [0, 1].map((side) => goalOf(w, side)?.player),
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
const towJob = (wrecks: number, burned: number) => ({
  ...missions,
  goals: { ...missions.goals, tow: { wrecks, burned } },
});

test('no more wrecks are to burn up than there are', () => {
  const { wins, burns } = goalFight(towJob(2, 9), TOW, [0, 1]).tug!;
  assert.deepEqual([wins, burns], [1, 2]);
});

test('the menu can say it of a single wreck', () => {
  assert.equal(goalIntro(towJob(1, 1), TOW), 'Orange team has to save 1 falling wreck. Blue team wins if 1 burns up.');
});

// ---------------------------------------------------------------- tweaks, and what is saved

/** A convoy of so many transports, of which so many are to be stopped. */
const tweaked = (transports: number, stop: number) => ({
  ...missions,
  goals: { ...missions.goals, convoy: { ...missions.goals.convoy, transports, stop } },
});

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
  assert.deepEqual(
    w.ships.map((s) => s.alive),
    [false, false, true, true],
  );
});

test('a transport takes more, the more attackers there are', () => {
  const hp = (sides: number[]) => goalFight(missions, CONVOY, sides).convoy!.spec.hp;
  assert.deepEqual([hp([0, 1, 1]), hp([0, 0, 1]), hp([0, 0, 0, 1])], [8, 16, 24]);
});

test('the wrecks towed in so far are part of a saved world', () => {
  const w = fight(TUG),
    copy = fight(TUG);
  towIn(w, 1);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual([copy.towed, hashWorld(copy)], [[1], hashWorld(w)]);
  copy.towed = [0];
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

for (const towed of [undefined, [7]])
  test(`a saved world with ${towed ? 'a wreck towed in by nobody' : 'no list of the wrecks towed in'} is refused`, () => {
    assert.throws(() => loadWorld(fight(TUG), { ...saveWorld(fight(TUG)), towed }), /wreck/);
  });

// ---------------------------------------------------------------- what stands over the fight

/** This ship has the wreck on its hook. */
const hasWreck = (w: Fight, ship: Ship) => {
  w.hulks[0].by = ship.id;
};
/** What stands over it for these players, all on this side. */
const says = (w: Fight, own: number | null, ...here: number[]) => goalText(w, own, here).split('\n');

test('the score of the tug of war stands over it', () => {
  const w = fight(TUG);
  towIn(w, 1);
  assert.deepEqual(says(w, 0, 0), ['First to 2: blue 0, orange 1', 'Fly to the wreck to hook it']);
});

test('who has the wreck is said from where each player is', () => {
  const w = fight(TUG);
  hasWreck(w, w.ships[2]);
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
] as const)
  test(`${who} is told what to do about a wreck that falls`, () => {
    const w = fight(TOW),
      before = says(w, own)[1];
    hasWreck(w, w.ships[2]);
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
