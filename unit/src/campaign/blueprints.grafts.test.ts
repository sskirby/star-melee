// Grafts: the special of one ship in place of another's, as an improvement of a blueprint in a campaign (src/campaign/blueprints.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import type { CampaignRules } from '../../../src/config/campaign-rules.ts';
import type { CampaignGift } from '../../../src/config/campaign-types.ts';
import { improved, takes } from '../../../src/fight-setup/improvements.ts';
import { shipById, unsigned } from '../../support/helpers.ts';
import { assertStarts } from '../../support/says.ts';
import {
  atStation,
  improvementOf,
  offered,
  raider,
  readUpgraded,
  rules,
  shipped,
  shippedShips,
  ships,
  signatureOf,
  swarm,
  upgrades,
} from './campaign.set-up.ts';
import { canImprove, improvementChoices, improvementsOn, roomLeft } from '../../../src/campaign/blueprints.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { builtOf } from '../../../src/campaign/fleet.ts';

const nova = shipById(ships, 'nova_ascendant'),
  CLAW = 'graft:scrap_crusher';

const clawSpecial = () => shipById(ships, 'scrap_crusher').secondary!;
/** The Claw is on offer, and the Chrome Raider saves energy already. */
function clawOffered() {
  const c = offered(CLAW);
  c.state.blueprints.push('scrap_crusher');
  c.state.improved = { chrome_raider: ['focus'] };
  return c;
}
/** The Chrome Raider got it. */
function raiderGrafted() {
  const c = clawOffered();
  assert.ok(improveBlueprint(c, 'chrome_raider', CLAW));
  return c;
}

test("a graft can't go to the ship that it comes from", () => {
  const c = clawOffered();
  assert.deepEqual(
    ['chrome_raider', 'scrap_crusher'].map((id) => canImprove(c, id, CLAW)),
    [true, false],
  );
});

test('a graft gives a blueprint the special of another in place of its own, and takes room', () => {
  const c = raiderGrafted(),
    clawed = {
      ...raider,
      secondary: clawSpecial(),
      description: 'Flies with the special of the Scrap Crusher, in place of its own.',
    };
  assert.deepEqual(
    [builtOf(c, 'chrome_raider'), roomLeft(c, 'chrome_raider')],
    [improved(clawed, [improvementOf(c, 'focus')]), 0],
  );
});

test('what else a blueprint has makes its grafted special better', () => {
  const c = raiderGrafted();
  assert.equal(builtOf(c, 'chrome_raider').secondary!.energyCost, clawSpecial().energyCost! * 0.85);
});

test('a graft is still there after a reload', () => {
  const kept = readUpgraded(raiderGrafted())!;
  assert.equal(builtOf(kept, 'chrome_raider').secondary!.name, clawSpecial().name);
});

test('a graft changes nothing of the ship that others fly', () => {
  raiderGrafted();
  assert.equal(raider.secondary!.name, 'Jump Drive');
});

test('the graft of a ship called "constructor", of which the config says nothing, says only what it costs', () => {
  const c = Campaign.start(rules(), [...ships, { ...raider, id: 'constructor' }], 1);
  assertStarts(improvementOf(c, 'graft:constructor').description, "Takes the place of a ship's own special");
});

test('a graft of a special without a name is called after its ship', () => {
  const nameless = Campaign.start(
    rules(),
    [swarm, { ...raider, secondary: { ...raider.secondary!, name: '' } }],
    1,
    upgrades,
  );
  assert.equal(improvementOf(nameless, 'graft:chrome_raider').name, 'Special of the Chrome Raider');
});

// ---------------------------------------------------------------- which blueprint takes which

/** A campaign with every blueprint and room for plenty. `may` says whether a ship that has these improvements could take another. */
function anyGraft() {
  const c = Campaign.start(rules({ blueprints: { ...shipped.blueprints, room: 9 } }), shippedShips, 1, upgrades);
  const may = (ship: string, graft: string, improvements: string[] = []) => {
    c.state.blueprints = ships.map((s) => s.id);
    Object.assign(c.state, { offers: [[graft]], improved: { [ship]: improvements } });
    return canImprove(c, ship, graft);
  };
  return { c, may };
}

test('a blueprint takes no graft that is too big for its battery', () => {
  const { may } = anyGraft();
  assert.ok(nova.secondary!.energyCost! > swarm.energy.max);
  assert.deepEqual([may(swarm.id, 'graft:nova_ascendant'), may(raider.id, 'graft:nova_ascendant')], [false, true]);
});

test('a blueprint takes only one graft', () => {
  const { may } = anyGraft();
  assert.equal(may(raider.id, CLAW, ['graft:nova_ascendant']), false);
});

test('the batteries that a blueprint has count for what graft it can take', () => {
  const { may } = anyGraft();
  assert.deepEqual(
    [[], ['battery'], ['battery', 'battery']].map((has) => may(swarm.id, 'graft:nova_ascendant', has)),
    [false, false, true],
  );
});

test('a graft that takes less energy for what a blueprint has fits its battery', () => {
  const { may } = anyGraft();
  assert.equal(may(swarm.id, 'graft:shard_lattice', ['focus', 'focus']), true);
});

test("a graft can't take the place of a special where there is none", () => {
  const { c } = anyGraft();
  assert.equal(takes({ ...swarm, secondary: undefined }, [], improvementOf(c, CLAW), 9), false);
});

// The Talon Interceptor's signature is about its special, the Chrome Raider's about its guns.
test("a graft can't replace a special that the blueprint's signature needs", () => {
  const { may } = anyGraft();
  assert.deepEqual(
    [
      may('talon_interceptor', CLAW),
      may('talon_interceptor', CLAW, ['signature:talon_interceptor']),
      may('chrome_raider', CLAW, ['signature:chrome_raider']),
    ],
    [true, false, true],
  );
});

test("a signature that needs a special can't follow a graft that replaced it", () => {
  const { may } = anyGraft();
  assert.deepEqual(
    [
      may('talon_interceptor', 'signature:talon_interceptor', [CLAW]),
      may('chrome_raider', 'signature:chrome_raider', [CLAW]),
    ],
    [false, true],
  );
});

// (However the two came together.)
test('what a signature does to a special that has gone is not done to the new one', () => {
  const { c } = anyGraft();
  const talon = shipById(ships, 'talon_interceptor'),
    claw = improvementOf(c, CLAW);
  assert.deepEqual(improved(talon, [signatureOf(c, talon.id), claw]).secondary, claw.graft!.special);
});

test('whether an upgrade is any use goes by the grafted special', () => {
  const { c } = anyGraft();
  // (Shots that bounce, for a ship that had none.)
  const unarmed = { ...shipById(ships, 'fold_navigator'), primary: undefined },
    [torpedo, bank] = ['graft:talon_interceptor', 'bank'].map((id) => improvementOf(c, id));
  assert.deepEqual(
    [[], [torpedo]].map((has) => takes(unarmed, has, bank, 9)),
    [false, true],
  );
});

test('a graft replaces the special and leaves what the signature does to the guns', () => {
  const { c } = anyGraft();
  const both = improved(
    raider,
    ['signature:chrome_raider', CLAW].map((id) => improvementOf(c, id)),
  );
  assert.deepEqual(
    [both.primary, both.secondary!.name],
    [improved(raider, [signatureOf(c, raider.id)]).primary, 'Grabber Claw'],
  );
});

// ---------------------------------------------------------------- on offer

const TURNS = Array.from({ length: 40 }, (_, i) => i + 1);

/** Whose grafts are on offer after a visit to a station on this turn, with this chance of a graft. */
function graftsOffered(
  chance: number,
  turn: number,
  {
    gives = { improvements: 1 },
    over = {},
    from = ships,
  }: { gives?: CampaignGift; over?: Partial<CampaignRules>; from?: typeof ships } = {},
): string[] {
  const grafts = { ...shipped.blueprints.grafts, chance },
    c = atStation(gives, { ...over, blueprints: { ...shipped.blueprints, ...over.blueprints, grafts } }, from);
  c.state.turn = turn;
  c.act(0);
  return improvementChoices(c)
    .filter((i) => i.graft)
    .map((i) => i.graft!.from.id);
}
/** The same for each of 40 turns. */
const over40Turns = (chance: number, gives?: CampaignGift) =>
  TURNS.map((turn) => graftsOffered(chance, turn, { gives }));

test('one of the improvements to choose from is a graft, of any ship that the ark can build', () => {
  const offers = over40Turns(1);
  assert.deepEqual([...new Set(offers.map((ids) => ids.length))], [1]);
  assert.deepEqual([...new Set(offers.flat())].sort(), ['chrome_raider', 'iron_swarm']);
});

test('a graft is on offer only now and then', () => {
  const some = over40Turns(0.4).flat().length;
  assert.ok(some > 6 && some < 28, `${some} of 40`);
});

test('no graft is offered if the config gives it no chance', () => {
  assert.deepEqual(over40Turns(0).flat(), []);
});

test('no graft is among rare improvements', () => {
  assert.deepEqual(over40Turns(1, { rareImprovements: 1 }).flat(), []);
});

// (With no rare ones left, a vault gives ordinary ones.)
test('no graft comes from a vault that has no rare improvements left', () => {
  const asked = {
    gives: { rareImprovements: 1 },
    over: { blueprints: { ...shipped.blueprints, rare: [] } },
    from: unsigned(ships),
  };
  assert.deepEqual(
    TURNS.flatMap((turn) => graftsOffered(1, turn, asked)),
    [],
  );
});

// ---------------------------------------------------------------- waiting, and gone

/** A graft of the Chrome Raider waits, and no blueprint can take it just now. */
function graftWaiting() {
  const c = offered('engine');
  c.state.improved = { iron_swarm: ['armor'], chrome_raider: ['engine', 'gyros'] };
  c.state.offers!.push(['graft:chrome_raider', 'armor']);
  assert.ok(improveBlueprint(c, 'iron_swarm', 'engine'));
  return c;
}
/** The Iron Swarm has that graft since. */
function swarmGrafted() {
  const c = graftWaiting();
  c.state.blueprints.push('starwing_brawler');
  c.state.improved = { iron_swarm: ['graft:chrome_raider'] };
  return c;
}
/** The campaign read where the Chrome Raider has no special. */
const readBare = (c: Campaign) =>
  parseCampaign(
    JSON.stringify(c.state),
    rules(),
    ships.map((s) => (s === raider ? { ...s, secondary: undefined } : s)),
    upgrades,
  )!;
/** The ships, with the whole Chrome Raider taken away by a mod. */
const NO_RAIDER = ships.filter((s) => s !== raider);
/** A graft of the Talon Interceptor is on offer, read where a mod has taken the whole Chrome Raider away. */
function raiderTakenAway() {
  const c = swarmGrafted();
  Object.assign(c.state, {
    blueprints: ['iron_swarm', 'talon_interceptor'],
    fleet: [],
    offers: [['graft:talon_interceptor', 'armor']],
  });
  return parseCampaign(
    JSON.stringify(c.state),
    rules({ blueprints: { ...shipped.blueprints, room: 5 } }),
    NO_RAIDER,
    upgrades,
  )!;
}

test('a graft that no blueprint can take stays on offer', () => {
  const c = graftWaiting();
  assert.deepEqual(c.state.offers, [['graft:chrome_raider', 'armor']]);
});

test('a graft that waited can go to a blueprint that can take it', () => {
  const c = graftWaiting();
  c.state.blueprints.push('starwing_brawler');
  assert.ok(canImprove(c, 'starwing_brawler', 'graft:chrome_raider'));
});

test('a ship whose graft has lost its special flies with its own', () => {
  const bare = readBare(swarmGrafted());
  assert.equal(builtOf(bare, 'iron_swarm').secondary!.name, swarm.secondary!.name);
});

test('a graft is back once its special is', () => {
  const bare = readBare(swarmGrafted());
  assert.equal(builtOf(readUpgraded(bare)!, 'iron_swarm').secondary!.name, 'Jump Drive');
});

// (Or there would be two grafts once the ship is back.)
test('a graft whose ship is gone is kept in the save, and still takes its room', () => {
  const c = raiderTakenAway();
  assert.deepEqual(
    [
      improvementsOn(c, 'iron_swarm'),
      roomLeft(c, 'iron_swarm'),
      canImprove(c, 'iron_swarm', 'graft:talon_interceptor'),
      canImprove(c, 'iron_swarm', 'armor'),
    ],
    [[], 3, false, true],
  );
});

/** That campaign, where the Grid Racer has the graft of the ship that is gone, and its own signature on offer. */
function racerWithGoneGraft() {
  const jet = {
    ...raiderTakenAway().state,
    blueprints: ['grid_racer'],
    improved: { grid_racer: ['graft:chrome_raider'] },
    offers: [['signature:grid_racer']],
  };
  return parseCampaign(JSON.stringify(jet), rules(), NO_RAIDER, upgrades)!;
}

test('a signature does not change the special of a graft that is gone', () => {
  assert.ok(!canImprove(racerWithGoneGraft(), 'grid_racer', 'signature:grid_racer'));
});
