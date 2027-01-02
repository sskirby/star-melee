// Calling the ark for help in a fight: the button, its keys, and what the screen says.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { nextInReserve, sendHelp } from '../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { hashWorld } from '../../src/sim/netstate.ts';
import { Replay } from '../../src/replay/replay.ts';
import { loadConfig } from '../../src/config/config.ts';
import { dotsOfShipsLeft, fightTheFlagship, setOut, toTheEnd } from '../support/campaign-game.ts';
import { run, unhurt } from '../../unit/src/sim/arena.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { equip, wellEquipped } from '../../unit/src/campaign/equipped.ts';
import type { ControlsConfig, PlayerKeys } from '../../src/config/types.ts';
import { OURS } from '../../src/sim/world/sides.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';
import { playerNumber } from '../../src/config/players.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;

/** The real game in a fight with the Dominion's flagship, which the player flies, or the crew does. */
async function flown({
  fleet = 4,
  crewFlies = false,
  safe = true,
  mods,
}: {
  fleet?: number;
  crewFlies?: boolean;
  safe?: boolean;
  /** What the ark has (everything, if left out). */
  mods?: Record<string, number>;
} = {}) {
  const p = await openGame();
  p.game.setMode('campaign');
  p.game.startMatch();
  setOut(p.game);
  const c = wellEquipped(p.game.campaign.run!),
    [first] = c.state.fleet;
  if (mods) equip(c, mods);
  while (c.state.fleet.length < fleet) c.state.fleet.push({ ...first });
  c.state.escorts.length = 2; // (all in the fight from the start)
  const world = fightTheFlagship(p, c, crewFlies);
  p.game.startsIn = 0;
  if (safe) unhurt(world.ships);
  p.tick();
  return { p, world };
}

/** The player has just asked the ark for help, with E. */
async function asked() {
  const { p, world } = await flown();
  p.press('KeyE');
  return { p, world };
}
/** The player asks the ark for help, and picks the reserve ship. */
function callReserve(p: BareGame): void {
  p.press('KeyE');
  p.press('Digit3');
}
/** The player has called the reserve ship. */
async function shipCalled() {
  const { p, world } = await flown();
  callReserve(p);
  return { p, world };
}
/** The buttons of what the ark can do, as they are listed. */
const HELP_BUTTONS = ['btn-help-crate', 'btn-help-volley', 'btn-help-reserve'];

test('a button says which key calls the ark', async () => {
  const { p } = await flown();
  assert.equal(p.text('btn-ark'), 'Call the ark (E)');
  assert.ok(!p.shows('btn-help-crate'));
});

test('the number keys do nothing before the ark is asked', async () => {
  const { p, world } = await flown();
  p.press('Digit1');
  assert.equal(world.powerUps.length, 0);
});

test('asking the ark offers the three kinds of help, picked with 1 to 3', async () => {
  const { p, world } = await asked(),
    name = nextInReserve(world)!.name;
  assert.deepEqual(
    [...HELP_BUTTONS, 'btn-ark'].map((id) => p.text(id)),
    ['Repair crate (1)', 'Volley (2)', `Send in ${name} (3)`, 'Not now (E)'],
  );
});

test('the fight goes on while the ark is asked', async () => {
  const { p, world } = await asked(),
    before = world.time;
  p.tick(10);
  assert.ok(world.time > before);
});

test("the ark's key puts the offer away again", async () => {
  const { p } = await asked();
  p.press('KeyE');
  assert.ok(!p.shows('btn-help-crate'));
});

test('a number picks the help, also after the offer was put away and asked for again', async () => {
  const { p, world } = await asked();
  p.press('KeyE');
  p.press('KeyE');
  p.press('Digit3');
  assert.ok(!world.ships.some((s) => s.onCall === 'free'), 'called');
});

test('the ark does each thing as often as its mod says, and then no more', async () => {
  const { p, world } = await shipCalled();
  p.press('KeyE');
  assert.deepEqual(
    HELP_BUTTONS.map((id) => p.disabled(`id="${id}"`)),
    [false, false, true],
  );
  p.press('Digit1');
  p.press('KeyE');
  p.press('Digit1');
  assert.equal(world.powerUps.length, 1);
});

test('the ark has no ship to send when all of them are in the fight', async () => {
  const { p, world } = await flown({ fleet: 3 });
  p.press('KeyE');
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  p.press('Digit3');
  assert.equal(p.game.campaign.help, 'asked', 'it can still do something else');
  p.press('Digit2');
  assert.ok(world.projectiles.length >= help.volley.rows * help.volley.shells);
});

/** The player has called the ark by touch, in a fight whose repair crate is named otherwise. */
async function askedByTouch() {
  const { p, world } = await flown();
  p.game.touchUi = true;
  Object.assign(p.game.setup!, { help: { ...help, crate: { ...help.crate, name: 'Med kit' } } });
  p.game.campaign.askArk();
  return { p, world };
}

test('the button of the reserve changes as soon as that ship has come in', async () => {
  const { p, world } = await asked();
  for (const s of world.ships) s.onCall = undefined;
  p.tick();
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
});

test('by touch the buttons of the crate and the reserve go by short names', async () => {
  const { p } = await askedByTouch();
  assert.deepEqual(
    ['btn-help-crate', 'btn-help-reserve'].map((id) => p.text(id)),
    ['Med kit', 'Reserve'],
  );
});

test('once the fleet retreats, the button of the reserve says that it stays home', async () => {
  const { p, world } = await askedByTouch();
  p.game.campaign.retreat();
  assert.equal(world.leaving, OURS);
  assert.equal(p.text('btn-help-reserve'), 'Reserve stays home');
});

test('a crew that flies has no button for it, and calls by itself', async () => {
  const { p, world } = await flown({ crewFlies: true });
  assert.ok(!p.shows('btn-ark'));
  world.ships[0].crew = 1;
  p.tick(2);
  assert.deepEqual([world.powerUps.length, p.game.campaign.left!.calls!.crate], [1, 0]);
});

test("without any mod for it the ark can't be called", async () => {
  const { p } = await flown({ mods: { bays: 1 } });
  assert.ok(!p.shows('btn-ark'));
  p.press('KeyE');
  assert.equal(p.game.campaign.help, null);
});

/** The player has called an ark that has only main guns. */
async function gunsAsked() {
  const s = await flown({ mods: { guns: 1 } });
  s.p.press('KeyE');
  return s;
}

test('an ark that is called offers only what it has', async () => {
  const { p } = await gunsAsked();
  assert.deepEqual(
    HELP_BUTTONS.map((id) => p.shows(id)),
    [false, true, false],
  );
});

test("the key of what the ark hasn't got sends nothing", async () => {
  const { p, world } = await gunsAsked();
  p.press('Digit1');
  assert.deepEqual([p.game.campaign.help, world.powerUps.length], ['asked', 0]);
});

test('the key of what the ark has sends it', async () => {
  const { p } = await gunsAsked();
  p.press('Digit2');
  assert.equal(p.game.campaign.help, 'used');
});

/** With the best main guns, a ship of the ark's has just been lost in the fight that is on. Returns how many volleys the ark then fires in the next seconds. */
function volleysForALoss(t: TestContext, p: BareGame): number {
  const { mock } = t.mock.method(p.game.recording!, 'call');
  p.strike(0);
  p.tick(300);
  return mock.calls.filter((call) => call.arguments[0] === 'volley' && call.result).length;
}

test('the best main guns fire once for a ship that is lost', async (t) => {
  const { p } = await flown({ mods: { guns: 3 } });
  assert.equal(volleysForALoss(t, p), 1);
});

test("lesser main guns don't fire by themselves for a ship that is lost", async (t) => {
  const { p } = await flown({ mods: { guns: 2 } });
  assert.equal(volleysForALoss(t, p), 0);
});

/** The fight is left for the menu, and begun again from the map. */
function beginAgain(p: BareGame): void {
  const { campaign: mode } = p.game;
  p.game.showMenu();
  mode.start();
  mode.startFight(false); // (which begins again)
  p.game.startsIn = 0;
  unhurt(p.game.world!.ships);
  p.tick();
}

test('the best main guns do so again once a fight is begun again', async (t) => {
  const { p } = await flown({ mods: { guns: 3 } });
  volleysForALoss(t, p);
  beginAgain(p);
  assert.equal(volleysForALoss(t, p), 1);
});

test('with two mods it can be called for each', async () => {
  const { p, world } = await flown({ mods: { crates: 1, guns: 1 } });
  p.press('KeyE');
  p.press('Digit2');
  assert.deepEqual([p.game.campaign.help, p.text('btn-ark')], ['ready', 'Call the ark (E)']);
  p.press('KeyE');
  p.press('Digit1');
  assert.deepEqual([p.game.campaign.help, p.shows('btn-ark'), world.powerUps.length], ['used', false, 1]);
});

test('a second call can bring a second ship of the reserve', async () => {
  const { p, world } = await flown({ fleet: 5, mods: { scramble: 2 } });
  for (const left of [2, 1]) {
    p.press('KeyE');
    assert.match(p.text('btn-help-reserve'), /^Send in /, `${left} calls left`);
    p.press('Digit3');
    run(world, 5);
    assert.equal(world.ships.filter((s) => s.side === OURS && s.alive).length, 4 - left);
  }
  assert.ok(!p.shows('btn-ark'));
});

test('with nobody in reserve from the start, an ark that only sends ships has nothing to be called for', async () => {
  const { p } = await flown({ fleet: 3, mods: { bays: 2, scramble: 1 } });
  assert.ok(!p.shows('btn-ark'));
});

test('with nobody in reserve, an ark with main guns can still be called for a volley', async () => {
  const { p } = await flown({ fleet: 3, mods: { bays: 2, scramble: 1, guns: 1 } });
  assert.ok(p.shows('btn-ark'));
});

test('no reserve is offered that has come in already', async () => {
  const { p } = await asked();
  p.strike(1); // whose place the fourth ship takes
  p.tick(60 * 5);
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
});

test("the ark's buttons go once the fight is decided", async () => {
  const { p, world } = await asked();
  world.endTimer = 1;
  p.tick();
  assert.ok(!p.shows('ark-bar'));
});

/** A volley was called, and the fight was then left and begun again. */
async function nextFight() {
  const { p } = await asked();
  p.press('Digit2');
  p.game.quitMatch();
  p.game.startMatch();
  p.game.campaign.startFight();
  return p;
}

test('the next fight has no old call', async () => {
  const p = await nextFight();
  assert.equal(p.game.campaign.help, 'ready');
});

test('other fights have no ark', async () => {
  const p = await nextFight();
  p.game.quitMatch();
  p.game.setMode('duel');
  p.game.startMatch();
  p.tick();
  assert.equal(p.game.campaign.help, null);
  assert.ok(!p.shows('ark-bar'));
});

test('a replay of a fight that the crew flew has the crate it called for, seen by the pilots at the same moment', async () => {
  const { p, world } = await flown({ crewFlies: true, safe: false }),
    recording = p.game.recording!;
  p.tickUntil(() => world.powerUps.some((one) => one.sent), 60 * 60);
  p.tick(120);
  assert.equal(p.game.state, 'playing');
  assert.equal(hashWorld(toTheEnd(new Replay(recording))), hashWorld(world));
});

/** The third ship of our side is a rebel's, who has no other, and was lost this moment. */
function rebelJustLost(world: Fight): void {
  const rebel = world.ships.find((s) => s.side === OURS && s.player === shipNumber(2))!;
  world.fleets[rebel.player] = [rebel.cfg];
  Object.assign(rebel, { alive: false, nth: 0, lostFor: 0 });
}

test('a rebel who was just lost does not hold up the ship that the ark sends', async () => {
  const { world } = await flown(),
    seat = world.ships.findIndex((s) => s.onCall === 'free'),
    { waitSeconds, openSeconds } = world.game.match.gate;
  rebelJustLost(world);
  assert.ok(sendHelp(world, 'reserve', help));
  assert.equal(world.ships[seat].lostFor, waitSeconds - openSeconds);
});

/** How many of the boxes at the top are a wing's. */
const wingBoxes = (p: BareGame) => (p.text('hud').match(/Wing \d/g) ?? []).length;
/** The part of the screen that counts the ships left, and how many dots are full in it. */
const shipsLeft = (p: BareGame) => p.all('data-left')[0];
/** Call the reserve ship, and wait until it is there. */
function callShip(p: BareGame): void {
  callReserve(p);
  p.tick(150);
}

/** How many ships the pause screen lists. */
const shipsOnPauseScreen = (p: BareGame) => (p.html('id="pause"').match(/pause-ship/g) ?? []).length;

for (const [fleet, dots] of [
  [4, 1],
  [5, 2],
  [8, 0],
]) {
  test(`with ${fleet} ships, the boxes and the ships left show nothing of the empty seat`, async () => {
    const { p } = await flown({ fleet });
    assert.equal(wingBoxes(p), 2);
    assert.ok(shipsLeft(p).includes(`data-left="${fleet - 3}"`), shipsLeft(p));
    if (dots) assert.equal(dotsOfShipsLeft(p), dots);
    else assert.ok(shipsLeft(p).includes('>5<'), shipsLeft(p));
  });

  test(`with ${fleet} ships, the pause menu leaves out the empty seat`, async () => {
    const { p } = await flown({ fleet });
    p.press('Escape');
    assert.equal(shipsOnPauseScreen(p), 6);
  });

  test(`with ${fleet} ships, a called ship gets its box only once it is there`, async () => {
    const { p, world } = await flown({ fleet });
    p.pauseAndGoOn(); // (also after a pause)
    callReserve(p);
    p.tick(30);
    assert.equal(wingBoxes(p), 2, 'still on its way');
    p.tick(120);
    assert.equal(wingBoxes(p), 3);
    assert.equal(world.ships.length, 7);
  });

  test(`with ${fleet} ships, the ships left count one less once a called ship is there`, async () => {
    const { p } = await flown({ fleet });
    callShip(p);
    assert.ok(shipsLeft(p).includes(`data-left="${fleet - 4}"`), shipsLeft(p));
    if (dots) assert.equal(dotsOfShipsLeft(p), dots);
  });
}

/** The result as it is while the campaign goes on: once it is won, that shows the whole campaign instead. */
function asWhileItGoesOn(p: BareGame): void {
  p.game.campaign.run!.state.over = null;
  p.game.render();
}

test('the result does not name the empty seat', async () => {
  const { p } = await flown();
  p.destroy(3, 4, 5);
  asWhileItGoesOn(p);
  assert.ok(p.html('id="over"').includes('You, Wing 2 and Wing 3<'), p.html('id="over"'));
});

test('the ark cannot be asked before "Go!"', async () => {
  const { p } = await flown();
  p.game.startsIn = 1;
  p.press('KeyE');
  assert.equal(p.game.campaign.help, 'ready');
});

/** The ark was asked, and then the game was paused and goes on, so that it counts down again. */
async function countingDown(): Promise<BareGame> {
  const { p } = await flown();
  p.press('KeyE');
  assert.equal(p.game.campaign.help, 'asked');
  p.game.config.campaign.countdown = 3;
  p.pauseAndGoOn();
  return p;
}

test('nothing can be picked while it counts down after a pause', async () => {
  // (With what the ark can do on offer from before the pause: the buttons are away then.)
  const p = await countingDown();
  p.press('Digit1');
  assert.deepEqual([p.game.countdown, p.game.campaign.help], ['3', 'asked']);
});

test('after the countdown of a pause, what was on offer can be picked', async () => {
  const p = await countingDown();
  p.game.startsIn = 0;
  p.press('Digit1');
  assert.equal(p.game.campaign.left!.calls!.crate, 0);
});

test("the browser does nothing with the ark's key", async () => {
  const { p } = await flown();
  assert.equal(p.game.campaign.arkKey, 'KeyE');
  assert.ok(p.down('KeyE').defaultPrevented);
});

test('an arrow that calls the ark moves no highlight', async () => {
  const { p } = await flown();
  Object.assign(p.game.config.controls, { ark: 'ArrowLeft' });
  assert.ok(!('left' in p.game.steering.at(-1)!));
});

const TAKEN: [string, (controls: ControlsConfig) => Partial<ControlsConfig>][] = [
  ['mute', () => ({ mute: 'KeyE' })],
  ['mode', () => ({ mode: 'KeyE' })],
  ['a player', ({ players: [one, ...others] }) => ({ players: [{ ...one, secondary: 'KeyE' }, ...others] })],
];
for (const [who, taking] of TAKEN) {
  test(`the ark's key gives way to ${who}, and it has none then`, async () => {
    const { p } = await flown(),
      { controls } = p.game.config;
    Object.assign(controls, taking(controls));
    assert.equal(p.game.campaign.arkKey, undefined);
  });
}

/** The keys for what the ark can do, in a fight with some keys changed. */
async function helpKeysWith(
  change: (one: PlayerKeys, two: PlayerKeys) => Partial<ControlsConfig>,
): Promise<(string | undefined)[]> {
  const { p } = await flown(),
    { controls } = p.game.config;
  Object.assign(controls, change(controls.players[0], controls.players[1]));
  return [0, 1, 2].map((i) => p.game.campaign.helpKey(playerNumber(i)));
}
const NEXT_THREE = ['Digit4', 'Digit5', 'Digit6'];

for (const use of ['mute', 'ark', 'pause', 'mode', 'retreat'] as const) {
  test(`4 to 6 pick what the ark does if one of 1 to 3 is the key for ${use}`, async () => {
    assert.deepEqual(await helpKeysWith(() => ({ [use]: 'Digit1' })), NEXT_THREE);
  });
}

for (const key of ['Digit1', 'Digit2', 'Digit3']) {
  test(`4 to 6 pick what the ark does if a player flies with ${key}`, async () => {
    assert.deepEqual(await helpKeysWith((one, two) => ({ players: [{ ...one, primary: key }, two] })), NEXT_THREE);
  });
}

test('7 to 9 pick what the ark does if players fly with one of 1 to 3 and one of 4 to 6', async () => {
  const keys = await helpKeysWith((one, two) => ({
    players: [
      { ...one, primary: 'Digit1' },
      { ...two, primary: 'Digit5' },
    ],
  }));
  assert.deepEqual(keys, ['Digit7', 'Digit8', 'Digit9']);
});

test('what the ark does has whichever digits are free if no three together are', async () => {
  const keys = await helpKeysWith((one, two) => ({
    players: [
      { ...one, primary: 'Digit1' },
      { ...two, primary: 'Digit5' },
    ],
    mute: 'Digit9',
  }));
  assert.deepEqual(keys, ['Digit2', 'Digit3', 'Digit4']);
});

test("far apart, the buttons for the ark's help name the keys that pick them", async () => {
  const { p } = await flown();
  p.game.pickKeyLayout('apart');
  p.press('KeyA');
  assert.deepEqual(
    ['btn-help-crate', 'btn-help-volley', 'btn-ark'].map((id) => p.text(id)),
    ['Repair crate (4)', 'Volley (5)', 'Not now (A)'],
  );
});

test('far apart, 4 asks the ark for a crate and 2, which is thrust, for nothing', async () => {
  const { p, world } = await flown();
  p.game.pickKeyLayout('apart');
  p.press('KeyA');
  p.press('Digit2');
  assert.ok(p.shows('btn-help-crate'));
  p.press('Digit4');
  assert.equal(world.powerUps.length, 1);
});

/** How many shells of a volley from our ark are in the air. */
const shellsOfOurVolleys = (world: Fight) =>
  world.projectiles.filter((s) => s.alive && s.owner.side === OURS && s.color === help.volley.color).length;

test('the best main guns fire by themselves for each ship that is lost, on top of what is called', async () => {
  const { p, world } = await flown({ fleet: 5, mods: { bays: 1, guns: 3 }, safe: false });
  unhurt(world.ships);
  p.tick();
  assert.equal(shellsOfOurVolleys(world), 0);
  p.strike(1);
  p.tick(2);
  assert.ok(shellsOfOurVolleys(world) > 0);
  assert.equal(p.game.campaign.left!.calls!.volley, 2);
});
