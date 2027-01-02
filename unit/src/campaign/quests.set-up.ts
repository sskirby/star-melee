// Campaigns with quests on small maps, for the tests of them.
import assert from 'node:assert/strict';
import type { FittedMod } from '../../../src/campaign/ark-mods.ts';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { giveFor, oddityOf } from '../../../src/campaign/quests.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignQuest } from '../../../src/config/campaign-types.ts';
import type { Hex } from '../../../src/maths/hex.ts';
import { readJson } from '../../support/helpers.ts';
import { arkBeside } from './ark.set-up.ts';
import { endFight, foesWith } from './fight-result.set-up.ts';
import { placeOf } from './state.set-up.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';
import type { Call, QuestState } from '../../../src/campaign/quest-state.ts';

const loaded = loadConfig(readJson);
export const {
  ships,
  gauntlet: { upgrades },
} = loaded;
export const shipped = campaignRules(loaded);
/** An ark with every mod at its highest level. */
export const ALL_MODS: FittedMod[] = shipped.arkMods.list.map((m) => ({ id: m.id, level: m.levels.length }));

// ---------------------------------------------------------------- campaigns

export const places = (...ids: string[]) =>
  shipped.places.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, count: 1 }));
/** A campaign on a map without terrain, with one place of each of these kinds and these cards. */
export const start = (list: CampaignQuest[] = shipped.quests.list, seed = 1, kinds = ['call', 'barracks', 'mine']) =>
  Campaign.start(
    {
      ...shipped,
      terrain: shipped.terrain.map((one) => ({ ...one, count: 0 })),
      places: places(...kinds),
      quests: { ...shipped.quests, list },
    },
    ships,
    seed,
    upgrades,
  );
export const callOf = (c: Campaign) => placeOf(c, 'call');

// ---------------------------------------------------------------- where the ark is

/** The ark is there, and has been since the turn began: a fight lost would have it fall back there. */
export function arkStays(c: Campaign, { row, col }: Hex): void {
  c.state.ark = c.state.from = { row, col };
}
/** The ark moves there from the hex next to it. */
export function moveOnto(c: Campaign, { row, col }: Hex) {
  arkBeside(c, { row, col });
  return moveArk(c, { row, col });
}
/** The ark has moved to a call, with only these cards to draw from. `change` comes before it moves. */
export function draw(list?: CampaignQuest[], change: (c: Campaign) => void = () => {}, seed = 1) {
  const c = start(list, seed),
    call = callOf(c);
  change(c);
  moveOnto(c, call);
  return { c, quest: call.quest };
}

// ---------------------------------------------------------------- quests

/** The ark is at the call, which is for this quest, and answers it. */
export function answerCall(c: Campaign, quest: Call) {
  const call = callOf(c);
  call.quest = quest;
  arkStays(c, call);
  return c.act(0);
}

/** A campaign that has taken on this quest. */
export function on(id: string, about: Omit<Call, 'id'> = {}) {
  const c = start();
  assert.deepEqual(answerCall(c, { id, ...about }), {
    metal: 0,
    crew: 0,
    blueprints: [],
    lost: [],
    quests: [{ id, how: 'taken' }],
  });
  const [q] = c.state.quests!;
  return { c, q };
}
/** ...on the last duel, against a captain. */
export const lastDuel = () => on('last-duel', { ship: 'kharr_raptor' });
/** Bring the ark to the hex of its quest. */
export function go({ c, q }: ReturnType<typeof on>) {
  const { row, col } = q.at;
  c.state.moved = 0;
  arkStays(c, { row, col: col ? col - 1 : col + 1 });
  assert.equal(moveArk(c, q.at), true);
}

/** A step of a card, which `more` is added to. */
export const step = { text: 'Now this' };
/** One easy enemy, of any ship. */
export const guards = {
  ships: [1, 1] as [number, number],
  score: [0, 99] as [number, number],
  skill: 'easy' as const,
  hazards: 'low' as const,
};

/** A campaign with a quest of these steps and gifts, taken on: the card 'own', as a mod may have it. */
export function onCard(
  over: Partial<CampaignQuest>,
  about: Omit<Call, 'id'> = {},
  kinds = ['call', 'barracks', 'mine'],
) {
  const card: CampaignQuest = { ...shipped.quests.list[0], id: 'own', ship: undefined, ...over },
    rules = {
      ...shipped,
      places: places(...kinds),
      quests: { ...shipped.quests, list: [card, ...shipped.quests.list] },
    };
  const c = Campaign.start(rules, ships, 1, upgrades);
  assert.ok(answerCall(c, { id: 'own', ...about }));
  return {
    c,
    q: c.state.quests![0],
    /** The campaign after a reload, by a tweak that has these cards. */
    parse: (list = rules.quests.list) =>
      parseCampaign(JSON.stringify(c.state), { ...rules, quests: { ...rules.quests, list } }, ships, upgrades),
    card,
  };
}

/** A change to what is kept, as the name of a test says it. */
export const written = (change: object) => JSON.stringify(change, (_, value) => (value === undefined ? 'none' : value));

// ---------------------------------------------------------------- turns, fights and news

/** The fight is won, with no ship of ours the worse for it. */
export const win = (c: Campaign): Outcome => endFight(c, { theirs: foesWith(c, 0) });
/** The next fight has the odd rule of this name. */
export function foretell(c: Campaign, name: string): void {
  while (oddityOf(c)!.name !== name) c.state.fights++;
}

// ---------------------------------------------------------------- the tournament

/** A campaign that has paid to enter the tournament. */
export function entered() {
  const at = on('tournament'),
    { c, q } = at;
  assert.equal(giveFor(c, q), null);
  return at;
}
/** Fly the next round, and come out of it with this much crew. */
export function round({ c, q }: { c: Campaign; q: QuestState }, crew: number, theirs = 0): Outcome {
  assert.equal(c.fightFor(q), true);
  return endFight(c, { ours: [crew], theirs: [theirs], flew: 1 });
}
