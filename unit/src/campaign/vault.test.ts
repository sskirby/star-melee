// The precursor vault on the campaign's map (src/campaign/vault.ts), on a small map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { factOf, goodsText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { sized } from '../../../src/campaign/factions.ts';
import { readJson, unsigned } from '../../support/helpers.ts';
import { endFight } from './fight-result.set-up.ts';
import { reload, placeOf } from './state.set-up.ts';
import { equip } from './equipped.ts';
import type { CampaignPlace } from '../../../src/config/campaign-types.ts';
import { told, infoAt } from './words.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';
import { canImprove, improvementChoices } from '../../../src/campaign/blueprints.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { actionsAt } from '../../../src/campaign/map-actions.ts';
import { foeName } from '../../../src/campaign/fight-cause.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded);
const shipById = (id: string) => ships.find((s) => s.id === id);
const { rare } = shipped.blueprints;

type Change = (rules: CampaignRules, kind: CampaignPlace) => void;

/** The ark beside a vault, on a map with nothing else. `change` has its way with the rules first, `from` are the game's ships. */
function besideVault(change: Change = () => {}, from = ships): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [] },
    kind = rules.places.find((p) => p.id === 'vault')!;
  rules.places = [{ ...kind, rare: false }];
  change(rules, rules.places[0]);
  const c = Campaign.start(rules, from, 1, upgrades),
    { row, col } = vault(c);
  c.state.ark = c.state.from = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.uncover(vault(c));
  return c;
}
/** The ark has moved to the vault. */
function atVault(change?: Change, from = ships): Campaign {
  const c = besideVault(change, from),
    { row, col } = vault(c);
  assert.ok(moveArk(c, { row, col }));
  return c;
}
const vault = (c: Campaign) => placeOf(c, 'vault');
/** The trial that is on ends with this much crew left in the ship of each side. */
const endTrial = (c: Campaign, ours: number, theirs: number) =>
  endFight(c, { ours: [ours], theirs: [theirs], flew: 1 });

/** The trial, ended with this much crew left on each side. */
function tried(ours: number, theirs: number, change?: Change, from = ships) {
  const c = atVault(change, from),
    before = structuredClone(c.state),
    [id] = vault(c).guards[0];
  assert.equal(c.act(0), 'fight');
  return { c, before, id, came: endTrial(c, ours, theirs) };
}

/** The trial has begun, for an ark whose first ship is of the kind that is flown there, improved and with 1 crew. */
function onTrial() {
  const c = atVault(),
    [id] = vault(c).guards[0];
  (c.state.improved ??= {})[id] = ['reactor'];
  c.state.fleet[0].id = id;
  c.state.fleet[0].crew = 1;
  c.act(0);
  return { c, id, fight: c.fight! };
}

test('the player is lent the same ship as the enemy flies, whatever the ark has', () => {
  const {
    c,
    id,
    fight: {
      teamFleets: [ours, theirs],
      seats,
      help,
    },
  } = onTrial();
  assert.deepEqual([ours, seats.map((s) => s.side), help], [theirs, [OURS, THEIRS], undefined]);
  assert.deepEqual(ours, [sized(c.rules, shipById(id)!)]);
});

test('nobody leaves a trial', () => {
  const { fight } = onTrial();
  assert.equal(fight.wayOut, undefined);
});

test("the other side of a trial is not the Dominion's", () => {
  const { c } = onTrial();
  assert.equal(foeName(c), vault(c).name);
});

test('a trial is still on after a reload', () => {
  const { c } = onTrial();
  assert.deepEqual(reload(c)!.fight, c.fight);
});

test('with a time core a trial that was failed can be taken back', () => {
  const c = equip(atVault(), { time: 1 });
  c.act(0);
  endTrial(c, 0, 9);
  assert.ok(c.canTakeBack);
});

/** The trial has been passed. */
const passed = () => tried(3, 0);

test("a trial that was passed can't be taken back", () => {
  const c = equip(atVault(), { time: 1 });
  c.act(0);
  endTrial(c, 3, 0);
  assert.ok(!c.canTakeBack);
});

test('whoever passes picks one of three rare improvements', () => {
  const { c } = passed();
  assert.deepEqual(
    [improvementChoices(c).length, improvementChoices(c).every((one) => one.signature || rare.includes(one.id))],
    [3, true],
  );
});

test('passing a trial leaves the ark as it was, and the vault is gone', () => {
  const { c, before } = passed();
  assert.deepEqual(
    [c.state.fleet, c.state.crew, c.state.wrecked, vault(c), c.state.ark],
    [before.fleet, before.crew, undefined, undefined, before.ark],
  );
});

test('the news of a passed trial says that there is an improvement to choose', () => {
  const { came } = passed(),
    said = told(came);
  assert.ok(said.startsWith('You passed the trial. '), said);
  assert.ok(said.includes('There is an improvement to choose'), said);
});

test('whoever passes gets a scan of the ship that was beaten', () => {
  const { c, id } = passed();
  assert.equal(c.state.scans?.[id], 1);
});

test('an improvement that was won at a vault can be taken, and is kept', () => {
  const { c } = passed(),
    [one] = improvementChoices(c),
    ship = c.state.blueprints.find((s) => canImprove(c, s, one.id))!;
  assert.ok(improveBlueprint(c, ship, one.id));
  assert.ok(reload(c));
});

/** What is on offer to an ark with these blueprints that wins a rare improvement: the ship of each signature, or `rare`. */
function offeredFor(blueprints: string[]) {
  const c = atVault();
  c.state.blueprints = blueprints;
  c.act(0);
  endTrial(c, 1, 1);
  c.give({ rareImprovements: 1 }, []);
  return improvementChoices(c)
    .map((one) => one.signature?.ship ?? (rare.includes(one.id) ? 'rare' : one.id))
    .sort();
}

test('a vault offers signatures of ships that the ark can build', () => {
  assert.deepEqual(offeredFor(['chrome_raider', 'umbral_weaver', 'red_marlin']), [
    'chrome_raider',
    'red_marlin',
    'umbral_weaver',
  ]);
});

test('where there are too few signatures, rare improvements make up the choice', () => {
  assert.deepEqual(offeredFor(['chrome_raider']), ['chrome_raider', 'rare', 'rare']);
});

for (const [who, ours, theirs] of [
  ['whoever fails a trial', 0, 5],
  ['whoever comes down with the other', 0, 0],
] as const) {
  test(`${who} has lost nothing but the vault`, () => {
    const { c, before } = tried(ours, theirs);
    assert.deepEqual(
      [c.state.fleet, c.state.crew, c.state.wrecked, vault(c), improvementChoices(c), c.state.ark],
      [before.fleet, before.crew, undefined, undefined, [], before.ark],
    );
  });

  test(`${who} gets ${theirs ? 'no scan' : 'a scan'} of the ship`, () => {
    const { c, id } = tried(ours, theirs);
    assert.equal(c.state.scans?.[id], theirs ? undefined : 1);
  });

  test(`${who} is told that the vault shuts for good`, () => {
    const { came } = tried(ours, theirs),
      said = told(came);
    assert.ok(said.startsWith('The vault has seen enough, and shuts for good.'), said);
  });
}

/** At the vault, without a ship. */
function shipless() {
  const c = atVault();
  c.state.fleet = [];
  return c;
}
/** And on trial. */
function shiplessOnTrial() {
  const c = shipless();
  assert.equal(c.act(0), 'fight');
  return c;
}

test('without a ship of its own the ark can take the trial', () => {
  const c = shipless();
  assert.deepEqual(
    actionsAt(c, c.state.ark).map((a) => [a.id, a.fights]),
    [['option-0', true]],
  );
  assert.equal(c.act(0), 'fight');
  assert.equal(c.fight!.teamFleets[0].length, 1);
});

test('an ark without ships can go on with its trial later', () => {
  const c = shiplessOnTrial();
  assert.deepEqual(reload(c)?.fight, c.fight);
});

test("a kept trial can't have anybody else in it", () => {
  const c = shiplessOnTrial();
  vault(c).guards[0].push('iron_swarm');
  assert.equal(reload(c), null);
});

test('once no blueprint can take a rare one, another improvement is offered', () => {
  const c = atVault((r) => {
    r.blueprints.rare = ['ram'];
  }, unsigned(ships));
  for (const id of c.state.blueprints) (c.state.improved ??= {})[id] = ['ram'];
  c.act(0);
  endTrial(c, 3, 0);
  assert.ok(improvementChoices(c).length && improvementChoices(c).every((one) => one.id !== 'ram'));
});

test('an upgrade that somebody took out of the campaign does not come back at a vault', () => {
  const { c } = tried(
    3,
    0,
    (r) => {
      r.blueprints.upgrades = ['reactor', 'battery', 'ram'];
    },
    unsigned(ships),
  );
  assert.deepEqual(
    improvementChoices(c).map((one) => one.id),
    ['ram'],
  );
});

test('more than one ship there is a fight for the fleet', () => {
  const c = atVault();
  vault(c).guards[0].push('iron_swarm');
  c.act(0);
  assert.deepEqual([c.fight!.teamFleets[0].length, foeName(c)], [3, true]);
});

test('the scan of the ship that was beaten is in the news', () => {
  const { came, id } = tried(3, 0),
    said = told(came);
  assert.ok(said.includes(`Scans: ${shipById(id)!.name} 1 of 2`), said);
});

test('the news of the last scan of a ship says that it can be built now', () => {
  const c = atVault(),
    [[id]] = vault(c).guards;
  c.state.scans = { [id]: 1 };
  c.act(0);
  const said = told(endTrial(c, 3, 0));
  assert.ok(said.includes(`You can now build the ${shipById(id)!.name}`), said);
});

test('a fight that a vault offers besides its trial is as dangerous as ever', () => {
  const c = besideVault((_, k) => {
    k.options.push({
      name: 'Rob it',
      guards: { ships: [2, 2], score: [10, 20], skill: 'normal', hazards: 'low' },
      gives: { metal: 20 },
    });
  });
  assert.equal(factOf(c, vault(c))!.text, '2 ships');
});

test('two trials at one place have no danger written over them', () => {
  const c = besideVault((_, k) => {
    k.options.push({ ...structuredClone(k.options[0]), name: 'Another' });
  });
  assert.equal(factOf(c, vault(c)), null);
});

test('whoever weakens the guards of the place leaves the trial as it was', () => {
  const c = atVault();
  vault(c).weak = 0.5;
  c.act(0);
  const {
    teamFleets: [ours, theirs],
  } = c.fight!;
  assert.deepEqual(ours, theirs);
});

test('several rare improvements are counted', () =>
  assert.equal(goodsText({ rareImprovements: 2 }), '2 rare improvements of a blueprint'));

test('from afar one sees which ship it is and that nothing is at stake, but not what there is to win', () => {
  const c = besideVault(),
    at = vault(c),
    [id] = at.guards[0],
    { ships: there, facts } = infoAt(c, at);
  assert.deepEqual(
    [there.map((s) => s.id), facts],
    [[id], [['A duel', `You are lent the ${shipById(id)!.name}, and so are they. None of your ships is at stake.`]]],
  );
});

test('no danger is written over a trial', () => {
  const c = besideVault();
  assert.equal(factOf(c, vault(c)), null);
});

test('at the vault one sees what there is to win', () => {
  const c = atVault();
  assert.deepEqual(infoAt(c).facts[0], ['Take the trial', 'a rare improvement of a blueprint, if you win']);
});

/** What the config says is wrong where the vault's trial is changed like this: its guards, its place, or what it does. */
async function wrongWith(guards: object, more = {}, does = {}) {
  const kind = structuredClone(shipped.places.find((p) => p.id === 'vault')!),
    [option] = kind.options,
    said: string[] = [];
  const places = [
    ...shipped.places.filter((p) => p.id !== 'vault'),
    { ...kind, ...more, options: [{ ...option, ...does, guards: { ...option.guards!, ...guards } }] },
  ];
  loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (ps) =>
    said.push(...ps.map((p) => `${p.where} ${p.message}`)),
  );
  return said.join('\n');
}

test('nothing is wrong with the trial as it is shipped', async () => {
  assert.equal(await wrongWith({}), '');
});

for (const [what, guards, place = {}, does = {}] of [
  ['that is no duel', { duel: false }],
  ['that may have no ship', { ships: [0, 1] }],
  ['with two ships', { ships: [2, 2] }],
  ['that may have two ships', { ships: [1, 2] }],
  ['with a stronger enemy', { multiply: { crew: 2 } }],
  ['with platforms', { platforms: 2 }],
  ['that is an ambush', { ambush: true }],
  ['that may not happen', { chance: 0.5 }],
  ['whose guards are those of the option before', { same: true }],
  ['whose enemy joins you', { joins: true }],
  ['with a convoy', { convoy: { transports: 2 } }],
  ['to hold out in', { holdOut: { seconds: 30, first: 5, every: 5 } }],
  ['at a place that moves', {}, { moves: 1 }],
  ['that holds the ark', {}, {}, { holds: true }],
] as [string, object, object?, object?][]) {
  test(`a trial ${what} is pointed out`, async () => {
    assert.match(await wrongWith(guards, place, does), /guards\.lends needs/);
  });
}

test('a trial that makes no sense is a fight like any other', () => {
  const c = atVault((_, k) => {
    k.options[0].guards!.holdOut = { seconds: 30, first: 5, every: 5 };
  });
  c.act(0);
  assert.deepEqual(
    [c.fight!.teamFleets[0].map((s) => s.id), foeName(c)],
    [c.state.fleet.slice(0, 1).map((s) => s.id), true],
  );
});
