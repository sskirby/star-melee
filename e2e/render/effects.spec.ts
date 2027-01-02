// Everything a fight can put on the screen goes through the real three.js on a real GL, so that its shaders compile,
// and flak clouds share their shapes (of the rest: gpu-memory.spec.ts). What is in the scene, and how it moves, is in integration/render/.
import type { Page } from '@playwright/test';
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import { plainPictures } from '../support/fakes/painter.ts';
import { consoleErrors } from './render.set-up.ts';
import { OURS } from '../../src/sim/world/sides.ts';
import type { ShipNumber } from '../../src/sim/world/seats.ts';

// Tiny: nothing is looked at, and software GL pays per pixel. (The shaders are still compiled.)
test.use({ viewport: { width: 320, height: 200 } });

/** Fly every ship with each ability, and bring on every hazard, status, power-up and gate, drawing each as it turns up.
 * Returns what there was to see, and what of it was never drawn. */
const playEverything = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { gl } = k.renderer,
      ids = k.config.ships.map((s) => s.id);
    /** The looks of the shots, drones and fields there have been, and whether each was drawn: a decoy flickers, and may be shot down soon. */
    const looks = new Map<string, boolean>();
    const there = () => {
      const w = k.world!;
      return [...w.projectiles, ...w.drones, ...w.zones, ...w.wells, ...w.walls].map((e) => {
        const type = 'type' in e ? `${e.type} of ${e.owner.cfg.id}` : '',
          look = 'look' in e ? e.look : type;
        return { id: e.id, name: `${e.kind} ${look}` };
      });
    };
    /** What draws it, if it is one of a batch. */
    const batchOf = (name: string) => {
      const { smoke, flames } = k.renderer.clouds,
        batch = { 'zone flak': smoke, 'zone fire': flames }[name];
      return batch && (batch.mesh ?? { visible: false });
    };
    const draw = () => {
      k.setRendering(true);
      k.tick(1 / 60);
      k.setRendering(false);
      for (const { id, name } of there())
        looks.set(name, looks.get(name) || (batchOf(name) ?? k.renderer.views.get(id)?.obj)?.visible === true);
    };
    const step = () => {
      k.tick(1 / 60);
      const isNew = there().filter(({ name }) => !looks.get(name));
      for (const { name } of isNew) looks.set(name, false);
      if (isNew.length) draw();
    };
    const play = (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 60) step();
    };
    const bodies = new Set<string>(),
      used = new Set<string>(),
      NO_KEYS = { thrust: false, left: false, right: false, primary: false, secondary: false };
    const match = (i: number, seed: number) => {
      k.keys.player = () => NO_KEYS;
      k.startMatch({ ships: [ids[i], ids[(i + 1) % ids.length]], humans: [true, true], seed });
      // Close by the central body, so that the arrows point the way out of its pull.
      const w = k.world!;
      w.ships.forEach((s, side) =>
        Object.assign(s, { x: side * 250 - 125, y: w.centralBody.r + 120, vx: 0, vy: 0, angle: side * Math.PI }),
      );
      draw(); // (the start ring too)
      k.renderer.centralBody!.obj.traverse((o) => {
        o.visible = true;
      }); // (a planet waits for its pictures, which take seconds to paint)
      draw();
      bodies.add(w.theme.centralBody.kind);
      for (const h of w.hazards)
        for (const phase of ['warning', 'firing'] as const) {
          Object.assign(h, { phase, t: 2, duration: 2, front: w.centralBody.r + 100 });
          draw();
        }
    };
    // The first ship has everything the gauntlet's upgrades can build in (its fire is lit as it thrusts).
    const buildInEveryUpgrade = () => {
      Object.assign(k.config.ships[0], { gear: Object.assign({}, ...k.config.gauntlet.upgrades.map((u) => u.fit)) });
    };
    // A lance that still charges, or the like, holds up the other ability.
    const useOnceFree = (s: ReturnType<typeof shipsNow>[number], slot: 'primary' | 'secondary') => {
      for (let tries = 0; tries < 60; tries++) {
        if (k.world!.useAbility(s, slot)) {
          used.add(`${s.cfg.id} ${slot}`);
          break;
        }
        k.keys.player = () => NO_KEYS;
        step();
      }
    };
    const shipsNow = () => k.world!.ships;
    /** Hold the ability's key a moment, then end its shots, which leave things where they end: a gravity well, a storm, flak. */
    const drawWhatItDoes = (slot: 'primary' | 'secondary') => {
      k.keys.player = () => ({ ...NO_KEYS, thrust: true, [slot]: true });
      draw();
      play(0.15);
      draw();
      for (const p of k.world!.projectiles) p.age = 1e6;
      play(0.05);
      draw();
    };
    // Every ship with each of its abilities, in one match, as building a hull takes most of the time.
    const useEveryAbility = () => {
      for (let i = 0; i < ids.length; i += 2)
        for (const slot of ['primary', 'secondary'] as const) {
          if (slot === 'primary') match(i, i + 1);
          for (const s of shipsNow()) {
            s.crew = 99;
            s.energy = s.cfg.energy.max;
            useOnceFree(s, slot);
          }
          drawWhatItDoes(slot);
        }
    };
    // A manoeuvre that turns the ship, which only a mod's does, and leaves a tear, which only a signature of the campaign does.
    const turnAndTear = () => {
      const turner = ids.findIndex((_, i) => k.config.ships[i].secondary?.type === 'maneuver');
      match(turner, 1);
      const [pilot] = shipsNow();
      pilot.cfg = {
        ...pilot.cfg,
        secondary: {
          ...pilot.cfg.secondary,
          rotate: 90,
          tear: { radius: 100, duration: 5, most: 1, pace: 0.5, color: '#a98bff' },
        } as typeof pilot.cfg.secondary,
      };
      k.world!.useAbility(pilot, 'secondary');
    };
    /** The way back that another leaves, and a hot exhaust's fire. */
    const addFoldAndFire = () => {
      for (const look of ['wayBack', 'fire'] as const)
        k.world!.zones.push({ ...k.world!.zones[0], id: k.world!.nextId++, look });
      draw();
    };
    const fightAroundEveryBody = () => {
      for (let seed = 100; bodies.size < 3 && seed < 600; seed++) match(0, seed);
    };
    /** Every status, a boost, a power-up and a gate. Returns whether the gate is drawn. */
    const afflictAndOpenAGate = () => {
      const w = k.world!,
        [a, b] = w.ships;
      Object.assign(a.status, { invert: 2, freeze: 2 });
      b.status.shutdown = 2;
      b.status.scramble = 2;
      a.boost = { what: w.game.powerUps.kinds[0], t: 5, duration: 5 };
      w.powerUpTimer = 0;
      w.gates.push({ id: w.nextId++, kind: 'gate', player: 0 as ShipNumber, x: a.x + 300, y: a.y, r: 60, t: 0.5 });
      play(0.05);
      draw();
      return !!k.renderer.views.get(w.gates[0].id)?.obj.visible;
    };
    buildInEveryUpgrade();
    useEveryAbility();
    turnAndTear();
    addFoldAndFire();
    fightAroundEveryBody();
    const gate = afflictAndOpenAGate();
    return {
      gate,
      bodies: [...bodies].sort(),
      looks: [...looks.keys()],
      undrawn: [...looks].filter(([, drawn]) => !drawn).map(([name]) => name),
      unused: ids.length * 2 - used.size,
      programs: gl.info.programs!.length,
    };
  });

test('every ability, status, hazard, power-up and gate is drawn without an error', async ({ page }) => {
  const errors = consoleErrors(page);
  await noPixels(page);
  await plainPictures(page);
  await openGame(page);
  const seen = await playEverything(page);
  expect(seen.bodies).toEqual(['blackHole', 'planet', 'star']);
  expect(seen.gate).toBe(true);
  expect(seen.unused).toBe(0);
  expect(seen.looks).toEqual(expect.arrayContaining(['drone decoy of red_marlin', 'zone flak', 'zone fire']));
  expect(seen.undrawn).toEqual([]);
  expect(seen.programs).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

/** How many more shapes there are on the GPU while a third volley of flak hangs, and after it, than after the second. */
const geometriesOfAnotherVolley = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    const w = k.world!,
      [s, foe] = w.ships,
      count = () => k.renderer.gl.info.memory.geometries;
    /** Fire a ring with the enemy well clear, and draw its clouds; then the frame that takes them away. */
    const volley = () => {
      foe.x = s.x + 1500;
      foe.y = s.y;
      s.energy = s.cfg.energy.max;
      w.useAbility(s, 'primary');
      for (let i = 0; i < 40 && !w.zones.length; i++) k.tick(1 / 60);
      k.setRendering(true);
      k.tick(1 / 60);
      const clouds = count();
      // End them at once: in the time they would hang there, something else could be drawn for the first time (a rock's chips).
      for (const z of w.zones) z.t = 0;
      k.tick(1 / 60);
      k.setRendering(false);
      if (w.zones.length) throw new Error('The clouds are still there.');
      return [clouds, count()];
    };
    volley();
    const [, before] = volley(); // (whatever is built once is there by now)
    return volley().map((n) => n - before);
  });

test('another volley of flak needs no shape of its own', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const [during, after] = await geometriesOfAnotherVolley(page);
  expect(during).toBe(0);
  expect(after).toBe(0);
});

/**
 * A match with a ship to protect and a rock that is coming at it from 600 away, drawn with the camera on the ship.
 * `height`: how many units of the arena the window is high.
 */
const drawARockComing = (page: Page, height: number) =>
  page.evaluate(
    ([h, side]) => {
      const k = window.starMelee,
        { game, missions, ships } = k.config,
        spec = missions.wards,
        look = ships.find((s) => s.id === spec.ship)!;
      k.config.game = { ...game, asteroids: { ...game.asteroids, count: [0, 0] } };
      k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 4 });
      k.newWorld([{ ship: ships[0], side }], 4, {
        holdOut: { side, seconds: 60, toTheEnd: true },
        ward: { side, spec: { ...spec, rocks: { ...spec.rocks, first: 99 } }, look },
      });
      const w = k.world!,
        [e] = w.wards,
        out = w.arena.bearing(w.centralBody, e),
        at = w.arena.pointFrom(e, out, 600);
      w.spawnAsteroid({ ...at, vx: -Math.cos(out) * 200, vy: -Math.sin(out) * 200, r: 30 });
      k.render();
      k.setRendering(true);
      k.tick(1 / 60);
      Object.assign(k.renderer.view, { x: e.x, y: e.y, h });
      k.hud.updateRocks();
      k.setRendering(false);
    },
    [height, OURS] as const,
  );

test('a ship to protect is drawn with the paths of the rocks that will hit it, and the seconds stand on the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 540 });
  const errors = consoleErrors(page);
  await noPixels(page);
  await plainPictures(page);
  await openGame(page);
  const mark = page.locator('#rock-marks > :not([hidden])');
  await drawARockComing(page, 2600);
  await expect(mark).toHaveText('➤3');
  await expect(mark.getByText('➤')).toBeHidden();
  await drawARockComing(page, 400);
  await expect(mark.getByText('➤')).toBeVisible();
  const [arrow, seconds] = await Promise.all(['➤', '3'].map((text) => mark.getByText(text).boundingBox()));
  for (const box of [arrow!, seconds!])
    expect(box.x > 0 && box.y > 0 && box.x + box.width < 960 && box.y + box.height < 540).toBe(true);
  expect(errors).toEqual([]);
});
