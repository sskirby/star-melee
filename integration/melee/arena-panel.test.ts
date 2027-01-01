// What the options of a mode say about the arena, and its two panels (src/melee/ui/arena-panel.tsx), what is picked there (MatchFlow.setArena) and what
// comes of it in a fight, in the real game. What each hazard and rule does: unit/src/sim/world/custom-hazards.test.ts. Online: unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { NORMAL_CUSTOM } from '../../src/sim/world/custom-hazards.ts';

const ARENA_KEY = 'starMelee.arena';
/** The game with the panel for each hazard open, by way of the mode's options. */
async function custom(visitor?: BareGame): Promise<BareGame> {
  const p = await (visitor ? visitor.nextVisit() : openGame());
  p.game.showOptions(true);
  p.game.setArena({ hazards: p.game.customHazards });
  p.game.openSidePage('customHazards');
  return p;
}
/** What is pressed in a row of it. */
const picked = (p: BareGame, row: string) =>
  p
    .html(`data-hazard="${row}"`)
    .match(/<button[^>]* aria-pressed="true".*?<\/button>/g)!
    .map(words);
/** The ids of the rules that are marked as picked. */
const rulesPicked = (p: BareGame) =>
  p
    .html('id="arena-rules"')
    .split('<button')
    .filter((b) => b.includes('aria-pressed="true"'))
    .map((b) => b.split('data-rule="')[1].split('"')[0]);
/** Of each row, whether something in it is greyed out. */
const rowsOff = (p: BareGame, ...rows: string[]) =>
  rows.map((row) => p.html(`data-hazard="${row}"`).includes('disabled=""'));
/** How many of each the map shows. */
const onTheMap = (p: BareGame, ...things: string[]) => things.map((thing) => p.all(`class="${thing} `).length);
/** A duel, begun. */
const fight = (p: BareGame, seed = 1) => {
  p.game.startMatch({ ships: ['iron_swarm', 'chrome_raider'], seed });
  return p.game.world!;
};

test('the button among the options says which special rule is picked', async () => {
  const p = await openGame(),
    says = () => p.text('btn-arena');
  p.game.showOptions(true);
  assert.equal(says(), 'Standard ›');
  p.game.setArena({ rule: 'slippery' });
  assert.equal(says(), 'Slippery space ›');
});

test('the panel offers the usual rules, each special one and a surprise, with the one that is picked marked', async () => {
  const p = await openGame();
  p.game.openSidePage('arena');
  p.assertSays('arena-rules', 'Standard', 'Slippery space', 'Bottomless batteries', 'Free samples', 'Surprise me');
  p.game.setArena({ rule: 'samples' });
  assert.deepEqual(rulesPicked(p), ['samples']);
});

test('Esc goes back from the custom hazards to the options, and from there to the menu', async () => {
  const p = await custom();
  p.press('Escape');
  assert.deepEqual([p.shows('custom-hazards'), p.shows('mode-options')], [false, true]);
  p.press('Escape');
  assert.deepEqual([p.shows('mode-options'), p.game.overlay], [false, 'menu']);
});

for (const [page, says] of [
  ['arena', 'Special rules.'],
  ['customHazards', 'Custom hazards.'],
] as const)
  test(`a screen reader hears that a panel is up: ${says}`, async () => {
    const p = await openGame();
    p.game.openSidePage(page);
    p.assertSays('announcer', says);
  });

test('keys reach nothing on the menu under the panel', async () => {
  const p = await custom(),
    ships = p.game.picks.map((x) => x.ship);
  for (const key of ['KeyS', 'KeyT', 'ArrowDown']) p.press(key);
  assert.deepEqual([p.game.mode, p.game.picks.map((x) => x.ship)], ['duel', ships]);
});

test('with a planet picked, the row for flares is off and those for mines and platforms are on', async () => {
  const p = await custom();
  p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'planet' } });
  assert.deepEqual(rowsOff(p, 'flares', 'minefield', 'platforms'), [true, false, false]);
  p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'star' } });
  assert.deepEqual(rowsOff(p, 'flares', 'minefield', 'platforms'), [false, true, true]);
});

test('the map shows what is picked', async () => {
  const p = await custom();
  p.game.setArena({
    hazards: { ...NORMAL_CUSTOM, centre: 'planet', minefield: 'on', platforms: 'two', powerUps: 'many' },
  });
  assert.deepEqual(onTheMap(p, 'mines', 'platform', 'drop', 'flare', 'jets'), [1, 2, 3, 0, 0]);
  p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'star', platforms: 'two', powerUps: 'off' } });
  assert.deepEqual(onTheMap(p, 'mines', 'platform', 'drop', 'flare', 'jets'), [0, 0, 0, 2, 0]);
});

test('a fight has the hazards that were picked', async () => {
  const p = await custom();
  p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'planet', platforms: 'two', asteroids: 'none' } });
  const w = fight(p);
  assert.deepEqual([w.theme.centralBody.kind, w.platforms.length, w.asteroids.length], ['planet', 2, 0]);
});

test('custom hazards are there again after a level was picked, and on the next visit', async () => {
  let p = await custom();
  p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'star', size: 'large' } });
  p.game.setArena({ hazards: 'low' });
  p = await custom(p);
  assert.deepEqual([picked(p, 'centre'), picked(p, 'size'), picked(p, 'layout')], [['Star'], ['Large'], ['Any']]);
});

test('the browser remembers the rule and the hazards', async () => {
  let p = await openGame();
  p.game.setArena({ rule: 'samples', hazards: 'high' });
  p = await p.nextVisit();
  assert.deepEqual(p.game.arena, { hazards: 'high', rule: 'samples' });
});

test('a hazard level saved before it was kept with the arena still counts', async () => {
  assert.deepEqual((await openGame({ saved: { 'starMelee.hazards': 'low' } })).game.arena, {
    hazards: 'low',
    rule: null,
  });
});

for (const junk of ['{', '5', '{"hazards":{"centre":"moon"},"rule":null}'])
  test(`a saved arena that reads ${junk} is the usual one`, async () => {
    const { arena, customHazards } = (await openGame({ saved: { [ARENA_KEY]: junk } })).game;
    assert.deepEqual([arena, customHazards], [{ hazards: 'normal', rule: null }, NORMAL_CUSTOM]);
  });

test('a special rule goes for both ships of a duel', async () => {
  const p = await openGame();
  p.game.setArena({ rule: 'slippery' });
  assert.deepEqual(
    fight(p).ships.map((s) => s.cfg.thrust / p.game.shipById(s.cfg.id)!.thrust),
    [2, 2],
  );
});

test('a special rule goes for every ship of a melee of two teams', async () => {
  const p = await openGame(),
    { game } = p;
  game.setArena({ rule: 'slippery' });
  game.setMode('melee');
  game.seating.setSides('teams');
  game.startMatch({ seed: 1 });
  assert.ok(game.world!.fleets.flat().every((s) => s.thrust === 2 * game.shipById(s.id)!.thrust));
});

/** What the switch for a changing central body says is picked, and whether it can be pressed; null if there is none. */
function centreSwitch(p: BareGame): [string, boolean] | null {
  p.game.openSidePage('arena');
  if (!p.shows('body-changes')) return null;
  const on = p.html('id="body-changes"').match(/<button[^>]* aria-pressed="true".*?<\/button>/)![0];
  return [words(on), !on.includes('disabled=""')];
}
/** The menu, on a melee of two teams. */
async function teamMelee(): Promise<BareGame> {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.seating.setSides('teams');
  return p;
}

test('in a melee the centre stays the same until somebody picks that it changes', async () => {
  const p = await teamMelee();
  assert.deepEqual(centreSwitch(p), ['Stays', true]);
  p.game.setArena({ changing: true });
  assert.deepEqual(centreSwitch(p), ['Changes after a loss', true]);
});

test('a duel has no switch for a changing centre, nor a word about it', async () => {
  const p = await openGame();
  assert.equal(centreSwitch(p), null);
  p.assertNeverSays('arena', 'centre');
});

test("with a goal or a mission the centre can't be made to change", async () => {
  const p = await teamMelee();
  p.game.setArena({ changing: true });
  p.game.seating.setGoal({ kind: 'tug' });
  assert.deepEqual(centreSwitch(p), ['Stays', false]);
  p.game.seating.setSides('pve');
  assert.deepEqual(centreSwitch(p), ['Stays', false]);
});

test("the panel says why the centre can't be made to change", async () => {
  const p = await teamMelee(),
    why = 'The centre can only change when the last one flying wins.';
  p.game.openSidePage('arena');
  p.assertNeverSays('arena', why);
  p.game.seating.setGoal({ kind: 'convoy' });
  p.assertSays('arena', why);
});

test('the button among the options says that the centre changes only in a mode where it does', async () => {
  const p = await teamMelee();
  p.game.setArena({ changing: true });
  p.game.showOptions(true);
  assert.equal(p.text('btn-arena'), 'Standard, changing centre ›');
  p.game.setMode('duel');
  p.game.showOptions(true);
  assert.equal(p.text('btn-arena'), 'Standard ›');
});

test('beside a special rule it says that the centre changes, too', async () => {
  const p = await teamMelee();
  p.game.setArena({ changing: true, rule: 'slippery' });
  p.game.showOptions(true);
  assert.equal(p.text('btn-arena'), 'Slippery space, changing centre ›');
});

test('the browser remembers that the centre changes', async () => {
  let p = await teamMelee();
  p.game.setArena({ changing: true });
  p = await p.nextVisit();
  assert.equal(p.game.arena.changing, true);
});

test('the browser remembers that the centre changes, also after other hazards are picked', async () => {
  let p = await teamMelee();
  p.game.setArena({ changing: true });
  p.game.setArena({ hazards: 'high' });
  p = await p.nextVisit();
  assert.deepEqual(p.game.arena, { hazards: 'high', rule: null, changing: true });
});

for (const sides of ['free', 'teams'] as const)
  test(`in a melee (${sides}) with a changing centre, a loss changes it`, async () => {
    const p = await openGame(),
      { game } = p;
    game.setMode('melee');
    game.seating.setSides(sides);
    game.setArena({ changing: true });
    game.startMatch({ seed: 1 });
    p.strike(0);
    assert.ok(game.world!.bodyChange);
  });

test('in a tug of war it never changes, whatever was picked before', async () => {
  const p = await teamMelee(),
    { game } = p;
  game.setArena({ changing: true });
  game.seating.setGoal({ kind: 'tug' });
  game.startMatch({ seed: 1 });
  assert.equal(game.world!.bodyChanges, false);
});

/** A duel with free samples has just begun. */
async function sampling(): Promise<BareGame> {
  const p = await openGame();
  p.game.setArena({ rule: 'samples' });
  fight(p);
  p.tick();
  return p;
}

test('the players are told of the rule as the fight begins', async () => {
  (await sampling()).assertSays('fight-rule', 'Free samples', 'Every ability costs half the energy.');
});

test('some seconds into the fight the rule is told no more', async () => {
  const p = await sampling();
  assert.equal(p.shows('fight-rule'), true);
  p.tick(5 * 60);
  assert.equal(p.shows('fight-rule'), false);
});

test('a pause names the rule', async () => {
  const p = await sampling();
  p.game.togglePause();
  p.assertSays('pause', 'Free samples');
});

test('nothing is said of a rule in a fight without one', async () => {
  const p = await openGame();
  fight(p);
  p.tick();
  assert.equal(p.shows('fight-rule'), false);
});

test('a surprise is told by its real name', async () => {
  const p = await openGame();
  p.game.setArena({ rule: 'surprise' });
  fight(p);
  p.tick();
  assert.ok(
    p.game.config.game.arenaRules.some((r) => p.text('fight-rule').startsWith(r.name)),
    p.text('fight-rule'),
  );
});

test('a gauntlet has neither the rule nor the hazards that were picked for other fights', async () => {
  const p = await openGame(),
    { game } = p;
  game.setArena({ rule: 'slippery', hazards: { ...NORMAL_CUSTOM, asteroids: 'packed' } });
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  const [mine] = game.world!.ships;
  assert.deepEqual([game.fightRule, mine.cfg.thrust], [null, game.shipById(mine.cfg.id)!.thrust]);
  assert.notEqual(game.world!.game.asteroids.respawnDelay, game.config.game.asteroids.respawnDelay / 3);
});

test('a replay shows the fight under its rule', async () => {
  const p = await openGame();
  p.game.setArena({ rule: 'slippery' });
  const w = fight(p),
    { thrust } = w.ships[0].cfg;
  p.destroy(1);
  p.game.setArena({ rule: null });
  p.game.rewatch.watch();
  p.tickUntil(() => !!p.game.rewatch.replay, 60);
  assert.equal(p.game.shown!.ships[0].cfg.thrust, thrust);
});
