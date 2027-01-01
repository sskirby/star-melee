// Battles that are won by lasting (src/sim/hold-out.ts): ships that keep coming in through gates, the clock, and who has won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starters } from '../../../src/sim/sides.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, run, weightless, seated } from './arena.ts';
import { battle, beat, lastMoments, timeUp, heldOut, wayOutOpen } from './hold-out.set-up.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('ships come in through gates, each at its own time', () => {
  const w = battle({ arrivals: [0, 0, 3, 6] }),
    alive = () => w.ships.map((s) => s.alive);
  assert.deepEqual(alive(), [true, true, false, false]);
  assert.deepEqual(w.sidesLeft(), [0, 1], 'though none of theirs is there yet');
  const came = [0, 0];
  while (w.time < 9) {
    run(w, 0.1);
    [2, 3].forEach((i, k) => {
      if (w.ships[i].alive) came[k] ||= w.time;
    });
  }
  came.forEach((t, k) => assert.ok(Math.abs(t - [3, 6][k]) < 0.2, `${k}: ${t}`));
  assert.deepEqual(
    w.ships.slice(2).map((s) => [s.cfg.id, s.nth]),
    [
      [B.id, 0],
      [C.id, 1],
    ],
  );
});

test('beating one early brings none of the others early, and a ship that is left over takes its place', () => {
  const SIX = [0, 0, 0, 1, 1, 1],
    arrivals = [0, 0, 0, 0, 6, 12];
  for (const extra of [0, 1]) {
    const teamFleets = [[A, A, A], [A, B, C, A].slice(0, 3 + extra)],
      came: [number, number][] = [];
    const w = new World(weightless, seated(starters(teamFleets, SIX), { sides: SIX, arrivals }), {
      seed: 2,
      teamFleets,
      holdOut: { side: 0, seconds: 30 },
    });
    for (const s of w.ships) s.invuln = 999;
    run(w, 1);
    beat(w, 3);
    for (let there = 0; w.time < 20; ) {
      run(w, 0.1);
      const now = w.ships.filter((s) => s.side === 1 && s.alive).length;
      if (now > there) came.push([Math.round(w.time), now]);
      there = now;
    }
    assert.deepEqual(
      came,
      extra
        ? [
            [1 + weightless.match.gate.waitSeconds, 1],
            [6, 2],
            [12, 3],
          ]
        : [
            [6, 1],
            [12, 2],
          ],
    );
  }
});

test('until the time is up everybody is still fighting', () => {
  const w = lastMoments();
  assert.deepEqual([w.held, w.ships.map((s) => s.alive)], [false, [true, true, true, true]]);
});

test('once the time is up the enemies who are left fly off', () => {
  const w = timeUp();
  assert.deepEqual(
    [w.held, w.ships.map((s) => s.alive), w.ships.map((s) => !!s.left)],
    [true, [true, true, false, false], [false, false, true, true]],
  );
});

test('each enemy who flies off goes through a gate, which can be heard', () => {
  const w = timeUp();
  assert.equal(w.gates.length, 2, 'each through a gate that closes behind it');
  assert.deepEqual(
    w.drainEvents().flatMap((e) => (e.type === 'gate' ? [e.player] : [])),
    [2, 3],
  );
});

test('a battle that lasted until the time was up is won', () => {
  const w = heldOut();
  assert.deepEqual([w.over, w.winner], [true, 0]);
});

test("either side can be the one that has to last, with more ships of the other's still to come", () => {
  const w = new World(weightless, seated([A, A], { reserves: [[A], []] }), {
    seed: 2,
    holdOut: { side: 1, seconds: 2 },
  });
  for (const s of w.ships) s.invuln = 999;
  run(w, 2.1);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, true, 1]);
});

test('beating them all before that wins too, unless it goes on to the end', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd });
    run(w, 1);
    beat(w, 2, 3);
    end(w);
    assert.deepEqual([w.over, w.held], [!toTheEnd, false]);
    run(w, 10);
    assert.deepEqual([w.over, w.held, w.winner], [true, toTheEnd, 0]);
  }
});

test('nobody of the side that has lasted is lost in the last moments', () => {
  const w = battle();
  run(w, 10.1);
  assert.ok(w.held && !w.over);
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.winner, w.ships.slice(0, 2).map((s) => s.alive)], [0, [true, true]]);
});

test('a last ship that is lost in the very step the time runs out has not lasted', () => {
  const w = battle();
  while (w.time + w.dt < 10) w.step([]);
  assert.equal(w.held, false);
  beat(w, 0, 1);
  w.step([]);
  assert.ok(w.time >= 10);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
});

test('beating those who are there is not enough while more are to come', () => {
  const w = battle({ arrivals: [0, 0, 0, 8] });
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.equal(w.over, false);
});

test('whoever has to last loses with their last ship, however long the clock still runs', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ toTheEnd });
    run(w, 1);
    beat(w, 0, 1);
    run(w, 11 + w.game.match.endDelay);
    assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  }
});

test('a last ship that is lost with the last enemy is no win, though it had to go on to the end', () => {
  const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd: true });
  run(w, 1);
  beat(w, 0, 1, 2, 3);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, -1]);
});

test('with a way out to reach, the enemies stay when the time is up, and a gate opens', () => {
  const w = wayOutOpen();
  assert.deepEqual(
    w.ships.map((s) => s.alive),
    [true, true, true, true],
  );
  assert.deepEqual([w.gates.filter((g) => g.exit).length, w.endTimer], [1, null]);
});

test('whoever is beaten before the way out has lost, though they lasted', () => {
  const w = wayOutOpen();
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});
