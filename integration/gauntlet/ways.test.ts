// The gauntlet's map in the real game (integration/support/bare-game.ts): choosing a way after a stop, what the screens say of missions, aces,
// bosses and the dock, for one player and for two, and today's map on the menu. (The rules: unit/src/gauntlet/gauntlet-map.test.ts. Online: unit/src/online/online-gauntlet.ways.test.ts.)
import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import type { StopKind } from '../../src/config/types.ts';
import type { CoopRun } from '../../src/gauntlet/coop.ts';
import { assertStarts } from '../../unit/support/says.ts';
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts';
import { OURS, type Side, THEIRS } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2, playerNumber } from '../../src/config/players.ts';
import { rulesetOf } from '../../src/match/ruleset.ts';

const TALON = 'talon_interceptor',
  CONCORD = 'concord_explorer';

// ---------------------------------------------------------------- situations

/** The menu, with a gauntlet of a first fight, a column of `ways`, and a last fight. `mission`: the only one there is. */
async function menu(ways: StopKind[], { mission = 'storm', two = false, touch = false } = {}): Promise<BareGame> {
  const p = await openGame({ touch }),
    { game } = p,
    { gauntlet } = game.config,
    [first, second, third] = gauntlet.fights,
    boss = gauntlet.fights[3].boss!;
  Object.assign(gauntlet, {
    graft: 0,
    signature: 0,
    missions: gauntlet.missions.filter((m) => m.id === mission),
    fights: [
      { ...first, stops: ['ship'] },
      { ...second, stops: ways, boss },
      { ...third, stops: ['ship'] },
    ],
  });
  game.setMode('gauntlet');
  if (two) game.coop.setTogether(true);
  game.choose(PLAYER_1, two ? CONCORD : TALON);
  if (two) game.choose(PLAYER_2, TALON);
  return p;
}
/** The first fight is won, with something to pick for it. */
async function wonFirst(ways: StopKind[], options?: Parameters<typeof menu>[1]): Promise<BareGame> {
  const p = await menu(ways, options);
  p.game.startMatch({ seed: 5 });
  win(p);
  return p;
}
/** ...and it is picked: next is the way, or the second stop if there is only one. */
async function onTheWay(ways: StopKind[], options?: Parameters<typeof menu>[1]): Promise<BareGame> {
  const p = await wonFirst(ways, options),
    { game } = p;
  if (options?.two) {
    game.coop.choose(PLAYER_1, 1);
    game.coop.choose(PLAYER_2, 1);
  } else game.gauntlet.choose(1);
  return p;
}
/** The fight is over, and this is how. */
function end(p: BareGame, winner: Side, crew = 5): void {
  const world = p.game.world!;
  for (const s of world.ships)
    if (s.side === THEIRS) s.alive = false;
    else Object.assign(s, { crew, invuln: 99 });
  world.endTimer = 0.5 * world.dt;
  const { step } = world;
  world.step = (...args) => {
    step.apply(world, args);
    if (world.over) world.winner = winner;
  };
  p.tick(2);
}
const win = (p: BareGame, crew?: number) => end(p, OURS, crew);
const fail = (p: BareGame, crew?: number) => end(p, THEIRS, crew);

// ---------------------------------------------------------------- what is on the screen

const ways = (p: BareGame) => p.all('data-way').map(words);
const highlighted = (p: BareGame) => p.all('data-way').findIndex((html) => /class="[^"]*\bsel\b/.test(html));
const title = (p: BareGame) => p.title('gauntlet-between');

// ---------------------------------------------------------------- one player

test('after the upgrade the whole map comes up, to choose a way on it', async () => {
  const p = await onTheWay(['ship', 'ace']);
  assert.deepEqual([p.game.state, title(p), ways(p).length], ['between', 'Choose your way', 2]);
  assert.equal(p.all('data-stop').length, 4);
});

test('a card says who waits at each stop, and what it brings', async () => {
  const p = await onTheWay(['ship', 'ace']),
    [ace] = ways(p).filter((w) => w.startsWith('Ace')),
    [ship] = ways(p).filter((w) => !w.startsWith('Ace'));
  const run = p.game.gauntlet.run!;
  assert.ok(ace.startsWith(`Ace: ${run.aces[1].name}Normal pilot`) && ace.includes('2 upgrades or repairs'), ace);
  assert.ok(ship.startsWith(`${run.opponents[1].name}Easy pilot`) && ship.includes('Upgrade or repair'), ship);
});

/** The card of the mission with this id, beside that of a ship. */
async function missionCard(mission: string): Promise<string> {
  const p = await onTheWay(['ship', 'mission'], { mission });
  return ways(p).find((w) => !w.startsWith(p.game.gauntlet.run!.opponents[1].name))!;
}

test('the card of a convoy raid says how many transports to stop', async () => {
  assertStarts(await missionCard('convoy'), 'Convoy raidStop 2 of 3 transports');
});

for (const [mission, says] of [
  ['jump-ship', 'Protect the jump shipKeep the rocks off it for 60 seconds'],
  ['storm', 'Ride out the stormGet through 40 seconds of meteors'],
  ['hold-out', 'Hold outLast 30 seconds, then fly into the exit gate'],
])
  test(`the card of a mission says how long it lasts: ${mission}`, async () => {
    assertStarts(await missionCard(mission), says);
  });

test('a mission that a tweak took away is a fight, on its card and while it is flown', async () => {
  const p = await wonFirst(['ship', 'mission'], { mission: 'convoy' }),
    { missions } = p.game.config;
  missions.list = missions.list.filter((m) => m.id !== 'convoy');
  p.game.gauntlet.choose(1);
  const at = ways(p).findIndex((w) => w.startsWith('Fight'));
  assert.notEqual(at, -1);
  p.game.gauntlet.choose(at);
  p.assertSays('run-line', 'Stop 2 of 3');
});

test('the card of a tug of war says where to tow the wreck', async () => {
  assertStarts(await missionCard('tug'), 'Tug of warTow the wreck into your gate, before they tow it into theirs');
});

test('picking a way is not heard as an upgrade', async () => {
  const p = await onTheWay(['ship', 'ace']),
    acted = mock.method(p.game.sound, 'acted', () => {}).mock;
  p.game.gauntlet.choose(0);
  assert.equal(p.game.state, 'playing');
  assert.equal(acted.callCount(), 0);
});

test('the keys move the highlight between the ways, and Enter flies the highlighted one', async () => {
  const p = await onTheWay(['ship', 'ace']),
    run = p.game.gauntlet.run!,
    { [1]: column } = run.map;
  assert.equal(highlighted(p), 0);
  p.press('KeyD');
  assert.equal(highlighted(p), 1);
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
  assert.equal(p.game.world!.ships[1].cfg.id, run.foeAt(1, column[1].kind).ship.id);
});

test('the offers say what comes next, if there is only one way', async () => {
  const p = await wonFirst(['boss']);
  p.assertSays('gauntlet-between', 'Next: Boss: The Kraken');
});

test('the offers say that a choice of ways comes after them', async () => {
  const p = await wonFirst(['ship', 'ace']);
  p.assertSays('gauntlet-between', 'choose your way');
});

test('a screen reader hears the ways there are', async () => {
  const p = await onTheWay(['ship', 'mission']);
  p.assertSays('announcer', 'Choose your way.', 'Pick a way: ');
  p.assertSays('announcer', 'Ride out the storm: Get through 40 seconds of meteors');
});

test('after an ace there are two picks, counted on the screen', async () => {
  const p = await onTheWay(['ace']);
  win(p, 12);
  p.assertSays('gauntlet-between', 'Pick 1 of 2');
  p.game.gauntlet.choose(0);
  p.assertSays('gauntlet-between', 'Pick 2 of 2');
  p.game.gauntlet.choose(0);
  assert.equal(p.game.state, 'playing');
});

test('a mission that is done says so', async () => {
  const p = await onTheWay(['mission']);
  win(p);
  assert.equal(title(p), 'Mission complete!');
});

test('a mission that failed says so, and leaves only the way on to pick', async () => {
  const p = await onTheWay(['mission']),
    { points } = p.game.gauntlet.run!;
  fail(p);
  assert.deepEqual([title(p), ways(p).length, p.game.gauntlet.run!.points], ['Mission failed', 1, points]);
  p.assertSays('gauntlet-between', 'No points and nothing to pick');
  p.press('Enter');
  p.assertSays('run-line', 'Stop 3 of 3');
});

test('a mission without any enemy ships fails in their colour all the same', async () => {
  const p = await onTheWay(['mission'], { mission: 'jump-ship' });
  fail(p);
  assert.ok(p.html('id="gauntlet-between"').includes(p.game.config.game.render.teamColors.orange[0]));
});

test('the last stop promises no upgrade, as there is none after it', async () => {
  const p = await onTheWay(['mission']);
  fail(p);
  assert.ok(!ways(p)[0].includes('pgrade'), ways(p)[0]);
});

test('a run that ends in a failed mission is not called cleared', async () => {
  const p = await menu(['mission']);
  p.game.config.gauntlet.fights.pop();
  p.game.startMatch({ seed: 5 });
  win(p);
  p.game.gauntlet.choose(1);
  fail(p);
  assert.equal(p.title('over'), 'The end of the gauntlet');
});

/** Count what happens from here on, as in a game without tweaks. */
function countAsShipped(p: BareGame): void {
  // (A gauntlet with only the one mission counts as tweaked, and such runs are not counted.)
  p.game.ruleset = rulesetOf(p.game.config);
  clearReports();
}

for (const [how, act] of [
  ['won', win],
  ['failed', fail],
  ['lost', (p: BareGame) => p.destroy(0)],
] as const)
  test(`a mission that is ${how} is counted as such`, async () => {
    const p = await onTheWay(['mission']);
    countAsShipped(p);
    act(p);
    assert.deepEqual(
      counted.filter((c) => c.startsWith('gauntlet/storm')),
      [`gauntlet/storm-${how}`],
    );
  });

test('a run lost in a mission says which', async () => {
  const p = await onTheWay(['mission']);
  p.destroy(0);
  p.assertSays('over', 'Run over', 'Lost at stop 2 of 3: Ride out the storm');
});

test('the dock says how much crew it brought back', async () => {
  const p = await onTheWay(['dock']);
  assert.equal(title(p), 'Repair dock');
  p.assertSays('gauntlet-between', `${p.game.gauntlet.run!.gained.crew} crew back aboard`);
});

test('a mission is flown in its own surroundings, against its own enemies', async () => {
  const p = await onTheWay(['mission'], { mission: 'jump-ship' }),
    { world } = p.game;
  assert.ok(world!.ward);
  assert.equal(world!.ships.length, 1);
});

test('what to do in a convoy raid stands over the fight', async () => {
  const p = await onTheWay(['mission'], { mission: 'convoy' });
  assert.equal(p.game.clockText, 'Stop 2 transports\n0 stopped, 0 got away');
});

test('the ships that may come next are built ahead, whichever way it goes', async () => {
  const p = await onTheWay(['ship', 'ace']),
    run = p.game.gauntlet.run!;
  assert.deepEqual(
    p.game
      .nextShips()
      .map((s) => s.id)
      .sort(),
    [run.ship.id, run.aces[1].id, run.opponents[1].id].sort(),
  );
});

test('the boss itself is built ahead, not the ship that would have come', async () => {
  const p = await wonFirst(['boss']),
    run = p.game.gauntlet.run!,
    boss = run.nextStarts[0].seats[1].ship.id;
  assert.ok(p.game.nextShips().some((s) => s.id === boss && s.id !== run.opponents[1].id));
});

// ---------------------------------------------------------------- two at one keyboard

test('two players each move a highlight of their own over the ways', async () => {
  const p = await onTheWay(['ship', 'ace'], { two: true });
  p.press('KeyL');
  assert.deepEqual(p.game.coop.choice, [0, 1]);
  const [first, second] = ways(p);
  assert.ok(
    first.includes('Player 1') && !first.includes('Player 2') && second.includes('Player 2'),
    `${first} | ${second}`,
  );
});

test('two players go on once both have picked a way', async () => {
  const p = await onTheWay(['ship', 'ace'], { two: true });
  p.tick(70);
  p.press('KeyF');
  assert.ok(ways(p)[0].includes('✓ Player 1'));
  assert.equal(p.game.state, 'between');
  p.press('Semicolon');
  assert.equal(p.game.state, 'playing');
});

test('a press on a way only highlights it, for both at one keyboard', async () => {
  const p = await onTheWay(['ship', 'ace'], { two: true });
  p.game.coop.lookAt(1);
  assert.deepEqual([p.game.state, p.game.coop.choice, p.game.coop.run!.picked], ['between', [1, 1], [null, null]]);
});

test('Enter flies both at one keyboard to the highlighted way', async () => {
  const p = await onTheWay(['ship', 'ace'], { two: true });
  p.tick(70);
  p.game.coop.lookAt(1);
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.coop.run!.path], ['playing', [0, 1]]);
});

/** What each of the two has picked, noted every time that the picks are taken. */
function picksAsTaken(t: TestContext, run: CoopRun): unknown[] {
  const taken: unknown[] = [],
    { take } = run;
  t.mock.method(run, 'take', () => {
    taken.push([...run.picked]);
    return take.call(run);
  });
  return taken;
}

test('Enter leaves the way that one of the two has settled on', async (t) => {
  const p = await onTheWay(['ship', 'ace'], { two: true }),
    { coop } = p.game;
  p.tick(70);
  coop.choose(PLAYER_1, 0);
  coop.lookAt(1);
  const taken = picksAsTaken(t, coop.run!);
  p.press('Enter');
  assert.deepEqual(taken.at(-1), [0, 1]);
});

test('flying both to a dock leaves the way on from there open', async () => {
  const p = await onTheWay(['dock', 'ship'], { two: true }),
    { coop } = p.game;
  coop.choose(PLAYER_2, 0);
  coop.fly();
  assert.deepEqual([p.game.state, coop.run!.path, coop.run!.picked], ['between', [0, 0], [null, null]]);
});

test('there is a button to fly to the highlighted stop', async () => {
  const p = await onTheWay(['ship', 'ace']);
  assert.ok(p.shows('btn-fly'));
  p.assertSays('btn-fly', 'Fly there');
});

test('two aces come for two players', async () => {
  const p = await onTheWay(['ace'], { two: true }),
    { runs } = p.game.coop.run!;
  assert.deepEqual(
    p.game.world!.ships.slice(2).map((s) => s.cfg.id),
    runs.map((r) => r.aces[1].id),
  );
});

test('a mission that two failed says so', async () => {
  const p = await onTheWay(['mission'], { two: true });
  fail(p);
  assert.equal(title(p), 'Mission failed');
});

test('after a mission that two failed the screen says whose ship was towed home', async () => {
  const p = await onTheWay(['mission'], { two: true });
  p.game.coop.fightOver({ crew: [5, 0], failed: true });
  p.assertSays('gauntlet-between', 'Player 2 was lost in this fight and has been towed home.');
});

test('two who are lost in a mission without enemy ships have lost, not drawn', async () => {
  const p = await onTheWay(['mission'], { two: true, mission: 'jump-ship' });
  p.destroy(0, 1);
  assert.equal(p.game.state, 'over');
  assert.deepEqual(p.game.coop.winners(), [2, 3]);
});

test('either of two at one keyboard is told where to tow the wreck', async () => {
  const p = await onTheWay(['mission'], { two: true, mission: 'tug' }),
    world = p.game.world!,
    [wreck] = world.wrecks;
  wreck.by = world.ships[1].id;
  assert.equal(p.game.clockText, 'Tow it into your gate');
});

test('an Enter pressed just as a fight for two ends flies nowhere yet', async () => {
  const p = await onTheWay(['ship', 'ace'], { two: true });
  p.game.dialogGrace = 0.5; // (as when a fight that leaves nothing to pick has just ended)
  p.press('Enter');
  assert.equal(p.game.state, 'between');
});

/** Two choose their way, and this is a key of player 1. */
async function withKey(use: 'primary' | 'secondary', key: string) {
  const p = await onTheWay(['ship', 'ace'], { two: true }),
    { game } = p;
  game.config.controls.players[0][use] = key;
  game.keys.use(game.config.controls);
  game.render();
  p.tick(70);
  return p;
}

test("with Enter as a player's fire key, the one of the number pad flies there", async () => {
  const p = await withKey('primary', 'Enter');
  p.press('NumpadEnter');
  assert.equal(p.game.state, 'playing');
});

test("Enter flies there even if it is a player's key for their special", async () => {
  const p = await withKey('secondary', 'Enter');
  p.press('Enter');
  assert.equal(p.game.state, 'playing');
});

test('the button names the Enter that flies there', async () => {
  const p = await withKey('primary', 'Enter');
  assert.equal(p.text('btn-fly'), 'Fly there (pad Enter)');
});

/** One player with a computer as wingman, who has picked upgrades for both ships and has two ways to go. */
async function withWingman(kinds: Parameters<typeof menu>[0] = ['ship', 'ace']): Promise<BareGame> {
  const p = await menu(kinds, { two: true }),
    { game } = p;
  game.coop.addWingman();
  game.startMatch({ seed: 5 });
  win(p);
  for (const i of [0, 1]) game.coop.choose(playerNumber(i), 1);
  p.tick(70); // (until the fire keys count)
  return p;
}

for (const key of ['KeyF', 'Enter'])
  test(`a wingman goes the way that player 1 picks with ${key}`, async () => {
    const p = await withWingman(),
      run = p.game.coop.run!,
      [, second] = run.ways;
    p.press('KeyD');
    p.press(key);
    assert.deepEqual([p.game.state, run.path[1]], ['playing', second]);
  });

test('with a wingman no way is marked with who picks it', async () => {
  const p = await withWingman();
  for (const way of ways(p)) assert.ok(!way.includes('Player 1') && !way.includes('wingman'), way);
});

test('Enter and the fire key in one go fly to one stop only', async () => {
  const p = await withWingman(['dock', 'ship']),
    run = p.game.coop.run!;
  p.game.coop.lookAt(run.ways.findIndex((way) => run.map[run.won][way].kind === 'dock'));
  p.down('KeyF');
  p.down('Enter');
  p.tick();
  assert.deepEqual([p.game.state, run.path.length], ['between', 2]);
});

test('the map says that the wingman comes along', async () => {
  const p = await withWingman();
  p.assertSays('gauntlet-between', 'Your wingman flies with you.');
});

test('a screen reader is asked for a way, and not for one together, with a wingman', async () => {
  const p = await withWingman();
  p.assertSays('announcer', 'Pick a way: ');
});
