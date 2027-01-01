// Computer pilots fly whatever ships the checks of the config let through.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { Config, Json, TweakFiles } from '../../../src/config/types.ts';
import { fsRead } from '../config/schema.set-up.ts';
const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
const TALON = 'config/ships/talon_interceptor.json';

const GAME = 'config/game.json';

/** Every object, list and value inside `v`, by path. */
function* pathsIn(v: Json, path: (string | number)[] = []): Generator<(string | number)[]> {
  if (path.length) yield path;
  if (v && typeof v === 'object')
    for (const k of Object.keys(v)) yield* pathsIn(v[k], [...path, Array.isArray(v) ? Number(k) : k]);
}

test('whatever the checks let through can be fought with', () => {
  // One thing changed at a time, picked at random (from a fixed seed): left out, or a number at an extreme.
  const index = fsRead('config/ships/index.json'),
    { ships } = load({});
  const rng = makeRng(129),
    any = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  let fights = 0;
  for (let i = 0; fights < 150; i++) {
    const id: string = any(index.ships),
      file = i % 3 ? `config/ships/${id}.json` : GAME;
    const changed = fsRead(file);
    // (Looks don't change a fight.)
    const path = any([...pathsIn(changed)].filter(([top]) => !['render', 'jokes', 'model'].includes(String(top))));
    const parent = path.slice(0, -1).reduce((v, k) => v[k], changed),
      key = path.at(-1)!;
    const value = typeof parent[key] === 'number' ? any([undefined, 0, 1e-6, 5, -parent[key], 500, 1e6]) : undefined;
    if (value !== undefined) parent[key] = value;
    else if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];

    const what = `${file} ${path.join('.')} = ${value}`;
    // (With the one ship on the list, as reading and checking all of them every time takes longer than the fight.)
    let config: Config;
    try {
      config = loadConfig((p) =>
        p === file ? changed : p === 'config/ships/index.json' ? { ...index, ships: [id] } : fsRead(p),
      );
    } catch (e) {
      const { name, message, stack } = e as Error;
      assert.equal(name === 'Error' && /^config\//.test(message), true, `${what}: ${stack}`);
      continue;
    }
    fights++;
    const [ship] = config.ships,
      foe = any(ships);
    const world = new World(config.game, [ship, foe.id === id ? ship : foe], { seed: i });
    const pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000 && world.time < 6; i++) world.step(pilots.map((p) => p.update()));
    assert.ok(world.time >= 6, `${what}: the clock stands still`);
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones])
      assert.ok([o.x, o.y, o.vx, o.vy].every(Number.isFinite), `${what}: a ${o.kind} is nowhere`);
  }
});

test('the biggest numbers allowed can be fought with', () => {
  for (const patch of [{ mass: 1e30 }, { thrust: 1e30 }, { radius: 1e30 }, { primary: { mass: 1e30 } }]) {
    const { game, ships } = load({ [TALON]: patch });
    const ship = ships.find((s) => s.id === 'talon_interceptor')!;
    const world = new World(game, [ship, ship], { seed: 2 }),
      pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000; i++) world.step(pilots.map((p) => p.update()));
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles])
      assert.ok([o.x, o.y].every(Number.isFinite), `${JSON.stringify(patch)}: a ${o.kind} is nowhere`);
  }
});
