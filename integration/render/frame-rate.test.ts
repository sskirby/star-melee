// Things that are smoothed for the eye must move by time passed, not by frames
// drawn, so the game looks the same on a 60 Hz and a 120 Hz display.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import type { Game } from '../../src/app/main.ts';

const NO_KEYS = { thrust: false, left: false, right: false, primary: false, secondary: false };
const near = (a: number, b: number, off: number, what: string) =>
  assert.ok(Math.abs(a - b) <= off, `${what}: ${a}, not ${b}`);
function play(k: Game, frames: number, fps: number): void {
  for (let i = 0; i < frames; i++) k.tick(1 / fps);
}

test('a ship rolls into a turn, and a transforming hull changes shape, as far in the same time at 60 or 120 frames a second', async () => {
  const { game: k } = await openGame();
  const transformer = k.config.ships.find((s) => s.model.type === 'valkyrie')!;
  const run = (fps: number) => {
    k.startMatch({
      ships: [transformer.id, k.config.ships.find((s) => s.id !== transformer.id)!.id],
      humans: [true, true],
      seed: 3,
    });
    k.startsIn = 0; // (past the countdown)
    const [s] = k.world!.ships;
    k.keys.player = (h: number) => (h === 0 ? { ...NO_KEYS, left: true } : NO_KEYS);
    k.setRendering(true);
    k.tick(1 / fps);
    s.mode = 1; // guardian shape, so the hull starts changing
    const view = k.renderer.shipView(s.id)!;
    const turns = () => {
      const out: number[] = [];
      view.model.body.traverse((o) => out.push(o.rotation.y));
      return out;
    };
    // A tenth of a second in, the hull is part-way through changing shape, which is where
    // a difference in speed shows. Its legs fold out: find how far any part has turned since.
    const before = turns();
    play(k, fps / 10, fps);
    const swing = Math.max(...turns().map((y, i) => Math.abs(y - before[i])));
    // After half a second of steady turning the roll has settled.
    play(k, (fps * 4) / 10 - 1, fps);
    return { bank: view.bank, swing };
  };
  const at60 = run(60),
    at120 = run(120);
  assert.ok(Math.abs(at60.bank) > 0.05, 'the ship rolls at all');
  near(at120.bank / at60.bank, 1, 0.05, 'roll');
  assert.ok(at60.swing > 0.3, 'the hull has started changing shape');
  assert.ok(at60.swing < 1, 'and has not finished');
  near(at120.swing / at60.swing, 1, 0.05, 'shape change');
});

test('ships move evenly on a 90 Hz screen, and hold still while the game is paused', async () => {
  const { game: k } = await openGame();
  k.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 3 });
  k.startsIn = 0; // (past the countdown)
  k.setRendering(true);
  const [s] = k.world!.ships;
  Object.assign(s, { x: -1500, y: 1200, vx: 400, vy: 0 });
  play(k, 2, 90); // (the first drawn frame has no step before it to go by)
  const at = () => k.renderer.shipView(s.id)!.obj.position.x;
  const moves = Array.from({ length: 30 }, () => {
    const was = at();
    k.tick(1 / 90);
    return at() - was;
  });
  assert.ok(Math.min(...moves) > 3, 'it moves at all');
  // (One step more or less a frame would be 3.3 of these 4.4 units; the planet's pull changes the speed only a little.)
  assert.ok(Math.max(...moves) - Math.min(...moves) < 0.5, moves.join());
  const was = at();
  k.togglePause();
  play(k, 5, 90);
  assert.equal(at(), was);
  const spot = () => k.renderer.shipSpots(k.world!)[0].x,
    clear = spot();
  s.x += 200; // (not drawn there)
  assert.equal(spot(), clear, 'the pause screen leaves clear where the ship is drawn');
});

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
    if (first)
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
  },
  'a burning beam': (k) => {
    const burner = k.config.ships
      .flatMap((s) => [s.primary, s.secondary])
      .find((a) => a?.type === 'channel' && a.damagePerSecond > 0);
    k.world!.ships[0].channel = burner as NonNullable<typeof k.world>['ships'][0]['channel'];
  },
  'a ramming prow': (k) => {
    const ram = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'buff' && a.ramDamage)!;
    k.world!.ships[0].buff = { ab: ram as never, t: 9 };
  },
  'a jump spooling up': (k) => {
    const jump = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'teleport')! as {
      spoolTime: number;
    };
    k.world!.ships[0].spool = { ab: jump as never, t: jump.spoolTime / 2 };
  },
  'wreckage trailing fire and smoke': (k, first) => {
    if (first)
      k.renderer.explosions.ship(0, 900, 100, '#ffffff', k.renderer.shipView(k.world!.ships[0].id)!.model.body);
  },
  'arcs of an EMP': (k, first) => {
    if (first) for (let i = 0; i < 10; i++) k.renderer.pulses.spawn(0, 900, 200, '#ffffff', 'emp');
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
  'the tip of a burning beam': (k) => {
    const burner = k.config.ships
      .flatMap((s) => [s.primary, s.secondary])
      .find((a) => a?.type === 'channel' && a.damagePerSecond > 0);
    k.world!.ships[0].channel = burner as NonNullable<typeof k.world>['ships'][0]['channel'];
  },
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
  'lightning in a psionic storm': (k) => {
    if (!k.world!.zones.length)
      k.world!.zones.push({
        id: 9998,
        kind: 'zone',
        look: 'storm',
        owner: k.world!.ships[1],
        x: 900,
        y: 900,
        vx: 0,
        vy: 0,
        radius: 200,
        dps: 0,
        damage: 0,
        shredsShots: false,
        t: 9,
        duration: 9,
        acc: {},
        hit: {},
        color: '#ffffff',
        alive: true,
      });
  },
};

for (const [name, start] of Object.entries(FLICKERING))
  test(`${name}: still in a paused picture`, async () => {
    const { game: k } = await openGame(),
      r = k.renderer;
    k.keys.player = () => NO_KEYS;
    k.setRendering(true);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
    k.tick(1 / 60);
    /** Every size, place, turn and opacity in the arena. */
    const look = () => {
      const out: number[] = [];
      r.root.traverse((o) => {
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
    };
    start(k);
    play(k, 6, 60);
    start(k);
    // (Lightning strikes many times a second, but not every frame.)
    const storm = k.world!.zones.map((z) => r.views.get(z.id)!.obj),
      struck = () => storm.every((s) => s.children.length > 1);
    for (let i = 0; i < 300 && !struck(); i++) k.tick(1 / 60);
    assert.ok(struck(), 'no lightning struck');
    k.togglePause();
    k.tick(1 / 60);
    const first = look();
    for (let i = 0; i < 5; i++) {
      k.tick(1 / 60);
      assert.deepEqual(look(), first);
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
  play(k, 18, 60);
  const half = look();
  play(k, 42, 60);
  const whole = look();
  for (const [i, full] of [0.8, 1, 1].entries()) {
    near(half[i], full / 2, 0.05, 'half way through');
    near(whole[i], full, 1e-5, 'in the end');
  }
});
