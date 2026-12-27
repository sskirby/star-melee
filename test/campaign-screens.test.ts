// A campaign in the real game (test/bare-game.ts): the menu, the map with its keys and words, battles, their results and
// what is kept for later. (Its rules: test/campaign.test.ts. Drawing, layout and clicks: e2e/campaign.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { frameTime, headingTo, hexAt, mapSize, placeOf } from '../src/campaign-map.ts';
import { NO_RECORD, StartsStore } from '../src/campaign-starts.ts';
import { battleResult, factOf, guardsOf, optionText, outcomeText, placesWithFact } from '../src/campaign-words.ts';
import { asPicture } from '../src/portraits.ts';
import { hexDistance, hexesOf, sameHex } from '../src/hex.ts';
import type { CampaignOption, Config } from '../src/types.ts';
import { takeOn, couldBe, lookAt, nothing, oddityOf, stepOf, walkAway } from '../src/quests.ts';
import type { NetLink } from '../src/net.ts';
import type { Campaign, Outcome, Place } from '../src/campaign.ts';
import { NO_TALLY, withResult } from '../src/tally.ts';
import { wellEquipped } from './helpers.ts';

const { keptCampaignNews } = await import('../src/campaign-ui.tsx'); // (which only bare-game.ts makes Node able to read)

const KEPT = 'kirbyMelee.campaign';

/** A campaign on the map, always the same one. (The player has unlocked every start before, so no news speaks of them: test/campaign-starts.test.ts is about those.) */
async function campaign(options?: Parameters<typeof openGame>[0]): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame(options);
  p.game.campaign.record = { ...NO_RECORD, unlocked: p.game.config.campaign.starts.map((s) => s.id) };
  new StartsStore().save(p.game.campaign.record);
  p.game.setMode('campaign');
  p.game.campaign.startNew(7);
  return { p, c: wellEquipped(p.game.campaign.run!) };
}
/** Put the ark at the first place of a kind. */
function arkAt(p: BareGame, c: Campaign, look: string): Place {
  const place = c.state.places.find((x) => c.kindOf(x).look === look)!;
  Object.assign(c.state, { ark: { row: place.row, col: place.col }, moved: 0, acted: false });
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  p.game.campaign.mapCursor = null;
  p.game.render();
  return place;
}
/** Go on with other rules and ships, as after a tweak on the menu. */
function play(p: BareGame, { game, ships, teams, gauntlet, campaign: rules }: Config): void {
  p.game.ownConfig = { game, ships, teams, gauntlet, campaign: rules };
  p.game.useGameConfig(p.game.ownConfig);
}
/** Destroy these ships of the battle, and play on to its result. */
function lose(p: BareGame, ...ships: number[]): void {
  const world = p.game.world!;
  world.ships.forEach((s, i) => { if (!ships.includes(i)) s.invuln = 99; }); // (from whatever is flying about)
  p.destroy(...ships);
}

test('the menu offers a new campaign, then the one under way', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  assert.equal(p.text('btn-fight'), 'Set off (Enter)');
  assert.equal(p.all('data-player').length, 0);
  p.press('Enter');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  assert.match(p.text('campaign'), /Turn 1/);
  p.press('Escape');
  assert.equal(p.game.overlay, 'menu');
  assert.match(p.text('campaign-panel'), /^Your campaign ?Turn 1\. 3 ships, 25 metal, 60 crew, 0 places held\. Alarm 0 of 20\./);
  assert.equal(p.text('btn-fight'), 'Continue (Enter)');
  const { seed } = p.game.campaign.kept!.state;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.seed, seed);
});

test('a campaign goes on where it was after the page is closed, and one that can\'t be read is a new one', async () => {
  const { p, c } = await campaign();
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  const saved = { [KEPT]: localStorage.getItem(KEPT)! };
  const again = await openGame({ saved });
  assert.deepEqual(again.game.campaign.kept!.state, c.state);
  assert.equal((await openGame({ saved: { [KEPT]: '{"seed":' } })).game.campaign.kept, null);
});

test('a battle that the player flies counts down from 3 with everything standing still, then says Go!', async () => {
  const { p, c } = await campaign({ countdown: true });
  const fight = (crewFlies = false) => {
    c.state.ark = { ...c.state.flagship };
    p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
    return p.game.world!;
  };
  let world = fight();
  p.down('KeyW'); // (held from before it starts, it counts from the first moment)
  const seen: string[] = [];
  for (let i = 0; i < 4 * 60; i++) {
    const text = p.shows('countdown') ? p.text('countdown') : '';
    if (text !== seen.at(-1)) seen.push(text);
    assert.equal(world.time > 0, !['3', '2', '1'].includes(text), `at "${text}"`);
    p.tick();
  }
  assert.deepEqual(seen, ['3', '2', '1', 'Go!', '']);
  assert.ok(Math.abs(world.time - 1) < 0.05, 'three seconds of the four went by first');
  p.up('KeyW');

  p.game.quitMatch();
  assert.ok(!p.shows('countdown'));
  p.game.startMatch(); // back to the map, where that battle is still on
  p.game.campaign.startBattle();
  world = p.game.world!;
  p.tick(90);
  p.press('Escape');
  assert.equal(p.game.state, 'paused');
  assert.ok(!p.shows('countdown'), 'not over the pause menu');
  p.tick(300);
  p.press('Escape');
  assert.equal(p.text('countdown'), '3', 'it begins again: the fingers have left the keys');
  assert.equal(world.time, 0);
  p.game.quitMatch();
  const demo = p.game.world!, before = demo.time;
  p.tick(30);
  assert.ok(demo.time > before, 'the menu\'s demo does not wait for it');

  p.game.startMatch();
  p.game.campaign.startBattle(true);
  assert.ok(!p.shows('countdown'), 'none if the crew flies');
  p.tick(2);
  assert.ok(p.game.world!.time > 0);
});

test('the countdown lasts as long as the config says, and is no part of the play that is reported', async (t) => {
  Object.assign(globalThis, { requestAnimationFrame: () => 0 });
  t.after(() => { Reflect.deleteProperty(globalThis, 'requestAnimationFrame'); });
  const start = async (countdown: number) => {
    const p = await openGame({ tweaks: { 'config/campaign.json': { countdown } }, countdown: true });
    p.game.setMode('campaign');
    p.game.campaign.startNew(7);
    p.game.campaign.run!.state.ark = { ...p.game.campaign.run!.state.flagship };
    p.game.campaign.onMap((x) => x.attackFlagship(), false);
    return p;
  };
  const p = await start(2);
  assert.equal(p.text('countdown'), '2');
  const frames = (n: number) => { for (let i = 0; i < n; i++) { p.game.frame(p.game.last + 1000 / 60); p.tick(); } };
  frames(60);
  assert.equal(p.game.matchStats!.frames, 0);
  frames(90);
  assert.ok(p.game.matchStats!.frames >= 29 && p.game.matchStats!.frames <= 31);
  const none = await start(0);
  assert.ok(!none.shows('countdown'), '0: none');
  none.tick(2);
  assert.ok(none.game.world!.time > 0);
});

test('the keys move over the map, and Space goes there', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark;
  p.press('KeyD');
  assert.deepEqual(p.game.campaign.cursor, { row, col: col + 1 });
  assert.match(p.buttons('map-panel')[0], /^Move here/);
  p.press('KeyS');
  p.press('KeyW');
  p.press('ArrowLeft');
  assert.deepEqual(p.game.campaign.cursor, { row, col }, 'as do the arrows');
  p.press('ArrowRight');
  p.press('Space');
  assert.deepEqual(c.state.ark, { row, col: col + 1 });
  assert.equal(p.game.campaign.mapCursor, null, 'on to where the ark is');
  for (let i = 0; i < 30; i++) p.press('KeyA');
  assert.equal(p.game.campaign.cursor.col, 0, 'not off the map');
});

test('Enter ends the turn where there is nothing to do', async () => {
  const { p, c } = await campaign();
  assert.match(p.buttons('map-panel')[0], /^End turn/);
  p.press('Enter');
  assert.equal(c.state.turn, 2);
  assert.match(p.text('campaign'), /Turn 2/);
});

test('Enter ends the turn whatever there is to do, and Space never does', async () => {
  const { p, c } = await campaign(), { ark } = c.state;
  p.press('Space');
  assert.equal(c.state.turn, 1, 'nothing to do here');
  p.press('KeyD');
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Move here (Space)', 'End turn (Enter)']);
  p.press('Enter');
  assert.deepEqual([c.state.turn, c.state.ark], [2, ark]);
  c.state.places = [];
  p.press('KeyD');
  p.press('Space');
  p.press('Space');
  p.press('Space');
  assert.deepEqual([c.state.turn, c.state.ark.col], [2, ark.col + 2], 'however often it is pressed');
});

test('while the ark could still do something where it is, only holding Enter ends the turn', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.places = [planet]; // (nobody comes by)
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
  p.press('Enter');
  assert.match(p.html('id="map-end"'), /linear-gradient/, 'a tap shows the start of the bar');
  p.tick(90);
  assert.deepEqual([c.state.turn, p.game.hold], [1, null]);
  p.press('KeyA');
  assert.equal(p.text('map-end'), 'End turn (hold Enter)', 'wherever the cursor is');
  p.down('Enter');
  p.tick(50);
  p.down('Enter'); // (the system repeats it)
  assert.equal(c.state.turn, 1);
  p.tick(15);
  assert.equal(c.state.turn, 2);
  p.tick(120);
  assert.equal(c.state.turn, 2, 'one turn, however long it is held');
  p.up('Enter');

  p.down('Enter');
  p.tick(30);
  p.blur();
  p.tick(60);
  assert.equal(c.state.turn, 2, 'not while the player looks at another window');
  p.up('Enter');

  p.down('NumpadEnter');
  p.tick(30);
  p.game.campaign.showList('ships');
  p.tick(60);
  p.up('NumpadEnter');
  p.game.campaign.showList(null);
  assert.equal(c.state.turn, 2, 'nor once the ships to build are listed');

  assert.ok(p.game.holdButton('endTurn'));
  p.tick(70);
  assert.equal(c.state.turn, 3, 'the button too');

  c.state.acted = true;
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (Enter)', 'its work is done');
  p.press('Enter');
  assert.equal(c.state.turn, 4);
  assert.equal(p.game.holdButton('endTurn'), true, 'a new turn, and there is work again');
});

test('a hold on Enter ends the turn only while Enter is held, on the map as it was', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet'), { game } = p;
  const mine = { ...c.state.places.find((x) => x.kind === 'mine')!, row: planet.row, col: planet.col + (planet.col ? -1 : 1) };
  c.state.places = [planet, mine];
  const hold = (key: string, then: () => void) => { const { turn } = c.state; p.down(key); p.tick(30); then(); p.tick(60); p.up(key); p.tick(30); return c.state.turn - turn; };
  assert.equal(hold('Enter', () => p.up('Enter')), 0);
  assert.equal(hold('NumpadEnter', () => {}), 1, 'the numpad\'s too');
  assert.equal(hold('Enter', () => game.openSidePage('settings')), 0);
  game.openSidePage(null);
  assert.equal(hold('Enter', () => game.campaign.aimProbe(true)), 0);
  game.campaign.aimProbe(false);
  assert.equal(hold('Enter', () => game.campaign.showImprovements('')), 0);
  game.campaign.showImprovements(null);

  p.down('Enter');
  p.tick(20);
  p.blur();
  p.held.clear(); // let go where the game doesn't see it
  p.press('NumpadEnter');
  p.tick(90);
  assert.equal(c.state.turn, 2, 'another Enter, only tapped');

  p.down('Enter');
  p.tick(10);
  p.down('MetaLeft');
  p.held.delete('Enter'); // (as on a Mac)
  p.tick(90);
  p.up('MetaLeft');
  assert.equal(c.state.turn, 2, 'let go under Cmd');

  p.game.campaign.pointAt(mine);
  p.down('Enter');
  p.tick(40);
  p.press('Space');
  p.tick(60);
  assert.deepEqual([c.state.ark.col, c.state.turn], [mine.col, 2], 'the ark has gone on to a place with work of its own');
  p.up('Enter');
});

test('End turn takes holding for no battle, and can be held soon after coming to the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.game.dialogGrace = 0.5;
  p.tick(40);
  assert.ok(p.game.holdButton('endTurn'));
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  p.press('Enter');
  p.tick(60);
  assert.ok(p.game.choosing && c.state.battle);
  assert.equal(p.all('id="map-end"').length, 0);
  assert.equal(p.game.holdButton('endTurn'), false);
});

test('a way through a black hole is no work that is left to do', async () => {
  const { p, c } = await campaign(), hole = c.terrain.find((t) => c.terrainOf(t).leads)!;
  c.state.ark = { ...hole.hexes[0] };
  c.state.places = [];
  p.game.campaign.mapCursor = null;
  p.game.render();
  assert.match(p.text('map-through'), /^Go back through/);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('Space does what its button says, whoever flies, fires or pauses with it', async () => {
  const [one, two] = (await openGame()).game.config.controls.players;
  const withSpace = (controls: object) => campaign({ tweaks: { 'config/controls.json': controls } });
  const flies = await withSpace({ players: [{ ...one, thrust: 'Space' }, two] }), { row, col } = flies.c.state.ark;
  assert.match(flies.p.text('map-panel'), /A D ↑ S move over the map/);
  flies.p.press('KeyD');
  flies.p.press('Space');
  assert.deepEqual([flies.p.game.campaign.cursor, flies.c.state.ark], [{ row, col: col + 1 }, { row, col: col + 1 }], 'the ark has moved, not the cursor');
  flies.p.press('ArrowUp');
  assert.equal(flies.p.game.campaign.cursor.row, row - 1);

  const pad = await withSpace({ players: [{ ...one, thrust: 'Space', secondary: 'ArrowUp' }, two] });
  assert.match(pad.p.text('map-panel'), /A D I S move over the map/, 'player 2\'s, where the arrow has other work too');

  const pauses = await withSpace({ pause: 'Space' });
  pauses.p.press('KeyD');
  pauses.p.press('Space');
  assert.deepEqual([pauses.p.game.state, pauses.c.state.ark], ['between', { row, col: col + 1 }]);
  pauses.p.press('Escape');
  assert.equal(pauses.p.game.state, 'menu');

  const fires = await withSpace({ players: [{ ...one, primary: 'Space' }, two] });
  arkAt(fires.p, fires.c, 'planet');
  fires.p.down('Space');
  fires.p.tick(5);
  assert.equal(fires.p.game.state, 'playing');
  assert.equal(fires.p.game.keys.player(0).primary, false, 'held since the map, it fires nothing');
});

test('Enter never begins a battle that waits', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  p.press('Enter');
  assert.equal(p.game.state, 'between');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual([p.game.state, c.state.turn], ['between', 1]);
});

test('sending a probe: the panel asks which way, Space sends it, and Esc keeps it', async () => {
  const { p, c } = await campaign(), { ark } = c.state, { turn } = c.state;
  assert.ok(p.buttons('map-panel').includes('Send a probe (2 left)'));
  p.game.campaign.aimProbe(true);
  assert.match(p.text('map-panel'), /^Send a probe ?It flies straight.*2 of 2 left\. A new one takes 4 turns\./);
  assert.deepEqual(p.buttons('map-panel'), ['Send it this way (Space)', 'Keep it']);
  assert.match(p.text('announcer'), /^Send a probe\. It flies straight.* It goes to the right\.$/);
  p.press('Enter');
  p.press('Escape');
  assert.deepEqual([p.game.campaign.probing, p.game.state, c.state.turn, c.probes.left], [false, 'between', turn, 2]);
  p.game.campaign.aimProbe(true);
  p.press('KeyS');
  p.press('Space');
  assert.deepEqual([p.game.campaign.probing, c.probes.left, c.state.ark], [false, 1, ark]);
  assert.match(p.text('map-news'), /^The probe /);
  assert.match(p.text('announcer'), /The probe /);
  p.game.campaign.aimProbe(true);
  p.game.showMenu();
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.campaign.probing], ['between', false], 'leaving the map ends it');
  p.game.campaign.run!.state.probes = { left: 0, next: 9 };
  p.game.render();
  assert.ok(!p.buttons('map-panel').some((b) => b.startsWith('Send a probe')));
});

test('a battle beside a star is flown around one, and so is its replay', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.terrain = [{ kind: 'star', hexes: [{ row: planet.row, col: planet.col - 1 }] }];
  p.press('Space');
  assert.equal(p.game.world!.theme.centralBody.kind, 'star');
  assert.equal(p.game.setup!.options.theme, p.game.world!.theme);
});

test('building ships: what each takes, until the docks are full', async () => {
  const { p, c } = await campaign();
  p.game.campaign.showList('ships');
  assert.match(p.text('map-panel'), /3 of 6 docks are free\..*Iron Swarm ?14 ?14 metal, 8 crew/);
  p.game.campaign.onMap((x) => x.build('iron_swarm'));
  assert.equal(c.state.fleet.length, 4);
  c.state.metal = 0;
  p.game.render();
  assert.equal([...p.html('id="map-panel"').matchAll(/aria-disabled="true"/g)].length, c.state.blueprints.length);
  Object.assign(c.state, { metal: 500, crew: 5 });
  p.game.render();
  assert.match(p.text('map-panel'), /Iron Swarm ?14 ?14 metal, 5 of 8 crew/);
  c.state.crew = 0;
  p.game.render();
  assert.match(p.text('map-panel'), /Iron Swarm ?14 ?14 metal, 8 crew/);
  assert.match(p.html('id="map-panel"'), /aria-label="Build the Iron Swarm \(hold\)"/);
  c.state.metal = c.state.crew = 500;
  for (let i = 0; i < 5; i++) p.game.campaign.onMap((x) => x.build('iron_swarm'));
  assert.match(p.text('map-panel'), /All docks are taken/);
  p.game.campaign.pointAt(c.state.ark);
  assert.match(p.text('fleet'), /6 of 6 docks.*Iron Swarm8 \/ 8 You.*Reserve/);
});

test('a ship is built once each time its button is held, not by a click', async () => {
  const { p, c } = await campaign(), { game } = p, built = () => c.state.fleet.length - 3;
  Object.assign(c.state, { metal: 500, crew: 500 });
  game.dialogGrace = 0.2; // (left over from another screen)
  p.tick(20);
  game.campaign.showList('ships');
  let sounds = 0;
  game.sound.built = () => { sounds++; };
  const press = (ship: string, frames: number) => { assert.ok(game.holdButton(`build ${ship}`)); p.tick(frames); game.releaseButton(`build ${ship}`); p.tick(30); };
  for (let i = 0; i < 3; i++) press('iron_swarm', 6);
  press('iron_swarm', 50);
  assert.equal(built(), 0);
  game.holdButton('build iron_swarm');
  p.tick(30);
  assert.equal([...p.html('id="map-panel"').matchAll(/linear-gradient/g)].length, 1, 'only its own button fills up');
  game.releaseButton('build iron_swarm');
  p.tick(30);
  press('iron_swarm', 200);
  assert.equal(built(), 1, 'one, however long it is held');
  press('iron_swarm', 62);
  assert.equal(built(), 2);
  game.holdButton('build chrome_raider');
  game.holdButton('build iron_swarm'); // with a second finger
  game.releaseButton('build chrome_raider');
  p.tick(62);
  assert.equal(built(), 3);
  assert.match(JSON.parse(localStorage.getItem(KEPT)!).fleet.at(-1).id, /iron_swarm/);
  game.holdButton('build iron_swarm');
  p.tick(30);
  p.press('Escape');
  p.tick(60);
  assert.deepEqual([game.campaign.list, built()], [null, 3], 'closing the list stops it');
  assert.equal(sounds, 3, 'heard each time');
  game.campaign.showList('ships');
  const docks = p.html('id="docks"');
  assert.deepEqual([...docks.matchAll(/title="([^"]*)"/g)].map(([, name]) => name).slice(3), ['Iron Swarm', 'Iron Swarm', 'Iron Swarm'], 'and seen in the docks');
  c.state.metal = 0;
  assert.equal(game.holdButton('build iron_swarm'), false);
});

test('the panel tells what is known of a hex, and no more', async () => {
  const { p, c } = await campaign();
  const read = (at: { row: number; col: number }) => { p.game.campaign.pointAt(at); return p.text('hex-info'); };
  const signal = c.state.places.find((x) => c.isNoticed(x) && !c.isSeen(x))!, dark = hexesOf(c.rules.map).find((h) => !c.isSeen(h) && !c.placeAt(h) && h.col !== c.state.flagship.col)!;
  assert.match(read(signal), /^A signal/);
  assert.match(read(dark), /^Unexplored/);
  assert.match(read(c.state.flagship), /^The flagship.*Crew ?\d+.*Weakened by ?0 of \d worlds/);
  const hidden = c.state.places.find((x) => !c.isNoticed(x));
  if (hidden) assert.match(read(hidden), /^Unexplored/);
  const planet = arkAt(p, c, 'planet');
  assert.match(p.text('hex-info'), new RegExp(`^${planet.name}.*to beat`));
  assert.equal(p.all('data-tip-ship').length, planet.guards[0].length + c.state.fleet.length);
});

test('what a place gives is not told until the ark has been there, on the map or in the panel', async () => {
  const { p, c } = await campaign(), told = /\d+ (metal|crew|blueprint)|fifth|Then every turn/;
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  assert.deepEqual(placesWithFact(c), c.state.places.filter((x) => guardsOf(c, x).length && !['rival', 'vault'].includes(x.kind) /* which are no danger */), 'a click over the others is one on the hex behind');
  for (const place of c.state.places) {
    p.game.campaign.pointAt(place);
    assert.ok(p.text('hex-info').startsWith(place.name));
    assert.doesNotMatch(p.text('hex-info'), told, place.kind);
    assert.doesNotMatch(factOf(c, place)?.text ?? '', told, place.kind);
    assert.equal([...p.html('id="hex-info"').matchAll(/data-tip-ship/g)].length, guardsOf(c, place).length, 'but who is in the way');
  }
  // Move there, look, and go on: it is known from then on.
  const wreck = c.state.places.find((x) => c.kindOf(x).look === 'wrecks')!, before = { row: wreck.row, col: wreck.col ? wreck.col - 1 : 1 };
  c.state.ark = before;
  p.game.campaign.onMap((x) => x.move(wreck));
  p.game.campaign.onMap((x) => x.move(before));
  p.game.campaign.pointAt(wreck);
  assert.match(p.text('hex-info'), /15 metal and 10 crew/);
  assert.equal(factOf(c, wreck)!.text, '15 metal');
  const again = await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } }), kept = again.game.campaign.kept!;
  assert.deepEqual(kept.state.places.filter((x) => kept.isKnown(x)).map((x) => x.name), [wreck.name]);
});

test('a held place that gives two kinds of goods has only the first over it, so that the words of two side by side don\'t meet', async () => {
  const { c } = await campaign(), colony = c.state.places.find((p) => p.kind === 'colony')!;
  colony.held = true;
  assert.deepEqual(factOf(c, colony), { text: '+2 metal', tone: 'ours' });
});

test('a battle won: the ships that are lost are gone, crew stays as it is, and the planet is held', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet'), foes = planet.guards[0].length;
  p.press('Space');
  const { game } = p, world = game.world!;
  assert.deepEqual([game.state, game.overlay, world.ships.length], ['playing', null, 3 + foes]);
  assert.deepEqual(world.ships.map((_, i) => game.playerName(i)).slice(0, 4), ['You', 'Wing 2', 'Wing 3', 'Dominion 1']);
  assert.deepEqual(game.fightCrowd!.map((x) => x.human).slice(0, 4), [true, false, false, false]);
  world.ships[0].crew = 5;
  lose(p, 1, ...planet.guards[0].map((_, i) => 3 + i));
  assert.match(p.text('over'), /^Battle won ?2 ships left\.You got .*You lost the Chrome Raider\./);
  assert.match(p.text('over'), /Your fleet.*The Dominion/);
  assert.deepEqual(p.buttons('over').slice(0, 2), ['To the map (Enter)', 'To the menu (Esc)']);
  assert.deepEqual(c.state.fleet, [{ id: 'iron_swarm', crew: 5, wins: 1 }, { id: 'starwing_brawler', crew: c.state.fleet[1].crew, wins: 1 }]);
  p.tick(60);
  p.press('Enter');
  assert.equal(game.overlay, 'campaign');
  assert.deepEqual(game.fightNames, ['', ''], 'nobody of that battle');
  assert.match(p.text('hex-info'), new RegExp(`^${planet.name} ?Yours\\.`));
  assert.match(p.text('map-news'), /^You got/);
  const [, brawler] = game.campaign.run!.state.fleet, came = p.text('map-news'); // (read again from what is kept)
  game.campaign.onFleet((x) => x.lead(brawler));
  assert.equal(p.text('map-news'), came, 'what came of the battle stays, and with it the place of the buttons');
  assert.match(p.text('fleet'), /2 of 6 docks.*Starwing Brawler.*You ?1 of 3 wins.*Iron Swarm5 \/ 8 Wing ?Crew \+3 ?Lead/);
});

test('one button crews the whole fleet, where more than one ship has lost some and no battle waits', async () => {
  const { p, c } = await campaign(), { fleet } = c.state, all = () => p.buttons('fleet').filter((b) => b.startsWith('Crew all'));
  const lost = (...crew: number[]) => { fleet.forEach((f, i) => { f.crew = c.builtOf(f.id).crew - (crew[i] ?? 0); }); p.game.render(); };
  assert.deepEqual(all(), [], 'nobody is missing');
  lost(0, 3);
  assert.deepEqual(all(), [], 'the ship\'s own button does');
  lost(1, 3, 2);
  assert.deepEqual(all(), ['Crew all +6']);
  c.state.crew = 5;
  p.game.render();
  assert.deepEqual(all(), ['Crew all +5'], 'all there are');
  c.state.crew = 0;
  p.game.render();
  assert.match(p.html('id="map-crew-all"'), /disabled=""/);
  c.state.crew = 60;
  arkAt(p, c, 'planet');
  c.act(0);
  p.game.render();
  assert.deepEqual(all(), [], 'a battle waits');
});

test('a battle that nobody survives says so, and the way is clear', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  p.press('Space');
  lose(p, ...p.game.world!.ships.keys());
  assert.match(p.text('over'), /^Nobody is left ?The ark falls back, without a ship left\. Build more\./);
  assert.deepEqual([c.state.fleet, planet.guards[0], planet.held], [[], [], false]);
});

test('a battle won against a ship that the ark can\'t build says how many scans of it there are', async () => {
  const { p, c } = await campaign(), station = arkAt(p, c, 'station');
  station.guards = [['mire_leech']];
  p.game.render();
  assert.match(p.text('campaign'), /Scans: 0 of 2/);
  p.press('Space');
  lose(p, 3);
  assert.match(p.text('over'), /Scans: Mire Leech 1 of 2\. ?There is an improvement to choose for one of your blueprints\./);
  p.press('Enter');
  assert.match(p.text('campaign'), /Improve a blueprint/, 'it opens with the map');
  p.press('Escape');
  p.game.campaign.showList('ships');
  assert.match(p.text('scans'), /beat 2 of a kind to build it ?Scans: 1 of 2/);
});

test('choosing an improvement: later, or one of them and the blueprint that gets it', async () => {
  const { p, c } = await campaign(), [ship] = c.state.fleet;
  const shown = (id: string) => p.html('id="campaign"').includes(`id="${id}"`);
  assert.ok(!shown('map-improve'));
  c.state.offers = [['bunks', 'armor', 'mass'], ['engine']];
  p.game.render();
  assert.ok(shown('map-improve'));
  p.game.campaign.showImprovements('');
  assert.match(p.text('campaign'), /Extra bunks.*Mass production/);
  assert.ok(!shown('improve-ships'), 'first which one');
  p.press('Enter'); // (for the buttons, not the map)
  assert.equal(c.state.turn, 1);
  p.press('Escape');
  assert.ok(!shown('improve-bunks'));
  p.game.campaign.showImprovements('');
  p.game.campaign.showImprovements('bunks');
  assert.match(p.text('improve-ships'), /Room for 3 more/);
  p.game.campaign.improve(ship.id);
  assert.deepEqual(c.state.improved, { [ship.id]: ['bunks'] });
  assert.equal(p.game.campaign.improving, '', 'on to the second choice');
  assert.match(p.text('announcer'), /The Iron Swarm has Extra bunks now\. Improve a blueprint\. Bigger engine: 25% more thrust/, 'a screen reader hears both');
  p.game.campaign.showImprovements('engine');
  p.game.campaign.improve(ship.id);
  assert.equal(p.game.campaign.improving, null);
  assert.match(p.text('announcer'), /The Iron Swarm has Bigger engine now\. Turn 1\./);
  p.press('Escape');
  p.press('Enter');
  assert.doesNotMatch(p.text('announcer'), /has Bigger engine now/, 'once');
  assert.match(p.text('fleet'), /Extra bunks ?Bigger engine/, 'its card shows them');
  assert.equal(p.game.campaign.kept!.improvementsOf(ship.id).length, 2, 'and it is kept');
});

test('the list of improvements never stands in the way of a battle, a hex, or the end of the turn', async () => {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  c.state.offers = [['mass'], ['mass']];
  c.state.improved = { chrome_raider: ['engine', 'gyros'], starwing_brawler: ['engine', 'gyros'] };
  p.game.campaign.showImprovements('mass');
  assert.match(p.text('improve-ships'), /Room for 3 more.*Room for 1, and it takes 2/);
  p.game.campaign.pointAt({ row: 0, col: 0 });
  assert.equal(p.game.campaign.improving, null, 'a click on the map closes it');
  p.game.campaign.pointAt(planet);
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  p.game.setMode('campaign');
  p.press('Enter');
  assert.match(p.text('campaign'), /Fly the battle/, 'a battle that waits comes first');
  assert.ok(!p.html('id="campaign"').includes('id="map-improve"'));
  p.game.campaign.run!.state.battle = null;
  p.game.campaign.showImprovements('mass');
  p.game.campaign.improve('iron_swarm');
  assert.equal(p.game.campaign.improving, null, 'nothing can take the second one');
  const { turn } = p.game.campaign.run!.state;
  p.game.campaign.pointAt({ row: 0, col: 0 });
  p.game.campaign.run!.state.acted = true;
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, turn + 1);
});

test('why a blueprint can\'t take an improvement', async () => {
  const { p, c } = await campaign();
  c.state.offers = [['stripped']];
  c.state.improved = { iron_swarm: ['stripped'], chrome_raider: ['mass', 'engine'], starwing_brawler: ['mass'] };
  p.game.campaign.showImprovements('stripped');
  assert.match(p.text('improve-ships'), /Iron Swarm.*Has it already.*Chrome Raider.*No room left/);
  c.state.offers = [['mass']];
  p.game.campaign.showImprovements('mass');
  assert.match(p.text('improve-ships'), /Starwing Brawler.*Has it already/);
});

test('a signature says whose it is, and is offered to no other blueprint', async () => {
  const { p, c } = await campaign();
  c.state.offers = [['signature:chrome_raider', 'engine']];
  p.game.campaign.showImprovements('');
  assert.match(p.text('campaign'), /Proximity fuses for the Chrome Raider/);
  assert.doesNotMatch(p.html('id="improve-signature:chrome_raider"'), /<svg/, 'with its picture for an icon');
  assert.match(p.html('id="improve-engine"'), /<svg/);
  assert.match(p.text('announcer'), /Proximity fuses, only for the Chrome Raider: Blast Shells/);
  p.game.campaign.showImprovements('signature:chrome_raider');
  assert.match(p.text('improve-ships'), /Chrome Raider/);
  assert.doesNotMatch(p.text('improve-ships'), /Iron Swarm/);
  p.game.campaign.improve('chrome_raider');
  assert.match(p.text('fleet'), /Proximity fuses/);
});

test('why a great ship can\'t have a graft is told by the battery that it has in the campaign', async () => {
  const p = await openGame({ tweaks: { 'config/ships/nova_ascendant.json': { secondary: { energyCost: 46 } } } }); // (a Dawnstar's holds 40, and 52 in the campaign)
  p.game.setMode('campaign');
  p.game.campaign.startNew(3);
  const c = p.game.campaign.run!;
  c.state.blueprints.push('dawnstar_battleship');
  c.state.improved = { dawnstar_battleship: ['signature:dawnstar_battleship'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  p.assertSays('improve-ships', 'Dawnstar Battleship', 'Its Fast capacitors needs its own special');
});

test('a graft says whose special it is, what it takes the place of, and why a blueprint can\'t have it', async () => {
  const { p, c } = await campaign();
  c.state.blueprints.push('nova_ascendant', 'talon_interceptor');
  c.state.improved = { talon_interceptor: ['signature:talon_interceptor'], starwing_brawler: ['graft:chrome_raider'] };
  c.state.offers = [['graft:nova_ascendant', 'engine']];
  p.game.campaign.showImprovements('graft:nova_ascendant');
  assert.match(p.text('campaign'), /Graft: Nova Bomb from the Nova Ascendant.*A bomb that goes off near an enemy.*the room of 2/);
  assert.match(p.html('id="improve-graft:nova_ascendant"'), /data-tip-ship="nova_ascendant"/, 'the card says what it does');
  assert.match(p.text('announcer'), /Nova Bomb, a graft from the Nova Ascendant/);
  const list = p.text('improve-ships');
  assert.match(list, /Iron Swarm.*Its battery is too small for that/);
  assert.match(list, /Chrome Raider.*In place of Jump Drive/);
  assert.doesNotMatch(list, /Nova Ascendant/);
  // (A mod need not name a special.)
  const own = p.game.shipById('chrome_raider')!.secondary!, { name } = own;
  own.name = '';
  p.game.campaign.showImprovements('graft:nova_ascendant');
  assert.match(p.text('improve-ships'), /Chrome Raider.*In place of its own special/);
  own.name = name;
  c.state.offers = [['graft:chrome_raider', 'engine']];
  p.game.campaign.showImprovements('graft:chrome_raider');
  assert.match(p.text('improve-ships'), /Starwing Brawler.*Has a graft already/);
  assert.match(p.text('improve-ships'), /Talon Interceptor.*Its Rock drill needs its own special/);
  c.state.improved.starwing_brawler = ['graft:gone'];
  c.rules.blueprints.room = 5;
  p.game.render();
  assert.match(p.text('improve-ships'), /Starwing Brawler.*Has a graft already/, 'though its ship is not there now');
  c.rules.blueprints.room = 3;
  p.game.campaign.improve('iron_swarm');
  assert.match(p.text('fleet'), /Jump Drive/);
  assert.match(p.html('id="fleet"'), /title="Jump Drive, a graft from the Chrome Raider: In place of its own special"/);
  assert.match(c.builtOf('iron_swarm').description!, /special of the Chrome Raider/);
});

test('what a station gives, once the ark has been there', async () => {
  const { p, c } = await campaign(), station = arkAt(p, c, 'station');
  station.guards = [[]];
  station.visited = true;
  p.game.render();
  assert.match(p.text('campaign'), /an improvement of a blueprint/);
  p.game.campaign.pointAt(c.state.flagship);
  assert.equal([...p.html('id="hex-info"').matchAll(/Scans: \d of 2/g)].length, c.state.escorts.filter((id) => c.scansOf(id)).length, 'the flagship can not be scanned');
});

test('a quest from the call to its end: the panel says what to do next, where, and what came of it', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'smugglers-run' };
  p.game.render();
  assert.match(p.text('hex-info'), /Smuggler's run.*Take this across for me.*Time ?5 turns/);
  assert.match(p.text('announcer'), /Time: 5 turns/);
  p.press('Space');
  assert.match(p.text('announcer'), /Smuggler's run: taken on\./);
  const [q] = c.state.quests!;
  assert.match(p.text('quests'), /Your quests, 1 of 2 ?Smuggler's run ?5 turns left ?Bring the cargo across/);
  assert.equal(p.text('map-end'), 'End turn (Enter)', 'the ark can go on');
  p.game.campaign.pointAt(q.at);
  assert.match(p.text('hex-info'), /^Smuggler's run ?Bring the cargo across/);
  Object.assign(c.state, { ark: { row: q.at.row, col: q.at.col - 1 }, moved: 0, acted: false });
  p.game.render();
  p.press('Space');
  assert.match(p.text('hex-info'), /Hand it over ?The buyer pays in metal\. ?Open it/);
  assert.match(p.text('announcer'), /Hand it over: The buyer pays in metal\. Open it: /);
  c.state.turn = q.until;
  p.game.render();
  assert.match(p.text('quests'), /Last turn/);
  const { metal } = c.state;
  p.press('Space');
  assert.deepEqual([c.state.metal, c.state.quests], [metal + 80, []]);
  assert.equal(p.text('map-news'), 'Smuggler\'s run: done. You got 80 metal.');
  assert.ok(!p.html('id="campaign"').includes('id="quests"'));
});

test('the news names a Kraken that comes for the egg, and the panel says where it is headed', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  c.state.places = [call];
  Object.assign(c.state, { alarm: 0, noticed: [] });
  c.state.terrain = [{ kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] }];
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  p.game.render();
  p.press('Space');
  const [kraken] = c.state.places;
  assert.equal(p.text('map-news'), `The egg: taken on. The ${kraken.name} is after the ark!`);
  p.game.campaign.pointAt(kraken);
  assert.match(p.text('hex-info'), new RegExp(`^${kraken.name}.*Headed for ?the ark, 2 turns away`));
  // The ark goes for it: seen, that needs no words.
  Object.assign(kraken, { row: c.state.ark.row, col: c.state.ark.col + 1 });
  const at = { row: kraken.row, col: kraken.col }, away = structuredClone(c.state);
  assert.equal(c.move(at), true);
  // Unseen, or as it comes to the ark, it has its name in the news.
  Object.assign(c.state, structuredClone(away), { seen: [] });
  assert.match(outcomeText(c.move(at) as Outcome, (id) => p.game.shipById(id), c.rules.quests.list), new RegExp(`The ${kraken.name} is in the ark's way!`));
  Object.assign(c.state, away);
  p.game.campaign.onMap((x) => x.endTurn());
  assert.equal(p.text('map-news'), `The ${kraken.name} has caught the ark!`);
  // The battle calls it that too.
  const [name] = [kraken.name];
  p.press('Space');
  const world = p.game.world!;
  assert.deepEqual(world.ships.map((_, i) => p.game.playerName(i)), ['You', 'Wing 2', 'Wing 3', name]);
  lose(p, 3);
  assert.match(p.text('over'), new RegExp(`Your fleet.*The ${name}`));
  assert.doesNotMatch(p.text('over'), /Dominion/);
  p.tick(60);
  p.press('Enter');
  // Later ones are told as the turn begins.
  Object.assign(c.state, structuredClone(away), { places: [], turn: away.turn + 1 });
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('map-news'), /^The \w+ Kraken is after the ark!$/);
});

test('the odd rule of the next battle stands with the quest that brings it', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  c.state.terrain = []; // (what else is there would be told too)
  call.quest = { id: 'improbable-cargo', ship: 'golden_improbability' };
  p.game.render();
  p.press('Space');
  assert.match(p.text('quests'), new RegExp(`3 turns left ?Keep the cargo aboard.*Next battle: ${oddityOf(c)!.name}\\.`));
  assert.match(p.text('hex-info'), /^Empty space/, 'there is nothing to do for it anywhere');
  // Other quests say nothing of the rule.
  const [cargo] = c.state.quests!, patrol = c.state.places.find((x) => c.kindOf(x).id === 'patrol')!;
  c.state.quests!.push({ id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: 9 });
  p.game.render();
  assert.equal(p.text('quests').match(/Next battle/g)!.length, 1);
  // The last turn is no reason to hurry.
  cargo.held = c.state.turn + 1;
  c.state.quests = [cargo];
  p.game.render();
  assert.match(p.text('quests'), /1 turn left/);
  assert.ok(!p.html('id="quests"').includes('text-error'));
  // Whoever is caught reads the rule before the fight.
  const { row, col } = c.state.ark, rule = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col + 1, goal: { row, col } }];
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('hex-info'), new RegExp(`^Caught!.*Odd rule ?${rule.name}\\. ${rule.text}`));
  assert.ok(p.text('announcer').includes(`Odd rule: ${rule.name}.`), 'for screen readers too');
  // The same for who runs into somebody unseen.
  c.settle([c.state.fleet.map((s) => s.crew), [1]]);
  Object.assign(c.state, { quests: [{ ...cargo, step: 0, held: c.state.turn + 2 }], seen: [], noticed: [], moved: 0, acted: false, ark: { row, col }, places: [{ ...patrol, row, col: col + 1 }] });
  p.game.campaign.onMap((x) => x.move({ row, col: col + 1 }));
  assert.ok(c.state.battle && !c.caughtBy);
  assert.match(p.text('hex-info'), new RegExp(`^Patrol.*Odd rule ?${oddityOf(c)!.name}`));
});

test('the tournament on the panel: what it costs, who is next, how the ship is, and the way out', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  c.state.terrain = []; // (what else is there would be told too)
  call.quest = { id: 'tournament' };
  p.game.render();
  assert.doesNotMatch(p.text('hex-info'), /rare|part|ark/i, 'the prize is not told');
  p.press('Space');
  const [q] = c.state.quests!;
  const { fleet } = c.state;
  c.state.fleet = [];
  p.game.render();
  assert.match(p.text('map-panel'), /You have no ships to fight with/, 'before anybody pays');
  Object.assign(c.state, { fleet, metal: 3 });
  p.game.render();
  assert.match(p.text('map-panel'), /You need 15 metal for this\./);
  c.state.metal = 20;
  p.game.render();
  assert.equal(p.text('map-quest-tournament').replace(/ ?\(Space\)/, ''), 'Enter the tournament (15 metal)');
  const { give } = stepOf(c, q), { metal } = give!;
  give!.metal = 0;
  p.game.render();
  assert.match(p.text('map-quest-tournament'), /^Enter the tournament( ?\(Space\))?$/);
  give!.metal = metal;
  p.press('Space');
  assert.match(p.text('hex-info'), /Round ?1 of 3 ?You enter ?the Iron Swarm, 8 of 8 crew/);
  assert.doesNotMatch(p.text('map-panel'), /Walk away/);
  assert.equal(c.fightFor(q), true);
  p.game.campaign.news = c.settle([[3], [0]], 1);
  p.game.render();
  assert.match(p.text('hex-info'), /Round ?2 of 3 ?Your ship ?the Iron Swarm, 3 of 8 crew/);
  assert.match(p.text('quests'), /Round 2 of 3 is next, for the Iron Swarm, 3 of 8 crew\./);
  assert.match(p.text('map-leave-tournament'), /Walk away with your ship/);
  assert.match(outcomeText({ ...nothing(), quests: [{ id: q.id, how: 'next', rounds: { won: 1, of: 3 } }] }, () => undefined, c.rules.quests.list), /The tournament: round 1 of 3 is won\./);
  assert.equal(battleResult(c, 'won').sub, '3 ships left.');
  const [raider, brawler] = c.state.fleet, patrol = { ...c.state.places.find((x) => c.kindOf(x).id === 'patrol')!, row: q.at.row, col: q.at.col }, all = c.state.places;
  Object.assign(c.state, { fleet: [], places: [...all, patrol], acted: false });
  p.game.render();
  assert.doesNotMatch(p.text('map-panel'), /no ships/i);
  assert.match(p.text('fleet'), /No others\. Build some\./);
  assert.match(battleResult(c, 'lost').sub, /^The ark falls back\.$/);
  assert.deepEqual(battleResult(c, 'drawn'), { title: 'Nobody is left', sub: 'The ark falls back.' });
  assert.match(keptCampaignNews({ campaign: { kept: c } } as Parameters<typeof keptCampaignNews>[0]), /^Turn 1\. 1 ship,/);
  c.state.fleet = [raider, brawler];
  c.state.places = all;
  Object.assign(q.entered!, { name: 'Plan B' });
  c.fightFor(q);
  p.game.render();
  assert.match(p.text('hex-info'), /Your ship ?Plan B, the Iron Swarm, 3 of 8 crew/, 'also during the battle');
  p.game.campaign.news = c.settle([[2], [0]], 1);
  delete q.entered!.name;
  for (const f of c.state.fleet) f.name = 'Taken';
  c.state.waiting = [{ name: 'Last Word', wins: 5 }];
  p.game.campaign.onMap((x) => walkAway(x, x.state.quests![0]));
  assert.match(p.text('map-news'), /The tournament: you walked away\. The Iron Swarm is back\. Last Word flies the Iron Swarm now\./, 'who waited gets it at once');
});

test('the ghost signal on the panel: the hexes it could come from, the readings, and a button for another', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'ghost-signal' };
  p.game.render();
  p.press('Space');
  const [q] = c.state.quests!, n = couldBe(c, q).length, { away } = q.readings![0];
  assert.match(p.text('quests'), new RegExp(`1 reading so far\\. It could come from ${n} hexes\\. All of them are as far from here`));
  assert.match(p.text('hex-info'), new RegExp(`Signal ?${away} hexes away from here`));
  assert.ok(!p.buttons('map-panel').some((b) => /Take a reading/.test(b)), 'nothing more to hear from here');
  p.game.campaign.pointAt(lookAt(c, q));
  p.game.render();
  assert.match(p.text('hex-info'), new RegExp(`Signal ?it could come from here, or from ${n - 1} other hexes`));
  assert.match(p.text('announcer'), /Signal: it could come from here/);
  c.state.places = [];
  c.state.noticed = [];
  const tells = (h: { row: number; col: number }) => new Set(couldBe(c, q).map((one) => hexDistance(one, h))).size > 1;
  const leaves = (h: { row: number; col: number }) => couldBe(c, q).filter((one) => hexDistance(one, h) === hexDistance(q.signal!, h)).length; // (more than one)
  q.signal = couldBe(c, q)[2];
  const to = c.hexes.find((h) => c.canMove(h) && tells(h) && leaves(h) > 1 && !couldBe(c, q).some((one) => sameHex(one, h)))!;
  p.game.campaign.onMap((x) => x.move(to));
  p.game.render(); // (the panel follows the ark)
  assert.equal(p.text('map-read-ghost-signal').replace(/ ?\(Space\)/, ''), 'Take a reading');
  assert.doesNotMatch(p.text('quests'), /as far from here/);
  p.press('Space');
  assert.equal(q.readings!.length, 2);
  assert.doesNotMatch(p.text('quests'), /as far from here/, 'not of the hex where it has just been told');
  assert.match(p.text('map-news'), /Ghost signal: it is \d hexes? away, and could come from (only one hex|\d+ hexes)\./);
  q.readings = c.hexes.filter((h) => !sameHex(h, q.signal!)).map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
  p.game.campaign.pointAt(q.signal!);
  p.game.render();
  assert.match(p.text('hex-info'), /Signal ?it has to come from here/);
  assert.match(p.text('quests'), /It can only come from one hex now\./);
});

test('the ghost signal when the ark is caught, and beside a way through, which Space goes for', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'ghost-signal' };
  p.game.render();
  p.press('Space');
  const [q] = c.state.quests!, tells = (h: { row: number; col: number }) => new Set(couldBe(c, q).map((one) => hexDistance(one, h))).size > 1;
  Object.assign(c.state, { places: [], noticed: [] });
  const [here, there] = c.hexes.filter((h) => tells(h) && !couldBe(c, q).some((one) => sameHex(one, h)) && !sameHex(h, c.state.flagship));
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.leads)!.id, hexes: [here, there] }];
  Object.assign(c.state, { ark: here, from: here, moved: 0, acted: false });
  for (const h of [here, there]) c.uncover(h);
  p.game.campaign.pointAt(here);
  p.game.render();
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Go back through (Space)', 'Take a reading']);
  c.state.battle = 'flagship';
  p.game.render();
  assert.match(p.text('quests'), /reading so far/);
  assert.doesNotMatch(p.text('quests'), /as far from here/);
});

test('two signals at once are told apart', async () => {
  const { p, c } = await campaign(), one = c.rules.quests.list.find((q) => q.id === 'ghost-signal')!;
  c.rules.quests.list.push({ ...one, id: 'second', name: 'Second signal' });
  try {
    Object.assign(c.state, { places: [], noticed: [], terrain: [] });
    for (const id of ['ghost-signal', 'second']) takeOn(c, { id }, c.state.ark);
    p.game.campaign.pointAt(c.state.ark);
    p.game.render();
    assert.match(p.text('hex-info'), /Signal ?Ghost signal: \d hexes away from here\. Second signal: \d hexes away from here/);
    const to = c.hexes.find((h) => c.canMove(h) && c.state.quests!.every((q) => !couldBe(c, q).some((a) => sameHex(a, h)) && new Set(couldBe(c, q).map((a) => hexDistance(a, h))).size > 1))!;
    p.game.campaign.onMap((x) => x.move(to));
    p.game.render();
    assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Take a reading: Ghost signal (Space)', 'Take a reading: Second signal']);
  } finally { c.rules.quests.list.pop(); }
});

test('lending a ship, and what the panel says of a quest that can\'t go on', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!;
  c.state.terrain = []; // (what else is there would be told too)
  call.quest = { id: 'trojan-freighter', target: { row: planet.row, col: planet.col } };
  const [mine] = c.state.fleet;
  p.game.render();
  assert.match(p.text('hex-info'), new RegExp(`We carry food to ${planet.name}`));
  p.press('Space');
  c.state.fleet = [mine];
  p.game.render();
  assert.match(p.text('campaign'), /You can't lend your last ship/);
  assert.doesNotMatch(p.text('campaign'), /Lend the/);
  c.state.fleet.push({ id: 'chrome_raider', crew: 5 });
  p.game.render();
  assert.equal(p.text('map-lend-iron_swarm'), 'Lend the Iron Swarm');
  p.press('Space');
  assert.equal(battleResult(c, 'won').sub, '1 ship left.', 'not the one that is away');
  assert.match(p.text('quests'), /Back in 3 turns ?The Chrome Raider is away\./);
  assert.match(p.text('hex-info'), /^Empty space/, 'nothing to do for it there meanwhile');
  for (let i = 0; i < 3; i++) { c.state.places = c.state.places.filter((x) => !c.kindOf(x).moves); p.game.campaign.onMap((x) => x.endTurn()); }
  assert.match(p.text('map-news'), new RegExp(`Trojan freighter: done\\. The Chrome Raider is back\\. Those who guard ${planet.name} are short of crew now\\.`));
  p.game.campaign.pointAt(planet);
  planet.visited = true;
  p.game.render();
  assert.match(p.text('hex-info'), /ships? to beat, short of crew/);
});

test('the battle of a quest is flown from the map, and losing it is told', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'borrowed-wings', ship: 'mire_leech' };
  p.game.render();
  assert.match(p.text('hex-info'), /coming for our Mire Leech/);
  p.press('Space');
  c.state.fleet = [];
  p.game.render();
  assert.equal(p.text('map-quest-borrowed-wings'), 'Fly it (Space)', 'also without a ship of its own');
  p.press('Space');
  assert.equal(p.game.world!.ships[0].cfg.id, 'mire_leech');
  lose(p, 0);
  assert.match(p.text('over'), /Borrowed wings: The Mire Leech is gone\./);
});

test('a quest whose battle nobody comes home from has failed, and the ark falls back', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), ships = c.state.fleet.length;
  call.quest = { id: 'borrowed-wings', ship: 'mire_leech' };
  p.press('Space');
  p.press('Space');
  p.game.startsIn = 0;
  p.destroy(...p.game.world!.ships.keys());
  assert.equal(c.state.fleet.length, ships, 'the fleet was not in it');
  assert.match(p.text('over'), /^Nobody is left ?The ark falls back\./);
});

test('a quest\'s hex says who is there now, and that a battle takes ships', async () => {
  const { p, c } = await campaign(), patrol = arkAt(p, c, 'patrol');
  const quest = { id: 'old-friends', ship: 'mire_leech', step: 1, at: { row: patrol.row, col: patrol.col }, until: 9, guards: ['iron_swarm'] };
  c.state.quests = [quest];
  c.state.ark = { row: 0, col: 0 };
  p.game.campaign.pointAt(quest.at);
  assert.match(p.text('hex-info'), /^Patrol/);
  // The same as where nobody is, if the player can't see them: they are a secret.
  c.state.seen = [];
  p.game.render();
  assert.match(p.text('hex-info'), /^Old friends/);
  // Once the ark is there it is about the quest first.
  Object.assign(c.state, { ark: quest.at, seen: [quest.at.row * c.rules.map.width + quest.at.col] });
  p.game.render();
  assert.match(p.text('hex-info'), /^Old friends.*Attack the patrol ?30 metal, \d ships? to beat/);
  c.state.ark = { row: 0, col: 0 };
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.ark = quest.at;
  p.game.render();
  assert.match(p.text('hex-info'), /^Old friends/);
  assert.equal(p.text('map-quest-old-friends'), 'Win it back (Space)');
  c.state.fleet = [];
  p.game.render();
  assert.match(p.text('campaign'), /You have no ships to fight with/);
});

test('what an unvisited call is about stays a secret', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call');
  call.quest = { id: 'lifeboat' };
  call.visited = false;
  c.state.ark = { row: call.row, col: call.col - 1 };
  p.game.campaign.pointAt(call);
  assert.doesNotMatch(p.text('hex-info'), /Lifeboat/);
});

test('a duel that is won is won, even if both ships are gone; and docks don\'t keep a ship away', async () => {
  const { p, c } = await campaign(), patrol = arkAt(p, c, 'patrol');
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.fleet = Array.from({ length: c.rules.ark.docks + 2 }, () => ({ id: 'iron_swarm', crew: 5 }));
  c.state.quests = [{ id: 'last-duel', ship: 'kharr_raptor', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  p.game.render();
  assert.match(p.text('fleet'), new RegExp(`Your fleet, ${c.rules.ark.docks + 2} ships, ${c.rules.ark.docks} docks`));
  p.press('Space');
  lose(p, 0, 1);
  assert.deepEqual(p.game.world!.winners(), []);
  assert.match(p.text('over'), /Battle won/);
  assert.match(p.html('id="over"'), /--color-crew/);
  assert.equal(c.state.quests[0].step, 2);
});

test('names stand in all of a quest\'s texts and buttons', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!, card = c.rules.quests.list.find((q) => q.id === 'last-duel')!;
  c.state.terrain = []; // (what else is there would be told too)
  card.steps[1].fight!.name = 'Win the {ship} at {place}';
  card.steps[2].choose![0].name = 'Give the {ship} to {place}';
  card.failed = 'The {ship} has left {place}.';
  const q = { id: 'last-duel', ship: 'kharr_raptor', target: { row: planet.row, col: planet.col }, step: 1, at: { row: call.row, col: call.col }, until: c.state.turn, guards: [] };
  c.state.quests = [q];
  p.game.render();
  assert.equal(p.text('map-quest-last-duel'), `Win the Kharr Raptor at ${planet.name} (Space)`);
  q.step = 2;
  p.game.render();
  assert.equal(p.text('map-quest-last-duel-0'), `Give the Kharr Raptor to ${planet.name} (Space)`);
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('map-news'), new RegExp(`The last duel: The Kharr Raptor has left ${planet.name}\\.`));
});

test('a call says why it can\'t be answered', async () => {
  const { p, c } = await campaign(), call = arkAt(p, c, 'call'), quest = { step: 0, at: { row: 0, col: 0 }, until: 9 };
  call.quest = { id: 'lifeboat' };
  c.state.quests = [{ ...quest, id: 'smugglers-run' }, { ...quest, id: 'old-friends', ship: 'mire_leech' }];
  p.game.render();
  assert.match(p.text('campaign'), /You have 2 quests already/);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
  c.state.quests = [];
  delete call.quest;
  p.game.render();
  assert.match(p.text('hex-info'), /Nobody is calling any more/);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('the crew flies in the player\'s place, if they say so', async () => {
  const { p, c } = await campaign();
  p.game.campaign.setWhoFlies('crew');
  assert.doesNotMatch(p.text('fleet'), /You\b/);
  arkAt(p, c, 'planet');
  p.press('Space');
  assert.equal(p.game.playerName(0), 'Wing 1');
  const { x, y } = p.game.world!.ships[0];
  p.tick(120);
  assert.notDeepEqual([p.game.world!.ships[0].x, p.game.world!.ships[0].y], [x, y]);
  assert.ok(!p.game.fightCrowd!.some((s) => s.human));
});

test('a battle that is left half way waits on the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.press('Space');
  p.tick(30);
  p.press('Escape');
  assert.match(p.text('pause'), /Leave the battle/);
  p.game.quitMatch();
  assert.equal(p.game.state, 'menu');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual(p.buttons('map-panel').slice(0, 1), ['Fly the battle (Space)']);
  p.tick(60);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

test('the flagship beaten wins the campaign, and the next one is new', async () => {
  const { p, c } = await campaign();
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  p.game.render();
  assert.match(p.buttons('map-panel')[0], /^Attack the flagship/);
  p.press('Space');
  const { ships, sides } = p.game.world!;
  assert.ok(ships[3].cfg.crew > 100, 'stronger than the ship it is made of');
  lose(p, ...ships.flatMap((_, i) => (sides[i] ? [i] : [])));
  assert.match(p.text('over'), /^The galaxy is free!/);
  assert.equal(p.buttons('over')[0], 'New campaign (Enter)');
  p.game.showMenu();
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, 1);
});

test('the map tells that the flagship hunts the ark, where it is headed, and that it has caught it', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark, told = () => p.text('hex-info');
  Object.assign(c.state, { places: [], terrain: [], alarm: c.rules.alarm.max, flagship: { row, col: col + 4 }, spotted: { row, col } });
  p.game.campaign.pointAt(c.state.flagship);
  assert.match(told(), /^The flagship ?The alarm is full: it leaves home/);
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('map-news'), /The alarm is full: the flagship has left home to hunt you down!/);
  p.game.campaign.pointAt(c.state.flagship);
  assert.match(told(), /^The flagship ?It has left home, and it hunts the ark\..*Headed for ?the ark, 4 turns away/);
  assert.match(p.text('map-end'), /^End turn/);
  for (let i = 0; i < 4; i++) { assert.equal(c.state.battle, null); p.game.campaign.onMap((x) => x.endTurn()); }
  assert.match(p.text('map-news'), /The flagship has caught the ark!/);
  assert.match(told(), /^Caught! ?The flagship has caught the ark\./);
  assert.equal([...p.html('id="hex-info"').matchAll(/Scans: \d of 2/g)].length, c.state.escorts.filter((id) => c.scansOf(id)).length, 'it can not be scanned here either');
  assert.match(p.buttons('map-panel')[0], /^Fly the battle/);
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.battle], ['playing', 'flagship']);
});

test('the flagship catches an ark with no ship left: it is lost without a battle', async () => {
  const { p, c } = await campaign(), cues: string[] = [];
  p.game.playResult = (cue) => cues.push(cue);
  p.game.tally = withResult(NO_TALLY, 0); // a duel before the campaign
  arkAt(p, c, 'planet'); // a battle before it, which isn't what the result is about
  p.press('Space');
  lose(p, ...p.game.world!.ships.keys());
  p.tick(60);
  p.press('Enter');
  const { state } = p.game.campaign.run!, { row, col } = state.ark;
  Object.assign(state, { alarm: c.rules.alarm.max, fleet: [], places: [], terrain: [], flagship: { row, col: col + 1 }, hunt: { goal: { row, col } } });
  p.game.render();
  let cleared = false;
  p.game.renderer.reset = () => { cleared = true; };
  p.press('Enter');
  assert.ok(cleared, 'the ships of the last battle are gone from behind the result');
  assert.match(p.text('over'), /^The ark is lost ?The flagship finished it on turn 2\./);
  assert.doesNotMatch(p.text('over'), /Your fleet|Watch replay/);
  assert.deepEqual([p.game.world, cues.at(-1)], [null, 'over.loss']);
  assert.match(p.text('announcer'), /The ark is lost/);
  assert.doesNotMatch(p.text('announcer'), /Score:/, 'the score of the duels before it');
  assert.match(p.html('id="hud"'), /hidden/);
  p.tick(60);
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

test('without a ship nothing is offered that may be guarded, and the panel says why', async () => {
  const { p, c } = await campaign(), noShips = /You have no ships to fight with\. Build one first\./;
  c.state.fleet = [];
  const derelict = arkAt(p, c, 'derelict');
  for (const ambush of [[], ['iron_swarm']]) {
    derelict.guards[1] = ambush;
    p.game.render();
    assert.match(p.text('map-panel'), noShips);
    assert.equal(p.buttons('map-panel').some((b) => b.startsWith('Board it')), false);
    assert.equal(c.act(1), null);
  }
  assert.match(p.buttons('map-panel')[0], /^Strip it for metal/);
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.pointAt(c.state.ark);
  assert.match(p.text('map-panel'), noShips);
});

test('the button on ships of the Dominion attacks them from beside them, and without a ship the panel says why there is none', async () => {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1 });
  Object.assign(c.state, { places: [patrol], terrain: [] });
  const { fleet } = c.state;
  c.state.fleet = [];
  p.game.campaign.pointAt(patrol);
  assert.match(p.text('map-panel'), /You have no ships to fight them with, and the ark can't get past them\./);
  assert.equal(p.buttons('map-panel').some((b) => /^(Move|Attack)/.test(b)), false);
  c.state.fleet = fleet;
  p.game.render();
  assert.match(p.buttons('map-panel')[0], /^Attack the patrol/);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

test('the flagship can be attacked from beside it, and without a ship the panel says why not', async () => {
  const { p, c } = await campaign(), { row, col } = c.state.ark, { fleet } = c.state;
  Object.assign(c.state, { places: [], terrain: [], flagship: { row, col: col + 1 }, seen: [], fleet: [] });
  p.game.campaign.pointAt(c.state.flagship);
  assert.match(p.text('map-panel'), /You have no ships to fight them with/);
  c.state.fleet = fleet;
  p.game.render();
  assert.match(p.buttons('map-panel')[0], /^Attack the flagship/);
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.battle], ['playing', 'flagship']);
});

test('ships that the ark runs into are shown on the map first, and fought from there', async () => {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1 });
  Object.assign(c.state, { places: [patrol], terrain: [], seen: [] });
  p.game.campaign.pointAt(patrol);
  assert.match(p.buttons('map-panel')[0], /^Move here/);
  p.press('Space');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  assert.match(p.text('map-panel'), /Ships of the Dominion are in the ark's way!/);
  assert.match(p.buttons('map-panel')[0], /^Fly the battle/);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
});

/** The panel shows a planet in the middle of the map with three guards, of whom two fight at a time. */
async function atGarrison(): Promise<BareGame> {
  const { p, c } = await campaign(), planet = arkAt(p, c, 'planet');
  Object.assign(planet, { col: 6, guards: planet.guards.map(() => ['iron_swarm', 'chrome_raider', 'mire_leech']) });
  Object.assign(c.rules, { enemyWing: { two: 0.5, three: 0.85 } });
  c.state.places = [planet];
  c.state.ark = { row: planet.row, col: 5 };
  p.game.campaign.pointAt(planet);
  return p;
}

/** The ships in the panel, as [their ids, whether they are dimmed]. */
const shipsShown = (p: BareGame): [string, boolean][] => [...p.html('id="hex-info"').matchAll(/<li data-tip-ship="(\w+)"[^>]*class="([^"]*)"/g)].map(([, id, look]) => [id, look.split(' ').includes('opacity-60')]);

test('the panel says how many ships fight at once', async () => {
  const p = await atGarrison();
  assert.equal(p.text('at-once'), 'Two of three fight at a time, against three of yours');
});

test('the ships that wait are dimmed, after those that fight', async () => {
  assert.deepEqual(shipsShown(await atGarrison()), [['iron_swarm', false], ['chrome_raider', false], ['mire_leech', true]]);
});

test('a screen reader hears how many fight at a time', async () => {
  const p = await atGarrison();
  p.assertSays('announcer', 'Mire Leech. Two of three fight at a time, against three of yours.');
});

test('the flagship has no stat card, which would be of an ordinary ship of its kind', async () => {
  const { p, c } = await campaign();
  p.game.campaign.pointAt(c.state.flagship);
  const [, ships] = p.html('id="hex-info"').split('Ships there');
  assert.equal([...ships.matchAll(/<li[^>]* title=/g)].length, 1 + c.state.escorts.length);
  assert.equal([...ships.matchAll(/data-tip-ship/g)].length, c.state.escorts.length);
});

test('a campaign that the rules in use don\'t allow stays kept, and the menu says so', async () => {
  const { p } = await campaign(), { game } = p, text = localStorage.getItem(KEPT), own = game.config;
  game.showMenu();
  play(p, { ...own, campaign: { ...own.campaign, map: { ...own.campaign.map, width: 15 } } });
  assert.match(p.text('campaign-panel'), /doesn't fit the ships and rules in use now\. It stays kept: if your tweaks have changed since, put them back .* If not, the game itself has changed\./);
  p.tick(60);
  const demo = game.world;
  p.press('Enter');
  assert.equal(game.world, demo, 'the fight behind the menu goes on');
  assert.deepEqual([game.overlay, localStorage.getItem(KEPT)], ['menu', text]);
  play(p, own);
  assert.match(p.text('campaign-panel'), /Turn 1\. 3 ships/);
});

test('a battle won while a tweak takes a ship away: the campaign is kept, not begun again', async () => {
  const { p, c } = await campaign(), { game } = p, planet = arkAt(p, c, 'planet'), own = game.config;
  p.press('Space');
  lose(p, ...planet.guards[0].map((_, i) => 3 + i));
  const text = localStorage.getItem(KEPT);
  game.ownConfig = { ...game.ownConfig, ships: own.ships.filter((s) => s.id !== 'chrome_raider') }; // (it waits for the next match)
  game.startMatch();
  assert.deepEqual([game.overlay, localStorage.getItem(KEPT)], ['menu', text]);
});

test('with storage that takes nothing the campaign lasts until the page closes', async (t) => {
  const { p, c } = await campaign(), { game } = p, own = game.config;
  t.mock.method(localStorage, 'setItem', () => { throw new Error('full'); });
  game.campaign.onMap((x) => x.endTurn());
  game.showMenu();
  play(p, { ...own, ships: [...own.ships] });
  assert.equal(game.campaign.kept!.state.turn, 2);
  assert.deepEqual(game.campaign.kept!.state, c.state);
});

test('Continue goes on from what another tab has done since', async () => {
  const { p, c } = await campaign();
  p.game.showMenu();
  localStorage.setItem(KEPT, JSON.stringify({ ...c.state, turn: 9 }));
  p.tick(60);
  p.press('Enter');
  assert.equal(p.game.campaign.run!.state.turn, 9);
});

test('online play leaves the campaign, doesn\'t offer it, and a host\'s tweaks count in it afterwards', async () => {
  const { p } = await campaign(), { game } = p, { config } = game;
  game.showMenu();
  game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
  assert.equal(game.mode, 'duel');
  assert.ok(!game.modes.includes('campaign'));
  game.setMode('campaign');
  assert.equal(game.mode, 'duel');
  const ships = config.ships.filter((s) => s.id !== 'chrome_raider');
  game.ownConfig = { ...game.ownConfig, ships }; // as applyTweaks does
  game.useGameConfig(game.ownConfig);
  game.leaveOnline();
  assert.equal(game.mode, 'campaign');
  assert.match(p.text('campaign-panel'), /doesn't fit/);
});

test('holding "Give it up" ends the campaign, and the menu offers the ways to set off on another', async () => {
  const { p, c } = await campaign(), { game } = p;
  game.campaign.onMap((x) => x.endTurn());
  game.showMenu();
  assert.ok(game.holdButton('newCampaign'));
  p.tick(120);
  assert.equal(game.overlay, 'menu');
  assert.match(p.text('campaign-panel'), /^A new campaign/);
  assert.equal((await openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } })).game.campaign.kept, null);
  p.tick(60);
  p.press('Enter');
  assert.notEqual(p.game.campaign.run?.state.seed, c.state.seed);
});

test('the panel says where ships of the Dominion are headed, and which places they come for', async () => {
  const { p, c } = await campaign(), { ark } = c.state, mine = c.state.places.find((x) => x.kind === 'mine')!, [patrol, other] = c.patrols;
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  const headed = (at: Place) => { p.game.campaign.pointAt(at); return p.text('hex-info'); };
  assert.match(headed(patrol), /Headed for ?empty space, \d+ turns? away/);
  assert.match(p.text('announcer'), /Headed for empty space, \d+ turns? away\./, 'and heard');
  const at = patrol.goal!, { row, col } = mine;
  c.state.seen = [patrol.row * c.rules.map.width + patrol.col];
  assert.match(headed(patrol), /Headed for ?unexplored space/);
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  Object.assign(mine, { row: at.row, col: at.col });
  assert.match(headed(patrol), new RegExp(`Headed for ?${mine.name}, `));
  Object.assign(mine, { row, col });
  const was = { row: other.row, col: other.col };
  Object.assign(other, at);
  assert.match(headed(patrol), /Headed for ?empty space/, 'ships that are there now go on');
  Object.assign(other, was);
  patrol.goal = { ...ark };
  assert.match(headed(patrol), /Headed for ?the ark, \d+ turns? away/);
  c.state.trail = patrol.goal = at;
  assert.match(headed(patrol), /Headed for ?where it last saw the ark/);
  Object.assign(mine, { held: true, guards: [[]] });
  Object.assign(other, { raid: true, goal: { row: mine.row, col: mine.col } });
  const n = c.turnsOf(other);
  assert.ok(headed(other).includes(`${mine.name}, ${n} turn`));
  assert.ok(headed(mine).includes(`raiders get here in ${n} turn`));
  assert.match(factOf(c, mine)!.text, /^Raid in \d+$/);
  c.state.ark = { row: mine.row, col: mine.col };
  assert.ok(headed(other).includes(`${mine.name}, ${n} turn`), 'also with the ark there');
  c.state.ark = ark;
  c.state.seen = [mine.row * c.rules.map.width + mine.col];
  assert.match(headed(mine), /Yours\./, 'nobody knows of raiders out of sight');
});

test('ships that catch the ark are shown on the map first, and fought from there', async () => {
  const { p, c } = await campaign(), [patrol] = c.patrols, { row, col } = c.state.ark;
  Object.assign(patrol, { row, col: col + 1, goal: { row, col } });
  c.state.places = [patrol];
  c.kindOf(patrol).options[0].guards!.chance = 0.5; // (as a mod may have it: they are here now)
  p.game.campaign.pointAt({ row: 0, col: 12 }); // (whatever the player was looking at)
  p.press('Enter');
  assert.deepEqual([p.game.overlay, p.game.state], ['campaign', 'between']);
  assert.match(p.text('map-panel'), /Caught!.*have caught the ark!/);
  assert.match(p.buttons('map-panel')[0], /^Fight them off/);
  assert.equal(p.all('data-tip-ship').length, patrol.guards[0].length + c.state.fleet.length);
  p.press('Space');
  assert.equal(p.game.state, 'playing');
  lose(p, ...patrol.guards[0].map((_, i) => 3 + i));
  assert.match(p.text('over'), /^Battle won/);
});

test('the news of a turn: what was taken, who is on the way and who has caught the ark', () => {
  const ship = () => undefined;
  assert.equal(outcomeText({ taken: ['Rime', 'Iron Shoal'], raids: [{ place: 'Pyros', turns: 1 }], caught: false }, ship, []), 'The Dominion took Rime and Iron Shoal back. Raiders are headed for Pyros: 1 turn away.');
  assert.equal(outcomeText({ taken: [], raids: [], caught: false }, ship, []), '');
});

test('nothing on the map moves away from where it is going when a frame began before the last change', () => {
  assert.deepEqual([frameTime(500, 200), frameTime(500, 516), frameTime(500, 9000)], [0, 0.016, 0.1]);
});

test('the map fits its room, and the hex under the pointer is the one drawn there', () => {
  const map = { width: 14, height: 9 };
  for (const room of [{ width: 940, height: 620 }, { width: 400, height: 900 }, { width: 300, height: 200 }]) {
    const size = mapSize(map, room);
    assert.ok(size.width >= room.width && size.height >= room.height);
    for (const h of hexesOf(map)) {
      const { x, y, hex, flat } = placeOf(h, size);
      assert.ok(x - hex * 0.8 > 0 && x + hex * 0.8 < size.width && y - hex * flat > 0 && y + hex * flat < size.height);
      for (const [dx, dy] of [[0, 0], [0.4, -0.4], [-0.7, 0], [0, 0.8]]) assert.deepEqual(hexAt(map, size, x + dx * hex, y + dy * hex * flat), h);
    }
    assert.equal(hexAt(map, size, -size.hex, 0), null);
  }
});

test('a click on the fact over a place is a click on the place, also where it stands out over the hex behind', () => {
  const map = { width: 14, height: 9 }, size = mapSize(map, { width: 940, height: 620 }), places = [{ row: 0, col: 3 }, { row: 4, col: 6 }, { row: 8, col: 2 }];
  for (const p of places) {
    const { x, y, hex } = placeOf(p, size);
    for (const dx of [-0.5, 0, 0.5]) assert.deepEqual(hexAt(map, size, x + dx * hex, y - 0.8 * hex, places), p);
  }
  for (const h of hexesOf(map)) { const { x, y } = placeOf(h, size); assert.deepEqual(hexAt(map, size, x, y, places), h); }
});

test('the map lies tilted: its far side is smaller and flatter, its rows closer together and level', () => {
  const size = mapSize({ width: 14, height: 9 }, { width: 940, height: 620 }), at = (row: number, col = 0) => placeOf({ row, col }, size);
  for (let row = 1; row < 9; row++) assert.ok(at(row).hex > at(row - 1).hex && at(row).flat > at(row - 1).flat && at(row).flat < 1);
  for (let row = 2; row < 9; row++) assert.ok(at(row).y - at(row - 1).y > at(row - 1).y - at(row - 2).y);
  assert.equal(at(4, 0).y, at(4, 13).y);
  // What is in line on the map is in line on screen.
  const [a, b, c] = [at(0, 2), at(4, 2), at(8, 2)];
  assert.ok(Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) < 1e-6);
});

test('the ark points where it goes on the map, straight up too', () => {
  const from = { x: 3, y: 3 }, way = (x: number, y: number) => headingTo(from, { x: 3 + x, y: 3 + y });
  assert.equal(way(0, 0), null);
  assert.deepEqual([way(0, -2), way(2, 0), way(0, 2)].map((a) => Math.round((Number(a) * 180) / Math.PI)), [0, 90, 180]);
});

test('other ships get other pictures', async () => {
  const { p } = await campaign();
  let cleared = 0;
  p.game.portraits.clear = () => { cleared++; };
  play(p, { ...p.game.config, ships: [...p.game.config.ships] });
  assert.equal(cleared, 1);
});

test('a picture of what the GPU drew: the right way up, and as bright at its soft edges as inside', () => {
  const dim = Math.round(255 * 0.5 ** (1 / 2.2)); // half a white pixel over nothing
  const drawn = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, dim, dim, dim, 128, 0, 0, 0, 0]); // two rows of two, the bottom one first
  assert.deepEqual([...asPicture(drawn, 2)], [255, 255, 255, dim, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0]);
});

test('the list of what makes the ark better: bought with metal, rare parts once there are plans of them', async () => {
  const { p, c } = await campaign();
  c.state.metal = 20;
  p.game.campaign.showList('ark');
  assert.match(p.text('announcer'), /Each works at once, and for good\. You have 20 metal\..* Bigger docks, 15 metal: Room for two more ships in the fleet\./);
  assert.match(p.text('map-panel'), /^Improve the ark ?Done.*You have 20 metal\. Rare parts are out there to be found\. ?Second launch bay.*Longer sensors/);
  assert.doesNotMatch(p.text('map-panel'), /Smelter/);
  c.state.plans = ['smelter'];
  p.game.campaign.buyPart('docks');
  p.game.campaign.buyPart('drive');
  assert.match(p.text('announcer'), /^The ark has this now: Bigger docks\. .*You have 5 metal/);
  assert.doesNotMatch(p.text('announcer'), /Bigger docks, 15/);
  assert.equal(p.game.campaign.list, 'ark', 'the list stays open');
  assert.match(p.text('map-panel'), /You have 5 metal.*Bigger docks ?Room for two more ships in the fleet ?Aboard.*Smelter Rare/);
  p.press('Enter');
  assert.equal(c.state.turn, 1);
  p.press('Escape');
  assert.equal(p.game.campaign.list, null);
  assert.match(p.text('fleet'), /3 of 8 docks/);
});

test('a new ace: its perks are shown after the battle, one is picked, and its card has its name', async () => {
  const { p, c: first } = await campaign();
  for (const s of first.state.fleet) s.wins = 2;
  arkAt(p, first, 'planet');
  p.game.campaign.onMap((x) => x.act(0));
  const { sides } = p.game.world!;
  lose(p, ...sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(300);
  let c = p.game.campaign.run!, [ship] = c.state.fleet;
  assert.match(p.text('battle-news'), new RegExp(`is an ace now: ${ship.name}\\.`));
  p.press('Enter');
  c = p.game.campaign.run!;
  [ship] = c.state.fleet;
  assert.deepEqual([p.game.state, p.game.campaign.list], ['between', 'ace']);
  assert.match(p.text('map-panel'), new RegExp(`^★ ${ship.name} ?Later ?Your Iron Swarm\\. ${ship.name} is an ace\\. Pick a perk`));
  assert.match(p.text('announcer'), /is an ace\. Pick a perk that is all its own\./);
  p.press('Escape');
  assert.ok(p.buttons('map-panel').includes(`Choose a perk for ${ship.name}`));
  p.game.campaign.showList('ace');
  const [perk] = c.newAce!.perks;
  p.game.campaign.choosePerk(perk.id);
  assert.equal(ship.perk, perk.id);
  assert.match(p.text('announcer'), new RegExp(`^${ship.name} has ${perk.name} now\\.`));
  assert.equal(p.game.campaign.list, 'ace', 'on to the next ace');
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  p.game.campaign.choosePerk(c.newAce!.perks[0].id);
  assert.equal(p.game.campaign.list, null);
  assert.match(p.text('fleet'), new RegExp(`★ Ace, Iron Swarm: ${ship.name}`));
  assert.doesNotMatch(p.text('fleet'), /of 3 wins/);
});

test('nothing is said of rare parts where none can be found, and the list of ships to build is read out', async () => {
  const { p, c } = await campaign();
  c.state.places = c.state.places.filter((x) => !['shipyard', 'market'].includes(c.kindOf(x).look));
  c.state.called = ['tournament'];
  p.game.campaign.showList('ark');
  assert.doesNotMatch(p.text('map-panel'), /Rare parts/);
  p.game.campaign.showList('ships');
  assert.match(p.text('announcer'), /^Build ships\. 3 of 6 docks are free\. You have \d+ metal/);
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

/** A campaign that has every rare place there is. */
const withRare = () => campaign({ tweaks: { 'config/campaign.json': { map: { rare: 99 } } } });

test('a refugee fleet: who they are, what each choice brings, and an ark that is slow for a while', async () => {
  const { p, c } = await withRare(), { crew } = c.state;
  const fleet = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!;
  c.uncover(fleet);
  p.game.campaign.pointAt(fleet);
  assert.match(p.text('map-panel'), /with all their lights on\. Who are they\?/);
  assert.doesNotMatch(p.text('hex-info'), /40 crew/, 'what they bring is not told from afar');
  arkAt(p, c, 'refugees');
  assert.match(p.text('hex-info'), /Take them in ?40 crew, but the ark goes only 1 hex a turn for 3 turns ?Wish them luck ?a look at everything within 3 hexes/);
  p.press('Space');
  assert.equal(c.state.crew, crew + 40);
  assert.equal(p.text('map-news'), 'You got 40 crew. The ark goes only 1 hex a turn for 3 turns.');
  p.press('Enter');
  const { row, col } = c.state.ark, far = hexesOf(c.rules.map).find((h) => h.row === row && Math.abs(h.col - col) === 2)!;
  p.game.campaign.pointAt(far);
  assert.match(p.text('map-panel'), /Too far for this turn: the ark can go 1 more hex\. It is slowed down for this turn and 2 more\./);
  c.state.slowed!.until = c.state.turn;
  p.game.render();
  assert.match(p.text('map-panel'), /It is slowed down for this turn\./);
});

test('a listening post: a duel for it, all around it on the map, and signals of whoever goes about', async () => {
  const { p, c } = await withRare();
  const post = arkAt(p, c, 'listeningPost');
  assert.match(p.text('hex-info'), /Take the post ?a look at everything within 3 hexes, 1 ship to beat ?A duel ?Only the first ship of your fleet flies\. ?Once it is yours ?it hears every ship of the Dominion on the move/);
  p.press('Space');
  assert.deepEqual([c.battle!.teamFleets[0].length, p.game.setup!.help], [1, undefined]);
  p.game.startsIn = 0;
  lose(p, 1);
  assert.match(p.text('battle-news'), /What lies around here is on the map now\./);
  assert.ok(post.held);
  assert.equal(c.state.fleet.length, 3);
  p.press('Enter');
  p.game.campaign.mapCursor = null;
  p.game.render();
  assert.match(p.text('hex-info'), /The Big Ear|Whisper Rock/);
  assert.match(p.text('hex-info'), /Yours\. ?It hears ?every ship of the Dominion on the move: a \? on the map\./);
  // Raiders took it back: against more than one there is no duel.
  Object.assign(post, { held: false, guards: [['iron_swarm', 'iron_swarm']] });
  p.game.render();
  assert.doesNotMatch(p.text('hex-info'), /A duel/);
});

test('a duel for a place that neither ship comes home from has still won it, and says so', async () => {
  const { p, c } = await withRare(), post = arkAt(p, c, 'listeningPost');
  p.press('Space');
  p.game.startsIn = 0;
  p.destroy(0, 1);
  assert.ok(post.held);
  assert.match(p.text('over'), /^Neither came home ?2 ships left\./);
});

test('a beast\'s nest: one beast for two things to fight it for, and its strength is told from afar', async () => {
  const { p, c } = await withRare(), nest = c.state.places.find((x) => c.kindOf(x).look === 'nest')!;
  c.state.terrain = []; // (no ambush)
  c.uncover(nest);
  p.game.campaign.pointAt(nest);
  assert.deepEqual([guardsOf(c, nest), factOf(c, nest)!.text], [['hive_kraken'], '1 ship']);
  assert.match(p.text('hex-info'), /Its crew ?1\.2 times as many as usual/);
  assert.doesNotMatch(p.text('hex-info'), /metal|blueprint/);
  arkAt(p, c, 'nest');
  assert.match(p.text('hex-info'), /Fight it for the wrecks ?50 metal, 1 ship to beat ?Fight it for an egg ?1 blueprint, 1 ship to beat/);
  p.game.campaign.onMap((x) => x.act(1));
  const beast = p.game.world!.ships.findIndex((s) => s.cfg.id === 'hive_kraken');
  assert.equal(p.game.world!.ships[beast].crew, Math.round(1.2 * c.builtOf('hive_kraken').crew));
  p.game.startsIn = 0;
  lose(p, beast);
  assert.match(p.text('battle-news'), /You can now build the Hive Kraken\./);
  assert.ok(!c.state.places.includes(nest));
});

test('what an option at a place says about slowing the ark, uncovering the map and who might be there', async () => {
  const { p, c } = await withRare(), place = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!, kind = c.kindOf(place), [, base] = c.kindOf(c.state.places.find((x) => c.kindOf(x).look === 'nest')!).options;
  const says = (...options: CampaignOption[]) => { kind.options = options; place.guards = options.map((o) => (o.guards ? ['iron_swarm'] : [])); return options.map((o, i) => optionText(c, place, o, i)); };
  assert.deepEqual(says({ name: '', slows: { moves: 0, turns: 2 } }, { name: '', slows: { moves: 9, turns: 2 } }), ['but the ark goes nowhere for 2 turns', '']);
  for (const p of c.state.places) c.uncover(p);
  assert.deepEqual(says({ name: '', tells: 2 }, { name: '', tells: 2, calms: 2.5 }), ['they know of nothing that you don\'t', '2.5 off the alarm']);
  const { same: _, ...guards } = base.guards!, convoy = { transports: 3 };
  assert.deepEqual(says({ name: '', guards: { ...guards, convoy }, gives: { crew: 5 }, uncovers: 2 }), ['5 crew for each of the 3 transports that you stop and a look at everything within 2 hexes, escorted by 1 ship']);
  // An ambush is as uncertain for an option with the same guards, and no fact gives it away.
  assert.deepEqual(says({ name: '', guards: { ...guards, chance: 0.5, duel: true, platforms: 2 } }, { name: '', guards: { ...guards, same: true } }), ['perhaps an ambush', 'perhaps an ambush']);
  c.uncover(place);
  p.game.campaign.pointAt(place);
  assert.doesNotMatch(p.text('hex-info'), /duel|Its crew|Defenses/);
});

test('rebels join the last battle under a name and a colour of their own, and those that are lost are struck out and gone for good', async () => {
  const { p, c } = await campaign(), { game } = p;
  const kind = c.rules.places.find((k) => k.lastBattle?.rebels)!;
  c.state.places.push({ row: 0, col: 0, kind: kind.id, name: 'Ember', held: true, visited: true, guards: [[]] });
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  const [first, ...others] = c.rebels, name = game.shipById(first)!.name;
  game.campaign.onMap((x) => x.attackFlagship(), false);
  game.startsIn = 0;
  const world = game.world!, seat = world.seats.findIndex((s) => s.joins);
  assert.doesNotMatch(p.text('hud'), /Rebel/);
  for (const s of world.ships) s.invuln = 99;
  p.tickUntil(() => world.ships[seat].alive, 300);
  p.tick(2);
  assert.match(p.text('hud'), new RegExp(`Rebel ${name}`));
  assert.deepEqual(world.seats.flatMap(({ joins }, i) => (joins ? [game.colors[i]] : [])), [game.world!.game.render.rebelColor]);
  p.game.world!.ships.forEach((s, i) => { if (i === seat) Object.assign(s, { shield: 0, invuln: 0, arriving: 0 }); });
  world.damageShip(world.ships[seat], 999);
  for (const s of world.ships) s.invuln = 99;
  p.tickUntil(() => world.ships[seat].alive, 600);
  lose(p, 3, 4, 5);
  const [side] = p.all('class="fleets').join().split('The Dominion');
  assert.match(side, new RegExp(`class="[^"]*lost[^"]*"[^>]*>${name} \\((<!-- -->)?Rebel`));
  assert.match(side, new RegExp(`class="cursor-help"[^>]*>${game.shipById(others[0])!.name} \\((<!-- -->)?Rebel`), 'not one that lives');
  assert.deepEqual(c.state.rebels, others);
});

test('a rebel who never came is not in the result of the last battle', async () => {
  const { p, c } = await campaign(), { game } = p;
  c.state.places.push({ row: 0, col: 0, kind: c.rules.places.find((k) => k.lastBattle?.rebels)!.id, name: 'Ember', held: true, visited: true, guards: [[]] });
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2;
  const names = c.rebels.map((id) => game.shipById(id)!.name);
  game.campaign.onMap((x) => x.attackFlagship(), false);
  game.startsIn = 0;
  const world = game.world!, seat = world.seats.findIndex((s) => s.joins);
  for (const s of world.ships) s.invuln = 99;
  p.tickUntil(() => world.ships[seat].alive, 300);
  lose(p, 3, 4, 5);
  const [side] = p.all('class="fleets').join().split('The Dominion');
  assert.deepEqual(names.map((name) => side.includes(`${name} (`)), [true, false]);
});

test('a hex in two storms, which a tweak can lay over each other, says so once', async () => {
  const { p, c } = await campaign(), storm = c.rules.terrain.find((t) => t.id === 'storm')!;
  const terrain = c.state.terrain!, lies = terrain.find((t) => t.kind === 'storm')!, at = lies.hexes.find((h) => c.terrain.every((t) => t.kind === 'storm' || !t.hexes.some((x) => sameHex(x, h))) && !c.placeAt(h))!;
  terrain.push(structuredClone(lies));
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  assert.equal(c.terrainAt(at).length, 2);
  p.game.campaign.pointAt(at);
  assert.equal(p.text('hex-info').split(storm.name).length, 2);
  // The same at a place in both.
  const place = c.state.places.find((x) => c.terrainAt(x).length === 0 && !sameHex(x, c.state.ark))!;
  for (const t of terrain) if (t.kind === 'storm') t.hexes.push({ row: place.row, col: place.col });
  p.game.campaign.pointAt({ row: place.row, col: place.col });
  assert.equal(p.text('hex-info').split(storm.name).length, 2);
});

test('the fleet shows who waits for a ship, and how far each is from the next perk; a new ship goes to the one who waits, and the map says so', async () => {
  const { p, c } = await campaign(), [first] = c.state.fleet;
  Object.assign(first, { name: 'Last Word', wins: 4, perk: 'battery' });
  c.state.fleet = [first];
  Object.assign(c.state, { waiting: [{ name: 'Plan B', wins: 10, perk: 'battery', more: ['reactor'] }], metal: 500, crew: 50 });
  p.game.render();
  assert.match(p.text('fleet'), /★ Plan B waits for a ship\./);
  assert.match(p.text('fleet'), /4\/6/);
  p.game.campaign.showList('ships');
  assert.match(p.text('map-panel'), /docks are free/);
  p.game.campaign.held(`build ${c.state.blueprints[0]}`);
  assert.match(p.text('map-panel'), /^Build ships ?Done ?Plan B flies the .* now\. You have \d+ metal/, 'in the list, which stays open');
  assert.match(p.text('announcer'), /Plan B flies the/);
  p.press('Escape');
  assert.match(p.text('map-news'), /^Plan B flies the .* now\.$/, 'and on the map');
  p.game.campaign.showList('ships');
  assert.match(p.text('map-panel'), /docks are free/, 'no old news');
  p.press('Escape');
  assert.doesNotMatch(p.text('fleet'), /waits for a ship/);
  const [, ship] = c.state.fleet;
  assert.equal(ship.name, 'Plan B');
  ship.perks = ['engine'];
  p.game.campaign.showList('ace');
  assert.match(p.text('map-panel'), /Plan B has won 10 battles\. Pick another perk for it\./);
  assert.doesNotMatch(p.text('map-panel'), /get home in its pod/);
  c.state.refits = ['pods'];
  p.game.render();
  assert.match(p.text('map-panel'), /If the ship is lost, it may get home in its pod\./);
});
