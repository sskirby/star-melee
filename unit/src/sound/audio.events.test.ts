// Which sound of the shipped config/sound.json each thing that happens plays (src/sound/audio.ts), and that every
// sound the config names is there to be played. How sounds are picked for a mod's own lists: unit/src/sound/audio.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSound } from './fakes/synth.ts';
import { readJson } from '../../support/helpers.ts';
import { byId, config, duel, ships, withAbility } from '../sim/arena.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Synth } from '../../../src/sound/synth.ts';
import { degrees, toRadians } from '../../../src/maths/angles.ts';
import { summon } from '../../../src/sim/abilities.ts';
import { leechesDrain, advanceDrone } from '../../../src/sim/drones.ts';
import { spawnProjectile, advanceProjectile } from '../../../src/sim/projectiles.ts';
import type { SimEvent } from '../../../src/sim/sim.ts';
import type { Drone, Hazard } from '../../../src/sim/entities.ts';
import type { BeamAbility, ProjectileAbility, SummonAbility, TeleportAbility } from '../../../src/config/types.ts';
import type { Voice } from '../../../src/config/sound-recipe.ts';

const { sound: shipped } = loadConfig(readJson);

/** A fight heard with the shipped sounds: `names` collects what is asked for, one-shots and loops alike. */
function listening() {
  const d = duel('iron_swarm', 'starwing_brawler');
  const { sound } = fakeSound(shipped);
  const names: string[] = [];
  sound.play = (name) => {
    if (name) names.push(name);
    return null;
  };
  const loopSound = sound.loopSound.bind(sound);
  sound.loopSound = (name, _ship, key = name) => {
    if (name) names.push(name);
    return key;
  };
  sound.ownSeats = new Set([d.s.player]);
  /** What these events, one after another, play. */
  const hear = (...events: SimEvent[]) => {
    for (const e of events) sound.onEvent(e, d.w);
    return names.splice(0);
  };
  return { ...d, sound, names, hear, loopSound };
}

test('each kind of event plays its sound', () => {
  const { s, t, hear } = listening();
  const color = '#fff',
    angle = s.angle,
    at = { x: 0, y: 0, color },
    ship = { ...at, id: s.id };
  const by = (look: string, kinetic: boolean) => ({ look, kinetic });
  const hit = (look: string, kinetic: boolean) => ({ type: 'hit' as const, ...ship, amount: 2, by: by(look, kinetic) });
  const hazard = (kind: 'flare' | 'jets', phase: 'warning' | 'firing') => ({
    type: 'hazard' as const,
    hazard: kind,
    phase,
    angle,
    time: 1,
    ...at,
  });
  const explosion = (what: 'ship' | 'asteroid' | 'drone') => ({ type: 'explosion' as const, what, size: 10, ...at });
  const blink = byId('umbral_weaver').secondary as Extract<SimEvent, { type: 'blink' }>['by'];

  // A new kind of event fails to type-check until it is listed here.
  const cases: { [T in SimEvent['type']]: [event: SimEvent & { type: T }, plays: string[]][] } = {
    ability: [
      [{ type: 'ability', id: s.id, slot: 'primary', ability: 'projectile' }, ['blaster']],
      [{ type: 'ability', id: s.id, slot: 'secondary', ability: 'buff' }, ['afterburner']], // the ship's own "sound"
      [{ type: 'ability', id: t.id, slot: 'secondary', ability: 'maneuver' }, ['flip']],
    ],
    charge: [[{ type: 'charge', id: s.id, slot: 'primary', time: 1, color }, []]], // heard while the ship charges: see below
    refused: [
      [{ type: 'refused', id: s.id, slot: 'primary' }, ['dryFire']],
      [{ type: 'refused', id: t.id, slot: 'primary' }, []], // not flown from this screen
    ],
    buff: [[{ type: 'buff', id: s.id, color }, []]], // the ability that gave it is what is heard
    drain: [[{ type: 'drain', ...ship }, ['drain']]],
    launch: [[{ type: 'launch', ...ship }, ['shard']]],
    catch: [[{ type: 'catch', ...ship }, ['blip']]],
    cloak: [[{ type: 'cloak', ...ship }, ['cloak']]],
    heal: [[{ type: 'heal', ...ship }, ['heal']]],
    phase: [[{ type: 'phase', ...ship }, ['phase']]],
    board: [[{ type: 'board', ...ship }, ['klawHit']]],
    status: [
      [{ type: 'status', kind: 'invert', ...ship }, ['statusReversed']],
      [{ type: 'status', kind: 'scramble', ...ship }, ['statusScrambled']],
      [{ type: 'status', kind: 'freeze', ...ship }, ['statusFrozen']],
      [{ type: 'status', kind: 'shutdown', ...ship }, ['statusShutDown']],
    ],
    hazard: [
      [hazard('flare', 'warning'), []],
      [hazard('flare', 'firing'), ['flareBurst']],
      // heard while it warns, or while the jets fire: see below
      [hazard('jets', 'warning'), []],
      [hazard('jets', 'firing'), []],
    ],
    powerUp: [
      [{ type: 'powerUp', phase: 'arriving', ...at }, ['powerUpArrive']],
      [{ type: 'powerUp', phase: 'gone', ...at }, ['fizzle']],
      [{ type: 'powerUp', phase: 'taken', ...ship }, ['powerUpTake']],
    ],
    gate: [[{ type: 'gate', player: 0, x: 0, y: 0 }, ['gateArrive']]],
    dock: [[{ type: 'dock', crew: 1, ...ship }, ['heal']]],
    transform: [[{ type: 'transform', mode: 1, ...ship }, []]], // heard through the ability that did it
    spool: [[{ type: 'spool', time: 1, ...ship }, []]],
    improbable: [[{ type: 'improbable', kind: 'tea', ...ship }, ['improbable']]],
    blink: [[{ type: 'blink', fromX: 0, fromY: 0, by: blink, ...ship }, ['blink']]],
    impact: [
      [{ type: 'impact', ...at }, ['impact']],
      [{ type: 'impact', ...at, by: by('slug', true) }, ['impactKinetic']],
    ],
    subvert: [[{ type: 'subvert', ...at }, ['phase']]],
    collapse: [[{ type: 'collapse', ...at }, ['wellCollapse']]],
    zone: [[{ type: 'zone', radius: 50, ...at }, ['wellOpen']]],
    well: [[{ type: 'well', radius: 50, ...at }, ['wellOpen']]],
    flak: [[{ type: 'flak', radius: 50, ...at }, ['flakBurst']]],
    pulse: [[{ type: 'pulse', radius: 50, look: 'plain', ...at }, ['pulse']]],
    explosion: [
      [explosion('ship'), ['shipExplosion']],
      [explosion('asteroid'), ['rockBreak']],
      [explosion('drone'), ['explosion']],
    ],
    fizzle: [
      [{ type: 'fizzle', ...at }, ['fizzle']],
      [{ type: 'fizzle', spent: true, ...at }, []],
    ],
    beam: [[{ type: 'beam', ...at, angle, length: 100, color, width: 2, duration: 0.1, owner: s.id }, ['laser']]],
    decloak: [[{ type: 'decloak', ...ship }, ['decloak']]],
    tether: [[{ type: 'tether', ...ship }, ['klawHit']]],
    snap: [[{ type: 'snap', ...ship }, ['snap']]],
    ram: [[{ type: 'ram', ...ship }, ['ram']]],
    deflect: [[{ type: 'deflect', ...ship }, ['deflect']]],
    hit: [
      [hit('bolt', false), ['hit']],
      [hit('slug', true), ['hitKinetic']],
      [hit('beam', false), ['hitBeam']],
    ],
    bump: [
      [{ type: 'bump', ...at, speed: 300 }, ['bump']],
      [{ type: 'bump', ...at, speed: 1 }, []], // too soft to hear
    ],
    over: [[{ type: 'over', winner: 0 }, []]], // the game says how it ended for the players here: `result`
  };
  for (const [type, list] of Object.entries(cases)) {
    for (const [event, want] of list) {
      assert.equal(event.type, type);
      assert.deepEqual(hear(event), want, JSON.stringify(event));
    }
  }
});

test('a shot whose time runs out is silent, unless something comes of it', () => {
  const { w, s, sound, names } = listening();
  /** The kinds of events, and the sounds, as a shot of this ship reaches the end of its time. */
  const end = (id: string, slot: 'primary' | 'secondary') => {
    w.events.length = 0;
    const ab = byId(id)[slot] as ProjectileAbility;
    // (Going away from both ships, high above the planet.)
    const p = spawnProjectile(w, s, { x: 0, y: 1000, angle: toRadians(degrees(90)), ab, ability: ab });
    p.age = p.lifetime - w.dt / 2;
    advanceProjectile(w, p);
    assert.equal(p.alive, false);
    for (const e of w.events) sound.onEvent(e, w);
    return [w.events.map((e) => e.type), names.splice(0)];
  };
  assert.deepEqual(end('iron_swarm', 'primary'), [['fizzle'], []], 'a bolt');
  assert.deepEqual(end('talon_interceptor', 'secondary'), [['fizzle'], []], 'a missile');
  assert.deepEqual(end('shard_lattice', 'primary'), [['impact'], ['impactKinetic']], 'a crystal that bursts');
  assert.deepEqual(end('ragnarok_ark', 'secondary'), [['explosion'], ['explosion']], 'a bomb');
});

/** A drone of this ship's runs out of time: what is heard of it. `on`: how the drone is by then. `change`: to the ability. */
function droneEnds(
  id: string,
  on: (s: ReturnType<typeof listening>) => Partial<Drone> = () => ({}),
  change: object = {},
) {
  const fight = listening(),
    { w, s, sound, names } = fight;
  s.cfg = withAbility(id, 'secondary', change);
  w.drones.length = 0;
  summon(w, s, s.cfg.secondary as SummonAbility);
  const d = w.drones[0];
  Object.assign(d, { x: 0, y: 1000, life: w.dt / 2, offX: 0, offY: 0, ...on(fight) });
  w.events.length = 0;
  advanceDrone(w, d);
  leechesDrain(w);
  assert.equal(d.alive, false);
  for (const e of w.events) sound.onEvent(e, w);
  assert.deepEqual(
    w.events.map((e) => e.type),
    ['fizzle'],
  ); // still seen
  return names.splice(0);
}

for (const id of ['hive_kraken', 'mire_leech', 'shard_lattice']) {
  test(`a drone of ${id}'s that is flung at a hull is silent as its time runs out, unless it got there`, () =>
    assert.deepEqual(droneEnds(id), []));
}

test('a leech that lets go of its ship, as it has drained all it came for, is heard', () => {
  assert.deepEqual(
    droneEnds('shard_lattice', ({ t }) => ({ attached: t })),
    ['fizzle'],
  );
});

test("a mod's boarders, without crew, are heard if their time runs out on their way back from a ship", () => {
  assert.deepEqual(
    droneEnds('ravager_hulk', () => ({ returning: true }), { crewFromShip: false }),
    ['fizzle'],
  );
});

test('a decoy whose time runs out is heard', () => assert.deepEqual(droneEnds('red_marlin'), ['fizzle']));

test('each kind of weapon and ability plays its sound', () => {
  const { s, hear } = listening();
  const uses: [key: string, plays: string[]][] = [
    ['projectile', ['blaster']],
    ['projectile.bolt', ['blaster']],
    ['projectile.slug', ['railgun']],
    ['projectile.shell', ['shellThump']],
    ['projectile.crystal', ['railgun']],
    ['projectile.needle', ['railgun']],
    ['projectile.missile', ['missile']],
    ['projectile.mine', ['mine']],
    ['projectile.shard', ['shard']],
    ['projectile.claw', ['klaw']],
    ['projectile.spit', ['spit']],
    ['projectile.caustic', ['spit']],
    ['projectile.plasma', ['plasmaTorpedo']],
    ['projectile.storm', ['plasmaTorpedo']],
    ['projectile.singularity', ['singularityLaunch']],
    ['projectile.nova', ['singularityLaunch']],
    ['projectile.disruptor', ['singularityLaunch']],
    ['projectile.knife', ['knife']],
    ['projectile.disc', ['disc']],
    ['projectile.bomb', ['transporter']],
    ['shield', ['shield']],
    ['buff', ['boost']],
    ['summon', ['launch']],
    ['maneuver', ['flip']],
    ['transform', ['transform']],
    ['improbability', []], // the "improbable" event says what came of it
  ];
  for (const [key, plays] of uses) {
    const [type, look] = key.split('.');
    s.cfg = { ...s.cfg, primary: { type, look } as typeof s.cfg.primary };
    assert.deepEqual(hear({ type: 'ability', id: s.id, slot: 'primary', ability: 'projectile' }), plays, key);
  }
  for (const what of ['mine', 'blast'] as const)
    assert.deepEqual(hear({ type: 'explosion', what, size: 10, x: 0, y: 0, color: '#fff' }), ['explosion'], what);
  // A new "ability." entry fails here until it is listed above (the flamethrower's loops: see below).
  const listed = [...uses.map(([key]) => `ability.${key}`), 'ability.projectile.flame'];
  assert.deepEqual(
    Object.keys(shipped.events!)
      .filter((k) => k.startsWith('ability.'))
      .sort(),
    listed.sort(),
  );
});

test("a build-up's sound lasts as long as what it announces, and that of jets as long as they fire", () => {
  // The time left reaches the synth (unit/src/sound/audio.test.ts), which makes a "time" layer that long...
  const lasts = Synth.prototype.voice.call(
    { note: (_v: unknown, _out: unknown, t0: number, dur: number) => t0 + dur } as unknown as Synth,
    { duration: 'time' },
    null as never,
    0,
    0,
    { time: 2.5 },
  );
  assert.equal(lasts, 2.5);
  // ...and each of them has one.
  for (const event of [
    'hazard.flare.warning',
    'hazard.jets.warning',
    'hazard.jets.firing',
    'charge',
    'spool',
    'gate.opening',
  ]) {
    const recipe = shipped.sounds![shipped.events![event] as string];
    assert.ok(
      (recipe.layers ?? [recipe]).some((layer) => layer.duration === 'time'),
      event,
    );
  }
  // Those with a swell stay loud until it comes, also in slow motion, or in a mod where it takes longer.
  for (const name of ['gateOpen', 'flareBuild', 'jetBuild'])
    for (const layer of shipped.sounds![name].layers!)
      if (layer.duration === 'time') assert.ok(layer.hold! >= 10, name);
});

/** When a layer that lasts `dur` seconds begins to fade out. */
function fadesFrom(layer: Voice, dur: number): number {
  let full = 0;
  const gain = {
    setValueAtTime(_: number, t: number) {
      full = t;
    },
    exponentialRampToValueAtTime(to: number, t: number) {
      if (to > 0.0002) full = t;
    },
  };
  const node = { gain, connect: (to: unknown) => to };
  const synth = { ctx: { createGain: () => node }, build: () => ({ node, sources: [] }), place: () => node };
  Synth.prototype.note.call(synth as unknown as Synth, layer, node as unknown as AudioNode, 0, dur, 1, 0);
  return full;
}
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.1, `${what}: ${a}, not ${b}`);
const roar = shipped.sounds!.jetBlast.layers!,
  jetsBlow = config.centralBody.ionJets!.duration;

for (const [when, seconds] of [
  ['in a fight', jetsBlow],
  ['at half speed', jetsBlow * 2],
  ['when it starts again with 1 s left', 1],
] as const) {
  test(`the roar of jets is loud until about half a second before they end, ${when}`, () => {
    for (const layer of roar) near(seconds - fadesFrom(layer, seconds), 0.5, layer.wave!); // (as they are seen to fade in a fight: JETS in src/render/views/hazard.ts)
  });
}

test('a layer with both a fade-out and a hold goes by its fade-out', () => {
  near(fadesFrom({ duration: 'time', hold: 1, fadeOut: 0.5 }, 5), 4.5, 'fades from');
});

test('every layer of the roar of jets lasts as long as they do', () => {
  assert.deepEqual(
    roar.map((layer) => layer.duration),
    roar.map(() => 'time'),
  );
});

test('the end of a fight, a guest joining, a ship built and sound coming on each have their sound', () => {
  const { sound, names } = listening();
  for (const cue of ['over', 'over.loss', 'over.draw', 'over.duel'] as const) sound.result(cue);
  sound.joined();
  sound.built();
  sound.sample();
  assert.deepEqual(names, ['victory', 'defeat', 'stalemate', 'duelOver', 'duelOver', 'dockShip', 'blip']);
});

/** A fight heard frame by frame: `heardNow` is what that frame asks for, sorted. */
function watching() {
  const fight = listening(),
    { w, sound, names } = fight;
  const heardNow = () => {
    sound.update(w);
    return names.splice(0).sort();
  };
  return { ...fight, heardNow };
}

test('a shield running out and low crew are heard', () => {
  const { s, heardNow } = watching();
  s.shield = 1;
  assert.deepEqual(heardNow(), []);
  s.shield = 0;
  s.crew = 1;
  assert.deepEqual(heardNow(), ['lowCrewAlarm', 'shieldDown']);
});

test('an opening gate is heard', () => {
  const { w, heardNow } = watching();
  w.gates = [{ id: 99, kind: 'gate', player: 0, x: 0, y: 0, r: 50, t: 1 }];
  assert.deepEqual(heardNow(), ['gateOpen']);
});

test('a charge is heard', () => {
  const { s, heardNow } = watching();
  s.charging = { ab: byId('veiled_crescent').primary as BeamAbility, slot: 'primary', t: 1 };
  assert.deepEqual(heardNow(), ['charge']);
});

test('a spool-up is heard', () => {
  const { s, heardNow } = watching();
  s.spool = { ab: byId('chrome_raider').secondary as TeleportAbility, t: 0.5 };
  assert.deepEqual(heardNow(), ['spool']);
});

for (const [type, sound] of [
  ['flare', 'flareBuild'],
  ['jets', 'jetBuild'],
] as const) {
  test(`the warning of ${type} is heard, and nothing of a hazard that is calm`, () => {
    const { w, s, heardNow } = watching();
    const h: Hazard = {
      id: 98,
      kind: 'hazard',
      type,
      phase: 'warning',
      x: 0,
      y: 0,
      t: 3,
      duration: 3,
      angle: s.angle,
      front: 0,
      caught: [],
      color: '#fff',
      alive: true,
    };
    w.hazards = [h];
    assert.deepEqual(heardNow(), [sound]);
    h.phase = 'calm';
    assert.deepEqual(heardNow(), []);
  });
}

test('jets are heard for as long as they fire', () => {
  const { w, s, heardNow } = watching();
  const jets: Hazard = {
    id: 98,
    kind: 'hazard',
    type: 'jets',
    phase: 'firing',
    x: 0,
    y: 0,
    t: 2,
    duration: 2.5,
    angle: s.angle,
    front: 0,
    caught: [],
    color: '#fff',
    alive: true,
  };
  w.hazards = [jets];
  assert.deepEqual(heardNow(), ['jetBlast']);
  jets.phase = 'calm';
  assert.deepEqual(heardNow(), []);
});

test('a flare that fires is heard once, as it goes off', () => {
  const { w, s, hear, heardNow } = watching();
  w.hazards = [
    {
      id: 98,
      kind: 'hazard',
      type: 'flare',
      phase: 'firing',
      x: 0,
      y: 0,
      t: 1,
      duration: 1,
      angle: s.angle,
      front: 0,
      caught: [],
      color: '#fff',
      alive: true,
    },
  ];
  assert.deepEqual(
    hear({ type: 'hazard', hazard: 'flare', phase: 'firing', angle: s.angle, time: 1, x: 0, y: 0, color: '#fff' }),
    ['flareBurst'],
  );
  assert.deepEqual(heardNow(), []);
});

test('the engine of each ship that thrusts is heard', () => {
  const { s, t, heardNow } = watching();
  s.thrusting = t.thrusting = true;
  assert.deepEqual(heardNow(), ['engine', 'engine']);
});

for (const [id, loop] of [
  ['stasis_warden', 'tractorHum'],
  ['zealot_lantern', 'projectorHum'],
  ['grid_lightjet', 'lightWallHum'],
] as const) {
  test(`the held ability of ${id} is heard while it is held`, () => {
    const { s, heardNow } = watching();
    s.channel = byId(id).secondary as typeof s.channel;
    assert.deepEqual(heardNow(), [loop]);
  });
}

/** A ship has just pulled the trigger of its flamethrower. */
function flaming() {
  const fight = watching(),
    { w, s, sound } = fight;
  s.cfg = ships.find((c) => c.primary?.type === 'projectile' && c.primary.look === 'flame')!;
  sound.onEvent({ type: 'ability', id: s.id, slot: 'primary', ability: 'projectile' }, w);
  return fight;
}

test("a flamethrower's roar goes on while its trigger does", () =>
  assert.deepEqual(flaming().heardNow(), ['flameRoar']));

test('a flamethrower catches light first: the loop\'s own "start" sound, once', () => {
  const { sound, loopSound, heardNow } = flaming();
  sound.loopSound = loopSound;
  sound.synth!.startLoop = () =>
    ({ node: { gain: { setTargetAtTime() {} } }, sources: [], pan: { pan: { setTargetAtTime() {} } } }) as never;
  assert.deepEqual(heardNow(), ['flameIgnite']);
  assert.deepEqual(heardNow(), []);
});

test('every sound the config names is in its list of sounds', () => {
  const sounds = Object.keys(shipped.sounds!);
  const named: [where: string, name: unknown][] = [];
  for (const [event, name] of Object.entries(shipped.events!)) named.push([`events["${event}"]`, name]);
  for (const [sound, recipe] of Object.entries(shipped.sounds!))
    if (recipe.start !== undefined) named.push([`sounds.${sound}.start`, recipe.start]);
  // A ship may give any ability a sound of its own.
  const look = (where: string, value: unknown) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, v] of Object.entries(value)) {
      if (key === 'sound') named.push([`${where}.sound`, v]);
      else look(`${where}.${key}`, v);
    }
  };
  for (const ship of ships) look(ship.id, ship);
  assert.ok(
    named.some(([where]) => where.endsWith('.sound')),
    "found the ships' own sounds",
  );
  for (const [where, name] of named)
    if (name !== false)
      assert.ok(sounds.includes(name as string), `${where} names "${String(name)}", which is not in sounds`);
});
