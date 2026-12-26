// A gauntlet run in the real game (test/bare-game.ts): what each fight is started with, the choices between them,
// the result and the best runs. (Its rules: test/gauntlet.test.ts. Layout, focus and touch: e2e/gauntlet.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openGame, words, type BareGame } from './bare-game.ts';
import { readJson } from './helpers.ts';
import type { NetLink } from '../src/net.ts';

const TALON = 'talon_interceptor';

/** Open the menu with the gauntlet and a ship picked. */
async function gauntlet(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  p.game.setMode('gauntlet');
  p.game.choose(0, TALON);
  return p;
}
/** Win the fight with this much crew left. */
function win(p: BareGame, crew = 12): void {
  const [me] = p.game.world!.ships;
  Object.assign(me, { crew, invuln: 99 }); // (from whatever is flying about)
  p.destroy(1);
}
/** The choices on the screen, and which is highlighted. */
const offers = (p: BareGame) => p.all('data-offer').map(words);
const highlighted = (p: BareGame) => p.all('data-offer').findIndex((html) => /class="[^"]*\bsel\b/.test(html));
/** The best runs, as the menu or the result screen lists them. */
const best = (p: BareGame) => p.all('aria-expanded').map(words);
/** Take the choice with this name. */
const take = (p: BareGame, name: string) => {
  const i = offers(p).findIndex((o) => o.startsWith(name));
  assert.ok(i >= 0, `${name} among ${offers(p)}`);
  p.game.gauntlet.choose(i);
};
const only = (...ids: string[]) => (p: BareGame) => { const { gauntlet: rules } = p.game.config; rules.upgrades = rules.upgrades.filter((u) => ids.includes(u.id)); };

test('a run: pick a ship, win, choose with the keys, lose, and find the run on the list', async () => {
  const p = await gauntlet(), { game } = p;
  assert.match(p.text('gauntlet'), /None yet/);
  assert.match(p.html('id="hazard-level"'), /class="[^"]*\binvisible\b/, 'each fight sets its own hazards');
  assert.equal(p.all('data-player').length, 1);
  p.press('KeyG'); // switches a duel's player to the computer, and here to today's run (test/daily-run.test.ts)
  p.press('KeyG');
  assert.deepEqual([game.state, game.picks[0].human, game.gauntlet.today], ['menu', true, false]);
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.equal(p.text('run-line'), 'Fight 1 of 8 · 0 points');

  win(p, 5);
  assert.match(p.text('gauntlet-between'), /^Fight 1 of 8 won/);
  assert.equal(offers(p).length, 3);
  assert.match(offers(p)[0], /^Repair/);
  assert.equal(highlighted(p), 0);
  assert.doesNotMatch(p.html('id="gauntlet-between"'), /Your upgrades/, 'none yet');
  assert.match(p.text('announcer'), /Fight 1 of 8 won\. .* in all\. Talon Interceptor: 8 of 12 crew.* Pick one: Repair/);
  // No fire key takes a choice, nor does time, and the last fight stands still and silent.
  p.press('KeyF');
  const places = () => game.world!.ships.map(({ x, y }) => [x, y]), before = places(), { reset } = game.sound;
  let silenced = 0;
  game.sound.reset = () => { silenced++; reset.call(game.sound); };
  p.tick(1200);
  assert.equal(game.state, 'between');
  assert.deepEqual(places(), before);
  assert.ok(silenced, 'no engine goes on');
  const { fight, points } = game.gauntlet.run!;
  p.press('KeyD');
  assert.equal(highlighted(p), 1);
  p.press('KeyA');
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.equal(game.world!.ships[1].cfg.id, fight.ship.id);
  assert.equal(game.world!.ships[0].crew, 12, '5 left, 3 back with the win and 4 with the repair, as no more fit');
  assert.equal(p.text('run-line'), `Fight 2 of 8 · ${points} points`);

  p.destroy(0);
  assert.match(p.text('over'), /^Run over/);
  assert.equal(p.text('run-points'), `${points} points`);
  assert.match(p.text('over'), /Your best run yet!/);
  assert.match(p.text('announcer'), new RegExp(`${points} points\\. Your best run yet!`));
  assert.ok(!p.shows('tally') && p.shows('btn-replay'));
  assert.match(best(p)[0], /1 repair$/, 'the run just played shows what was picked');
  p.press('Escape');
  const listed = [new RegExp(`^1Talon Interceptor1 of 8${points}`)];
  assert.equal(best(p).length, 1);
  assert.match(best(p)[0], listed[0]);
  // The menu and the list are still there on the next visit.
  const again = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(again.game.mode, 'gauntlet');
  assert.match(best(again)[0], listed[0]);
});

test('an upgrade that changes how the ship plays is named with what the others come to', async () => {
  const p = await gauntlet(), { game } = p;
  only('reactor', 'ram')(p);
  game.startMatch({ seed: 5 });
  win(p);
  take(p, 'Battering ram');
  assert.ok(game.world!.ships[0].cfg.gear?.ram);
  win(p);
  assert.match(p.text('announcer'), /In all: battering ram\. Next:/);
  take(p, 'Tuned reactor');
  win(p);
  assert.match(p.text('announcer'), /In all: energy refill \+25%, battering ram\. Next:/);
});

test('a run on the list keeps what was picked in it, up to the moment it is left', async () => {
  const p = await gauntlet(), { game } = p;
  only('reactor', 'gyros')(p);
  game.startMatch({ seed: 5 });
  win(p);
  take(p, 'Tuned reactor');
  win(p, 3);
  take(p, 'Repair');
  win(p);
  take(p, 'Gyros');
  win(p);
  // Between fights, the upgrades so far and what they come to.
  assert.match(p.text('gauntlet-between'), /Tuned reactorGyrosenergy refill \+25%, turning \+25%/);
  take(p, 'Tuned reactor');
  win(p);
  assert.match(p.text('gauntlet-between'), /Tuned reactor ×2Gyrosenergy refill \+56%, turning \+25%/);
  assert.match(p.text('announcer'), /crew.*\. Your upgrades: Tuned reactor ×2, Gyros\. In all: energy refill \+56%, turning \+25%\. Next:/);
  take(p, 'Gyros');
  const picked = { upgrades: ['reactor', 'gyros', 'reactor', 'gyros'], repairs: 1, won: 5 };
  const { upgrades, repairs, won } = game.gauntlet.bestRuns[0];
  assert.deepEqual({ upgrades, repairs, won }, picked, 'saved as it is picked');
  p.destroy(0);
  assert.match(best(p)[0], /Tuned reactor ×2, Gyros ×2, 1 repair$/);
  // An upgrade that has left the game since is not named. And a run without a win is not listed.
  only('gyros')(p);
  game.render();
  assert.match(best(p)[0], /An upgrade you no longer have ×2, Gyros ×2, 1 repair$/);
  game.startMatch();
  p.destroy(0);
  assert.equal(best(p).length, 1);
});

test('the crew and energy shown as added are what the ship has, on a browser without Map.groupBy (iOS 16) too', async (t) => {
  const { groupBy } = Map;
  t.after(() => { Map.groupBy = groupBy; });
  (Map as { groupBy?: unknown }).groupBy = undefined;
  const p = await gauntlet();
  only('bunks')(p);
  p.game.startMatch();
  for (let i = 0; i < 3; i++) {
    win(p, 5);
    take(p, 'Extra bunks');
  }
  win(p, 5);
  assert.match(p.text('gauntlet-between'), /of 24 crew.*Extra bunks ×3crew \+100%/, 'from 12, by way of 15 and 19');
  const q = await gauntlet();
  only('battery')(q);
  q.game.choose(0, 'chrome_raider');
  q.game.startMatch();
  for (let i = 0; i < 2; i++) {
    win(q, 5);
    take(q, 'Spare battery');
  }
  win(q, 5);
  assert.match(q.text('gauntlet-between'), /Spare battery ×2energy \+80%/, 'and energy: from 20, by way of 27 to 36');
});

test('an upgrade is on the ship in the next fight, and a new run starts without it', async () => {
  const p = await gauntlet(), { game } = p, regen = () => game.world!.ships[0].cfg.energy.regenPerSecond;
  only('reactor')(p);
  game.startMatch();
  const plain = regen();
  win(p);
  take(p, 'Tuned reactor');
  assert.equal(regen(), plain * 1.25);
  p.destroy(0, 1);
  assert.match(p.text('over'), /took each other out in fight 2 of 8/);
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.deepEqual([regen(), game.world!.ships[0].crew], [plain, 12]);
  assert.equal(p.text('run-line'), 'Fight 1 of 8 · 0 points');
});

test('a player who flies with Enter takes the highlighted choice with it', async () => {
  const { players: [one, two] } = await readJson('config/controls.json');
  const p = await gauntlet({ tweaks: { 'config/controls.json': { players: [{ ...one, thrust: 'Enter' }, two] } } }), { game } = p;
  game.startMatch();
  win(p);
  p.tickUntil(() => offers(p).length > 0, 1200);
  p.tick(120);
  p.press('ArrowRight');
  assert.equal(highlighted(p), 1);
  p.press('Enter');
  assert.equal(game.state, 'playing');
});

test('leaving halfway keeps what was won, and holding Esc is what leaves', async () => {
  const p = await gauntlet(), { game } = p;
  p.press('Enter');
  win(p);
  p.press('Escape'); // a tap
  p.tick(90);
  assert.equal(game.state, 'between');
  p.down('Escape');
  p.tick(70);
  p.up('Escape');
  assert.equal(game.state, 'menu');
  assert.equal(best(p).length, 1);
  // In a duel afterwards nothing of the run is left.
  p.press('KeyT'); // (to the campaign)
  p.press('KeyT');
  assert.equal(game.mode, 'duel');
  p.press('Enter');
  p.destroy(1);
  assert.match(p.text('over'), /^You win!/);
  assert.ok(!p.shows('run-points'));
});

test('runs with tweaked ships are not kept', async () => {
  const p = await gauntlet({ tweaks: { [`config/ships/${TALON}.json`]: { crew: 90 } } });
  assert.match(p.text('gauntlet'), /not kept/);
  p.press('Enter');
  win(p);
  p.press('Enter');
  p.destroy(0);
  assert.match(p.text('over'), /Runs with tweaked ships or rules are not kept\./);
  assert.equal(p.page.localStorage.getItem('kirbyMelee.gauntlet'), null);
});

test('clearing the last fight wins the gauntlet', async () => {
  const p = await gauntlet();
  p.game.config.gauntlet.fights.length = 1;
  p.press('Enter');
  win(p, 5);
  assert.match(p.text('over'), /^Gauntlet cleared!Talon Interceptor beat the only ship that came, with 5 crew left/);
  assert.match(best(p)[0], /Cleared.*No upgrades or repairs$/);
});

test('each fight has the crew, pilot, hazards and seed the run says, whatever the menu was set to', async () => {
  const p = await openGame(), { game } = p;
  game.setHazardLevel('high');
  game.setHuman(0, false);
  for (const i of [0, 1]) game.setSkill(i, 'hard');
  game.setMode('gauntlet');
  game.choose(0, TALON);
  const seen: unknown[] = [], newWorld = game.newWorld.bind(game);
  game.newWorld = (seats, seed, start) => { seen.push([seats.map(({ ship, ...seat }) => ({ id: ship.id, ...seat })), seed, start]); newWorld(seats, seed, start); };
  game.startMatch({ seed: 21 });
  const run = game.gauntlet.run!;
  const said = () => [[{ id: run.ship.id, crew: run.crew, human: true }, { id: run.fight.ship.id, skill: run.fight.skill }], run.fight.seed, { hazards: run.fight.hazards }];
  const want = [said()];
  win(p, 4);
  game.gauntlet.choose(run.offers.findIndex((o) => 'upgrade' in o && !o.upgrade.multiply?.crew));
  want.push(said());
  assert.deepEqual(seen, want);
  const [me] = game.world!.ships;
  assert.ok(me.crew < me.cfg.crew, 'hurt');
  assert.ok('human' in game.controllers[0], 'the player flies, though the computer had the seat in a duel');
});

test('a fight that failed to start can be tried again', async () => {
  const p = await gauntlet(), { game } = p, { newWorld } = game;
  p.press('Enter');
  win(p);
  p.press('KeyD');
  game.newWorld = () => { game.newWorld = newWorld; throw new Error('once'); };
  assert.throws(() => p.press('Enter'), /once/);
  game.render();
  assert.match(offers(p).join(), /^Carry on/);
  assert.equal(highlighted(p), 0);
  p.press('Enter');
  assert.equal(game.state, 'playing');
  assert.match(p.text('run-line'), /^Fight 2 of 8/);
  assert.equal(game.gauntlet.run!.upgrades.length, 1);
});

test('what else is on the page keeps out of a run, and a run out of it', async (t) => {
  const p = await gauntlet(), { game } = p;
  const them = () => { const { ship, human } = game.picks[1]; return { ship, human }; }, before = them();
  const [, two] = game.config.controls.players;
  for (const key of [two.thrust, two.down!, two.down!, two.primary]) p.press(key);
  assert.deepEqual(them(), before, 'player 2\'s keys do nothing (but for the one that brings them in: test/coop-run.test.ts)');
  // Tweaks saved now count from the next run.
  t.mock.method(globalThis, 'fetch', async (path: string) => new Response(await readFile(path)));
  await game.applyTweaks({ 'config/gauntlet.json': { choices: 2 } });
  p.press('Enter');
  win(p);
  assert.equal(offers(p).length, 2);
  p.press('Enter');
  p.destroy(0);
  assert.deepEqual(game.tally.wins, [0, 0], 'no part of the score of duels');
  p.press('Escape');
  game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
  assert.match(p.text('mode-tabs'), /^DuelTeam battle/);
  assert.equal(game.mode, 'duel');
  game.setMode('gauntlet');
  assert.ok(game.coop.isPicked, 'online it is the one for two (test/coop-online.test.ts)');
});
