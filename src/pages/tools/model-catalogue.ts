// What the model gallery shows (src/pages/tools/model-gallery.tsx): every model in the game, by kind, how to build each, and which belong together.

import * as THREE from 'three';
import type { CentralBodyKind, CentralBodyType, Config, DroneType, ShipConfig } from '../../config/types.ts';
import type { PlaceLook } from '../../config/campaign-types.ts';
import { isHullType } from '../../config/hull-names.ts';
import { times, toRadians } from '../../maths/angles.ts';
import { wave } from '../../maths/curves.ts';
import { MINE_COLOR } from '../../sim/abilities/gear.ts';
import { rollTheme } from '../../sim/world/theme.ts';
import { BODY_VIEWS, CORONA, DISC } from '../../render/fx/bodies.ts';
import { PlanetLook } from '../../render/fx/planet.ts';
import { PowerUpMedallion } from '../../render/fx/power-up.ts';
import { HULLS } from '../../render/models/hulls/index.ts';
import { buildShipModel } from '../../render/models/models.ts';
import { hasPlaceModel, placeModel } from '../../render/models/place-models.ts';
import { platformModel } from '../../render/models/platform-model.ts';
import { animateParts, buildDrone, buildProjectile, DRONE_TYPES, PROJECTILE_LOOKS } from '../../render/models/props.ts';
import { buildRock } from '../../render/models/rocks.ts';
import { ROCKS } from '../../render/textures/rockgen.ts';
import { freeTree } from '../../render/dispose.ts';
import { mineModel } from '../../render/views/mine.ts';
import { transportModel } from '../../render/views/transport.ts';
import { wreckModel } from '../../render/views/wreck.ts';
import { inEachPalette } from './palettes.ts';

/** A model that stands in the scene. */
export interface Built {
  root: THREE.Object3D;
  /** How far it reaches from its middle, if not as far as its shapes do. */
  reach?: number;
  /** `worn`: as it is when shot nearly to pieces, for what shows that. */
  update?(time: number, dt: number, worn: boolean): void;
  free(): void;
}

/** What a model has to do with others: "Special: Leech Drone", and the models that this is about. */
export interface Tie {
  label: string;
  text?: string;
  /** Ids of models. */
  to: string[];
}

export interface Model {
  /** What the address says (?only=). That of a ship is the ship's, and any other has a dot in it, which a ship's can't have. */
  id: string;
  name: string;
  /** A word more, under the name. */
  sub?: string;
  /** How it is seen. What lies as in a fight, its top up, turns on a turntable, and can be seen from above. What is upright faces the viewer, and only a drag turns it. What is flat has no other side. */
  stands: 'lying' | 'upright' | 'flat';
  ties: Tie[];
  /** `small`: for a small picture. */
  build(small?: boolean): Built;
}

export type KindId = 'ships' | 'drones' | 'projectiles' | 'planets' | 'stars' | 'asteroids' | 'hazards' | 'places';

export interface ModelKind {
  id: KindId;
  name: string;
  models: Model[];
}

/** How long the flames of engines at rest are. */
const FLAME = 0.45;
/** What is built in arena units is built at about the size that it has in a fight, for its plating and its fine shapes. */
const SHIP_RADIUS = 55,
  BODY_RADIUS = 100;
/** The air around a planet, in its radii. */
const AIR = 1.12;
/** How far each of the others reaches, in its radii. (A corona has faded out before its edge.) */
const REACH: Readonly<Record<Exclude<CentralBodyKind, 'planet'>, number>> = { star: CORONA * 0.75, blackHole: DISC };

/** "listeningPost" and "blackHole" as they are read. */
const inWords = (id: string): string => {
  const words = id
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What is said of one of several that are alike. */
const variation = (i: number, of: number): string | undefined => (of > 1 ? `variation ${i + 1}` : undefined);

const SLOTS = [
  ['primary', 'Primary'],
  ['secondary', 'Special'],
] as const;

/** The ids of the models that an ability of this ship sends out. */
function sentOut(ship: ShipConfig, slot: 'primary' | 'secondary'): string[] {
  const ability = ship[slot];
  if (!ability) return [];
  if (ability.type === 'summon') return isDroneWithModel(ability.drone) ? [`drone.${ability.drone}`] : [];
  if (ability.type !== 'projectile') return [];
  return [ability.look, ...(ability.burst ? ['shard'] : [])]
    .filter((look) => PROJECTILE_LOOKS.includes(look))
    .map((look) => `projectile.${look}`);
}

const isDroneWithModel = (drone: DroneType): boolean => DRONE_TYPES.includes(drone);

/** Every model that there is with this config. */
export function catalogue(config: Config): ModelKind[] {
  const kind = (id: KindId, name: string, models: Model[]): ModelKind => ({ id, name, models });
  return [
    kind('ships', 'Ships', [...config.ships.map(shipOf), ...spareHulls(config)]),
    kind(
      'drones',
      'Drones',
      DRONE_TYPES.map((type) => droneOf(config, type)),
    ),
    kind(
      'projectiles',
      'Projectiles',
      PROJECTILE_LOOKS.map((look) => projectileOf(config, look)),
    ),
    kind(
      'planets',
      'Planets',
      bodiesOf(config, (t) => (t.kind ?? 'planet') === 'planet'),
    ),
    kind(
      'stars',
      'Stars and black holes',
      bodiesOf(config, (t) => (t.kind ?? 'planet') !== 'planet'),
    ),
    kind('asteroids', 'Asteroids', asteroidsOf(config)),
    kind('hazards', 'Hazards and power-ups', hazardsOf(config)),
    kind('places', 'Campaign places', placesOf(config)),
  ].filter(({ models }) => models.length);
}

/** The model with this id, and its kind. */
export function findModel(
  kinds: readonly ModelKind[],
  id: string | null,
): { kind: ModelKind; model: Model } | undefined {
  for (const kind of kinds) {
    const model = kind.models.find((m) => m.id === id);
    if (model) return { kind, model };
  }
}

// ---------------------------------------------------------------- ships

function shipOf(ship: ShipConfig): Model {
  return {
    id: ship.id,
    name: ship.name,
    sub: ship.model.type,
    stands: 'lying',
    ties: SLOTS.flatMap(([slot, label]) => {
      const ability = ship[slot];
      return ability ? [{ label, text: ability.name, to: sentOut(ship, slot) }] : [];
    }),
    build: () => buildShip(ship),
  };
}

function buildShip(ship: Pick<ShipConfig, 'id' | 'model' | 'secondary'>): Built {
  const { root, flames, shield, update } = buildShipModel({ ...ship, radius: SHIP_RADIUS });
  shield.removeFromParent();
  for (const f of flames) f.scale.set(1, FLAME, 1);
  return {
    root,
    update: (time) => update(time),
    free: () => {
      freeTree(root);
      freeTree(shield);
    },
  };
}

/** The hulls that no ship wears: the flagship's, and any that is there for mods. The flagship wears the colours of the ship that it is made from. */
function spareHulls({ ships, campaign }: Config): Model[] {
  const worn = new Set(ships.map((s) => s.model.type)),
    likeIt = ships.find((s) => s.id === campaign.flagship.ship) ?? ships[0];
  return Object.keys(HULLS)
    .filter(isHullType)
    .filter((type) => !worn.has(type))
    .map((type) => ({
      id: `hull.${type}`,
      name: type === 'flagship' ? campaign.flagship.name : inWords(type),
      sub: type,
      stands: 'lying',
      ties: [],
      build: () => buildShip({ ...likeIt, id: type, model: { ...likeIt.model, type } }),
    }));
}

// ---------------------------------------------------------------- drones and projectiles

/** The ships that send this out, with the slot of the ability that does. */
const sendersOf = ({ ships }: Config, id: string) =>
  ships.flatMap((ship) =>
    SLOTS.filter(([slot]) => sentOut(ship, slot).includes(id))
      .slice(0, 1)
      .map(([slot]) => ({ ship, slot })),
  );

/** Which ships a model belongs to, if any. */
const sentBy = (label: string, senders: ReturnType<typeof sendersOf>): Tie[] =>
  senders.length ? [{ label, to: senders.map(({ ship }) => ship.id) }] : [];

const asPart = ({ obj, anim }: NonNullable<ReturnType<typeof buildProjectile>>): Built => ({
  root: obj,
  update: (time, dt) => animateParts(anim, time, dt, 1),
  free: () => freeTree(obj),
});

/** A drone, as the first ship that has such drones sends them out. */
function droneOf(config: Config, type: DroneType): Model {
  const id = `drone.${type}`,
    senders = sendersOf(config, id);
  return {
    id,
    name: inWords(type),
    stands: 'lying',
    ties: sentBy('Launched by', senders),
    build: () => asPart(buildDrone(type, config.game.render.playerColors[0], senders[0]?.ship.model)),
  };
}

/** The look of the mines that the gauntlet's Mine layer leaves, which are no ship's own. */
const LAID_MINE = 'mine';

/** A projectile, as the first ship that fires such ones does. */
function projectileOf(config: Config, look: string): Model {
  const id = `projectile.${look}`,
    senders = sendersOf(config, id),
    [first] = senders;
  const ability = first?.ship[first.slot],
    homes = ability?.type === 'projectile' && !!ability.homing;
  const layer = config.gauntlet.upgrades.find((u) => u.fit?.mineLayer);
  return {
    id,
    name: inWords(look),
    sub: look === LAID_MINE && !first ? layer && `${layer.name} (gauntlet)` : undefined,
    stands: 'lying',
    ties: sentBy('Fired by', senders),
    build: () =>
      asPart(
        buildProjectile(
          look,
          ability?.color ?? MINE_COLOR,
          first?.ship.model,
          homes || look === LAID_MINE ? config.game.render.playerColors[0] : undefined, // (only what flies or lies about for long shows whose it is)
        )!,
      ),
  };
}

// ---------------------------------------------------------------- planets, stars and black holes

/** Every central body of these types, in every one of its palettes. */
function bodiesOf(config: Config, which: (type: CentralBodyType) => boolean): Model[] {
  const bodies = config.game.variety.centralBodyTypes.filter(which).flatMap(inEachPalette);
  return bodies.map((only) => {
    const alike = bodies.filter((b) => b.type === only.type),
      i = alike.indexOf(only);
    return {
      id: `body.${only.type}.${i + 1}`,
      name: inWords(only.type),
      sub: variation(i, alike.length),
      stands: 'flat',
      ties: [],
      build: (small) => buildBody(config, only, i + 1, small),
    };
  });
}

function buildBody({ game }: Config, only: CentralBodyType, seed: number, small = false): Built {
  const { centralBody } = rollTheme({ ...game, variety: { ...game.variety, centralBodyTypes: [only] } }, seed),
    body = { ...centralBody, radius: BODY_RADIUS },
    turn = toRadians(body.rotationSpeed);
  if (body.kind === 'planet') {
    const look = new PlanetLook(body, { lowPower: small });
    return {
      root: look.obj,
      reach: BODY_RADIUS * (body.rings ? 2 : AIR),
      update: (time, dt) => look.update(time, times(turn, dt)),
      free: () => look.dispose(),
    };
  }
  const { obj, spin, update } = BODY_VIEWS[body.kind](body);
  return {
    root: obj,
    reach: BODY_RADIUS * REACH[body.kind],
    update: (time, dt) => {
      spin.rotation.y += times(turn, dt);
      update(time);
    },
    free: () => freeTree(obj),
  };
}

// ---------------------------------------------------------------- what else is in a fight

function asteroidsOf({ game }: Config): Model[] {
  const color = game.variety.centralBodyTypes[0]?.asteroidColors?.[0] ?? '#888888';
  return ROCKS.map(({ kind }, which) => {
    const alike = ROCKS.filter((r) => r.kind === kind);
    return {
      id: `asteroid.${which + 1}`,
      name: inWords(kind),
      sub: variation(alike.indexOf(ROCKS[which]), alike.length),
      stands: 'lying',
      ties: [],
      build: () => {
        const rock = buildRock(which, color, SHIP_RADIUS),
          root = new THREE.Group().add(rock);
        return {
          root,
          reach: 1.25, // (its own shape comes later)
          update: (_time, _dt, worn) => {
            rock.material.emissiveIntensity = worn ? 1 : 0;
          },
          free: () => freeTree(root),
        };
      },
    };
  });
}

function hazardsOf({ game, campaign, missions }: Config): Model[] {
  const lying = (id: string, name: string, sub: string, build: () => Built): Model => ({
    id,
    name,
    sub,
    stands: 'lying',
    ties: [],
    build,
  });
  return [
    lying('hazard.platform', 'Platform', 'orbital defense', () => {
      const { group } = platformModel(campaign.platforms.color);
      return { root: group, free: () => freeTree(group) };
    }),
    lying('hazard.mine', 'Mine', 'of a minefield', () => {
      const { body } = mineModel(campaign.mines.color);
      return { root: body, free: () => freeTree(body) };
    }),
    lying('hazard.transport', 'Transport', 'of a convoy', () => {
      const { body, engines } = transportModel(missions.convoys.color);
      return {
        root: body,
        update: (time) => {
          engines.opacity = 0.7 + 0.25 * wave(time, 9);
        },
        free: () => freeTree(body),
      };
    }),
    lying('hazard.wreck', 'Wreck', 'to tow away', () => {
      const { body } = wreckModel(missions.tugs.color);
      return { root: body, free: () => freeTree(body) };
    }),
    ...game.powerUps.kinds.map(
      (what, i): Model => ({
        id: `power-up.${i + 1}`,
        name: what.name,
        sub: 'power-up',
        stands: 'flat',
        ties: [],
        build: () => {
          const medallion = new PowerUpMedallion(what, 1);
          medallion.update(1, 1, 1);
          return { root: medallion.mesh, reach: 1.5, free: () => freeTree(medallion.mesh) };
        },
      }),
    ),
  ];
}

/** The places of the campaign's map that have a model of their own. */
function placesOf({ campaign }: Config): Model[] {
  const looks = new Set<PlaceLook>(campaign.places.map((p) => p.look).filter(hasPlaceModel));
  return [...looks].map((look) => ({
    id: `place.${look}`,
    name: look === 'call' ? 'Call for help' : inWords(look),
    stands: 'upright',
    ties: [],
    build: () => {
      const root = placeModel(look, 1);
      return { root, free: () => freeTree(root) };
    },
  }));
}
