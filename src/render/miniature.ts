// The two little fights on the How to play screen: a star's flare shutting a ship down, and a black hole's jets
// flinging one away, over and over. It is the real game: a World of its own with one ship in it (HazardScenario), drawn
// by a Renderer of its own (Miniature), so it always looks and goes as it does in a fight, tweaks and all.
//
// A page can have only so many GPU contexts, and one costs a lot to set up, so a miniature borrows the game's. It
// draws in a corner of the big canvas just before the game draws its frame over that, and copies the corner to its
// own small canvas on the page.

import * as THREE from 'three';
import { radians, times, turnIn } from '../maths/angles.ts';
import { EARLY } from './draw-pace.ts';
import { Renderer } from './render.ts';
import { Fight } from '../sim/fight.ts';
import type { World } from '../sim/world/world.ts';
import type { Config, FittedShip, GameConfig } from '../config/types.ts';

export type MiniatureHazard = 'flare' | 'jets';

/** Size on the page, in CSS pixels. */
export const MINIATURE = { width: 108, height: 72 } as const;
/** Pictures a second: enough at this size, and half the work on most screens. */
const FPS = 30;
/** How much of the arena it shows from top to bottom, and how far beside the body's surface its middle is, in arena units. */
const VIEW_HEIGHT = 380,
  VIEW_BESIDE = 150;
/** Ships are too small to make out at this size, so this one is as much bigger than life. */
const SHIP_SCALE = 1.7;
const SHIP = 'talon_interceptor';
/** Seconds of the warning that are shown, and seconds from when the hazard lets go until it all starts again. */
const WARNING_SHOWN = 2,
  AFTERMATH = 2.4;
/** When who wants no motion sees it stand still: this long after the hazard let go, with the ship in it. */
const STILL_AT = 0.2;
/** The ship drifts across the hazard's path, and is in the middle of it as the hazard lets go. */
const SHIP_BESIDE = 130,
  SHIP_SPEED = 66;

/** The kind of body that has each hazard, and the seed that gives it its looks. */
const STAGED = {
  flare: { kind: 'star', seed: 11 },
  jets: { kind: 'blackHole', seed: 7 },
} as const;

/** The game's rules with nothing in the arena but a central body of the kind that has this hazard, which pulls at nothing, under a plain sky. */
function stage(game: GameConfig, hazard: MiniatureHazard): GameConfig {
  return {
    ...game,
    asteroids: { ...game.asteroids, count: [0, 0] },
    powerUps: { ...game.powerUps, enabled: false },
    physics: { ...game.physics, gravitationalConstant: 0 },
    variety: {
      ...game.variety,
      centralBodyTypes: game.variety.centralBodyTypes.filter((t) => t.kind === STAGED[hazard].kind && t.weight !== 0),
    },
    render: {
      ...game.render,
      nebulaPalettes: [],
      galaxyCount: 0,
      distantGalaxyCount: 0,
      starCount: Math.min(game.render.starCount, 300),
      startHighlightSeconds: 0,
    },
  };
}

/** Whether this game has the hazard at all: a mod may have taken it out. */
export function hasHazard({ game, ships }: Config, hazard: MiniatureHazard): boolean {
  const { solarFlares, ionJets } = game.centralBody;
  return (
    ships.length > 0 &&
    !!(hazard === 'flare' ? solarFlares : ionJets) &&
    stage(game, hazard).variety.centralBodyTypes.length > 0
  );
}

/** What happens in a miniature: a ship flies into the path of a hazard that is about to let go, and is caught. */
export class HazardScenario {
  readonly game: GameConfig;
  readonly hazard: MiniatureHazard;
  private ship: FittedShip;
  world!: Fight;
  /** Seconds since the hazard let go, below 0 before that. */
  since!: number;
  /** Time passed that the world has not been stepped for yet. */
  private acc = 0;

  constructor({ game, ships }: Config, hazard: MiniatureHazard) {
    this.game = stage(game, hazard);
    this.hazard = hazard;
    const ship = ships.find((s) => s.id === SHIP) ?? ships[0];
    // (Its engine burns, so that one sees it go out, but hardly moves it.)
    this.ship = { ...ship, radius: ship.radius * SHIP_SCALE, thrust: 1 };
    this.restart();
  }

  private restart(): void {
    this.world = new Fight(this.game, [this.ship], { seed: STAGED[this.hazard].seed, endless: true });
    const {
      hazards: [h],
      ships: [s],
      centralBody: at,
    } = this.world;
    const { solarFlares, ionJets } = this.game.centralBody;
    const duration = this.hazard === 'flare' ? solarFlares!.warning : ionJets!.warning,
      warning = Math.min(WARNING_SHOWN, duration);
    // The jets turn meanwhile: they start as far back as brings them level when they fire.
    const angle =
      this.hazard === 'flare' ? radians(0) : times(turnIn(ionJets!.precessionDegreesPerSecond, warning), -1);
    Object.assign(h, { phase: 'warning', t: warning, duration, angle });
    Object.assign(s, {
      x: at.x + at.r + SHIP_BESIDE,
      y: at.y - SHIP_SPEED * warning,
      vx: 0,
      vy: SHIP_SPEED,
      angle: radians(Math.PI / 2),
    });
    this.since = -warning;
  }

  /** Let time pass. Says whether it has started again from the top. */
  play(dt: number): boolean {
    for (this.acc += dt; this.acc >= this.world.dt; this.acc -= this.world.dt) this.step();
    if (this.since < AFTERMATH) return false;
    this.restart();
    return true;
  }

  /** Go straight to the moment that shows it best. (The sparks of what happened on the way would hang in the air there, over the ship.) */
  toStill(): void {
    while (this.since < STILL_AT) this.step();
    this.world.drainEvents();
  }

  private step(): void {
    this.world.step([{ thrust: true }]);
    this.since += this.world.dt;
  }
}

export class Miniature extends Renderer {
  override readonly marks = false;
  private scenario: HazardScenario;
  private picture: HTMLCanvasElement;
  /** The game's own renderer, now: it is replaced when the config changes. */
  private main: () => Renderer;
  /** Whether the player wants no motion. It can change meanwhile. */
  private lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** Seconds since the last picture. */
  private due = Infinity;
  private viewport = new THREE.Vector4();

  /** `picture`: the canvas to show it on. */
  constructor(picture: HTMLCanvasElement, config: Config, hazard: MiniatureHazard, main: () => Renderer) {
    const scenario = new HazardScenario(config, hazard),
      { canvas, gl, scene } = main();
    super(canvas, scenario.game, { gl, environment: scene.environment });
    this.scenario = scenario;
    this.picture = picture;
    this.main = main;
    if (this.lessMotion.matches) scenario.toStill();
    this.setTheme(scenario.world.theme);
  }

  override get windowHeight(): number {
    return MINIATURE.height;
  }

  override resize(): void {
    this.followDensity();
    this.sizeView(MINIATURE.width, MINIATURE.height);
  }

  /** The game has made the environment map: a second one would take as long. */
  override prepare(): void {
    this.scene.environment = this.main().scene.environment;
  }

  override updateCamera(world: World | null): void {
    if (world)
      Object.assign(this.view, {
        x: world.centralBody.x + world.centralBody.r + VIEW_BESIDE,
        y: world.centralBody.y,
        h: VIEW_HEIGHT,
      });
  }

  /** `dt` seconds have passed: draw the next picture, if it is time for one and it is in sight. Call it before the game draws its frame, which covers what this leaves on the big canvas. */
  show(dt: number): void {
    this.due += dt;
    if (this.due < (1 - EARLY) / FPS) return;
    const passed = this.lessMotion.matches ? 0 : Math.min(this.due, 0.1);
    this.due = 0;
    if (!this.isInSight()) return;
    if (this.scenario.play(passed)) this.cut(this.scenario.world, new Map());
    this.drawInCorner(passed);
  }

  private isInSight(): boolean {
    const { top, bottom } = this.picture.getBoundingClientRect();
    return bottom >= 0 && top <= window.innerHeight;
  }

  /** Draw the fight in a corner of the big canvas, and copy that to the small one. */
  private drawInCorner(passed: number): void {
    const { gl, picture } = this;
    gl.getViewport(this.viewport);
    const ratio = gl.getPixelRatio(),
      w = Math.floor(MINIATURE.width * ratio),
      h = Math.floor(MINIATURE.height * ratio);
    gl.setViewport(0, 0, w / ratio, h / ratio); // (whole pixels, as three.js may round a part of one up)
    try {
      this.render(this.scenario.world, passed);
    } finally {
      gl.setViewport(this.viewport);
    }
    if (picture.width !== w || picture.height !== h) Object.assign(picture, { width: w, height: h });
    picture.getContext('2d')?.drawImage(gl.domElement, 0, gl.domElement.height - h, w, h, 0, 0, w, h);
  }
}
