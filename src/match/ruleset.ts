// A ruleset: what we play by, and where it comes from. The game has one in use, and the player's own, which a guest
// online goes back to once they are done with the host's. Two players can only play together by the same one (`sameRules`).

import { countFightFiles, tweaksCampaign, tweaksMissions } from '../config/tweaks.ts';
import type { Config, TweakFiles } from '../config/types.ts';
import { missionRules } from '../fight-setup/missions.ts';
import { rulesHash } from '../gauntlet/gauntlet.ts';
import { hashText } from '../maths/util.ts';
import { goalRules } from '../melee/goals.ts';

/** The parts of the config that everyone who plays together has the same. Everyone keeps their own of the others (sound and connection settings). */
export type Rules = Pick<Config, 'game' | 'ships' | 'teams' | 'gauntlet' | 'campaign' | 'missions'>;

export interface Ruleset {
  readonly rules: Rules;
  /** The tweaks in it. */
  readonly files: TweakFiles;
  /** Whose it is: this player's own, or that of the host they play with. */
  readonly from: 'own' | 'host';
}

/** What is in this config of everyone's rules, which has these tweaks in it. */
export function rulesetOf(
  { game, ships, teams, gauntlet, campaign, missions }: Rules,
  files: TweakFiles = {},
  from: Ruleset['from'] = 'own',
): Ruleset {
  return { rules: { game, ships, teams, gauntlet, campaign, missions }, files, from };
}

/** Fingerprint of what an online game goes by. Those who play together have the same. */
export function rulesetHash(ruleset: Ruleset): string {
  let hash = worked.get(ruleset);
  if (hash === undefined) worked.set(ruleset, (hash = hashOf(ruleset)));
  return hash;
}

const worked = new WeakMap<Ruleset, string>(); // (working one out goes through every ship)

const hashOf = ({ rules }: Ruleset): string =>
  hashText(JSON.stringify([rulesHash(rules), rules.teams, missionRules(rules), goalRules(rules.missions)]));

/** Do these come to the same in an online game, whoever they are from? */
export const sameRules = (a: Ruleset, b: Ruleset): boolean => rulesetHash(a) === rulesetHash(b);

/** Is anything tweaked that every fight goes by, or the gauntlet? */
export const tweaksFights = ({ files }: Ruleset): boolean => countFightFiles(files) > 0;

/** ...or that only the missions and goals of a melee go by? */
export const tweaksMelee = (ruleset: Ruleset): boolean => tweaksFights(ruleset) || tweaksMissions(ruleset.files);

/** ...or that only a campaign goes by? */
export const tweaksCampaigns = (ruleset: Ruleset): boolean => tweaksFights(ruleset) || tweaksCampaign(ruleset.files);
