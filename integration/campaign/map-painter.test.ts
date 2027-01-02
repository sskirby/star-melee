// What is painted on the campaign's map (MapPainter in src/campaign/ui/campaign-map.ts), on a canvas that only notes which pictures and lines it is given.
// Where its hexes are: unit/src/campaign/ui/campaign-map.test.ts. How it looks: e2e/campaign/campaign.map.spec.ts and /verify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapPainter, placeOf, type MapSize } from '../../src/campaign/ui/campaign-map.ts';
import { hexesOf, sameHex, type Hex } from '../../src/maths/hex.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import type { Portraits } from '../../src/render/models/portraits.ts';
import type { CampaignTerrain, PlaceLook } from '../../src/config/campaign-types.ts';
import type { ShipConfig } from '../../src/config/types.ts';
import { campaign } from '../support/campaign-game.ts';

/** A picture on the map: of what, where its middle is and how opaque. */
interface Drawn {
  what: string;
  x: number;
  y: number;
  width: number;
  height: number;
  alpha: number;
  canvas: Cloud;
}
interface Line {
  color: string;
  points: number[][];
}
/** A canvas made while painting: only clouds have pixels. */
interface Cloud {
  width: number;
  height: number;
  data?: Uint8ClampedArray;
  what?: string;
}

Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} }); // (`paint` paints at once)

const ROOM = { width: 940, height: 620 },
  THERE: Hex = { row: 4, col: 6 },
  FAR_OFF: Hex = { row: 0, col: 0 };

/** Notes what is drawn, with `translate` and the opacity, but not turned. */
function noting() {
  const drawn: Drawn[] = [],
    lines: Line[] = [],
    saved: [number, number, number][] = [],
    state: Record<string, unknown> = { globalAlpha: 1, strokeStyle: '' };
  let x = 0,
    y = 0,
    points: number[][] = [];
  const does: Record<string, (...args: never[]) => unknown> = {
    save: () => {
      saved.push([x, y, state.globalAlpha as number]);
    },
    restore: () => {
      [x, y, state.globalAlpha] = saved.pop()!;
    },
    translate: (dx: number, dy: number) => {
      x += dx;
      y += dy;
    },
    beginPath: () => {
      points = [];
    },
    lineTo: (px: number, py: number) => {
      points.push([px, py]);
    },
    stroke: () => {
      lines.push({ color: state.strokeStyle as string, points });
    },
    drawImage: (canvas: Cloud, left: number, top: number, width: number, height: number) => {
      drawn.push({
        what: canvas.what ?? (canvas.data ? 'cloud' : 'fog'),
        x: x + left + width / 2,
        y: y + top + height / 2,
        width,
        height,
        alpha: state.globalAlpha as number,
        canvas,
      });
    },
    measureText: () => ({ width: 10 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
  };
  const g = new Proxy(state, { get: (_, name: string) => state[name] ?? does[name] ?? (() => {}) });
  return { g, drawn, lines };
}

/** Pictures that are there at once, and say what they are of. */
const portraits = (() => {
  const of = (what: string) => ({ canvas: { what }, url: '' });
  return {
    place: (look: PlaceLook) => of(look),
    ship: (cfg: ShipConfig) => of(cfg.id),
    planet: () => of('planet'),
    rock: () => of('rock'),
    body: (_: unknown, __: number, kind: string) => of(kind),
  };
})() as unknown as Portraits;

interface Map {
  c: Campaign;
  size: MapSize;
  paint: (room?: typeof ROOM) => { size: MapSize; drawn: Drawn[]; lines: Line[]; clouds: Drawn[] };
  cloudsMade: () => number;
}
/** A campaign's map with nothing on it but the ark and the flagship, far from THERE, and all of it seen. */
async function emptyMap(): Promise<Map> {
  const { p, c } = await campaign(),
    { game } = p,
    { rules, state } = c;
  let made = 0;
  (document as unknown as { createElement: () => Cloud }).createElement = () => {
    const { g } = noting(),
      canvas: Cloud = { width: 0, height: 0 };
    Object.assign(g, {
      createImageData: (w: number, h: number) => {
        made++;
        return { data: (canvas.data = new Uint8ClampedArray(w * h * 4)) };
      },
    });
    Object.assign(canvas, { getContext: () => g });
    return canvas;
  };
  Object.assign(state, {
    places: [],
    terrain: [],
    quests: [],
    ark: FAR_OFF,
    flagship: { ...state.flagship, row: 8, col: 12 },
    seen: [...hexesOf(rules.map).keys()],
  });
  let noted = noting();
  const painter = new MapPainter({ style: {}, getContext: () => noted.g } as unknown as HTMLCanvasElement);
  painter.fit(ROOM, rules.map);
  // (Without a sky, which is painted later on a canvas of its own.)
  painter.show({
    campaign: c,
    cursor: FAR_OFF,
    game: { ...game.config.game, render: { ...game.config.game.render, nebulaPalettes: [] } },
    ships: game.config.ships,
    portraits,
  });
  return {
    c,
    size: painter.fit(ROOM, rules.map),
    cloudsMade: () => made,
    paint: (room = ROOM) => {
      noted = noting();
      const size = painter.fit(room, rules.map);
      return { size, ...noted, clouds: noted.drawn.filter((d) => d.what === 'cloud') };
    },
  };
}
/** The same with a place THERE. */
async function withPlace(look: PlaceLook, guard?: string): Promise<Map> {
  const map = await emptyMap(),
    { rules, state } = map.c,
    kind = rules.places.find((k) => k.look === look)!;
  state.places = [
    { kind: kind.id, ...THERE, name: 'It', guards: kind.options.map(() => (guard ? [guard] : [])), ours: false },
  ];
  return map;
}
/** The same with terrain in these hexes. */
async function withTerrain(look: CampaignTerrain['look'], hexes: Hex[] = [THERE]): Promise<Map> {
  const map = await emptyMap();
  map.c.state.terrain = [{ kind: map.c.rules.terrain.find((t) => t.look === look)!.id, hexes }];
  return map;
}
/** What is drawn in a hex, but for clouds and fog. */
const inHex = ({ drawn, size }: ReturnType<Map['paint']>, h = THERE) => {
  const at = placeOf(h, size);
  return drawn.filter((d) => !['cloud', 'fog'].includes(d.what) && Math.hypot(d.x - at.x, d.y - at.y) < at.hex * 0.87);
};
/** Of what each picture in THERE is. */
const shownThere = (painted: ReturnType<Map['paint']>) => inHex(painted).map((d) => d.what);
/** Whether a picture lies over the middle of a hex. */
function liesOver(picture: Drawn, h: Hex, size: MapSize): boolean {
  const at = placeOf(h, size);
  return Math.abs(picture.x - at.x) < 2 && Math.abs(picture.y - at.y) < 2;
}
/** The middle of a cloud's colour, as red, green and blue. */
function colorOf({ canvas: { data } }: Drawn): number[] {
  const sum = [0, 0, 0];
  for (let i = 0; i < data!.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data![i + k] * data![i + 3];
  return sum;
}

for (const look of [
  'mine',
  'station',
  'shipyard',
  'gate',
  'relay',
  'listeningPost',
  'market',
  'vault',
  'call',
  'convoy',
  'refugees',
] as const) {
  test(`the ${look} on the map is shown by its own model`, async () => {
    assert.deepEqual(shownThere((await withPlace(look)).paint()), [look]);
  });
}

test('a nest on the map has its beast in it', async () => {
  assert.deepEqual(shownThere((await withPlace('nest', 'hive_kraken')).paint()), ['nest', 'hive_kraken']);
});

test('an old battlefield is shown by two broken ships of the Dominion', async () => {
  const map = await withPlace('wrecks'),
    halves = shownThere(map.paint());
  assert.equal(halves.length, 4);
  assert.equal(new Set(halves).size, 2);
  for (const id of halves) assert.ok(map.c.rules.dominion.includes(id), id);
});

test('the last ark is shown as an ark in two halves', async () => {
  const map = await withPlace('lastArk'),
    ark = map.c.rules.ark.ship;
  assert.deepEqual(shownThere(map.paint()), [ark, ark]);
});

test('a place is dimmed while the ark is over it', async () => {
  const map = await withPlace('station'),
    shown = () => inHex(map.paint()).find((d) => d.what === 'station')!.alpha;
  assert.equal(shown(), 1);
  map.c.state.ark = THERE;
  assert.ok(shown() < 0.7);
});

test('an ion storm is a blue cloud', async () => {
  const [r, g, b] = colorOf((await withTerrain('storm')).paint().clouds[0]);
  assert.ok(b > r && b > g, `${[r, g, b]}`);
});

test('a nebula is a pink cloud', async () => {
  const [r, g, b] = colorOf((await withTerrain('nebula')).paint().clouds[0]);
  assert.ok(r > b && b > g, `${[r, g, b]}`);
});

test('an asteroid belt is a cloud of brown dust', async () => {
  const [r, g, b] = colorOf((await withTerrain('belt')).paint().clouds[0]);
  assert.ok(r > g && g > b, `${[r, g, b]}`);
});

for (const look of ['star', 'blackHole'] as const) {
  test(`a ${look} on the map is shown by its own picture`, async () => {
    assert.deepEqual([...new Set(shownThere((await withTerrain(look)).paint()))], [look]);
  });
}

test('the rocks of a belt all lie in its hexes', async () => {
  const painted = (await withTerrain('belt')).paint(),
    rocks = painted.drawn.filter((d) => d.what === 'rock');
  assert.ok(rocks.length >= 20, `${rocks.length} rocks`);
  assert.equal(inHex(painted).length, rocks.length);
});

test('lightning strikes in a storm', async () => {
  const hexes = hexesOf({ width: 6, height: 4 }),
    bolts = (await withTerrain('storm', hexes)).paint().lines.filter((l) => l.color === '#ffffff');
  assert.ok(bolts.length > hexes.length / 2, `${bolts.length} lines`);
});

test('a cloud lies only over the hexes that the player can see', async () => {
  const map = await withTerrain('nebula', [THERE, { row: 4, col: 9 }]),
    all = map.paint().clouds[0];
  map.c.state.seen = map.c.state.seen.filter((i) => sameHex(hexesOf(map.c.rules.map)[i], THERE));
  const {
    clouds: [some],
    size,
  } = map.paint();
  assert.ok(some.width < all.width / 1.5, `${some.width} of ${all.width}`);
  assert.ok(liesOver(some, THERE, size));
});

test('no cloud shows where the player has seen nothing of it', async () => {
  const map = await withTerrain('nebula');
  map.c.state.seen = [];
  assert.deepEqual(map.paint().clouds, []);
});

test('a cloud stays over its hex when the map is resized', async () => {
  const map = await withTerrain('storm');
  for (const room of [ROOM, { width: 1500, height: 900 }]) {
    const {
        clouds: [cloud],
        size,
      } = map.paint(room),
      at = placeOf(THERE, size);
    assert.ok(liesOver(cloud, THERE, size), `${cloud.x}, ${cloud.y} instead of ${at.x}, ${at.y}`);
  }
});

test('a cloud is not made again when the map is resized', async () => {
  const map = await withTerrain('storm');
  map.paint();
  const before = map.cloudsMade();
  assert.ok(before > 0);
  map.paint({ width: 1500, height: 900 });
  assert.equal(map.cloudsMade(), before);
});
