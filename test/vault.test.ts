// The precursor vault on the campaign's map (src/vault.ts): the rules on a small map, and the panel and result in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { Campaign, type Outcome, parseCampaign } from '../src/campaign.ts';
import { actionsAt, factOf, goodsText, hexInfo, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { tweakedReadJson } from '../src/tweaks.ts';
import { sized } from '../src/factions.ts';
import { readJson } from './helpers.ts';
import type { CampaignConfig, CampaignPlace } from '../src/types.ts';

const { ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const shipById = (id: string) => ships.find((s) => s.id === id);
const { rare } = shipped.blueprints;

/** The ark beside a vault, or there. */
function campaign(there: boolean, change: (rules: CampaignConfig, kind: CampaignPlace) => void = () => {}): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [] }, kind = rules.places.find((p) => p.id === 'vault')!;
  rules.places = [{ ...kind, rare: false }];
  change(rules, rules.places[0]);
  const c = Campaign.start(rules, ships, 1, upgrades), { row, col } = vault(c);
  c.state.ark = c.state.from = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.uncover(vault(c));
  if (there) assert.ok(c.move({ row, col }));
  return c;
}
const vault = (c: Campaign) => c.state.places.find((p) => p.kind === 'vault')!;
const text = (c: Campaign, came: Outcome) => outcomeText(came, shipById, c.rules.quests.list);
/** The trial, ended with this much crew left on each side. */
function tried(ours: number, theirs: number, change?: Parameters<typeof campaign>[1]) {
  const c = campaign(true, change), before = structuredClone(c.state), [id] = vault(c).guards[0];
  assert.equal(c.act(0), 'battle');
  return { c, before, id, came: c.settle([[ours], [theirs]], 1) };
}

test('the player is lent the same ship as the enemy flies, whatever the ark has', () => {
  const c = campaign(true), [id] = vault(c).guards[0];
  (c.state.improved ??= {})[id] = ['reactor'];
  c.state.fleet[0].id = id;
  c.state.fleet[0].crew = 1;
  c.act(0);
  const { teamFleets: [ours, theirs], seats, help, wayOut } = c.battle!;
  assert.equal(wayOut, undefined, 'nobody leaves it');
  assert.deepEqual([ours, seats.map((s) => s.side), help], [theirs, [0, 1], undefined]);
  assert.deepEqual(ours, [sized(c.rules, shipById(id)!)]);
  assert.equal(c.foeName, vault(c).name, 'they are not the Dominion\'s');
  assert.deepEqual(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.battle, c.battle, 'and after a reload');
});

test('whoever passes picks one of three rare improvements, and the ark\'s ships are as they were', () => {
  const { c, before, id, came } = tried(3, 0);
  assert.deepEqual([c.choices.length, c.choices.every((one) => one.signature || rare.includes(one.id))], [3, true]);
  assert.deepEqual([c.state.fleet, c.state.crew, c.state.wrecked, vault(c), c.state.ark], [before.fleet, before.crew, undefined, undefined, before.ark]);
  assert.match(text(c, came), /^You passed the trial\. .*There is an improvement to choose/);
  assert.equal(c.state.scans?.[id], 1, 'and a scan of the ship that was beaten');
  const [one] = c.choices, ship = c.state.blueprints.find((s) => c.canImprove(s, one.id))!;
  assert.ok(c.improve(ship, one.id) && parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test('they are signatures of ships that the ark can build, as many as there are, and then rare ones', () => {
  const kinds = (blueprints: string[]) => {
    const c = campaign(true);
    c.state.blueprints = blueprints;
    c.act(0);
    c.settle([[1], [1]], 1);
    c.give({ rareImprovements: 1 }, []);
    return c.choices.map((one) => one.signature?.ship ?? (rare.includes(one.id) ? 'rare' : one.id)).sort();
  };
  assert.deepEqual(kinds(['chrome_raider', 'umbral_weaver', 'red_marlin']), ['chrome_raider', 'red_marlin', 'umbral_weaver']);
  assert.deepEqual(kinds(['chrome_raider']), ['chrome_raider', 'rare', 'rare']);
});

test('whoever fails, or comes down with the other, has lost nothing but the vault', () => {
  for (const [ours, theirs] of [[0, 5], [0, 0]]) {
    const { c, before, came } = tried(ours, theirs);
    assert.deepEqual([c.state.fleet, c.state.crew, c.state.wrecked, vault(c), c.choices, c.state.ark], [before.fleet, before.crew, undefined, undefined, [], before.ark]);
    assert.match(text(c, came), /^The vault has seen enough, and shuts for good\./);
  }
});

test('without a ship of its own the ark can take the trial', () => {
  const c = campaign(true);
  c.state.fleet = [];
  assert.deepEqual(actionsAt(c, c.state.ark).map((a) => [a.id, a.fights]), [['option-0', true]]);
  assert.equal(c.act(0), 'battle');
  assert.equal(c.battle!.teamFleets[0].length, 1);
  assert.deepEqual(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)?.battle, c.battle, 'and go on with it later');
  vault(c).guards[0].push('iron_swarm');
  assert.equal(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), null, 'but fight nobody else');
});

test('once no blueprint can take a rare one, another improvement is offered', () => {
  const c = campaign(true, (r) => { r.blueprints.rare = ['ram']; r.signatures = []; });
  for (const id of c.state.blueprints) (c.state.improved ??= {})[id] = ['ram'];
  c.act(0);
  c.settle([[3], [0]], 1);
  assert.ok(c.choices.length && c.choices.every((one) => one.id !== 'ram'));
});

test('an upgrade that somebody took out of the campaign does not come back at a vault', () => {
  const { c } = tried(3, 0, (r) => { r.blueprints.upgrades = ['reactor', 'battery', 'ram']; r.signatures = []; });
  assert.deepEqual(c.choices.map((one) => one.id), ['ram']);
});

test('more than one ship there is a battle for the fleet', () => {
  const c = campaign(true);
  vault(c).guards[0].push('iron_swarm');
  c.act(0);
  assert.deepEqual([c.battle!.teamFleets[0].length, c.foeName], [3, true]);
});

test('the scan of the ship that was beaten is in the news, and what it makes a blueprint of', () => {
  const { c, came, id } = tried(3, 0), name = shipById(id)!.name;
  assert.match(text(c, came), new RegExp(`Scans: ${name} 1 of 2`));
  const again = campaign(true);
  again.state.scans = { [vault(again).guards[0][0]]: 1 };
  again.act(0);
  assert.match(text(again, again.settle([[3], [0]], 1)), new RegExp(`You can now build the ${name}`));
});

test('another option at the same place is as dangerous as ever', () => {
  const c = campaign(false, (_, k) => { k.options.push({ name: 'Rob it', guards: { ships: [2, 2], score: [10, 20], skill: 'normal', hazards: 'low' }, gives: { metal: 20 } }); });
  assert.equal(factOf(c, vault(c))!.text, '2 ships');
  const two = campaign(false, (_, k) => { k.options.push({ ...structuredClone(k.options[0]), name: 'Another' }); });
  assert.equal(factOf(two, vault(two)), null, 'and two trials are not');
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
  assert.equal(factOf(c, at), null, 'no danger is written over it');
  const here = campaign(true);
  assert.deepEqual(hexInfo(here, here.state.ark, shipById).facts[0], ['Take the trial', 'a rare improvement of a blueprint, if you win']);
});

test('what makes no sense for a trial is pointed out, and is a battle like any other', async () => {
  const kind = structuredClone(shipped.places.find((p) => p.id === 'vault')!), [option] = kind.options;
  const over = async (guards: object, more = {}, does = {}) => {
    const said: string[] = [], places = [...shipped.places.filter((p) => p.id !== 'vault'), { ...kind, ...more, options: [{ ...option, ...does, guards: { ...option.guards!, ...guards } }] }];
    await loadConfig(tweakedReadJson(readJson, { 'config/campaign.json': { places } } as never), (ps) => said.push(...ps.map((p) => `${p.where} ${p.message}`)));
    return said.join('\n');
  };
  assert.equal(await over({}), '');
  for (const odd of [{ duel: false }, { ships: [0, 1] }, { ships: [2, 2] }, { ships: [1, 2] }, { multiply: { crew: 2 } }, { platforms: 2 }, { ambush: true }, { chance: 0.5 }, { same: true }, { joins: true }, { convoy: { transports: 2 } }, { holdOut: { seconds: 30, first: 5, every: 5 } }]) assert.match(await over(odd), /guards\.lends needs/, JSON.stringify(odd));
  assert.match(await over({}, { moves: 1 }), /guards\.lends needs/);
  assert.match(await over({}, {}, { holds: true }), /guards\.lends needs/);
  const c = campaign(true, (_, k) => { k.options[0].guards!.holdOut = { seconds: 30, first: 5, every: 5 }; });
  c.act(0);
  assert.deepEqual([c.battle!.teamFleets[0].map((s) => s.id), c.foeName], [c.state.fleet.slice(0, 1).map((s) => s.id), true]);
});

test('in the real game: the panel, the trial by its own name, and how it went', async () => {
  for (const passes of [true, false]) {
    const p = await openGame(), { game } = p;
    game.setMode('campaign');
    game.campaign.startNew(7);
    const c = game.campaign.run!, at = c.state.places.find((x) => !c.kindOf(x).moves && !c.kindOf(x).options.some((o) => o.quest))!; // (any place will do, as not every map has a vault)
    Object.assign(at, { kind: 'vault', name: 'Quiet Vault', guards: [['psion_arbiter']], visited: true });
    c.state.ark = { row: at.row, col: at.col };
    c.uncover(at);
    game.campaign.pointAt(at);
    assert.match(p.text('hex-info'), /^Quiet Vault.*Take the triala rare improvement of a blueprint, if you winA duelYou are lent the Psion Arbiter/);
    game.campaign.doOnMap(actionsAt(c, c.state.ark)[0]);
    assert.deepEqual([game.campaign.foes, game.fightNames[1], game.world!.ships.map((s) => s.cfg.id)], ['The Quiet Vault', 'Quiet Vault', ['psion_arbiter', 'psion_arbiter']]);
    game.startsIn = 0;
    p.strike(passes ? 1 : 0);
    p.tick(300);
    assert.match(p.html('id="over"'), passes ? /color:var\(--color-crew\)[^>]*>Trial/ : /color:var\(--color-muted\)[^>]*>Trial/);
    assert.match(p.text('over'), passes ? /Trial passed.*None of your ships was at stake\..*You passed the trial/ : /Trial failed.*None of your ships was at stake\..*shuts for good/);
  }
});
