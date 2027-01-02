// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: the rings and numbers
// that show the player's own ship, at the start and in a fight of the campaign.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { RingGeometry } from 'three';
import { openGame } from '../support/bare-game.ts';
import type { Game } from '../../src/app/main.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import { attackFlagship, near, play, playUntil, replayShows, shared } from '../support/scene-game.ts';
import { BLUE_TEAM, ORANGE_TEAM, OURS } from '../../src/sim/world/sides.ts';
import { PLAYER_1 } from '../../src/config/players.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

/** Each ship's start ring after `seconds` of a fresh duel: whether it shows, how far through it is, and the plain ring it ends on. */
function startRings(k: Game, seconds: number, setup: () => void = () => {}, humans = [true, true]) {
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans, seed: 5 });
  k.setRendering(true);
  setup();
  play(k, Math.round(seconds * 60));
  return k.world!.ships.map((s) => {
    const { highlight, model } = k.renderer.shipView(s.id)!;
    if (!highlight) return null;
    const { mesh } = highlight,
      u = mesh.material.uniforms,
      size = model.root.scale.x,
      quad = mesh.scale.x * size; // world units per quad unit
    const { innerRadius, outerRadius } = (model.ring!.geometry as RingGeometry).parameters;
    return {
      visible: mesh.visible,
      through: u.uK.value as number,
      alpha: u.uAlpha.value as number,
      end: u.uEnd.value * quad,
      width: u.uW.value * 2 * quad,
      inner: innerRadius * size,
      outer: outerRadius * size,
    };
  });
}
const shown = (rings: ReturnType<typeof startRings>) => rings.map((ring) => ring && ring.visible);

const barelyBegun = shared(async () => startRings((await openGame()).game, 0.1));

test('both ships show a start ring as a duel starts, at full strength and barely closed in', async () => {
  const early = await barelyBegun();
  assert.deepEqual(shown(early), [true, true], 'both ships show it as the duel starts');
  for (const ring of early) {
    assert.ok(ring!.through > 0 && ring!.through < 0.2);
    assert.equal(ring!.alpha, 1, 'at full strength');
  }
});

test('a start ring closes in to end on the plain player ring, as thick as it', async () => {
  for (const ring of await barelyBegun()) {
    near(ring!.end, (ring!.inner + ring!.outer) / 2, 5e-4, 'it ends on the middle of the plain player ring');
    near(ring!.width, ring!.outer - ring!.inner, 5e-4, 'as thick as the plain ring');
  }
});

test('the start ring fades into the plain ring near the end, and then is gone', async () => {
  const { game: k } = await openGame(),
    fading = startRings(k, 1.5);
  assert.deepEqual(shown(fading), [true, true]);
  for (const ring of fading) assert.ok(ring!.alpha < 0.5, 'fading into the plain ring near the end');
  assert.deepEqual(shown(startRings(k, 2)), [false, false], 'gone once it is over');
});

test('a longer start ring setting keeps the ring up longer', async () => {
  const { game: k } = await openGame(),
    { render } = k.config.game;
  const longer = startRings(k, 1.5, () => {
    render.startHighlightSeconds = 3;
  });
  assert.deepEqual(shown(longer), [true, true]);
  near(longer[0]!.through, 0.5, 0.05);
});

test('a start ring setting of 0 turns it off', async () => {
  const { game: k } = await openGame(),
    { render } = k.config.game;
  assert.deepEqual(
    startRings(k, 0.1, () => {
      render.startHighlightSeconds = 0;
    }),
    [null, null],
  );
});

test('without player rings there is no start ring', async () => {
  const { game: k } = await openGame(),
    { render } = k.config.game;
  assert.deepEqual(
    startRings(k, 0.1, () => {
      render.startHighlightSeconds = 1.6;
      render.showPlayerRings = false;
    }),
    [null, null],
  );
});

test('a cloaked ship is not given away by a start ring', async () => {
  const { game: k } = await openGame();
  assert.deepEqual(
    shown(
      startRings(k, 0.1, () => {
        k.world!.ships[0].cloak = 5;
      }),
    ),
    [false, true],
  );
});

/** Which ships have a start ring at all, a few frames on. */
function ringed(k: Game): boolean[] {
  k.setRendering(true);
  play(k, 6);
  return k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight);
}

test("the menu's demo has no start rings", async () => {
  const { game: k } = await openGame();
  assert.deepEqual(ringed(k), [false, false]);
});

test("the start ring is on the ships that people fly, not on the computer's", async () => {
  const { game: k } = await openGame(),
    of = (...humans: boolean[]) => shown(startRings(k, 0.1, undefined, humans));
  assert.deepEqual(
    [of(true, false), of(false, true), of(false, false)],
    [
      [true, null],
      [null, true],
      [null, null],
    ],
  );
});

test('a target to practise on has no start ring', async () => {
  const { game: k } = await openGame();
  k.choosePilot(PLAYER_1, 'human');
  k.setTarget();
  k.startMatch();
  assert.ok(k.practice.on);
  assert.deepEqual(ringed(k), [true, false]);
});
/** What `read` says after each of the next `frames` frames. */
function frameByFrame<T>(k: Game, frames: number, read: () => T): T[] {
  return Array.from({ length: frames }, () => {
    play(k, 1);
    return read();
  });
}
/** Which ships of the flagship's fight have a start ring to be seen. */
function pointedOut(k: Game, crewFlies: boolean): boolean[] {
  attackFlagship(k, crewFlies);
  k.setRendering(true);
  play(k, 6);
  return k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight?.mesh.visible);
}

test('in a fight of a campaign only the ship that the player flies has a start ring, with a new renderer too', async () => {
  const { game: k } = await openGame(),
    first = [true, false, false, false, false, false];
  assert.deepEqual(pointedOut(k, false), first);
  k.changeSetting('detail', 'low'); // (a new renderer)
  play(k, 1);
  assert.deepEqual(
    k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight),
    first,
  );
});

/** A fight that the crew flies, just begun, in which only the player's own strike can destroy a ship. */
async function watching() {
  const p = await openGame({ countdown: true }),
    { game: k } = p;
  attackFlagship(k);
  k.setRendering(true);
  k.startsIn = 0;
  const { ships } = k.world!,
    view = (i: number) => k.renderer.shipView(ships[i].id)!;
  unhurt(ships);
  play(k, 2);
  return { p, k, view };
}
/**
 * The player has lost their ship in that fight and taken over another from the crew (`mine`), and its countdown has
 * begun. `before`: what the crew's ships had to point them out until then.
 */
const takenOver = shared(async () => {
  const fight = await watching(),
    { p, k, view } = fight;
  const before = [1, 2].flatMap((i) => [view(i).highlight, view(i).ownRing, view(i).arrow]);
  p.strike(0);
  playUntil(k, () => k.startsIn > 0, 'its countdown begins', 600);
  play(k, 6);
  const [mine] = k.playersHere();
  assert.ok(mine > 0 && k.world!.ships[mine].side === OURS);
  return { ...fight, mine, before };
});

test("the crew's ships have no rings", async () => {
  const { before } = await takenOver();
  assert.deepEqual(before, Array(6).fill(undefined));
});

test('a ship that the player takes over from the crew gets their rings, its arrow and a ring that closes in', async () => {
  const { view, mine } = await takenOver();
  assert.ok(view(mine).highlight!.mesh.visible && view(mine).ownRing && view(mine).arrow);
  assert.ok(!view(3 - mine).ownRing, "and the other of the crew's has none");
});

// (The last of the two: it winds the fight back.)
test("in a replay, a ship that was taken over has the player's ring only from when it was", async () => {
  const { k, view, mine } = await takenOver();
  k.showHands(0);
  play(k, 1);
  assert.deepEqual(
    [[...k.renderer.ownSeats], view(mine).ownRing!.mesh.visible, view(mine).highlight!.mesh.visible],
    [[0], false, false],
  );
  k.showHands(Infinity);
  play(k, 1);
  assert.deepEqual([[...k.renderer.ownSeats], view(mine).ownRing!.mesh.visible], [[mine], true]);
});

/** Whether a number of the countdown, on the screen, is a 3 as it comes out of a ship. */
const launches3 = (html: string) => / launched [^"]*">3</.test(html);

/** A fight of a campaign, 48 frames into its countdown. `pulses`: how bright the player's bright ring was in each. */
async function countingDown() {
  const p = await openGame({ countdown: true }),
    { game: k } = p;
  attackFlagship(k, false, 2); // (both escorts in the fight from the start)
  k.setRendering(true);
  const ring = () => {
    const { mesh } = k.renderer.shipView(k.world!.ships[0].id)!.highlight!;
    return { shown: mesh.visible, through: mesh.material.uniforms.uK.value as number };
  };
  const pulse = () =>
    k.renderer.shipView(k.world!.ships[0].id)!.ownRing!.mesh.material.uniforms.opacity.value as number;
  const pulses = frameByFrame(k, 48, pulse);
  return { p, k, ring, pulse, pulses };
}
const fightCountingDown = shared(countingDown);

test("while a fight of a campaign counts down, the bright ring pulses and the numbers come out of the player's ship", async () => {
  const { p, k, pulses } = await fightCountingDown();
  assert.ok(Math.max(...pulses) - Math.min(...pulses) > 0.2, 'the bright ring pulses meanwhile');
  assert.deepEqual(k.launchSpot(shipNumber(0)), k.renderer.shipSpots(k.world!)[0]);
  assert.ok(launches3(p.html('id="countdown"')));
});

// (The last to look at this countdown: it goes on to the fight.)
test('the start ring closes in as a fight counts down, waits in a pause, starts again after it, and is gone before the fight', async () => {
  const { k, ring } = await fightCountingDown();
  assert.ok(ring().shown);
  near(ring().through, 0.5, 0.02);
  k.togglePause();
  play(k, 60);
  near(ring().through, 0.5, 0.02);
  k.togglePause();
  play(k, 24);
  near(ring().through, 0.25, 0.02);
  play(k, 100);
  assert.deepEqual([ring().shown, k.countdown, k.world!.time], [false, '1', 0], 'gone before the fight begins');
  play(k, 90);
  assert.ok(k.world!.time > 0 && !ring().shown, 'and it does not come again');
});

/** Play until the fight is over, and fail if the bright ring jumps from one frame to the next, up to `most` frames. */
function assertPulseSteadyUntilOver(k: Game, pulse: () => number, most: number): void {
  let last = pulse();
  playUntil(
    k,
    () => {
      near(pulse(), last, 0.02);
      last = pulse();
      return k.state === 'over';
    },
    'the fight is over',
    most,
  );
}
/**
 * From here a replay is of the very end of a fight, on a device so slow that it can't be got ready in one frame. Returns what
 * undoes both.
 */
function replaysTheEndSlowly(t: TestContext, k: Game): () => void {
  let clock = performance.now();
  t.mock.method(performance, 'now', () => (clock += 1000));
  const { match } = k.config.game,
    { replaySeconds } = match;
  match.replaySeconds = -match.endDelay;
  return () => {
    t.mock.restoreAll();
    match.replaySeconds = replaySeconds;
  };
}

// (Flying a fight to its end takes a second, so what is seen there is looked at in one go.)
test('after a fight the bright ring does not jump as the result comes up, and the start ring shows in the replay and in a duel', async (t) => {
  const { p, k, ring, pulse } = await countingDown();
  play(k, 190);
  p.strike(3, 4, 5);
  assertPulseSteadyUntilOver(k, pulse, 400);
  const restore = replaysTheEndSlowly(t, k),
    before = pulse();
  k.rewatch.watch();
  play(k, 1);
  assert.notEqual(k.overlay, 'replay');
  near(pulse(), before, 0.02, 'while the replay gets ready');
  restore();
  k.rewatch.end();
  k.rewatch.watch();
  await replayShows(k);
  play(k, 6);
  assert.ok(ring().shown, 'a replay has no countdown');
  k.rewatch.end();
  assert.deepEqual(shown(startRings(k, 0.1)), [true, true], 'nor has a duel after it');
});

/** What the sound and the picture are told from here on: whether to hold, and how much time has passed. */
function noteWhatIsToldOf(k: Game): { steps: number; held: boolean } {
  const seen = { steps: 0, held: false };
  k.sound.hold = (on) => {
    seen.held = on;
  };
  const rendered = k.renderer.render.bind(k.renderer);
  k.renderer.render = (w, passed, ...rest) => {
    seen.steps += passed;
    rendered(w, passed, ...rest);
  };
  return seen;
}

/** A duel against the computer, paused halfway through its start ring, and then 48 frames into the countdown that follows. */
async function countingDownAfterPause() {
  const p = await openGame({ countdown: true }),
    { game: k } = p;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  p.down('KeyW');
  play(k, 360); // half of it counted down
  const world = k.world!,
    { time } = world,
    ring = () => k.renderer.shipView(world.ships[0].id)!.highlight!.mesh;
  assert.ok(time > 2 && world.ships[0].thrusting && !ring().visible);
  const seen = noteWhatIsToldOf(k);
  k.togglePause();
  play(k, 30);
  k.togglePause();
  play(k, 48);
  return { p, k, world, time, ring, seen };
}
const pausedCountdown = shared(countingDownAfterPause);

test('after a pause the world, its picture and its sound stand still while it counts down', async () => {
  const { p, world, time, seen } = await pausedCountdown();
  p.assertStarts('countdown', '3');
  assert.deepEqual([world.time, seen.steps, seen.held], [time, 0, true]);
});

test('after a pause the start rings close in again', async () => {
  const { ring } = await pausedCountdown();
  assert.equal(ring().visible, true);
  near(ring().material.uniforms.uK.value as number, 0.5, 0.02);
});

// (The last to look at this countdown: it goes on to the fight.)
test('once the countdown after a pause is over, the fight, its sound and its picture go on, and the ring is gone', async () => {
  const { k, world, time, ring, seen } = await pausedCountdown();
  play(k, 140);
  assert.ok(world.time > time && seen.steps > 0);
  assert.deepEqual([seen.held, ring().visible], [false, false]);
  world.damageShip(world.ships[0], 999);
  assert.equal(k.launchSpot(shipNumber(0)), null, 'no numbers come out of a ship that is lost');
});

test("without a countdown the rings don't come again after a pause: the fight goes on at once", async () => {
  const { game: k } = await openGame({ countdown: true });
  k.config.campaign.countdown = 0;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  play(k, 200);
  k.togglePause();
  play(k, 5);
  k.togglePause();
  play(k, 5);
  assert.deepEqual([k.countdown, k.renderer.shipView(k.world!.ships[0].id)!.highlight!.mesh.visible], ['', false]);
});

/** A duel of two people, half a second into its countdown. `sides`: whose number is on the left and whose on the right, if each is in the colour of its player. */
async function countdownForTwo() {
  const p = await openGame({ countdown: true }),
    { game: k } = p;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
  k.setRendering(true);
  play(k, 30);
  const sides = () =>
    [35, 65].map((left) =>
      [0, 1].filter((i) => {
        const html = p.html(`data-launch="${i}"`);
        return html.includes(`left-[${left}%]`) && html.includes(`--pc:${k.colors[i]}`) && launches3(html);
      }),
    );
  return { k, sides };
}
const twoCountingDown = shared(countdownForTwo);

test('the numbers of a countdown for two come out of both ships', async () => {
  const { k } = await twoCountingDown(),
    [one, two] = k.renderer.shipSpots(k.world!);
  assert.deepEqual([k.launchSpot(shipNumber(0)), k.launchSpot(shipNumber(1))], [one, two]);
  assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 100);
});

test("each number of a countdown for two is in its player's colour, on the side of their ship", async () => {
  const { sides } = await twoCountingDown();
  assert.deepEqual(sides(), [[0], [1]]);
});

test('both start rings close in while the numbers of a countdown count', async () => {
  const { k } = await twoCountingDown();
  assert.equal(k.world!.time, 0);
  assert.deepEqual(
    k.world!.ships.map((s) => k.renderer.shipView(s.id)!.highlight!.mesh.visible),
    [true, true],
  );
});

/** A melee of two teams, not yet started, in which player 1 is on the orange one and player 2 is not. */
function seatPlayerOneOnOrange(k: Game): void {
  k.showMenu();
  k.setMode('melee');
  k.seating.setSides('teams');
  k.seating.addSeat('player 2');
  k.seating.crowd.forEach((s, i) => {
    s.side = i ? BLUE_TEAM : ORANGE_TEAM;
  });
}
/** Go on in a window of this size, on the menu. */
function resizeWindow(k: Game, width: number, height: number): void {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  k.renderer.resize();
  k.showMenu();
  play(k, 1);
}

test('with player 1 on the orange team, which starts on the right, their number is on the right in every shape of window', async () => {
  const { k, sides } = await countdownForTwo();
  seatPlayerOneOnOrange(k);
  for (const [width, height] of [
    [1400, 900],
    [3840, 1080],
    [500, 900],
  ]) {
    resizeWindow(k, width, height);
    k.startMatch({ seed: 5 });
    play(k, 2);
    assert.ok(k.launchSpot(shipNumber(0))!.x > k.launchSpot(shipNumber(1))!.x);
    assert.deepEqual(sides(), [[1], [0]], `each on the side of their ship at ${width} x ${height}`);
  }
});

/** A fight of a campaign, a frame after its countdown, flown by the player or by the crew. */
function fight(k: Game, crewFlies = false): void {
  attackFlagship(k, crewFlies);
  k.startsIn = 0; // (past the countdown)
  k.setRendering(true);
  play(k, 1);
}
const viewsOf = (k: Game) => k.world!.ships.map((s) => k.renderer.shipView(s.id)!);
/** How each ship's rings and gauges are drawn. */
const lookOfRings = (k: Game) =>
  viewsOf(k).map(({ ownRing, model }) => ({
    bright: !!ownRing,
    ring: model.ring?.material.opacity,
    gauges: model.gauges!.u.opacity.value,
  }));
const PLAIN = { bright: false, ring: 0.55, gauges: 1 },
  DIM = { bright: false, ring: 0.22, gauges: 0.4 };
/** The player's fight of a campaign, in which their ship and an enemy's have a power-up. */
async function inFight() {
  const { game: k } = await openGame();
  fight(k);
  const [own, , , enemy] = viewsOf(k),
    [me, , , foe] = k.world!.ships;
  me.boost = { t: 9, duration: 10, what: k.config.game.powerUps.kinds[1] };
  foe.boost = { ...me.boost };
  play(k, 1);
  /** How bright the player's bright ring is. */
  const strength = () => own.ownRing!.mesh.material.uniforms.opacity.value as number;
  return { k, own, enemy, me, foe, strength };
}
const atStartOfFight = shared(inFight);
const radii = (mesh: { geometry: unknown }) => (mesh.geometry as RingGeometry).parameters;

test("in a fight of a campaign only the player's ship has a bright ring, and the others' rings and gauges are dim", async () => {
  const { k } = await atStartOfFight();
  assert.deepEqual(lookOfRings(k), [{ ...PLAIN, bright: true }, DIM, DIM, DIM, DIM, DIM]);
});

test("the bright ring is drawn in the player's colour, outside the gauges and a power-up's ring", async () => {
  const { k, own } = await atStartOfFight(),
    glow = own.ownRing!.mesh;
  assert.ok(radii(glow).innerRadius > radii(own.boost.mesh).outerRadius, "outside the gauges and a power-up's ring");
  assert.ok(glow.parent === own.obj && glow.visible, 'it is drawn');
  assert.equal(`#${glow.material.uniforms.color.value.getHexString()}`, k.colors[0]);
});

test("the player's ship reaches as far as its bright ring, so that a pause leaves all of it clear", async () => {
  const { own } = await atStartOfFight();
  near(own.reach, radii(own.ownRing!.mesh).outerRadius * own.obj.scale.x, 1e-6);
});

test('the power-ups of the others are dim too', async () => {
  const { own, enemy } = await atStartOfFight(),
    boosted = (view: typeof own) => view.boost.mesh.material.uniforms.opacity.value as number;
  assert.deepEqual([boosted(own), boosted(enemy)], [1, 0.4]);
});

// (From here on they play the same fight on, each in a way that the next can use.)
test('the bright ring pulses, and never goes', async () => {
  const { k, strength } = await atStartOfFight(),
    seen = frameByFrame(k, 90, strength);
  assert.ok(Math.min(...seen) > 0.65 && Math.max(...seen) - Math.min(...seen) > 0.2);
});

test("a cloak only makes rings and gauges fainter: the player's bright ring, and an enemy's, which flicker as ever", async () => {
  const { k, enemy, me, foe, strength } = await atStartOfFight();
  me.cloak = foe.cloak = 5;
  const faintest = { ring: 1, gauges: 1 };
  for (let i = 0; i < 40; i++) {
    play(k, 1);
    assert.ok(strength() < 0.5, 'fainter while cloaked');
    faintest.ring = Math.min(faintest.ring, enemy.model.ring!.material.opacity);
    faintest.gauges = Math.min(faintest.gauges, enemy.model.gauges!.u.opacity.value);
    assert.ok(
      enemy.model.ring!.material.opacity <= 0.22 && enemy.model.gauges!.u.opacity.value < 0.3,
      'a cloaked enemy is no easier to see than on any other day',
    );
  }
  assert.ok(faintest.ring < 0.13 && faintest.gauges < 0.15, 'and flickers as it always does');
});

test('nobody is dim once the player has no ship to find', async () => {
  const { k, me, foe } = await atStartOfFight();
  me.cloak = foe.cloak = 0;
  me.alive = false;
  play(k, 1);
  assert.deepEqual(lookOfRings(k).slice(1), Array(5).fill(PLAIN));
});

/** A fight that the crew flies, a few frames in. */
async function crewsFight() {
  const { game: k } = await openGame();
  fight(k, true);
  play(k, 5);
  return k;
}
const crewFlying = shared(crewsFight);

test('a fight that the crew flies points out no ship: no start ring, no bright ring, nothing dim', async () => {
  const k = await crewFlying();
  assert.deepEqual(
    viewsOf(k).map((v) => !!v.highlight?.mesh.visible),
    Array(6).fill(false),
    'no start ring',
  );
  assert.deepEqual(lookOfRings(k), Array(6).fill(PLAIN));
});

// (The last to look at that fight: it leaves it.)
test('a duel after a fight that the crew flew points out its ships as any duel does', async () => {
  const k = await crewFlying();
  k.quitMatch();
  assert.deepEqual(shown(startRings(k, 0.1, undefined, [true, false])), [true, null]);
  assert.deepEqual(lookOfRings(k), [PLAIN, PLAIN], 'nor in a duel');
  assert.deepEqual(shown(startRings(k, 0.1)), [true, true], 'a duel of two people has both start rings');
});

test('without player rings no ship in a fight has a ring, and none has dim gauges', async () => {
  const { game: k } = await openGame();
  k.config.game.render.showPlayerRings = false;
  fight(k);
  assert.deepEqual(lookOfRings(k), Array(6).fill({ ...PLAIN, ring: undefined }));
});
