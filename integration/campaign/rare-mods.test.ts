// The ark's rare mods in the real game: how the ark's list shows them, a ship that is turned in a battle, taking a battle back and jumping on the map.
// What they do: unit/src/campaign/ark-mods.rare.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTurnable } from '../../src/fight-setup/ark-help.ts';
import { NO_RECORD, StartsStore } from '../../src/campaign/campaign-starts.ts';
import { sameHex } from '../../src/maths/hex.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import {
  arkAt,
  campaign,
  fightTheFlagship,
  gotOut,
  haveMoved,
  inPlanetBattle,
  keptState,
  lose,
  ourSeats,
  pressWhenReady,
  storeCampaign,
  theirSeats,
  tickUnhurt,
} from '../support/campaign-game.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { equip } from '../../unit/src/campaign/equipped.ts';

/** The battle for a planet is on, for an ark with these mods. */
async function battleWith(mods: Record<string, number>) {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  equip(c, mods);
  p.press('Space');
  return { p, c, planet, world: p.game.world! };
}
/** That battle was lost, by an ark with a time core, and its result is up. */
async function battleLost(mods: Record<string, number> = { bays: 2, time: 1 }) {
  const s = await battleWith(mods);
  lose(s.p, ...ourSeats(s.p));
  return s;
}

test('a rare mod to pick says that it is rare', async () => {
  const { p, c } = await campaign();
  c.state.modOffers = [['phoenix', 'bays']];
  p.game.campaign.showList('ark');
  p.assertSays('mod-pick-phoenix', 'Phoenix core', 'Rare');
  p.assertNeverSays('mod-pick-bays', 'Rare');
});

/** Whether the ark's list has a button to raise this mod. */
const hasRaiseButton = (p: BareGame, mod: string) => p.html('id="mods"').includes(`mod-raise-${mod}`);

test('a rare mod that is aboard has no button to raise it', async () => {
  const { p, c } = await campaign();
  equip(c, { phoenix: 1, docks: 1 });
  p.game.campaign.showList('ark');
  assert.ok(!hasRaiseButton(p, 'phoenix'));
  assert.ok(hasRaiseButton(p, 'docks'));
});

test('a rare mod that is aboard says so', async () => {
  const { p, c } = await campaign();
  equip(c, { phoenix: 1 });
  p.game.campaign.showList('ark');
  p.assertSays('mods', 'Phoenix core', 'Rare');
});

test("the ark's list says that its time core is ready", async () => {
  const { p, c } = await campaign();
  equip(c, { time: 1 });
  p.game.campaign.showList('ark');
  p.assertSays('mods', 'Time core', 'Ready.');
});

test('the turncoat codes have a button and the number after those of the others', async () => {
  const { p } = await battleWith({ bays: 2, codes: 1, guns: 1 });
  p.game.startsIn = 0;
  p.press('KeyE');
  assert.equal(p.text('btn-help-turncoat'), 'Turncoat (4)');
});

/** The battle has begun, nothing hurts anyone, and the player asks the ark for its turncoat codes. */
function callTheCodes(p: BareGame, world: Fight): void {
  p.game.startsIn = 0;
  unhurt(world.ships);
  p.press('KeyE');
  p.press('Digit4');
}

test('4 has an enemy ship fight for the player, under a name that says so', async () => {
  const { p, world } = await battleWith({ bays: 2, codes: 1 }),
    seat = world.seats.findIndex((s) => s.turncoat);
  callTheCodes(p, world);
  assert.ok(world.ships[seat].alive);
  assert.equal(world.ships[seat].side, 0);
  assert.equal(p.game.fightNames[seat], 'Turncoat');
});

/** The player had as many ships as could fly against these (one without launch bays), and has called the codes: the first of them came over, to `seat`. Nothing hurts anyone. */
async function cameOver(
  mods: Record<string, number> = { codes: 1 },
  guards = ['iron_swarm', 'chrome_raider', 'talon_interceptor'],
) {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  planet.guards[0] = guards;
  equip(c, mods);
  c.state.fleet.splice(c.launches);
  p.press('Space');
  const world = p.game.world!,
    seat = world.seats.findIndex((s) => s.turncoat);
  callTheCodes(p, world);
  assert.ok(world.ships[seat].alive);
  return { p, c, world, seat };
}

test('a player whose ship is lost takes over one of the fleet, not the one that came over', async () => {
  const { p, world, seat } = await cameOver({ codes: 1, bays: 1 });
  world.ships[seat].crew = 99; // (they would take over the one with the most crew)
  p.strike(0);
  p.tickUntil(() => p.game.playersHere()[0] !== 0, 600);
  assert.deepEqual(p.game.playersHere(), [1]);
});

test('a battle in which only the one that came over is left is lost', async () => {
  const { p } = await cameOver();
  p.destroy(0);
  p.assertSays('over', 'Battle lost');
});

test('nobody got away if only the one that came over did', async () => {
  const { p, world, seat } = await cameOver();
  gotOut(world.ships[seat]);
  p.destroy(0);
  p.assertSays('over', 'Battle lost');
});

/** The seats of the flagship's escorts that are in the fight. */
const escortSeats = (world: Fight) => world.ships.flatMap((s, i) => (s.side && s.alive && !s.flagship ? [i] : []));

test("the ark can't be called for its codes once only the flagship is left", async () => {
  const { p, c } = await campaign();
  equip(c, { codes: 1 });
  const world = fightTheFlagship(p, c);
  p.game.startsIn = 0;
  p.tick(1);
  assert.ok(p.game.campaign.mayAskArk);
  tickUnhurt(
    p,
    () => {
      p.strike(...escortSeats(world));
      return !hasTurnable(world);
    },
    3000,
  );
  assert.ok(world.ships.some((s) => s.flagship && s.alive) && world.endTimer === null);
  assert.ok(!p.game.campaign.mayAskArk);
});

test('there is no retreat while only the one that came over is there', async () => {
  const { p } = await cameOver({ codes: 1, phoenix: 1 });
  assert.ok(p.game.campaign.mayRetreat);
  p.strike(0);
  p.tick(2);
  assert.ok(!p.game.campaign.mayRetreat);
});

/** With a phoenix core, the first of the player's two ships was lost, and is on its way back. */
async function onItsWay() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  planet.guards[0] = ['chrome_raider'];
  c.state.fleet.splice(2);
  equip(c, { phoenix: 1 });
  p.press('Space');
  p.game.startsIn = 0;
  Object.assign(p.game.world!, { wayOut: undefined }); // (the button to retreat would have the screen drawn again as it goes)
  unhurt(p.game.world!.ships);
  p.tick(2);
  p.strike(0);
  p.tick(2);
  return p;
}

/** How many of the dots of ships left are full, in the colour of their side. */
const dotsInColour = (html: string) => html.match(/ bg-\(--pc\)/g)?.length;

test('a ship on its way back is among those still to come', async () => {
  const p = await onItsWay();
  const [dots] = p.all('data-left');
  assert.ok(dots.includes('data-left="2"'), dots);
  assert.equal(dotsInColour(dots), 2, dots);
});

/** The ships that the result lists as lost. */
const struckOut = (p: BareGame) =>
  [...p.html('id="over"').matchAll(/<li [^>]*line-through[^>]*>(.*?)<\/li>/g)].map(([, ship]) => ship);

test('a ship that was on its way back when the battle was won is not struck out', async () => {
  const p = await onItsWay();
  p.destroy(1);
  p.assertSays('over', 'Battle won', '2 ships left.');
  assert.deepEqual(struckOut(p), ['Chrome Raider']);
});

test('the result of a lost battle has a button to take it back', async () => {
  const { p } = await battleLost();
  assert.ok(p.shows('btn-take-back'));
});

/** The ark, with a time core and one ship, was lost with the battle for the flagship. */
async function arkLost() {
  const { p, c } = await campaign();
  equip(c, { time: 1 });
  c.state.alarm = c.rules.alarm.max;
  c.state.fleet.splice(1);
  fightTheFlagship(p, c);
  lose(p, 0);
  assert.equal(c.state.over, 'lost');
  return p;
}
/** The menu of a page that is loaded with what this one kept. */
async function reloaded(p: BareGame): Promise<BareGame> {
  const page = await openGame({ saved: p.page.localStorage.all() });
  page.game.setMode('campaign');
  return page;
}

test('a campaign that was lost with its battle can be taken back from the menu, also after a reload', async () => {
  const p = await reloaded(await arkLost());
  p.assertSays(
    'campaign-panel',
    'A new campaign',
    'The ark was lost, but its time core still works.',
    'Take back the lost battle',
  );
  p.game.campaign.takeBack();
  assert.deepEqual([p.game.state, p.game.campaign.run!.state.battle], ['playing', 'flagship']);
});

test('a lost campaign is not taken back from the menu over one that began in another tab', async () => {
  const p = await reloaded(await arkLost());
  storeCampaign({ ...keptState(), over: null, turn: 30 });
  p.game.campaign.takeBack();
  assert.deepEqual([p.game.state, p.game.campaign.kept!.state.turn], ['menu', 30]);
});

test('what is kept after a battle was taken back is the battle that is on', async () => {
  const { p } = await battleLost();
  p.game.campaign.takeBack();
  assert.ok((await reloaded(p)).game.campaign.kept!.state.battle);
});

test('what the player does after a lost battle unlocks nothing while it can be taken back', async () => {
  const { p, c } = await battleLost(),
    { campaign: mode } = p.game;
  mode.record = NO_RECORD;
  new StartsStore().save(NO_RECORD);
  c.state.metal = 9999;
  const bestMods = () => new StartsStore().load().best.mods ?? 0;
  pressWhenReady(p);
  mode.raiseMod('bays');
  assert.equal(bestMods(), 0);
  mode.onMap((x) => x.endTurn());
  assert.ok(bestMods() > 0);
});

test('without a time core it has none', async () => {
  const { p } = await battleLost({ bays: 2 });
  assert.ok(!p.shows('btn-take-back'));
});

test('taking a battle back begins it again', async () => {
  const { p, c, world } = await battleLost();
  p.game.campaign.takeBack();
  assert.equal(p.game.state, 'playing');
  assert.notEqual(p.game.world, world);
  assert.ok(c.battle);
});

test('a battle that was lost can still be taken back from the map', async () => {
  const { p } = await battleLost();
  pressWhenReady(p);
  p.assertSays('map-panel', 'Take back the lost battle');
});

test('the ark jumps to the hex that the player looks at', async () => {
  const { p, c } = await campaign();
  equip(c, { wormhole: 1 });
  arkAt(p, c, 'planet');
  haveMoved(p, c);
  const to = c.state.places.find((x) => !x.held && !c.knownFoesAt(x) && c.canJump(x)) ?? { row: 0, col: 0 };
  p.game.campaign.pointAt(to);
  p.press('Space');
  assert.ok(sameHex(c.state.ark, to));
});

test('a jump to ships that the player knows of begins the battle at once', async () => {
  const { p, c } = await campaign();
  equip(c, { wormhole: 1 });
  arkAt(p, c, 'planet');
  haveMoved(p, c);
  p.game.campaign.pointAt(c.state.places.find((x) => !x.held && c.knownFoesAt(x) && c.canJump(x))!);
  assert.ok(p.buttons('map-panel')[0].startsWith('Jump in and fight'), p.buttons('map-panel')[0]);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

test('a won battle is not taken back', async () => {
  const { p, c } = await inPlanetBattle();
  equip(c, { bays: 2, time: 1 });
  lose(p, ...theirSeats(p));
  assert.ok(!p.shows('btn-take-back'));
});
