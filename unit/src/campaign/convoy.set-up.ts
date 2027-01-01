// Campaigns with a convoy, for the tests of it.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endBattle } from './battle-end.set-up.ts';
import { wellEquipped } from './equipped.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  C = byId('talon_interceptor'),
  kind = campaign.places.find((p) => p.id === 'convoy')!;

/** A campaign with the ark at a convoy that these ships escort. */
export function there(guards = [A.id, C.id], change: (rules: CampaignRules) => void = () => {}): Campaign {
  const rules: CampaignRules = {
    ...structuredClone(campaign),
    terrain: [],
    places: [{ ...structuredClone(kind), count: 1 }],
  };
  change(rules);
  const c = wellEquipped(Campaign.start(rules, ships, 1)),
    [p] = c.state.places;
  arkAt(c, p);
  p.guards = [guards];
  return c;
}
export const beside = (c: Campaign, at: Hex) => hexesOf(c.rules.map).find((h) => hexDistance(h, at) === 1)!;

/** The ark's ships have fought a convoy, lost none, and stopped this many of its transports. */
export function stoppedConvoy(stopped: number) {
  const c = there(),
    had = c.state.crew;
  c.act(0);
  const fought = c.battle!.convoy,
    came = endBattle(c, { theirs: [A.crew, 0], flew: 2, held: true, stopped });
  return { c, had, fought, came };
}

/** A convoy of two, as a mod has it: what one ship escorts, and what each transport (`gives`) and all of them (`all`) bring. */
export const modded = (gives: object, all: object, more = {}) =>
  there([A.id], (rules) => {
    rules.places[0].options = [
      { ...kind.options[0], ...more, gives, guards: { ...kind.options[0].guards!, convoy: { transports: 2, all } } },
    ];
  });
