// The improvements, signatures and grafts for the blueprints of a campaign.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import { arkAt, campaign, leechBeaten, onNewMap, onScreen } from '../support/campaign-game.ts';
import { improvementsOn } from '../../src/campaign/blueprints.ts';
import { builtOf } from '../../src/campaign/fleet.ts';

test('an improvement to choose opens with the map', async () => {
  const { p } = await leechBeaten();
  p.press('Enter');
  p.assertSays('campaign', 'Improve a blueprint');
});
/** Two choices of improvements wait, and the map is drawn. */
async function improvementsWaiting() {
  const { p, c } = await campaign(),
    [ship] = c.state.fleet;
  c.state.offers = [['bunks', 'armor', 'mass'], ['engine']];
  p.game.render();
  return { p, c, ship };
}
/** The list was opened, put off, opened again, and the extra bunks picked from it: now to which blueprint. */
async function bunksPicked() {
  const s = await improvementsWaiting(),
    { p } = s;
  p.game.campaign.showImprovements('');
  p.press('Escape');
  p.game.campaign.showImprovements('');
  p.game.campaign.showImprovements('bunks');
  return s;
}
/** The bunks have gone to the first ship's blueprint. */
async function bunksGiven() {
  const s = await bunksPicked();
  s.p.game.campaign.improve(s.ship.id);
  return s;
}
/** And the bigger engine of the second choice to the same one. */
async function bothGiven() {
  const s = await bunksGiven();
  s.p.game.campaign.showImprovements('engine');
  s.p.game.campaign.improve(s.ship.id);
  return s;
}

test('the map offers no improvement while there is none to choose', async () => {
  const { p } = await campaign();
  assert.ok(!onScreen(p, 'map-improve'));
});

test('the map offers to choose an improvement once one waits', async () => {
  const { p } = await improvementsWaiting();
  assert.ok(onScreen(p, 'map-improve'));
});

test('the list shows what can be chosen, before the ships that could get it', async () => {
  const { p } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.assertSays('campaign', 'Extra bunks', 'Mass production');
  assert.ok(!onScreen(p, 'improve-ships'));
});

test('Enter is for the buttons of the list of improvements, not for the map', async () => {
  const { p, c } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.press('Enter');
  assert.equal(c.state.turn, 1);
});

test('Esc puts the choice of an improvement off', async () => {
  const { p } = await improvementsWaiting();
  p.game.campaign.showImprovements('');
  p.press('Enter');
  p.press('Escape');
  assert.ok(!onScreen(p, 'improve-bunks'));
});

test('each ship that can take an improvement says how much room it has', async () => {
  const { p } = await bunksPicked();
  p.assertSays('improve-ships', 'Room for 3 more');
});

test('the blueprint that is picked gets the improvement, and the next choice is up', async () => {
  const { p, c, ship } = await bunksGiven();
  assert.deepEqual(c.state.improved, { [ship.id]: ['bunks'] });
  assert.equal(p.game.campaign.improving, '');
});

test('a screen reader hears what a ship has now, and then the next choice', async () => {
  const { p } = await bunksGiven();
  p.assertSays('announcer', 'The Iron Swarm has Extra bunks now. Improve a blueprint. Bigger engine: 25% more thrust');
});

test('after the last choice the list of improvements closes', async () => {
  const { p } = await bothGiven();
  assert.equal(p.game.campaign.improving, null);
});

test('a screen reader hears of the last improvement, and only once', async () => {
  const { p } = await bothGiven();
  p.assertSays('announcer', 'The Iron Swarm has Bigger engine now. Turn 1.');
  p.press('Escape');
  p.press('Enter');
  p.assertNeverSays('announcer', 'has Bigger engine now');
});

test('the card of a ship shows its improvements', async () => {
  const { p } = await bothGiven();
  p.press('Escape');
  p.press('Enter');
  p.assertSays('fleet', 'Extra bunksBigger engine');
});

test('improvements are kept with the campaign', async () => {
  const { p, ship } = await bothGiven();
  assert.equal(improvementsOn(p.game.campaign.kept!, ship.id).length, 2);
});

/** The list of who could get mass production, which takes the room of two, at a planet. Two of the ships have room for one. */
async function massOffered() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  c.state.offers = [['mass'], ['mass']];
  c.state.improved = { chrome_raider: ['engine', 'gyros'], starwing_brawler: ['engine', 'gyros'] };
  p.game.campaign.showImprovements('mass');
  return { p, planet };
}
/** The first ship got it, so that nothing can take the second one. */
async function massGiven() {
  const s = await massOffered();
  s.p.game.campaign.improve('iron_swarm');
  return s;
}

test('a ship without room for an improvement says how much it takes', async () => {
  const { p } = await massOffered();
  p.assertSays('improve-ships', 'Room for 3 more', 'Room for 1, and it takes 2');
});

test('a click on the map closes the list of improvements', async () => {
  const { p } = await massOffered();
  p.game.campaign.pointAt({ row: 0, col: 0 });
  assert.equal(p.game.campaign.improving, null);
});

test('a fight that waits comes before an improvement', async () => {
  const { p, planet } = await massOffered();
  p.game.campaign.pointAt({ row: 0, col: 0 });
  p.game.campaign.pointAt(planet);
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  p.game.setMode('campaign');
  p.press('Enter');
  p.assertSays('campaign', 'Start the fight');
  assert.ok(!onScreen(p, 'map-improve'));
});

test('the list of improvements closes once no blueprint can take what is left', async () => {
  const { p } = await massGiven();
  assert.equal(p.game.campaign.improving, null);
});

test('after the list of improvements, Enter ends the turn once its work is done', async () => {
  const { p } = await massGiven();
  const { turn } = p.game.campaign.run!.state;
  p.game.campaign.pointAt({ row: 0, col: 0 });
  p.game.campaign.run!.state.acted = true;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, turn + 1);
});

test("why a blueprint can't take an improvement", async () => {
  const { p, c } = await campaign();
  c.state.offers = [['stripped']];
  c.state.improved = { iron_swarm: ['stripped'], chrome_raider: ['mass', 'engine'], starwing_brawler: ['mass'] };
  p.game.campaign.showImprovements('stripped');
  p.assertSays('improve-ships', 'Iron Swarm', 'Has it already', 'Chrome Raider', 'No room left');
  c.state.offers = [['mass']];
  p.game.campaign.showImprovements('mass');
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has it already');
});

/** The Chrome Raider's signature and a bigger engine are on offer, and the list is open. */
async function signatureOffered() {
  const { p, c } = await campaign();
  c.state.offers = [['signature:chrome_raider', 'engine']];
  p.game.campaign.showImprovements('');
  return { p };
}

test('a signature says whose it is, to a screen reader too', async () => {
  const { p } = await signatureOffered();
  p.assertSays('campaign', 'Proximity fuses for the Chrome Raider');
  p.assertSays('announcer', 'Proximity fuses, only for the Chrome Raider: Blast Shells');
});

/** Whether the button of this improvement has a drawing for its icon. */
const hasDrawing = (p: BareGame, improvement: string) => p.html(`id="improve-${improvement}"`).includes('<svg');

test('a signature has the picture of its ship for an icon, not a drawing as other improvements have', async () => {
  const { p } = await signatureOffered();
  assert.ok(!hasDrawing(p, 'signature:chrome_raider'));
  assert.ok(hasDrawing(p, 'engine'));
});

test('a signature is offered to no blueprint but its own', async () => {
  const { p } = await signatureOffered();
  p.game.campaign.showImprovements('signature:chrome_raider');
  p.assertSays('improve-ships', 'Chrome Raider');
  p.assertNeverSays('improve-ships', 'Iron Swarm');
});

test('the card of a ship shows its signature', async () => {
  const { p } = await signatureOffered();
  p.game.campaign.showImprovements('signature:chrome_raider');
  p.game.campaign.improve('chrome_raider');
  p.assertSays('fleet', 'Proximity fuses');
});

test("why a great ship can't have a graft is told by the battery that it has in the campaign", async () => {
  const tweaks = { 'config/ships/nova_ascendant.json': { secondary: { energyCost: 46 } } }; // (a Dawnstar's holds 40, and 52 in the campaign)
  const { p, c } = await onNewMap(3, { tweaks });
  c.state.blueprints.push('dawnstar_battleship');
  c.state.improved = { dawnstar_battleship: ['signature:dawnstar_battleship'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  p.assertSays('improve-ships', 'Dawnstar Battleship', 'Its Fast capacitors needs its own special');
});

/** The Nova Ascendant's special is on offer as a graft. The Talon Interceptor has its signature and the Starwing Brawler a graft. */
async function graftOffered() {
  const { p, c } = await campaign();
  c.state.blueprints.push('nova_ascendant', 'talon_interceptor');
  c.state.improved = { talon_interceptor: ['signature:talon_interceptor'], starwing_brawler: ['graft:chrome_raider'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  return { p, c };
}
/** As above, but the Chrome Raider's special is what is on offer. */
async function raiderGraftOffered() {
  const s = await graftOffered();
  s.c.state.offers = [['graft:chrome_raider', 'engine']];
  s.p.game.campaign.showImprovements('graft:chrome_raider');
  return s;
}
/** And the Iron Swarm got it. */
async function raiderGraftGiven() {
  const s = await raiderGraftOffered();
  s.p.game.campaign.improve('iron_swarm');
  return s;
}

test('a graft says whose special it is, what that does and the room that it takes', async () => {
  const { p } = await graftOffered();
  p.assertSays(
    'campaign',
    'Graft: Nova Bomb from the Nova Ascendant',
    'A bomb that goes off near an enemy',
    'the room of 2',
  );
});

/** Whether the element with this id has the stats of a ship to show. */
const showsStatsOf = (p: BareGame, id: string, ship: string) =>
  p.html(`id="${id}"`).includes(`data-tip-ship="${ship}"`);

test('the card of a graft shows what the ship that it comes from does', async () => {
  const { p } = await graftOffered();
  assert.ok(showsStatsOf(p, 'improve-graft:nova_ascendant', 'nova_ascendant'));
});

test('a screen reader hears whose special a graft is', async () => {
  const { p } = await graftOffered();
  p.assertSays('announcer', 'Nova Bomb, a graft from the Nova Ascendant');
});

test('a blueprint whose battery is too small for a graft is told so', async () => {
  const { p } = await graftOffered();
  p.assertSays('improve-ships', 'Iron Swarm', 'Its battery is too small for that');
});

test('a graft says what special it takes the place of', async () => {
  const { p } = await graftOffered();
  p.assertSays('improve-ships', 'Chrome Raider', 'In place of Jump Drive');
});

test('a graft is not offered to the ship that it comes from', async () => {
  const { p } = await graftOffered();
  p.assertNeverSays('improve-ships', 'Nova Ascendant');
});

test('a graft that replaces a special without a name says so', async () => {
  const { p } = await graftOffered();
  p.game.shipById('chrome_raider')!.secondary!.name = ''; // (a mod need not name a special)
  p.game.campaign.showImprovements('graft:nova_ascendant');
  p.assertSays('improve-ships', 'Chrome Raider', 'In place of its own special');
});

test("a blueprint that has a graft can't have another", async () => {
  const { p } = await raiderGraftOffered();
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has a graft already');
});

test('a blueprint whose signature needs its own special is told so', async () => {
  const { p } = await raiderGraftOffered();
  p.assertSays('improve-ships', 'Talon Interceptor', 'Its Rock drill needs its own special');
});

test('a graft still counts while the ship that it came from is not there', async () => {
  const { p, c } = await raiderGraftOffered();
  c.state.improved!.starwing_brawler = ['graft:gone'];
  c.rules.blueprints.room = 5;
  p.game.render();
  p.assertSays('improve-ships', 'Starwing Brawler', 'Has a graft already');
});

/** Whether something in the element with this id has this tip. */
const hasTip = (p: BareGame, id: string, tip: string) => p.html(`id="${id}"`).includes(`title="${tip}"`);

test('the card of a ship shows its graft, and where that is from', async () => {
  const { p } = await raiderGraftGiven();
  p.assertSays('fleet', 'Jump Drive');
  assert.ok(hasTip(p, 'fleet', 'Jump Drive, a graft from the Chrome Raider: In place of its own special'));
});

test("a ship with a graft is described as flying with the other's special", async () => {
  const { c } = await raiderGraftGiven();
  assert.ok(builtOf(c, 'iron_swarm').description!.includes('special of the Chrome Raider'));
});
