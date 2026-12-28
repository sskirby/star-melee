// Paints the campaign's map: the galaxy under a grid of hexes that lies tilted, its far side smaller, dark cloud over what is unexplored, and every place the
// player knows of with its name and the fact that matters written on it. It draws on a canvas of its own with the plain
// 2D context, and only when something changed. What the pictures show: src/portraits.ts and src/skygen.ts.
// src/campaign-ui.tsx puts it on the page.

import { makeRng, clamp } from './util.ts';
import { approach } from './curves.ts';
import { FULL_TURN, QUARTER_TURN, angleOf, turned, type Radians } from './angles.ts';
import { hexCentre, hexDistance, hexesOf, sameHex, WAY_COUNT, type Hex } from './hex.ts';
import { factOf, guardsOf } from './campaign-words.ts';
import { cardOf, couldBe, hasSpot, questsOf, type QuestState } from './quests.ts';
import { factionCard, factionsOf, type FactionState, ownerOf, SIZES } from './factions.ts';
import { EMPTY_SPACE, NEBULA_KINDS, SKY_H, SKY_W, type SkySpec } from './skygen.ts';
import { runBands } from './texture-jobs.ts';
import { skyPalettes } from './views/sky.ts';
import type { Campaign, Place } from './campaign.ts';
import { type Mover, movesOf, wayOf, wayShown } from './dominion.ts';
import type { Portraits } from './portraits.ts';
import type { Terrain } from './terrain.ts';
import type { CampaignTerrain, Color, GameConfig, ShipConfig } from './types.ts';

/** What the map shows. */
export interface MapView {
  campaign: Campaign;
  /** The hex the player is looking at. */
  cursor: Hex;
  /** The player is picking a way for a probe. */
  probing?: boolean;
  game: GameConfig;
  ships: readonly ShipConfig[];
  portraits: Portraits;
}

/** The least size of a hex, in CSS pixels from its middle to a corner: a finger has to hit it, and its words to fit. (At the front, where the map is largest.) A map that needs more room than there is can be scrolled. */
const LEAST_HEX = 27;
/** Around the map, in hexes, and what more there is above it for what stands on the farthest row. */
const MARGIN = 0.35, HEADROOM = 0.35;
/** How large the far side is drawn, the near one being 1, and how much of its depth the tilt leaves. */
const FAR = 0.78, TILT = 0.92;
/** How far above its hex a thing hovers, in hexes, which its shadow shows. */
const HOVER = 0.16;
/** How far above and beside the middle of a hex the fact over its place reaches, and from where up, in hexes. */
const FACT = { from: 0.45, to: 0.95, beside: 0.6 };
/** How fast fog goes and the ark flies, as the rate of `approach`. */
const RATE = 5;
/** How many rows of pixels the sky is painted in: it is small, and dimmed. */
const SKY_ROWS = 540;
/** How dark the galaxy is behind the hexes, and how dark the unexplored part. */
const DIMMED = 'rgba(4,7,15,0.25)', CLOUD = 'rgba(3,5,12,0.9)';
const OURS = '#5fd68a', DANGER = '#ff9a80', GOODS = '#ffd27a', REACH = '#7fbeff', INK = '#dfe6f3';
/** The signals that are tracked down, for quest cards that have more than one at once. */
const SIGNALS = [{ line: '#8fe9ff', fill: 'rgba(110,225,255,0.24)' }, { line: '#e3a6ff', fill: 'rgba(205,120,255,0.24)' }] as const;
/** The clouds of terrain. */
const CLOUDS = { nebula: ['rgba(255,95,170,0.5)', 'rgba(70,190,220,0.42)', 'rgba(170,90,230,0.48)'], storm: ['rgba(90,60,200,0.42)', 'rgba(60,80,170,0.4)', 'rgba(150,120,255,0.25)'] } as const;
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
export interface Spot { x: number; y: number; hex: number; flat: number }

/** How big the map is drawn in this much room: all of it, or more, which can be scrolled. */
export function mapSize(map: { width: number; height: number }, room: { width: number; height: number }): MapSize {
  const across = Math.sqrt(3) * (map.width + 0.5) + 2 * MARGIN, deep = 1.5 * map.height + 0.5 + 2 * MARGIN, high = deep * FAR * TILT + HEADROOM;
  const hex = Math.max(LEAST_HEX, Math.min(room.width / across, room.height / high));
  const width = Math.max(room.width, Math.floor(hex * across)), height = Math.max(room.height, Math.floor(hex * high));
  return { hex, width, height, across, deep, top: (height - hex * high) / 2 + hex * HEADROOM };
}

/** Where a hex's middle is on the map. */
export const placeOf = (h: Hex, size: MapSize): Spot => spotOf(hexCentre(h), size);

/** The same for a spot between hexes. Straight lines stay straight, as on a table seen from its near side. */
function spotOf({ x, y }: { x: number; y: number }, { hex, width, top, across, deep }: MapSize): Spot {
  const down = (y + 1 + MARGIN) / deep, scale = FAR / (1 - (1 - FAR) * down);
  return { x: width / 2 + (x + Math.sqrt(3) / 2 + MARGIN - across / 2) * scale * hex, y: top + down * scale * deep * FAR * TILT * hex, hex: scale * hex, flat: scale * TILT };
}

/** The hex at a spot on the map, or null outside it. `places`: those whose fact is written over them, which stands out over the hexes behind. */
export function hexAt(map: { width: number; height: number }, size: MapSize, x: number, y: number, places: readonly Hex[] = []): Hex | null {
  const over = places.find((p) => {
    const at = placeOf(p, size), up = (at.y - y) / at.hex;
    return up > FACT.from && up < FACT.to && Math.abs(x - at.x) < FACT.beside * at.hex;
  });
  if (over) return { row: over.row, col: over.col };
  // spotOf the other way round
  const { hex, width, top, across, deep } = size, far = (y - top) / (deep * FAR * TILT * hex), down = far / (FAR + (1 - FAR) * far), scale = FAR / (1 - (1 - FAR) * down);
  const flat = { x: (x - width / 2) / (scale * hex) + across / 2 - Math.sqrt(3) / 2 - MARGIN, y: down * deep - 1 - MARGIN };
  let best: Hex | null = null, least = 1;
  for (const h of hexesOf(map)) {
    const at = hexCentre(h), d = Math.hypot(at.x - flat.x, at.y - flat.y);
    if (d < least) { least = d; best = h; }
  }
  return best;
}

/** Which way a ship points that goes from one spot to another, clockwise from up the page. Null if it goes nowhere. */
export function headingTo(from: { x: number; y: number }, to: { x: number; y: number }): Radians | null {
  const x = to.x - from.x, y = to.y - from.y;
  return x || y ? turned(angleOf(x, y), QUARTER_TURN) : null;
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
  private sky: HTMLCanvasElement | null = null;
  private skySeed: number | null = null;
  private frame = 0;
  private last = 0;
  /** Where the ships that go about are on their way, by what `state` has of them. */
  private readonly patrols = new Map<Hex, { x: number; y: number }>();
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas: HTMLCanvasElement) { this.canvas = canvas; }

  /** Fit the map into this much room. Returns its size. */
  fit(room: { width: number; height: number }, map: { width: number; height: number }): MapSize {
    this.size = mapSize(map, room);
    const ratio = Math.min(window.devicePixelRatio || 1, 2), { width, height } = this.size;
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
    this.ark.turn = first ? QUARTER_TURN : headingTo(spotOf(this.goal, this.size), spotOf(goal, this.size)) ?? this.ark.turn;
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
    const { campaign: { rules, state } } = this.view!, seen = new Set(state.seen);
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
      const dt = frameTime(this.last, now), { seen, ark } = this.goals();
      this.last = now;
      if (this.still.matches) this.settle();
      this.uncovered = seen.map((to, i) => follow(this.uncovered[i] ?? 0, to, dt));
      const { x, y } = this.ark;
      Object.assign(this.ark, { x: follow(x, ark.x, dt), y: follow(y, ark.y, dt) });
      const going = this.followPatrols(dt);
      this.paint();
      if (going || this.ark.x !== ark.x || this.ark.y !== ark.y || seen.some((to, i) => this.uncovered[i] !== to)) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Move the ships that go about closer to their hexes on screen. Returns whether any still has some way to go. */
  private followPatrols(dt: number): boolean {
    const { campaign: c } = this.view!, movers: Hex[] = [...c.state.places.filter((p) => c.kindOf(p).moves), c.state.flagship];
    let going = false;
    for (const p of this.patrols.keys()) if (!movers.includes(p)) this.patrols.delete(p);
    for (const p of movers) {
      const to = hexCentre(p), was = this.patrols.get(p) ?? to, far = Math.hypot(to.x - was.x, to.y - was.y) > (movesOf(c, p) + 1) * Math.sqrt(3);
      const at = far ? to : was /* (they came through a gate) */, next = { x: follow(at.x, to.x, dt), y: follow(at.y, to.y, dt) };
      this.patrols.set(p, next);
      going ||= next.x !== to.x || next.y !== to.y;
    }
    return going;
  }

  /** Have the galaxy painted that goes with this campaign, once. */
  private paintSky({ campaign: { state: { seed } }, game }: MapView): void {
    if (this.skySeed === seed) return;
    this.skySeed = seed;
    this.sky = null;
    const rng = makeRng(seed), palettes = skyPalettes(game.render.nebulaPalettes, null, rng).slice(0, 3);
    if (!palettes.length) return; // (a mod may want no nebulas)
    const sky: SkySpec = { kind: NEBULA_KINDS[Math.floor(rng() * NEBULA_KINDS.length)], palettes, seed: Math.floor(rng() * 1e6) };
    runBands(SKY_ROWS, (y0, y1) => ({ kind: 'sky', sky, y0, y1, height: SKY_ROWS })).then((bands) => {
      if (this.skySeed !== seed) return;
      this.sky = skyPicture(bands);
      if (this.view) this.paint();
    }, (err) => console.error('Could not paint the campaign\'s sky', err));
  }

  // -------------------------------------------------------------- painting

  private paint(): void {
    const g = this.canvas.getContext('2d'), { view, size, size: { width, height } } = this;
    if (!g || !view) return;
    const { campaign: c, cursor } = view, { state } = c, hexes = hexesOf(c.rules.map), inReach = c.reach, at = (h: Hex) => placeOf(h, size);
    const ratio = this.canvas.width / width;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = EMPTY_SPACE;
    g.fillRect(0, 0, width, height);
    if (this.sky) {
      const k = Math.max(width / this.sky.width, height / this.sky.height), w = this.sky.width * k, h = this.sky.height * k;
      g.drawImage(this.sky, (width - w) / 2, (height - h) / 2, w, h);
    }
    g.fillStyle = DIMMED;
    g.fillRect(0, 0, width, height);
    this.paintClouds(g);
    this.paintCloud(g, hexes);

    hexes.forEach((h, i) => {
      const reach = inReach.has(i), boss = sameHex(h, state.flagship);
      outline(g, h, size, 0.97);
      if (reach || boss) { g.fillStyle = boss ? 'rgba(255,90,70,0.2)' : 'rgba(95,168,255,0.12)'; g.fill(); }
      g.strokeStyle = reach ? REACH : `rgba(190,210,255,${0.09 + 0.22 * this.uncovered[i]})`;
      g.lineWidth = reach ? 1.6 : 1;
      g.stroke();
    });

    this.paintSpace(g, hexes);
    this.paintTerrain(g);
    this.paintSignals(g);
    if (view.probing && !sameHex(cursor, state.ark)) this.paintWays(g);
    outline(g, cursor, size, 0.9);
    g.strokeStyle = GOODS;
    g.lineWidth = 2.5;
    g.stroke();
    for (const p of [...c.patrols.filter((one) => c.isSeen(one)), ...(c.hunter ? [c.hunter] : [])]) this.paintHeading(g, p, sameHex(p, cursor) || (!!p.goal && sameHex(p.goal, cursor)));
    for (const place of [...state.places].sort((a, b) => a.row - b.row)) { // (what is nearer goes over what is behind it)
      const spot = spotOf(this.patrols.get(place) ?? hexCentre(place), size), { x, y, hex: s } = spot;
      if (c.isSeen(place)) this.paintPlace(g, place, spot);
      else if (c.isNoticed(place)) write(g, '?', x, y + s * 0.28, s * 0.85, GOODS, true);
    }
    for (const q of questsOf(c)) {
      const { x, y, hex: s } = at(q.at), place = c.placeAt(q.at);
      if (!hasSpot(q)) continue;
      onMap(g, at(q.at), () => { g.beginPath(); g.arc(0, 0, s * 0.6, 0, FULL_TURN); g.strokeStyle = GOODS; g.lineWidth = 2; g.setLineDash([s * 0.2, s * 0.14]); g.stroke(); g.setLineDash([]); });
      if (sameHex(q.at, state.ark) || (place && c.isSeen(place))) continue; // (which has a name there itself)
      if (!place || !c.isNoticed(place)) write(g, '!', x, y + s * 0.26, s * 0.85, GOODS, true); // (or it has a '?')
      write(g, cardOf(c, q.id).name, x, y + s * 0.84, s * 0.3, GOODS, false, s * 1.75);
    }
    const home = spotOf(this.patrols.get(state.flagship) ?? hexCentre(state.flagship), size);
    shadow(g, home, 0.6);
    picture(g, view.portraits.ship(c.flagship), home.x, home.y - home.hex * HOVER, home.hex * 1.6, -QUARTER_TURN);
    write(g, 'Flagship', home.x, home.y + home.hex * 0.82, home.hex * 0.32, DANGER, true);

    // (In the corner of a place it is at, which stays in sight.)
    const ark = spotOf(this.ark, size), { hex: s } = ark, own = c.rules.ark.ship, look = view.ships.find((q) => q.id === own);
    onMap(g, ark, () => glow(g, s * 1.1, 'rgba(95,168,255,0.45)'));
    shadow(g, ark, 0.55);
    if (look) picture(g, view.portraits.ship(look), ark.x, ark.y - s * HOVER, s * 1.5, this.ark.turn);
    if (!c.placeAt(state.ark)) write(g, 'Ark', ark.x, ark.y + s * 0.88, s * 0.34, '#bfe0ff', true);
    this.tracked.forEach((q, i) => q.readings!.forEach((r) => {
      const { x, y, hex } = at(r);
      write(g, String(r.away), x + hex * (i % 2 ? -0.62 : 0.62), y - hex * 0.36, hex * 0.42, SIGNALS[i % SIGNALS.length].line, true);
    }));
  }

  private get tracked(): QuestState[] { return questsOf(this.view!.campaign).filter((q) => q.signal); }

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

  /** Where terrain lies that the player can see, hex by hex, with a number of its own for each hex. */
  private terrainInSight(...looks: CampaignTerrain['look'][]): { h: Hex; kind: CampaignTerrain; t: Terrain; own: number }[] {
    const { campaign: c } = this.view!;
    return c.terrain.flatMap((t, i) => t.hexes.map((h, k) => ({ h, kind: c.terrainOf(t), t, own: c.state.seed % 1000 + i * 131 + k * 17 }))).filter(({ h, kind }) => looks.includes(kind.look) && c.isSeen(h)).sort((a, b) => a.h.row - b.h.row);
  }

  /** Nebulas and storms: soft cloud that runs over the edges of their hexes. */
  private paintClouds(g: CanvasRenderingContext2D): void {
    g.save();
    for (const { h, kind, own } of this.terrainInSight('nebula', 'storm')) {
      const rng = makeRng(own), centre = hexCentre(h), colors = CLOUDS[kind.look as keyof typeof CLOUDS];
      g.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 6; k++) {
        const a = rng() * FULL_TURN, out = 0.2 + rng() * 0.5, spot = spotOf({ x: centre.x + Math.cos(a) * out, y: centre.y + Math.sin(a) * out }, this.size);
        onMap(g, spot, () => glow(g, spot.hex * rng.range(0.7, 1.25), colors[k % colors.length]));
      }
    }
    g.restore();
  }

  /** Stars, black holes, rocks, and the lightning of storms. */
  private paintTerrain(g: CanvasRenderingContext2D): void {
    const { campaign: c, portraits, game } = this.view!;
    for (const { t, h, kind, own } of this.terrainInSight('star', 'blackHole', 'belt', 'storm')) {
      const rng = makeRng(own), spot = placeOf(h, this.size), { x, hex: s } = spot, y = spot.y - s * HOVER;
      if (kind.look === 'star' || kind.look === 'blackHole') {
        const look = portraits.body(game, own, kind.look), size = s * (kind.look === 'star' ? 3 : 2.4);
        if (kind.look === 'blackHole') picture(g, look, x, y, size);
        g.save();
        g.globalCompositeOperation = 'lighter'; // (as bright as in a battle, where they glow)
        picture(g, look, x, y, size);
        g.restore();
        const [one, two] = t.hexes;
        if (kind.leads && c.isCharted(h) && sameHex(h, one)) this.dotted(g, one, two);
      } else if (kind.look === 'belt') {
        for (let k = 0; k < 7; k++) {
          const dx = rng.range(-0.75, 0.75), dy = rng.range(-0.6, 0.6), size = rng.range(0.16, 0.42);
          picture(g, portraits.rock(own % 40 + k % 3), x + dx * s, y + s * HOVER + dy * s, size * s, own + k);
        }
      } else {
        g.save();
        g.strokeStyle = '#d9c8ff';
        g.shadowColor = '#a57bff';
        g.shadowBlur = s * 0.25;
        for (let k = 0; k < 2; k++) {
          let bx = x + rng.range(-0.55, 0.55) * s, by = spot.y - rng.range(0.35, 0.6) * s;
          g.lineWidth = s * (k ? 0.03 : 0.05);
          g.globalAlpha = k ? 0.5 : 0.85;
          g.beginPath();
          g.moveTo(bx, by);
          for (let n = 0; n < 4; n++) { bx += rng.range(-0.18, 0.18) * s; by += rng.range(0.12, 0.26) * s; g.lineTo(bx, by); }
          g.stroke();
        }
        g.restore();
      }
    }
  }

  /** A line of dots from one hex to another, straight across the map. */
  private dotted(g: CanvasRenderingContext2D, from: Hex, to: Hex): void {
    const a = hexCentre(from), b = hexCentre(to), n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
    g.save();
    g.fillStyle = '#b9a5ff';
    g.globalAlpha = 0.6;
    for (let k = 2; k < n - 1; k++) {
      const dot = spotOf({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, this.size);
      onMap(g, dot, () => { g.beginPath(); g.arc(0, 0, dot.hex * 0.07, 0, FULL_TURN); g.fill(); });
    }
    g.restore();
  }

  /** The six ways a probe can go, and the one that is picked. */
  private paintWays(g: CanvasRenderingContext2D): void {
    const { campaign: c, cursor } = this.view!, picked = c.probeTo(cursor);
    for (let way = 0; way < WAY_COUNT; way++) {
      for (const h of c.probeWay(way)) {
        outline(g, h, this.size, 0.8);
        g.fillStyle = way === picked ? 'rgba(255,210,122,0.4)' : 'rgba(255,210,122,0.1)';
        g.fill();
      }
    }
  }

  /** Dark cloud with soft edges over what is unexplored. */
  private paintCloud(g: CanvasRenderingContext2D, hexes: Hex[]): void {
    const { width, height } = this.size, cloud = document.createElement('canvas');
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
      const spot = placeOf(h, this.size), reach = spot.hex * 1.75, hole = q.createRadialGradient(0, 0, 0, 0, 0, reach);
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
    const { campaign: c } = this.view!, way = wayShown(c, patrol), whole = way.length === wayOf(c, patrol).length;
    if (!way.length) return;
    const spots = [this.patrols.get('kind' in patrol ? patrol : c.state.flagship) ?? hexCentre(patrol), ...way.map(hexCentre)], end = spotOf(spots.at(-1)!, this.size), { hex: s } = end;
    g.save();
    g.globalAlpha = chosen ? 1 : 0.55;
    g.fillStyle = DANGER;
    for (let leg = 1; leg < spots.length; leg++) {
      if (hexDistance(way[leg - 1], way[leg - 2] ?? patrol) > 1) continue; // (through a gate)
      const [from, to] = [spots[leg - 1], spots[leg]];
      for (const t of [0.25, 0.5, 0.75, 1]) {
        const last = whole && leg === spots.length - 1;
        if ((leg === 1 && t < 0.5) || (last && t > 0.5)) continue; // (clear of the ships and of the mark)
        const dot = spotOf({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, this.size);
        onMap(g, dot, () => { g.beginPath(); g.arc(0, 0, dot.hex * 0.06, 0, FULL_TURN); g.fill(); });
      }
    }
    // Four corners around the hex's middle, as of a sight.
    if (whole) onMap(g, end, () => {
      g.strokeStyle = DANGER;
      g.lineWidth = 2;
      for (let k = 0; k < 4; k++) { const a = (FULL_TURN * (k + 0.5)) / 4; g.beginPath(); g.arc(0, 0, s * 0.42, a - 0.45, a + 0.45); g.stroke(); }
    });
    g.restore();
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

  /** A homeworld has a ring in its faction's colour, and their name over it, with a dot for each step of trust. */
  private paintHome(g: CanvasRenderingContext2D, { id, step }: FactionState, spot: Spot): void {
    const { name, color } = factionCard(this.view!.campaign, id), { x, y, hex: s } = spot;
    onMap(g, spot, () => { g.beginPath(); g.arc(0, 0, s * 0.84, 0, FULL_TURN); g.strokeStyle = color; g.lineWidth = 2.5; g.stroke(); });
    write(g, `${name.replace(/^The /, '')} ${SIZES.map((_, i) => (i < step ? '●' : '○')).join('')}`, x, linesOver(y, s).faction, s * 0.3, color, true, s * 3);
  }

  private paintPlace(g: CanvasRenderingContext2D, place: Place, spot: Spot): void {
    const { campaign: c, portraits, game, ships } = this.view!, { x, hex: s } = spot, y = spot.y - s * HOVER, kind = c.kindOf(place), here = sameHex(place, c.state.ark);
    // (The number of a place changes when another is used up, its spot on the map doesn't.)
    const own = c.state.seed % 1000 + place.row * 31 + place.col * 7, ship = (id?: string) => { const cfg = ships.find((q) => q.id === id); return cfg ? portraits.ship(cfg) : null; };
    const wreck = c.rules.dominion[own % Math.max(1, c.rules.dominion.length)];
    if (place.held) onMap(g, spot, () => { g.beginPath(); g.arc(0, 0, s * 0.74, 0, FULL_TURN); g.strokeStyle = OURS; g.lineWidth = 2; g.stroke(); });
    shadow(g, spot, 0.5);
    if (here) g.globalAlpha = 0.55; // the ark is over it
    if (kind.look === 'planet') picture(g, portraits.planet(game, own, kind.planet), x, y, s * 1.35);
    else if (kind.look === 'mine') for (const [k, dx, dy, big] of [[0, -0.3, -0.05, 0.72], [1, 0.32, 0.14, 0.6], [2, 0.1, -0.42, 0.42]] as const) picture(g, portraits.rock(own + k), x + dx * s, y + dy * s, big * s, own + k);
    else if (kind.look === 'station') station(g, x, y, s * 0.62);
    else if (kind.look === 'shipyard') shipyard(g, x, y, s * 0.72);
    else if (kind.look === 'gate') gate(g, x, y, s * 0.72);
    else if (kind.look === 'convoy') convoy(g, x, y, s * 0.8);
    else if (kind.look === 'listeningPost') listeningPost(g, x, y, s * 0.68);
    else if (kind.look === 'relay') relay(g, x, y, s * 0.72);
    else if (kind.look === 'refugees') refugees(g, x, y, s * 0.74);
    else if (kind.look === 'rival') { g.save(); g.translate(x, y); glow(g, s * 0.8, 'rgba(255,215,106,0.35)'); g.restore(); guardsOf(c, place).slice(0, 1).forEach((id) => picture(g, ship(id), x, y - s * 0.06, s * 1.15, -QUARTER_TURN * 0.4)); }
    else if (kind.look === 'vault') vault(g, x, y, s * 0.72);
    else if (kind.look === 'lastArk') brokenArk(g, ship(c.rules.ark.ship), x, y, s * 1.45);
    else if (kind.look === 'market') market(g, x, y, s * 0.72);
    else if (kind.look === 'nest') { eggs(g, x, y, s * 0.8); guardsOf(c, place).slice(0, 1).forEach((id) => picture(g, ship(id), x, y - s * 0.12, s * 1.15, -QUARTER_TURN * 0.6)); }
    else if (kind.look === 'call') beacon(g, x, y, s * 0.6);
    else if (kind.look === 'derelict') { g.globalAlpha *= 0.6; picture(g, ship(wreck), x, y, s * 1.2, own); }
    else if (kind.look === 'wrecks') for (const [k, dx, dy] of [[0, -0.32, -0.12], [1, 0.3, 0.2], [2, 0.12, -0.36]] as const) { g.globalAlpha = here ? 0.35 : 0.6; picture(g, ship(c.rules.dominion[(own + k) % Math.max(1, c.rules.dominion.length)]), x + dx * s, y + dy * s, s * 0.62, own + k * 2); }
    else guardsOf(c, place).slice(0, 2).forEach((id, k) => picture(g, ship(id), x + (k ? 0.34 : -0.26) * s, y + (k ? 0.18 : -0.12) * s, s * (k ? 0.75 : 0.95), -QUARTER_TURN));
    g.globalAlpha = 1;
    const owner = factionsOf(c).find((f) => sameHex(f.home, place) && kind.homeworld);
    if (owner) this.paintHome(g, owner, spot);
    const fact = factOf(c, place);
    if (fact) write(g, fact.text, x, linesOver(spot.y, s).fact, s * 0.28, TONES[fact.tone], true);
    write(g, place.name, x, spot.y + s * 0.82, s * 0.3, place.held ? OURS : INK, false, s * 1.75);
  }
}

/** The wreck of an ark: its picture in two halves that have drifted apart, one of them still glowing where it broke. `size`: how long it was. */
function brokenArk(g: CanvasRenderingContext2D, ark: Parameters<typeof picture>[1], x: number, y: number, size: number): void {
  g.save();
  g.translate(x, y);
  glow(g, size * 0.42, 'rgba(255,140,60,0.5)');
  g.globalAlpha *= 0.75;
  for (const side of [-1, 1]) {
    g.save();
    g.translate(side * size * 0.1, side * size * 0.07);
    g.rotate(side * 0.28 - 0.35);
    g.beginPath();
    // (Along a jagged line across its middle.)
    for (const [dx, dy] of [[1, -1], [0.05, -1], [-0.06, -0.16], [0.07, -0.05], [-0.05, 0.07], [0.04, 0.17], [-0.02, 1], [1, 1]] as const) g.lineTo((side > 0 ? dx : dx - (dx === 1 ? 2 : 0)) * size, dy * size);
    g.clip();
    picture(g, ark, 0, 0, size);
    g.restore();
  }
  g.restore();
}

/** Somebody who calls for help: a small beacon that sends out rings. `r`: how far they go. */
function beacon(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save();
  g.translate(x, y + r * 0.35);
  g.strokeStyle = GOODS;
  for (const [k, by] of [0.45, 0.75, 1.05].entries()) {
    g.globalAlpha *= k ? 0.7 : 1;
    g.lineWidth = r * 0.09;
    for (const side of [0, FULL_TURN / 2]) { g.beginPath(); g.arc(0, -r * 0.55, r * by, side - 0.65, side + 0.65); g.stroke(); }
  }
  g.globalAlpha = 1;
  // A tripod with a lamp on it.
  g.strokeStyle = '#aeb9ca';
  g.lineWidth = r * 0.1;
  for (const dx of [-0.36, 0, 0.36]) { g.beginPath(); g.moveTo(0, -r * 0.45); g.lineTo(dx * r, r * 0.42); g.stroke(); }
  g.fillStyle = '#ffe7b0';
  g.beginPath(); g.arc(0, -r * 0.55, r * 0.17, 0, FULL_TURN); g.fill();
  g.restore();
}

/** A gate: a ring that stands up, with light in it. `r`: half its height. */
function gate(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const ring = (by: number, color: string, width: number, from = 0, to: number = FULL_TURN) => { g.beginPath(); g.ellipse(0, 0, r * by * 0.72, r * by, 0, from, to); g.strokeStyle = color; g.lineWidth = r * width; g.stroke(); };
  g.save();
  g.translate(x, y);
  g.rotate(0.14);
  const light = g.createRadialGradient(0, 0, 0, 0, 0, r * 0.8);
  light.addColorStop(0, 'rgba(210,240,255,0.9)');
  light.addColorStop(0.5, 'rgba(90,170,255,0.55)');
  light.addColorStop(1, 'rgba(60,110,255,0.1)');
  g.beginPath(); g.ellipse(0, 0, r * 0.55, r * 0.78, 0, 0, FULL_TURN); g.fillStyle = light; g.fill();
  ring(0.86, '#4b586e', 0.26);
  ring(0.9, '#8d9ab0', 0.13);
  ring(0.95, '#d3dbe7', 0.04, FULL_TURN * 0.5, FULL_TURN * 0.85);
  g.fillStyle = '#ff9a80';
  for (let k = 0; k < 6; k++) { const a = (FULL_TURN * (k + 0.5)) / 6; g.beginPath(); g.arc(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.86, r * 0.07, 0, FULL_TURN); g.fill(); }
  g.restore();
}

/** A convoy: three freighters in a row, loaded with containers. `r`: half its width. */
function convoy(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const block = (dx: number, dy: number, w: number, h: number, color: string) => { g.fillStyle = color; g.fillRect(dx * r, dy * r, w * r, h * r); };
  g.save();
  g.translate(x, y);
  g.rotate(-0.18);
  for (const [dx, dy] of [[-0.62, -0.34], [0.12, -0.06], [-0.5, 0.34]]) {
    g.save();
    g.translate(dx * r, dy * r);
    const flame = g.createLinearGradient(-r * 0.62, 0, -r * 0.4, 0);
    flame.addColorStop(0, 'rgba(255,190,110,0)');
    flame.addColorStop(1, 'rgba(255,215,150,0.95)');
    g.fillStyle = flame;
    g.fillRect(-r * 0.62, -r * 0.07, r * 0.22, r * 0.14);
    block(-0.42, -0.1, 0.12, 0.2, '#5d6675');
    block(-0.32, -0.04, 0.7, 0.08, '#75839b');
    for (const [k, at] of [-0.28, -0.08, 0.12].entries()) for (const side of [-1, 1]) {
      block(at, side < 0 ? -0.17 : 0.02, 0.18, 0.15, (k + (side > 0 ? 1 : 0)) % 2 ? '#8a93a3' : '#c98a3a');
      block(at, side < 0 ? -0.17 : 0.02, 0.18, 0.03, 'rgba(255,255,255,0.28)');
    }
    block(0.35, -0.12, 0.17, 0.24, '#aeb9ca');
    block(0.45, -0.07, 0.05, 0.14, '#bfe6ff');
    g.restore();
  }
  g.restore();
}

/** A listening post: a dish on a mast that looks up, on a rock. `r`: half its width. */
function listeningPost(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => { g.beginPath(); g.moveTo(x0 * r, y0 * r); g.lineTo(x1 * r, y1 * r); g.strokeStyle = color; g.lineWidth = width * r; g.stroke(); };
  g.save();
  g.translate(x, y);
  // The rock with its lit upper side, a hut with lamps, and the mast.
  g.beginPath(); g.moveTo(-r * 0.85, r * 0.5); g.lineTo(-r * 0.55, r * 0.26); g.lineTo(r * 0.1, r * 0.2); g.lineTo(r * 0.7, r * 0.32); g.lineTo(r * 0.88, r * 0.56); g.lineTo(r * 0.35, r * 0.88); g.lineTo(-r * 0.4, r * 0.86); g.closePath();
  g.fillStyle = '#4d4842'; g.fill();
  g.beginPath(); g.moveTo(-r * 0.85, r * 0.5); g.lineTo(-r * 0.55, r * 0.26); g.lineTo(r * 0.1, r * 0.2); g.lineTo(r * 0.7, r * 0.32); g.lineTo(r * 0.88, r * 0.56); g.lineTo(r * 0.2, r * 0.5); g.closePath();
  g.fillStyle = '#8b7f73'; g.fill();
  g.fillStyle = '#75839b'; g.fillRect(r * 0.3, r * 0.08, r * 0.34, r * 0.28);
  g.fillStyle = '#ffd98a';
  for (const dx of [0.36, 0.5]) g.fillRect(r * dx, r * 0.16, r * 0.08, r * 0.08);
  line(-0.32, 0.36, -0.1, -0.16, '#75839b', 0.07);
  line(0.1, 0.36, -0.1, -0.16, '#aeb9ca', 0.07);
  // The dish: its hollow side is turned to us, with the horn in front of it.
  g.translate(-r * 0.1, -r * 0.28);
  g.rotate(0.6);
  g.beginPath(); g.ellipse(0, 0, r * 0.66, r * 0.4, 0, 0, FULL_TURN);
  const hollow = g.createLinearGradient(0, -r * 0.4, 0, r * 0.4);
  hollow.addColorStop(0, '#59677d');
  hollow.addColorStop(1, '#dfe6f0');
  g.fillStyle = hollow; g.fill();
  g.strokeStyle = '#eef3fa'; g.lineWidth = r * 0.05; g.stroke();
  for (const dx of [-0.42, 0.42]) line(dx, 0.02, 0, -0.52, '#aeb9ca', 0.04);
  g.beginPath(); g.arc(0, -r * 0.54, r * 0.08, 0, FULL_TURN); g.fillStyle = '#ff7a6b'; g.fill();
  g.restore();
}

/** A relay station of the Dominion: a mast of girders on a platform, whose red signals go out both ways. `r`: half its height. */
function relay(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => { g.beginPath(); g.moveTo(x0 * r, y0 * r); g.lineTo(x1 * r, y1 * r); g.strokeStyle = color; g.lineWidth = width * r; g.stroke(); };
  g.save();
  g.translate(x, y);
  g.lineCap = 'round';
  // The platform: a slab with its lit upper side, and lamps on its edge.
  g.beginPath(); g.moveTo(-r * 0.62, r * 0.62); g.lineTo(-r * 0.4, r * 0.44); g.lineTo(r * 0.4, r * 0.44); g.lineTo(r * 0.62, r * 0.62); g.lineTo(r * 0.42, r * 0.86); g.lineTo(-r * 0.42, r * 0.86); g.closePath();
  g.fillStyle = '#3d4657'; g.fill();
  g.beginPath(); g.moveTo(-r * 0.62, r * 0.62); g.lineTo(-r * 0.4, r * 0.44); g.lineTo(r * 0.4, r * 0.44); g.lineTo(r * 0.62, r * 0.62); g.closePath();
  g.fillStyle = '#7f8ca2'; g.fill();
  g.fillStyle = '#ff9a6b';
  for (const dx of [-0.34, -0.06, 0.22]) g.fillRect(r * dx, r * 0.7, r * 0.12, r * 0.07);
  // The mast: two legs that lean together, with struts between them.
  const leg = (t: number) => 0.26 - 0.2 * t, up = (t: number) => 0.52 - 0.98 * t;
  for (let k = 0; k < 4; k++) {
    const a = k / 4, b = (k + 1) / 4, side = k % 2 ? 1 : -1;
    line(side * leg(a), up(a), -side * leg(b), up(b), '#8d9ab0', 0.045);
  }
  for (const side of [-1, 1]) line(side * leg(0), up(0), side * leg(1), up(1), side < 0 ? '#dfe6f0' : '#aeb9ca', 0.075);
  // What it sends, away to both sides, and the lamp at the top.
  g.translate(0, -r * 0.56);
  glow(g, r * 0.5, 'rgba(255,90,70,0.55)');
  g.strokeStyle = '#ff7a6b'; g.lineWidth = r * 0.075;
  const before = g.globalAlpha;
  for (const [k, far] of [0.36, 0.6, 0.84].entries()) {
    g.globalAlpha = before * (1 - k * 0.25);
    for (const way of [0, Math.PI]) { g.beginPath(); g.arc(0, 0, r * far, way - 0.62, way + 0.62); g.stroke(); }
  }
  g.globalAlpha = before;
  g.beginPath(); g.arc(0, 0, r * 0.13, 0, FULL_TURN); g.fillStyle = '#ffd2c4'; g.fill();
  g.restore();
}

/** Refugees: ships of all kinds that fly close together, with every light on. `r`: half the width of them all. */
function refugees(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(-0.12);
  for (const [dx, dy, long, wide, color] of [[-0.05, -0.52, 0.66, 0.24, '#7d8ba0'], [0.62, -0.26, 0.42, 0.2, '#b08a55'], [-0.6, -0.14, 0.48, 0.21, '#9a7486'], [0.16, 0.05, 0.9, 0.36, '#a9b4c4'], [-0.42, 0.44, 0.56, 0.24, '#86a070'], [0.5, 0.5, 0.48, 0.22, '#7d8ba0']] as const) {
    g.save();
    g.translate(dx * r, dy * r);
    const flame = g.createLinearGradient(-r * (long * 0.5 + 0.2), 0, -r * long * 0.5, 0);
    flame.addColorStop(0, 'rgba(130,190,255,0)');
    flame.addColorStop(1, 'rgba(190,225,255,0.9)');
    g.fillStyle = flame;
    g.fillRect(-r * (long * 0.5 + 0.2), -r * wide * 0.2, r * 0.2, r * wide * 0.4);
    // The hull, its lit upper side, and a row of windows.
    g.beginPath(); g.ellipse(0, 0, r * long * 0.5, r * wide * 0.5, 0, 0, FULL_TURN); g.fillStyle = color; g.fill();
    g.beginPath(); g.ellipse(0, -r * wide * 0.12, r * long * 0.4, r * wide * 0.2, 0, 0, FULL_TURN); g.fillStyle = 'rgba(255,255,255,0.28)'; g.fill();
    g.fillStyle = '#ffe7b0';
    for (let at = -long * 0.32; at < long * 0.36; at += 0.085) g.fillRect(at * r, r * wide * 0.1, r * 0.045, r * 0.05);
    g.restore();
  }
  g.restore();
}

/** A vault: a door in a dark rock, with rings of old writing round the light that comes out of it. `r`: half its width. */
function vault(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const corners = (n: number, size: number, turn = 0) => { g.beginPath(); for (let k = 0; k < n; k++) { const a = turn + (FULL_TURN * k) / n; g.lineTo(Math.cos(a) * size * r, Math.sin(a) * size * r); } g.closePath(); };
  g.save();
  g.translate(x, y);
  glow(g, r * 1.2, 'rgba(110,235,215,0.32)');
  // The rock, lit from the upper left, and the frame of the door in it.
  corners(9, 0.95, 0.2); g.fillStyle = '#39445a'; g.fill();
  g.save(); g.translate(-0.07 * r, -0.09 * r); corners(9, 0.82, 0.2); g.fillStyle = '#56657f'; g.fill(); g.restore();
  corners(6, 0.68); g.fillStyle = '#141b2c'; g.fill(); g.strokeStyle = '#c9a85a'; g.lineWidth = r * 0.07; g.stroke();
  // The writing: short strokes in a ring.
  g.strokeStyle = '#7df0dc';
  g.lineWidth = r * 0.05;
  for (let k = 0; k < 12; k++) { const a = (FULL_TURN * k) / 12; g.beginPath(); g.arc(0, 0, r * 0.46, a, a + (k % 3 ? 0.3 : 0.14)); g.stroke(); }
  // The door, a little open.
  glow(g, r * 0.4, 'rgba(190,255,245,0.9)');
  g.fillStyle = '#26314a';
  for (const side of [-1, 1]) { g.beginPath(); g.arc(side * r * 0.05, 0, r * 0.3, side * QUARTER_TURN, -side * QUARTER_TURN, true); g.closePath(); g.fill(); }
  g.restore();
}

/** The smugglers' market: old freighters tied up side by side at a crooked walkway, under strings of lamps of all colors. `r`: half its width. */
function market(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => { g.beginPath(); g.moveTo(x0 * r, y0 * r); g.lineTo(x1 * r, y1 * r); g.strokeStyle = color; g.lineWidth = width * r; g.stroke(); };
  g.save();
  g.translate(x, y);
  glow(g, r * 1.15, 'rgba(255,150,70,0.28)');
  line(-0.92, 0.2, 0.92, 0.06, '#4b586e', 0.16);
  // The freighters: boxes with a lit upper edge, a nose and a hatch with light in it.
  for (const [dx, dy, long, color, lit, turn] of [[-0.6, -0.12, 0.82, '#7a5a44', '#b58a64', -0.08], [-0.02, 0.16, 1.02, '#4f6472', '#8fa8b8', 0.04], [0.58, -0.08, 0.8, '#6c5474', '#a688b0', 0.1]] as const) {
    g.save();
    g.translate(dx * r, dy * r);
    g.rotate(turn);
    g.fillStyle = color; g.fillRect(-r * 0.21, -r * long * 0.5, r * 0.42, r * long);
    g.fillStyle = lit; g.fillRect(-r * 0.21, -r * long * 0.5, r * 0.13, r * long);
    g.beginPath(); g.moveTo(-r * 0.21, -r * long * 0.5); g.lineTo(0, -r * (long * 0.5 + 0.2)); g.lineTo(r * 0.21, -r * long * 0.5); g.closePath(); g.fillStyle = lit; g.fill();
    g.fillStyle = '#ffd98a'; g.fillRect(-r * 0.02, r * long * 0.12, r * 0.15, r * 0.17);
    g.restore();
  }
  // Two strings of lamps that hang between them.
  for (const [from, to, at, sag] of [[-0.95, 0.05, -0.42, 0.24], [-0.05, 0.95, -0.4, 0.24], [-0.8, 0.8, 0.46, 0.22]] as const) {
    g.beginPath(); g.moveTo(from * r, at * r); g.quadraticCurveTo(((from + to) / 2) * r, (at + sag * 2) * r, to * r, at * r); g.strokeStyle = '#aeb9ca'; g.lineWidth = r * 0.025; g.stroke();
    for (let k = 0; k < 5; k++) {
      const t = (k + 0.5) / 5;
      g.beginPath(); g.arc((from + (to - from) * t) * r, (at + 4 * sag * t * (1 - t)) * r, r * 0.065, 0, FULL_TURN); g.fillStyle = ['#ff7a6b', '#ffd98a', '#7fe0a0', '#7fc4ff', '#ff9ae0'][k]; g.fill();
    }
  }
  g.restore();
}

/** The eggs of a beast: they glow, in a ring that it lies in. `r`: how far out they lie. */
function eggs(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save();
  g.translate(x, y + r * 0.1);
  for (const a of [0.5, 1.25, 2, 2.75, 3.6, 5.1, 5.9]) { // (radians)
    g.save();
    g.translate(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.52);
    glow(g, r * 0.32, 'rgba(184,255,74,0.4)');
    g.beginPath(); g.ellipse(0, 0, r * 0.12, r * 0.16, Math.cos(a) * 0.5, 0, FULL_TURN); g.fillStyle = '#7fae4a'; g.fill();
    g.beginPath(); g.ellipse(-r * 0.03, -r * 0.05, r * 0.05, r * 0.07, 0, 0, FULL_TURN); g.fillStyle = '#e6ffc0'; g.fill();
    g.restore();
  }
  g.restore();
}

/** An old shipyard: a hull that was never finished, in a frame of girders with lamps on it. `r`: half its width. */
function shipyard(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => { g.beginPath(); g.moveTo(x0 * r, y0 * r); g.lineTo(x1 * r, y1 * r); g.strokeStyle = color; g.lineWidth = width * r; g.stroke(); };
  g.save();
  g.translate(x, y);
  g.rotate(-0.1);
  // The girders behind, the hull with its ribs bare at the back, and the girders in front.
  line(-0.9, -0.5, 0.9, -0.5, '#4b586e', 0.12);
  for (const dx of [-0.75, 0, 0.75]) line(dx, -0.5, dx, 0.5, '#3e4a5e', 0.08);
  g.beginPath(); g.moveTo(r * 0.8, 0); g.lineTo(r * 0.35, -r * 0.24); g.lineTo(-r * 0.15, -r * 0.27); g.lineTo(-r * 0.15, r * 0.27); g.lineTo(r * 0.35, r * 0.24); g.closePath();
  g.fillStyle = '#8b7f73'; g.fill();
  line(0.72, -0.02, -0.15, -0.16, '#b8aa9a', 0.05);
  for (const dx of [-0.28, -0.42, -0.56]) line(dx, -0.24, dx, 0.24, '#8b7f73', 0.05);
  line(-0.62, 0, -0.15, 0, '#8b7f73', 0.06);
  line(-0.9, 0.5, 0.9, 0.5, '#8d9ab0', 0.14);
  line(-0.9, 0.46, 0.9, 0.46, '#d3dbe7', 0.04);
  for (const dx of [-0.38, 0.38]) { line(dx, 0.46, dx, 0.2, '#75839b', 0.07); line(dx, -0.46, dx, -0.3, '#75839b', 0.07); }
  for (const dx of [-0.75, -0.25, 0.25, 0.75]) { g.beginPath(); g.arc(dx * r, r * 0.5, r * 0.06, 0, FULL_TURN); g.fillStyle = '#ffd98a'; g.fill(); }
  g.restore();
}

/** A research station: a wheel seen from the side and above, on spokes around a hub, with its lights on. `r`: half its width. */
function station(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const wheel = (dy: number, by: number, color: string, width: number, from = 0, to: number = FULL_TURN) => {
    g.beginPath(); g.ellipse(0, dy, r * by, r * by * 0.42, 0, from, to); g.strokeStyle = color; g.lineWidth = width; g.stroke();
  };
  const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.strokeStyle = color; g.lineWidth = width; g.stroke(); };
  g.save();
  g.translate(x, y);
  g.rotate(-0.16);
  // The mast below, the wheel's far half, the spokes, the hub, and the near half over them.
  line(0, 0, 0, r * 0.75, '#5d6b82', r * 0.1);
  wheel(0, 0.9, '#4b586e', r * 0.2, FULL_TURN / 2, FULL_TURN);
  for (const [dx, dy] of [[-0.86, 0], [0.86, 0], [-0.42, -0.31], [0.42, -0.31], [-0.42, 0.31], [0.42, 0.31]]) line(0, 0, dx * r, dy * r, '#75839b', r * 0.07);
  line(0, r * 0.12, 0, -r * 0.62, '#aeb9ca', r * 0.24);
  line(0, -r * 0.62, 0, -r * 0.95, '#75839b', r * 0.05);
  wheel(0, 0.9, '#8d9ab0', r * 0.22, 0, FULL_TURN / 2);
  wheel(-r * 0.05, 0.9, '#d3dbe7', r * 0.06, 0, FULL_TURN / 2);
  g.fillStyle = '#ffd98a';
  for (let k = 1; k < 8; k++) { const a = (FULL_TURN * k) / 16; g.fillRect(Math.cos(a) * r * 0.9 - r * 0.03, Math.sin(a) * r * 0.38 + r * 0.03, r * 0.06, r * 0.05); }
  g.fillStyle = '#ff7a6b';
  g.fillRect(-r * 0.04, -r * 1, r * 0.08, r * 0.08);
  g.restore();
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
  const canvas = document.createElement('canvas'), W = Math.round((SKY_ROWS * SKY_W) / SKY_H), g = canvas.getContext('2d');
  if (!g) return null;
  canvas.width = W;
  canvas.height = SKY_ROWS;
  const image = g.createImageData(W, SKY_ROWS), space = [1, 3, 5].map((i) => parseInt(EMPTY_SPACE.slice(i, i + 2), 16));
  let row = SKY_ROWS;
  for (const band of bands) for (let at = 0; at < band.length; at += W * 4) {
    row--;
    for (let x = 0; x < W * 4; x += 4) {
      const through = 1 - band[at + x + 3] / 255, to = row * W * 4 + x;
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
    const a = (FULL_TURN * (i + 0.5)) / 6, corner = spotOf({ x: x + Math.cos(a) * size, y: y + Math.sin(a) * size }, map);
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

/** Under a thing that hovers over the map: `size` is how far it reaches, in hexes. */
const shadow = (g: CanvasRenderingContext2D, spot: Spot, size: number): void => onMap(g, spot, () => glow(g, spot.hex * size, 'rgba(0,0,0,0.75)'));

/** A portrait `size` across, turned clockwise from nose up. Nothing until it is there. */
function picture(g: CanvasRenderingContext2D, what: { canvas: HTMLCanvasElement } | null, x: number, y: number, size: number, turn = 0): void {
  if (!what) return;
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  g.drawImage(what.canvas, -size / 2, -size / 2, size, size);
  g.restore();
}

/** Light, or shade, that fades out over `r`. */
function glow(g: CanvasRenderingContext2D, r: number, color: Color): void {
  const light = g.createRadialGradient(0, 0, 0, 0, 0, r);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  g.fillStyle = light;
  g.fillRect(-r, -r, r * 2, r * 2);
}

/** How large words are written: never too small to read, or larger than they need to be. */
const letters = (size: number): number => clamp(size, 10.5, 18);

/** Where the words over a place go, whose hex is `s` large with its middle at `y`: a fact, and over it the name of the faction whose homeworld it is. */
export function linesOver(y: number, s: number): { fact: number; faction: number } {
  const fact = y - s * (HOVER + 0.56);
  return { fact, faction: fact - letters(s * 0.28) * 1.05 };
}

/** Words around a spot, with a dark edge so that they can be read over anything. `within`: a long name is drawn narrower to fit. */
function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: Color, bold = false, within?: number): void {
  g.font = `${bold ? 700 : 500} ${letters(size)}px system-ui, sans-serif`;
  if (text === '?') g.font = `700 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 3.5;
  g.strokeStyle = 'rgba(4,7,15,0.85)';
  g.strokeText(text, x, y, within);
  g.fillStyle = color;
  g.fillText(text, x, y, within);
}
