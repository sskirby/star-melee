// Everything that touches, once all has moved: who meets whom, in which order.

import { isLoose } from '../world/bodies.ts';
import { together } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { collideWalls } from '../field/wall.ts';
import { chargingGlowsDestroy } from '../beam/beam.ts';
import { clawsCatch } from '../claw/catching.ts';
import { thingsHitSolidBody, dronesBump, structuresBump, asteroidsBump, shipsBump } from './bumps.ts';
import { dronesReachHulls, projectileHits, projectilesHitProjectiles } from './projectiles.ts';

/** Everything touching everything else, once per step, in this order. */
export function collide(world: World): void {
  const ships = world.ships.filter((s) => s.alive),
    solid = world.solidBodies();
  for (const body of solid) thingsHitSolidBody(world, body, ships);
  shipsBump(world, ships);
  const asteroids = world.solidAsteroids().filter((a) => !a.carried); // (what a claw carries bumps into nothing)
  asteroidsBump(world, ships, asteroids);
  dronesBump(world, asteroids);
  structuresBump(world, ships, asteroids);
  chargingGlowsDestroy(world); // (before what it stops gets to the hull)
  dronesReachHulls(world, ships);
  if (world.projectiles.length || world.walls.length)
    together(world, () => {
      clawsCatch(world, ships);
      projectilesHitProjectiles(world);
      for (const p of world.projectiles) if (isLoose(p) && !p.tether) projectileHits(world, p, ships, solid);
      collideWalls(world);
    });
}
