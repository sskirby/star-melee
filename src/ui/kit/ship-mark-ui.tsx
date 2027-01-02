// A player's ship mark as it goes before their name, in the boxes over a fight and on the pilot arena's page (src/render/ship-marks.ts).

import { markPath, shipMark } from '../../render/ship-marks.ts';
import { marksShown } from '../../settings/settings.ts';
import type { ShipNumber } from '../../sim/world/seats.ts';

/** The mark of the player in this seat, if marks are shown. `severalFly`: whether two or more people fly in the fight. */
export const MarkIcon = ({ player, severalFly }: { player: ShipNumber; severalFly: boolean }) =>
  marksShown(severalFly) && (
    <svg
      className="mark mr-1 inline-block size-2.5 fill-(--pc)"
      viewBox="-1.1 -1.1 2.2 2.2"
      role="img"
      aria-label={shipMark(player).name}
    >
      <path d={markPath(shipMark(player))} />
    </svg>
  );
