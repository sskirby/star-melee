// Two players who fly the campaign's battles together at one keyboard, and what a player gets when their ship is lost with
// none in reserve: one that the crew flies (src/match/modes/campaign.ts), in the real game (integration/support/bare-game.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setOut } from '../support/campaign-game.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { AIPilot } from '../../src/ai/ai.ts';
import { Replay } from '../../src/replay/replay.ts';
import { saveWorld } from '../../src/sim/netstate.ts';
import { guardsNow, walkAway } from '../../src/campaign/quests.ts';
import { normAngle, radians, turned } from '../../src/maths/angles.ts';
import type { Campaign } from '../../src/campaign/campaign.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { equip, wellEquipped } from '../../unit/src/campaign/equipped.ts';

const SHIPS = ['starwing_brawler', 'chrome_raider', 'iron_swarm', 'kharr_raptor'];

/** A new campaign as it is kept, once it has been dealt out: each test that follows goes on with it, which is quicker. */
let dealt: string | undefined;

/** On the map, with this many ships. */
async function onMap({
  fleet = 3,
  who = 'two' as 'one' | 'two' | 'crew',
  countdown = false,
} = {}): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame({ countdown, saved: dealt ? { 'starMelee.campaign': dealt } : {} });
  p.game.setMode('campaign');
  if (dealt) p.game.startMatch();
  else setOut(p.game);
  dealt ??= localStorage.getItem('starMelee.campaign')!;
  const c = wellEquipped(p.game.campaign.run!);
  c.state.fleet = SHIPS.slice(0, fleet).map((id) => ({ id, crew: c.builtOf(id).crew }));
  p.game.campaign.setWhoFlies(who);
  return { p, c };
}

/** In the battle with the flagship, in which nobody is hurt but by the test. */
async function battle(options?: Parameters<typeof onMap>[0]) {
  const { p, c } = await onMap(options);
  c.state.ark = { ...c.state.flagship };
  c.state.escorts.length = 2;
  p.game.campaign.onMap((x) => x.attackFlagship());
  p.game.startsIn = 0;
  const world = p.game.world!;
  for (const s of world.ships) s.invuln = 999;
  p.tick();
  return {
    p,
    c,
    world,
    flown: () =>
      p.game.controllers.map((x) => ('human' in x ? `P${x.human + 1}` : 'ai' in x ? 'crew' : '-')).slice(0, 3),
  };
}
const lose = (world: Fight, seat: number) => {
  Object.assign(world.ships[seat], { invuln: 0, shield: 0 });
  world.damageShip(world.ships[seat], 9999);
};
/** All computer pilots are in danger, or none is. Returns what undoes it. */
const danger = (on: () => boolean) => {
  const update = AIPilot.prototype.update;
  AIPilot.prototype.update = function (this: AIPilot) {
    const keys = update.call(this);
    this.inDanger = on();
    return keys;
  };
  return () => {
    AIPilot.prototype.update = update;
  };
};

/** On the map with four ships, one player flying. `ships` are the four as the fleet has them. */
async function oneFlies() {
  const { p, c } = await onMap({ fleet: 4, who: 'one' });
  return { p, c, ships: [...c.state.fleet] };
}
/** And then two. */
async function twoFly() {
  const s = await oneFlies();
  s.p.game.campaign.setWhoFlies('two');
  return s;
}
/** The fourth ship, of the reserve, has gone to player 1. */
async function reserveForOne() {
  const s = await twoFly();
  s.p.game.campaign.onFleet((x) => x.assign(s.ships[3], 0));
  return s;
}
/** And then to player 2. */
async function reserveForTwo() {
  const s = await reserveForOne();
  s.p.game.campaign.onFleet((x) => x.assign(s.ships[3], 1));
  return s;
}
/** The buttons of the fleet that give a ship to a player. */
const giveButtons = (p: BareGame) => p.buttons('fleet').filter((b) => /^P\d|Lead/.test(b));

test('the map offers one player, two, or the crew to fly', async () => {
  const { p } = await oneFlies();
  assert.deepEqual(p.buttons('who-flies'), ['One flies', 'Two fly', 'Crew flies']);
});

test('with one flying, the fleet shows which ship is yours, which fly with it and which is in reserve', async () => {
  const { p } = await oneFlies();
  p.assertSays('fleet', 'Brawler', 'You', 'Raider', 'Wing', 'Swarm', 'Wing', 'Raptor', 'Reserve');
});

/** What a screen reader calls the buttons of the fleet that say `start`. */
const called = (p: BareGame, start: string) =>
  [...p.html('id="fleet"').matchAll(new RegExp(`aria-label="(${start}[^"]*)"`, 'g'))].map(([, name]) => name);

test('each Lead button is named after its ship, for a screen reader', async () => {
  const { p } = await oneFlies();
  assert.deepEqual(called(p, 'Lead'), [
    'Lead with the Chrome Raider',
    'Lead with the Iron Swarm',
    'Lead with the Kharr Raptor',
  ]);
});

test('the buttons that give a ship to a player say which ship, for a screen reader', async () => {
  const { p } = await twoFly();
  assert.equal(called(p, 'Player 2 flies')[0], 'Player 2 flies the Starwing Brawler');
});

test('one player can lead with any other ship', async () => {
  const { p } = await oneFlies();
  assert.deepEqual(giveButtons(p), ['Lead', 'Lead', 'Lead']);
});

test('with two flying, the fleet shows which ship each of them has', async () => {
  const { p } = await twoFly();
  p.assertSays('fleet', 'Brawler', 'Player 1', 'Raider', 'Player 2', 'Swarm', 'Wing', 'Raptor', 'Reserve');
});

test('either of two players can be given any ship', async () => {
  const { p } = await twoFly();
  assert.equal(giveButtons(p).join(), Array(4).fill('P1,P2').join());
});

test("a player who is given a ship of the reserve leaves the other's ship alone", async () => {
  const {
    c,
    ships: [brawler, raider, swarm, raptor],
  } = await reserveForOne();
  assert.deepEqual(c.state.fleet, [raptor, raider, swarm, brawler]);
});

test("a player who is given the other's ship swaps with them", async () => {
  const {
    c,
    ships: [brawler, raider, swarm, raptor],
  } = await reserveForTwo();
  assert.deepEqual(c.state.fleet, [raider, raptor, swarm, brawler]);
});

test('a player who is given the ship they have changes nothing', async () => {
  const {
    p,
    c,
    ships: [brawler, raider, swarm, raptor],
  } = await reserveForTwo();
  p.game.campaign.onFleet((x) => x.assign(raider, 0));
  assert.deepEqual(c.state.fleet, [raider, raptor, swarm, brawler]);
});

test('with one ship there is nothing to choose', async () => {
  const {
    p,
    c,
    ships: [brawler],
  } = await twoFly();
  c.state.fleet = [brawler];
  p.game.render();
  assert.deepEqual(giveButtons(p), []);
});

test('with only touch, two players are not offered, as they need a keyboard', async () => {
  const { p } = await twoFly();
  p.game.touchOnly = true;
  p.game.render();
  assert.deepEqual(p.buttons('who-flies'), ['You fly', 'Your crew flies']);
  assert.ok(!p.game.campaign.twoFly);
});

test('two fly the first two ships, and the crew the third', async () => {
  const { flown } = await battle();
  assert.deepEqual(flown(), ['P1', 'P2', 'crew']);
});

test('each of two players has keys of their own', async () => {
  const { p, world } = await battle();
  const [one, two] = world.ships,
    before = [one.angle, two.angle],
    [, keys] = p.game.config.controls.players;
  p.down(keys.left);
  p.tick(10);
  p.up(keys.left);
  assert.equal(one.angle, before[0]);
  assert.notEqual(two.angle, before[1]);
});

test('with two flying, the battle shows which ship is whose', async () => {
  const { p } = await battle();
  p.assertSays('hud', 'P1', 'Starwing Brawler', 'P2', 'Chrome Raider', 'Wing 3');
  assert.deepEqual(
    [0, 1, 2].map((i) => p.game.playerName(i)),
    ['Player 1', 'Player 2', 'Wing 3'],
  );
});

test('a player with one ship flies alone, whoever else would', async () => {
  const { p } = await battle({ fleet: 1 });
  assert.deepEqual(p.game.playersHere(), [0], "and not one of the Dominion's");
});

/** How many of the ships in the battle are the player's side. */
const ourShips = (p: BareGame) => p.game.world!.ships.filter((s) => !s.side).length;

for (const [who, ours, what] of [
  ['two', 2, 'each of two players has a ship'],
  ['one', 1, 'a player alone has one ship'],
  ['crew', 1, 'the crew has one ship'],
] as const) {
  test(`without launch bays ${what}`, async () => {
    const { p, c } = await onMap({ who });
    equip(c, {});
    p.game.render();
    assert.equal((p.text('fleet').match(/Reserve/g) ?? []).length, 3 - ours);
    c.state.ark = { ...c.state.flagship };
    p.game.campaign.onMap((x) => x.attackFlagship());
    assert.equal(ourShips(p), ours);
  });
}

/** Two were in a battle, without launch bays, and the page has been loaded again and the campaign gone on with. */
async function loadedAgain() {
  const { p, c } = await onMap({ who: 'two' });
  equip(c, {});
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.onMap((x) => x.attackFlagship());
  assert.equal(ourShips(p), 2);
  const again = await openGame({ saved: { ['starMelee.campaign']: localStorage.getItem('starMelee.campaign')! } });
  again.game.setMode('campaign');
  again.game.startMatch();
  return again;
}
/** And the battle was begun and left, which leads back to the map. */
async function backOnMap() {
  const p = await loadedAgain();
  p.game.campaign.startBattle();
  p.game.quitMatch();
  p.game.startMatch();
  return p;
}

test('that two fly is kept when the page is loaded again', async () => {
  const { game } = await loadedAgain();
  assert.deepEqual([game.campaign.twoFly, game.campaign.run!.launches], [true, 2]);
});

test('a battle that two are in is the same after the page is loaded again', async () => {
  const p = await loadedAgain();
  p.game.campaign.startBattle();
  assert.equal(ourShips(p), 2);
});

test('a change to one flying is kept at once', async () => {
  const p = await backOnMap();
  p.game.campaign.setWhoFlies('one');
  assert.ok(!localStorage.getItem('starMelee.campaign')!.includes('"pilots"'));
  assert.equal(p.game.campaign.run!.launches, 1);
});

test('a battle that the crew flies for two has only the launch bays of the ark', async () => {
  const p = await backOnMap();
  p.game.campaign.setWhoFlies('one');
  p.game.campaign.setWhoFlies('two');
  p.game.campaign.startBattle(true);
  assert.equal(ourShips(p), 1);
});

test('who loses a ship gets the next of the reserve, as ever', async () => {
  const { p, world, flown } = await battle({ fleet: 4 });
  lose(world, 1);
  p.tickUntil(() => world.ships[1].alive, 60 * 20);
  assert.equal(world.ships[1].cfg.id, 'kharr_raptor');
  assert.deepEqual([flown(), p.game.campaign.takeOvers], [['P1', 'P2', 'crew'], []]);
});

for (const who of ['one', 'two'] as const) {
  const flying = `(${who} flying)`,
    seat = who === 'two' ? 'P2' : 'P1',
    lost = who === 'two' ? 1 : 0;

  /** The player's ship has just been lost, with none in reserve. The crew's ships are in danger until `safe` is called. */
  const shipLost = async (t: TestContext) => {
    let inDanger = true;
    t.after(danger(() => inDanger));
    const s = await battle({ who, countdown: true });
    if (who === 'one') s.world.ships[1].crew = 1; // (the other of the crew's has more)
    lose(s.world, lost);
    return {
      ...s,
      safe: () => {
        inDanger = false;
      },
    };
  };
  /** The player has seen it blow up, and been told which ship they get. */
  const waiting = async (t: TestContext) => {
    const s = await shipLost(t);
    s.p.tick(120);
    return s;
  };
  /** That ship is out of danger, and theirs. */
  const handedOver = async (t: TestContext) => {
    const s = await waiting(t);
    s.safe();
    s.p.tick();
    return s;
  };
  /** The countdown is over and gone. */
  const flyingIt = async (t: TestContext) => {
    const s = await handedOver(t);
    s.p.tick(280);
    return s;
  };

  test(`with none in reserve a player is told which ship they take over, after seeing theirs blow up ${flying}`, async (t) => {
    const { p } = await shipLost(t);
    p.tick(60);
    assert.ok(!p.shows('taking-over'));
    p.tick(60);
    assert.equal(
      p.text('taking-over'),
      who === 'two' ? 'Get ready: Player 2 takes over the Iron Swarm' : 'Get ready: you take over the Iron Swarm',
    );
  });

  test(`the crew flies the ship on until it is out of danger ${flying}`, async (t) => {
    const { p, flown } = await waiting(t);
    assert.ok(flown()[2] === 'crew' && !p.shows('countdown'));
  });

  test(`out of danger, the ship of the crew's is the player's ${flying}`, async (t) => {
    const { p, flown } = await handedOver(t);
    assert.deepEqual([flown()[2], flown()[lost]], [seat, '-']);
    assert.equal(
      p.text('taking-over'),
      who === 'two' ? 'Player 2 flies the Iron Swarm now' : 'You fly the Iron Swarm now',
    );
  });

  test(`everything stands still for a countdown when a ship is taken over, and then goes on ${flying}`, async (t) => {
    const { p, world } = await handedOver(t),
      { time } = world;
    assert.ok(p.text('countdown').startsWith('3'), p.text('countdown'));
    p.tick(170);
    assert.equal(world.time, time);
    p.tick(20);
    assert.ok(world.time > time);
    p.tick(90);
    assert.ok(!p.shows('taking-over') && !p.shows('countdown'));
  });

  test(`a player flies the ship they took over with their own keys ${flying}`, async (t) => {
    const { p, world } = await flyingIt(t),
      ship = world.ships[2],
      { left, primary } = p.game.config.controls.players[lost],
      { angle } = ship;
    p.down(left);
    p.tick(10);
    p.up(left);
    assert.notEqual(ship.angle, angle);
    assert.match(p.text('hud'), new RegExp(`P${lost + 1} ?Iron Swarm`));
    const label = p.text('hud').split('Iron Swarm')[1];
    assert.ok(label.includes(primary === 'Semicolon' ? ';' : 'F'), `${primary}: their own keys`);
  });

  test(`a ship that was taken over is named after the player, and the lost one as a wing ${flying}`, async (t) => {
    const { p } = await flyingIt(t);
    assert.equal(p.game.playerName(2), who === 'two' ? 'Player 2' : 'You');
    assert.equal(p.game.playerName(lost), `Wing ${lost + 1}`);
  });
}

test('a ship that never gets out of danger is handed over all the same', async (t) => {
  t.after(danger(() => true));
  const { p, world, flown } = await battle();
  lose(world, 1);
  p.tick(60 * 7);
  assert.equal(flown()[2], 'crew');
  p.tick(60);
  assert.equal(flown()[2], 'P2');
});

/** A lone player waits for a ship of the crew's, which is then lost too. The crew's are in danger until `safe` is called. */
async function nextShipLost(t: TestContext) {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const s = await battle({ who: 'one' });
  s.world.ships[1].crew = 1;
  lose(s.world, 0);
  s.p.tick(120);
  s.p.assertSays('taking-over', 'Iron Swarm');
  lose(s.world, 2);
  s.p.tick(2);
  return {
    ...s,
    safe: () => {
      inDanger = false;
    },
  };
}
/** Player 2 has lost their ship, and half a second later player 1, with one of the crew's left. */
async function bothLost(t: TestContext) {
  t.after(danger(() => false));
  const s = await battle();
  lose(s.world, 1);
  s.p.tick(30);
  lose(s.world, 0);
  s.p.tick(150);
  return s;
}

test('if the ship that a player waits for is lost first, they are told of another', async (t) => {
  const { p } = await nextShipLost(t);
  p.assertSays('taking-over', 'Chrome Raider');
});

test('a player whose next ship was lost gets the other one, once it is safe', async (t) => {
  const { p, flown, safe } = await nextShipLost(t);
  safe();
  p.tick(2);
  assert.deepEqual(flown(), ['-', 'P1', 'crew']);
});

test('of two players who wait for a ship, the one who lost theirs first comes first', async (t) => {
  const { p, flown } = await bothLost(t);
  assert.deepEqual(flown(), ['P1', '-', 'P2']);
  assert.ok(p.game.world!.endTimer === null);
});

test('nobody takes over anything if the crew flies', async (t) => {
  t.after(danger(() => false));
  const { p, world, flown } = await battle({ who: 'crew' });
  lose(world, 0);
  p.tick(300);
  assert.deepEqual(flown(), ['crew', 'crew', 'crew']);
});

test('a player whose ship got away takes over nothing', async (t) => {
  t.after(danger(() => false));
  const { p, world, flown } = await battle();
  Object.assign(world.ships[1], { alive: false, left: true });
  p.tick(300);
  assert.deepEqual(flown(), ['P1', 'P2', 'crew']);
});

test("of two players who lose their ships at once, only one takes over the last of the crew's", async (t) => {
  t.after(danger(() => true));
  const { p, world } = await battle();
  lose(world, 0);
  lose(world, 1);
  p.tick(300);
  assert.deepEqual(
    p.game.campaign.takeOvers.map((o) => o.seat),
    [2],
  );
});

test("nobody takes over a rebel's ship", async (t) => {
  t.after(danger(() => false));
  const { p, world, flown } = await battle();
  Object.assign(world.seats[2], { joins: true });
  lose(world, 1);
  p.tick(300);
  assert.deepEqual(flown(), ['P1', 'P2', 'crew']);
});

test('the ark helps the ship that the player is about to get, before anybody says so', async () => {
  const { p, world } = await battle({ who: 'one' });
  world.ships[1].crew = 1;
  lose(world, 0);
  p.tick(5);
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate');
  assert.equal(p.game.recording!.calls[0].seat, 2);
});

test('the ark helps the ship that the player flies now', async (t) => {
  t.after(danger(() => false));
  const { p, world } = await battle({ who: 'one' });
  world.ships[1].crew = 1;
  lose(world, 0);
  p.tickUntil(() => p.game.playersHere()[0] === 2, 300);
  p.tick(5);
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate');
  const [crate] = world.powerUps.filter((u) => u.sent),
    away = (i: number) => world.arena.distance(world.ships[i], crate);
  assert.ok(away(2) < away(1) && away(2) < 300);
});

test('a replay of a battle with a take-over goes as the battle did, also after a jump back', async () => {
  const { p, world } = await battle({ who: 'one' }),
    { left, thrust, primary } = p.game.config.controls.players[0];
  const blow = (w: Fight) => {
    w.ships[1].crew = 1;
    lose(w, 0);
  };
  blow(world);
  // (The blow is the test's own: the same one, before the same step.)
  const blows = (r: Replay) => {
    const step = r.world.step.bind(r.world);
    r.world.step = (keys) => {
      if (Math.round(r.world.time * 60) === 1) blow(r.world);
      step(keys);
    };
    for (const s of r.world.ships) s.invuln = 999;
  };
  p.tickUntil(() => p.game.playersHere()[0] === 2, 600);
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate'); // (for the ship that they fly now)
  for (const key of [left, thrust, primary]) {
    p.down(key);
    p.tick(40);
    p.up(key);
  }
  p.tick(120);
  const recording = p.game.recording!,
    ended = JSON.stringify(saveWorld(world)),
    replay = new Replay(recording);
  blows(replay);
  while (!replay.over) replay.advance();
  assert.equal(JSON.stringify(saveWorld(replay.world)), ended);
  replay.seek(0.5);
  while (!replay.over) replay.advance();
  assert.equal(JSON.stringify(saveWorld(replay.world)), ended);
});

/** The start of the replay of a battle in which player 1 lost their ship, took over the third, and later won. `names`: what each ship's player is called now. */
async function replayOfTakeOver() {
  const { p, world } = await battle({ who: 'one' }),
    names = () => [0, 1, 2].map((i) => p.game.playerName(i));
  world.ships[1].crew = 1;
  lose(world, 0);
  p.tickUntil(() => p.game.playersHere()[0] === 2, 600);
  p.tick(300);
  const { length } = p.game.controllers;
  p.strike(...Array.from({ length }, (_, i) => i).slice(3));
  p.tickUntil(() => p.game.state === 'over', 600);
  assert.deepEqual(names(), AFTER);
  p.game.rewatch.watch();
  p.game.rewatch.seek(0);
  p.tickUntil(() => !!p.game.rewatch.replay && !p.game.rewatch.replay.jumped, 600);
  return { p, names, rewatch: p.game.rewatch, followed: () => p.game.renderer.followed };
}
const BEFORE = ['You', 'Wing 2', 'Wing 3'],
  AFTER = ['Wing 1', 'Wing 2', 'You'];

test('a replay shows who flew what at the time, and follows their ship', async () => {
  const { p, names, followed } = await replayOfTakeOver();
  assert.deepEqual([names(), followed()], [BEFORE, 0]);
  p.assertSays('hud', 'Starwing Brawler', 'Wing 2', 'Wing 3');
});

test('a replay that plays on to a take-over goes on with the ship taken over', async () => {
  const { p, names, rewatch, followed } = await replayOfTakeOver();
  p.tickUntil(() => names()[2] === 'You', 600);
  assert.ok(rewatch.replay, 'it still plays');
  assert.deepEqual([names(), followed()], [AFTER, 2]);
});

test('a replay sent past a take-over shows who flew what then', async () => {
  const { p, names, rewatch, followed } = await replayOfTakeOver();
  rewatch.seek(0.95);
  p.tickUntil(() => !rewatch.replay!.jumped, 600);
  assert.deepEqual([names(), followed()], [AFTER, 2]);
});

test('after a replay left before a take-over, the result is as it was', async () => {
  const { names, rewatch, followed } = await replayOfTakeOver();
  assert.deepEqual(names(), BEFORE);
  rewatch.end();
  assert.deepEqual([names(), followed()], [AFTER, 2]);
});

/** Player 1 has lost their ship, and has taken over the third. */
async function otherSeats(t: TestContext) {
  t.after(danger(() => false));
  const s = await battle();
  lose(s.world, 0);
  s.p.tickUntil(() => s.flown()[2] === 'P1', 600);
  return { ...s, game: s.p.game };
}

test('a player who takes over a ship plays from its seat', async (t) => {
  const { game, flown } = await otherSeats(t);
  assert.deepEqual(
    [flown(), game.playersHere()],
    [
      ['-', 'P2', 'P1'],
      [2, 1],
    ],
  );
});

test('with the players in other seats, each keeps their own name at the pointer, and touch stays with player 1', async (t) => {
  const { game } = await otherSeats(t);
  assert.deepEqual([game.hud.pointerName(2), game.hud.pointerName(1), game.touchPlayer()], ['P1', 'P2', 0]);
});

test('the crowd of the fight knows which seats have people after a take-over', async (t) => {
  const { game } = await otherSeats(t);
  assert.deepEqual(
    game.fightCrowd!.slice(0, 3).map((x) => x.human),
    [false, true, true],
  );
});

test("the sound takes the new seat for one of the players' own", async (t) => {
  const { game } = await otherSeats(t);
  assert.ok(game.sound.ownSeats.has(2));
});

test('the camera follows neither of two players, also after a take-over', async (t) => {
  const { game } = await otherSeats(t);
  assert.equal(game.renderer.followed, null);
});

test('by touch the ship that was taken over turns from where it points', async (t) => {
  const { p, game, world } = await otherSeats(t),
    aim = turned(world.ships[2].angle, radians(2));
  game.keys.touch[0] = { aim, thrust: false, primary: false, secondary: false };
  p.tick(120);
  assert.ok(Math.abs(normAngle(world.ships[2].angle - aim)) < 0.1);
});

test('the pause screen names no third player after a take-over', async (t) => {
  const { p, game } = await otherSeats(t);
  game.togglePause();
  assert.doesNotMatch(p.html('id="pause"'), /Player 3/);
});

/** A lone player has lost their ship, and the camera has gone on to the one that they will get, which is still in danger. */
async function watchingNext(t: TestContext) {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const s = await battle({ who: 'one' }),
    { renderer } = s.p.game;
  s.world.ships[1].crew = 1;
  assert.equal(renderer.followed, 0);
  lose(s.world, 0);
  s.p.tick(120);
  return {
    ...s,
    renderer,
    safe: () => {
      inDanger = false;
    },
  };
}

test("a lone player's camera goes on to the new ship", async (t) => {
  const { renderer } = await watchingNext(t);
  assert.equal(renderer.followed, 2);
});

test('a lone player is still one person while waiting for a new ship, so no ship gets a marker', async (t) => {
  const { p, renderer, world } = await watchingNext(t);
  p.game.setRendering(true);
  p.tick();
  assert.deepEqual(
    world.ships.filter((s) => s.alive).map((s) => renderer.shipView(s.id)!.mark.mesh.visible),
    world.ships.filter((s) => s.alive).map(() => false),
  );
});

test('the camera stays with the new ship if the drawing detail changes while the player waits for it', async (t) => {
  const { p, renderer } = await watchingNext(t);
  p.game.changeSetting('detail', 'low');
  assert.ok(
    renderer.followed === 2 && renderer.ownSeats.has(2) && renderer.people.has(2) && renderer.pointedOut!.has(2),
  );
});

test('the ark helps the ship that a player is waiting for, also after the drawing detail changes', async (t) => {
  const { p, world } = await watchingNext(t);
  p.game.changeSetting('detail', 'low');
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate');
  const [crate] = world.powerUps.filter((u) => u.sent),
    away = (i: number) => world.arena.distance(world.ships[i], crate);
  assert.ok(away(2) < away(1) && away(2) < 300);
});

test('nobody takes over anything once the battle is decided', async (t) => {
  const { p, world, safe } = await watchingNext(t);
  p.strike(...world.sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(2);
  assert.ok(world.endTimer !== null);
  safe();
  p.tick(2);
  assert.ok(!p.shows('taking-over') && p.game.playersHere()[0] === 0);
});

/** Player 2 has lost their ship and waits for one of the crew's. `holds` is what the sound is told to hold from here on. */
async function aboutToTakeOver(t: TestContext) {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const s = await battle({ countdown: true }),
    holds: boolean[] = [],
    { sound } = s.p.game,
    hold = sound.hold.bind(sound);
  sound.hold = (on) => {
    holds.push(on);
    hold(on);
  };
  lose(s.world, 1);
  s.p.tick(120);
  return {
    ...s,
    holds,
    safe: () => {
      inDanger = false;
    },
  };
}
/** The ship got out of danger during a slow frame. */
async function slowFrame(t: TestContext) {
  const s = await aboutToTakeOver(t),
    { time } = s.world;
  s.safe();
  s.p.game.tick(0.2);
  return { ...s, time };
}

test('a screen reader hears which ship a player takes over', async (t) => {
  const { p } = await aboutToTakeOver(t);
  assert.equal(p.game.campaign.takeOvers.length, 1);
  p.assertSays('announcer', 'Get ready: Player 2 takes over the Iron Swarm.');
});

test('a slow frame ends where the countdown of a take-over begins, with the sound held', async (t) => {
  const { world, flown, holds, time } = await slowFrame(t);
  assert.ok(flown()[2] === 'P2' && world.time - time < 0.05);
  assert.equal(holds.at(-1), true);
});

test('a new fight knows nothing of the take-over in the last', async (t) => {
  const { p } = await slowFrame(t);
  p.game.showMenu();
  assert.deepEqual(p.game.campaign.takeOvers, []);
});

test('between two rounds of a quest nobody has lost a ship, and player 2 keeps theirs', async () => {
  const { p, c } = await onMap(),
    { fleet } = c.state,
    all = [...fleet],
    at = { ...c.state.ark };
  Object.assign(c.state, {
    terrain: [],
    places: c.state.places.filter((x) => x.row !== at.row || x.col !== at.col),
    quests: [{ id: 'tournament', step: 1, at, until: 99 }],
  });
  const [q] = c.state.quests!;
  q.guards = c.drawGuards(guardsNow(c, q), 5);
  p.game.campaign.onMap((x) => x.fightFor(q));
  assert.deepEqual([p.game.state, p.game.playersHere()], ['playing', [0]], "one ship, which is player 1's");
  p.destroy(...p.game.world!.sides.flatMap((side, i) => (side ? [i] : [])));
  assert.equal(q.won, 1);
  assert.ok(walkAway(c, q));
  assert.deepEqual(
    c.state.fleet.map((f) => f.id),
    all.map((f) => f.id),
  );
});

test('player 2 keeps their ship when player 1 loses theirs', async () => {
  const { p, c } = await onMap(),
    [, raider, swarm] = c.state.fleet;
  const planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!;
  Object.assign(c.state, { ark: { row: planet.row, col: planet.col }, terrain: [] });
  p.game.campaign.onMap((x) => x.act(0));
  assert.equal(p.game.state, 'playing');
  p.destroy(0, ...p.game.world!.sides.flatMap((side, i) => (side ? [i] : [])));
  assert.deepEqual(c.state.fleet, [swarm, raider]);
});
