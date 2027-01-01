// The parts of the Dominion's flagship, and where they are on its hull. What they do: src/sim/ship/flagship-hull.ts and src/sim/turn/flagship.ts.

/** What a part of the flagship does. */
export type PartKind = 'nose' | 'battery' | 'hangar' | 'engines';

/** Where a part is on the hull: ahead of the flagship's middle and to its left, and how big, as shares of the hull's `size` (src/render/models/hulls/flagship.ts draws them there). `faces`: the middle of what a battery can fire at, in degrees from the nose. */
interface Spot {
  kind: PartKind;
  x: number;
  y: number;
  r: number;
  faces?: number;
}
export const PARTS = {
  nose: { kind: 'nose', x: 0.82, y: 0, r: 0.22 },
  hangar: { kind: 'hangar', x: 0.46, y: 0, r: 0.25 },
  port: { kind: 'battery', x: -0.48, y: 0.43, r: 0.25, faces: 75 },
  starboard: { kind: 'battery', x: -0.48, y: -0.43, r: 0.25, faces: -75 },
  engines: { kind: 'engines', x: -0.64, y: 0, r: 0.23 },
} satisfies Record<string, Spot>;
export type PartName = keyof typeof PARTS;
export const PART_NAMES = Object.keys(PARTS) as PartName[];
