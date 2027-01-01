// Calling the ark for help in a battle: the button, its keys, and what the screen says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextInReserve, sendHelp } from '../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { hashWorld } from '../../src/sim/netstate.ts';
import { Replay } from '../../src/replay/replay.ts';
import { loadConfig } from '../../src/config/config.ts';
import { setOut } from '../support/campaign-game.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { equip, wellEquipped } from '../../unit/src/campaign/equipped.ts';
import type { ControlsConfig, PlayerKeys } from '../../src/config/types.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;

/** The real game in a battle with the Dominion's flagship, which the player flies, or the crew does. */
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
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2; // (all in the fight from the start)
  p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
  p.game.startsIn = 0;
  const world = p.game.world!;
  if (safe) for (const s of world.ships) s.invuln = 999;
  p.tick();
  return { p, world };
}

/** The player has just asked the ark for help, with E. */
async function asked() {
  const { p, world } = await flown();
  p.press('KeyE');
  return { p, world };
}
/** The player has asked, and picked the reserve ship with 3. */
async function shipCalled() {
  const { p, world } = await asked();
  p.press('Digit3');
  return { p, world };
}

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
    ['btn-help-crate', 'btn-help-volley', 'btn-help-reserve', 'btn-ark'].map((id) => p.text(id)),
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
    ['btn-help-crate', 'btn-help-volley', 'btn-help-reserve'].map((id) => p.html(`id="${id}"`).includes('disabled=""')),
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

test('by touch the crate has its own name too, and the reserve is only gone if it is', async () => {
  const { p, world } = await flown();
  p.game.touchUi = true;
  Object.assign(p.game.setup!, { help: { ...help, crate: { ...help.crate, name: 'Med kit' } } });
  p.game.campaign.askArk();
  assert.deepEqual(
    ['btn-help-crate', 'btn-help-reserve'].map((id) => p.text(id)),
    ['Med kit', 'Reserve'],
  );
  p.game.campaign.retreat();
  assert.equal(world.leaving, 0);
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
    ['btn-help-crate', 'btn-help-volley', 'btn-help-reserve'].map((id) => p.shows(id)),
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

/** With the best main guns, a ship of the ark's has just been lost in the battle that is on. Returns how many volleys the ark then fires in the next seconds. */
function volleysForALoss(p: BareGame): number {
  const { recording } = p.game,
    call = recording!.call.bind(recording);
  let volleys = 0;
  recording!.call = (kind) => {
    const sent = call(kind);
    if (sent && kind === 'volley') volleys++;
    return sent;
  };
  p.strike(0);
  p.tick(300);
  return volleys;
}

test('the best main guns fire once for a ship that is lost', async () => {
  const { p } = await flown({ mods: { guns: 3 } });
  assert.equal(volleysForALoss(p), 1);
});

test("lesser main guns don't fire by themselves for a ship that is lost", async () => {
  const { p } = await flown({ mods: { guns: 2 } });
  assert.equal(volleysForALoss(p), 0);
});

test('the best main guns do so again once a battle is begun again', async () => {
  const { p } = await flown({ mods: { guns: 3 } }),
    { campaign: mode } = p.game;
  volleysForALoss(p);
  p.game.showMenu();
  mode.start();
  mode.startBattle(false); // (which begins again)
  p.game.startsIn = 0;
  for (const s of p.game.world!.ships) s.invuln = 999;
  p.tick();
  assert.equal(volleysForALoss(p), 1);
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

test('a second call can bring a second ship of the reserve, and with nobody left to send there is nothing to call for', async () => {
  const { p, world } = await flown({ fleet: 5, mods: { scramble: 2 } });
  for (const left of [2, 1]) {
    p.press('KeyE');
    assert.match(p.text('btn-help-reserve'), /^Send in /, `${left} calls left`);
    p.press('Digit3');
    for (let i = 0; i < 60 * 5; i++) world.step([]);
    assert.equal(world.ships.filter((s) => !s.side && s.alive).length, 4 - left);
  }
  assert.ok(!p.shows('btn-ark'));
  assert.ok(
    !(await flown({ fleet: 3, mods: { bays: 2, scramble: 1 } })).p.shows('btn-ark'),
    'nobody in reserve from the start',
  );
  assert.ok(
    (await flown({ fleet: 3, mods: { bays: 2, scramble: 1, guns: 1 } })).p.shows('btn-ark'),
    'but there is a volley',
  );
});

test('the buttons keep up with the fight: no reserve is offered that has come in already, and none once it is decided', async () => {
  const { p, world } = await flown();
  p.press('KeyE');
  p.strike(1); // whose place the fourth ship takes
  p.tick(60 * 5);
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  world.endTimer = 1;
  p.tick();
  assert.ok(!p.shows('ark-bar'));
});

test('other fights have no ark, and neither has the next battle an old call', async () => {
  const { p } = await flown();
  p.press('KeyE');
  p.press('Digit2');
  p.game.quitMatch();
  p.game.startMatch();
  p.game.campaign.startBattle();
  assert.equal(p.game.campaign.help, 'ready');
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
  const replay = new Replay(recording);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
});

test('a rebel who was just lost does not hold up the ship that the ark sends', async () => {
  const { world } = await flown(),
    seat = world.ships.findIndex((s) => s.onCall === 'free'),
    { waitSeconds, openSeconds } = world.game.match.gate;
  const rebel = world.ships.find((s) => s.side === 0 && s.player === 2)!;
  world.fleets[rebel.player] = [rebel.cfg];
  Object.assign(rebel, { alive: false, nth: 0, lostFor: 0 });
  assert.ok(sendHelp(world, 'reserve', help));
  assert.equal(world.ships[seat].lostFor, waitSeconds - openSeconds);
});

/** How many of the boxes at the top are a wing's. */
const wingBoxes = (p: BareGame) => (p.text('hud').match(/Wing \d/g) ?? []).length;
/** The part of the screen that counts the ships left, and how many dots are full in it. */
const shipsLeft = (p: BareGame) => p.all('data-left')[0];
const fullDots = (p: BareGame) => (shipsLeft(p).match(/size-2/g) ?? []).length;
/** Call the reserve ship, and wait until it is there. */
function callShip(p: BareGame): void {
  p.press('KeyE');
  p.press('Digit3');
  p.tick(150);
}

for (const [fleet, dots] of [
  [4, 1],
  [5, 2],
  [8, 0],
]) {
  test(`with ${fleet} ships, the boxes and the ships left show nothing of the empty seat`, async () => {
    const { p } = await flown({ fleet });
    assert.equal(wingBoxes(p), 2);
    assert.ok(shipsLeft(p).includes(`data-left="${fleet - 3}"`), shipsLeft(p));
    if (dots) assert.equal(fullDots(p), dots);
    else assert.ok(shipsLeft(p).includes('>5<'), shipsLeft(p));
  });

  test(`with ${fleet} ships, the pause menu leaves out the empty seat`, async () => {
    const { p } = await flown({ fleet });
    p.press('Escape');
    assert.equal((p.html('id="pause"').match(/pause-ship/g) ?? []).length, 6);
  });

  test(`with ${fleet} ships, a called ship gets its box only once it is there`, async () => {
    const { p, world } = await flown({ fleet });
    p.press('Escape'); // (also after a pause)
    p.press('Escape');
    p.press('KeyE');
    p.press('Digit3');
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
    if (dots) assert.equal(fullDots(p), dots);
  });
}

test('the result does not name the empty seat', async () => {
  const { p } = await flown();
  p.destroy(3, 4, 5);
  p.game.campaign.run!.state.over = null; // (once the campaign is won, the result shows the whole of it instead)
  p.game.render();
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
  p.press('Escape');
  p.press('Escape');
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

test("the ark's key gives way to whoever else has it, and says so", async () => {
  const { p } = await flown(),
    { controls } = p.game.config,
    [one, ...others] = controls.players;
  const set = (more: object) => {
    Object.assign(p.game.config.controls, more);
  };
  const shipped = { ...controls };
  assert.equal(p.game.campaign.arkKey, 'KeyE');
  assert.ok(p.down('KeyE').defaultPrevented, 'the browser does nothing with it');
  p.up('KeyE');
  set({ ark: 'ArrowLeft' });
  assert.ok(!('left' in p.game.steering.at(-1)!), 'an arrow that calls the ark moves no highlight');
  set(shipped);
  for (const other of [{ mute: 'KeyE' }, { mode: 'KeyE' }, { players: [{ ...one, secondary: 'KeyE' }, ...others] }]) {
    set(other);
    assert.equal(p.game.campaign.arkKey, undefined);
    set(shipped);
  }
});

/** The keys for what the ark can do, in a battle with some keys changed. */
async function helpKeysWith(
  change: (one: PlayerKeys, two: PlayerKeys) => Partial<ControlsConfig>,
): Promise<(string | undefined)[]> {
  const { p } = await flown(),
    { controls } = p.game.config;
  Object.assign(controls, change(controls.players[0], controls.players[1]));
  return [0, 1, 2].map((i) => p.game.campaign.helpKey(i));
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

test('the best main guns fire by themselves for each ship that is lost, on top of what is called', async () => {
  const { p, world } = await flown({ fleet: 5, mods: { bays: 1, guns: 3 }, safe: false });
  const shells = () =>
    world.projectiles.filter((s) => s.alive && s.owner.side === 0 && s.color === help.volley.color).length;
  for (const s of world.ships) s.invuln = 999;
  p.tick();
  assert.equal(shells(), 0);
  p.strike(1);
  p.tick(2);
  assert.ok(shells() > 0);
  assert.equal(p.game.campaign.left!.calls!.volley, 2);
});
