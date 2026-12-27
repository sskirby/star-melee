// Which view draws which kind of thing.

import type { Asteroid, Convoy, Drone, Gate, Hazard, Hulk, Mine, Part, Platform, PowerUp, Projectile, Ship, Transport, Wall, Ward, Well, World, Zone } from '../sim.ts';
import { AsteroidView } from './asteroid.ts';
import { FireView, FlakView, FoldView, StormView, TearView, WallView, WellView } from './fields.ts';
import { GateView } from './gate.ts';
import { HazardView } from './hazard.ts';
import { HulkView } from './hulk.ts';
import { MineView } from './mine.ts';
import { PartView } from './part.ts';
import { PlatformView } from './platform.ts';
import { PowerUpView } from './power-up.ts';
import { ClawView } from './claw.ts';
import { DecoyView, PropView, shotSize } from './props.ts';
import { ShipView } from './ship.ts';
import { ConvoyView, TransportView } from './transport.ts';
import { WardView } from './ward.ts';
import { launcherOf, type EntityView, type ViewHost } from './view.ts';

export { AsteroidView, rockLook } from './asteroid.ts';
export { ShipView } from './ship.ts';
export { hot, STATUS_COLORS, type EntityView, type GlowMesh, type SolidMesh, type ViewHost } from './view.ts';

/** Anything the renderer draws for a World. */
export type Drawable = Ship | Asteroid | Projectile | Drone | Well | Zone | Wall | Hazard | PowerUp | Gate | Platform | Convoy | Transport | Mine | Part | Hulk | Ward;

/** Everything in the world that gets a view, in the order the views are updated. */
export function drawables(world: World): Drawable[] {
  return [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones, ...(world.wells ?? []), ...(world.zones ?? []), ...(world.walls ?? []), ...(world.hazards ?? []), ...(world.powerUps ?? []), ...world.gates, ...world.platforms, ...world.convoys, ...world.transports, ...world.mines, ...world.parts, ...world.hulks, ...world.wards];
}

/** Build the view for something that has just appeared. */
export function makeView(host: ViewHost, e: Drawable): EntityView<Drawable> {
  const view = build(host, e) as EntityView<Drawable> | undefined;
  if (!view) throw new Error(`nothing draws a ${String(e.kind)}`); // only another browser's world could hold one
  return view;
}

/**
 * What the view of `e` is built from: everything its constructor reads, except the id and what `update` keeps up
 * with (the colour of a shot or drone and its player's, which an effector changes). A view fits any other
 * thing with the same id and the same answer here, and must be rebuilt for one with another (Renderer.refitViews).
 */
export function builtFrom(e: Drawable): string {
  switch (e.kind) {
    case 'ship': return [e.kind, e.player, e.nth].join();
    case 'gate': return [e.kind, e.player].join();
    case 'hulk': return [e.kind, e.r].join();
    case 'ward': return [e.kind, e.r, e.look.id].join();
    case 'platform': return [e.kind, e.side, e.r, e.spec.range, e.spec.color].join();
    case 'part': return [e.kind, e.name, e.r].join();
    case 'convoy': return [e.kind, e.x, e.y, e.angle, e.length].join();
    case 'mine': return [e.kind, e.r, e.spec.trigger, e.spec.color].join();
    case 'transport': return [e.kind, e.r, e.spec.color].join();
    case 'asteroid': return [e.kind, e.r].join();
    case 'well': return [e.kind, e.color, e.radius, e.r].join();
    case 'zone': return [e.kind, e.look, e.color, e.radius].join();
    case 'wall': return [e.kind, e.color, e.dx, e.dy].join();
    case 'hazard': return [e.kind, e.type].join();
    case 'powerUp': return [e.kind, e.r, JSON.stringify(e.what)].join();
    case 'drone': return [e.kind, e.type, e.r, launcherOf(e).id].join();
    case 'projectile': return [e.kind, e.look, shotSize(e), launcherOf(e).id].join();
  }
}

function build(host: ViewHost, e: Drawable) {
  switch (e.kind) {
    case 'ship': return new ShipView(host, e);
    case 'asteroid': return new AsteroidView(host, e);
    case 'well': return new WellView(host, e);
    case 'zone': return new ({ flak: FlakView, fire: FireView, storm: StormView, tear: TearView, fold: FoldView }[e.look] ?? StormView)(host, e);
    case 'wall': return new WallView(host, e);
    case 'hazard': return new HazardView(host, e);
    case 'powerUp': return new PowerUpView(host, e);
    case 'gate': return new GateView(host, e);
    case 'platform': return new PlatformView(host, e);
    case 'part': return new PartView(host, e);
    case 'convoy': return new ConvoyView(host, e);
    case 'mine': return new MineView(host, e);
    case 'hulk': return new HulkView(host, e);
    case 'ward': return new WardView(host, e);
    case 'transport': return new TransportView(host, e);
    case 'drone': return e.type === 'decoy' ? new DecoyView(host, e) : new PropView(host, e);
    case 'projectile': return e.look === 'claw' ? new ClawView(host, e) : new PropView(host, e);
  }
}
