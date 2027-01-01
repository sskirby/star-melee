// What the player reads of a campaign, in the tests of it.
import { hexInfo, outcomeText } from '../../../src/campaign/campaign-words.ts';
import type { Campaign, Outcome } from '../../../src/campaign/campaign.ts';
import type { Hex } from '../../../src/maths/hex.ts';
import { shippedCampaign } from '../config/tweaks.set-up.ts';
import { ships } from '../sim/arena.ts';

const { list: quests } = shippedCampaign().quests;
/** As the game looks one up, which also asks for ships that there are not. */
const shipOf = (id: string) => ships.find((s) => s.id === id);

/** What the player reads of what came of something: of an act, a move, a battle or a turn. */
export const told = (came: unknown): string => outcomeText(came as Outcome, shipOf, quests);

/** What the map's panel says of a hex: the ark's, if none is named. */
export const infoAt = (c: Campaign, at: Hex = c.state.ark) => hexInfo(c, at, shipOf);

/** The facts in it, by their names. */
export const factsAt = (c: Campaign, at?: Hex): Record<string, string> => Object.fromEntries(infoAt(c, at).facts);
