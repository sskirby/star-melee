// Two players who fly the campaign's battles together at one keyboard, and what a player gets when their ship is lost with
// none in reserve: one that the crew flies (src/modes/campaign.ts), in the real game (test/bare-game.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { AIPilot } from '../src/ai.ts';
import { Replay } from '../src/replay.ts';
import { saveWorld } from '../src/netstate.ts';
import { guardsNow, walkAway } from '../src/quests.ts';
import { normAngle, radians, turned } from '../src/angles.ts';
import type { Campaign } from '../src/campaign.ts';
import type { World } from '../src/sim.ts';
import { wellEquipped } from './helpers.ts';

const SHIPS = ['starwing_brawler', 'chrome_raider', 'iron_swarm', 'kharr_raptor'];

/** On the map, with this many ships. */
async function onMap({ fleet = 3, who = 'two' as 'one' | 'two' | 'crew', countdown = false } = {}): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame({ countdown });
  p.game.setMode('campaign');
  p.game.campaign.startNew(7);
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
  return { p, c, world, flown: () => p.game.controllers.map((x) => ('human' in x ? `P${x.human + 1}` : 'ai' in x ? 'crew' : '-')).slice(0, 3) };
}
const lose = (world: World, seat: number) => { Object.assign(world.ships[seat], { invuln: 0, shield: 0 }); world.damageShip(world.ships[seat], 9999); };
/** All computer pilots are in danger, or none is. Returns what undoes it. */
const danger = (on: () => boolean) => {
  const update = AIPilot.prototype.update;
  AIPilot.prototype.update = function (this: AIPilot) { const keys = update.call(this); this.inDanger = on(); return keys; };
  return () => { AIPilot.prototype.update = update; };
};

test('the map says who flies, and gives either player any ship while the other keeps theirs', async () => {
  const { p, c } = await onMap({ fleet: 4, who: 'one' });
  const buttons = () => p.buttons('fleet').filter((b) => /^P\d|Lead/.test(b));
  assert.deepEqual(p.buttons('who-flies'), ['One flies', 'Two fly', 'Crew flies']);
  assert.match(p.text('fleet'), /Brawler.*You.*Raider.*Wing.*Swarm.*Wing.*Raptor.*Reserve/);
  assert.deepEqual(buttons(), ['Lead', 'Lead', 'Lead']);
  p.game.campaign.setWhoFlies('two');
  assert.match(p.text('fleet'), /Brawler.*Player 1.*Raider.*Player 2.*Swarm.*Wing.*Raptor.*Reserve/);
  assert.equal(buttons().join(), Array(4).fill('P1,P2').join());
  const [brawler, raider, swarm, raptor] = c.state.fleet;
  p.game.campaign.onFleet((x) => x.assign(raptor, 0));
  assert.deepEqual(c.state.fleet, [raptor, raider, swarm, brawler], 'player 2 keeps theirs');
  p.game.campaign.onFleet((x) => x.assign(raptor, 1));
  assert.deepEqual(c.state.fleet, [raider, raptor, swarm, brawler], 'they swap');
  p.game.campaign.onFleet((x) => x.assign(raider, 0));
  assert.deepEqual(c.state.fleet, [raider, raptor, swarm, brawler]);
  c.state.fleet = [brawler];
  p.game.render();
  assert.deepEqual(buttons(), [], 'nothing to choose from');
  p.game.touchOnly = true;
  p.game.render();
  assert.deepEqual(p.buttons('who-flies'), ['You fly', 'Your crew flies'], 'two need a keyboard');
  assert.ok(!p.game.campaign.twoFly);
});

test('two fly the first two ships, each with their own keys', async () => {
  const { p, world, flown } = await battle();
  assert.deepEqual(flown(), ['P1', 'P2', 'crew']);
  const [one, two] = world.ships, before = [one.angle, two.angle], [, keys] = p.game.config.controls.players;
  p.down(keys.left);
  p.tick(10);
  p.up(keys.left);
  assert.equal(one.angle, before[0]);
  assert.notEqual(two.angle, before[1]);
  assert.match(p.text('hud'), /P1.*Starwing Brawler.*P2.*Chrome Raider.*Wing 3/);
  assert.deepEqual([0, 1, 2].map((i) => p.game.playerName(i)), ['Player 1', 'Player 2', 'Wing 3']);
});

test('a player with one ship flies alone, whoever else would', async () => {
  const { p } = await battle({ fleet: 1 });
  assert.deepEqual(p.game.playersHere(), [0], 'and not one of the Dominion\'s');
});

test('with one launch bay each of two players has a ship, and somebody alone, or the crew, has one', async () => {
  for (const [who, ours] of [['two', 2], ['one', 1], ['crew', 1]] as const) {
    const { p, c } = await onMap({ who });
    c.state.refits = [];
    p.game.render();
    assert.equal((p.text('fleet').match(/Reserve/g) ?? []).length, 3 - ours, who);
    c.state.ark = { ...c.state.flagship };
    p.game.campaign.onMap((x) => x.attackFlagship());
    assert.equal(p.game.world!.ships.filter((s) => !s.side).length, ours, who);
  }
});

test('who flies is kept: a battle that two are in is the same after the page is loaded again', async () => {
  const { p, c } = await onMap({ who: 'two' }), { game } = p, ours = () => game.world!.ships.filter((s) => !s.side).length;
  c.state.refits = [];
  c.state.ark = { ...c.state.flagship };
  game.campaign.onMap((x) => x.attackFlagship());
  assert.equal(ours(), 2);
  const again = await openGame({ saved: { ['kirbyMelee.campaign']: localStorage.getItem('kirbyMelee.campaign')! } });
  again.game.setMode('campaign');
  again.game.startMatch();
  assert.deepEqual([again.game.campaign.twoFly, again.game.campaign.run!.launches], [true, 2]);
  again.game.campaign.startBattle();
  assert.equal(again.game.world!.ships.filter((s) => !s.side).length, 2);
  again.game.quitMatch();
  again.game.startMatch();
  again.game.campaign.setWhoFlies('one');
  assert.ok(!localStorage.getItem('kirbyMelee.campaign')!.includes('"pilots"'), 'at once');
  assert.equal(again.game.campaign.run!.launches, 1);
  again.game.campaign.setWhoFlies('two');
  again.game.campaign.startBattle(true);
  assert.equal(again.game.world!.ships.filter((s) => !s.side).length, 1, 'the crew has the bays that there are');
});

test('who loses a ship gets the next of the reserve, as ever', async () => {
  const { p, world, flown } = await battle({ fleet: 4 });
  lose(world, 1);
  p.tickUntil(() => world.ships[1].alive, 60 * 20);
  assert.equal(world.ships[1].cfg.id, 'kharr_raptor');
  assert.deepEqual([flown(), p.game.campaign.takeOvers], [['P1', 'P2', 'crew'], []]);
});

for (const who of ['one', 'two'] as const) {
  test(`with none in reserve a player takes over a ship of the crew's, once it is safe and after a countdown (${who} flying)`, async (t) => {
    let inDanger = true;
    t.after(danger(() => inDanger));
    const { p, world, flown } = await battle({ who, countdown: true }), lost = who === 'two' ? 1 : 0;
    if (who === 'one') world.ships[1].crew = 1; // (the other of the crew's has more)
    lose(world, lost);
    p.tick(60);
    assert.ok(!p.shows('taking-over'), 'first they see it blow up');
    p.tick(60);
    assert.equal(p.text('taking-over'), who === 'two' ? 'Get ready: Player 2 takes over the Iron Swarm' : 'Get ready: you take over the Iron Swarm');
    assert.ok(flown()[2] === 'crew' && !p.shows('countdown'), 'the crew gets it out of danger');
    inDanger = false;
    p.tick();
    assert.equal(flown()[2], who === 'two' ? 'P2' : 'P1');
    assert.equal(flown()[lost], '-');
    assert.equal(p.text('taking-over'), who === 'two' ? 'Player 2 flies the Iron Swarm now' : 'You fly the Iron Swarm now');
    const { time } = world, ship = world.ships[2];
    assert.match(p.text('countdown'), /^3/);
    p.tick(170);
    assert.equal(world.time, time, 'everything stands still');
    p.tick(20);
    assert.ok(world.time > time);
    p.tick(90);
    assert.ok(!p.shows('taking-over') && !p.shows('countdown'));

    const { left, primary } = p.game.config.controls.players[lost], { angle } = ship;
    p.down(left);
    p.tick(10);
    p.up(left);
    assert.notEqual(ship.angle, angle);
    assert.match(p.text('hud'), new RegExp(`P${lost + 1} ?Iron Swarm`));
    const label = p.text('hud').split('Iron Swarm')[1];
    assert.ok(label.includes(p.game.config.controls.players[lost].primary === 'Semicolon' ? ';' : 'F'), `${primary}: their own keys`);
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

test('if that ship is lost first, the player waits for another, and the one who lost theirs first comes first', async (t) => {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const { p, world, flown } = await battle({ who: 'one' });
  world.ships[1].crew = 1;
  lose(world, 0);
  p.tick(120);
  assert.match(p.text('taking-over'), /Iron Swarm/);
  lose(world, 2);
  p.tick(2);
  assert.match(p.text('taking-over'), /Chrome Raider/);
  inDanger = false;
  p.tick(2);
  assert.deepEqual(flown(), ['-', 'P1', 'crew']);

  const both = await battle();
  lose(both.world, 1);
  both.p.tick(30);
  lose(both.world, 0);
  both.p.tick(150);
  assert.deepEqual(both.flown(), ['P1', '-', 'P2']);
  assert.ok(both.p.game.world!.endTimer === null);
});

test('nobody takes over anything if the crew flies, nor a rebel\'s ship, nor after getting away', async (t) => {
  t.after(danger(() => false));
  const crew = await battle({ who: 'crew' });
  lose(crew.world, 0);
  crew.p.tick(300);
  assert.deepEqual(crew.flown(), ['crew', 'crew', 'crew']);

  const { p, world, flown } = await battle();
  Object.assign(world.ships[1], { alive: false, left: true });
  p.tick(300);
  assert.deepEqual(flown(), ['P1', 'P2', 'crew']);

  const rebels = await battle();
  Object.assign(rebels.world.seats[2], { joins: true });
  lose(rebels.world, 1);
  rebels.p.tick(300);
  assert.deepEqual(rebels.flown(), ['P1', 'P2', 'crew']);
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
  const [crate] = world.powerUps.filter((u) => u.sent), away = (i: number) => world.arena.distance(world.ships[i], crate);
  assert.ok(away(2) < away(1) && away(2) < 300);
});

test('a replay of a battle with a take-over goes as the battle did, also after a jump back', async () => {
  const { p, world } = await battle({ who: 'one' }), { left, thrust, primary } = p.game.config.controls.players[0];
  const blow = (w: World) => { w.ships[1].crew = 1; lose(w, 0); };
  blow(world);
  // (The blow is the test's own: the same one, before the same step.)
  const blows = (r: Replay) => { const step = r.world.step.bind(r.world); r.world.step = (keys) => { if (Math.round(r.world.time * 60) === 1) blow(r.world); step(keys); }; for (const s of r.world.ships) s.invuln = 999; };
  p.tickUntil(() => p.game.playersHere()[0] === 2, 600);
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate'); // (for the ship that they fly now)
  for (const key of [left, thrust, primary]) { p.down(key); p.tick(40); p.up(key); }
  p.tick(120);
  const recording = p.game.recording!, ended = JSON.stringify(saveWorld(world)), replay = new Replay(recording);
  blows(replay);
  while (!replay.over) replay.advance();
  assert.equal(JSON.stringify(saveWorld(replay.world)), ended);
  replay.seek(0.5);
  while (!replay.over) replay.advance();
  assert.equal(JSON.stringify(saveWorld(replay.world)), ended);
});

test('a replay shows who flew what at the time, and follows their ship', async () => {
  const { p, world } = await battle({ who: 'one' }), names = () => [0, 1, 2].map((i) => p.game.playerName(i));
  world.ships[1].crew = 1;
  lose(world, 0);
  p.tickUntil(() => p.game.playersHere()[0] === 2, 600);
  p.tick(300);
  const { length } = p.game.controllers;
  p.strike(...Array.from({ length }, (_, i) => i).slice(3));
  p.tickUntil(() => p.game.state === 'over', 600);
  assert.deepEqual(names(), ['Wing 1', 'Wing 2', 'You']);
  p.game.watchReplay();
  p.game.seekReplay(0);
  p.tickUntil(() => !!p.game.replay && !p.game.replay.jumped, 600);
  assert.deepEqual([names(), p.game.renderer.followed], [['You', 'Wing 2', 'Wing 3'], 0]);
  assert.match(p.text('hud'), /Starwing Brawler.*Wing 2.*Wing 3/);
  p.game.seekReplay(0.95);
  p.tick(200);
  assert.deepEqual([names(), p.game.renderer.followed], [['Wing 1', 'Wing 2', 'You'], 2]);
  p.game.seekReplay(0);
  p.tick(30);
  p.game.endReplay();
  assert.deepEqual(names(), ['Wing 1', 'Wing 2', 'You'], 'and the result is as it was');
});

test('with the players in other seats, each has their own keys, name, finger and voice', async (t) => {
  t.after(danger(() => false));
  const { p, world, flown } = await battle(), { game } = p;
  lose(world, 0);
  p.tickUntil(() => flown()[2] === 'P1', 600);
  assert.deepEqual([flown(), game.playersHere()], [['-', 'P2', 'P1'], [2, 1]]);
  assert.deepEqual([game.pointerName(2), game.pointerName(1), game.touchPlayer()], ['P1', 'P2', 0]);
  assert.deepEqual(game.fightCrowd!.slice(0, 3).map((x) => x.human), [false, true, true]);
  assert.ok(game.sound.ownSeats.has(2));
  assert.equal(game.renderer.followed, null, 'two are never followed');
  const aim = turned(world.ships[2].angle, radians(2));
  game.keys.touch[0] = { aim, thrust: false, primary: false, secondary: false };
  p.tick(120);
  assert.ok(Math.abs(normAngle(world.ships[2].angle - aim)) < 0.1, 'by touch it turns from where that ship points');
  game.togglePause();
  assert.doesNotMatch(p.html('id="pause"'), /Player 3/);
});

test('a lone player\'s camera goes on to the new ship, also if the drawing detail changes while they wait for it', async (t) => {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const { p, world } = await battle({ who: 'one' }), { renderer } = p.game;
  world.ships[1].crew = 1;
  assert.equal(renderer.followed, 0);
  lose(world, 0);
  p.tick(120);
  assert.equal(renderer.followed, 2);
  p.game.changeSetting('detail', 'low');
  assert.ok(renderer.followed === 2 && renderer.ownSeats.has(2) && renderer.people.has(2) && renderer.pointedOut!.has(2));
  // The help of the ark is for that ship too.
  p.game.campaign.askArk();
  p.game.campaign.callArk('crate');
  const [crate] = world.powerUps.filter((u) => u.sent), away = (i: number) => world.arena.distance(world.ships[i], crate);
  assert.ok(away(2) < away(1) && away(2) < 300);
  // Nobody takes over anything once the battle is decided.
  p.strike(...world.sides.flatMap((side, i) => (side ? [i] : [])));
  p.tick(2);
  assert.ok(world.endTimer !== null);
  inDanger = false;
  p.tick(2);
  assert.ok(!p.shows('taking-over') && p.game.playersHere()[0] === 0);
});

test('a slow frame ends where the countdown begins, with the sound held, and a new fight knows nothing of the last', async (t) => {
  let inDanger = true;
  t.after(danger(() => inDanger));
  const { p, world, flown } = await battle({ countdown: true }), holds: boolean[] = [], { sound } = p.game, hold = sound.hold.bind(sound);
  sound.hold = (on) => { holds.push(on); hold(on); };
  lose(world, 1);
  p.tick(120);
  assert.equal(p.game.campaign.takeOvers.length, 1);
  assert.match(p.text('announcer'), /Get ready: Player 2 takes over the Iron Swarm\./);
  const { time } = world;
  inDanger = false;
  p.game.tick(0.2);
  assert.ok(flown()[2] === 'P2' && world.time - time < 0.05);
  assert.equal(holds.at(-1), true);
  p.game.showMenu();
  assert.deepEqual(p.game.campaign.takeOvers, []);
});

test('between two rounds of a quest nobody has lost a ship, and player 2 keeps theirs', async () => {
  const { p, c } = await onMap(), { fleet } = c.state, all = [...fleet], at = { ...c.state.ark };
  Object.assign(c.state, { terrain: [], places: c.state.places.filter((x) => x.row !== at.row || x.col !== at.col), quests: [{ id: 'tournament', step: 1, at, until: 99 }] });
  const [q] = c.state.quests!;
  q.guards = c.drawGuards(guardsNow(c, q), 5);
  p.game.campaign.onMap((x) => x.fightFor(q));
  assert.deepEqual([p.game.state, p.game.playersHere()], ['playing', [0]], 'one ship, which is player 1\'s');
  p.destroy(...p.game.world!.sides.flatMap((side, i) => (side ? [i] : [])));
  assert.equal(q.won, 1);
  assert.ok(walkAway(c, q));
  assert.deepEqual(c.state.fleet.map((f) => f.id), all.map((f) => f.id));
});

test('player 2 keeps their ship when player 1 loses theirs', async () => {
  const { p, c } = await onMap(), [, raider, swarm] = c.state.fleet;
  const planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!;
  Object.assign(c.state, { ark: { row: planet.row, col: planet.col }, terrain: [] });
  p.game.campaign.onMap((x) => x.act(0));
  assert.equal(p.game.state, 'playing');
  p.destroy(0, ...p.game.world!.sides.flatMap((side, i) => (side ? [i] : [])));
  assert.deepEqual(c.state.fleet, [swarm, raider]);
});
