// A power-up's picture, for the How to play screen.

import { FULL_TURN } from '../../maths/angles.ts';
import { emblemOf, type Emblem } from '../../render/fx/power-up.ts';
import type { PowerUpKind } from '../../config/types.ts';

/** The eight rounded points of a hit: how far out its edge is, all the way round. */
const BURST = Array.from({ length: 64 }, (_, i) => {
  const a = (i / 64) * FULL_TURN,
    r = 0.42 + 0.2 * Math.cos(8 * a);
  return `${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`;
}).join('L');

/** The emblems, as `outsideEmblem` in src/render/fx/power-up.ts draws them in a fight: keep the two in step. In medallion radii, y down. */
const EMBLEM_PATHS: Record<Emblem, string> = {
  cross: 'M-.17-.52H.17V-.17H.52V.17H.17V.52H-.17V.17H-.52V-.17H-.17Z',
  bolt: 'M.16-.66-.36 .1H.1ZM-.16 .66 .36-.1H-.1Z',
  shield: 'M-.45-.48H.45V-.1A.7 .7 0 0 1 0 .554 .7 .7 0 0 1-.45-.1Z',
  burst: `M${BURST}Z`,
  chevrons: [-0.42, 0.08]
    .map(
      (y) =>
        `M0 ${y - 0.13}L.46 ${(y + 0.238).toFixed(3)}V${(y + 0.498).toFixed(3)}L0 ${y + 0.13}-.46 ${(y + 0.498).toFixed(3)}V${(y + 0.238).toFixed(3)}Z`,
    )
    .join(''),
};

/** A power-up as it looks in a fight: its emblem on a dark medallion, both in its colour. */
export const PowerUpIcon = ({ what, className }: { what: PowerUpKind; className?: string }) => (
  <svg
    className={className}
    viewBox="-1.1 -1.1 2.2 2.2"
    aria-hidden="true"
    data-emblem={emblemOf(what)}
    style={{ color: what.color }}
  >
    <circle r="0.98" className="fill-space stroke-current" strokeWidth="0.13" />
    <path d={EMBLEM_PATHS[emblemOf(what)]} className="fill-current" />
  </svg>
);
