// Which moments of a fight are worth seeing again, and what is said of them (src/highlights.ts).
// How they are played before the result: test/highlight-screens.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, duel, seated, still } from './arena.ts';
import { fightRoasts, highlightsOf, noteLosses, type FightLoss, type FightStory, type Highlight } from '../src/highlights.ts';
import { loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import type { GameConfig, HighlightsConfig } from '../src/types.ts';

/** Steps in this many seconds. */
const steps = (seconds: number) => Math.round(seconds / duel('talon_interceptor', 'bastion_carrier').w.dt);
/** Lines that tell what they were filled in with. */
const LINES: HighlightsConfig['lines'] = { trade: ['{ship} and {other}'], streak: ['{ship} saw {count}'], close: ['{ship} with {crew}'], final: ['{ship} ended it'] };
const rules = (changes: Partial<HighlightsConfig> = {}): GameConfig => ({
  ...config,
  roasts: { topSpeedFraction: 0.5, centralBody: ['{ship} hit {body}'], asteroid: ['{ship} hit a rock'] },
  highlights: { most: 5, secondsBefore: 2, secondsAfter: 1, tradeSeconds: 1, streak: 3, closeCrewShare: 0.15, lines: LINES, ...changes },
});

let id = 100;
/** A ship of this side is lost `at` seconds into the fight, shot down unless it `crashed`, with these left flying. */
const loss = (ship: string, side: number, at: number, { crashed = false, rival = undefined as number | undefined, survivors = [] as FightLoss['survivors'] } = {}): FightLoss => ({
  ship, side, seat: side, nth: 0, id: id++, step: steps(at), maxSpeed: 100, body: 'Terra', rival, survivors, crash: crashed ? { what: 'centralBody', speed: 90 } : undefined as never,
});
/** Two rivals are lost, the second this many seconds after the first. */
function trade(a: string, b: string, apart: number, crashed = false): [FightLoss, FightLoss] {
  const second = loss(b, 1, 10 + apart);
  return [loss(a, 0, 10, { crashed, rival: second.id }), second];
}
const flying = (ship: string, side: number) => ({ ship, side, id: id++ });

/** A fight of 60 seconds with these losses, still far from its end, so that nothing is said of how it ended. */
const fight = (...losses: FightLoss[]): FightStory => ({ losses, steps: steps(60), world: duel('talon_interceptor', 'bastion_carrier').w });
const kinds = (clips: Highlight[]) => clips.map((c) => c.kind);
const lines = (clips: Highlight[]) => clips.flatMap((c) => c.lines);

/** Player 1 has just won with this share of its crew, by shooting down player 2's ship. */
function won(crewShare: number, ...before: FightLoss[]): FightStory {
  const { w, s, t } = duel('talon_interceptor', 'bastion_carrier'), losses = [...before];
  s.crew = Math.max(1, Math.round(crewShare * s.crewMax));
  w.damageShip(t, 999);
  noteLosses(losses, w, steps(59));
  w.step([]);
  w.winner = 0;
  return { losses, steps: steps(60), world: w };
}

test('a fight in which ships were only shot down has no highlights', () => {
  assert.deepEqual(highlightsOf(fight(loss('A', 0, 10), loss('B', 1, 20)), rules()), []);
});

test('a ship that flew itself to death is a highlight, with its roast', () => {
  const [clip, ...more] = highlightsOf(fight(loss('A', 0, 10, { crashed: true })), rules());
  assert.equal(more.length, 0);
  assert.equal(clip.kind, 'crash');
  assert.deepEqual(clip.lines, ['A hit Terra']);
});

test('a highlight starts some seconds before the loss and ends some after it', () => {
  const [clip] = highlightsOf(fight(loss('A', 0, 10, { crashed: true })), rules());
  assert.deepEqual([clip.start, clip.at, clip.end], [steps(8), steps(10), steps(11)]);
});

test('a highlight stays within the fight', () => {
  const [first, last] = highlightsOf(fight(loss('A', 0, 1, { crashed: true }), loss('B', 0, 59.5, { crashed: true })), rules());
  assert.equal(first.start, 0);
  assert.equal(last.end, steps(60));
});

test('two enemies lost within a second have taken each other out', () => {
  const clips = highlightsOf(fight(...trade('A', 'B', 0.5)), rules());
  assert.deepEqual(kinds(clips), ['trade']);
  assert.deepEqual(lines(clips), ['A and B']);
});

test('two enemies lost further apart have not', () => {
  assert.deepEqual(highlightsOf(fight(...trade('A', 'B', 1.5)), rules()), []);
});

test('nor have two that were each fighting somebody else', () => {
  assert.deepEqual(highlightsOf(fight(loss('A', 0, 10), loss('B', 1, 10.5)), rules()), []);
});

test('two of the same ship are told apart', () => {
  assert.deepEqual(lines(highlightsOf(fight(...trade('A', 'A', 0.5)), rules())), ['A and the other A']);
});

test('a ship alone on its side that sees three enemies go is on a roll', () => {
  const hero = flying('Hero', 0), clips = highlightsOf(fight(...[10, 20, 30].map((at) => loss('B', 1, at, { rival: hero.id, survivors: [hero] }))), rules());
  assert.deepEqual(kinds(clips), ['streak']);
  assert.deepEqual(lines(clips), ['Hero saw 3']);
  assert.equal(clips[0].at, steps(30), 'it is the last of them');
});

test('two enemies are not enough for that', () => {
  const hero = flying('Hero', 0);
  assert.deepEqual(highlightsOf(fight(...[10, 20].map((at) => loss('B', 1, at, { rival: hero.id, survivors: [hero] }))), rules()), []);
});

test('a ship with a partner is not on a roll, as nobody knows whose hits they were', () => {
  const pair = [flying('Hero', 0), flying('Partner', 0)];
  assert.deepEqual(highlightsOf(fight(...[10, 20, 30].map((at) => loss('B', 1, at, { rival: pair[0].id, survivors: pair }))), rules()), []);
});

test('nor is one that others did the fighting for', () => {
  const far = flying('Far', 0);
  assert.deepEqual(highlightsOf(fight(...[10, 20, 30].map((at) => loss('B', 1, at, { rival: 1, survivors: [far] }))), rules()), []);
});

test('a win with next to no crew is a close call', () => {
  const story = won(0.1), clips = highlightsOf(story, rules());
  assert.deepEqual(kinds(clips), ['close']);
  assert.deepEqual(lines(clips), [`${byId('talon_interceptor').name} with ${story.world.ships[0].crew}`]);
});

test('a win with much of the crew left is not', () => {
  assert.deepEqual(highlightsOf(won(0.6), rules()), []);
});

test('the last blow closes the highlights of a fight that has others', () => {
  const clips = highlightsOf(won(0.6, loss('A', 0, 10, { crashed: true })), rules());
  assert.deepEqual(kinds(clips), ['crash', 'final']);
  assert.deepEqual(lines(clips), ['A hit Terra', `${byId('bastion_carrier').name} ended it`]);
});

test('moments that overlap are played as one, under the name of the better one', () => {
  const [clip, ...more] = highlightsOf(fight(...trade('A', 'B', 0.5, true)), rules());
  assert.equal(more.length, 0);
  assert.equal(clip.kind, 'crash');
  assert.deepEqual(clip.lines, ['A hit Terra', 'A and B']);
  assert.deepEqual([clip.start, clip.end], [steps(8), steps(11.5)]);
});

test('with too many, crashes are kept before others, and all stay in the order of the fight', () => {
  const clips = highlightsOf(fight(...trade('A', 'B', 0.5), loss('C', 0, 20, { crashed: true }), loss('D', 0, 30, { crashed: true })), rules({ most: 2 }));
  assert.deepEqual(lines(clips), ['C hit Terra', 'D hit Terra']);
});

test('a mod can do without any', () => {
  assert.deepEqual(highlightsOf(fight(loss('A', 0, 10, { crashed: true })), rules({ most: 0 })), []);
});

test('no roast is told twice in a fight while there are others', () => {
  const said = fightRoasts(fight(...[5, 15, 25, 35].map((at) => loss('A', 0, at, { crashed: true }))), { ...rules(), roasts: { ...rules().roasts, centralBody: ['one', 'two', 'three', 'four'] } });
  assert.deepEqual(said.toSorted(), ['four', 'one', 'three', 'two']);
});

test('every line that ships with the game has all its words filled in', () => {
  const hero = flying('Hero', 0), all = config.highlights.lines;
  for (const kind of ['trade', 'streak', 'close', 'final'] as const) {
    for (const line of all[kind]) {
      const cfg = rules({ lines: { ...LINES, [kind]: [line] } });
      const told = lines([
        ...highlightsOf(fight(...trade('A', 'B', 0.5)), cfg),
        ...highlightsOf(fight(...[10, 20, 30].map((at) => loss('B', 1, at, { rival: hero.id, survivors: [hero] }))), cfg),
        ...highlightsOf(won(0.1), cfg), ...highlightsOf(won(0.6, loss('A', 0, 10, { crashed: true })), cfg),
      ]).join(' ');
      assert.ok(!/[{}]/.test(told), told);
    }
  }
});

test('a lost ship is noted once, with who was left', () => {
  const { w, s, t } = duel('talon_interceptor', 'bastion_carrier'), losses: FightLoss[] = [];
  noteLosses(losses, w, 1);
  assert.equal(losses.length, 0);
  w.damageShip(t, 999);
  noteLosses(losses, w, 2);
  noteLosses(losses, w, 3);
  assert.deepEqual(losses.map((l) => [l.id, l.step, l.survivors.map((o) => o.id)]), [[t.id, 2, [s.id]]]);
});

test('a ship that the host of an online match still had alive was not lost', () => {
  const { w, t } = duel('talon_interceptor', 'bastion_carrier'), losses: FightLoss[] = [], alive = structuredClone(saveWorld(w));
  w.damageShip(t, 999);
  noteLosses(losses, w, 2);
  loadWorld(w, alive);
  noteLosses(losses, w, 3);
  assert.equal(losses.length, 0);
});

test('the rival of a lost ship is the enemy nearest to it, even one lost on the same step', () => {
  const w = new World(still, seated(['talon_interceptor', 'bastion_carrier', 'red_marlin', 'talon_interceptor'].map(byId), { sides: [0, 1, 1, 0] }), { seed: 2 }), losses: FightLoss[] = [];
  w.ships.forEach((s, i) => Object.assign(s, { x: [0, 300, 900, 50][i], y: 400 }));
  for (const i of [0, 1]) Object.assign(w.ships[i], { alive: false });
  noteLosses(losses, w, 1);
  assert.deepEqual(losses.map((l) => l.rival), [w.ships[1].id, w.ships[3].id]);
});
