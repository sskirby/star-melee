// What several of the campaign's screens are made of: a ship's picture, its improvements, and the looks of small marks and buttons.

import { scansText } from '../campaign-words.ts';
import { Icon } from '../../gauntlet/ui/run-parts.tsx';
import { Button, cx, Picture } from '../../ui/kit/ui-kit.tsx';
import type { Campaign, FleetShip } from '../campaign.ts';
import type { Game } from '../../app/main.ts';
import type { GauntletUpgrade, ShipConfig } from '../../config/types.ts';
import { improvementsOn, scansOf } from '../blueprints.ts';
import { builtAs } from '../fleet.ts';
import { TAKE_BACK } from '../map-actions.ts';

type GameProps = { g: Game };

export type MapProps = GameProps & { c: Campaign };

/** A ship's picture, or room for it until it is drawn. */
export const ShipPicture = ({ g, s, className }: GameProps & { s: ShipConfig; className: string }) => (
  <Picture url={g.portraits.ship(s)?.url} className={cx('flex-none', className)} />
);

/** The way back into the fight that was just lost, for an ark that can take it back. */
export const TakeBack = ({ g, className }: GameProps & { className?: string }) => (
  <Button id="btn-take-back" className={className} onClick={() => g.campaign.takeBack()}>
    {TAKE_BACK.label}
  </Button>
);

/** The small buttons of the fleet. */
export const SMALL = 'px-1.5 py-0.5 text-xs whitespace-nowrap phone:text-2xs';

/** What a screen reader calls a ship of the fleet in the names of its buttons: two of a kind are told apart by their docks. */
export function dockName(c: Campaign, ship: FleetShip): string {
  const { name } = builtAs(c, ship);
  return c.state.fleet.filter((other) => builtAs(c, other).name === name).length > 1
    ? `${name} in dock ${c.state.fleet.indexOf(ship) + 1}`
    : name;
}

/** Over a ship's picture: how many scans of it the ark has, as long as it can't build one. */
export function ScanMark({ c, s }: { c: Campaign; s: ShipConfig }) {
  const scans = scansOf(c, s.id);
  return (
    scans && (
      <span
        title="Scans: beat this many of a kind, and you can build it"
        className="absolute right-0 bottom-0 rounded-tl-sm bg-space/85 px-1 text-2xs leading-tight tabular-nums"
      >
        <span className="sr-only">Scans: {scansText(scans)}</span>
        <span aria-hidden="true">
          {scans.has}/{scans.needs}
        </span>
      </span>
    )
  );
}

/** What a blueprint has, as small pictures. */
export const Improvements = ({
  c,
  id,
  own,
}: {
  c: Campaign;
  id: string;
  /** A ship's own, as an ace. */
  own?: readonly GauntletUpgrade[];
}) => (
  <span className="flex-none text-gold">
    {[
      ...(own ?? []),
      ...improvementsOn(c, id).map((one) =>
        one.graft
          ? {
              ...one,
              name: `${one.name}, a graft from the ${one.graft.from.name}`,
              description: 'In place of its own special',
            }
          : one,
      ),
    ].map((one, i) => (
      <span key={i} title={`${one.name}: ${one.description}`} className="mr-0.5 inline-block align-middle">
        <Icon d={one.icon} className="block size-3.5 phone:size-3" />
        <span className="sr-only">{one.name}</span>
      </span>
    ))}
  </span>
);
