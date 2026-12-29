import { makeNoise } from './texgen.ts';
import { FULL_TURN } from './angles.ts';
import { clamp01, rampDown } from './curves.ts';
import { clamp } from './util.ts';

export type CloudLook = 'thunderhead' | 'cyclone' | 'plasma' | 'nebula' | 'dust';
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
type RGB = readonly [number, number, number];
const ramp = (stops: readonly RGB[], t: number): RGB => { const x = clamp(t, 0, 0.9999) * (stops.length - 1), i = Math.floor(x), f = x - i; return [0, 1, 2].map((k) => mix(stops[i][k], stops[i + 1][k], f)) as unknown as RGB; };

/** The colour and cover (0 to 1) of cloud at a spot of the flat map, in hexes. `hexes`: the middles of those it fills. */
export function cloudAt(look: CloudLook, hexes: readonly { x: number; y: number }[], seed: number): (x: number, y: number) => [number, number, number, number] {
  const n = makeNoise(seed), cx = hexes.reduce((s, h) => s + h.x, 0) / hexes.length, cy = hexes.reduce((s, h) => s + h.y, 0) / hexes.length;
  const reach = Math.max(1.3, ...hexes.map((h) => Math.hypot(h.x - cx, h.y - cy) + 0.9));
  const f = (x: number, y: number, z = 0, o = 5) => n.fbm(x, y, z, o);
  const cover = (x: number, y: number) => { let c = 0; for (const h of hexes) { const d = Math.hypot(x - h.x, y - h.y); c += rampDown(d, 1.45) ** 2 * 2.2; } return Math.min(1, c); };
  const curl = look === 'thunderhead' ? 0.55 : look === 'nebula' ? 0.6 : 1.6;
  const dense = (x: number, y: number, s: number) => { const wx = f(x * 0.9 * s, y * 0.9 * s, 3, 3), wy = f(x * 0.9 * s + 9, y * 0.9 * s, 5, 3); return 0.5 + 0.9 * f(x * s + wx * curl, y * s + wy * curl, 1); };
  if (look === 'plasma') return (x, y) => {
    const c = cover(x, y), wx = f(x, y, 3, 3), wy = f(x + 7, y, 4, 3), ridge = (s: number, z: number) => Math.max(0, 1 - Math.abs(f(x * s + wx * 1.8, y * s + wy * 1.8, z, 4)) * 3.4);
    const veins = ridge(1, 1) ** 7 + 0.55 * ridge(2.1, 8) ** 8, haze = step(0.1, 0.9, c * (0.55 + 0.8 * dense(x, y, 1.1)));
    const col = ramp([[30, 14, 90], [70, 50, 215], [90, 200, 255], [235, 250, 255]], veins * 0.95 + haze * 0.22);
    return [...col, Math.min(1, haze * 0.72 + veins * step(0.05, 0.5, c))] as [number, number, number, number];
  };
  if (look === 'cyclone') return (x, y) => {
    const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy) / reach, a = Math.atan2(dy, dx) + f(x * 1.2, y * 1.2, 2, 3) * 0.5;
    const swirl = a + Math.log(r + 0.09) * 2.4, arm = 0.5 + 0.5 * Math.cos(swirl * 3), qa = swirl, d = f(Math.cos(qa) * 1.6 + r * 1.4, Math.sin(qa) * 1.6, r * 5, 5);
    const eye = step(0.05, 0.17, r), wall = Math.exp(-(((r - 0.2) / 0.09) ** 2)), edge = 1 - step(0.72 + 0.2 * arm, 1.06, r), body = (0.32 + 0.68 * arm) * (0.75 + 0.9 * d);
    const lit = Math.max(0, body * 0.85 + wall * 0.55);
    const col = ramp([[18, 14, 52], [66, 52, 150], [134, 122, 232], [214, 214, 255]], lit * eye);
    return [...col, edge * step(0.02, 0.3, cover(x, y)) * Math.min(1, 0.3 + body * 0.95 + wall) * mix(0.75, 1, eye)] as [number, number, number, number];
  };
  const S = { thunderhead: [[16, 14, 38], [52, 46, 98], [112, 104, 176], [206, 202, 245]], nebula: [[88, 24, 120], [225, 70, 160], [235, 120, 190], [90, 190, 220], [160, 235, 240]], dust: [[60, 48, 40], [110, 90, 72], [160, 136, 110], [200, 180, 150]] } as const;
  return (x, y) => {
    const c = cover(x, y), s = look === 'thunderhead' ? 1.5 : look === 'nebula' ? 0.8 : 0.95, d = dense(x, y, s), up = dense(x - 0.07, y - 0.1, s), light = (d - up) * (look === 'thunderhead' ? 2.6 : 2);
    const thick = c * (0.5 + 0.95 * d), a = step(look === 'thunderhead' ? 0.18 : 0.15, look === 'thunderhead' ? 0.62 : 0.95, thick);
    const hue = look === 'nebula' ? 0.42 + 1.3 * f(x * 0.8, y * 0.8, 12, 3) + light * 0.12 : 0.32 + (d - 0.5) * 0.4 + light;
    return [...ramp(S[look], hue), a * (look === 'thunderhead' ? 0.95 : look === 'nebula' ? 0.8 : 0.4)] as [number, number, number, number];
  };
}

/** A bolt of lightning with branches, as lines of [x, y] and how strong each is. */
export function bolt(rng: () => number, from: [number, number], to: [number, number], strength = 1): { pts: [number, number][]; strength: number }[] {
  let pts: [number, number][] = [from, to];
  for (let round = 0; round < 5; round++) pts = pts.flatMap((p, i) => { if (!i) return [p]; const q = pts[i - 1], l = Math.hypot(p[0] - q[0], p[1] - q[1]), off = (rng() - 0.5) * l * 0.5; return [[(p[0] + q[0]) / 2 - ((p[1] - q[1]) / l) * off, (p[1] + q[1]) / 2 + ((p[0] - q[0]) / l) * off], p] as [number, number][]; });
  const out = [{ pts, strength }];
  if (strength > 0.4) for (const at of [8, 15, 22]) if (rng() < 0.8) {
    const [x, y] = pts[at], a = Math.atan2(to[1] - from[1], to[0] - from[0]) + (rng() < 0.5 ? -1 : 1) * (0.4 + rng() * 0.5), l = Math.hypot(to[0] - from[0], to[1] - from[1]) * (0.25 + rng() * 0.25);
    out.push(...bolt(rng, [x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l], strength * 0.38));
  }
  return out;
}
void FULL_TURN;
