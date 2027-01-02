// How the campaign's map (src/campaign/ui/campaign-map.ts) puts pictures of ships, places, planets and rocks (src/render/models/portraits.ts) on a plain 2D
// context: turned, broken in two, and the light and shade around them.

import type { Color } from '../../config/types.ts';

/** The color of what is there to be had. */
export const GOODS = '#ffd27a';

/** The wreck of a ship: its picture in two halves that have drifted apart, one of them still glowing where it broke. `size`: how long it was. */
export function brokenShip(
  g: CanvasRenderingContext2D,
  ship: Parameters<typeof picture>[1],
  x: number,
  y: number,
  size: number,
): void {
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
    for (const [dx, dy] of [
      [1, -1],
      [0.05, -1],
      [-0.06, -0.16],
      [0.07, -0.05],
      [-0.05, 0.07],
      [0.04, 0.17],
      [-0.02, 1],
      [1, 1],
    ] as const)
      g.lineTo((side > 0 ? dx : dx - (dx === 1 ? 2 : 0)) * size, dy * size); // lint-ok bare-number: the left or the right half of the picture
    g.clip();
    picture(g, ship, 0, 0, size);
    g.restore();
  }
  g.restore();
}

/** A portrait `size` across, turned clockwise from nose up. Nothing until it is there. */
export function picture(
  g: CanvasRenderingContext2D,
  what: { canvas: HTMLCanvasElement } | null,
  x: number,
  y: number,
  size: number,
  turn = 0,
): void {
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
