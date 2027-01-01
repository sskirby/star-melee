// Where a beam meets what it hits, as drawn. The simulation counts everything as a circle and ends a beam at its edge,
// but few hulls fill theirs: this finds how much further the beam has to be drawn to touch one.
//
// Seen from above, a beam covers everything over and under its line. So a hull is cut along that upright plane, as it
// is posed right now, and the beam meets it at the nearest point of the cut.

import * as THREE from 'three';
import { lerp } from '../../maths/curves.ts';

/** Each vertex of the mesh at hand: how far off to the side of the beam's line it is, and how far along it. (Kept, to be used again.) */
let aside = new Float32Array(0),
  along = new Float32Array(0);

/**
 * How far along a line the drawn `hull` begins, for a line from (x, y) in the direction `angle`, both as seen from
 * the middle of `obj`, which holds the hull. For a line that passes the hull by, it is where the two are closest. 0 if the line
 * starts in the hull, null if there is nothing solid ahead.
 */
export function hullAlong(
  obj: THREE.Object3D,
  hull: THREE.Object3D,
  x: number,
  y: number,
  angle: number,
): number | null {
  obj.updateWorldMatrix(true, true);
  const dirX = Math.cos(angle),
    dirY = Math.sin(angle);
  const startX = x + obj.matrixWorld.elements[12],
    startY = y + obj.matrixWorld.elements[13];
  let meets = Infinity,
    closest = Infinity,
    level: number | null = null;
  let first = 0,
    last = 0;
  /** Take in where the line crosses the edge between these two vertices, if it does. */
  const cross = (p: number, q: number): void => {
    if (aside[p] * aside[q] > 0) return;
    const gap = aside[p] - aside[q],
      at = gap === 0 ? along[p] : lerp(along[p], along[q], aside[p] / gap);
    if (at < first) first = at;
    if (at > last) last = at;
  };
  const cut = (mesh: THREE.Mesh): void => {
    const { geometry } = mesh,
      m = mesh.matrixWorld.elements;
    const at = geometry.attributes.position.array,
      corners = geometry.index?.array,
      n = at.length / 3;
    if (aside.length < n) {
      aside = new Float32Array(n);
      along = new Float32Array(n);
    }
    // (Both are worked out right from the mesh's own coordinates: a hull has tens of thousands of these.)
    const sideX = m[0] * dirY - m[1] * dirX,
      sideY = m[4] * dirY - m[5] * dirX,
      sideZ = m[8] * dirY - m[9] * dirX,
      side = (m[12] - startX) * dirY - (m[13] - startY) * dirX;
    const onX = m[0] * dirX + m[1] * dirY,
      onY = m[4] * dirX + m[5] * dirY,
      onZ = m[8] * dirX + m[9] * dirY,
      on = (m[12] - startX) * dirX + (m[13] - startY) * dirY;
    for (let i = 0, k = 0; i < n; i++, k += 3) {
      const x = at[k],
        y = at[k + 1],
        z = at[k + 2];
      const off = (aside[i] = sideX * x + sideY * y + sideZ * z + side);
      const far = (along[i] = onX * x + onY * y + onZ * z + on);
      if (far >= 0 && Math.abs(off) < closest) {
        closest = Math.abs(off);
        level = far;
      }
    }
    for (let i = 0, end = corners?.length ?? n; i + 2 < end; i += 3) {
      const a = corners ? corners[i] : i,
        b = corners ? corners[i + 1] : i + 1,
        c = corners ? corners[i + 2] : i + 2;
      if (aside[a] > 0 ? aside[b] > 0 && aside[c] > 0 : aside[a] < 0 && aside[b] < 0 && aside[c] < 0) continue;
      // The line runs over this triangle from the first edge it crosses to the last.
      first = Infinity;
      last = -Infinity;
      cross(a, b);
      cross(b, c);
      cross(c, a);
      if (last >= 0) meets = Math.min(meets, Math.max(0, first));
    }
  };
  const visit = (o: THREE.Object3D): void => {
    if (o instanceof THREE.Mesh && isSolid(o.material)) cut(o);
    for (const child of o.children) if (child.visible) visit(child);
  };
  visit(hull); // (itself even if it is hidden: a ship that shimmers is still there)
  return meets < Infinity ? meets : level;
}

/** Something solid, not a light, a flame or an effect laid over the hull. */
const isSolid = (m: THREE.Material): boolean =>
  m.visible && m.blending === THREE.NormalBlending && !(m instanceof THREE.ShaderMaterial);
