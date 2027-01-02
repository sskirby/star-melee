// Leaving a fight of the campaign in the real game: the key, the gate and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { wayOutOf } from '../../src/sim/gates/way-out.ts';
import { fightAt, makeRebel, onNewMap, ourSeats, theirSeats } from '../support/campaign-game.ts';
import { destroy, unhurt } from '../../unit/src/sim/arena.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import { into } from '../../unit/src/sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** The real game in a fight of a campaign, just begun. */
async function flown(crewFlies = false, tweak: object = {}) {
  const { p, c } = await onNewMap(7, { tweaks: { 'config/campaign.json': tweak } }),
    { world } = fightAt(p, wellEquipped(c), 'mine', { guards: [A.id, B.id], crewFlies });
  unhurt(world.ships);
  p.tick();
  return { p, c, world };
}

/** The retreat key was held for long enough. */
async function retreating() {
  const all = await flown();
  all.p.holdFor('KeyQ', 70);
  return all;
}
/** Then the gate opened, one of the two ships was lost, and the other flew into the gate. `count`: ships before. */
async function gotAway() {
  const all = await retreating(),
    { p, c, world } = all,
    count = c.state.fleet.length;
  p.tick(60 * openSeconds);
  assert.equal(p.game.state, 'playing');
  // (One of them doesn't make it.)
  const mine = world.ships.filter((s) => s.side === OURS && s.alive);
  destroy(world, mine[1]);
  into(world, ...mine.filter((s) => s.alive));
  p.tick(60 * 4);
  return { ...all, count };
}

test('the retreat button says to hold its key', async () => {
  const { p } = await flown();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold Q)');
});

/** The retreat key is pressed, and let go too soon. */
function tapRetreat(p: BareGame): void {
  p.holdFor('KeyQ', 30);
  p.tick(60);
}

test('a tap of the retreat key does nothing', async () => {
  const { p, world } = await flown();
  tapRetreat(p);
  assert.deepEqual([world.leaving, p.shows('hold-clock')], [null, false]);
});

test('after a tap, holding the retreat key still calls the way out', async () => {
  const { p, world } = await flown();
  tapRetreat(p);
  p.holdFor('KeyQ', 70);
  assert.equal(world.leaving, OURS);
});

test('holding the retreat key calls the way out, and the screen counts down to the gate', async () => {
  const { p, world } = await retreating();
  assert.equal(world.leaving, OURS);
  assert.match(p.text('hold-clock'), /^Gate opens in \d s$/);
});

test('once the way out is called, the retreat button goes, and the ark still helps', async () => {
  const { p } = await retreating();
  assert.ok(!p.shows('btn-retreat') && p.shows('btn-ark'));
});

test('whoever flies into the gate has got away, and the result says so', async () => {
  const { p, count } = await gotAway();
  assert.equal(p.game.state, 'over');
  p.assertSays('over', 'You got away', `${count - 1} ships left. The ark falls back.`);
});

test('the result of a retreat is gold, neither won nor lost', async () => {
  const { p } = await gotAway();
  assert.equal(p.titleColor('over'), 'gold');
});

test("after a retreat the fleet has lost what didn't get away, and the ark has left the place", async () => {
  const { c, count } = await gotAway();
  assert.equal(c.state.fleet.length, count - 1);
  assert.ok(!c.placeAt(c.state.ark)?.guards.flat().length);
});

/** The way out was called for, and its gate is open at once: by the time it would open, the others would be there too. */
async function gateOpen() {
  const s = await flown();
  s.p.game.campaign.retreat();
  wayOutOf(s.world, OURS)!.t = 0;
  return s;
}
/** Shoot down the ships in these seats. */
const shootDown = (world: Fight, seats: number[]) => destroy(world, ...seats.map((i) => world.ships[i]));

test('those that stay can win it, and then it is no retreat', async () => {
  const { p, world } = await gateOpen(),
    [a] = world.ships;
  into(world, a);
  p.tick(5);
  assert.ok(a.flewOff);
  shootDown(world, theirSeats(p));
  p.tick(60 * 4);
  assert.match(p.text('over'), /Fight won/);
});

/** All three transports of a convoy of theirs have got through. */
function convoyGotThrough(world: Fight): void {
  const convoy = {
    id: 9001,
    kind: 'convoy',
    side: THEIRS,
    spec: campaign.convoys,
    x: 0,
    y: 1300,
    angle: 0,
    length: 3400,
  };
  Object.assign(world, { convoys: [{ ...convoy, count: 3, sent: 3, caught: 0, away: 3, t: 0 }] });
}

test('the headline is about the convoy that got through, though a ship got out', async () => {
  const { p, world } = await gateOpen();
  into(world, world.ships[0]);
  p.tick(2);
  convoyGotThrough(world);
  p.tick(60 * 4);
  assert.match(p.text('over'), /The convoy got away/);
});

// (Rebels who joined in are no ships of the fleet.)
test('a rebel who gets out when the fleet is lost makes it no retreat', async () => {
  const { p, world } = await flown(),
    [rebel] = world.ships;
  makeRebel(world, 0);
  p.game.campaign.retreat();
  wayOutOf(world, OURS)!.t = 0;
  shootDown(world, ourSeats(p).slice(1));
  into(world, rebel);
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.doesNotMatch(p.text('over'), /You got away/);
});

test("the key works with the ark's list open, which goes as it is in the place of the button", async () => {
  const { p, world } = await flown();
  p.press('KeyE');
  assert.ok(!p.shows('btn-retreat'));
  p.down('KeyQ');
  p.tick(20);
  assert.ok(p.shows('btn-retreat'));
  p.tick(60);
  assert.equal(world.leaving, OURS);
  p.up('KeyQ');
  p.press('KeyE');
  assert.doesNotMatch(p.text('ark-bar'), /No reserve left/);
});

test('called for in vain: with every ship lost on the way, the fight is lost like any other', async () => {
  const { p, world } = await flown();
  p.game.campaign.retreat();
  shootDown(world, ourSeats(p));
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.doesNotMatch(p.text('over'), /got away/);
});

test('a pause lets go of the retreat key', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(30);
  p.press('Escape');
  p.tick(60 * 3);
  assert.equal(world.leaving, null);
});

test('there is no retreat before the fight has begun', async () => {
  const { p } = await flown();
  p.game.startsIn = 2;
  p.game.render();
  assert.ok(!p.shows('btn-retreat'));
});

test('other fights have no retreat', async () => {
  const { p } = await flown();
  p.game.quitMatch();
  p.game.setMode('duel');
  p.game.startMatch();
  p.tick();
  p.down('KeyQ');
  p.tick(60 * 3);
  assert.deepEqual([p.shows('btn-retreat'), p.game.world!.leaving], [false, null]);
});

test('a crew that flies can be called back, by the button too, and flies there by itself', async () => {
  const { p, world } = await flown(true);
  assert.ok(p.shows('btn-retreat') && !p.shows('btn-ark'));
  assert.ok(p.game.holdButton('retreat'));
  p.tick(70);
  assert.equal(world.leaving, OURS);
  p.tick(60 * 40);
  assert.match(p.text('over'), /You got away/);
});

/** What loading the config complains of, with these controls changed. */
function complaintsWith(controls: object): string[] {
  const said: string[] = [];
  loadConfig(
    (path) => (path.endsWith('controls.json') ? { ...(readJson(path) as object), ...controls } : readJson(path)),
    (problems) => said.push(...problems.map((x) => x.message)),
  );
  return said;
}

test('Settings can have the same key, as that works on every screen but a fight', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { settings: 'KeyQ' } } });
  assert.equal(p.game.settingsKey, 'KeyQ');
  assert.deepEqual(complaintsWith({ settings: 'KeyQ' }), [], 'and nobody is told off');
});

test("the key of the settings can be the ark's too, and nobody is told off", () => {
  assert.deepEqual(complaintsWith({ settings: 'KeyE' }), []);
});

test('its key gives way to a player who flies with it, and the button then names none', async () => {
  const { p } = await flown(),
    [one, ...others] = p.game.config.controls.players;
  Object.assign(p.game.config.controls, { players: [{ ...one, secondary: 'KeyQ' }, ...others] });
  assert.equal(p.game.campaign.retreatKey, undefined);
  p.game.render();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold)');
});

test('its key gives way to the mute key', async () => {
  const { p } = await flown();
  p.game.config.controls.mute = 'KeyQ';
  assert.equal(p.game.campaign.retreatKey, undefined);
});
