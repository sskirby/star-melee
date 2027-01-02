// What the tests of the campaign write into its state, or load it from.
import { type Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import type { CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { Hex } from '../../../src/maths/hex.ts';
import { readJson } from '../../support/helpers.ts';

const {
  ships,
  gauntlet: { upgrades },
} = loadConfig(readJson);

/**
 * The campaign after the page was loaded again, by its own rules and the shipped ships: null if it doesn't load.
 * `over`: what was saved otherwise than it is now.
 */
export const reload = (c: Campaign, over: object = {}): Campaign | null =>
  parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);

/** The first place of this kind. */
export const placeOf = (c: Campaign, kind: string) => c.state.places.find((p) => p.kind === kind)!;

/** The number by which the campaign's state knows a hex. */
export const hexIndex = (c: Campaign, { row, col }: Hex): number => row * c.rules.map.width + col;

/** The ark has not seen this hex. */
export function coverUp(c: Campaign, h: Hex): void {
  c.state.seen = c.state.seen.filter((i) => i !== hexIndex(c, h));
}

/** The campaign goes on by rules with this changed. */
export const withRules = (c: Campaign, over: Partial<CampaignRules>): Campaign =>
  Object.assign(c, { rules: { ...c.rules, ...over } });

/** Ends the turn: what came of it besides what the Dominion did, for the quests and the fleet. */
export const cameOfTurn = (c: Campaign): Outcome | undefined => (c.endTurn() as { came?: Outcome }).came;

/** These rules, with one place of this kind on a map without terrain. */
export const onlyPlace = (rules: CampaignRules, kind: string): CampaignRules => ({
  ...structuredClone(rules),
  terrain: [],
  places: rules.places.filter((p) => p.id === kind).map((p) => ({ ...structuredClone(p), count: 1 })),
});
