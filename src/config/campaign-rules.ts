// What config/campaign.json means by itself, before there is a campaign: which of its terrain, places, quests and starts are of a kind that
// has rules of its own. The check of the config (src/config/config.ts) asks this, and so does the campaign (src/campaign/campaign.ts).
// Also how large each ship is. And all of the config that a campaign goes by, `campaignRules`: what some fights are about is in config/missions.json.

import type {
  CampaignConfig,
  CampaignGift,
  CampaignPlace,
  CampaignQuest,
  CampaignStart,
  CampaignStep,
  CampaignTerrain,
} from './campaign-types.ts';
import type { Config } from './types.ts';

/** What a campaign goes by: its own config, and what some of its fights are about, which it shares with the melee (config/missions.json). */
export type CampaignRules = CampaignConfig & Pick<Config['missions'], 'convoys' | 'tugs' | 'wards'>;
export const campaignRules = ({
  campaign,
  missions: { convoys, tugs, wards },
}: Pick<Config, 'campaign' | 'missions'>): CampaignRules => ({ ...campaign, convoys, tugs, wards });

/** Nobody can stay in such a hex: it is a body, or leads away. */
export const isSolid = (kind: CampaignTerrain): boolean => !!kind.blocks || !!kind.leads;

/** The kind of place that the wreck is, if it can come: in the place of one that every map has, and that no faction calls home. */
export function wreckOf({ places }: CampaignConfig): CampaignPlace | undefined {
  const wreck = places.find((p) => p.insteadOf !== undefined);
  return wreck &&
    places.some((p) => p.id === wreck.insteadOf && p.insteadOf === undefined && p.count > 0 && !p.rare && !p.homeworld)
    ? wreck
    : undefined;
}

/**
 * The option of this kind of place that is the duel with a captain: the first that has `joins` with `duel` and one ship, who is
 * sure to be there, waits for the ark and is met in no other option. -1 if there is none, and then `joins` does nothing.
 */
export const captainsOption = ({ options, moves }: Pick<CampaignPlace, 'options' | 'moves'>): number =>
  moves
    ? -1
    : options.findIndex(
        ({ guards: g }, i) =>
          g?.joins &&
          g.duel &&
          g.ships.every((n) => n === 1) &&
          (g.chance ?? 1) >= 1 &&
          !g.holdOut &&
          !g.tug &&
          !g.convoy &&
          !g.same &&
          !options[i + 1]?.guards?.same,
      );

export const weakensFlagship = (kind: CampaignPlace): boolean => !!kind.weakens || !!kind.finalFight;

/**
 * Is this option of a kind of place a trial? It takes `lends` with `duel` and one ship that is sure to be there, with nothing that
 * makes one side stronger, and at a place that is gone afterwards. Otherwise `lends` does nothing.
 */
export function isTrial({ options, moves }: Pick<CampaignPlace, 'options' | 'moves'>, i: number): boolean {
  const { guards: g, holds } = options[i];
  return (
    !!g?.lends &&
    !!g.duel &&
    !moves &&
    !holds &&
    g.ships.every((n) => n === 1) &&
    (g.chance ?? 1) >= 1 &&
    !g.same &&
    !g.joins &&
    !g.convoy &&
    !g.tug &&
    !g.holdOut &&
    !g.multiply &&
    !g.platforms &&
    !g.ambush
  );
}

/** All that a quest can give: at its end, and by each way to end a step. */
export const gifts = ({ steps, gives }: CampaignQuest): CampaignGift[] => [
  gives ?? {},
  ...steps.flatMap((s) => s.choose?.map((e) => e.gives) ?? []),
];

/** What there can be to do in a step of a quest. */
export type StepKind = Exclude<keyof CampaignStep, 'text'>;
const STEP_KINDS: Readonly<Record<StepKind, true>> = {
  go: true,
  track: true,
  give: true,
  fight: true,
  lend: true,
  hold: true,
  choose: true,
};
export const stepKinds = Object.keys(STEP_KINDS) as StepKind[];

/** What there is to do in this step: one thing, or its quest never comes up. */
export const kindsOf = (step: CampaignStep): StepKind[] => stepKinds.filter((kind) => step[kind]);

/** Does a quest need a ship to be about? */
export const speaksOfShip = (card: CampaignQuest): boolean =>
  gifts(card).some((g) => g.ship || g.blueprint) || card.steps.some((s) => s.fight?.ship || s.fight?.fly === 'ship');

/** The id of the start that is open to everybody, `start` in the config. */
export const FIRST_START = 'first';

/** All starts, the one that is always open first. (Of those with the same id, only the first, and none whose patron the galaxy can't have.) */
export const startsOf = (rules: CampaignConfig): CampaignStart[] =>
  [{ ...rules.start, id: FIRST_START }, ...rules.starts].filter(
    ({ id, patron }, i, all) =>
      all.findIndex((s) => s.id === id) === i && (patron === undefined || canBePatron(rules, patron)),
  );

/** Can this faction (id) be behind an ark? Not if a mod has done away with it, or with the homeworlds. */
const canBePatron = ({ factions, places }: CampaignConfig, id: string): boolean =>
  factions.list.some((f) => f.id === id) && places.some((p) => p.homeworld && p.count > 0);

/** The sizes of ship that a faction shares, one at each step of trust. */
export const SIZES = ['small', 'middle', 'great'] as const;

/** How large a ship is, by the lists of the factions and the Dominion. Any other is small, and one on two lists the larger. */
export function sizeOf({ factions, sizes }: CampaignConfig, id: string): (typeof SIZES)[number] {
  const is = (size: 'middle' | 'great') =>
    sizes[size].dominion.includes(id) || factions.list.some((f) => f.ships[size].includes(id));
  if (is('great')) return 'great';
  return is('middle') ? 'middle' : 'small';
}
