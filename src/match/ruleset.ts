// A ruleset: what we play by, and where it comes from. The game has one in use, and the player's own, which a guest
// online goes back to once they are done with the host's. Two players can only play together by the same one (`sameRules`).

import { missionsNamedIn } from '../config/campaign-missions.ts';
import { countFightFiles, tweaksCampaign, tweaksMissions } from '../config/tweaks.ts';
import type { Config, TweakFiles } from '../config/types.ts';
import { missionRules } from '../fight-setup/missions.ts';
import { rulesHash } from '../gauntlet/gauntlet.ts';
import { hashText } from '../maths/util.ts';

/** The parts of the config that a guest takes over from the host. Of the others (sound, keys and connection settings) everyone keeps their own. */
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

const fingerprints = new WeakMap<Ruleset, string>(); // (to work one out goes through every ship)

/** Those who play together online have the same fingerprint. Of the campaign it only has what other fights go by too. */
export function fingerprintOf(ruleset: Ruleset): string {
  let fingerprint = fingerprints.get(ruleset);
  if (fingerprint === undefined) fingerprints.set(ruleset, (fingerprint = workOutFingerprint(ruleset)));
  return fingerprint;
}

const workOutFingerprint = ({ rules }: Ruleset): string =>
  hashText(JSON.stringify([rulesHash(rules), rules.teams, missionRules(rules)]));

/** Do these come to the same in an online game, whoever they are from? */
export const sameRules = (a: Ruleset, b: Ruleset): boolean => fingerprintOf(a) === fingerprintOf(b);

/** Is anything tweaked that every fight goes by, or the gauntlet? */
export const fightsAreTweaked = ({ files }: Ruleset): boolean => countFightFiles(files) > 0;

/** Is anything tweaked that the missions of a melee or a gauntlet go by? That includes what every fight does. */
export const missionsAreTweaked = (ruleset: Ruleset): boolean =>
  fightsAreTweaked(ruleset) || tweaksMissions(ruleset.files);

/** Is anything tweaked that a campaign goes by? That includes what every fight does. */
export const campaignIsTweaked = (ruleset: Ruleset): boolean =>
  fightsAreTweaked(ruleset) || tweaksCampaign(ruleset.files, missionsNamedIn(ruleset.rules.campaign));
