// Computer pilots fly whatever ships the checks of the config let through.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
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

const INDEX = 'config/ships/index.json';

/** Takes this out of a list or an object. */
function leaveOut(parent: Json, key: string | number): void {
  if (Array.isArray(parent)) parent.splice(Number(key), 1);
  else delete parent[key];
}

/**
 * One thing of the game, or of one of its ships, changed and picked at random: left out, or a number at an extreme. The
 * ship it was picked for, the file, that file as changed, and what was done.
 */
function oneChange(any: <T>(list: readonly T[]) => T, i: number) {
  const id: string = any(fsRead(INDEX).ships),
    file = i % 3 ? `config/ships/${id}.json` : GAME;
  const changed = fsRead(file);
  // (Looks don't change a fight.)
  const path = any([...pathsIn(changed)].filter(([top]) => !['render', 'jokes', 'model'].includes(String(top))));
  const parent = path.slice(0, -1).reduce((v, k) => v[k], changed),
    key = path.at(-1)!;
  const value = typeof parent[key] === 'number' ? any([undefined, 0, 1e-6, 5, -parent[key], 500, 1e6]) : undefined;
  if (value === undefined) leaveOut(parent, key);
  else parent[key] = value;
  return { id, file, changed, what: `${file} ${path.join('.')} = ${value}` };
}

/** The config with that change, and only that ship on the list: null if the checks refuse it, which they must say in so many words. */
function checked({ id, file, changed, what }: ReturnType<typeof oneChange>): Config | null {
  // (With the one ship on the list, as reading and checking all of them every time takes longer than the fight.)
  try {
    return loadConfig((p) => (p === file ? changed : p === INDEX ? { ...fsRead(INDEX), ships: [id] } : fsRead(p)));
  } catch (e) {
    const { name, message, stack } = e as Error;
    assert.equal(name === 'Error' && /^config\//.test(message), true, `${what}: ${stack}`);
    return null;
  }
}

/** Computer pilots fight with the ship for 6 seconds, and the clock runs on and everything stays somewhere. */
function assertCanBeFought({ game, ships: [ship] }: Config, foe: Config['ships'][number], seed: number, what: string) {
  const world = new Fight(game, [ship, foe.id === ship.id ? ship : foe], { seed });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  for (let i = 0; i < 2000 && world.time < 6; i++) world.step(pilots.map((p) => p.update()));
  assert.ok(world.time >= 6, `${what}: the clock stands still`);
  for (const o of [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones])
    assert.ok([o.x, o.y, o.vx, o.vy].every(Number.isFinite), `${what}: a ${o.kind} is nowhere`);
}

/** So many such changes that the checks let through, one after the other, with the config that each leaves. */
function* allowedChanges(count: number, any: Parameters<typeof oneChange>[0]) {
  let found = 0;
  for (let i = 0; found < count; i++) {
    const change = oneChange(any, i),
      config = checked(change);
    if (!config) continue;
    found++;
    yield { config, seed: i, what: change.what };
  }
}

test('whatever the checks let through can be fought with', () => {
  // One thing changed at a time, picked at random (from a fixed seed).
  const { ships } = load({});
  const rng = makeRng(129),
    any = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  for (const { config, seed, what } of allowedChanges(150, any)) assertCanBeFought(config, any(ships), seed, what);
});

for (const [what, patch] of [
  ['mass', { mass: 1e30 }],
  ['thrust', { thrust: 1e30 }],
  ['radius', { radius: 1e30 }],
  ['mass of a shot', { primary: { mass: 1e30 } }],
] as const) {
  test(`a ship with the biggest ${what} allowed can be fought with`, () => {
    const { game, ships } = load({ [TALON]: patch });
    const ship = ships.find((s) => s.id === 'talon_interceptor')!;
    const world = new Fight(game, [ship, ship], { seed: 2 }),
      pilots = world.ships.map((s) => new AIPilot(world, s));
    for (let i = 0; i < 2000; i++) world.step(pilots.map((p) => p.update()));
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles])
      assert.ok([o.x, o.y].every(Number.isFinite), `a ${o.kind} is nowhere`);
  });
}
