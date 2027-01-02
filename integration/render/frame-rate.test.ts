// Things that are smoothed for the eye must move by time passed, not by frames
// drawn, so the game looks the same on a 60 Hz and a 120 Hz display.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Object3D } from 'three';
import { openGame } from '../support/bare-game.ts';
import { fight, near, NO_KEYS, play, player1Holds, playUntil } from '../support/scene-game.ts';
import { fieldAt, put } from '../../unit/src/sim/arena.ts';
import type { Game } from '../../src/app/main.ts';
import type { Ability } from '../../src/config/types.ts';

/** How far round each part of a hull is turned. */
function turnsOf(hull: Object3D): number[] {
  const out: number[] = [];
  hull.traverse((o) => out.push(o.rotation.z));
  return out;
}

/**
 * Half a second of a transforming ship turning left as it changes shape, at this many frames a second: how far it has rolled
 * into the turn by the end (`bank`), and how far any part of its hull had turned after the first tenth (`swing`).
 */
function turningAndTransforming(k: Game, fps: number) {
  const transformer = k.config.ships.find((s) => s.model.type === 'swingwing')!;
  const w = fight(k, [transformer.id, k.config.ships.find((s) => s.id !== transformer.id)!.id], 3),
    [s] = w.ships;
  player1Holds(k, { left: true });
  k.tick(1 / fps);
  s.mode = 1; // guardian shape, so the hull starts changing
  const view = k.renderer.shipView(s.id)!;
  // A tenth of a second in, the hull is part-way through changing shape, which is where
  // a difference in speed shows. Its wings swing out: find how far any part has turned since.
  const before = turnsOf(view.model.body);
  play(k, fps / 10, fps);
  const swing = Math.max(...turnsOf(view.model.body).map((z, i) => Math.abs(z - before[i])));
  // After half a second of steady turning the roll has settled.
  play(k, (fps * 4) / 10 - 1, fps);
  return { bank: view.bank, swing };
}

test('a ship rolls into a turn as far in the same time at 60 or 120 frames a second', async () => {
  const { game: k } = await openGame();
  const at60 = turningAndTransforming(k, 60),
    at120 = turningAndTransforming(k, 120);
  assert.ok(Math.abs(at60.bank) > 0.05, 'the ship rolls at all');
  near(at120.bank / at60.bank, 1, 0.05, 'roll');
});

test('a transforming hull changes shape as far in the same time at 60 or 120 frames a second', async () => {
  const { game: k } = await openGame();
  const at60 = turningAndTransforming(k, 60),
    at120 = turningAndTransforming(k, 120);
  assert.ok(at60.swing > 0.2, 'the hull has started changing shape');
  assert.ok(at60.swing < 0.6, 'and has not finished');
  near(at120.swing / at60.swing, 1, 0.05, 'shape change');
});

/** A ship flies level, high above the planet, drawn on a 90 Hz screen. `at`: where across it is drawn. */
async function flyingAt90Hz() {
  const { game: k } = await openGame();
  const [s] = fight(k, ['talon_interceptor', 'bastion_carrier'], 3).ships;
  put(s, -1500, 1200, { vx: 400 });
  play(k, 2, 90); // (the first drawn frame has no step before it to go by)
  const at = () => k.renderer.shipView(s.id)!.obj.position.x;
  return { k, s, at };
}

test('ships move evenly on a 90 Hz screen', async () => {
  const { k, at } = await flyingAt90Hz();
  const moves = Array.from({ length: 30 }, () => {
    const was = at();
    k.tick(1 / 90);
    return at() - was;
  });
  assert.ok(Math.min(...moves) > 3, 'it moves at all');
  // (One step more or less a frame would be 3.3 of these 4.4 units; the planet's pull changes the speed only a little.)
  assert.ok(Math.max(...moves) - Math.min(...moves) < 0.5, moves.join());
});

/** The same, paused after a third of a second. */
async function pausedAt90Hz() {
  const flight = await flyingAt90Hz();
  play(flight.k, 30, 90);
  flight.k.togglePause();
  return flight;
}

test('ships hold still while the game is paused', async () => {
  const { k, at } = await flyingAt90Hz();
  play(k, 30, 90);
  const was = at();
  k.togglePause();
  play(k, 5, 90);
  assert.equal(at(), was);
});

test('the pause screen leaves clear where a ship is drawn, not where it is', async () => {
  const { k, s } = await pausedAt90Hz();
  play(k, 5, 90);
  const spot = () => k.renderer.shipSpots(k.world!)[0].x,
    clear = spot();
  s.x += 200; // (not drawn there)
  assert.equal(spot(), clear, 'the pause screen leaves clear where the ship is drawn');
});

/** The abilities of all the game's ships. */
const abilitiesOf = (k: Game) => k.config.ships.flatMap((s) => [s.primary, s.secondary]);
/** The first of them of this type that will do. */
const anAbility = <T extends Ability['type']>(
  k: Game,
  type: T,
  does: (a: Extract<Ability, { type: T }>) => unknown = () => true,
) =>
  abilitiesOf(k).find((a) => a?.type === type && does(a as Extract<Ability, { type: T }>)) as Extract<
    Ability,
    { type: T }
  >;
/** The first ship holds a beam that burns what it hits. */
function burnABeam(k: Game): void {
  k.world!.ships[0].channel = anAbility(k, 'channel', (a) => a.damagePerSecond > 0);
}
/** A gravity well of the first ship's that stays. */
function openAWell(k: Game): void {
  k.world!.wells.push({
    id: 9999,
    kind: 'well',
    r: 0,
    owner: k.world!.ships[0],
    GM: 0,
    x: 900,
    y: 900,
    vx: 0,
    vy: 0,
    radius: 300,
    softening: 50,
    t: 0,
    duration: 99,
    color: '#ffffff',
    alive: true,
  });
}

/** Everything that gives off sparks, smoke or arcs steadily: what keeps it going, called before every frame. */
const STREAMS: Record<string, (k: Game, first: boolean) => void> = {
  'engine exhaust': (k) => {
    k.world!.ships[0].thrusting = true;
  },
  "a shut-down ship's sparks": (k) => {
    k.world!.ships[0].status.shutdown = 1;
  },
  'ice dust off a frozen ship': (k) => {
    k.world!.ships[0].status.freeze = 1;
  },
  'matter falling into a gravity well': (k, first) => {
    if (first) openAWell(k);
  },
  'a burning beam': burnABeam,
  'a ramming prow': (k) => {
    k.world!.ships[0].buff = { ab: anAbility(k, 'buff', (a) => a.ramDamage) as never, t: 9 };
  },
  'a jump spooling up': (k) => {
    const jump = anAbility(k, 'teleport') as { spoolTime: number };
    k.world!.ships[0].spool = { ab: jump as never, t: jump.spoolTime / 2 };
  },
  'wreckage trailing fire and smoke': (k, first) => {
    if (first)
      k.renderer.explosions.ship(
        { x: 0, y: 900 },
        100,
        '#ffffff',
        k.renderer.shipView(k.world!.ships[0].id)!.model.body,
      );
  },
  'arcs of an EMP': (k, first) => {
    if (first) for (let i = 0; i < 10; i++) k.renderer.pulses.spawn({ x: 0, y: 900 }, 200, '#ffffff', 'emp');
  },
};

for (const [name, keepGoing] of Object.entries(STREAMS))
  test(`${name}: as thick at 60 as at 144 frames a second, and none while the game is paused`, async (t) => {
    const { game: k } = await openGame(),
      r = k.renderer;
    k.keys.player = () => NO_KEYS;
    k.setRendering(true);
    const makers = [
      t.mock.method(r.pool, 'add'),
      t.mock.method(r.explosions.smoke, 'add'),
      t.mock.method(r.pulses, 'arc'),
    ];
    /** How many sparks, puffs and arcs `during` makes. */
    const made = (during: () => void) => {
      for (const { mock } of makers) mock.resetCalls();
      during();
      return makers.reduce((n, { mock }) => n + mock.callCount(), 0);
    };
    const run = (fps: number) => {
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
      k.tick(1 / fps);
      // Nothing else that sparks: no rocks to bump into, the other ship out of the way, and no simulation to undo what is set here.
      k.world!.asteroids.length = 0;
      k.world!.step = () => {};
      keepGoing(k, true);
      const flying = made(() => {
        for (let i = 0; i < fps * 2; i++) {
          keepGoing(k, false);
          k.tick(1 / fps);
        }
      });
      // Paused, and drawn 300 times more.
      keepGoing(k, true);
      k.tick(1 / fps);
      k.togglePause();
      const paused = made(() => play(k, 300, fps));
      k.togglePause();
      return { flying, paused };
    };
    const at60 = run(60),
      at144 = run(144);
    assert.ok(at60.flying > 10, 'it gives something off');
    near(at144.flying / at60.flying, 1, 0.15, `${at60.flying} at 60, ${at144.flying} at 144`);
    assert.deepEqual([at60.paused, at144.paused], [0, 0], 'while paused');
  });

/** Things that flicker or shimmer, set going in a running match. */
const FLICKERING: Record<string, (k: Game) => void> = {
  'engine flames': (k) => {
    k.world!.ships[0].thrusting = true;
  },
  "a decoy's engine flames": (k) => {
    k.world!.useAbility(k.world!.ships[0], 'secondary');
  },
  'the tip of a burning beam': burnABeam,
  'the glow where a beam hits': (k) => {
    k.world!.emit({
      type: 'beam',
      x: 0,
      y: 900,
      angle: 0 as never,
      length: 300,
      color: '#ffffff',
      width: 6,
      duration: 1,
      owner: 1,
    });
  },
  'lightning in a psychic storm': (k) => {
    const w = k.world!;
    if (!w.zones.length) fieldAt(w, w.ships[1], { x: 900, y: 900 }, 'storm', { radius: 200, color: '#ffffff' });
  },
};

/** Every size, place, turn and opacity in the arena. */
function everyPoseIn(arena: Object3D): number[] {
  const out: number[] = [];
  arena.traverse((o) => {
    const m = (o as unknown as { material?: { opacity?: number } }).material;
    out.push(
      ...o.scale.toArray(),
      ...o.position.toArray(),
      o.rotation.x,
      o.rotation.y,
      o.rotation.z,
      Number(o.visible),
      m?.opacity ?? 1,
    );
  });
  return out;
}

for (const [name, start] of Object.entries(FLICKERING))
  test(`${name}: still in a paused picture`, async () => {
    const { game: k } = await openGame(),
      r = k.renderer;
    k.keys.player = () => NO_KEYS;
    k.setRendering(true);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
    k.tick(1 / 60);
    start(k);
    play(k, 6);
    start(k);
    // (Lightning strikes many times a second, but not every frame.)
    const storm = k.world!.zones.map((z) => r.views.get(z.id)!.obj),
      struck = () => storm.every((s) => s.children.length > 1);
    playUntil(k, struck, 'lightning strikes', 300);
    k.togglePause();
    k.tick(1 / 60);
    const first = everyPoseIn(r.root);
    for (let i = 0; i < 5; i++) {
      k.tick(1 / 60);
      assert.deepEqual(everyPoseIn(r.root), first);
    }
    assert.equal(k.state, 'paused');
  });

test('a sky whose picture arrives while the game is paused still fades in', async () => {
  const { game: k } = await openGame();
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
  k.setRendering(true);
  k.tick(1 / 60);
  k.togglePause();
  const sky = k.renderer.sky!,
    { material } = sky.picture;
  sky.fadeIns = [{ material, opacity: 0.8, t: 0 }];
  // What it hides, how bright it is, and how bright the stars that light it are.
  const look = () => [material.opacity, material.color.r, sky.clusterMaterial.uniforms.light.value as number];
  assert.equal(look()[2], 0, 'its stars are not there before it');
  play(k, 18);
  const half = look();
  play(k, 42);
  const whole = look();
  for (const [i, full] of [0.8, 1, 1].entries()) {
    near(half[i], full / 2, 0.05, 'half way through');
    near(whole[i], full, 1e-5, 'in the end');
  }
});
