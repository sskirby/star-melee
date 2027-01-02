// The signatures of the ships, as improvements of their blueprints in a campaign (src/campaign/blueprints.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type CampaignState } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import type { CampaignRules } from '../../../src/config/campaign-rules.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { improved } from '../../../src/fight-setup/improvements.ts';
import { shipById, unsigned } from '../../support/helpers.ts';
import {
  atStation,
  LEECH,
  offered,
  raider,
  readUpgraded,
  rules,
  shipped,
  shippedShips,
  ships,
  signatureOf,
  upgrades,
} from './campaign.set-up.ts';
import { canImprove, improvementChoices, improvementsOn, roomLeft } from '../../../src/campaign/blueprints.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { builtOf } from '../../../src/campaign/fleet.ts';

const withoutAbilities = (ship: ShipConfig) => ({ ...ship, primary: 0, secondary: 0 });

test('a signature changes the abilities of its ship to others that the game can play, or builds something into it', () => {
  const c = Campaign.start(rules(), shippedShips, 1, upgrades),
    signed = shippedShips.filter((s) => signatureOf(c, s.id));
  assert.equal(signed.length, shippedShips.length);
  assert.equal(new Set(shippedShips.map((s) => s.signature!.name)).size, signed.length);
  for (const ship of signed) {
    const own = signatureOf(c, ship.id),
      built = improved(ship, [own]);
    assert.notDeepEqual(
      [built.primary, built.secondary, built.gear],
      [ship.primary, ship.secondary, undefined],
      ship.id,
    );
    assert.deepEqual([built.primary?.type, built.secondary?.type], [ship.primary?.type, ship.secondary?.type], ship.id);
    const { gear: _, ...rest } = built;
    assert.deepEqual(withoutAbilities(rest), withoutAbilities(ship), `nothing else of ${ship.id} changes`);
  }
});

// ---------------------------------------------------------------- on offer

/** A campaign that has just learnt an improvement, with these rules for blueprints. `own`: whose signatures are on offer. */
function learnt(over: Partial<CampaignRules['blueprints']> = {}, turn = 1, state: Partial<CampaignState> = {}) {
  const c = atStation({ improvements: 1 }, { blueprints: { ...shipped.blueprints, ...over } });
  Object.assign(c.state, { turn }, state);
  c.act(0);
  return {
    c,
    own: improvementChoices(c)
      .filter((i) => i.signature)
      .map((i) => i.signature!.ship),
  };
}

test('one of the improvements to choose from is a signature, of any ship that the ark can build', () => {
  const seen = new Set<string>();
  for (let turn = 1; turn < 30; turn++) {
    const { c, own } = learnt({}, turn);
    assert.deepEqual([improvementChoices(c).length, own.length], [3, 1]);
    seen.add(own[0]);
  }
  assert.deepEqual([...seen].sort(), ['chrome_raider', 'iron_swarm'], 'now one, now the other');
});

test('no signature is offered if the config asks for none', () => {
  assert.equal(learnt({ signatures: 0 }).own.length, 0);
});

test('only as many signatures are offered as there are', () => {
  assert.equal(learnt({ signatures: 3 }).own.length, 2);
});

test('a choice of one is one, however many signatures the config asks for', () => {
  assert.equal(improvementChoices(learnt({ signatures: 3, choices: 1 }).c).length, 1);
});

test('a signature that a blueprint has already is not offered again', () => {
  const { own, c } = learnt({}, 1, {
    improved: { iron_swarm: ['signature:iron_swarm'], chrome_raider: ['signature:chrome_raider'] },
  });
  assert.deepEqual([own.length, improvementChoices(c).length], [0, 3]);
});

test('a signature that waits in another choice is not offered again', () => {
  const [first] = learnt().own,
    other = first === 'iron_swarm' ? 'chrome_raider' : 'iron_swarm';
  const { c } = learnt({}, 1, { offers: [[`signature:${first}`, 'engine']] });
  assert.deepEqual(
    c.state.offers!.map((ids) => ids.filter((id) => id.startsWith('signature:'))),
    [[`signature:${first}`], [`signature:${other}`]],
  );
});

// ---------------------------------------------------------------- taken

const GOLDEN = shipById(ships, 'golden_longshot'),
  LUCK = 'signature:golden_longshot';
/** The Golden Longshot's blueprint is the ark's, and its signature and an upgrade that saves energy are on offer. */
function goldenOffered() {
  const c = offered(LUCK, 'focus');
  c.state.blueprints.push(GOLDEN.id);
  return c;
}
/** It has the upgrade, and then its signature. */
function goldenSigned() {
  const c = goldenOffered();
  improveBlueprint(c, GOLDEN.id, 'focus');
  c.state.offers = [[LUCK]];
  assert.ok(improveBlueprint(c, GOLDEN.id, LUCK));
  return c;
}

test('a signature is for its own ship only', () => {
  const c = goldenOffered();
  assert.deepEqual(
    ['iron_swarm', GOLDEN.id].map((id) => canImprove(c, id, LUCK)),
    [false, true],
  );
});

test('what a blueprint had already makes its signature better', () => {
  const c = goldenSigned();
  assert.equal(builtOf(c, GOLDEN.id).secondary!.energyCost, 5 * 0.85);
});

test('a blueprint takes its signature only once', () => {
  const c = goldenSigned();
  c.state.offers = [[LUCK]];
  assert.ok(!canImprove(c, GOLDEN.id, LUCK));
});

test('a signature is still there after a reload', () => {
  const kept = readUpgraded(goldenSigned())!;
  assert.equal(builtOf(kept, GOLDEN.id).secondary!.energyCost, 5 * 0.85);
});

test('a signature changes nothing of the ship that others fly', () => {
  goldenSigned();
  assert.equal(GOLDEN.secondary!.energyCost, 10);
});

test('a signature that its ship has no room for any more drops out of the lists that wait, and an ordinary improvement stays', () => {
  const c = offered('engine');
  c.state.improved = { iron_swarm: ['armor', 'gyros'], chrome_raider: ['engine', 'gyros', 'armor'] };
  c.state.offers!.push(['signature:iron_swarm', 'armor', 'bunks'], ['signature:iron_swarm']);
  c.state.blueprints.push(LEECH);
  assert.ok(improveBlueprint(c, 'iron_swarm', 'engine'));
  assert.deepEqual(c.state.offers, [['armor', 'bunks']]);
});

// ---------------------------------------------------------------- tweaked away

/** A kept campaign, `saved`, read with a tweak that leaves two ships without a signature: one that it has, and one on offer. */
function signaturesTweakedAway() {
  const c = offered('signature:iron_swarm', 'engine');
  c.state.improved = { chrome_raider: ['signature:chrome_raider'] };
  c.state.offers!.push(['signature:iron_swarm', 'gyros']);
  const saved = JSON.stringify(c.state);
  return { saved, tweaked: parseCampaign(saved, rules(), unsigned(ships, 'chrome_raider', 'iron_swarm'), upgrades)! };
}
/** An engine and gyros have since gone to the ship that lost its signature, and the campaign is read without the tweak. */
function tweakUndone() {
  const { tweaked } = signaturesTweakedAway();
  improveBlueprint(tweaked, 'chrome_raider', 'engine');
  tweaked.state.improved!.chrome_raider.push('gyros');
  return parseCampaign(JSON.stringify(tweaked.state), rules(), ships, upgrades)!;
}

test('a campaign goes on without the signature of a ship that a tweak has left without one', () => {
  const { tweaked } = signaturesTweakedAway();
  assert.deepEqual(
    [improvementChoices(tweaked).map((i) => i.id), builtOf(tweaked, 'chrome_raider')],
    [['engine'], improved(unsigned([raider])[0], [])],
  );
});

test('the room of a signature that a tweak has taken away is kept', () => {
  const { tweaked } = signaturesTweakedAway();
  assert.equal(roomLeft(tweaked, 'chrome_raider'), 2);
  assert.ok(improveBlueprint(tweaked, 'chrome_raider', 'engine'));
  tweaked.state.improved!.chrome_raider.push('gyros');
  assert.ok(!canImprove(tweaked, 'chrome_raider', 'gyros'));
  assert.equal(roomLeft(tweaked, 'chrome_raider'), 0);
});

test('a ship has its signature again once the tweak is gone', () => {
  assert.deepEqual(
    improvementsOn(tweakUndone(), 'chrome_raider').map((i) => i.id),
    ['signature:chrome_raider', 'engine', 'gyros'],
  );
});

test('a signature is on offer again once the tweak is gone', () => {
  assert.deepEqual(
    improvementChoices(tweakUndone()).map((i) => i.id),
    ['signature:iron_swarm', 'gyros'],
  );
});

test('a kept campaign with a signature of no ship at all is refused', () => {
  const { saved } = signaturesTweakedAway();
  assert.equal(
    parseCampaign(saved.replaceAll('signature:iron_swarm', 'signature:raft'), rules(), ships, upgrades),
    null,
  );
});
