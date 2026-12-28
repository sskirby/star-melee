// What the campaign's map shows on its places, drawn by hand: a station, a gate, a market... Each is drawn around a spot, on a plain
// 2D context, by the map (src/campaign-map.ts), which says where and how large. The pictures of ships, planets and
// rocks are portraits (src/portraits.ts).

import { FULL_TURN, QUARTER_TURN } from './angles.ts';
import type { Color } from './types.ts';

/** The color of what is there to be had. */
export const GOODS = '#ffd27a';

/** The wreck of an ark: its picture in two halves that have drifted apart, one of them still glowing where it broke. `size`: how long it was. */
export function brokenArk(g: CanvasRenderingContext2D, ark: Parameters<typeof picture>[1], x: number, y: number, size: number): void {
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
export function beacon(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save();
  g.translate(x, y + r * 0.35);
  g.strokeStyle = GOODS;
  const before = g.globalAlpha;
  for (const [k, by] of [0.45, 0.75, 1.05].entries()) {
    g.globalAlpha *= k ? 0.7 : 1;
    g.lineWidth = r * 0.09;
    for (const side of [0, FULL_TURN / 2]) { g.beginPath(); g.arc(0, -r * 0.55, r * by, side - 0.65, side + 0.65); g.stroke(); }
  }
  g.globalAlpha = before;
  // A tripod with a lamp on it.
  g.strokeStyle = '#aeb9ca';
  g.lineWidth = r * 0.1;
  for (const dx of [-0.36, 0, 0.36]) { g.beginPath(); g.moveTo(0, -r * 0.45); g.lineTo(dx * r, r * 0.42); g.stroke(); }
  g.fillStyle = '#ffe7b0';
  g.beginPath(); g.arc(0, -r * 0.55, r * 0.17, 0, FULL_TURN); g.fill();
  g.restore();
}

/** A gate: a ring that stands up, with light in it. `r`: half its height. */
export function gate(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function convoy(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function listeningPost(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function relay(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function refugees(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function vault(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function market(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function eggs(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function shipyard(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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
export function station(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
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

/** A portrait `size` across, turned clockwise from nose up. Nothing until it is there. */
export function picture(g: CanvasRenderingContext2D, what: { canvas: HTMLCanvasElement } | null, x: number, y: number, size: number, turn = 0): void {
  if (!what) return;
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  g.drawImage(what.canvas, -size / 2, -size / 2, size, size);
  g.restore();
}

/** Light, or shade, that fades out over `r`. */
export function glow(g: CanvasRenderingContext2D, r: number, color: Color): void {
  const light = g.createRadialGradient(0, 0, 0, 0, 0, r);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  g.fillStyle = light;
  g.fillRect(-r, -r, r * 2, r * 2);
}
