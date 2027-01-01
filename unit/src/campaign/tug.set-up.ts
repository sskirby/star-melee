// Campaigns with a tug of war, for the tests of it.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { wellEquipped } from './equipped.ts';
import { placeOf } from './state.set-up.ts';

/** The tow job, with the ark where its fight is. */
export const TOW_JOB = (c: Campaign) => ({
  id: 'tow-job',
  step: 1,
  at: { ...c.state.ark },
  until: 9,
  ship: 'nova_ascendant',
  guards: ['chrome_raider'],
});

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);

/** An ark at the wreck, with three ships. */
export function atWreck(rules = campaign) {
  const c = wellEquipped(Campaign.start(rules, ships, 3)),
    y = placeOf(c, 'tug');
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  arkAt(c, y);
  c.uncover(y);
  return { c, y };
}

/** The others have towed the wreck away, with our ships unhurt. `metal` and `ark`: as before. */
export function theyTowed() {
  const { c, y } = atWreck();
  c.act(0);
  const { metal, ark } = c.state,
    came = endFight(c, { ours: [8, 8, 8], theirs: [9, 9], flew: 3, task: { kind: 'wreck', to: 'them' } });
  return { c, y, metal, ark, came };
}

const kind = campaign.places.find((p) => p.id === 'tug')!;

/** The shipped campaign with other guards at the wreck, or in the quest. */
export const changed = (place: object, quest: object = {}) => ({
  ...campaign,
  places: campaign.places.map((p) =>
    p === kind ? { ...p, options: p.options.map((o) => ({ ...o, guards: { ...o.guards!, ...place } })) } : p,
  ),
  quests: {
    ...campaign.quests,
    list: campaign.quests.list.map((q) =>
      q.id === 'tow-job'
        ? {
            ...q,
            steps: q.steps.map((s) =>
              s.fight ? { ...s, fight: { ...s.fight, guards: { ...s.fight.guards, ...quest } } } : s,
            ),
          }
        : q,
    ),
  },
});
