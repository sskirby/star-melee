// The fleet of a campaign on its map: building ships, their crews, their aces and what makes the ark better.
// In the real game (test/campaign-game.ts). Its rules: test/campaign.test.ts. Drawing, layout and clicks: e2e/campaign.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from './bare-game.ts';
import type { Campaign } from '../src/campaign.ts';
import { KEPT, arkAt, assertStarts, atTheLeech, campaign, leechBeaten, lose, mapAfterTheWin } from './campaign-game.ts';

/** The ships to build are listed. */
async function buildList() {
  const { p, c } = await campaign();
  p.game.campaign.showList('ships');
  return { p, c };
}
/** Draw the map again with this much metal and crew. */
function holding(p: BareGame, c: Campaign, metal: number, crew: number): void {
  Object.assign(c.state, { metal, crew });
  p.game.render();
}
/** As many ships as there are docks have been built, or tried for. */
async function docksFull() {
  const { p, c } = await buildList();
  c.state.metal = c.state.crew = 500;
  for (let i = 0; i < 5; i++) p.game.campaign.onMap((x) => x.build('iron_swarm'));
  return { p, c };
}

test('the list of ships to build tells the free docks and what each ship takes', async () => {
  const { p } = await buildList();
  p.assertSays('map-panel', '3 of 6 docks are free.', 'Iron Swarm 14 14 metal, 8 crew');
});

test('a ship that is built joins the fleet', async () => {
  const { p, c } = await buildList();
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  assert.equal(c.state.fleet.length, 4);
});

test('without metal no ship on the list can be built', async () => {
  const { p, c } = await buildList();
  c.state.metal = 0;
  p.game.render();
  assert.equal([...p.html('id="map-panel"').matchAll(/aria-disabled="true"/g)].length, c.state.blueprints.length);
});

test('where the ark is short of crew, the list tells how many there are', async () => {
  const { p, c } = await buildList();
  holding(p, c, 500, 5);
  p.assertSays('map-panel', 'Iron Swarm 14 14 metal, 5 of 8 crew');
});

test('with no crew at all, the list tells what each ship takes in full, and it can still be built', async () => {
  const { p, c } = await buildList();
  holding(p, c, 500, 0);
  p.assertSays('map-panel', 'Iron Swarm 14 14 metal, 8 crew');
  assert.ok(p.html('id="map-panel"').includes('aria-label="Build the Iron Swarm (hold)"'), 'a button for it');
});

test('once the docks are full, the list of ships to build says so', async () => {
  const { p } = await docksFull();
  p.assertSays('map-panel', 'All docks are taken');
});

test('the fleet shows all its docks taken', async () => {
  const { p, c } = await docksFull();
  p.game.campaign.pointAt(c.state.ark);
  p.assertSays('fleet', '6 of 6 docks', 'Iron Swarm8 / 8 You', 'Reserve');
});

/** The ships to build are listed, with metal and crew for many. `press` holds a ship's button for some frames, `built` counts the new ships and `heard` the sounds of them. */
async function readyToBuild() {
  const { p, c } = await campaign(), { game } = p, built = () => c.state.fleet.length - 3, heard = { sounds: 0 };
  Object.assign(c.state, { metal: 500, crew: 500 });
  game.dialogGrace = 0.2; // (left over from another screen)
  p.tick(20);
  game.campaign.showList('ships');
  game.sound.built = () => { heard.sounds++; };
  const press = (ship: string, frames: number) => { assert.ok(game.holdButton(`build ${ship}`)); p.tick(frames); game.releaseButton(`build ${ship}`); p.tick(30); };
  return { p, c, game, built, heard, press };
}
/** Clicked, and held too briefly, so that nothing is built yet. */
async function afterClicks() {
  const s = await readyToBuild();
  for (let i = 0; i < 3; i++) s.press('iron_swarm', 6);
  s.press('iron_swarm', 50);
  return s;
}
/** Three Iron Swarms built: by a long hold, by another, and by a second finger that took over from a hold of the Chrome Raider. */
async function threeBuilt() {
  const s = await afterClicks(), { p, game, press } = s;
  press('iron_swarm', 200);
  press('iron_swarm', 62);
  game.holdButton('build chrome_raider');
  game.holdButton('build iron_swarm'); // with a second finger
  game.releaseButton('build chrome_raider');
  p.tick(62);
  return s;
}

test('clicks and holds that are let go early build nothing', async () => {
  const { built } = await afterClicks();
  assert.equal(built(), 0);
});

test('only the button that is held fills up', async () => {
  const { p, game } = await readyToBuild();
  game.holdButton('build iron_swarm');
  p.tick(30);
  assert.equal([...p.html('id="map-panel"').matchAll(/linear-gradient/g)].length, 1);
});

test('each new hold builds one ship, however long it is held', async () => {
  const { built, press } = await afterClicks();
  press('iron_swarm', 200);
  assert.equal(built(), 1);
  press('iron_swarm', 62);
  assert.equal(built(), 2);
});

test('a second finger takes the hold over to its own button, and what it builds is kept', async () => {
  const { built } = await threeBuilt();
  assert.equal(built(), 3);
  assert.equal(JSON.parse(localStorage.getItem(KEPT)!).fleet.at(-1).id, 'iron_swarm');
});

test('each ship that is built by a hold is heard once', async () => {
  const { heard } = await threeBuilt();
  assert.equal(heard.sounds, 3);
});

test('closing the list stops a hold', async () => {
  const { p, game, built } = await readyToBuild();
  game.holdButton('build iron_swarm');
  p.tick(30);
  p.press('Escape');
  p.tick(60);
  assert.deepEqual([game.campaign.list, built()], [null, 0]);
});

test('the ships that are built are seen in the docks', async () => {
  const { p, game } = await readyToBuild();
  for (let i = 0; i < 3; i++) game.campaign.onMap((x) => x.build('iron_swarm'));
  game.campaign.showList(null);
  game.campaign.showList('ships');
  const docks = p.html('id="docks"');
  assert.deepEqual([...docks.matchAll(/title="([^"]*)"/g)].map(([, name]) => name).slice(3), ['Iron Swarm', 'Iron Swarm', 'Iron Swarm']);
});

test('without the metal for a ship its button can\'t be held', async () => {
  const { c, game } = await readyToBuild();
  c.state.metal = 0;
  assert.equal(game.holdButton('build iron_swarm'), false);
});
/** As above, and the second ship of the fleet was then given the lead. `came` is what the map said before that. */
async function leadChanged() {
  const s = await mapAfterTheWin(), { p } = s;
  const [, brawler] = p.game.campaign.run!.state.fleet, came = p.text('map-news'); // (read again from what is kept)
  p.game.campaign.onFleet((x) => x.lead(brawler));
  return { ...s, came };
}

test('what came of a battle stays as the fleet is changed, and with it the place of the buttons', async () => {
  const { p, came } = await leadChanged();
  assert.equal(p.text('map-news'), came);
});

test('the fleet shows who leads, and how far each ship is from its first perk', async () => {
  const { p } = await leadChanged();
  p.assertSays('fleet', '2 of 6 docks', 'Starwing Brawler', 'You1 of 3 wins', 'Iron Swarm5 / 8 WingCrew +3Lead');
});

/** `lost` takes this many of the crew from each ship, and draws. `all` is the button that crews all of them, if there is one. */
async function crewing() {
  const { p, c } = await campaign(), { fleet } = c.state, all = () => p.buttons('fleet').filter((b) => b.startsWith('Crew all'));
  const lost = (...crew: number[]) => { fleet.forEach((f, i) => { f.crew = c.builtOf(f.id).crew - (crew[i] ?? 0); }); p.game.render(); };
  return { p, c, all, lost };
}
/** Three ships have lost 6 of their crew between them. */
async function fleetShort() {
  const s = await crewing();
  s.lost(1, 3, 2);
  return s;
}

test('a fleet that misses nobody has no button to crew it all', async () => {
  const { all } = await crewing();
  assert.deepEqual(all(), []);
});

test('where only one ship has lost some crew, its own button does', async () => {
  const { all, lost } = await crewing();
  lost(0, 3);
  assert.deepEqual(all(), []);
});

test('one button crews the whole fleet where more than one ship has lost some', async () => {
  const { all } = await fleetShort();
  assert.deepEqual(all(), ['Crew all +6']);
});

test('the button that crews the fleet sends no more people than the ark has', async () => {
  const { p, c, all } = await fleetShort();
  c.state.crew = 5;
  p.game.render();
  assert.deepEqual(all(), ['Crew all +5']);
});

test('with nobody aboard the ark, the button that crews the fleet is off', async () => {
  const { p, c } = await fleetShort();
  c.state.crew = 0;
  p.game.render();
  assert.ok(p.html('id="map-crew-all"').includes('disabled=""'));
});

test('while a battle waits, there is no button to crew the fleet', async () => {
  const { p, c, all } = await fleetShort();
  arkAt(p, c, 'planet');
  c.act(0);
  p.game.render();
  assert.deepEqual(all(), []);
});

test('the panel tells how many scans the ark has of a ship that guards a place', async () => {
  const { p } = await atTheLeech();
  p.assertSays('campaign', 'Scans: 0 of 2');
});

test('a battle won against a ship that the ark can\'t build says how many scans of it there are', async () => {
  const { p } = await leechBeaten();
  p.assertSays('over', 'Scans: Mire Leech 1 of 2. There is an improvement to choose for one of your blueprints.');
});

test('the list of ships to build tells how far the scans of a ship are', async () => {
  const { p } = await leechBeaten();
  p.press('Enter');
  p.press('Escape');
  p.game.campaign.showList('ships');
  p.assertSays('scans', 'beat 2 of a kind to build itScans: 1 of 2');
});

test('Enter and Esc leave the map alone while the ships to build are listed', async () => {
  const { p, c } = await campaign();
  p.game.campaign.showList('ships');
  arkAt(p, c, 'planet');
  p.press('Enter');
  p.press('Space');
  assert.equal(c.state.battle, null);
  assert.deepEqual([c.state.turn, p.game.campaign.list], [1, 'ships']);
  p.press('Escape');
  assert.deepEqual([p.game.overlay, p.game.campaign.list], ['campaign', null]);
});

/** The list of what makes the ark better, with 20 metal aboard. */
async function arkList() {
  const { p, c } = await campaign();
  c.state.metal = 20;
  p.game.campaign.showList('ark');
  return { p, c };
}
/** With the plans of a smelter found, the bigger docks are bought for 15. There is no metal left for the faster drive. */
async function docksBought() {
  const s = await arkList();
  s.c.state.plans = ['smelter'];
  s.p.game.campaign.buyPart('docks');
  s.p.game.campaign.buyPart('drive');
  return s;
}

test('a screen reader hears what each improvement of the ark costs and does', async () => {
  const { p } = await arkList();
  p.assertSays('announcer', 'Each works at once, and for good. You have 20 metal.', ' Bigger docks, 15 metal: Room for two more ships in the fleet.');
});

test('the list of what makes the ark better tells the metal there is, and where rare parts come from', async () => {
  const { p } = await arkList();
  assertStarts(p, 'map-panel', 'Improve the arkDone');
  p.assertSays('map-panel', 'You have 20 metal. Rare parts are out there to be found.Second launch bay', 'Longer sensors');
});

test('a rare part is not listed before the ark has its plans', async () => {
  const { p } = await arkList();
  p.assertNeverSays('map-panel', 'Smelter');
});

test('buying says what the ark has now and what metal is left, to a screen reader too', async () => {
  const { p } = await docksBought();
  assertStarts(p, 'announcer', 'The ark has this now: Bigger docks. ');
  p.assertSays('announcer', 'You have 5 metal');
  p.assertNeverSays('announcer', 'Bigger docks, 15');
});

test('the list stays open after buying, with the part aboard and the rare part that has plans', async () => {
  const { p } = await docksBought();
  assert.equal(p.game.campaign.list, 'ark');
  p.assertSays('map-panel', 'You have 5 metal', 'Bigger docksRoom for two more ships in the fleetAboard', 'Smelter Rare');
});

test('Enter ends no turn while the ark\'s list is open, and Esc closes it', async () => {
  const { p, c } = await docksBought();
  p.press('Enter');
  assert.equal(c.state.turn, 1);
  p.press('Escape');
  assert.equal(p.game.campaign.list, null);
});

test('bigger docks show in the fleet', async () => {
  const { p } = await docksBought();
  p.press('Escape');
  p.assertSays('fleet', '3 of 8 docks');
});

/** A battle has just been won that makes every ship of the fleet an ace. */
async function acesMade() {
  const { p, c } = await campaign();
  for (const s of c.state.fleet) s.wins = 2;
  arkAt(p, c, 'planet');
  p.game.campaign.onMap((x) => x.act(0));
  const { sides } = p.game.world!;
  lose(p, ...sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(300);
  return { p };
}
/** Back on the map. `ship` is the first ace, whose perk is asked first. */
async function acesOnTheMap() {
  const { p } = await acesMade();
  p.press('Enter');
  const c = p.game.campaign.run!, [ship] = c.state.fleet;
  return { p, c, ship };
}
/** The first ace's perk was put off, then picked. */
async function perkPicked() {
  const s = await acesOnTheMap(), { p, c } = s;
  p.press('Escape');
  p.game.campaign.showList('ace');
  const [perk] = c.newAce!.perks;
  p.game.campaign.choosePerk(perk.id);
  return { ...s, perk };
}
/** And those of the two other aces. */
async function allPerksPicked() {
  const s = await perkPicked(), { p, c } = s;
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  return s;
}

test('a battle that makes an ace says so', async () => {
  const { p } = await acesMade(), [ship] = p.game.campaign.run!.state.fleet;
  p.assertSays('battle-news', `is an ace now: ${ship.name}.`);
});

test('back on the map, the perks of a new ace are up', async () => {
  const { p } = await acesOnTheMap();
  assert.deepEqual([p.game.state, p.game.campaign.list], ['between', 'ace']);
});

test('the panel says whose perk is to be picked, to a screen reader too', async () => {
  const { p, ship } = await acesOnTheMap();
  assertStarts(p, 'map-panel', `★ ${ship.name}`);
  p.assertSays('map-panel', `★ ${ship.name}`, 'Later', `Your Iron Swarm. ${ship.name} is an ace. Pick a perk`);
  p.assertSays('announcer', 'is an ace. Pick a perk that is all its own.');
});

test('a perk that is put off is still on offer on the map', async () => {
  const { p, ship } = await acesOnTheMap();
  p.press('Escape');
  assert.ok(p.buttons('map-panel').includes(`Choose a perk for ${ship.name}`));
});

test('the perks are said to be for the next ace once one is picked, so a double click picks none for that one', async () => {
  const { p, c } = await perkPicked(), whose = [...p.html('id="map-panel"').matchAll(/data-for="([^"]*)"/g)].map(([, name]) => name);
  assert.deepEqual(whose, c.newAce!.perks.map(() => c.newAce!.ship.name));
});

test('the ace gets the perk that is picked, a screen reader hears it, and the next ace is up', async () => {
  const { p, ship, perk } = await perkPicked();
  assert.equal(ship.perk, perk.id);
  assertStarts(p, 'announcer', `${ship.name} has ${perk.name} now.`);
  assert.equal(p.game.campaign.list, 'ace');
});

test('after the last ace\'s perk the list closes', async () => {
  const { p } = await allPerksPicked();
  assert.equal(p.game.campaign.list, null);
});

test('the card of an ace with a perk has its name, and no count towards a first one', async () => {
  const { p, ship } = await allPerksPicked();
  p.assertSays('fleet', `★ Ace, Iron Swarm: ${ship.name}`);
  p.assertNeverSays('fleet', 'of 3 wins');
});

/** No place or quest is left that would bring a rare part. */
async function noRareParts() {
  const { p, c } = await campaign();
  c.state.places = c.state.places.filter((x) => !['shipyard', 'market'].includes(c.kindOf(x).look));
  c.state.called = ['tournament'];
  return { p, c };
}

test('nothing is said of rare parts where none can be found', async () => {
  const { p } = await noRareParts();
  p.game.campaign.showList('ark');
  p.assertNeverSays('map-panel', 'Rare parts');
});

test('a screen reader hears the list of ships to build', async () => {
  const { p, c } = await noRareParts();
  p.game.campaign.showList('ark');
  p.game.campaign.showList('ships');
  assertStarts(p, 'announcer', `Build ships. 3 of 6 docks are free. You have ${c.state.metal} metal`);
});

test('a ship that comes in for one that is lost has won the battle too', async () => {
  const { p, c } = await campaign();
  c.state.fleet.push({ id: 'iron_swarm', crew: 8 }, { id: 'iron_swarm', crew: 8 });
  arkAt(p, c, 'planet');
  p.game.campaign.onMap((x) => x.act(0));
  p.strike(1);
  const w = p.game.world!, { sides } = w, ours = () => w.ships.filter((s) => s.side === 0);
  for (const s of w.ships) s.invuln = 99;
  p.tickUntil(() => ours().some((s) => s.nth === 3), 1200);
  for (const s of ours()) s.invuln = 99;
  p.destroy(...sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(300);
  assert.deepEqual(p.game.campaign.run!.state.fleet.map((s) => s.wins), [1, 1, 1, undefined]);
});

/** One ace in the fleet, and another who waits for a ship, with metal and crew to build it. */
async function planBWaiting() {
  const { p, c } = await campaign(), [first] = c.state.fleet;
  Object.assign(first, { name: 'Last Word', wins: 4, perk: 'battery' });
  c.state.fleet = [first];
  Object.assign(c.state, { waiting: [{ name: 'Plan B', wins: 10, perk: 'battery', more: ['reactor'] }], metal: 500, crew: 50 });
  p.game.render();
  return { p, c };
}
/** A ship has been built from the list, and Plan B flies it. */
async function planBFlies() {
  const s = await planBWaiting();
  s.p.game.campaign.showList('ships');
  s.p.game.campaign.held(`build ${s.c.state.blueprints[0]}`);
  return s;
}
/** The list is closed again. */
async function listClosed() {
  const s = await planBFlies();
  s.p.press('Escape');
  return s;
}
/** Plan B is owed a second perk, and the list that asks for it is up. */
async function secondPerk() {
  const s = await listClosed(), { p, c } = s;
  const [, ship] = c.state.fleet;
  ship.perks = ['engine'];
  p.game.campaign.showList('ace');
  return s;
}

test('the fleet shows who waits for a ship', async () => {
  const { p } = await planBWaiting();
  p.assertSays('fleet', '★ Plan B waits for a ship.');
});

test('the fleet shows how far an ace is from the next perk', async () => {
  const { p } = await planBWaiting();
  p.assertSays('fleet', '4/6');
});

test('a new ship goes to who waits for one, and the list says so as it stays open', async () => {
  const { p, c } = await planBWaiting();
  p.game.campaign.showList('ships');
  p.assertSays('map-panel', 'docks are free');
  p.game.campaign.held(`build ${c.state.blueprints[0]}`);
  assertStarts(p, 'map-panel', `Build shipsDonePlan B flies the Iron Swarm now. You have ${c.state.metal} metal`);
});

test('a screen reader hears who flies a new ship', async () => {
  const { p } = await planBFlies();
  p.assertSays('announcer', 'Plan B flies the');
});

test('the map says who flies a new ship, once the list is closed', async () => {
  const { p } = await listClosed();
  assert.equal(p.text('map-news'), 'Plan B flies the Iron Swarm now.');
});

test('the list of ships tells no old news the next time', async () => {
  const { p } = await listClosed();
  p.game.campaign.showList('ships');
  p.assertSays('map-panel', 'docks are free');
});

test('who waited has the new ship, and waits no more', async () => {
  const { p, c } = await listClosed();
  p.assertNeverSays('fleet', 'waits for a ship');
  const [, ship] = c.state.fleet;
  assert.equal(ship.name, 'Plan B');
});

test('an ace with enough battles picks another perk', async () => {
  const { p } = await secondPerk();
  p.assertSays('map-panel', 'Plan B has won 10 battles. Pick another perk for it.');
});

test('a pod that may bring an ace home is spoken of once the ark has pods', async () => {
  const { p, c } = await secondPerk();
  p.assertNeverSays('map-panel', 'get home in its pod');
  c.state.refits = ['pods'];
  p.game.render();
  p.assertSays('map-panel', 'If the ship is lost, it may get home in its pod.');
});

/** Whether a button of the fleet is called this, for a screen reader. */
const isCalled = (p: BareGame, name: string): boolean => p.html('id="fleet"').includes(`aria-label="${name}"`);

test('the crew button of a ship says which ship, for a screen reader', async () => {
  const { p, c, lost } = await crewing();
  lost(0, 3);
  assert.ok(isCalled(p, `Crew +3, ${c.builtAs(c.state.fleet[1]).name}`));
});

/** A second ship of the second one's kind, and the second has lost some crew. */
async function twoOfAKind() {
  const s = await crewing();
  s.c.state.fleet.push({ ...s.c.state.fleet[1] });
  s.lost(0, 3);
  return { ...s, kind: s.c.builtAs(s.c.state.fleet[1]).name };
}

for (const [button, name] of [['crew', 'Crew +3, '], ['Lead', 'Lead with the ']]) {
  test(`two ships of one kind are told apart by their docks on the ${button} button`, async () => {
    const { p, kind } = await twoOfAKind();
    assert.ok(isCalled(p, `${name}${kind} in dock 2`));
  });
}

test('two ships of one kind are told apart by their docks on the buttons that give a ship to a player', async () => {
  const { p, kind } = await twoOfAKind();
  p.game.campaign.setWhoFlies('two');
  assert.ok(isCalled(p, `Player 1 flies the ${kind} in dock 2`));
});
