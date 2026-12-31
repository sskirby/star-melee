// The precursor vault on the campaign's map (src/campaign/vault.ts): the rules on a small map, and the panel and result in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { openGame, type BareGame } from '../../../integration/support/bare-game.ts';
import { Campaign, type Outcome, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { foeName } from '../../../src/campaign/campaign-battle.ts';
import { actionsAt, factOf, goodsText, hexInfo, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { sized } from '../../../src/campaign/factions.ts';
import { readJson, unsigned } from '../../support/helpers.ts';
import { equip } from './equipped.ts';
import type { CampaignPlace } from '../../../src/config/types.ts';

const loaded = loadConfig(readJson), { ships, gauntlet: { upgrades } } = loaded, shipped = campaignRules(loaded);
const shipById = (id: string) => ships.find((s) => s.id === id);
const { rare } = shipped.blueprints;

/** The ark beside a vault, or there. */
function campaign(there: boolean, change: (rules: CampaignRules, kind: CampaignPlace) => void = () => {}, from = ships): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [] }, kind = rules.places.find((p) => p.id === 'vault')!;
  rules.places = [{ ...kind, rare: false }];
  change(rules, rules.places[0]);
  const c = Campaign.start(rules, from, 1, upgrades), { row, col } = vault(c);
  c.state.ark = c.state.from = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.uncover(vault(c));
  if (there) assert.ok(c.move({ row, col }));
  return c;
}
const vault = (c: Campaign) => c.state.places.find((p) => p.kind === 'vault')!;
const text = (c: Campaign, came: Outcome) => outcomeText(came, shipById, c.rules.quests.list);
/** The trial, ended with this much crew left on each side. */
function tried(ours: number, theirs: number, change?: Parameters<typeof campaign>[1], from = ships) {
  const c = campaign(true, change, from), before = structuredClone(c.state), [id] = vault(c).guards[0];
  assert.equal(c.act(0), 'battle');
  return { c, before, id, came: c.settle([[ours], [theirs]], 1) };
}

/** The trial has begun, for an ark whose first ship is of the kind that is flown there, improved and with 1 crew. */
function onTrial() {
  const c = campaign(true), [id] = vault(c).guards[0];
  (c.state.improved ??= {})[id] = ['reactor'];
  c.state.fleet[0].id = id;
  c.state.fleet[0].crew = 1;
  c.act(0);
  return { c, id, battle: c.battle! };
}

test('the player is lent the same ship as the enemy flies, whatever the ark has', () => {
  const { c, id, battle: { teamFleets: [ours, theirs], seats, help } } = onTrial();
  assert.deepEqual([ours, seats.map((s) => s.side), help], [theirs, [0, 1], undefined]);
  assert.deepEqual(ours, [sized(c.rules, shipById(id)!)]);
});

test('nobody leaves a trial', () => {
  const { battle } = onTrial();
  assert.equal(battle.wayOut, undefined);
});

test('the other side of a trial is not the Dominion\'s', () => {
  const { c } = onTrial();
  assert.equal(foeName(c), vault(c).name);
});

test('a trial is still on after a reload', () => {
  const { c } = onTrial();
  assert.deepEqual(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.battle, c.battle);
});

test('with a time core a trial that was failed can be taken back', () => {
  const c = equip(campaign(true), { time: 1 });
  c.act(0);
  c.settle([[0], [9]], 1);
  assert.ok(c.canTakeBack);
});

/** The trial has been passed. */
const passed = () => tried(3, 0);

test('a trial that was passed can\'t be taken back', () => {
  const c = equip(campaign(true), { time: 1 });
  c.act(0);
  c.settle([[3], [0]], 1);
  assert.ok(!c.canTakeBack);
});

test('whoever passes picks one of three rare improvements', () => {
  const { c } = passed();
  assert.deepEqual([c.choices.length, c.choices.every((one) => one.signature || rare.includes(one.id))], [3, true]);
});

test('passing a trial leaves the ark as it was, and the vault is gone', () => {
  const { c, before } = passed();
  assert.deepEqual([c.state.fleet, c.state.crew, c.state.wrecked, vault(c), c.state.ark], [before.fleet, before.crew, undefined, undefined, before.ark]);
});

test('the news of a passed trial says that there is an improvement to choose', () => {
  const { c, came } = passed(), said = text(c, came);
  assert.ok(said.startsWith('You passed the trial. '), said);
  assert.ok(said.includes('There is an improvement to choose'), said);
});

test('whoever passes gets a scan of the ship that was beaten', () => {
  const { c, id } = passed();
  assert.equal(c.state.scans?.[id], 1);
});

test('an improvement that was won at a vault can be taken, and is kept', () => {
  const { c } = passed(), [one] = c.choices, ship = c.state.blueprints.find((s) => c.canImprove(s, one.id))!;
  assert.ok(c.improve(ship, one.id));
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

/** What is on offer to an ark with these blueprints that wins a rare improvement: the ship of each signature, or `rare`. */
function offeredFor(blueprints: string[]) {
  const c = campaign(true);
  c.state.blueprints = blueprints;
  c.act(0);
  c.settle([[1], [1]], 1);
  c.give({ rareImprovements: 1 }, []);
  return c.choices.map((one) => one.signature?.ship ?? (rare.includes(one.id) ? 'rare' : one.id)).sort();
}

test('a vault offers signatures of ships that the ark can build', () => {
  assert.deepEqual(offeredFor(['chrome_raider', 'umbral_weaver', 'red_marlin']), ['chrome_raider', 'red_marlin', 'umbral_weaver']);
});

test('where there are too few signatures, rare improvements make up the choice', () => {
  assert.deepEqual(offeredFor(['chrome_raider']), ['chrome_raider', 'rare', 'rare']);
});

for (const [who, ours, theirs] of [['whoever fails a trial', 0, 5], ['whoever comes down with the other', 0, 0]] as const) {
  test(`${who} has lost nothing but the vault`, () => {
    const { c, before } = tried(ours, theirs);
    assert.deepEqual([c.state.fleet, c.state.crew, c.state.wrecked, vault(c), c.choices, c.state.ark], [before.fleet, before.crew, undefined, undefined, [], before.ark]);
  });

  test(`${who} gets ${theirs ? 'no scan' : 'a scan'} of the ship`, () => {
    const { c, id } = tried(ours, theirs);
    assert.equal(c.state.scans?.[id], theirs ? undefined : 1);
  });

  test(`${who} is told that the vault shuts for good`, () => {
    const { c, came } = tried(ours, theirs), said = text(c, came);
    assert.ok(said.startsWith('The vault has seen enough, and shuts for good.'), said);
  });
}

/** At the vault, without a ship. */
function shipless() {
  const c = campaign(true);
  c.state.fleet = [];
  return c;
}
/** And on trial. */
function shiplessOnTrial() {
  const c = shipless();
  assert.equal(c.act(0), 'battle');
  return c;
}

test('without a ship of its own the ark can take the trial', () => {
  const c = shipless();
  assert.deepEqual(actionsAt(c, c.state.ark).map((a) => [a.id, a.fights]), [['option-0', true]]);
  assert.equal(c.act(0), 'battle');
  assert.equal(c.battle!.teamFleets[0].length, 1);
});

test('an ark without ships can go on with its trial later', () => {
  const c = shiplessOnTrial();
  assert.deepEqual(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)?.battle, c.battle);
});

test('a kept trial can\'t have anybody else in it', () => {
  const c = shiplessOnTrial();
  vault(c).guards[0].push('iron_swarm');
  assert.equal(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), null);
});

test('once no blueprint can take a rare one, another improvement is offered', () => {
  const c = campaign(true, (r) => { r.blueprints.rare = ['ram']; }, unsigned(ships));
  for (const id of c.state.blueprints) (c.state.improved ??= {})[id] = ['ram'];
  c.act(0);
  c.settle([[3], [0]], 1);
  assert.ok(c.choices.length && c.choices.every((one) => one.id !== 'ram'));
});

test('an upgrade that somebody took out of the campaign does not come back at a vault', () => {
  const { c } = tried(3, 0, (r) => { r.blueprints.upgrades = ['reactor', 'battery', 'ram']; }, unsigned(ships));
  assert.deepEqual(c.choices.map((one) => one.id), ['ram']);
});

test('more than one ship there is a battle for the fleet', () => {
  const c = campaign(true);
  vault(c).guards[0].push('iron_swarm');
  c.act(0);
  assert.deepEqual([c.battle!.teamFleets[0].length, foeName(c)], [3, true]);
});

test('the scan of the ship that was beaten is in the news', () => {
  const { c, came, id } = tried(3, 0), said = text(c, came);
  assert.ok(said.includes(`Scans: ${shipById(id)!.name} 1 of 2`), said);
});

test('the news of the last scan of a ship says that it can be built now', () => {
  const c = campaign(true), [[id]] = vault(c).guards;
  c.state.scans = { [id]: 1 };
  c.act(0);
  const said = text(c, c.settle([[3], [0]], 1));
  assert.ok(said.includes(`You can now build the ${shipById(id)!.name}`), said);
});

test('a fight that a vault offers besides its trial is as dangerous as ever', () => {
  const c = campaign(false, (_, k) => { k.options.push({ name: 'Rob it', guards: { ships: [2, 2], score: [10, 20], skill: 'normal', hazards: 'low' }, gives: { metal: 20 } }); });
  assert.equal(factOf(c, vault(c))!.text, '2 ships');
});

test('two trials at one place have no danger written over them', () => {
  const c = campaign(false, (_, k) => { k.options.push({ ...structuredClone(k.options[0]), name: 'Another' }); });
  assert.equal(factOf(c, vault(c)), null);
});

test('whoever weakens the guards of the place leaves the trial as it was', () => {
  const c = campaign(true);
  vault(c).weak = 0.5;
  c.act(0);
  const { teamFleets: [ours, theirs] } = c.battle!;
  assert.deepEqual(ours, theirs);
});

test('several rare improvements are counted', () => assert.equal(goodsText({ rareImprovements: 2 }), '2 rare improvements of a blueprint'));

test('from afar one sees which ship it is and that nothing is at stake, but not what there is to win', () => {
  const c = campaign(false), at = vault(c), [id] = at.guards[0], { ships: there, facts } = hexInfo(c, at, shipById);
  assert.deepEqual([there.map((s) => s.id), facts], [[id], [['A duel', `You are lent the ${shipById(id)!.name}, and so are they. None of your ships is at stake.`]]]);
});

test('no danger is written over a trial', () => {
  const c = campaign(false);
  assert.equal(factOf(c, vault(c)), null);
});

test('at the vault one sees what there is to win', () => {
  const c = campaign(true);
  assert.deepEqual(hexInfo(c, c.state.ark, shipById).facts[0], ['Take the trial', 'a rare improvement of a blueprint, if you win']);
});

/** What the config says is wrong where the vault's trial is changed like this: its guards, its place, or what it does. */
async function wrongWith(guards: object, more = {}, does = {}) {
  const kind = structuredClone(shipped.places.find((p) => p.id === 'vault')!), [option] = kind.options, said: string[] = [];
  const places = [...shipped.places.filter((p) => p.id !== 'vault'), { ...kind, ...more, options: [{ ...option, ...does, guards: { ...option.guards!, ...guards } }] }];
  loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (ps) => said.push(...ps.map((p) => `${p.where} ${p.message}`)));
  return said.join('\n');
}

test('nothing is wrong with the trial as it is shipped', async () => {
  assert.equal(await wrongWith({}), '');
});

for (const [what, guards, place = {}, does = {}] of [
  ['that is no duel', { duel: false }], ['that may have no ship', { ships: [0, 1] }], ['with two ships', { ships: [2, 2] }], ['that may have two ships', { ships: [1, 2] }],
  ['with a stronger enemy', { multiply: { crew: 2 } }], ['with platforms', { platforms: 2 }], ['that is an ambush', { ambush: true }], ['that may not happen', { chance: 0.5 }],
  ['whose guards are those of the option before', { same: true }], ['whose enemy joins you', { joins: true }], ['with a convoy', { convoy: { transports: 2 } }],
  ['to hold out in', { holdOut: { seconds: 30, first: 5, every: 5 } }], ['at a place that moves', {}, { moves: 1 }], ['that holds the ark', {}, {}, { holds: true }],
] as [string, object, object?, object?][]) {
  test(`a trial ${what} is pointed out`, async () => {
    assert.match(await wrongWith(guards, place, does), /guards\.lends needs/);
  });
}

test('a trial that makes no sense is a battle like any other', () => {
  const c = campaign(true, (_, k) => { k.options[0].guards!.holdOut = { seconds: 30, first: 5, every: 5 }; });
  c.act(0);
  assert.deepEqual([c.battle!.teamFleets[0].map((s) => s.id), foeName(c)], [c.state.fleet.slice(0, 1).map((s) => s.id), true]);
});

/** In the real game, at a vault, with the cursor on it. */
async function atVault() {
  const p = await openGame(), { game } = p;
  game.setMode('campaign');
  setOut(game);
  const c = game.campaign.run!, at = c.state.places.find((x) => !c.kindOf(x).moves && !c.kindOf(x).options.some((o) => o.quest))!; // (any place will do, as not every map has a vault)
  Object.assign(at, { kind: 'vault', name: 'Quiet Vault', guards: [['psion_arbiter']], visited: true });
  c.state.ark = { row: at.row, col: at.col };
  c.uncover(at);
  game.campaign.pointAt(at);
  return { p, game, c };
}
/** The trial is on. */
async function trialOn() {
  const s = await atVault();
  s.game.campaign.doOnMap(actionsAt(s.c, s.c.state.ark)[0]);
  return s;
}
/** The trial is over, and the result is up. */
async function trialOver(passes: boolean) {
  const s = await trialOn();
  s.game.startsIn = 0;
  s.p.strike(passes ? 1 : 0);
  s.p.tick(300);
  return s;
}
/** Which of the colours the heading of the result has. */
const headingColour = (p: BareGame) => /color:var\(--color-(\w+)\)[^>]*>Trial/.exec(p.html('id="over"'))?.[1];

test('in the real game, the panel of a vault says what the trial is', async () => {
  const { p } = await atVault();
  assert.ok(p.text('hex-info').startsWith('Quiet Vault'), p.text('hex-info'));
  p.assertSays('hex-info', 'Take the triala rare improvement of a blueprint, if you winA duelYou are lent the Psion Arbiter');
});

test('in the real game, the trial is fought by the vault\'s own name', async () => {
  const { game } = await trialOn();
  assert.deepEqual([game.campaign.foes, game.fightNames[1]], ['The Quiet Vault', 'Quiet Vault']);
});

test('in the real game, both sides of the trial fly the ship of the vault', async () => {
  const { game } = await trialOn();
  assert.deepEqual(game.world!.ships.map((s) => s.cfg.id), ['psion_arbiter', 'psion_arbiter']);
});

for (const [how, passes, colour, heading, news] of [['passed', true, 'crew', 'Trial passed', 'You passed the trial'], ['failed', false, 'muted', 'Trial failed', 'shuts for good']] as const) {
  test(`the result of a ${how} trial has its heading in the ${colour} colour`, async () => {
    const { p } = await trialOver(passes);
    assert.equal(headingColour(p), colour);
  });

  test(`the result of a ${how} trial says so, and that nothing was at stake`, async () => {
    const { p } = await trialOver(passes);
    p.assertSays('over', heading, 'None of your ships was at stake.', news);
  });
}
