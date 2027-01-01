// The ways to set off on a campaign and how they are unlocked (src/campaign/campaign-starts.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import {
  isOpen,
  NO_RECORD,
  parseRecord,
  startOf,
  withCampaign,
  type StartsRecord,
} from '../../../src/campaign/campaign-starts.ts';
import { progressText, startText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { factionsOf, knownFactions, nextStep, patronOf, shipPick } from '../../../src/campaign/factions.ts';
import { advance } from '../../../src/campaign/quests.ts';
import { captainOf } from '../../../src/campaign/rival.ts';
import type { CampaignFeat, CampaignStart } from '../../../src/config/types.ts';
import { readJson } from '../../support/helpers.ts';
import { reload } from './battle-end.set-up.ts';
import { equip } from './equipped.ts';
import { FIRST_START, startsOf, campaignRules } from '../../../src/config/campaign-rules.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);
const begin = (id?: string) => Campaign.start(rules, ships, 7, upgrades, startOf(rules, id));
/** The start that this kind of feat unlocks. */
const startBy = (by: CampaignFeat) => rules.starts.find((s) => s.unlock?.by === by)!;
/** What this campaign unlocks for somebody who had nothing. */
const opened = (c: Campaign, record: StartsRecord = NO_RECORD) => withCampaign(record, c).unlocked;

// ---------------------------------------------------------------- how a campaign sets off

for (const s of startsOf(rules)) {
  test(`${s.name} begins with its ships, metal, crew, mods and alarm`, () => {
    const { state } = begin(s.id);
    assert.deepEqual(
      state.fleet.map((f) => f.id),
      s.ships,
    );
    assert.deepEqual([state.metal, state.crew, state.alarm], [s.metal, s.crew, s.alarm ?? 0]);
    assert.deepEqual(
      state.mods,
      (s.mods ?? []).map((id) => ({ id, level: 1 })),
    );
  });

  test(`${s.name} is the same campaign after it was kept`, () => {
    const c = begin(s.id);
    assert.deepEqual(reload(c)?.state, c.state);
  });
}

test('the ships that a campaign begins with can be built again', () => {
  assert.deepEqual(begin('deserters').state.blueprints, startOf(rules, 'deserters').ships);
});

for (const { name, id, ships: theirs, patron } of rules.starts.filter((s) => s.patron)) {
  const { ships: shared } = rules.factions.list.find((f) => f.id === patron)!;
  test(`${name} sets off with three ships of theirs`, () => {
    assert.equal(theirs.length, 3);
    assert.deepEqual(
      theirs.filter((ship) => !Object.values(shared).flat().includes(ship)),
      [],
    );
  });

  test(`${name} is in every galaxy that it sends an ark to`, () => {
    for (let seed = 0; seed < 40; seed++) {
      const { factions } = Campaign.start(rules, ships, seed, upgrades, startOf(rules, id)).state;
      assert.equal(factions!.filter((f) => f.id === patron).length, 1, `seed ${seed}`);
      assert.equal(new Set(factions!.map((f) => f.id)).size, 3, `seed ${seed}`);
    }
  });
}

/** The patron of a campaign that sets off with the Brood, and one of the others. */
function withBrood() {
  const c = begin('with-brood'),
    patron = patronOf(c)!;
  return { c, patron, other: factionsOf(c).find((f) => f !== patron)! };
}

test('a patron trusts the ark a step already', () => {
  const { patron } = withBrood();
  assert.deepEqual([patron.id, patron.trust, patron.step], ['brood', rules.factions.steps.small, 1]);
});

test('a patron has no ship to choose from on the first turn', () => assert.equal(shipPick(withBrood().c), null));

test('a patron shares its middle ship at the usual trust', () => {
  const { c, patron } = withBrood();
  assert.equal(nextStep(c, patron)!.size, 'middle');
  assert.equal(nextStep(c, patron)!.trust, rules.factions.steps.middle);
});

test('the other factions take more trust for a step while there is a patron', () => {
  const { c, other } = withBrood(),
    { steps, wary } = rules.factions;
  assert.ok(wary > 0);
  const asked = [0, 1, 2].map((step) => nextStep(c, { ...other, step })!.trust);
  assert.deepEqual(asked, [steps.small + wary, steps.middle + wary, steps.great + wary]);
});

test('without a patron every faction takes the usual trust', () => {
  const c = begin();
  assert.deepEqual(
    factionsOf(c).map((f) => nextStep(c, f)!.trust),
    Array(3).fill(rules.factions.steps.small),
  );
});

test('the homeworld of a patron is on the map from the first turn', () => {
  const { c, patron } = withBrood();
  assert.ok(c.isSeen(patron.home));
  assert.ok(knownFactions(c).includes(patron));
});

test("a patron that the game doesn't have changes nothing", () => {
  assert.deepEqual(modded({ patron: 'nobody' }).state.factions, modded({}).state.factions);
});

for (const [what, factions] of Object.entries({
  'a patron that is junk': (all: object[]) => [{ ...all[0], patron: 'yes' }, ...all.slice(1)],
  'two patrons': (all: object[]) => all.map((f) => ({ ...f, patron: true })),
})) {
  test(`a save with ${what} is no campaign`, () => {
    const c = begin();
    Object.assign(c.state, { factions: factions(c.state.factions!) });
    assert.equal(reload(c), null);
  });
}

test('an ark that sets off with a launch bays launches two ships', () => {
  assert.equal(begin('wing-leaders').launches, 2);
});

test('an ark that sets off with sensors sees further from the first turn', () => {
  assert.ok(begin('survey-ship').state.seen.length > begin().state.seen.length);
});

test('the ace of a start has a name, and a perk that the player chooses', () => {
  const c = begin('flight-academy'),
    [first] = c.state.fleet;
  assert.ok(first.name);
  assert.equal(c.newAce?.ship, first);
  assert.ok(c.choosePerk(c.newAce.perks[0].id));
});

test('only the first ship of a start with an ace is one', () => {
  assert.equal(begin('flight-academy').state.fleet[1].name, undefined);
});

/** A campaign from a start that a tweak has, made from Wing leaders. */
const modded = (start: Partial<CampaignStart>) =>
  Campaign.start(rules, ships, 7, upgrades, { ...startOf(rules, 'wing-leaders'), id: 'mod', ...start });

test('a start with a dry dock has room for as many ships', () => {
  const fleet = Array(rules.ark.docks + 1).fill('iron_swarm');
  assert.equal(modded({ ships: fleet, mods: ['docks'] }).state.fleet.length, rules.ark.docks + 1);
  assert.equal(modded({ ships: fleet, mods: [] }).state.fleet.length, rules.ark.docks);
});

test("a start sets off without the ships and mods that the game doesn't have", () => {
  const { state } = modded({ ships: ['raft', 'iron_swarm'], mods: ['nothing', 'docks'] });
  assert.deepEqual(
    state.fleet.map((s) => s.id),
    ['iron_swarm'],
  );
  assert.deepEqual(state.mods, [{ id: 'docks', level: 1 }]);
});

test('a mod that a start names twice, and the rules too, makes room only once', () => {
  const docks = rules.arkMods.list.find((m) => m.id === 'docks')!,
    twice = { ...rules, arkMods: { ...rules.arkMods, list: [...rules.arkMods.list, docks] } };
  const { state } = Campaign.start(twice, ships, 7, upgrades, {
    ...startOf(rules, 'wing-leaders'),
    id: 'mod',
    ships: Array(20).fill('iron_swarm'),
    mods: ['docks', 'docks'],
  });
  assert.deepEqual(state.mods, [{ id: 'docks', level: 1 }]);
  assert.equal(state.fleet.length, rules.ark.docks + docks.levels[0].adds!.docks!);
});

test('of two starts with the same id only the first counts', () => {
  const [one] = rules.starts,
    twice = { ...rules, starts: [one, { ...one, name: 'Again' }, { ...one, id: FIRST_START }] };
  assert.deepEqual(
    startsOf(twice).map((s) => s.name),
    [rules.start.name, one.name],
  );
});

for (const [what, junk] of Object.entries({
  start: 7,
  questsDone: -1,
  given: [7],
  tweaked: 'yes',
  difficulty: 'odd',
  shipsLost: -1,
  acesLost: [7],
})) {
  test(`a save whose ${what} is junk is no campaign`, () => {
    const c = begin();
    Object.assign(c.state, { [what]: junk });
    assert.equal(reload(c), null);
  });
}

// ---------------------------------------------------------------- what unlocks them

test('nothing but the first start is open at first', () => {
  assert.deepEqual(
    startsOf(rules)
      .filter((s) => isOpen(NO_RECORD, s))
      .map((s) => s.id),
    [FIRST_START],
  );
});

for (const s of startsOf(rules))
  test(`setting off as ${s.name} unlocks nothing by itself`, () => assert.deepEqual(opened(begin(s.id)), []));

/** Is this place one of the Dominion's worlds, that weaken the flagship? */
const isWorld = (c: Campaign, p: Campaign['state']['places'][number]) =>
  !!(c.kindOf(p).weakens || c.kindOf(p).lastBattle);

/** Does each kind of thing so many times in a campaign. */
const DO: Record<Exclude<CampaignFeat, 'starts' | 'trust'>, (c: Campaign, n: number) => void> = {
  bays: (c, n) => {
    equip(c, n > 1 ? { bays: n - 1 } : {});
  },
  mods: (c, n) => {
    equip(
      c,
      Object.fromEntries(
        ['docks', 'drive', 'guns'].map((id, i) => [id, Math.min(3, n - 3 * i)]).filter(([, level]) => +level > 0),
      ),
    );
  },
  wins: (c, n) => {
    c.state.fleet[1].wins = n;
  },
  aces: (c, n) => {
    c.state.fleet = Array.from({ length: n }, (_, i) => ({ id: 'iron_swarm', crew: 1, name: `Ace ${i}` }));
  },
  quests: (c, n) => {
    c.state.questsDone = n;
  },
  worlds: (c, n) => {
    c.state.places
      .filter((p) => isWorld(c, p))
      .slice(0, n)
      .forEach((p) => {
        p.held = true;
      });
  },
};
for (const by of Object.keys(DO) as (keyof typeof DO)[]) {
  const { id, name, unlock } = startBy(by);
  /** What a campaign unlocks in which this was done so many times. */
  const after = (n: number, over: 'lost' | null = null) => {
    const c = begin();
    DO[by](c, n);
    c.state.over = over;
    return opened(c);
  };
  test(`${name} is unlocked by its feat: ${unlock!.text}`, () => assert.deepEqual(after(unlock!.count), [id]));
  test(`${name} stays locked just short of its feat`, () => assert.ok(!after(unlock!.count - 1).includes(id)));
  test(`${name} is unlocked in a campaign that is lost, too`, () =>
    assert.deepEqual(after(unlock!.count, 'lost'), [id]));
}

const patronStarts = rules.starts.filter((s) => s.patron);
/** A campaign in whose galaxy this faction (id) is, which has shared so many ships. */
function trustedBy(id: string, step: number): Campaign {
  const c = begin();
  c.state.factions = [{ ...c.state.factions![0], id, step }];
  return c;
}

test('every faction has a start with it behind the ark', () => {
  assert.deepEqual(
    patronStarts.map((s) => s.patron),
    rules.factions.list.map((f) => f.id),
  );
});

for (const { id, name, patron } of patronStarts) {
  test(`${name} is unlocked by all three steps of their trust`, () =>
    assert.deepEqual(opened(trustedBy(patron!, 3)), [id]));
  test(`${name} stays locked at two steps of their trust`, () => assert.deepEqual(opened(trustedBy(patron!, 2)), []));
}

/** A campaign just won in which this faction (id) has all the trust it takes, its homeworld is free, and it has shared two ships. */
function greatShipWaits(id: string): Campaign {
  const c = trustedBy(id, 2),
    [f] = c.state.factions!;
  f.trust = rules.factions.steps.great;
  c.placeAt(f.home)!.held = true;
  c.state.over = 'won';
  return c;
}
for (const { id, name, patron } of patronStarts) {
  test(`${name} is unlocked by the third step even if its ship was never chosen`, () =>
    assert.ok(opened(greatShipWaits(patron!)).includes(id)));
}

test('the third step takes the homeworld, too, however much they trust the ark', () => {
  const c = greatShipWaits('alliance');
  c.placeAt(c.state.factions![0].home)!.held = false;
  assert.ok(!opened(c).includes('with-alliance'));
});

test("a step that isn't reached holds up those after it, even if a mod has made them take less trust", () => {
  const { steps } = rules.factions,
    odd = { ...rules, factions: { ...rules.factions, steps: { ...steps, middle: 99 } } };
  const waiting = greatShipWaits('alliance');
  waiting.state.factions![0].step = 1;
  const c = new Campaign(odd, ships, waiting.state, upgrades);
  assert.equal(withCampaign(NO_RECORD, c).best['trust:alliance'], 1);
});

test('the most steps of trust in one campaign are kept', () => {
  const record = withCampaign(NO_RECORD, trustedBy('brood', 2));
  assert.equal(withCampaign(record, trustedBy('brood', 0)).best['trust:brood'], 2);
});

test("steps of trust with two factions don't add up", () => {
  const record = withCampaign(NO_RECORD, trustedBy('brood', 2));
  assert.deepEqual(opened(trustedBy('courts', 2), record), []);
});

test('an ace who waits for a ship counts as one', () => {
  const c = begin();
  DO.aces(c, startBy('aces').unlock!.count - 1);
  c.state.waiting = [{ name: 'In a pod' }];
  assert.deepEqual(opened(c), [startBy('aces').id]);
});

test("places that are no Dominion worlds don't count as freed", () => {
  const c = begin();
  for (const p of c.state.places) p.held = !isWorld(c, p);
  assert.equal(withCampaign(NO_RECORD, c).best.worlds, 0);
});

test("mods that the ark set off with don't count as the player's, but raising them does", () => {
  const c = begin('survey-ship');
  assert.equal(withCampaign(NO_RECORD, c).best.mods, 0);
  equip(c, { drive: 1, sensors: 2, docks: 1 });
  assert.equal(withCampaign(NO_RECORD, c).best.mods, 2);
});

test("the wins that an ace of the start comes with don't count", () => {
  const c = begin('flight-academy'),
    [ace] = c.state.fleet;
  assert.ok(ace.wins);
  assert.equal(withCampaign(NO_RECORD, c).best.wins, 0);
  ace.wins += 1;
  assert.equal(withCampaign(NO_RECORD, c).best.wins, 1);
});

/** A campaign whose galaxy has a rival captain in it. */
const withRival = () =>
  Campaign.start(
    { ...rules, places: rules.places.map((p) => (p.id === 'rival' ? { ...p, rare: false } : p)) },
    ships,
    7,
    upgrades,
  );

test("the wins of a captain who joins don't count", () => {
  const c = withRival();
  const captain = captainOf(c, c.state.places.find((p) => p.kind === 'rival')!)!;
  assert.ok(captain.wins);
  c.state.fleet.push(captain);
  assert.equal(withCampaign(NO_RECORD, c).best.wins, 0);
});

/** A campaign kept by a release from before the ark's parts were bought, read by this one. */
function fromBeforeParts(): Campaign {
  const c = begin();
  delete c.state.grows;
  delete c.state.mods;
  return reload(c)!;
}

test("the parts that a campaign from before they were bought is given don't count", () => {
  const c = fromBeforeParts();
  assert.equal(c.ark.wing, 3);
  const { best } = withCampaign(NO_RECORD, c);
  assert.equal(best.bays, 1);
  assert.equal(best.mods, 0);
});

/** A campaign with a quest at this step of it, and the quest. */
function onQuest({ id }: { id: string }, step: number) {
  const c = begin();
  c.state.quests = [{ id, step, until: 9, at: c.state.ark }];
  return { c, quest: c.state.quests[0] };
}

test('the last step of a quest counts it as done', () => {
  const card = rules.quests.list[0],
    { c, quest } = onQuest(card, card.steps.length - 1);
  advance(c, quest, {});
  assert.deepEqual(c.state.quests, []);
  assert.equal(c.state.questsDone, 1);
});

test('a step before the last does not', () => {
  const { c, quest } = onQuest(rules.quests.list.find((q) => q.steps.length > 1)!, 0);
  advance(c, quest);
  assert.equal(c.state.questsDone, undefined);
});

/** The record after this campaign was won, too. */
const winning = (record: StartsRecord, c: Campaign) => {
  c.state.over = 'won';
  return withCampaign(record, c);
};
/** The record after winning a campaign from each of these starts. */
const afterWins = (...from: string[]) => from.reduce((record, id) => winning(record, begin(id)), NO_RECORD);

test('winning from three different starts unlocks the last one', () => {
  assert.deepEqual(afterWins(FIRST_START, 'wing-leaders', 'deserters').unlocked, [startBy('starts').id]);
});

test('winning twice from the same start counts once', () => {
  const record = afterWins(FIRST_START, FIRST_START, 'wing-leaders');
  assert.deepEqual(Object.keys(record.wins), [FIRST_START, 'wing-leaders']);
  assert.deepEqual(record.unlocked, []);
});

test('what is unlocked stays so in campaigns that do less', () => {
  const { id } = startBy('wins');
  assert.deepEqual(opened(begin(), { ...NO_RECORD, unlocked: [id] }), [id]);
});

test('the most that was ever done in one campaign is kept', () => {
  assert.equal(withCampaign({ ...NO_RECORD, best: { wins: 4 } }, begin()).best.wins, 4);
});

for (const text of [null, '', '{', 'null', '7', '[]', '{"unlocked":7,"won":{},"best":[]}']) {
  test(`a browser that kept ${text === null ? 'nothing' : `"${text}"`} has unlocked nothing`, () =>
    assert.deepEqual(parseRecord(text), NO_RECORD));
}

test('of a record that is partly junk the rest is read', () => {
  assert.deepEqual(
    parseRecord(
      '{"unlocked":["a",3,"a"],"wins":{"b":{"easy":20,"hard":-1,"odd":3},"c":7,"d":{"hard":"x"}},"best":{"wins":4,"aces":"x","parts":-1}}',
    ),
    { unlocked: ['a'], wins: { b: { easy: 20 } }, best: { wins: 4 } },
  );
});

// ---------------------------------------------------------------- in words

test('a start is told by its ships, metal, crew and parts', () => {
  assert.equal(
    startText(rules, ships, startOf(rules, 'wing-leaders')),
    'Talon Interceptor and Red Marlin. No metal, 50 crew. The ark has: launch bays.',
  );
});

test('a start says that the alarm has begun to rise', () => {
  const said = startText(rules, ships, startOf(rules, 'deserters'));
  assert.ok(said.endsWith('The alarm starts at 4 of 20.'), said);
});

test('a start says that it has an ace', () => {
  const said = startText(rules, ships, startOf(rules, 'flight-academy'));
  assert.ok(said.includes('The first ship has an ace.'), said);
});

test('a start with a patron says what that is worth', () => {
  assert.equal(
    startText(rules, ships, startOf(rules, 'with-brood')),
    'Mire Leech, Umbral Weaver and Hex Bloom. No metal, 60 crew. They trust you already. Other factions will take longer.',
  );
});

test("a start with a patron doesn't speak of other factions if a mod makes them as quick", () => {
  const said = startText({ ...rules, factions: { ...rules.factions, wary: 0 } }, ships, startOf(rules, 'with-brood'));
  assert.ok(said.endsWith('They trust you already.'), said);
});

for (const [what, over] of Object.entries({
  'without its faction': { factions: { ...rules.factions, list: rules.factions.list.filter((f) => f.id !== 'brood') } },
  'without homeworlds': { places: rules.places.filter((p) => !p.homeworld) },
})) {
  test(`a start with a patron is left out ${what}`, () => {
    const ids = startsOf({ ...rules, ...over }).map((s) => s.id);
    assert.ok(!ids.includes('with-brood'));
    assert.ok(ids.includes('deserters'));
  });
}

test('a locked start with a patron says how many steps of their trust the player had', () => {
  const brood = startOf(rules, 'with-brood');
  assert.equal(progressText(rules, withCampaign(NO_RECORD, trustedBy('brood', 2)), brood), '2 of 3');
  assert.equal(progressText(rules, withCampaign(NO_RECORD, trustedBy('courts', 2)), brood), '');
});

test('a locked start says how far the player has come', () => {
  assert.equal(progressText(rules, { ...NO_RECORD, best: { wins: 4 } }, startBy('wins')), 'Best so far: 4');
  assert.equal(progressText(rules, { ...NO_RECORD, best: { starts: 2 } }, startBy('starts')), '2 of 3');
});

test('a locked start says nothing of what every ark has: its first bay', () => {
  assert.equal(progressText(rules, { ...NO_RECORD, best: { bays: 1 } }, startBy('bays')), '');
});
