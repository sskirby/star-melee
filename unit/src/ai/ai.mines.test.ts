// How computer pilots deal with mines (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { radians } from '../../../src/maths/angles.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { Ability } from '../../../src/config/types.ts';
import type { MineConfig } from '../../../src/config/mission-types.ts';
import { byId } from '../sim/arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { field } from '../sim/hazards/mine.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.mines;
const GUN = byId('chrome_raider').primary;

/** What the pilot does about the rocks and mines in its way, with nothing else on its mind. */
function avoidance(pilot: AIPilot) {
  const sit = { danger: false } as Parameters<AIPilot['avoidAsteroids']>[0],
    steer = { heading: null, thrust: false } as Parameters<AIPilot['avoidAsteroids']>[1];
  const fires = pilot.avoidAsteroids(sit, steer);
  return { fires, danger: sit.danger, heading: steer.heading, thrust: steer.thrust };
}

test('a computer pilot with lasers that aim themselves waits until they reach a mine, whatever else is in range', () => {
  const w = field(1, { a: byId('nova_ascendant') }),
    [m] = w.mines,
    [me] = w.ships,
    { range } = ability(me.cfg, 'primary', 'beam');
  const fires = (away: number) => {
    w.arena.place(me, m.x - away, m.y);
    Object.assign(me, { vx: 200, vy: 0, angle: radians(0) });
    return avoidance(new AIPilot(w, me, 'hard')).fires;
  };
  assert.deepEqual([fires(range + m.r + 5), fires(range + m.r - 5)], [false, true]);
});

/** A Nova Ascendant, whose lasers aim themselves, flies at the first of these mines, this far away, with a shielded enemy this far to one side of it. */
function novaAtMine({ mines = 1, mineAt = 250, enemyAt = 1000 } = {}) {
  const w = field(mines, { a: byId('nova_ascendant') }),
    [m] = w.mines,
    [me, foe] = w.ships;
  w.arena.place(me, m.x - mineAt, m.y);
  w.arena.place(foe, me.x, me.y - enemyAt);
  Object.assign(me, { vx: 150, vy: 0, angle: radians(0) });
  foe.shield = 5;
  return { w, me };
}

test('a computer pilot whose lasers reach only the mine ahead shoots it', () => {
  const { w, me } = novaAtMine();
  const { fires, thrust } = avoidance(new AIPilot(w, me, 'hard'));
  assert.deepEqual({ fires, thrust }, { fires: true, thrust: false });
});

test('a computer pilot whose lasers would go for a ship in range flies round a mine', () => {
  const { w, me } = novaAtMine({ enemyAt: 200 });
  const { fires, thrust } = avoidance(new AIPilot(w, me, 'hard'));
  assert.deepEqual({ fires, thrust }, { fires: false, thrust: true });
});

test("a computer pilot whose lasers would go for a ship in range flies round a mine that they don't reach yet", () => {
  const { w, me } = novaAtMine({ mineAt: 400, enemyAt: 200 });
  const { fires, thrust } = avoidance(new AIPilot(w, me, 'hard'));
  assert.deepEqual({ fires, thrust }, { fires: false, thrust: true });
});

test('a computer pilot whose lasers would go for another mine flies round the one ahead', () => {
  const { w, me } = novaAtMine({ mines: 2 });
  w.arena.place(w.mines[1], me.x, me.y + 140);
  const { fires, thrust } = avoidance(new AIPilot(w, me, 'hard'));
  assert.deepEqual({ fires, thrust }, { fires: false, thrust: true });
});

for (const [what, away, fires] of [
  ['leaves a mine alone that would catch it in its blast', -5, false],
  ["shoots a mine whose blast doesn't reach it", 5, true],
] as const) {
  test(`a computer pilot whose lasers aim themselves ${what}`, () => {
    const w = field(1, { a: byId('nova_ascendant') }),
      [m] = w.mines,
      [me] = w.ships;
    w.arena.place(me, m.x - (spec.blast + me.r + away), m.y);
    assert.equal(new AIPilot(w, me, 'hard').think().primary, fires);
  });
}

/** One mine with a trigger of 70, our ship flying to the right with a hard pilot, and the enemy far off. */
function oneMine() {
  const w = field(1, { change: { trigger: 70 as MineConfig['trigger'] } }),
    [m] = w.mines,
    [me, foe] = w.ships,
    pilot = new AIPilot(w, me, 'hard');
  w.arena.place(foe, m.x + 1500, m.y + 800);
  Object.assign(me, { vx: 200, vy: 0 });
  return { w, m, me, pilot };
}

/**
 * What the pilot does about the mine from this far off it (x, y), flying to the right at `vx` with its nose on the mine, with
 * this gun (if any).
 */
function steersRound([x, y]: [number, number], { vx = 200, gun }: { vx?: number; gun?: Ability } = {}) {
  const { w, m, me, pilot } = oneMine();
  me.cfg = { ...me.cfg, primary: gun };
  Object.assign(me, { vx, vy: 0, angle: radians(Math.atan2(-y, -x)) });
  w.arena.place(me, m.x + x, m.y + y);
  const { fires, thrust, heading } = avoidance(pilot);
  return { up: Math.sin(heading!) > 0, fires, thrust };
}

test('a computer pilot flies round a mine dead ahead', () => {
  const { w, m, me, pilot } = oneMine();
  w.arena.place(me, m.x - 200, m.y);
  assert.equal(avoidance(pilot).danger, true);
});

test('a computer pilot flies round a mine that it would pass just within its trigger', () => {
  const { w, m, me, pilot } = oneMine();
  w.arena.place(me, m.x - 200, m.y + 70 + me.r - 5);
  assert.equal(avoidance(pilot).danger, true);
});

test('a computer pilot flies on past a mine whose trigger it stays clear of', () => {
  const { w, m, me, pilot } = oneMine();
  w.arena.place(me, m.x - 200, m.y + 70 + me.r + 20);
  assert.equal(avoidance(pilot).danger, false);
});

test('a computer pilot goes round a mine on the side it would pass it on already', () => {
  assert.deepEqual(steersRound([-200, 30]), { up: true, fires: false, thrust: true });
  assert.deepEqual(steersRound([-200, -30]), { up: false, fires: false, thrust: true });
});

test('a computer pilot with a gun shoots a mine in its way from outside the blast', () => {
  const { fires, thrust } = steersRound([-400, 0], { gun: GUN });
  assert.deepEqual({ fires, thrust }, { fires: true, thrust: false });
});

test('a computer pilot does not shoot a mine that is too near', () => {
  assert.equal(steersRound([-spec.blast, 0], { vx: 50, gun: GUN }).fires, false);
});
