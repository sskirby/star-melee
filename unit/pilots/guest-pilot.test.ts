// Pilots that others wrote (pilots/guest-pilot.ts): what they see, what they can do to their ship, and what they can't do to us.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { byId, config, oneBody, still } from '../src/sim/arena.ts';
import { GuestPilot, STEPS_PER_DECISION } from '../../pilots/guest-pilot.ts';
import { matchInfo, pilotView } from '../../pilots/pilot-view.ts';
import { Fight } from '../../src/sim/fight.ts';
import { normAngle, radians, turnIn } from '../../src/maths/angles.ts';

const duelOf = (ship = 'talon_interceptor') => new Fight(still, [byId(ship), byId(ship)], { seed: 7 });
const board = (code: string, world = duelOf()) => GuestPilot.board(world, 0, code, { seconds: 180 });
/** Fly a pilot against nobody for so many decisions. */
function fly(pilot: GuestPilot, world: Fight, decisions = 1) {
  for (let i = 0; i < decisions * STEPS_PER_DECISION; i++) world.step([pilot.update()]);
}
/** What the code logs at its first decision. */
async function logged(code: string): Promise<string[]> {
  const pilot = await board(code);
  pilot.update();
  const lines = pilot.log();
  assert.equal(pilot.faults.first, null);
  return lines;
}

test('a pilot finds nothing in its sandbox to get out with, and no clock', async () => {
  const names = [
    'process',
    'require',
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'setTimeout',
    'Worker',
    'window',
    'document',
    'performance',
    'Date',
    'Promise',
    'WebAssembly',
    'std',
    'os',
  ];
  const [found] = await logged(
    `function think() { log([${names.map((n) => `'${n}'`)}].filter((n) => n in globalThis)); }`,
  );
  assert.equal(found, '[]');
  assert.deepEqual(
    await logged('function think() { log(typeof (function () {}).constructor("return this")().process); }'),
    ['undefined'],
  );
});

for (const [what, code, why] of [
  ['loops for ever', 'function think() { while (true) {} }', /too long/],
  [
    'loops for ever and catches being stopped',
    'function think() { while (true) try { while (true) {} } catch {} finally { while (true) {} } }',
    /too long/,
  ],
  [
    'fills the memory',
    'function think() { const a = []; while (true) a.push("x".repeat(1e6) + a.length); }',
    /out of memory/,
  ],
  ['calls itself for ever', 'function think() { return think(); }', /overflow/],
  ['nests data too deeply', 'function think() { JSON.parse("[".repeat(3e4) + "]".repeat(3e4)); }', /stack overflow/],
  ['nests code too deeply', 'function think() { eval("(".repeat(3e4)); }', /stack overflow/],
  ['throws', 'function think() { throw new Error("oh no"); }', /oh no/],
  ['throws something that throws', 'function think() { throw { get message() { throw this; } }; }', /can't be shown/],
  [
    'throws something that never says what it is',
    'function think() { throw { get message() { while (true) {} } }; }',
    /too long/,
  ],
  [
    'answers with something that throws',
    'function think() { return { get turn() { throw new Error("gotcha"); } }; }',
    /gotcha/,
  ],
  [
    'breaks what the sandbox uses',
    'JSON.parse = JSON.stringify = null; String.prototype.slice = () => { throw 1; }; function think() { throw new Error("oh no"); }',
    /can't be shown/,
  ],
] as const)
  test(`a pilot that ${what} does nothing, and is asked again`, async () => {
    const world = duelOf(),
      pilot = await board(code, world);
    fly(pilot, world, 3);
    assert.equal(pilot.faults.count, 3);
    assert.match(pilot.faults.first!, why);
    assert.deepEqual(pilot.update(), { left: false, right: false, thrust: false, primary: false, secondary: false });
  });

for (const [what, code, why] of [
  ['is no JavaScript', 'function think( {', /SyntaxError/],
  ['throws no error but a text', 'throw "my reason"; function think() {}', /at 0.0 s: my reason/],
  ['has a think that is async', 'async function think() {}', /no function called think.*async/],
  ['exports its think', 'export function think() {}', /`export` doesn't work here/],
  ['has no think', 'function thinks() {}', /no function called think/],
  ['fails as it loads', 'nothing.at.all; function think() {}', /nothing/],
  ['never finishes loading', 'while (true) {} function think() {}', /too long/],
  [
    'fails in start',
    'function start() { throw new Error("not ready"); } function think() { return { thrust: true }; }',
    /not ready/,
  ],
  ['is too long', `// ${'x'.repeat(1_000_000)}\nfunction think() {}`, /longer than/],
] as const)
  test(`code that ${what} flies nothing, and says why`, async () => {
    const pilot = await board(code);
    const { thrust } = pilot.update();
    assert.deepEqual([pilot.faults.count, pilot.faults.grounded, thrust], [1, true, false]);
    assert.match(pilot.faults.first!, why);
  });

test('a pilot gets no more than 32 MB', async () => {
  // In blocks of 1 MB, so that few loops are needed: it is the memory that has to stop it.
  const lines = await logged(
    'function think() { const a = []; try { while (true) a.push("x".repeat(1e6) + a.length); } catch { log(a.length); } }',
  );
  assert.ok(Number(lines[0]) > 10 && Number(lines[0]) < 32, lines[0]);
});

test('each decision has its own limit of work, and a failed one drops the orders of the last', async () => {
  // Each takes over half of what one may.
  const world = duelOf(),
    pilot = await board(
      'let n = 0; function think() { for (let i = 0; i < 7e4; i++); if (++n === 9) throw 1; return { thrust: true, turn: 3 }; }',
      world,
    );
  fly(pilot, world, 8);
  const { thrust } = pilot.update();
  assert.deepEqual([pilot.faults.count, thrust], [1, false]);
});

test("what a pilot logs or throws is cut to size and can't draw on the terminal, whatever it did to the sandbox", async () => {
  const evil =
    'String.prototype.slice = () => "\\x1b[2J" + "y".repeat(1e6); String.prototype.trim = String.prototype.slice; Array.prototype.toJSON = () => 5;';
  const pilot = await board(`${evil} function think() { log("x\\u202e"); throw new Error("\\x1b[H"); }`);
  pilot.update();
  const [line] = pilot.log();
  assert.ok(line.length <= 200 && pilot.faults.first!.length < 450);
  assert.doesNotMatch(line + pilot.faults.first!, /\p{C}/u);
});

test('a line that a pilot logs is cut to 200 characters', async () => {
  const [line] = await logged('function think() { log("z".repeat(500)); }');
  assert.equal(line.length, 200);
});

test("what a pilot logs that isn't text is written as JSON", async () => {
  assert.deepEqual(await logged('function think() { log({ a: [1] }, undefined, "b"); }'), ['{"a":[1]} undefined b']);
});

test('a ship that turns faster than usual still stops where its pilot said', async () => {
  const world = duelOf(),
    pilot = await board('let n = 0; function think() { return n++ ? {} : { turn: 0.3 }; }', world),
    [ship] = world.ships;
  ship.boost = { what: { name: 'Overdrive', weight: 1, color: '#ffffff', turnMultiplier: 1.5 }, t: 60, duration: 60 };
  const before = ship.angle;
  fly(pilot, world, 2);
  assert.ok(
    Math.abs(normAngle(ship.angle - before) - 0.3) <= turnIn(ship.cfg.turnRate, world.dt) * 0.75 + 1e-9,
    `turned ${ship.angle - before}`,
  );
});

test('a pilot that ran over a limit once goes on with what it knew', async () => {
  const world = duelOf(),
    pilot = await board(
      'let n = 0; function think() { if (n++ === 1) while (true) {} return { thrust: n === 3 }; }',
      world,
    );
  fly(pilot, world, 2);
  assert.equal(pilot.faults.count, 1);
  assert.equal(pilot.update().thrust, true);
});

test('think and start can be written as constants too', async () => {
  assert.deepEqual(
    await logged(
      'let m; const start = (match) => { m = match; }; const think = () => { log(m.arena.width, m.stepsPerDecision); };',
    ),
    [`${still.arena.width} ${STEPS_PER_DECISION}`],
  );
});

for (const turn of [0.25, -0.1, 0.02])
  test(`a ship turns by the ${turn} that its pilot asks for`, async () => {
    const world = duelOf(),
      pilot = await board(`let n = 0; function think() { return n++ ? {} : { turn: ${turn} }; }`, world);
    const [ship] = world.ships,
      before = ship.angle,
      perStep = turnIn(ship.cfg.turnRate, world.dt);
    fly(pilot, world, 2);
    assert.ok(Math.abs(normAngle(ship.angle - before) - turn) <= perStep / 2 + 1e-9, `turned ${ship.angle - before}`);
  });

for (const [answer, left] of [
  ['{ turn: 1e9 }', true],
  ['{ turn: NaN }', false],
  ['{ turn: "left" }', false],
  ['{ turn: Infinity }', false],
  ['"turn"', false],
  ['null', false],
] as const)
  test(`a pilot that answers ${answer} ${left ? 'turns as far as it can' : "doesn't turn"}`, async () => {
    const pilot = await board(`function think() { return ${answer}; }`);
    const pressed = Array.from({ length: STEPS_PER_DECISION }, () => pilot.update().left);
    assert.ok(
      pressed.every((p) => p === left),
      answer,
    );
    assert.equal(pilot.faults.count, 0);
  });

test('Math.random gives a pilot the same numbers in every match, so that they tell nothing about this one', async () => {
  const drawn = await Promise.all(
    [
      [1, 0],
      [1, 1],
      [2, 0],
    ].map(async ([seed, seat]) => {
      const pilot = await GuestPilot.board(
        new Fight(still, [byId('iron_swarm'), byId('iron_swarm')], { seed }),
        seat,
        'function think() { log(Math.random(), Math.random()); }',
        { seconds: 180 },
      );
      pilot.update();
      return pilot.log()[0];
    }),
  );
  assert.match(drawn[0], /^0\.\d+ 0\.\d+$/);
  assert.equal(new Set(drawn).size, 1);
});

test('a pilot sees things at their copy nearest to its ship', () => {
  const world = duelOf(),
    [me, enemy] = world.ships;
  me.x = world.arena.width / 2 - 50;
  enemy.x = -world.arena.width / 2 + 50;
  enemy.y = me.y;
  const view = pilotView(world, 0);
  assert.equal(view.enemy!.x - view.me.x, 100);
});

test('a pilot sees a cloaked enemy only from close by, and a dead one not at all', () => {
  const world = duelOf(),
    [me, enemy] = world.ships;
  Object.assign(enemy, { cloak: 5, x: me.x + 600, y: me.y });
  assert.equal(pilotView(world, 0).enemy, null);
  enemy.x = me.x + 100;
  assert.equal(pilotView(world, 0).enemy!.cloak, 5);
  Object.assign(enemy, { cloak: 0, alive: false });
  assert.equal(pilotView(world, 0).enemy, null);
});

/** What the pilot of the first ship is told of a flare while it is in this phase. */
function seenOfFlare(world: Fight, phase: 'calm' | 'warning' | 'firing') {
  const flare = {
    id: 9,
    kind: 'hazard' as const,
    type: 'flare' as const,
    x: 0,
    y: 0,
    t: 3,
    duration: 3,
    angle: radians(1),
    front: 800,
    caught: [],
    color: '#ffffff',
    alive: true,
  };
  world.hazards = [{ ...flare, phase }];
  return pilotView(world, 0).hazards;
}

test('a pilot hears of a flare or a jet when it can be seen, and for how long it goes on', () => {
  const world = duelOf(),
    { solarFlares } = still.centralBody;
  assert.deepEqual(seenOfFlare(world, 'calm'), []);
  assert.deepEqual(seenOfFlare(world, 'warning'), [{ type: 'flare', phase: 'warning', angle: 1, front: 0, left: 3 }]);
  const [firing] = seenOfFlare(world, 'firing'),
    { reach } = matchInfo(world, 0, { stepsPerDecision: 12, seconds: 180 }).flares!;
  assert.deepEqual([firing.front, firing.left], [800, Math.round(((reach - 800) / solarFlares!.speed) * 1000) / 1000]);
});

/** When the pilot is told that a power-up can be taken, and until when, as it is this far in arriving. */
function timesOfPowerUp(world: Fight, presence: number) {
  world.powerUps = [
    {
      id: 9,
      kind: 'powerUp',
      what: still.powerUps.kinds[0],
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 9,
      t: 20,
      duration: 20,
      alive: true,
      presence,
    },
  ];
  const [seen] = pilotView(world, 0).powerUps;
  return [seen.arriving, seen.left];
}

test('a pilot sees a power-up arrive, and when it can be taken', () => {
  const world = duelOf(),
    { arrivalSeconds } = still.powerUps;
  assert.deepEqual(
    [0, 0.5, 1].map((presence) => timesOfPowerUp(world, presence)),
    [
      [arrivalSeconds, 20 + arrivalSeconds],
      [arrivalSeconds / 2, 20 + arrivalSeconds / 2],
      [0, 20],
    ],
  );
});

/** A world whose planet has a defense platform and mines. */
function defendedWorld(): Fight {
  const rules = oneBody(config),
    { centralBody: body } = rules;
  return new Fight(
    {
      ...rules,
      centralBody: {
        ...body,
        defensePlatforms: { ...body.defensePlatforms!, perPlanet: 1 },
        minefield: { ...body.minefield!, share: 1 },
      },
    },
    duelOf().ships.map((s) => s.cfg),
    { seed: 1 },
  );
}

for (const what of ['platforms', 'mines'] as const) {
  test(`a pilot is told of a planet's ${what}, and sees each of them`, () => {
    const world = defendedWorld();
    assert.ok(matchInfo(world, 0, { stepsPerDecision: 12, seconds: 180 })[what]);
    assert.deepEqual(
      pilotView(world, 0)[what].map((o) => o.hp),
      world[what].map((o) => o.hp),
    );
    assert.ok(world[what].length);
  });
}

/** Puts one of everything into the world, so that every list that a pilot is given has something in it. */
function fillWithOneOfEverything(world: Fight): void {
  const [me] = world.ships;
  world.spawnAsteroid({ x: 500, y: 500, vx: 0, vy: 0, r: 20 });
  Object.assign(world, {
    wells: [{ alive: true, owner: me, x: 0, y: 0, vx: 0, vy: 0, r: 1, GM: 1, radius: 1, t: 1 }],
    projectiles: [{ alive: true, owner: me, id: 1, x: 0, y: 0, vx: 0, vy: 0, r: 1, damage: 1, lifetime: 1, age: 0 }],
    drones: [
      { alive: true, owner: me, id: 1, type: 'leech', x: 0, y: 0, vx: 0, vy: 0, r: 1, crew: 1, life: 1, attached: me },
    ],
    zones: [{ alive: true, owner: me, look: 'storm', x: 0, y: 0, vx: 0, vy: 0, radius: 1, t: 1 }],
    walls: [{ alive: true, owner: me, x: 0, y: 0, dx: 1, dy: 1, t: 1 }],
    hazards: [{ alive: true, type: 'flare', phase: 'firing', t: 1, angle: radians(0), front: 0 }],
    platforms: [{ alive: true, x: 0, y: 0, vx: 0, vy: 0, r: 1, hp: 1, angle: radians(0), aim: 0 }],
    mines: [{ alive: true, x: 0, y: 0, vx: 0, vy: 0, r: 1, hp: 1, fuse: 0 }],
    powerUps: [{ alive: true, what: { name: 'Repair' }, presence: 1, x: 0, y: 0, vx: 0, vy: 0, r: 1, t: 1 }],
  });
}

/** The name of every field that the pilot of the first ship is given, of the match and of what it sees. */
function fieldsGiven(world: Fight): string[] {
  const names = new Set<string>();
  const collect = (v: unknown, empty: string): void => {
    if (Array.isArray(v)) {
      assert.ok(v.length, `${empty} is empty: put one in this test`);
      v.forEach((one) => collect(one, empty));
    } else if (v && typeof v === 'object')
      for (const [k, one] of Object.entries(v)) {
        names.add(k);
        collect(one, k);
      }
  };
  collect(pilotView(world, 0), 'view');
  world.ships[0].boost = { what: { name: 'Repair', weight: 1, color: '#ffffff' }, t: 1, duration: 1 };
  collect(pilotView(world, 0).me, 'me');
  for (const k of Object.keys(matchInfo(world, 0, { stepsPerDecision: 12, seconds: 180 }))) names.add(k);
  return [...names];
}

/** What is between the ticks of a line. Only that counts, or a word of the text would do. */
const codeIn = (markdown: string) =>
  markdown
    .split('\n')
    .flatMap((line) => line.split('`').filter((_, i) => i % 2))
    .join('\n');

test('the guide for pilots names every field they are given', async () => {
  const code = codeIn(await readFile(new URL('../../pilots/PILOTS.md', import.meta.url), 'utf8'));
  const world = duelOf();
  fillWithOneOfEverything(world);
  const missing = fieldsGiven(world).filter((n) => !new RegExp(`\\b${n}\\b`).test(code));
  assert.deepEqual(missing, []);
});

test('a pilot is told of a gamble by the name that it had when the first pilots were written', () => {
  const { ship } = matchInfo(duelOf('golden_longshot'), 0, { stepsPerDecision: 12, seconds: 180 });
  assert.equal(ship.secondary?.type, 'improbability');
});
