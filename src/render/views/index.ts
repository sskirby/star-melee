// Which view draws which kind of thing in a World (things.ts).

import type { Thing } from '../../sim/world/things.ts';
import { AsteroidView } from './asteroid.ts';
import { FireView, FlakView, WayBackView, StormView, TearView, WallView, WellView } from './fields.ts';
import { GateView } from './gate.ts';
import { HazardView } from './hazard.ts';
import { WreckView } from './wreck.ts';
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
export { STATUS_COLORS, type EntityView, type GlowMesh, type SolidMesh, type ViewHost } from './view.ts';

/** How a kind of thing is drawn. */
interface Drawn<T> {
  view: (host: ViewHost, e: T) => EntityView<T>;
  /**
   * What the view is built from: everything its constructor reads, except the id and what `update` keeps up
   * with (the colour of a shot or drone and its player's, which an effector changes). A view fits any other
   * thing with the same id and the same answer here, and must be rebuilt for one with another (Renderer.refitViews).
   */
  from: (e: T) => unknown[];
}

const ZONES = { flak: FlakView, fire: FireView, storm: StormView, tear: TearView, wayBack: WayBackView };

const VIEWS: { [K in Thing['kind']]: Drawn<Extract<Thing, { kind: K }>> } = {
  ship: { view: (host, e) => new ShipView(host, e), from: (e) => [e.player, e.nth] },
  asteroid: { view: (host, e) => new AsteroidView(host, e), from: (e) => [e.r] },
  projectile: {
    view: (host, e) => (e.look === 'claw' ? new ClawView(host, e) : new PropView(host, e)),
    from: (e) => [e.look, shotSize(e), launcherOf(e).id],
  },
  drone: {
    view: (host, e) => (e.type === 'decoy' ? new DecoyView(host, e) : new PropView(host, e)),
    from: (e) => [e.type, e.r, launcherOf(e).id],
  },
  well: { view: (host, e) => new WellView(host, e), from: (e) => [e.color, e.radius, e.r] },
  zone: { view: (host, e) => new (ZONES[e.look] ?? StormView)(host, e), from: (e) => [e.look, e.color, e.radius] },
  wall: { view: (host, e) => new WallView(host, e), from: (e) => [e.color, e.dx, e.dy] },
  hazard: { view: (host, e) => new HazardView(host, e), from: (e) => [e.type] },
  powerUp: { view: (host, e) => new PowerUpView(host, e), from: (e) => [e.r, JSON.stringify(e.what)] },
  gate: { view: (host, e) => new GateView(host, e), from: (e) => [e.player] },
  platform: { view: (host, e) => new PlatformView(host, e), from: (e) => [e.side, e.r, e.spec.range, e.spec.color] },
  convoy: { view: (host, e) => new ConvoyView(host, e), from: (e) => [e.x, e.y, e.angle, e.length] },
  transport: { view: (host, e) => new TransportView(host, e), from: (e) => [e.r, e.spec.color] },
  mine: { view: (host, e) => new MineView(host, e), from: (e) => [e.r, e.spec.trigger, e.spec.color] },
  part: { view: (host, e) => new PartView(host, e), from: (e) => [e.name, e.r] },
  wreck: { view: (host, e) => new WreckView(host, e), from: (e) => [e.r] },
  ward: { view: (host, e) => new WardView(host, e), from: (e) => [e.r, e.look.id] },
};
/** How this thing is drawn: undefined for a kind that only another browser's world could hold. */
const drawn = (e: Thing) => (Object.hasOwn(VIEWS, e.kind) ? (VIEWS[e.kind] as Drawn<Thing>) : undefined);

/** Build the view for something that has just appeared. */
export function makeView(host: ViewHost, e: Thing): EntityView<Thing> {
  const how = drawn(e);
  if (!how) throw new Error(`nothing draws a ${String(e.kind)}`);
  return how.view(host, e);
}

/** What the view of `e` is built from (Drawn.from), to compare with another's. */
export const builtFrom = (e: Thing): string => [e.kind, ...(drawn(e)?.from(e) ?? [])].join();
