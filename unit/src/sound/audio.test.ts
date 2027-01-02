// Picking sounds for events (src/sound/audio.ts). What the synth makes of a recipe: unit/src/sound/synth.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../../../src/sound/audio.ts';
import { recipeLength } from '../../../src/sound/synth.ts';
import { fakeSound, hearSteps, openingGate, soundConfig } from './fakes/synth.ts';
import { near } from '../../support/helpers.ts';
import { byId, calm, config, duel, oneBody, run, weightless, withAbility, seated } from '../sim/arena.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { callWayOut } from '../../../src/sim/gates/way-out.ts';
import type { BeamAbility, Input, TeleportAbility } from '../../../src/config/types.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

for (const [what, event, shot, sound] of [
  ['a hit by nothing in particular', 'hit', undefined, 'thud'],
  ['a hit by a shot with no sound of its own', 'hit', { look: 'bolt', kinetic: false }, 'thud'],
  ['a kinetic hit', 'hit', { look: 'slug', kinetic: true }, 'clang'],
  ['a hit by a claw, which is kinetic too', 'hit', { look: 'claw', kinetic: true }, 'grab'],
  ['a hit by a beam', 'hit', { look: 'beam', kinetic: false }, 'sizzle'],
  ['an event that the list lacks', 'impact', { look: 'slug', kinetic: true }, undefined],
] as const)
  test(`${what} plays the most specific sound the events list has`, () => {
    const s = new Sound(
      soundConfig({
        enabled: false,
        events: { hit: 'thud', 'hit.kinetic': 'clang', 'hit.beam': 'sizzle', 'hit.claw': 'grab' },
      }),
    );
    assert.equal(s.weaponSound(event, shot), sound);
  });

/** A fight heard through a fake synth: `play` steps it, a frame at a time, with player 1's keys. */
function heard(a: string, b: string, aCfg = byId(a)) {
  const { w, s, t } = duel(a, b, { aCfg });
  const { sound, synth, clock } = fakeSound({ events: { charge: 'whine', spool: 'whine' }, sounds: { whine: {} } });
  w.onEvent = (ev, world) => sound.onEvent(ev, world);
  const play = (seconds: number, input: Partial<Input> = {}) =>
    hearSteps(w, sound, clock, Math.ceil(seconds / w.dt), [input]);
  return { w, s, t, sound, synth, clock, play };
}

test('a charge sound stops when the shot is let go, so quick taps never stack them', () => {
  const { s, synth, play } = heard('red_marlin', 'iron_swarm');
  for (let i = 0; i < 3; i++) {
    s.energy = s.cfg.energy.max;
    play(0.1, { primary: true });
    assert.equal(synth.sounding().length, 1, 'one while it charges');
    play(0.3);
    assert.equal(synth.sounding().length, 0, 'none once the shot is off');
  }
  assert.equal(synth.played.length, 3);
});

test('a charge held to the end plays its sound out', () => {
  const { s, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(3, { primary: true });
  play(0.1);
  assert.equal(synth.played.length, 1);
  assert.equal(synth.played[0].fadedAt, null);
});

/** A ship whose teleport is spooling up, and heard doing so. */
function spoolingUp() {
  const h = heard('chrome_raider', 'iron_swarm');
  h.s.energy = h.s.cfg.energy.max;
  h.play(0.05, { secondary: true });
  assert.equal(h.synth.sounding().length, 1);
  return h;
}

test('a teleport that comes off plays its spool-up out', () => {
  const h = spoolingUp();
  h.play(1);
  assert.equal(h.synth.played[0].fadedAt, null);
});

for (const [what, lose] of [
  [
    'a shutdown',
    (h: ReturnType<typeof heard>) => {
      h.s.spool = null;
    },
  ],
  ['the ship blowing up', (h: ReturnType<typeof heard>) => h.w.damageShip(h.s, 999)],
] as const)
  test(`the spool-up of a teleport that is lost to ${what} falls silent`, () => {
    const h = spoolingUp();
    lose(h);
    h.play(0.02);
    assert.equal(h.synth.sounding().length, 0);
  });

/** This fight, heard only as its gates open. */
function hearingGates(w: Fight) {
  const { sound, synth, clock } = fakeSound({ events: { 'gate.opening': 'whirl' }, sounds: { whirl: {} } });
  const play = (seconds: number) => hearSteps(w, sound, clock, Math.round(seconds / w.dt));
  return { sound, synth, play };
}

/** A fight of four, each with a ship to come, in which only gates are heard opening. `lose` has a player lose their ship. */
function gates(openSeconds = config.match.gate.openSeconds) {
  const { waitSeconds } = config.match.gate,
    rules = { ...weightless, match: { ...weightless.match, gate: { ...config.match.gate, openSeconds } } };
  const w = new Fight(
    rules,
    seated(['talon_interceptor', 'chrome_raider', 'talon_interceptor', 'chrome_raider'].map(byId), {
      reserves: [0, 1, 2, 3].map(() => [byId('red_marlin')]),
    }),
    { seed: 3 },
  );
  const { sound, synth, play } = hearingGates(w);
  const lose = (seat: number) => w.damageShip(w.ships[seat], 1000);
  return { w, sound, synth, play, lose, untilOpen: waitSeconds - openSeconds };
}

/** Two sides of two, with more ships to come and a way out that either may call. */
function fleetsWithAWayOut() {
  const sides = [OURS, OURS, THEIRS, THEIRS],
    [A, B] = [byId('talon_interceptor'), byId('chrome_raider')],
    teamFleets = [
      [A, B, B],
      [B, A],
    ];
  const w = new Fight(weightless, seated([A, B, B, A], { sides }), {
    seed: 3,
    teamFleets,
    wayOut: { away: 900, openSeconds: 1.5, radius: 60 },
  });
  return { w, ...hearingGates(w) };
}

test('a gate that goes back to closed as its side is leaving falls silent, while the way out is heard opening', () => {
  const { w, synth, play } = fleetsWithAWayOut(),
    { waitSeconds, openSeconds } = config.match.gate;
  for (const s of w.ships) s.invuln = s === w.ships[1] ? 0 : 99;
  w.damageShip(w.ships[1], 1000);
  play(waitSeconds - openSeconds / 2);
  assert.equal(synth.sounding().length, 1);
  assert.ok(callWayOut(w, OURS));
  play(0.2);
  assert.equal(w.gates.length, 2);
  assert.deepEqual(
    synth.played.map((p) => p.fadedAt !== null),
    [true, false],
  );
});

test('each gate is heard opening for as long as it takes, whatever other gates do', () => {
  const { w, synth, play, lose, untilOpen } = gates();
  lose(0);
  play(0.5);
  lose(1);
  play(untilOpen - 0.4);
  assert.equal(synth.sounding().length, 1);
  play(0.5);
  assert.equal(synth.sounding().length, 2);
  play(3);
  assert.deepEqual([w.ships[0].alive, w.ships[1].alive], [true, true]);
  assert.deepEqual(
    synth.played.map((p) => p.fadedAt),
    [null, null],
  );
  for (const p of synth.played) near(p.end - p.start, config.match.gate.openSeconds, 0.03, 'how long it is heard');
});

/** Two gates are heard opening: player 0's, and player 1's that began after it. */
function twoGates() {
  const h = gates();
  h.lose(0);
  h.play(0.3);
  h.lose(1);
  h.play(h.untilOpen + 0.2);
  assert.equal(h.synth.sounding().length, 2);
  return h;
}

/** The ship of the first gate comes at once. */
function firstShipComes({ w, play }: ReturnType<typeof gates>) {
  w.gates[0].t = w.dt / 2;
  play(0.05);
}

test('a gate falls silent if its ship comes early', () => {
  const h = twoGates();
  firstShipComes(h);
  assert.deepEqual(h.synth.sounding(), [h.synth.played[1]]);
});

test('a gate that goes back to closed once the fight is decided falls silent', () => {
  const h = twoGates(),
    { w, synth, play, lose } = h;
  firstShipComes(h);
  for (const seat of [0, 2, 3]) {
    // Lost for good, with no ship to follow.
    w.fleets[seat] = [w.ships[seat].cfg];
    w.ships[seat].arriving = 0;
    lose(seat);
  }
  play(0.05);
  assert.ok(w.endTimer !== null && w.gates.some((g) => g.player === shipNumber(1)), 'its gate goes back to closed');
  assert.equal(synth.sounding().length, 0);
});

for (const [what, cut] of [
  ['a stall online', ({ sound }: ReturnType<typeof gates>) => sound.reset()],
  [
    'a guess made afresh',
    ({ w, sound }: ReturnType<typeof gates>) => {
      const was = w.gates;
      w.gates = [];
      sound.update(w);
      w.gates = was;
    },
  ],
] as const)
  test(`a gate whose sound was cut short by ${what} is heard again for the time it has left`, () => {
    const h = gates();
    h.lose(0);
    h.play(h.untilOpen + 0.5);
    cut(h);
    assert.equal(h.synth.sounding().length, 0);
    h.play(0.05);
    const [again] = h.synth.sounding();
    assert.ok(again, 'heard again');
    near(again.end - again.start, config.match.gate.openSeconds - 0.5, 0.03, 'for');
  });

/** The three ships of a build-up: one whose beam charges, one that holds a charge, and one that spools up to teleport. */
type Builders = Fight['ships'];

interface BuildUp {
  what: string;
  /** The rules, if a hazard of a central body is what builds up. */
  game?: () => typeof weightless;
  /** What starts it, besides the keys. */
  arm?: (w: Fight) => void;
  /** The keys the ships hold. */
  pressing?: Partial<Input>[];
  /** How it goes on by a step, if not as the fight does. */
  step?: (w: Fight) => void;
  /** The seconds left until it is over. */
  left: (w: Fight, ships: Builders) => number | undefined;
}

/** A hazard of this central body that is a step from `phase`'s end. */
const hazardOf = (what: string, body: 'star' | 'blackHole', phase: 'calm' | 'warning'): BuildUp => ({
  what,
  game: () => oneBody({ ...calm, variety: config.variety }, body),
  arm: (w) => Object.assign(w.hazards[0], { t: w.dt / 2, phase }),
  left: (w) => w.hazards[0]?.t,
});

const BUILD_UPS: BuildUp[] = [
  { what: 'charge', pressing: [{ primary: true }], left: (_w, [beam]) => beam.charging?.t },
  {
    what: 'held charge',
    pressing: [{}, { primary: true }],
    left: (_w, [, shot]) => (shot.holdCharge ? shot.holdCharge.ab.holdCharge!.maxTime - shot.holdCharge.t : undefined),
  },
  { what: 'spool', pressing: [{}, {}, { secondary: true }], left: (_w, [, , teleport]) => teleport.spool?.t },
  hazardOf('flare', 'star', 'calm'),
  hazardOf('jets', 'blackHole', 'calm'),
  hazardOf('firing jets', 'blackHole', 'warning'),
  {
    what: 'gate',
    arm: (w) => {
      w.gates = [openingGate()];
    },
    // (Nobody has lost a ship: it only stands for one.)
    step: (w) => {
      w.gates[0].t -= w.dt;
    },
    left: (w) => w.gates[0]?.t,
  },
];

/** A fake sound that has something to play for all that builds up. */
const soundOfBuildUps = () =>
  fakeSound({
    events: Object.fromEntries(
      ['charge', 'spool', 'hazard.flare.warning', 'hazard.jets.warning', 'hazard.jets.firing', 'gate.opening'].map(
        (e) => [e, 'whine'],
      ),
    ),
    sounds: { whine: {} },
  });

/** What is heard until it is over (what builds up to something, and jets that fire), each heard for a moment already, and the seconds left. `play` shows the fight at `pace`. */
const buildUps = BUILD_UPS.map(({ what, game, arm, pressing = [], step, left }) => ({
  what,
  start() {
    const w = new Fight(game?.() ?? weightless, ['veiled_crescent', 'red_marlin', 'chrome_raider'].map(byId), {
      seed: 3,
    });
    for (const s of w.ships) s.energy = s.cfg.energy.max;
    const { sound, synth, clock } = soundOfBuildUps();
    w.onEvent = (ev, world) => sound.onEvent(ev, world);
    arm?.(w);
    const goOn = step ?? ((world: Fight) => world.step(pressing));
    const play = (steps: number, pace = 1) => {
      for (let i = 0; i < steps; i++) {
        goOn(w);
        clock.currentTime += w.dt / pace;
        sound.update(w, undefined, undefined, pace);
      }
    };
    return { sound, synth, clock, play, left: () => left(w, w.ships)! };
  },
}));

test('in slow motion a build-up is heard for as long as it is seen', () => {
  for (const { what, start } of buildUps) {
    const h = start();
    h.play(3, 0.5);
    assert.equal(h.synth.played.length, 1, what);
    near(h.synth.played[0].end - h.clock.currentTime, h.left() / 0.5, 0.05, what);
  }
});

test('slow motion that goes on or off in the middle of a build-up leaves its sound ending when it does', () => {
  for (const { what, start } of buildUps) {
    const h = start();
    for (const pace of [1, 0.5, 1]) {
      h.play(4, pace);
      const now = h.synth.sounding();
      assert.equal(now.length, 1, what);
      near(now[0].end - h.clock.currentTime, h.left() / pace, 0.05, what);
    }
    assert.equal(h.synth.played.length, 3, what);
  }
});

test('a build-up that a stall online has silenced is heard again for the time it has left', () => {
  for (const { what, start } of buildUps) {
    const h = start();
    h.play(6);
    h.sound.reset();
    assert.equal(h.synth.sounding().length, 0, what);
    h.clock.currentTime += 1;
    h.play(1);
    const now = h.synth.sounding();
    assert.equal(now.length, 1, what);
    near(now[0].end - h.clock.currentTime, h.left(), 0.05, what);
  }
});

test('a teleport key held through one teleport after another has each heard spooling up', () => {
  const { s, synth, play } = heard('chrome_raider', 'iron_swarm');
  const spoolTime = (s.cfg.secondary as TeleportAbility).spoolTime!;
  for (let i = 0; i < 5; i++) {
    s.energy = s.cfg.energy.max;
    play(spoolTime / 2, { secondary: true });
  }
  assert.equal(synth.played.length, 3);
  assert.deepEqual(
    synth.played.slice(0, 2).map((p) => p.fadedAt),
    [null, null],
    'each plays out',
  );
});

/** Where each sound that is played from now on comes from. */
function placesPlayedFrom(sound: Sound) {
  const from: (number | undefined)[] = [],
    play = sound.play.bind(sound);
  sound.play = (name, x, ev) => {
    if (name) from.push(x);
    return play(name, x, ev);
  };
  return from;
}

test('ships that charge or spool up at once are each heard, from where they are', () => {
  for (const [id, keys] of [
    ['red_marlin', { primary: true }],
    ['chrome_raider', { secondary: true }],
  ] as const) {
    const { w, s, t, sound, synth, clock } = heard(id, id);
    const from = placesPlayedFrom(sound);
    for (const ship of [s, t]) ship.energy = ship.cfg.energy.max;
    hearSteps(w, sound, clock, 1, [keys, keys]);
    assert.equal(synth.sounding().length, 2, id);
    assert.deepEqual(from, [s.x, t.x], id);
  }
});

test('a build-up of next to no time is heard as it begins, though not for what is left of a longer one', () => {
  for (const spoolTime of [0.1, 1]) {
    const cfg = byId('chrome_raider');
    const { w, s, sound, synth, play } = heard('chrome_raider', 'iron_swarm', {
      ...cfg,
      secondary: { ...cfg.secondary, spoolTime } as TeleportAbility,
    });
    s.energy = s.cfg.energy.max;
    play(0.01, { secondary: true });
    assert.equal(synth.played.length, 1);
    s.spool!.t = 0.15;
    sound.update(w, undefined, undefined, 0.9); // (which starts it afresh)
    assert.equal(synth.played.length, 1);
    sound.reset();
    play(0.01);
    assert.equal(synth.played.length, 1);
    sound.update(w, undefined, undefined, 0.5);
    assert.equal(synth.played.length, 2, 'long enough in slow motion');
  }
});

test('unmuted in the middle of the second of two charges in a row, a player hears the rest of it', () => {
  const { s, sound, synth, clock, play } = heard(
    'veiled_crescent',
    'iron_swarm',
    withAbility('veiled_crescent', 'primary', { firesOnRelease: false }),
  );
  const hold = (seconds: number) => {
    s.energy = s.cfg.energy.max;
    play(seconds, { primary: true });
  };
  const { chargeTime } = s.cfg.primary as BeamAbility;
  hold(0.3);
  sound.muted = true;
  while (s.charging!.t < chargeTime - 0.3 || clock.currentTime < chargeTime) hold(0.01);
  sound.muted = false;
  hold(0.02);
  assert.equal(synth.played.length, 2);
  near(synth.played[1].end - clock.currentTime, s.charging!.t, 0.05, 'what is left');
});

test('a build-up that has run its course is not heard again, in slow motion or not, while its charge is held', () => {
  const { s, sound, w, synth, clock, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(0.5, { primary: true });
  s.energy = 0; // it charges no further
  s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, regenPerSecond: 0 } };
  play(2, { primary: true });
  assert.ok(s.holdCharge);
  clock.currentTime += w.dt;
  sound.update(w, undefined, undefined, 0.5);
  assert.deepEqual(
    synth.played.map((p) => p.fadedAt),
    [null],
  );
});

test('a lance let go too soon falls silent, and one held on is heard charging only once', () => {
  const { s, synth, play } = heard('veiled_crescent', 'iron_swarm');
  play(0.2, { primary: true });
  assert.equal(synth.sounding().length, 1);
  play(0.02);
  assert.equal(synth.sounding().length, 0);
  s.energy = s.cfg.energy.max;
  play(3, { primary: true });
  assert.ok(s.charging);
  assert.equal(synth.played.length, 2);
});

test('a gate that opens in no time is not heard opening', () => {
  const { w, synth, play, lose } = gates(0);
  lose(0);
  play(config.match.gate.waitSeconds + 0.1);
  assert.deepEqual([w.ships[0].alive, synth.played.length], [true, 0]);
});

test('a charge falls silent when the ship holding it blows up', () => {
  const { w, s, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(0.1, { primary: true });
  w.damageShip(s, 999);
  play(0.02, { primary: true });
  assert.equal(synth.sounding().length, 0);
});

test('a charge let go and started again within one frame is heard once', () => {
  const { w, s, sound, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(0.1, { primary: true });
  // An online match catching up after a stall runs many steps in one frame.
  for (const primary of [false, true]) run(w, 3 * w.dt, [{ primary }]);
  sound.update(w);
  assert.equal(synth.played.length, 2);
  assert.equal(synth.sounding().length, 1);
});

test('a ship charging both its weapons is heard charging both, each until its own shot', () => {
  const beam = Object.values(byId('veiled_crescent')).find((a) => a?.chargeTime > 0);
  const { s, synth, play } = heard('red_marlin', 'iron_swarm', {
    ...byId('red_marlin'),
    secondary: { ...beam, energyCost: 1 },
  });
  s.energy = s.cfg.energy.max;
  play(0.1, { primary: true });
  play(0.1, { primary: true, secondary: true });
  assert.ok(s.holdCharge && s.charging, 'both charge');
  assert.equal(synth.sounding().length, 2);
  play(0.05, { secondary: true });
  assert.ok(!s.holdCharge && s.charging, 'the held shot is off');
  assert.equal(synth.sounding().length, 1);
});

test('a pause or a new match silences a charge', () => {
  const { s, sound, synth, play } = heard('red_marlin', 'iron_swarm');
  s.energy = s.cfg.energy.max;
  play(0.1, { primary: true });
  sound.reset();
  assert.equal(synth.sounding().length, 0);
});

/** A Sound that notes the names it is asked to play. */
function named(events: Record<string, string>) {
  const { sound } = fakeSound({ events });
  const names: unknown[] = [];
  sound.play = (name) => {
    names.push(name);
    return null;
  };
  return { sound, names };
}

test('the end of a match plays the sound for how it ended, or plain "over" in a mod that has only that', () => {
  const { sound, names } = named({ over: 'fanfare', 'over.loss': 'dirge' });
  for (const cue of ['over', 'over.loss', 'over.draw', 'over.duel'] as const) sound.result(cue);
  assert.deepEqual(names, ['fanfare', 'dirge', 'fanfare', 'fanfare']);
});

/** Two ships, of which the first is flown from this screen. */
function oneFlownHere() {
  const { w, s, t } = duel('tomb_scythe', 'tomb_scythe');
  const { sound, names } = named({ refused: 'click', lowCrew: 'alarm', shieldDown: 'down' });
  sound.ownSeats = new Set([s.player]);
  return { w, s, t, sound, names };
}

test('only the ships flown from this screen are heard refusing a shot', () => {
  const { w, s, t, sound, names } = oneFlownHere();
  for (const ship of [s, t]) sound.onEvent({ type: 'refused', id: ship.id, slot: 'primary' }, w);
  assert.deepEqual(names, ['click']);
});

test('only the ships flown from this screen are heard running low on crew, and any shield is heard running out', () => {
  const { w, s, t, sound, names } = oneFlownHere();
  for (const ship of [s, t]) ship.shield = 1;
  sound.update(w);
  for (const ship of [s, t]) {
    ship.shield = 0;
    ship.crew = 1;
  }
  sound.update(w);
  assert.deepEqual(names, ['down', 'alarm', 'down']);
});

test('what happened before sound was on is not heard once it is', () => {
  const { w, s } = duel('tomb_scythe', 'iron_swarm');
  const { sound, names } = named({ lowCrew: 'alarm' });
  sound.ownSeats = new Set([s.player]);
  sound.update(w);
  const { ctx } = sound;
  sound.ctx = null;
  s.crew = 1;
  sound.update(w);
  sound.ctx = ctx;
  sound.update(w);
  assert.deepEqual(names, []);
});

/** A ship whose alarm for low crew has sounded. `at`: it has this share of its crew, and the sound hears of it. */
function alarmed() {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  const { sound, names } = named({ lowCrew: 'alarm' });
  sound.newFight(new Set([s.player]));
  const at = (share: number) => {
    s.crew = s.cfg.crew * share;
    sound.update(w);
  };
  at(1);
  at(0.2);
  at(0.3);
  assert.deepEqual(names, ['alarm']);
  return { s, sound, names, at };
}

test('a pause does not set the low crew alarm off again', () => {
  const { sound, names, at } = alarmed();
  sound.reset();
  at(0.3);
  at(0.2);
  assert.deepEqual(names, ['alarm']);
});

test('crew lost as play resumes after a pause sets the low crew alarm off', () => {
  const { sound, names, at } = alarmed();
  at(1);
  sound.reset();
  at(0.2);
  assert.deepEqual(names, ['alarm', 'alarm']);
});

test('a new fight starts afresh: a ship that begins it low on crew does not set the alarm off', () => {
  const { s, sound, names, at } = alarmed();
  at(1);
  sound.newFight(new Set([s.player]));
  at(0.1);
  assert.deepEqual(names, ['alarm']);
});

test('turned down to nothing, the volume from before comes back, even where nothing can be saved', () => {
  const { sound } = named({}); // (Node has no localStorage, as a browser that blocks it)
  sound.startVolume();
  for (const v of [0.4, 0.2]) sound.setVolume(v);
  sound.settleVolume();
  // In one drag, then with a key press for each step.
  for (const perStep of [false, true]) {
    sound.startVolume();
    for (const v of [0.15, 0.05, 0]) {
      sound.setVolume(v);
      if (perStep) sound.settleVolume();
    }
    if (!perStep) sound.settleVolume();
    assert.equal(sound.toggleMute(), false);
    assert.equal(sound.volume, 0.2);
  }
});

// The speaker can be tapped while the slider is held.
test('muting while the slider is held keeps the volume it was dragged to', () => {
  const { sound } = named({});
  sound.startVolume();
  sound.setVolume(0.25);
  sound.toggleMute();
  sound.settleVolume();
  assert.equal(sound.toggleMute(), false);
  assert.equal(sound.volume, 0.25);
});

test('a sound comes from the side its ship is on, in a window of no size too', () => {
  const { w, s } = duel('talon_interceptor', 'bastion_carrier');
  const { sound } = fakeSound({});
  for (const width of [0, NaN]) {
    sound.update(w, { x: s.x - 100, width });
    const pan = sound.pan(s.x);
    assert.ok(pan > 0 && pan < 1, `${pan} for a width of ${width}`);
  }
});

test('the sound of a flare going off can last as long as the flare', () => {
  const { w } = duel('red_marlin', 'iron_swarm'),
    { sound, synth } = fakeSound({ events: { 'hazard.flare.firing': 'bang' }, sounds: { bang: {} } });
  const angle = w.ships[0].angle;
  sound.onEvent({ type: 'hazard', hazard: 'flare', phase: 'firing', angle, time: 3, x: 0, y: 0, color: '#fff' }, w);
  assert.equal(synth.played[0].end, 3);
});

/** A black hole, heard, that is about to change into another body as a ship is lost. Its jets `phase` meanwhile. */
function lastJets(phase: 'warning' | 'firing') {
  const game = oneBody({ ...calm, variety: config.variety }, 'blackHole'),
    ship = byId('talon_interceptor');
  const w = new Fight(game, seated([ship, ship], { reserves: [[ship], [ship]] }), { seed: 3, bodyChanges: true });
  const { sound, synth, clock } = fakeSound({
    events: { 'hazard.jets.warning': 'whine', 'hazard.jets.firing': 'roar' },
    sounds: { whine: {}, roar: {} },
  });
  w.onEvent = (ev, world) => sound.onEvent(ev, world);
  Object.assign(w.hazards[0], { phase, t: 9, duration: 9 });
  w.damageShip(w.ships[0], 9999);
  const step = () => hearSteps(w, sound, clock, 1);
  step();
  return { w, synth, step };
}

for (const phase of ['warning', 'firing'] as const)
  test(`jets that are ${phase} fall silent as they go with their black hole`, () => {
    const { w, synth, step } = lastJets(phase);
    while (w.hazards.length) {
      assert.equal(synth.sounding().length, 1, 'heard for as long as they are there');
      step();
    }
    assert.equal(synth.sounding().length, 0);
  });

test('a layer with a negative delay counts for as long as it plays', () => {
  assert.equal(recipeLength({ delay: -1, duration: 0.5 }), 0.5);
});
