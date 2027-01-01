// Everything that touches, once all has moved: who meets whom, in which order.

import { isLoose } from '../world/bodies.ts';
import { together } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { collideWalls } from '../field/wall.ts';
import { glowsBurn } from '../beam/beam.ts';
import { clawsCatch } from '../claw/catching.ts';
import { thingsHitSolidBody, dronesBump, structuresBump, rocksBump, shipsBump } from './bumps.ts';
import { dronesLatchOn, shotHits, shotsHitShots } from './shots.ts';

/** Everything touching everything else, once per step, in this order. */
export function collide(world: World): void {
  const ships = world.ships.filter((s) => s.alive),
    solid = world.solidBodies();
  for (const body of solid) thingsHitSolidBody(world, body, ships);
  shipsBump(world, ships);
  const rocks = world.solidAsteroids().filter((a) => !a.held); // (what a claw carries bumps into nothing)
  rocksBump(world, ships, rocks);
  dronesBump(world, rocks);
  structuresBump(world, ships, rocks);
  glowsBurn(world); // (before what it stops gets to the hull)
  dronesLatchOn(world, ships);
  if (world.projectiles.length || world.walls.length)
    together(world, () => {
      clawsCatch(world, ships);
      shotsHitShots(world);
      for (const p of world.projectiles) if (isLoose(p) && !p.tether) shotHits(world, p, ships, solid);
      collideWalls(world);
    });
}
