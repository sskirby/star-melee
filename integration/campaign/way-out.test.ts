// Leaving a battle of the campaign in the real game: the key, the gate and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { wayOutOf } from '../../src/sim/way-out.ts';
import { setOut } from '../support/campaign-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import { into } from '../../unit/src/sim/way-out.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** The real game in a battle of a campaign, just begun. */
async function flown(crewFlies = false, tweak: object = {}) {
  const p = await openGame({ tweaks: { 'config/campaign.json': tweak } });
  p.game.setMode('campaign');
  setOut(p.game);
  const c = wellEquipped(p.game.campaign.run!),
    y = c.state.places.find((x) => x.kind === 'mine')!;
  c.state.terrain = []; // (no ambush)
  c.state.ark = { row: y.row, col: y.col };
  y.guards = [[A.id, B.id]];
  p.game.campaign.onMap((x) => x.act(0), crewFlies);
  p.game.startsIn = 0;
  const world = p.game.world!;
  for (const s of world.ships) s.invuln = 999;
  p.tick();
  return { p, c, world };
}

/** The retreat key was held for long enough. */
async function retreating() {
  const all = await flown(),
    { p } = all;
  p.down('KeyQ');
  p.tick(70);
  p.up('KeyQ');
  return all;
}
/** Then the gate opened, one of the two ships was lost, and the other flew into the gate. `count`: ships before. */
async function gotAway() {
  const all = await retreating(),
    { p, c, world } = all,
    count = c.state.fleet.length,
    gate = wayOutOf(world, 0)!;
  p.tick(60 * openSeconds);
  assert.equal(p.game.state, 'playing');
  // (One of them doesn't make it.)
  const mine = world.ships.filter((s) => s.side === 0 && s.alive);
  mine[1].invuln = 0;
  world.damageShip(mine[1], 9999);
  for (const s of mine) if (s.alive) world.arena.place(s, gate.x, gate.y);
  p.tick(60 * 4);
  return { ...all, count };
}

test('the retreat button says to hold its key', async () => {
  const { p } = await flown();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold Q)');
});

test('a tap of the retreat key does nothing', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(30);
  p.up('KeyQ');
  p.tick(60);
  assert.deepEqual([world.leaving, p.shows('hold-clock')], [null, false]);
});

test('after a tap, holding the retreat key still calls the way out', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(30);
  p.up('KeyQ');
  p.tick(60);
  p.down('KeyQ');
  p.tick(70);
  p.up('KeyQ');
  assert.equal(world.leaving, 0);
});

test('holding the retreat key calls the way out, and the screen counts down to the gate', async () => {
  const { p, world } = await retreating();
  assert.equal(world.leaving, 0);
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

test("after a retreat the fleet has lost what didn't get away, and the ark has left the place", async () => {
  const { c, count } = await gotAway();
  assert.equal(c.state.fleet.length, count - 1);
  assert.ok(!c.placeAt(c.state.ark)?.guards.flat().length);
});

test('those that stay can win it, and then it is no retreat', async () => {
  const { p, world } = await flown();
  p.game.campaign.retreat();
  const [a] = world.ships,
    gate = wayOutOf(world, 0)!;
  gate.t = 0; // (at once: the others would be there too by the time it opens)
  world.arena.place(a, gate.x, gate.y);
  p.tick(5);
  assert.ok(a.left);
  for (const s of world.ships)
    if (s.side === 1) {
      s.invuln = 0;
      world.damageShip(s, 9999);
    }
  p.tick(60 * 4);
  assert.match(p.text('over'), /Battle won/);
});

test('the headline is about the convoy that got through, or the fleet that was lost, though a ship got out', async () => {
  const { p, world } = await flown(),
    spec = campaign.convoys;
  p.game.campaign.retreat();
  wayOutOf(world, 0)!.t = 0; // (at once: the others would be there too by the time it opens)
  into(world, world.ships[0]);
  p.tick(2);
  Object.assign(world, {
    convoys: [
      {
        id: 9001,
        kind: 'convoy',
        side: 1,
        spec,
        x: 0,
        y: 1300,
        angle: 0,
        length: 3400,
        count: 3,
        sent: 3,
        caught: 0,
        away: 3,
        t: 0,
      },
    ],
  });
  p.tick(60 * 4);
  assert.match(p.text('over'), /The convoy got away/);

  // (Rebels who joined in are no ships of the fleet.)
  const q = await flown(),
    [a, ...rest] = q.world.ships;
  Object.assign(q.world.seats[0], { joins: true });
  q.p.game.campaign.retreat();
  wayOutOf(q.world, 0)!.t = 0;
  for (const s of rest)
    if (s.side === 0) {
      s.invuln = 0;
      q.world.damageShip(s, 9999);
    }
  into(q.world, a);
  q.p.tick(60 * 4);
  assert.equal(q.p.game.state, 'over');
  assert.doesNotMatch(q.p.text('over'), /You got away/);
});

test("the key works with the ark's list open, which goes as it is in the place of the button", async () => {
  const { p, world } = await flown();
  p.press('KeyE');
  assert.ok(!p.shows('btn-retreat'));
  p.down('KeyQ');
  p.tick(20);
  assert.ok(p.shows('btn-retreat'));
  p.tick(60);
  assert.equal(world.leaving, 0);
  p.up('KeyQ');
  p.press('KeyE');
  assert.doesNotMatch(p.text('ark-bar'), /No reserve left/);
});

test('called for in vain: with every ship lost on the way, the battle is lost like any other', async () => {
  const { p, world } = await flown();
  p.game.campaign.retreat();
  for (const s of world.ships)
    if (s.side === 0) {
      s.invuln = 0;
      world.damageShip(s, 9999);
    }
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.doesNotMatch(p.text('over'), /got away/);
});

test('a pause lets go of it, and there is none before the battle has begun, or in other fights', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(30);
  p.press('Escape');
  p.tick(60 * 3);
  assert.equal(world.leaving, null);
  p.up('KeyQ');
  p.press('Escape');
  p.game.startsIn = 2;
  p.game.render();
  assert.ok(!p.shows('btn-retreat'));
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
  assert.equal(world.leaving, 0);
  p.tick(60 * 40);
  assert.match(p.text('over'), /You got away/);
});

test('Settings can have the same key, as that works on every screen but a fight', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { settings: 'KeyQ' } } });
  assert.equal(p.game.settingsKey, 'KeyQ');
  const said: string[] = [];
  loadConfig(
    (path) => (path.endsWith('controls.json') ? { ...(readJson(path) as object), settings: 'KeyQ' } : readJson(path)),
    (problems) => said.push(...problems.map((x) => x.message)),
  );
  assert.deepEqual(said, [], 'and nobody is told off');
});

test('its key gives way to whoever else has it', async () => {
  const { p } = await flown(),
    [one, ...others] = p.game.config.controls.players;
  Object.assign(p.game.config.controls, { players: [{ ...one, secondary: 'KeyQ' }, ...others] });
  assert.equal(p.game.campaign.retreatKey, undefined);
  p.game.render();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold)');
  const q = (await flown()).p.game;
  q.config.controls.mute = 'KeyQ';
  assert.equal(q.campaign.retreatKey, undefined);
});
