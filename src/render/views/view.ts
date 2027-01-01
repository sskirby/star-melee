// What the renderer keeps for each thing in the world: one view per entity,
// which builds its meshes when the thing first appears, poses them every frame
// and frees them when it is gone. Each kind of thing has its own view class in
// this folder; `makeView` in index.ts picks the one for an entity.

import * as THREE from 'three';
import type { AbilityFx } from '../fx/auras.ts';
import type { FxHost } from '../fx/beams.ts';
import type { Clouds } from '../fx/clouds.ts';
import type { ShipModel } from '../models/models.ts';
import type { HullSeats } from './hull-seats.ts';
import type { RockKind } from '../textures/rockgen.ts';
import type { ShipYard } from '../models/ship-yard.ts';
import type { Drone, Projectile, Ship, World } from '../../sim/world/world.ts';
import type { Theme } from '../../sim/world/theme.ts';
import type { Color, GameConfig, StatusKind } from '../../config/types.ts';

/** One entity's meshes and how they follow it. */
export interface EntityView<E> {
  /** For a view too slow to make afresh: the thing is at another moment of the fight now, and nothing that followed from the last frame does. */
  cut?(): void;
  /** The top of this view's meshes. The renderer moves it to the entity's position before `update`. */
  obj: THREE.Object3D;
  /** The part of `obj` that beams are drawn up to (hullAlong), for a thing big enough for it to show. */
  hull?: THREE.Object3D;
  /** Pose the meshes for this frame. `frameDt` is the seconds since the last drawn frame. */
  update(e: E, world: World, frameDt: number): void;
  /**
   * Stop and free what would otherwise live on: effects the view runs and
   * GPU buffers nothing else will release (`freeTree`). The renderer has
   * already taken `obj` out of the scene. Shared shapes and cached materials
   * are not the view's to free: they are marked with `markShared`.
   */
  dispose(): void;
}

/** What a piece of a broken asteroid has from the rock it came from. */
export interface RockLook {
  kind: RockKind;
  color: THREE.Color;
}

/** What a view needs from the renderer to build and animate itself. */
export interface ViewHost {
  /** Views add their meshes here. */
  root: THREE.Object3D;
  /** How many arena units a CSS pixel on the screen is, for what stays the same size however far the camera is. */
  pixel: number;
  /** Whether ships carry their players' marks here: not where one is only shown off. */
  marks: boolean;
  game: GameConfig;
  theme: Theme;
  /** Asteroid id -> the look it has from its parent, for the pieces of rocks broken since the last frame. */
  rockPieces: ReadonlyMap<number, RockLook>;
  /** Flak bursts and burning exhaust, each kind drawn as one batch. */
  clouds: Clouds;
  /** Shapes shared by everything simple enough not to need its own. */
  geo: { bolt: THREE.BufferGeometry; flash: THREE.BufferGeometry };
  /** The renderer's own random numbers (never the simulation's). */
  rng: () => number;
  /** Set `count` sparks flying. For a steady stream, ask an `Emission` (src/render/emission.ts) how many are due this frame. */
  spawnParticles(
    x: number,
    y: number,
    count: number,
    color: Color,
    speed: number,
    life: number,
    baseVx?: number,
    baseVy?: number,
  ): void;
  /** A shared material for this colour: `glow` adds light, `solid` is lit metal. */
  material(color: Color, kind: 'glow' | 'solid'): THREE.Material;
  /** Ships drawn in full although cloaked: a player's own, while a local match is paused, so they can find it. */
  revealCloaked: ReadonlySet<number>;
  /** Each player's colour in this fight. One it has none for is drawn white. */
  colors: readonly Color[];
  /** Whether two teams fight in it, whose rings differ in shape. */
  teamed: boolean;
  /** The players flying from this screen. */
  ownSeats: ReadonlySet<number>;
  /** The players that people fly, on any screen, rather than the computer: a ring closes in on their ships at the start of a fight. */
  people: ReadonlySet<number>;
  /** Whether two or more people fly in the fight, here or online: the ships' markers may be there only then (marksShown, src/settings/settings.ts). */
  severalFly: boolean;
  /** The one of them who is gone, for whom the computer flies meanwhile (OnlineGauntlet.wingman): the ring stays away from their ship. Those who watch hear of it only once each fight is there. */
  wingman: number | null;
  /** The players whose ships are pointed out all through the fight, with a bright ring, while the others' are dimmed. Null: nobody's. */
  pointedOut: ReadonlySet<number> | null;
  /** What to add to the fight's clock for the seconds since its last countdown started, through which that clock stands still: what points out the ships plays meanwhile. */
  waited: number;
  /** Those of them who can steer now: none in a replay or once the duel is over. */
  steered: ReadonlySet<number>;
  /** Ability looks on and around ships (src/render/fx/auras.ts). */
  abilityFx: AbilityFx;
  /** Where a ship's model comes from. */
  shipYard: ShipYard;
  /** The model a ship is drawn with, made now if it isn't in the arena yet. */
  modelOf(ship: Ship): ShipModel;
  /** The seats on its hull as drawn. */
  seatsOn(ship: Ship): HullSeats;
  /** What the beam effects (src/render/fx/beams.ts) draw with. */
  fxHost: FxHost;
}

/** The ship a shot or drone came from, whose hull it is drawn with. One subverted by an effector has another owner now. */
export const launcherOf = (e: Drone | Projectile): Ship => e.launcher ?? e.owner;

export type GlowMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
export type SolidMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/** A color pushed above 1.0 so the bloom pass picks it up. */
export const hot = (c: THREE.ColorRepresentation, k = 2.5) => new THREE.Color(c).multiplyScalar(k);

/** The colour of each status effect: of its look round the ship, its sparks and the words by its ship's box. */
export const STATUS_COLORS: Record<StatusKind, Color> = {
  shutdown: '#ffb020',
  freeze: '#bfe8ff',
  invert: '#ff4fd0',
  scramble: '#ff6a70',
};
