// Paints the campaign's map: the galaxy under a grid of hexes that lies tilted, its far side smaller, dark cloud over what is unexplored, and every place the
// player knows of with its name and the fact that matters written on it. It draws on a canvas of its own with the plain
// 2D context, and only when something changed. Its pictures of places, ships, planets and rocks: src/render/models/portraits.ts,
// and how they are put on a canvas: src/campaign/ui/campaign-pictures.ts. Its clouds: src/campaign/ui/map-clouds.ts. Its sky: src/render/textures/skygen.ts.
// src/campaign/ui/map-panel.tsx puts it on the page.

import { makeRng, clamp, type Rng } from '../../maths/util.ts';
import { approach, lerp } from '../../maths/curves.ts';
import { FULL_TURN, QUARTER_TURN, angleOf, turned, type Radians } from '../../maths/angles.ts';
import { hexCentre, hexDistance, hexesOf, sameHex, WAY_COUNT, type Hex } from '../../maths/hex.ts';
import { factOf, sureGuardsOf } from '../campaign-words.ts';
import { brokenShip, glow, GOODS, picture } from './campaign-pictures.ts';
import { cardOf, couldBe, hasSpot } from '../quests.ts';
import { factionCard, factionsOf, type FactionState, ownerOf } from '../factions.ts';
import { EMPTY_SPACE, NEBULA_KINDS, SKY_H, SKY_W, type SkySpec } from '../../render/textures/skygen.ts';
import { runBands } from '../../render/textures/texture-jobs.ts';
import { skyPalettes } from '../../render/views/sky.ts';
import type { Campaign, Place } from '../campaign.ts';
import { type Mover, movesOf, wayOf, wayShown } from '../dominion.ts';
import { hasPlaceModel } from '../../render/models/place-models.ts';
import { CLOUD_REACH, cloudOver, lightning, type CloudLook } from './map-clouds.ts';
import type { Portraits } from '../../render/models/portraits.ts';
import type { Terrain } from '../terrain.ts';
import type { CampaignTerrain } from '../../config/campaign-types.ts';
import type { Color, GameConfig, ShipConfig } from '../../config/types.ts';
import { reportSurvived } from '../../telemetry/telemetry.ts';
import { isCharted, waysInReach } from '../ark-moves.ts';
import { probeWay, probeWayToward } from '../probes.ts';
import { questsOf, type QuestState } from '../quest-state.ts';
import { SIZES } from '../../config/campaign-rules.ts';

/** What the map shows. */
export interface MapView {
  campaign: Campaign;
  /** The hex the player is looking at. */
  cursor: Hex;
  /** The player is picking a way for a probe. */
  probing?: boolean;
  /** Without the names and facts, for which a small map has no room. */
  wordless?: boolean;
  game: GameConfig;
  ships: readonly ShipConfig[];
  portraits: Portraits;
}

/** The least size of a hex, in CSS pixels from its middle to a corner: a finger has to hit it, and its words to fit. (At the front, where the map is largest.) A map that needs more room than there is can be scrolled. */
const LEAST_HEX = 27;
/** Around the map, in hexes, and what more there is above it for what stands on the farthest row. */
const MARGIN = 0.35,
  HEADROOM = 0.35;
/** How large the far side is drawn, the near one being 1, and how much of its depth the tilt leaves. */
const FAR = 0.78,
  TILT = 0.92;
/** How far above its hex a thing hovers, in hexes, which its shadow shows. */
const HOVER = 0.16;
/** How large the model of a place is drawn, in hexes. */
const PLACE_SIZE = 1.52;
/** How far above and beside the middle of a hex the fact over its place reaches, and from where up, in hexes. */
const FACT = { from: 0.45, to: 0.95, beside: 0.6 };
/** How fast fog goes and the ark flies, as the rate of `approach`. */
const RATE = 5;
/** How many rows of pixels the sky is painted in: it is small, and dimmed. */
const SKY_ROWS = 540;
/** How dark the galaxy is behind the hexes, and how dark the unexplored part. */
const DIMMED = 'rgba(4,7,15,0.25)',
  CLOUD = 'rgba(3,5,12,0.9)';
const OURS = '#5fd68a',
  DANGER = '#ff9a80',
  REACH = '#7fbeff',
  INK = '#dfe6f3';
/** The signals that are tracked down, for quest cards that have more than one at once. */
const SIGNALS = [
  { line: '#8fe9ff', fill: 'rgba(110,225,255,0.24)' },
  { line: '#e3a6ff', fill: 'rgba(205,120,255,0.24)' },
] as const;
/** The clouds of terrain, and how many of their dots go in a hex: they are soft. */
const CLOUDS: Partial<Record<CampaignTerrain['look'], CloudLook>> = {
    nebula: 'nebula',
    storm: 'cyclone',
    belt: 'dust',
  },
  DOTS_IN_HEX = 34;
/** How many rocks lie in a hex of a belt, the least and most they are across, in hexes (many are small, few large), and how far from its middle they lie. */
const ROCKS_IN_HEX = 24,
  ROCK = { least: 0.07, most: 0.33, within: 0.84 };
/** The part of a storm's hexes that lightning strikes in, and how a bolt is drawn, from its glow to its core: how wide, in hexes. */
const STRUCK = 0.7,
  BOLT = [
    { wide: 0.16, color: 'rgba(120,90,255,0.22)' },
    { wide: 0.065, color: 'rgba(170,150,255,0.6)' },
    { wide: 0.024, color: '#ffffff' },
  ] as const;
const TONES = { ours: OURS, danger: DANGER, goods: GOODS } as const;

export interface MapSize {
  /** The size of a hex in the front row. */
  hex: number;
  width: number;
  height: number;
  /** Where the hexes start: they are in the middle of a room with some to spare. */
  top: number;
  /** How many hexes' sizes the map is across and deep, before it is tilted. */
  across: number;
  deep: number;
}

/** A spot on the tilted map, in CSS pixels, with the size of a hex there and how flat what lies on the map looks. */
export interface Spot {
  x: number;
  y: number;
  hex: number;
  flat: number;
}

/** How big the map is drawn in this much room: all of it, or more, which can be scrolled. */
export function mapSize(
  map: { width: number; height: number },
  room: { width: number; height: number },
  least = LEAST_HEX,
): MapSize {
  const across = Math.sqrt(3) * (map.width + 0.5) + 2 * MARGIN,
    deep = 1.5 * map.height + 0.5 + 2 * MARGIN,
    high = deep * FAR * TILT + HEADROOM;
  const hex = Math.max(least, Math.min(room.width / across, room.height / high));
  const width = Math.max(room.width, Math.floor(hex * across)),
    height = Math.max(room.height, Math.floor(hex * high));
  return { hex, width, height, across, deep, top: (height - hex * high) / 2 + hex * HEADROOM };
}

/** Where a hex's middle is on the map. */
export const placeOf = (h: Hex, size: MapSize): Spot => spotOf(hexCentre(h), size);

/** The same for a spot between hexes. Straight lines stay straight, as on a table seen from its near side. */
function spotOf({ x, y }: { x: number; y: number }, { hex, width, top, across, deep }: MapSize): Spot {
  const down = (y + 1 + MARGIN) / deep,
    scale = FAR / (1 - (1 - FAR) * down);
  return {
    x: width / 2 + (x + Math.sqrt(3) / 2 + MARGIN - across / 2) * scale * hex,
    y: top + down * scale * deep * FAR * TILT * hex,
    hex: scale * hex,
    flat: scale * TILT,
  };
}

/** spotOf the other way round: which spot of the flat map is drawn here. */
function flatSpot(x: number, y: number, { hex, width, top, across, deep }: MapSize): { x: number; y: number } {
  const far = (y - top) / (deep * FAR * TILT * hex),
    down = far / (FAR + (1 - FAR) * far),
    scale = FAR / (1 - (1 - FAR) * down);
  return { x: (x - width / 2) / (scale * hex) + across / 2 - Math.sqrt(3) / 2 - MARGIN, y: down * deep - 1 - MARGIN };
}

/** The hex at a spot on the map, or null outside it. `places`: those whose fact is written over them, which stands out over the hexes behind. */
export function hexAt(
  map: { width: number; height: number },
  size: MapSize,
  x: number,
  y: number,
  places: readonly Hex[] = [],
): Hex | null {
  const over = factAt(places, size, x, y);
  if (over) return { row: over.row, col: over.col };
  return nearestHex(map, flatSpot(x, y, size));
}

/** The place, of these, whose fact is written over this spot. */
const factAt = (places: readonly Hex[], size: MapSize, x: number, y: number): Hex | undefined =>
  places.find((p) => {
    const at = placeOf(p, size),
      up = (at.y - y) / at.hex;
    return up > FACT.from && up < FACT.to && Math.abs(x - at.x) < FACT.beside * at.hex;
  });

/** The hex whose middle is nearest to a spot of the flat map, if that is within a hex's size of one. */
function nearestHex(map: { width: number; height: number }, spot: { x: number; y: number }): Hex | null {
  let best: Hex | null = null,
    least = 1;
  for (const h of hexesOf(map)) {
    const at = hexCentre(h),
      d = Math.hypot(at.x - spot.x, at.y - spot.y);
    if (d < least) {
      least = d;
      best = h;
    }
  }
  return best;
}

/** Which way a ship points that goes from one spot to another, clockwise from up the page. Null if it goes nowhere. */
export function headingTo(from: { x: number; y: number }, to: { x: number; y: number }): Radians | null {
  const x = to.x - from.x,
    y = to.y - from.y;
  return x || y ? turned(angleOf(x, y), QUARTER_TURN) : null;
}

/** A cloud as it is painted, and where: in hexes from the middle of the map's far edge, so that it goes on fitting when the map is resized. */
interface CloudPicture {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

export class MapPainter {
  private readonly canvas: HTMLCanvasElement;
  private size: MapSize = mapSize({ width: 1, height: 1 }, { width: 1, height: 1 });
  private view: MapView | null = null;
  /** How far each hex is uncovered on screen, 0 to 1, and where the ark is on its way: in units of hexes. */
  private uncovered: number[] = [];
  private ark: { x: number; y: number; turn: Radians } = { x: 0, y: 0, turn: QUARTER_TURN };
  /** Where it is going, or is. */
  private goal = { x: 0, y: 0 };
  /** The clouds on the map now, by what decides how they look. */
  private clouds = new Map<string, CloudPicture>();
  private sky: HTMLCanvasElement | null = null;
  private skySeed: number | null = null;
  private frame = 0;
  private last = 0;
  /** Where the ships that go about are on their way, by what `state` has of them. */
  private readonly patrols = new Map<Hex, { x: number; y: number }>();
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  /** Fit the map into this much room, which it is larger than if its hexes would be smaller than `least`. Returns its size. */
  fit(room: { width: number; height: number }, map: { width: number; height: number }, least?: number): MapSize {
    this.size = mapSize(map, room, least);
    const ratio = Math.min(window.devicePixelRatio || 1, 2),
      { width, height } = this.size;
    Object.assign(this.canvas, { width: width * ratio, height: height * ratio });
    Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
    if (this.view) this.paint();
    return this.size;
  }

  /** Show this from now on. The fog and the ark take a moment to follow. */
  show(view: MapView): void {
    const first = this.view?.campaign !== view.campaign;
    this.view = view;
    const goal = hexCentre(view.campaign.state.ark);
    this.ark.turn = first
      ? QUARTER_TURN
      : (headingTo(spotOf(this.goal, this.size), spotOf(goal, this.size)) ?? this.ark.turn);
    if (first) this.settle();
    this.goal = goal;
    this.paintSky(view);
    this.animate();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.view = null;
  }

  private goals(): { seen: number[]; ark: { x: number; y: number } } {
    const {
        campaign: { rules, state },
      } = this.view!,
      seen = new Set(state.seen);
    return { seen: hexesOf(rules.map).map((_, i) => Number(seen.has(i))), ark: hexCentre(state.ark) };
  }

  private settle(): void {
    const { seen, ark } = this.goals();
    this.uncovered = seen;
    Object.assign(this.ark, ark);
    this.patrols.clear();
  }

  private animate(): void {
    cancelAnimationFrame(this.frame);
    this.last = performance.now();
    const step = (now: number) => {
      if (!this.view) return;
      const dt = frameTime(this.last, now),
        { seen, ark } = this.goals();
      this.last = now;
      if (this.still.matches) this.settle();
      this.uncovered = seen.map((to, i) => follow(this.uncovered[i] ?? 0, to, dt));
      const { x, y } = this.ark;
      Object.assign(this.ark, { x: follow(x, ark.x, dt), y: follow(y, ark.y, dt) });
      const going = this.followPatrols(dt);
      this.paint();
      if (going || this.ark.x !== ark.x || this.ark.y !== ark.y || seen.some((to, i) => this.uncovered[i] !== to))
        this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Move the ships that go about closer to their hexes on screen. Returns whether any still has some way to go. */
  private followPatrols(dt: number): boolean {
    const { campaign: c } = this.view!,
      movers: Hex[] = [...c.state.places.filter((p) => c.kindOf(p).moves), c.state.flagship];
    let going = false;
    for (const p of this.patrols.keys()) if (!movers.includes(p)) this.patrols.delete(p);
    for (const p of movers) {
      const to = hexCentre(p),
        was = this.patrols.get(p) ?? to,
        far = Math.hypot(to.x - was.x, to.y - was.y) > (movesOf(c, p) + 1) * Math.sqrt(3);
      const at = far ? to : was /* (they came through a gate) */,
        next = { x: follow(at.x, to.x, dt), y: follow(at.y, to.y, dt) };
      this.patrols.set(p, next);
      going ||= next.x !== to.x || next.y !== to.y;
    }
    return going;
  }

  /** Have the galaxy painted that goes with this campaign, once. */
  private paintSky({
    campaign: {
      state: { seed },
    },
    game,
  }: MapView): void {
    if (this.skySeed === seed) return;
    this.skySeed = seed;
    this.sky = null;
    const rng = makeRng(seed),
      palettes = skyPalettes(game.render.nebulaPalettes, rng).slice(0, 3);
    if (!palettes.length) return; // (a mod may want no nebulas)
    const sky: SkySpec = {
      kind: NEBULA_KINDS[Math.floor(rng() * NEBULA_KINDS.length)],
      palettes,
      seed: Math.floor(rng() * 1e6),
    };
    runBands(SKY_ROWS, (y0, y1) => ({ kind: 'sky', sky, y0, y1, height: SKY_ROWS })).then(
      (bands) => {
        if (this.skySeed !== seed) return;
        this.sky = skyPicture(bands);
        if (this.view) this.paint();
      },
      (err) => reportSurvived("Could not paint the campaign's sky", err, 'picture-failed'),
    );
  }

  // -------------------------------------------------------------- painting

  private paint(): void {
    const g = this.canvas.getContext('2d'),
      {
        view,
        size: { width },
      } = this;
    if (!g || !view) return;
    const { campaign: c, cursor } = view,
      hexes = hexesOf(c.rules.map);
    const ratio = this.canvas.width / width;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.paintBackdrop(g);
    this.paintClouds(g);
    this.paintCloud(g, hexes);
    this.paintGrid(g, hexes);
    this.paintSpace(g, hexes);
    this.paintTerrain(g);
    this.paintSignals(g);
    if (view.probing && !sameHex(cursor, c.state.ark)) this.paintWays(g);
    this.paintCursor(g);
    this.paintHeadings(g);
    this.paintPlaces(g);
    this.paintQuestMarks(g);
    this.paintFlagship(g);
    this.paintArk(g);
    this.paintReadings(g);
  }

  /** Empty space with the galaxy in it, dimmed. */
  private paintBackdrop(g: CanvasRenderingContext2D): void {
    const { width, height } = this.size;
    g.fillStyle = EMPTY_SPACE;
    g.fillRect(0, 0, width, height);
    if (this.sky) {
      const k = Math.max(width / this.sky.width, height / this.sky.height),
        w = this.sky.width * k,
        h = this.sky.height * k;
      g.drawImage(this.sky, (width - w) / 2, (height - h) / 2, w, h);
    }
    g.fillStyle = DIMMED;
    g.fillRect(0, 0, width, height);
  }

  /** The lines between the hexes, and the light in those the ark can reach and in the flagship's. */
  private paintGrid(g: CanvasRenderingContext2D, hexes: readonly Hex[]): void {
    const { campaign: c } = this.view!,
      inReach = waysInReach(c);
    hexes.forEach((h, i) => {
      const reach = inReach.has(i),
        boss = sameHex(h, c.state.flagship);
      outline(g, h, this.size, 0.97);
      if (reach || boss) {
        g.fillStyle = boss ? 'rgba(255,90,70,0.2)' : 'rgba(95,168,255,0.12)';
        g.fill();
      }
      g.strokeStyle = reach ? REACH : `rgba(190,210,255,${0.09 + 0.22 * this.uncovered[i]})`;
      g.lineWidth = reach ? 1.6 : 1;
      g.stroke();
    });
  }

  private paintCursor(g: CanvasRenderingContext2D): void {
    outline(g, this.view!.cursor, this.size, 0.9);
    g.strokeStyle = GOODS;
    g.lineWidth = 2.5;
    g.stroke();
  }

  /** Where the ships of the Dominion that the player can see are headed, and the flagship once it hunts. */
  private paintHeadings(g: CanvasRenderingContext2D): void {
    const { campaign: c, cursor } = this.view!;
    for (const p of [...c.patrols.filter((one) => c.isSeen(one)), ...(c.hunter ? [c.hunter] : [])])
      this.paintHeading(g, p, sameHex(p, cursor) || (!!p.goal && sameHex(p.goal, cursor)));
  }

  /** The places that are seen, and a "?" where there is only something to be noticed. */
  private paintPlaces(g: CanvasRenderingContext2D): void {
    const { campaign: c } = this.view!;
    for (const place of [...c.state.places].sort((a, b) => a.row - b.row)) {
      // (what is nearer goes over what is behind it)
      const spot = spotOf(this.patrols.get(place) ?? hexCentre(place), this.size),
        { x, y, hex: s } = spot;
      if (c.isSeen(place)) this.paintPlace(g, place, spot);
      else if (c.isNoticed(place)) write(g, '?', { x, y: y + s * 0.28 }, { size: s * 0.85, color: GOODS, bold: true });
    }
  }

  /** A dashed ring where a quest goes on, with its name where nothing else has one. */
  private paintQuestMarks(g: CanvasRenderingContext2D): void {
    const { campaign: c, wordless } = this.view!;
    for (const q of questsOf(c)) {
      const spot = placeOf(q.at, this.size),
        { x, y, hex: s } = spot,
        place = c.placeAt(q.at);
      if (!hasSpot(q)) continue;
      ring(g, spot, 0.6, GOODS, 2, [s * 0.2, s * 0.14]);
      if (sameHex(q.at, c.state.ark) || (place && c.isSeen(place))) continue; // (which has a name there itself)
      if (!place || !c.isNoticed(place))
        write(g, '!', { x, y: y + s * 0.26 }, { size: s * 0.85, color: GOODS, bold: true }); // (or it has a '?')
      if (!wordless)
        write(g, cardOf(c, q.id).name, { x, y: y + s * 0.84 }, { size: s * 0.3, color: GOODS, within: s * 1.75 });
    }
  }

  private paintFlagship(g: CanvasRenderingContext2D): void {
    const { campaign: c, portraits, wordless } = this.view!,
      { flagship } = c.state,
      home = spotOf(this.patrols.get(flagship) ?? hexCentre(flagship), this.size);
    shadow(g, home, 0.6);
    picture(g, portraits.ship(c.flagship), home.x, home.y - home.hex * HOVER, home.hex * 1.6, -QUARTER_TURN);
    if (!wordless)
      write(
        g,
        'Flagship',
        { x: home.x, y: home.y + home.hex * 0.82 },
        { size: home.hex * 0.32, color: DANGER, bold: true },
      );
  }

  private paintArk(g: CanvasRenderingContext2D): void {
    const { campaign: c, portraits, ships, wordless } = this.view!;
    // (In the corner of a place it is at, which stays in sight.)
    const ark = spotOf(this.ark, this.size),
      { hex: s } = ark,
      own = c.rules.ark.ship,
      look = ships.find((q) => q.id === own);
    onMap(g, ark, () => glow(g, s * 1.1, 'rgba(95,168,255,0.45)'));
    shadow(g, ark, 0.55);
    if (look) picture(g, portraits.ship(look), ark.x, ark.y - s * HOVER, s * 1.5, this.ark.turn);
    if (!wordless && !c.placeAt(c.state.ark))
      write(g, 'Ark', { x: ark.x, y: ark.y + s * 0.88 }, { size: s * 0.34, color: '#bfe0ff', bold: true });
  }

  /** How far away each signal was heard from, on the hexes where readings were taken. */
  private paintReadings(g: CanvasRenderingContext2D): void {
    this.tracked.forEach((q, i) =>
      q.readings!.forEach((r) => {
        const { x, y, hex } = placeOf(r, this.size);
        write(
          g,
          String(r.away),
          { x: x + hex * (i % 2 ? -0.62 : 0.62), y: y - hex * 0.36 },
          { size: hex * 0.42, color: SIGNALS[i % SIGNALS.length].line, bold: true },
        );
      }),
    );
  }

  private get tracked(): QuestState[] {
    return questsOf(this.view!.campaign).filter((q) => q.signal);
  }

  /** Where a signal could come from. */
  private paintSignals(g: CanvasRenderingContext2D): void {
    const { campaign: c } = this.view!;
    this.tracked.forEach((q, i) => {
      for (const h of couldBe(c, q)) {
        outline(g, h, this.size, 0.9);
        g.fillStyle = SIGNALS[i % SIGNALS.length].fill;
        g.fill();
        g.strokeStyle = SIGNALS[i % SIGNALS.length].line;
        g.lineWidth = 2;
        g.stroke();
      }
    });
  }

  /** Storms, nebulas and the dust of belts: each is painted once for the hexes of it that the player can see. */
  private paintClouds(g: CanvasRenderingContext2D): void {
    const { campaign: c } = this.view!,
      { hex, width, top } = this.size,
      now = new Map<string, CloudPicture>();
    for (const [i, t] of c.terrain.entries()) {
      const look = CLOUDS[c.terrainOf(t).look],
        seen = t.hexes.filter((h) => c.isSeen(h));
      if (!look || !seen.length) continue;
      const key = JSON.stringify([look, i, c.state.seed, c.rules.map, t.hexes, seen]),
        cloud = this.clouds.get(key) ?? this.cloudPicture(look, t.hexes, seen, (c.state.seed % 1000) + i * 131);
      now.set(key, cloud);
      g.drawImage(cloud.canvas, width / 2 + cloud.x * hex, top + cloud.y * hex, cloud.width * hex, cloud.height * hex);
    }
    this.clouds = now;
  }

  private cloudPicture(look: CloudLook, hexes: readonly Hex[], seen: readonly Hex[], seed: number): CloudPicture {
    const map: MapSize = { ...this.size, hex: 1, width: 0, top: 0 },
      { x, y, width, height } = cloudRoom(seen.map((h) => placeOf(h, map))),
      canvas = document.createElement('canvas'),
      g = canvas.getContext('2d');
    canvas.width = Math.ceil(width * DOTS_IN_HEX);
    canvas.height = Math.ceil(height * DOTS_IN_HEX);
    const picture = { canvas, x, y, width: canvas.width / DOTS_IN_HEX, height: canvas.height / DOTS_IN_HEX };
    if (!g) return picture;
    const image = g.createImageData(canvas.width, canvas.height),
      at = cloudOver(look, hexes.map(hexCentre), seen.map(hexCentre), seed);
    for (let row = 0; row < canvas.height; row++)
      for (let col = 0; col < canvas.width; col++) {
        const spot = flatSpot(x + (col + 0.5) / DOTS_IN_HEX, y + (row + 0.5) / DOTS_IN_HEX, map),
          [red, green, blue, cover] = at(spot.x, spot.y);
        image.data.set([red, green, blue, cover * 255], (row * canvas.width + col) * 4);
      }
    g.putImageData(image, 0, 0);
    return picture;
  }

  /** Stars, black holes, rocks, and the lightning of storms. */
  private paintTerrain(g: CanvasRenderingContext2D): void {
    const { campaign: c } = this.view!;
    for (const { t, h, kind, own } of this.terrainInSight('star', 'blackHole', 'belt', 'storm')) {
      const rng = makeRng(own),
        spot = placeOf(h, this.size);
      if (kind.look === 'star' || kind.look === 'blackHole') {
        this.paintBody(g, spot, kind.look, own);
        const [one, two] = t.hexes;
        if (kind.leads && isCharted(c, h) && sameHex(h, one)) this.dotted(g, one, two);
      } else if (kind.look === 'belt') this.paintRocks(g, spot, own, rng);
      else if (rng() < STRUCK) this.paintLightning(g, spot, rng);
    }
  }

  /** Where terrain lies that the player can see, hex by hex, with a number of its own for each hex. */
  private terrainInSight(
    ...looks: CampaignTerrain['look'][]
  ): { h: Hex; kind: CampaignTerrain; t: Terrain; own: number }[] {
    const { campaign: c } = this.view!;
    return c.terrain
      .flatMap((t, i) =>
        t.hexes.map((h, k) => ({ h, kind: c.terrainOf(t), t, own: (c.state.seed % 1000) + i * 131 + k * 17 })),
      )
      .filter(({ h, kind }) => looks.includes(kind.look) && c.isSeen(h))
      .sort((a, b) => a.h.row - b.h.row);
  }

  /** A star or a black hole, over its hex. */
  private paintBody(g: CanvasRenderingContext2D, spot: Spot, body: 'star' | 'blackHole', own: number): void {
    const { portraits, game } = this.view!,
      { x, hex: s } = spot,
      y = spot.y - s * HOVER,
      look = portraits.body(game, own, body),
      size = s * (body === 'star' ? 3 : 2.4);
    if (body === 'blackHole') picture(g, look, x, y, size);
    g.save();
    g.globalCompositeOperation = 'lighter'; // (as bright as in a fight, where they glow)
    picture(g, look, x, y, size);
    g.restore();
  }

  /** The rocks of a hex of a belt. */
  private paintRocks(g: CanvasRenderingContext2D, spot: Spot, own: number, rng: Rng): void {
    const { portraits } = this.view!,
      { x, hex: s } = spot;
    for (let k = 0; k < ROCKS_IN_HEX; k++) {
      const way = rng() * FULL_TURN,
        far = Math.sqrt(rng()) * ROCK.within,
        dx = Math.cos(way) * far,
        dy = Math.sin(way) * far * spot.flat,
        size = lerp(ROCK.least, ROCK.most, rng() ** 3);
      g.globalAlpha = rng.range(0.65, 1);
      picture(g, portraits.rock((own % 40) + (k % 5)), x + dx * s, spot.y + dy * s, size * s, own + k);
    }
    g.globalAlpha = 1;
  }

  /** A bolt across a hex of a storm, with a glow where it starts. */
  private paintLightning(g: CanvasRenderingContext2D, { x, y, hex: s }: Spot, rng: Rng): void {
    const a = rng() * FULL_TURN,
      dx = Math.cos(a) * s * 0.55,
      dy = Math.sin(a) * s * 0.4,
      from = { x: x + dx, y: y + dy };
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.save();
    g.translate(from.x, from.y);
    glow(g, s * 0.75, 'rgba(150,130,255,0.6)');
    g.restore();
    g.lineJoin = g.lineCap = 'round';
    for (const { points, strength } of lightning(rng, from, { x: x - dx, y: y - dy }))
      for (const { wide, color } of BOLT) {
        g.beginPath();
        for (const p of points) g.lineTo(p.x, p.y);
        g.strokeStyle = color;
        g.lineWidth = s * wide * lerp(0.35, 1, strength);
        g.globalAlpha = lerp(0.35, 1, strength);
        g.stroke();
      }
    g.restore();
  }

  /** A line of dots from one hex to another, straight across the map. */
  private dotted(g: CanvasRenderingContext2D, from: Hex, to: Hex): void {
    const a = hexCentre(from),
      b = hexCentre(to),
      n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
    g.save();
    g.fillStyle = '#b9a5ff';
    g.globalAlpha = 0.6;
    for (let k = 2; k < n - 1; k++) {
      const spot = spotOf({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, this.size);
      dot(g, spot, 0.07);
    }
    g.restore();
  }

  /** The six ways a probe can go, and the one that is picked. */
  private paintWays(g: CanvasRenderingContext2D): void {
    const { campaign: c, cursor } = this.view!,
      picked = probeWayToward(c, cursor);
    for (let way = 0; way < WAY_COUNT; way++) {
      for (const h of probeWay(c, way)) {
        outline(g, h, this.size, 0.8);
        g.fillStyle = way === picked ? 'rgba(255,210,122,0.4)' : 'rgba(255,210,122,0.1)';
        g.fill();
      }
    }
  }

  /** Dark cloud with soft edges over what is unexplored. */
  private paintCloud(g: CanvasRenderingContext2D, hexes: Hex[]): void {
    const { width, height } = this.size,
      cloud = document.createElement('canvas');
    cloud.width = width / 2; // (soft anyway)
    cloud.height = height / 2;
    const q = cloud.getContext('2d');
    if (!q) return;
    q.scale(0.5, 0.5);
    q.fillStyle = CLOUD;
    q.fillRect(0, 0, width, height);
    q.globalCompositeOperation = 'destination-out';
    hexes.forEach((h, i) => {
      const seen = this.uncovered[i];
      if (seen <= 0) return;
      const spot = placeOf(h, this.size),
        reach = spot.hex * 1.75,
        hole = q.createRadialGradient(0, 0, 0, 0, 0, reach);
      hole.addColorStop(0, `rgba(0,0,0,${seen})`);
      hole.addColorStop(0.45, `rgba(0,0,0,${seen * 0.85})`);
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      q.fillStyle = hole;
      onMap(q, spot, () => q.fillRect(-reach, -reach, reach * 2, reach * 2));
    });
    g.drawImage(cloud, 0, 0, width, height);
  }

  /** The way that ships of the Dominion are headed: dots from hex to hex, and a mark where it ends. `chosen`: the player looks at it. */
  private paintHeading(g: CanvasRenderingContext2D, patrol: Mover, chosen: boolean): void {
    const { campaign: c } = this.view!,
      way = wayShown(c, patrol),
      whole = way.length === wayOf(c, patrol).length;
    if (!way.length) return;
    const spots = [
        this.patrols.get('kind' in patrol ? patrol : c.state.flagship) ?? hexCentre(patrol),
        ...way.map(hexCentre),
      ],
      end = spotOf(spots.at(-1)!, this.size);
    g.save();
    g.globalAlpha = chosen ? 1 : 0.55;
    g.fillStyle = DANGER;
    this.paintSteps(g, spots, patrol, way, whole);
    if (whole) paintSight(g, end);
    g.restore();
  }

  /** Dots along the way, from hex to hex. `spots`: where it is on screen, and then each hex of `way`. `whole`: the way ends where it is headed. */
  private paintSteps(
    g: CanvasRenderingContext2D,
    spots: readonly { x: number; y: number }[],
    patrol: Mover,
    way: readonly Hex[],
    whole: boolean,
  ): void {
    for (let leg = 1; leg < spots.length; leg++) {
      if (hexDistance(way[leg - 1], way[leg - 2] ?? patrol) > 1) continue; // (through a gate)
      const [from, to] = [spots[leg - 1], spots[leg]];
      for (const t of [0.25, 0.5, 0.75, 1]) {
        const last = whole && leg === spots.length - 1;
        if ((leg === 1 && t < 0.5) || (last && t > 0.5)) continue; // (clear of the ships and of the mark)
        const spot = spotOf({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, this.size);
        dot(g, spot, 0.06);
      }
    }
  }

  /** Whose space the hexes are in, as far as they are uncovered: a tint, with no edge, as the hexes have theirs. */
  private paintSpace(g: CanvasRenderingContext2D, hexes: readonly Hex[]): void {
    const { campaign: c } = this.view!;
    for (const [i, h] of hexes.entries()) {
      const owner = this.uncovered[i] > 0 && c.isSeen(h) ? ownerOf(c, h) : undefined;
      if (!owner) continue;
      outline(g, h, this.size, 1);
      g.globalAlpha = 0.24 * this.uncovered[i];
      g.fillStyle = factionCard(c, owner.id).color;
      g.fill();
      g.globalAlpha = 1;
    }
  }

  private paintPlace(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { campaign: c } = this.view!,
      { x, hex: s } = spot;
    if (place.ours) ring(g, spot, 0.74, OURS, 2);
    shadow(g, spot, 0.5);
    if (sameHex(place, c.state.ark)) g.globalAlpha = 0.55; // the ark is over it
    this.paintLook(g, place, spot);
    g.globalAlpha = 1;
    const { homeworld } = c.kindOf(place),
      owner = factionsOf(c).find((f) => sameHex(f.home, place) && homeworld);
    if (owner) this.paintHome(g, owner, spot);
    const fact = factOf(c, place);
    if (this.view!.wordless) return;
    if (fact)
      write(g, fact.text, { x, y: linesOver(spot.y, s).fact }, { size: s * 0.28, color: TONES[fact.tone], bold: true });
    write(
      g,
      place.name,
      { x, y: spot.y + s * 0.82 },
      { size: s * 0.3, color: place.ours ? OURS : INK, within: s * 1.75 },
    );
  }

  /** A homeworld has a ring in its faction's colour, and their name over it, with a dot for each step of trust. */
  private paintHome(g: CanvasRenderingContext2D, { id, step }: FactionState, spot: Spot): void {
    const { name, color } = factionCard(this.view!.campaign, id),
      { x, y, hex: s } = spot;
    ring(g, spot, 0.84, color, 2.5);
    if (!this.view!.wordless)
      write(
        g,
        `${name.replace(/^The /, '')} ${SIZES.map((_, i) => (i < step ? '●' : '○')).join('')}`,
        { x, y: linesOver(y, s).faction },
        { size: s * 0.3, color, bold: true, within: s * 3 },
      );
  }

  /** What stands at a place, by what kind it is. */
  private paintLook(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { campaign: c, portraits, game } = this.view!,
      { x, hex: s } = spot,
      y = spot.y - s * HOVER,
      kind = c.kindOf(place);
    // (The number of a place changes when another is used up, its spot on the map doesn't.)
    const own = (c.state.seed % 1000) + place.row * 31 + place.col * 7;
    if (hasPlaceModel(kind.look)) picture(g, portraits.place(kind.look, own), x, y - s * 0.04, s * PLACE_SIZE);
    else if (kind.look === 'planet') picture(g, portraits.planet(game, own, kind.planet), x, y, s * 1.35);
    else if (kind.look === 'rival') this.paintCaptain(g, place, spot);
    else if (kind.look === 'lastArk') brokenShip(g, this.shipPicture(c.rules.ark.ship), x, y, s * 1.45);
    else if (kind.look === 'derelict') {
      g.globalAlpha *= 0.6;
      picture(g, this.shipPicture(dominionShip(c, own)), x, y, s * 1.2, own);
    } else if (kind.look === 'wrecks') this.paintWrecks(g, spot, own);
    else this.paintGuards(g, place, spot);
    // (The beast lies in the middle of its nest.)
    if (kind.look === 'nest') this.paintBeast(g, place, spot);
  }

  /** The picture of a ship (id), if there is such a ship. */
  private shipPicture(id: string | undefined) {
    const { ships, portraits } = this.view!,
      cfg = ships.find((q) => q.id === id);
    return cfg ? portraits.ship(cfg) : null;
  }

  /** A rival captain's ship, in a golden light. */
  private paintCaptain(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { x, hex: s } = spot,
      y = spot.y - s * HOVER,
      [id] = sureGuardsOf(this.view!.campaign, place);
    g.save();
    g.translate(x, y);
    glow(g, s * 0.8, 'rgba(255,215,106,0.35)');
    g.restore();
    if (id) picture(g, this.shipPicture(id), x, y - s * 0.06, s * 1.15, -QUARTER_TURN * 0.4);
  }

  /** Two broken ships of the Dominion. */
  private paintWrecks(g: CanvasRenderingContext2D, spot: Spot, own: number): void {
    const { campaign: c } = this.view!,
      { x, hex: s } = spot,
      y = spot.y - s * HOVER;
    for (const [k, dx, dy, big] of [
      [0, -0.22, 0.12, 1.05],
      [1, 0.36, -0.22, 0.85],
    ] as const)
      brokenShip(g, this.shipPicture(dominionShip(c, own + k)), x + dx * s, y + dy * s, s * big);
  }

  /** The first two ships that guard a place. */
  private paintGuards(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { x, hex: s } = spot,
      y = spot.y - s * HOVER;
    sureGuardsOf(this.view!.campaign, place)
      .slice(0, 2)
      .forEach((id, k) =>
        picture(
          g,
          this.shipPicture(id),
          x + (k ? 0.34 : -0.26) * s,
          y + (k ? 0.18 : -0.12) * s,
          s * (k ? 0.75 : 0.95),
          -QUARTER_TURN,
        ),
      );
  }

  private paintBeast(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { x, hex: s } = spot,
      y = spot.y - s * HOVER,
      [id] = sureGuardsOf(this.view!.campaign, place);
    if (id) picture(g, this.shipPicture(id), x, y - s * 0.1, s * 1.25, -QUARTER_TURN * 0.6);
  }
}

/** The ship (id) of the Dominion that a number picks. */
const dominionShip = (c: Campaign, n: number): string => c.rules.dominion[n % Math.max(1, c.rules.dominion.length)];

/** The room that a cloud over these spots takes, in hexes. */
function cloudRoom(spots: readonly { x: number; y: number }[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const x = Math.min(...spots.map((s) => s.x)) - CLOUD_REACH,
    y = Math.min(...spots.map((s) => s.y)) - CLOUD_REACH;
  const width = Math.max(...spots.map((s) => s.x)) + CLOUD_REACH - x,
    height = Math.max(...spots.map((s) => s.y)) + CLOUD_REACH - y;
  return { x, y, width, height };
}

/** Seconds from `last` to a frame. (A frame's own time is that of its start, which can be before `last`: time never runs back.) */
export const frameTime = (last: number, now: number): number => clamp((now - last) / 1000, 0, 0.1);

/** `from` a bit closer to `to`, and there once it is close. */
function follow(from: number, to: number, dt: number): number {
  const next = approach(from, to, RATE, dt);
  return Math.abs(to - next) < 0.01 ? to : next;
}

/** The sky's pixels, bottom row first and to be blended over space (skyPixels), as a picture. */
function skyPicture(bands: Uint8ClampedArray[]): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas'),
    W = Math.round((SKY_ROWS * SKY_W) / SKY_H),
    g = canvas.getContext('2d');
  if (!g) return null;
  canvas.width = W;
  canvas.height = SKY_ROWS;
  const image = g.createImageData(W, SKY_ROWS),
    space = [1, 3, 5].map((i) => parseInt(EMPTY_SPACE.slice(i, i + 2), 16));
  let row = SKY_ROWS;
  for (const band of bands)
    for (let at = 0; at < band.length; at += W * 4) {
      row--;
      for (let x = 0; x < W * 4; x += 4) {
        const through = 1 - band[at + x + 3] / 255,
          to = row * W * 4 + x;
        for (let k = 0; k < 3; k++) image.data[to + k] = band[at + x + k] + space[k] * through;
        image.data[to + 3] = 255;
      }
    }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** The line around a hex that lies on the map, `size` of the way to its edge. */
function outline(g: CanvasRenderingContext2D, h: Hex, map: MapSize, size: number): void {
  const { x, y } = hexCentre(h);
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (FULL_TURN * (i + 0.5)) / 6,
      corner = spotOf({ x: x + Math.cos(a) * size, y: y + Math.sin(a) * size }, map);
    g[i ? 'lineTo' : 'moveTo'](corner.x, corner.y);
  }
  g.closePath();
}

/** Draw something around a spot that lies flat on the map, as if seen from above. */
function onMap(g: CanvasRenderingContext2D, { x, y, flat }: Spot, draw: () => void): void {
  g.save();
  g.translate(x, y);
  g.scale(1, flat);
  draw();
  g.restore();
}

/** A circle that lies flat on the map, `radius` in hexes. `dash`: how long its strokes and the gaps are, if it isn't whole. */
function ring(
  g: CanvasRenderingContext2D,
  spot: Spot,
  radius: number,
  color: Color,
  wide: number,
  dash?: number[],
): void {
  onMap(g, spot, () => {
    g.beginPath();
    g.arc(0, 0, spot.hex * radius, 0, FULL_TURN);
    g.strokeStyle = color;
    g.lineWidth = wide;
    if (dash) g.setLineDash(dash);
    g.stroke();
    if (dash) g.setLineDash([]);
  });
}

/** A dot that lies flat on the map, `radius` in hexes, in the colour that is set. */
function dot(g: CanvasRenderingContext2D, spot: Spot, radius: number): void {
  onMap(g, spot, () => {
    g.beginPath();
    g.arc(0, 0, spot.hex * radius, 0, FULL_TURN);
    g.fill();
  });
}

/** Four corners around a hex's middle, as of a sight: where ships are headed. */
function paintSight(g: CanvasRenderingContext2D, spot: Spot): void {
  onMap(g, spot, () => {
    g.strokeStyle = DANGER;
    g.lineWidth = 2;
    for (let k = 0; k < 4; k++) {
      const a = (FULL_TURN * (k + 0.5)) / 4;
      g.beginPath();
      g.arc(0, 0, spot.hex * 0.42, a - 0.45, a + 0.45);
      g.stroke();
    }
  });
}

/** Under a thing that hovers over the map: `size` is how far it reaches, in hexes. */
const shadow = (g: CanvasRenderingContext2D, spot: Spot, size: number): void =>
  onMap(g, spot, () => glow(g, spot.hex * size, 'rgba(0,0,0,0.75)'));

/** The font of the page (styles.css), which a canvas doesn't take by itself. */
const FONT = '"Inter Variable", system-ui, sans-serif';

/** How large words are written: never too small to read, or larger than they need to be. */
const letters = (size: number): number => clamp(size, 10.5, 18);

/** Where the words over a place go, whose hex is `s` large with its middle at `y`: a fact, and over it the name of the faction whose homeworld it is. */
export function linesOver(y: number, s: number): { fact: number; faction: number } {
  const fact = y - s * (HOVER + 0.56);
  return { fact, faction: fact - letters(s * 0.28) * 1.05 };
}

/** The font for words on the map. The "?" over a place that only shows there is something is as large as its hex. */
export const fontOf = (text: string, size: number, bold: boolean): string =>
  text === '?' ? `700 ${size}px ${FONT}` : `${bold ? 700 : 500} ${letters(size)}px ${FONT}`;

interface Lettering {
  size: number;
  color: Color;
  bold?: boolean;
  /** A longer name is drawn narrower to fit. */
  within?: number;
}
/** Words around a spot, with a dark edge so that they can be read over anything. */
function write(
  g: CanvasRenderingContext2D,
  text: string,
  { x, y }: { x: number; y: number },
  { size, color, bold = false, within }: Lettering,
): void {
  g.font = fontOf(text, size, bold);
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 3.5;
  g.strokeStyle = 'rgba(4,7,15,0.85)';
  g.strokeText(text, x, y, within);
  g.fillStyle = color;
  g.fillText(text, x, y, within);
}
