// What a list of ships on the menu can be sorted by. How it is: listShips (src/match/picks.ts).

/** What a ship list can be sorted by. */
export const SHIP_SORTS = ['score', 'name'] as const;
export type ShipSort = (typeof SHIP_SORTS)[number];
export const isShipSort = (v: unknown): v is ShipSort => SHIP_SORTS.includes(v as ShipSort);
