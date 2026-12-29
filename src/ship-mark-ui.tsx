// A player's ship mark as it goes before their name, in the boxes over a fight and on the pilot arena's page (src/ship-marks.ts).

import { markPath, shipMark } from './ship-marks.ts';
import { settings } from './settings.ts';

/** The mark of the player in this seat, unless marks are off. */
export const MarkIcon = ({ player }: { player: number }) => settings().shipMarks && (
  <svg className="mark mr-1 inline-block size-2.5 fill-(--pc)" viewBox="-1.1 -1.1 2.2 2.2" role="img" aria-label={shipMark(player).name}><path d={markPath(shipMark(player))} /></svg>);
