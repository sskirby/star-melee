// Ids that stand for something of their own wherever one from config/ is picked.

/** Used in place of a ship id: a different ship is drawn at the start of every fight. */
export const RANDOM_SHIP = 'random';

/** In place of a rule's id: one of them is drawn for every fight. */
export const SURPRISE = 'surprise';

/** The two missions that are the gauntlet's own, by their ids: every other one is in config/missions.json. */
export const RAID = 'convoy',
  TUG = 'tug';
export const OWN_MISSIONS = [RAID, TUG] as const;
export type OwnMission = (typeof OWN_MISSIONS)[number];
