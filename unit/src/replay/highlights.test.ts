// Which moments of a fight are worth seeing again, and what is said of them (src/replay/highlights.ts).
// How they are played before the result: integration/match/highlights.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, duel, hold, put, run, seated, still } from '../sim/arena.ts';
import { aboutToCrash } from './replay.set-up.ts';
import { near } from '../../support/helpers.ts';
import { radians } from '../../../src/maths/angles.ts';
import {
  FightLog,
  highlightsOf,
  type FightLoss,
  type FightStory,
  type HighlightKind,
} from '../../../src/replay/highlights.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { damage } from '../../../src/sim/encounters/damage.ts';
import type { Part, Ship } from '../../../src/sim/world/entities.ts';
import { together } from '../../../src/sim/world/turns.ts';
import type { GameConfig, HighlightsConfig, Input, NonNegative, Slot } from '../../../src/config/types.ts';
import { OURS, type Side, THEIRS } from '../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

const TALON = byId('talon_interceptor').name,
  BASTION = byId('bastion_carrier').name;
/** Steps in this many seconds. */
const steps = (seconds: number) => Math.round(seconds / duel('talon_interceptor', 'bastion_carrier').w.dt);

/** Lines that tell what they were filled in with. */
const LINES: HighlightsConfig['lines'] = {
  trade: ['{ship} and {other}'],
  streak: ['{ship} got {count}'],
  close: ['{ship} with {crew}'],
  final: ['{ship} ended it'],
  snipe: ['{killer} got {ship} from {distance}'],
  mismatch: ['{ship} gave {dealt} and took {taken} from {killer}'],
};
const rules = (changes: Partial<HighlightsConfig> = {}): GameConfig => ({
  ...config,
  jokes: { topSpeedFraction: 0.5, centralBody: ['{ship} hit {body}'], asteroid: ['{ship} hit a rock'] },
  highlights: {
    most: 5,
    secondsBefore: 2,
    secondsAfter: 2,
    tradeSeconds: 1,
    streak: 3,
    closeCrewShare: 0.15,
    snipeDistance: 800,
    mismatch: { takenShare: 0.8, dealtShare: 0.1 },
    lines: LINES,
    ...changes,
  },
});

let id = 100;
/** Who shot a ship down, and from how far. */
const killedBy = (ship: string, distance = 200, id = 1) => ({ id, ship, distance });
/** A ship of this side is lost `at` seconds into the fight. Unless told otherwise, it was shot down from close by and had hit back. */
const loss = (ship: string, side: Side, at: number, change: Partial<FightLoss> = {}): FightLoss => ({
  ship,
  side,
  seat: shipNumber(side),
  id: id++,
  step: steps(at),
  maxSpeed: 100,
  body: 'Terra',
  crash: null,
  crewMax: 20,
  taken: 20,
  dealt: 15,
  killer: killedBy('Hero'),
  ...change,
});
const crash = (ship: string, side: Side, at: number): FightLoss =>
  loss(ship, side, at, { crash: { what: 'centralBody', speed: 90 }, killer: null });
/** Two ships destroy each other, the second this many seconds after the first. */
function trade(a: string, b: string, at: number, apart: number): FightLoss[] {
  const [first, second] = [loss(a, OURS, at), loss(b, THEIRS, at + apart)];
  return [
    { ...first, killer: killedBy(b, 200, second.id) },
    { ...second, killer: killedBy(a, 200, first.id) },
  ];
}

/** A fight of 60 seconds with these losses, still far from its end, so that nothing is said of how it ended. */
const fight = (...losses: FightLoss[]): FightStory => ({
  losses,
  steps: steps(60),
  world: duel('talon_interceptor', 'bastion_carrier').w,
});
const moments = (story: FightStory, cfg = rules()) => highlightsOf(story, cfg).flatMap((c) => c.moments);
const kinds = (story: FightStory, cfg = rules()) => moments(story, cfg).map((m) => m.kind);
const lines = (story: FightStory, cfg = rules()) => moments(story, cfg).map((m) => m.line);

/** Player 1's side wins at 59 s of a fight of 60: what is then to be told of it. */
function wonNow(w: Fight, log: FightLog): FightStory {
  log.look(steps(59));
  w.winner = OURS;
  return { losses: log.losses, steps: steps(60), world: w };
}

/** Player 1's Talon has just won with this share of its crew, by shooting down player 2's Bastion Carrier at 59 seconds of 60. */
function won(
  crewShare: number,
  { before = [], set = () => {} }: { before?: FightLoss[]; set?: (w: Fight) => void } = {},
): FightStory {
  const { w, s, t } = duel('talon_interceptor', 'bastion_carrier'),
    log = new FightLog(w);
  s.crew = Math.max(1, Math.round(crewShare * s.crewMax));
  w.damageShip(t, 999, { from: s });
  const story = wonNow(w, log);
  story.losses[0].dealt = 30; // (or it would be a one-sided loss)
  set(w);
  return { ...story, losses: [...before, ...story.losses] };
}

test('a fight in which ships were only shot down has no highlights', () => {
  assert.deepEqual(kinds(fight(loss('A', OURS, 10), loss('B', THEIRS, 20))), []);
});

test('the last blow alone is no highlight', () => {
  assert.deepEqual(kinds(won(0.6, { before: [loss('A', THEIRS, 10)] })), []);
});

test('a ship that flew itself to death is a highlight, with its joke', () => {
  const story = fight(crash('A', OURS, 10));
  assert.deepEqual(kinds(story), ['crash']);
  assert.deepEqual(lines(story), ['A hit Terra']);
});

/** A fight in which the central body turns into another as soon as a ship is lost. */
function quickToChange() {
  const quick = {
    ...config,
    asteroids: { ...config.asteroids, count: [0, 0] as [number, number] },
    centralBody: { ...config.centralBody, change: { ...config.centralBody.change, delaySeconds: 0 as NonNegative } },
  };
  const ship = byId('talon_interceptor'),
    w = new Fight(quick, seated([ship, ship], { reserves: [[ship], [ship]] }), { seed: 1, bodyChanges: true });
  return { w, s: w.ships[0], log: new FightLog(w) };
}

/** Steps the fight, logging each step, until this ship is lost. */
function watchUntilLost(w: Fight, s: Ship, log: FightLog) {
  for (let i = 1; s.alive && i < 60; i++) {
    w.step();
    log.look(i);
  }
}

test('a joke names the body that the ship hit, even if that turns into another at once', () => {
  const { w, s, log } = quickToChange(),
    { name } = w.theme.centralBody;
  aboutToCrash(w, s, s.cfg.maxSpeed);
  watchUntilLost(w, s, log);
  assert.notEqual(w.theme.centralBody.name, name);
  assert.deepEqual(lines(fight(...log.losses)), [`${TALON} hit ${name}`]);
});

test('a highlight starts some seconds before the loss and ends some after it', () => {
  const [
    {
      start,
      end,
      moments: [{ at }],
    },
  ] = highlightsOf(fight(crash('A', OURS, 10)), rules());
  assert.deepEqual([start, at, end], [steps(8), steps(10), steps(12)]);
});

test('a highlight stays within the fight', () => {
  const [first, last] = highlightsOf(fight(crash('A', OURS, 1), crash('B', OURS, 59.5)), rules());
  assert.equal(first.start, 0);
  assert.equal(last.end, steps(60));
});

test('two ships that destroy each other within a second are a double loss', () => {
  const story = fight(...trade('A', 'B', 10, 0.5));
  assert.deepEqual(kinds(story), ['trade']);
  assert.deepEqual(lines(story), ['A and B']);
});

test('two ships that destroy each other further apart are no double loss', () => {
  assert.deepEqual(kinds(fight(...trade('A', 'B', 10, 1.5))), []);
});

test('two ships that others destroyed within a second are no double loss', () => {
  assert.deepEqual(kinds(fight(loss('A', OURS, 10), loss('B', THEIRS, 10.5))), []);
});

test('a ship lost to one that another destroys a moment later is no double loss', () => {
  const first = loss('A', OURS, 10),
    second = loss('B', THEIRS, 10.5);
  assert.deepEqual(kinds(fight({ ...first, killer: killedBy('B', 200, second.id) }, second)), []);
});

test('a long shot at the same kind of ship tells the two apart', () => {
  assert.deepEqual(lines(fight(loss('Hero', OURS, 10, { killer: killedBy('Hero', 1000) }))), [
    'Hero got other Hero from 1000',
  ]);
});

test('two of the same ship are told apart', () => {
  assert.deepEqual(lines(fight(...trade('A', 'A', 10, 0.5))), ['A and the other A']);
});

test('a ship that destroys three enemies is on a roll, which is told of the last of them', () => {
  const story = fight(...[10, 20, 30].map((at) => loss('B', THEIRS, at)));
  assert.deepEqual(kinds(story), ['streak']);
  assert.deepEqual(lines(story), ['Hero got 3']);
  assert.equal(moments(story)[0].at, steps(30));
});

test('a ship that destroys two enemies is not on a roll', () => {
  assert.deepEqual(kinds(fight(...[10, 20].map((at) => loss('B', THEIRS, at)))), []);
});

test('three enemies that different ships destroyed put nobody on a roll', () => {
  assert.deepEqual(
    kinds(fight(...[10, 20, 30].map((at) => loss('B', THEIRS, at, { killer: killedBy('Hero', 200, at) })))),
    [],
  );
});

test('a ship destroyed from far away is a long shot', () => {
  const story = fight(loss('A', OURS, 10, { killer: killedBy('Hero', 1234.5) }));
  assert.deepEqual(kinds(story), ['snipe']);
  assert.deepEqual(lines(story), ['Hero got A from 1235']);
});

test('a ship that took a lot and gave next to nothing back is a one-sided loss', () => {
  const story = fight(loss('A', OURS, 10, { taken: 18, dealt: 1 }));
  assert.deepEqual(kinds(story), ['mismatch']);
  assert.deepEqual(lines(story), ['A gave 1 and took 18 from Hero']);
});

test('a ship that enemies took little from is no one-sided loss', () => {
  assert.deepEqual(kinds(fight(loss('A', OURS, 10, { taken: 10, dealt: 0 }))), []);
});

test('a win with next to no crew is a close call', () => {
  const story = won(0.1);
  assert.deepEqual(kinds(story), ['close']);
  assert.deepEqual(lines(story), [`${TALON} with ${story.world.ships[0].crew}`]);
});

test('a win with much of the crew left is no close call', () => {
  assert.deepEqual(kinds(won(0.6)), []);
});

test('a win by the last ship of a side with next to no crew is a close call', () => {
  const partner = byId('talon_interceptor'),
    w = new Fight(still, seated([partner, partner, byId('bastion_carrier')], { sides: [OURS, OURS, THEIRS] }), {
      seed: 2,
    }),
    [first, last, enemy] = w.ships,
    log = new FightLog(w);
  last.crew = 1;
  for (const s of [first, enemy]) w.damageShip(s, 999);
  assert.deepEqual(lines(wonNow(w, log)), [`${TALON} with 1`]);
});

test('a win with more ships to come is no close call', () => {
  assert.deepEqual(
    kinds(
      won(0.1, {
        set: (w) => {
          w.fleets[0] = [w.ships[0].cfg, w.ships[0].cfg];
        },
      }),
    ),
    [],
  );
});

/** This ship has sent its boarding pods out, each with 10 of its crew. */
function boardersOut(w: Fight, s: Ship, t: Ship) {
  hold(w, 0.5, [{ secondary: true }], s, t);
  const out = w.drones.filter((d) => d.owner === s && d.ab.crewFromShip);
  assert.ok(out.length > 0);
  for (const d of out) d.crew = 10;
}

test('the crew that is out in boarding pods counts for a close call, as it does on the result', () => {
  const { w, s, t } = duel('bastion_carrier', 'talon_interceptor'),
    log = new FightLog(w);
  boardersOut(w, s, t);
  s.crew = 1;
  w.damageShip(t, 999, { from: s });
  const story = wonNow(w, log);
  story.losses[0].dealt = 30;
  assert.deepEqual(kinds(story), []);
});

test('the last blow closes the highlights of a fight that has others', () => {
  const story = won(0.6, { before: [crash('A', OURS, 10)] });
  assert.deepEqual(kinds(story), ['crash', 'final']);
  assert.equal(lines(story)[1], `${BASTION} ended it`);
});

test('the last blow is the one that decided the fight, not the loss of a winner after it', () => {
  const story = won(0.6, { before: [crash('A', OURS, 10)] });
  assert.equal(
    lines({ ...story, losses: [...story.losses, loss('Partner', OURS, 59.5)] }).at(-1),
    `${BASTION} ended it`,
  );
});

test('a loss from long before the end was not the last blow', () => {
  const story = won(0.6, { before: [crash('A', OURS, 10)] });
  assert.deepEqual(kinds({ ...story, steps: steps(90) }), ['crash']);
});

test('a loss that is a highlight in two ways is told in the better one', () => {
  assert.deepEqual(kinds(fight(loss('A', OURS, 10, { taken: 20, dealt: 0, killer: killedBy('Hero', 2000) }))), [
    'snipe',
  ]);
});

test('of a close call and a long shot at the same moment, the close call is told', () => {
  const story = won(0.1);
  story.losses[0].killer!.distance = 900;
  assert.deepEqual(kinds(story), ['close']);
});

test('moments close together are played as one, each with its line as its ship is lost', () => {
  const story = fight(crash('A', OURS, 10), crash('B', THEIRS, 13)),
    clips = highlightsOf(story, rules());
  assert.equal(clips.length, 1);
  assert.deepEqual([clips[0].start, clips[0].end], [steps(8), steps(15)]);
  assert.deepEqual(
    clips[0].moments.map((m) => [m.at, m.seat, m.line]),
    [
      [steps(10), 0, 'A hit Terra'],
      [steps(13), 1, 'B hit Terra'],
    ],
  );
});

test('of two moments too close to read both, the better one is told', () => {
  assert.deepEqual(lines(fight(...trade('A', 'B', 10, 0.5), crash('C', OURS, 11))), ['C hit Terra']);
});

test('with too many, crashes are kept before others', () => {
  assert.deepEqual(
    kinds(fight(...trade('A', 'B', 5, 0.5), crash('C', OURS, 20), crash('D', OURS, 30)), rules({ most: 2 })),
    ['crash', 'crash'],
  );
});

test('highlights come in the order of the fight, whichever are the best', () => {
  assert.deepEqual(kinds(fight(...trade('A', 'B', 5, 0.5), crash('C', OURS, 20))), ['trade', 'crash']);
});

test('a mod can do without any', () => {
  assert.deepEqual(kinds(fight(crash('A', OURS, 10)), rules({ most: 0 })), []);
});

test('no crash is told with the line of another while there are others', () => {
  const four = [10, 20, 30, 40].map((at) => crash('A', OURS, at)),
    centralBody = ['one', 'two', 'three', 'four'];
  assert.deepEqual(
    lines(fight(...four), { ...rules(), jokes: { ...rules().jokes, centralBody } }).toSorted(),
    centralBody.toSorted(),
  );
});

/** What is said of a one-sided loss in this line. */
const oneSided = (line: string, change: Partial<FightLoss>): string[] =>
  lines(fight(loss('A', OURS, 10, { dealt: 0, ...change })), rules({ lines: { ...LINES, mismatch: [line] } }));

test('a name with "The" of its own is not told with two', () => {
  assert.deepEqual(oneSided('Stop the {killer}. The {killer} got {ship}.', { killer: killedBy('The Kraken') }), [
    'Stop the Kraken. The Kraken got A.',
  ]);
});

test('a name keeps its "The" where the line has none', () => {
  assert.deepEqual(oneSided('{killer} got {ship}.', { killer: killedBy('The Kraken') }), ['The Kraken got A.']);
});

test('a ship lost to its double is told with one "the", also if its name has one', () => {
  assert.deepEqual(oneSided('The {ship} lost.', { ship: 'The Thing', killer: killedBy('The Thing') }), [
    'The other Thing lost.',
  ]);
});

test("a word that a line can't have stays as it is", () => {
  assert.deepEqual(oneSided('{nothing} and {constructor}', {}), ['{nothing} and {constructor}']);
});

test('a line about a one-sided loss tells the crew as lost, not as what the ship brought', () => {
  assert.deepEqual(
    config.highlights.lines.mismatch.filter((l) => l.includes('brought')),
    [],
  );
});

/** A fight for each kind of highlight that has lines of its own. */
const STORIES: Record<Exclude<HighlightKind, 'crash'>, () => FightStory> = {
  trade: () => fight(...trade('A', 'B', 10, 0.5)),
  streak: () => fight(...[10, 20, 30].map((at) => loss('B', THEIRS, at))),
  close: () => won(0.1),
  snipe: () => fight(loss('A', OURS, 10, { killer: killedBy('Hero', 2000) })),
  mismatch: () => fight(loss('A', OURS, 10, { dealt: 0 })),
  final: () => won(0.6, { before: [crash('A', OURS, 10)] }),
};
for (const [kind, story] of Object.entries(STORIES) as [keyof typeof STORIES, () => FightStory][]) {
  for (const line of config.highlights.lines[kind]) {
    test(`all its words are filled in: ${line}`, () => {
      const said = lines(story(), rules({ lines: { ...LINES, [kind]: [line] } })).at(-1)!;
      assert.ok(said && !/[{}]/.test(said), said);
    });
  }
}

/** Steps with both ships held where they are, until this is so or for so many steps. `keys` may depend on the step. */
function holdUntil(
  w: Fight,
  done: () => boolean,
  most: number,
  keys: Partial<Input>[] | ((step: number) => Partial<Input>[]),
  ...pinned: Ship[]
) {
  for (let i = 0; i < most && !done(); i++) hold(w, w.dt, typeof keys === 'function' ? keys(i) : keys, ...pinned);
}

/** A Talon and a Bastion Carrier next to each other, and the log of their fight. */
function logged() {
  const d = duel('talon_interceptor', 'bastion_carrier');
  return { ...d, log: new FightLog(d.w) };
}

test('a lost ship is noted once', () => {
  const { w, t, log } = logged();
  log.look(1);
  assert.equal(log.losses.length, 0);
  w.damageShip(t, 999);
  log.look(2);
  log.look(3);
  assert.deepEqual(
    log.losses.map((l) => [l.id, l.step]),
    [[t.id, 2]],
  );
});

test('a ship that the host of an online match still had alive was not lost', () => {
  const { w, t, log } = logged(),
    alive = structuredClone(saveWorld(w));
  w.damageShip(t, 999);
  log.look(2);
  loadWorld(w, alive);
  log.look(3);
  assert.equal(log.losses.length, 0);
});

test('a ship that the host of an online match lost in another way is noted as the host has it', () => {
  const { w, s, t, log } = logged();
  w.damageShip(t, 999, { from: s });
  log.look(2);
  t.crashedInto = { what: 'asteroid', speed: 400 };
  log.look(3);
  assert.deepEqual(log.losses[0].crash, { what: 'asteroid', speed: 400 });
  assert.equal(log.losses[0].killer, null);
});

for (const [where, state] of [
  ['has not arrived', { onCall: 'called' }],
  ['flew out of the fight', { flewOff: true }],
] as const) {
  test(`a ship that ${where} is not lost`, () => {
    const { t, log } = logged();
    Object.assign(t, { alive: false, ...state });
    log.look(1);
    assert.equal(log.losses.length, 0);
  });
}

test("the shot that destroys a ship is its owner's, from where the owner is", () => {
  const { w, s, t, log } = logged();
  t.crew = 1;
  holdUntil(w, () => !t.alive, 300, [{ primary: true }], s, t);
  log.look(1);
  const [{ killer }] = log.losses;
  assert.equal(killer!.id, s.id);
  near(killer!.distance, 250, 5, 'the distance');
});

test('what ships cost each other is added up', () => {
  const { w, s, t, log } = logged();
  w.damageShip(s, 3, { from: t });
  w.damageShip(t, 5, { from: s });
  w.damageShip(t, 999, { from: s });
  log.look(1);
  assert.deepEqual([log.losses[0].dealt, log.losses[0].taken], [3, t.crewMax]);
});

/** A Bastion Carrier has just been corroded by a Hex Bloom, whose partner, a Talon, faces it from the other side. No shot is left. */
function corroded() {
  const w = new Fight(
      still,
      seated(['hex_bloom', 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [OURS, THEIRS, OURS] }),
      { seed: 2 },
    ),
    [bloom, t, talon] = w.ships,
    log = new FightLog(w);
  put(bloom, 0, 400, { angle: radians(0) });
  put(t, 250, 400);
  put(talon, 500, 400, { angle: radians(Math.PI) });
  holdUntil(w, () => t.dots.length > 0, 300, [{ primary: true }], bloom, t, talon);
  w.projectiles.length = 0; // (or one of them takes the last crew)
  return { w, bloom, t, talon, log };
}

test('corrosion is the doing of whoever left it, not of whoever hit the ship last', () => {
  const { w, bloom, t, talon, log } = corroded();
  w.damageShip(t, 1, { from: talon });
  t.crew = 1;
  hold(w, 3, [{}], bloom, t, talon);
  log.look(1);
  assert.equal(log.losses[0].killer?.id, bloom.id);
});

test('a plain shot that hits a corroded ship does not take over the corrosion', () => {
  const { w, bloom, t, talon, log } = corroded(),
    { crew } = t,
    { left } = t.dots[0];
  holdUntil(w, () => t.crew !== crew, 60, [{}, {}, { primary: true }], bloom, t, talon);
  assert.ok(t.crew < crew, 'the shot has hit');
  assert.equal(t.dots[0].left, left, 'it was not the corrosion');
  w.projectiles.length = 0;
  t.crew = 1;
  hold(w, 3, [{}], bloom, t, talon);
  log.look(1);
  assert.equal(log.losses[0].killer?.id, bloom.id);
});

test("a mine or a crash is nobody's doing, even after an enemy's hit", () => {
  const { w, s, t, log } = logged();
  w.damageShip(t, 1, { from: s });
  w.damageShip(t, 999);
  log.look(1);
  assert.equal(log.losses[0].killer, null);
});

/** Just short of the other ship, and flying into it. */
const rushAt = (s: Ship, t: Ship) => put(s, t.x - t.r - s.r - 20, t.y, { vx: 600 });

test('ships that ram each other to death have destroyed each other', () => {
  const { w, s, t, log } = logged();
  rushAt(s, t);
  s.crew = 1;
  Object.assign(t, { crew: 1, vx: -600 });
  run(w, 0.3);
  log.look(1);
  assert.deepEqual(
    log.losses.map((l) => l.killer?.id),
    [t.id, s.id],
  );
});

test('of two hits on one step, the kill is that of the one that took the last crew', () => {
  const { w, s, t, log } = logged();
  together(w, () => {
    w.damageShip(t, 999, { from: s });
    w.damageShip(t, 999);
  });
  log.look(1);
  assert.equal(log.losses[0].killer?.id, s.id);
});

test('a hit by a partner is no kill', () => {
  const w = new Fight(
      still,
      seated(['talon_interceptor', 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [OURS, THEIRS, OURS] }),
      { seed: 2 },
    ),
    log = new FightLog(w);
  w.damageShip(w.ships[2], 999, { at: { x: 0, y: 0 }, from: w.ships[0] });
  log.look(1);
  assert.equal(log.losses[0].killer, null);
});

test('what a lost ship had fired still counts for it', () => {
  const { w, s, t, log } = logged();
  w.damageShip(t, 999, { from: s });
  log.look(1);
  w.damageShip(s, 6, { from: t });
  log.look(2);
  assert.equal(log.losses[0].dealt, 6);
});

/** What each kind of weapon is fired with, and from how far away. */
const WEAPONS: [what: string, ship: string, slot: Slot, distance: number][] = [
  ['a beam', 'nova_ascendant', 'primary', 200],
  ['a held beam', 'concord_explorer', 'primary', 200],
  ['flak', 'bastion_carrier', 'primary', 250],
  ['a blast', 'chrome_raider', 'primary', 200],
  ['a storm', 'psion_arbiter', 'secondary', 300],
  ['a claw', 'scrap_krusha', 'secondary', 200],
  ['a disc', 'grid_lightjet', 'primary', 150],
  ['fighters', 'bastion_carrier', 'secondary', 300],
  ['swarmers', 'hive_kraken', 'secondary', 300],
  ['boarders', 'ravager_hulk', 'secondary', 300],
];
for (const [what, ship, slot, distance] of WEAPONS) {
  test(`a ship lost to ${what} is the kill of whose it is`, () => {
    const { w, s, t } = duel(ship, 'iron_swarm'),
      log = new FightLog(w);
    Object.assign(t, { x: s.x + distance, crew: 1 });
    // Held for most of each half second, and let go again.
    holdUntil(
      w,
      () => !t.alive,
      1200,
      (i) => [{ [slot]: i % 60 < 50 }],
      s,
      t,
    );
    log.look(1);
    assert.equal(log.losses[0]?.killer?.id, s.id);
  });
}

test('a ship lost to a ramming buff is the kill of whose it is', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'talon_interceptor'),
    log = new FightLog(w);
  run(w, 0.2, [{ secondary: true }]);
  rushAt(s, t);
  t.crew = 1;
  run(w, 0.3);
  log.look(1);
  assert.equal(log.losses[0]?.killer?.id, s.id);
});

test('a ship lost to a wall is the kill of whose it is', () => {
  const { w, s, t } = duel('grid_lightjet', 'iron_swarm'),
    log = new FightLog(w);
  t.y = s.y + 600;
  run(w, 1, [{ secondary: true, thrust: true }]);
  const [wall] = w.walls;
  put(t, wall.x + wall.dx / 2, wall.y + wall.dy / 2, { crew: 1 });
  run(w, 2 * w.dt);
  log.look(1);
  assert.equal(log.losses[0]?.killer?.id, s.id);
});

/** Makes this ship a flagship, and gives back its nose, which has 1 left to take. */
function noseOfAFlagship(t: Ship): Part {
  Object.assign(t, { cfg: { ...t.cfg, flagship: { crewPerPart: 999 } }, flagship: { lost: [] } });
  return { kind: 'part', name: 'nose', owner: t, alive: true, hp: 1, x: t.x, y: t.y, r: 10 } as unknown as Part;
}

test('what a part of a flagship costs it is the doing of whoever destroyed the part', () => {
  const { w, s, t, log } = logged();
  const part = noseOfAFlagship(t);
  damage(w, part, 5, { at: t, from: s });
  log.look(1);
  assert.equal(log.losses[0]?.killer?.id, s.id);
});

test('no line of a kind comes twice while there are others', () => {
  const three = fight(...[10, 20, 30].map((at) => loss('A', OURS, at, { killer: killedBy('Hero', 2000, at) })));
  assert.deepEqual(lines(three, rules({ lines: { ...LINES, snipe: ['1', '2', '3'] } })).toSorted(), ['1', '2', '3']);
});
