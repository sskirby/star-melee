// Sounds are synthesized from config/sound.json (src/sound/synth.ts). These render every
// recipe offline and play them live, so a broken recipe or synth change fails here.
import { test, expect, openGame, tickUntil, waitForGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';

test('every recipe renders: audible, finite and without clipping', async ({ page }) => {
  await openGame(page);
  const levels = await page.evaluate(async () => {
    const s = window.starMelee.sound,
      echo = (s.cfg.master.reverb as { seconds: number }).seconds;
    // Each sound is followed by seconds of echo dying away. The first 0.3 will do: the rest is only quieter, and takes longest to make.
    const Whole = OfflineAudioContext;
    window.OfflineAudioContext = class extends Whole {
      constructor(channels: number, length: number, rate: number) {
        super(channels, length > echo * rate ? length - Math.floor((echo - 0.3) * rate) : length, rate);
      }
    } as typeof OfflineAudioContext;
    const out: Record<string, { peak: number; finite: boolean }> = {};
    await Promise.all(
      Object.keys(s.cfg.sounds).map(async (name) => {
        const buf = await s.render(name, { seconds: 0.5, time: 0.5 });
        let peak = 0,
          finite = true;
        for (let ch = 0; ch < buf.numberOfChannels; ch++) {
          for (const v of buf.getChannelData(ch)) {
            if (!Number.isFinite(v)) finite = false;
            else peak = Math.max(peak, Math.abs(v));
          }
        }
        out[name] = { peak, finite };
      }),
    );
    return out;
  });
  expect(Object.keys(levels).length).toBeGreaterThan(40);
  for (const [name, { peak, finite }] of Object.entries(levels)) {
    expect(finite, `${name} has NaN or Infinity samples`).toBe(true);
    expect(peak, `${name} is silent`).toBeGreaterThan(0.002);
    expect(peak, `${name} clips`).toBeLessThan(1);
  }
});

test("a held beam's hum is not lost under an engine", async ({ page }) => {
  await openGame(page);
  const [beam, engine] = await page.evaluate(async () => {
    const { sound } = window.starMelee,
      { events } = sound.cfg;
    const decibels = async (name: string) => {
      let power = 0;
      for (let i = 0; i < 4; i++) {
        // (the noise in them differs each time)
        const heard = (await sound.render(name, { seconds: 1.5 })).getChannelData(0).slice(22050, 61740); // once it has faded in
        power += heard.reduce((sum, v) => sum + v * v, 0) / heard.length / 4;
      }
      return 10 * Math.log10(power);
    };
    return [await decibels(events.channelBeam as string), await decibels(events.thrust as string)];
  });
  // About 2 dB louder; it was 6 dB quieter.
  expect(beam - engine, `beam ${beam} dB, engine ${engine} dB`).toBeGreaterThan(-2);
  expect(beam - engine, `beam ${beam} dB, engine ${engine} dB`).toBeLessThan(6);
});

test('every sound plays live and held loops start and stop', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift'); // browsers only start audio after a key press or click
  await page.waitForFunction(() => window.starMelee.sound.ready);
  const result = await page.evaluate(() => {
    const k = window.starMelee;
    const s = k.sound;
    if (s.muted) s.toggleMute();
    const ship = k.world!.ships[0];
    // Every hit at full volume: no divide by zero.
    const cfg = s.cfg;
    s.cfg = { ...cfg, hitMaxVolumeDamage: 0, hitMinVolume: 1 };
    s.onEvent(
      { type: 'hit', id: ship.id, amount: 0, by: { look: 'bolt', kinetic: false } } as unknown as Parameters<
        typeof s.onEvent
      >[0],
      k.world!,
    );
    s.cfg = cfg;
    for (const name of Object.keys(s.cfg.sounds)) if (!s.cfg.sounds[name].loop) s.play(name, 100, { time: 0.3 });
    for (const ev of ['thrust', 'tractor', 'channelBeam', 'lightWall']) s.loop(ev, ship);
    const running = s.loops.size;
    s.reset();
    return { running, after: s.loops.size };
  });
  expect(result).toEqual({ running: 4, after: 0 });
});

test('sweep, resonate, ring, crush, filter wobble and vary all render, and vary changes each play', async ({
  page,
}) => {
  await openGame(page);
  const result = await page.evaluate(async () => {
    const Sound = window.starMelee.sound.constructor as new (cfg: object) => typeof window.starMelee.sound;
    const recipe = {
      reverb: 0,
      vary: { pitch: 0.1, filter: 0.1, volume: 0.1 },
      layers: [
        {
          wave: 'sawtooth',
          freq: [1800, 120],
          sweep: 0.04,
          duration: 0.2,
          volume: 0.1,
          crush: 4,
          ring: { ratio: 1.5, mix: 0.5 },
          filter: { type: 'lowpass', freq: [6000, 800], sweep: 0.05, lfo: { rate: 20, depth: 600 } },
        },
        { wave: 'noise', duration: 0.3, volume: 0.05, resonate: { freqs: [420, 1130, 1870], q: 60 } },
      ],
    };
    const s = new Sound({ enabled: false, master: { compressor: true }, sounds: { t: recipe } });
    const a = await s.render('t'),
      b = await s.render('t');
    let peak = 0,
      finite = true,
      diff = 0;
    const da = a.getChannelData(0),
      db = b.getChannelData(0);
    for (let i = 0; i < da.length; i++) {
      if (!Number.isFinite(da[i])) finite = false;
      else peak = Math.max(peak, Math.abs(da[i]));
      diff = Math.max(diff, Math.abs(da[i] - db[i]));
    }
    return { peak, finite, diff };
  });
  expect(result.finite).toBe(true);
  expect(result.peak).toBeGreaterThan(0.01);
  expect(result.peak).toBeLessThan(1);
  expect(result.diff, 'two plays with vary sound the same').toBeGreaterThan(0.001);
});

test('fading the volume of a one-shot sound silences every part of it', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready);
  const peaks = await page.evaluate(async () => {
    const Synth = window.starMelee.sound.synth!.constructor as new (
      ctx: BaseAudioContext,
      dest: AudioNode,
      cfg: object,
    ) => NonNullable<typeof window.starMelee.sound.synth>;
    const tone = { wave: 'sine', freq: 440, duration: 1, volume: 0.2, attack: 0.01, curve: 'linear' };
    /** The loudest sample of the second half of a second, with the sound faded out at the start of it or not. */
    const late = async (recipe: object, fade: boolean) => {
      const ctx = new OfflineAudioContext(2, 44100, 44100);
      const played = new Synth(ctx, ctx.destination, { compressor: false }).oneShot(recipe as never, 0, 0, {});
      if (fade) played.gain.gain.setValueAtTime(0, 0.4);
      const buf = await ctx.startRendering();
      return Math.max(...buf.getChannelData(0).slice(22050, 30000).map(Math.abs));
    };
    const layered = { reverb: 0, layers: [tone, { ...tone, freq: 660 }] },
      sequence = { reverb: 0, step: 0.1, sequence: [tone, tone] };
    return {
      layered: [await late(layered, false), await late(layered, true)],
      sequence: [await late(sequence, false), await late(sequence, true)],
    };
  });
  for (const [kind, [kept, faded]] of Object.entries(peaks)) {
    expect(kept, `${kind}, left alone`).toBeGreaterThan(0.005);
    expect(faded, `${kind}, faded`).toBeLessThan(1e-4);
  }
});

test('a looped ability sound (the flamethrower) runs while the trigger keeps firing, then stops', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready);
  const result = await page.evaluate(() => {
    const s = window.starMelee.sound;
    if (s.muted) s.toggleMute();
    const ship = {
      id: 1,
      alive: true,
      x: 0,
      cloak: 0,
      thrusting: false,
      channel: null,
      cfg: { radius: 30, primary: { type: 'projectile', look: 'flame' } },
    };
    const world = { ships: [ship], hazards: [], gates: [], endTimer: null } as unknown as Parameters<
      typeof s.update
    >[0];
    s.onEvent({ type: 'ability', id: 1, slot: 'primary', ability: 'projectile', look: 'flame' }, world!);
    s.update(world);
    const running = [...s.loops.keys()];
    for (const h of s.held.values()) h.until = 0; // the trigger was let go
    s.update(world);
    return { running, after: s.loops.size };
  });
  expect(result).toEqual({ running: ['flameRoar:1'], after: 0 });
});

test('an engine falls silent when the page goes to the background, in a match and on the menu, and sounds again on return', async ({
  page,
}) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready);
  /** The page goes to the background or comes back, as the browser tells it; nothing is ticked, as nothing is while it is hidden. */
  const show = (state: 'hidden' | 'visible') =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      return window.starMelee.sound.loops.size;
    }, state);
  const thrust = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      if (k.sound.muted) k.sound.toggleMute();
      k.world!.step = () => {
        k.world!.ships[0].thrusting = true;
      }; // (whatever the demo's pilots would do)
      k.tick(1 / 30);
      return k.sound.loops.size;
    });
  for (const where of ['menu', 'playing']) {
    if (where === 'playing')
      await page.evaluate(() =>
        window.starMelee.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 }),
      );
    expect(await page.evaluate(() => window.starMelee.state)).toBe(where);
    expect(await thrust(), where).toBe(1);
    // Hiding the page pauses the fight, which holds the engine where it is.
    const left = where === 'playing' ? 1 : 0;
    expect(await show('hidden'), where).toBe(left);
    if (left) await page.waitForFunction(() => window.starMelee.sound.ctx!.state === 'suspended');
    expect(await show('visible'), where).toBe(left);
    if (left) await page.locator('#btn-resume').click();
    expect(await thrust(), `${where}, back again`).toBe(1);
  }
});

test.describe('a pause', () => {
  /** A fight on, sound with it, unless `quiet`: no key or click yet has let the browser play any. */
  const fight = async (page: Page, { quiet = false } = {}) => {
    await openGame(page);
    if (!quiet) {
      await page.keyboard.press('Shift');
      await page.waitForFunction(() => window.starMelee.sound.ready && window.starMelee.sound.chimed);
    }
    await page.evaluate(() => {
      const k = window.starMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
      k.world!.step = () => {
        k.world!.ships[0].thrusting = true;
      };
      k.tick(1 / 30);
    });
  };
  const audio = (page: Page, state: string) =>
    page.waitForFunction((state) => window.starMelee.sound.ctx?.state === state, state);
  const time = (page: Page) => page.evaluate(() => window.starMelee.sound.ctx!.currentTime);
  const pause = (page: Page) => page.evaluate(() => window.starMelee.togglePause());

  test('holds every sound where it is, whatever is pressed meanwhile, and they go on with the fight', async ({
    page,
  }) => {
    await fight(page);
    /** How many of the warning's parts are still connected, and the engines running. */
    const sounds = () =>
      page.evaluate(() => {
        const w = window as unknown as { cut: number },
          { loops } = window.starMelee.sound;
        return { cut: w.cut, engines: loops.size };
      });
    await page.evaluate(() => {
      const k = window.starMelee,
        w = window as unknown as { cut: number },
        { synth } = k.sound;
      w.cut = 0;
      const oneShot = synth!.oneShot.bind(synth);
      synth!.oneShot = (...args) => {
        const p = oneShot(...args),
          disconnect = p.out.disconnect.bind(p.out);
        p.out.disconnect = () => {
          w.cut++;
          disconnect();
        };
        return p;
      };
      k.world!.hazards = [
        { type: 'flare', phase: 'warning', x: 0, y: 0, t: 0.6 } as unknown as NonNullable<
          typeof k.world
        >['hazards'][number],
      ];
      k.tick(1 / 60);
    });
    await pause(page);
    await audio(page, 'suspended');
    const stopped = await time(page);
    // Faded out first, so that it doesn't click.
    expect(
      await page.evaluate(() => {
        const { master, cfg } = window.starMelee.sound;
        return master!.gain.value / cfg.masterVolume;
      }),
    ).toBeLessThan(0.2);
    await page.keyboard.press('Shift');
    await page.mouse.click(5, 5);
    await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
    await page.waitForTimeout(1200); // lint-ok sleep: past where the warning would have ended
    await page.evaluate(() => window.starMelee.tick(1 / 60));
    expect(await time(page)).toBe(stopped);
    expect(await sounds()).toEqual({ cut: 0, engines: 1 });
    await pause(page);
    await audio(page, 'running');
    await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
    expect(await sounds()).toEqual({ cut: 0, engines: 1 });
    // The warning plays out, and only then is it let go.
    await tickUntil(page, async () => (await sounds()).cut > 0, { step: 1 });
    expect(await time(page)).toBeGreaterThan(stopped + 0.4);
  });

  test('left for the menu, takes the sounds of the fight with it, and their echo', async ({ page }) => {
    await fight(page);
    await page.evaluate(() => {
      window.starMelee.sound.play('shipExplosion', 0);
    });
    await page.waitForTimeout(400); // lint-ok sleep: sound plays by the real clock, and there has to be some for its echo
    await pause(page);
    await audio(page, 'suspended');
    /** The loudest that comes out over the next 0.3 s, as a share of full volume. */
    const peak = await page.evaluate(async () => {
      const k = window.starMelee,
        { sound } = k;
      k.quitMatch();
      k.world!.step = () => {}; // (the menu's demo keeps quiet)
      const ctx = sound.ctx!,
        ear = ctx.createAnalyser(),
        wave = new Float32Array(ear.fftSize);
      sound.master!.connect(ear);
      k.tick(1 / 60);
      let peak = 0;
      const until = performance.now() + 300;
      while (performance.now() < until) {
        await new Promise((r) => setTimeout(r, 20));
        ear.getFloatTimeDomainData(wave);
        for (const v of wave) peak = Math.max(peak, Math.abs(v));
      }
      return { peak, state: ctx.state };
    });
    expect(peak.state).toBe('running');
    expect(peak.peak).toBeLessThan(1e-3);
  });

  test('lets the volume be heard, but not the fight', async ({ page }) => {
    await fight(page);
    await page.evaluate(() => {
      const w = window as unknown as { blips: string[]; aside: AudioContext };
      w.blips = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        w.blips.push(this.context === window.starMelee.sound.ctx ? 'fight' : 'aside');
        w.aside = this.context as AudioContext;
        start.apply(this, args);
      };
    });
    await pause(page);
    await audio(page, 'suspended');
    await page.locator('#sound-toggle').hover();
    const slider = (await page.locator('#volume input').boundingBox())!;
    await page.mouse.click(slider.x + slider.width / 2, slider.y + slider.height / 2);
    const blips = await page.evaluate(() => (window as unknown as { blips: string[] }).blips);
    expect(blips.length).toBeGreaterThan(0);
    expect(blips).not.toContain('fight');
    // Muting cuts the blip short.
    const blipVolume = () =>
      page.evaluate(
        () => (window.starMelee.sound as unknown as { aside: { master: GainNode } }).aside.master.gain.value,
      );
    expect(await blipVolume()).toBeGreaterThan(0);
    await page.evaluate(() => window.starMelee.sound.toggleMute());
    expect(await blipVolume()).toBe(0);
    await page.evaluate(() => window.starMelee.sound.toggleMute());
    await pause(page);
    await page.waitForFunction(() => (window as unknown as { aside: AudioContext }).aside.state === 'closed');
    await audio(page, 'running');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const s = window.starMelee.sound;
          return s.master!.gain.value / s.cfg.masterVolume;
        }),
      )
      .toBeCloseTo(0.25, 2);
  });

  test('that the browser will not start sound after asks for a key, and drops what was held', async ({ page }) => {
    await fight(page);
    await page.evaluate(() => {
      window.starMelee.sound.play('flareBuild', 0, { time: 30 });
    });
    await pause(page);
    await audio(page, 'suspended');
    await page.evaluate(() => {
      const ctx = window.starMelee.sound.ctx!;
      ctx.resume = () => {
        delete (ctx as Partial<AudioContext>).resume;
        return Promise.reject(new Error('no'));
      };
    });
    await pause(page);
    await expect(page.locator('#sound-toggle')).toContainText('Press any key');
    expect(
      await page.evaluate(() => {
        const s = window.starMelee.sound as unknown as { playing: Set<unknown>; loops: Map<string, unknown> };
        return [s.playing.size, s.loops.size];
      }),
    ).toEqual([0, 0]);
    await page.keyboard.press('Shift');
    await audio(page, 'running');
    await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
  });

  test('that ends while the page is hidden starts no engine there', async ({ page }) => {
    await fight(page);
    await pause(page);
    await audio(page, 'suspended');
    // As when a spectator's hidden page catches up with players who have gone on.
    const loops = await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const { sound } = window.starMelee,
        before = sound.loops.size;
      sound.hold(false);
      return [before, sound.loops.size];
    });
    expect(loops).toEqual([1, 0]);
  });

  test('is where sound can be let start, to be heard once the fight goes on', async ({ page }) => {
    await fight(page, { quiet: true });
    await pause(page);
    await expect(page.locator('#sound-toggle')).toContainText('Press any key');
    await page.keyboard.press('Shift');
    await expect(page.locator('#sound-toggle')).not.toContainText('Press any key');
    await audio(page, 'suspended');
    await pause(page);
    await audio(page, 'running');
  });
});

test('sound turned off in the config stays off on the pause screen', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/sound.json': { enabled: false } } });
  const started = await page.evaluate(() => {
    const k = window.starMelee;
    let started = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      started++;
      start.apply(this, args);
    };
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.togglePause();
    for (let i = 0; i < 2; i++) k.sound.muteKey();
    return started;
  });
  expect(started).toBe(0);
});

test('the button waiting for a key press pulses, but not for a player who asked for less motion', async ({ page }) => {
  await openGame(page); // with reduced motion, as every test here (playwright.config.ts)
  const button = page.locator('#sound-toggle');
  await expect(button).toContainText('Press any key for sound');
  const moving = () => button.evaluate((el) => el.getAnimations().length);
  expect(await moving()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await moving()).toBe(1);
});

/** Every sound the game asks for from here on, by name. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: string[] = ((window as unknown as { heard: string[] }).heard = []);
    const { sound } = window.starMelee,
      play = sound.play.bind(sound);
    sound.play = (name, ...rest) => {
      if (name) heard.push(name);
      return play(name, ...rest);
    };
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));

test('the volume slider over the speaker button works at once, mutes at the bottom, and is remembered', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready && window.starMelee.sound.chimed);
  await page.evaluate(() => window.starMelee.tick(1 / 60)); // the menu's demo is quieter
  await listen(page);
  const button = page.locator('#sound-toggle'),
    slider = page.locator('#volume input');
  await expect(slider).toBeHidden();
  await button.hover();
  await expect(slider).toBeVisible();
  const sound = () =>
    page.evaluate(() => {
      const { volume, muted } = window.starMelee.sound;
      return { volume, muted };
    });
  /** Click the slider this far along, 0 to 1. */
  const clickAt = async (share: number) => {
    const b = (await slider.boundingBox())!;
    await page.mouse.click(b.x + 1 + share * (b.width - 2), b.y + b.height / 2);
  };

  await clickAt(0.5);
  expect(await sound()).toEqual({ volume: 0.5, muted: false });
  await expect(page.locator('#volume .volume')).toHaveText('50%');
  expect(await heard(page), 'a blip to hear it by').toEqual(['blip']);
  // The master volume follows: a quarter as strong at half way, on top of the config's.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.starMelee.sound;
        return s.master!.gain.value / (s.cfg.masterVolume * s.cfg.menuVolume);
      }),
    )
    .toBeCloseTo(0.25, 2);
  // The arrow keys fly Player 2's ship: a click must not leave them moving the slider.
  expect(await slider.evaluate((el) => el === document.activeElement)).toBe(false);

  // Pressed below where it was and dragged down through every step on the way.
  const box = (await slider.boundingBox())!,
    y = box.y + box.height / 2;
  await page.mouse.move(box.x + 0.3 * box.width, y);
  await page.mouse.down();
  for (let share = 0.2; share > -0.1; share -= 0.1) await page.mouse.move(box.x + 1 + share * (box.width - 2), y);
  await page.mouse.up();
  expect(await sound()).toEqual({ volume: 0.5, muted: true });
  await expect(button).toContainText('Muted');
  await page.reload();
  await waitForGame(page);
  expect(await sound(), 'muted is remembered').toEqual({ volume: 0.5, muted: true });
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ctx?.state === 'running');
  await button.click();
  expect(await sound(), 'unmuting goes back to the volume before').toEqual({ volume: 0.5, muted: false });
  await page.reload();
  await waitForGame(page);
  expect(await sound()).toEqual({ volume: 0.5, muted: false });

  // Turned up while muted, it is on again, here from the pause screen.
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await page.keyboard.press('KeyM');
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.tick(1 / 60);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.togglePause();
  });
  expect(await sound()).toEqual({ volume: 0.5, muted: true });
  await button.hover();
  await expect(slider).toHaveValue('0');
  const b = (await slider.boundingBox())!;
  await page.mouse.click(b.x + b.width - 2, b.y + b.height / 2);
  expect(await sound()).toEqual({ volume: 1, muted: false });
});

test('a shot fired with its key is heard, and the mute key is remembered', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.keyboard.press('Shift'); // browsers only start audio after a key press or click
  await page.waitForFunction(() => window.starMelee.sound.ready && window.starMelee.sound.chimed); // past the "sound on" blip
  const fire = await page.evaluate(() => {
    const k = window.starMelee;
    k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, true], seed: 1 });
    // Only a sound that really starts counts: `play` answers null when nothing does.
    const heard: string[] = ((window as unknown as { heard: string[] }).heard = []);
    const play = k.sound.play.bind(k.sound);
    k.sound.play = (name, ...rest) => {
      const played = play(name, ...rest);
      if (name && played) heard.push(name);
      return played;
    };
    k.tick(1 / 60);
    return k.config.controls.players[0].primary;
  });
  expect(await heard(page), 'nothing is fired yet').toEqual([]);
  await page.keyboard.down(fire);
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  await page.keyboard.up(fire);
  expect(await heard(page)).toEqual(['railgun']); // the Bastion Carrier's main gun

  await page.keyboard.press('KeyM');
  await page.evaluate(() => window.starMelee.tick(1 / 60)); // the game reads its keys each frame
  expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(true);
  await page.reload();
  await waitForGame(page);
  expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(true);
  await expect(page.locator('#sound-toggle')).toContainText('Muted');
});

test("the arrow keys fly Player 2's ship while the slider is dragged, and move the slider once it has the focus", async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.pickKeyLayout('numpad'); // (player 2 has the arrows)
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
  });
  const slider = page.locator('#volume input');
  const now = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      return { volume: k.sound.volume, left: k.keys.player(1).left, saved: localStorage.getItem('starMelee.volume') };
    });
  await page.locator('#sound-toggle').hover();
  const b = (await slider.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.keyboard.down('ArrowLeft');
  expect(await now()).toEqual({ volume: 0.5, left: true, saved: null });
  await page.keyboard.up('ArrowLeft');
  await page.mouse.up();
  expect(await now()).toEqual({ volume: 0.5, left: false, saved: '0.5' });
  await slider.focus();
  await page.keyboard.down('ArrowLeft');
  expect(await now()).toEqual({ volume: 0.45, left: false, saved: '0.5' });
  await page.keyboard.up('ArrowLeft');
  expect(await now()).toEqual({ volume: 0.45, left: false, saved: '0.45' });
  // Left with the focus on the pause screen, it gives it up as the fight goes on.
  await page.evaluate(() => window.starMelee.togglePause());
  await slider.focus();
  await page.evaluate(() => window.starMelee.togglePause());
  await page.keyboard.down('ArrowLeft');
  expect(await now()).toEqual({ volume: 0.45, left: true, saved: '0.45' });
});

test('Tab reaches the volume slider from the speaker button, and turning it down to nothing key by key is undone by unmuting', async ({
  page,
}) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  const slider = page.locator('#volume input');
  await page.locator('#sound-toggle').focus();
  await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  await expect(slider).toBeVisible();
  const sound = () =>
    page.evaluate(() => {
      const { volume, muted } = window.starMelee.sound;
      return { volume, muted };
    });
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
  expect(await sound()).toEqual({ volume: 1, muted: true });
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#sound-toggle')).toBeFocused();
  await page.waitForFunction(() => window.starMelee.sound.ctx?.state === 'running');
  await page.keyboard.press('Enter');
  expect(await sound()).toEqual({ volume: 1, muted: false });
  expect(await page.evaluate(() => localStorage.getItem('starMelee.volume'))).toBe('1');
});

test('Enter after setting the volume by keyboard on the pause screen resumes, not quits', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.togglePause();
  });
  await page.locator('#btn-quit').focus();
  await expect(page.locator('#pause .sel')).toHaveAttribute('id', 'btn-quit');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab'); // past How to play, the gear and the speaker button
  await expect(page.locator('#volume input')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#pause .sel')).toHaveAttribute('id', 'btn-resume');
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  expect(await page.evaluate(() => window.starMelee.state)).toBe('playing');
});

test('the click on the speaker that lets sound start does not mute it', async ({ page }) => {
  await openGame(page);
  const button = page.locator('#sound-toggle');
  await expect(button).toContainText('Press any key for sound');
  // At its right end, where the button still is once its label has gone.
  const b = (await button.boundingBox())!;
  await page.mouse.move(b.x + b.width - 8, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForFunction(() => window.starMelee.sound.ready);
  // The label stays while the press lasts, so the button doesn't shrink from under it.
  await expect(button).toContainText('Press any key');
  await page.mouse.up();
  await expect(button).not.toContainText('Press any key');
  const muted = () => page.evaluate(() => window.starMelee.sound.muted);
  expect(await muted()).toBe(false);
  await button.click();
  expect(await muted(), 'the next one does').toBe(true);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true });
  test('the first tap on the speaker opens the slider, the next mutes, and a tap elsewhere closes it; in a fight a tap mutes', async ({
    page,
  }) => {
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    const button = page.locator('#sound-toggle'),
      slider = page.locator('#volume input');
    const muted = () => page.evaluate(() => window.starMelee.sound.muted);
    await page.locator('h1').first().tap();
    await page.waitForFunction(() => window.starMelee.sound.ready);
    await button.tap();
    await expect(slider).toBeVisible();
    expect(await muted()).toBe(false);
    await button.tap();
    expect(await muted()).toBe(true);
    await page.locator('h1').first().tap();
    await expect(slider).toBeHidden();
    await page.evaluate(() =>
      window.starMelee.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 1 }),
    );
    await button.tap();
    expect(await muted()).toBe(false);
    await expect(slider).toBeHidden();
    // Left open as a fight starts by itself, it closes: the fire buttons go there.
    await page.evaluate(() => window.starMelee.showMenu());
    await button.tap();
    await expect(slider).toBeVisible();
    await page.evaluate(() =>
      window.starMelee.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 1 }),
    );
    await expect(slider).toBeHidden();
    await page.evaluate(() => window.starMelee.showMenu());
    await expect(slider).toBeHidden();
  });
});

test('each way a fight can end has its own sound', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await listen(page);
  /** The result sounds heard as these players' ships blow up. */
  const end = async (...losers: number[]) => {
    await heard(page);
    await page.evaluate((losers) => {
      const k = window.starMelee;
      for (const i of losers) k.world!.damageShip(k.world!.ships[i], 9999);
      for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
    }, losers);
    return (await heard(page)).filter((s) => ['victory', 'defeat', 'stalemate', 'duelOver'].includes(s));
  };
  const duel = (humans: boolean[]) =>
    page.evaluate(
      (humans) => window.starMelee.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans, seed: 1 }),
      humans,
    );
  for (const [humans, losers, sound] of [
    [[true, false], [1], 'victory'],
    [[true, false], [0], 'defeat'],
    [[true, false], [0, 1], 'stalemate'],
    [[true, true], [0], 'victory'],
    [[false, false], [0], 'victory'],
  ] as const) {
    await duel([...humans]);
    expect(await end(...losers), `${humans} ${losers}`).toEqual([sound]);
  }
  // A run: a fight won within it, then the one that ends it.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.showMenu();
    k.setMode('gauntlet');
    k.startMatch({ seed: 1 });
  });
  expect(await end(1)).toEqual(['duelOver']);
  await page.evaluate(() => {
    const k = window.starMelee;
    while (k.state === 'between') k.gauntlet.choose(0);
    for (const s of k.world!.ships) s.invuln = 0;
  });
  expect(await end(0)).toEqual(['defeat']);
  // Both teams' ships are lost at once, but one has another: it is the melee that counts.
  await page.evaluate(() => {
    const k = window.starMelee;
    k.showMenu();
    k.setMode('melee');
    k.seating.setSides('teams');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2);
    k.startMatch({ seed: 1 });
    const w = k.world!;
    (w.fleets as unknown as unknown[][])[0].length = 1;
    for (const s of w.ships) s.invuln = s.shield = 0;
  });
  expect(await end(0, 1)).toEqual(['defeat']);
});

test('the mute key as the very first key only lets sound start, and the next press mutes', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.starMelee.setRendering(false));
  const muted = () =>
    page.evaluate(() => {
      const k = window.starMelee;
      k.tick(1 / 60);
      return k.sound.muted;
    });
  await page.keyboard.press('KeyM');
  expect(await muted()).toBe(false);
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await page.keyboard.press('KeyM');
  expect(await muted()).toBe(true);
  await page.keyboard.press('KeyM');
  expect(await muted()).toBe(false);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true });
  test('a tap lets sound start where only the finger lifting counts as a gesture, as on an iPhone', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const lifted = ['pointerup', 'click', 'touchend'];
      let allowed = false;
      window.AudioContext = class extends AudioContext {
        constructor() {
          super();
          void super.suspend();
        } // (Playwright's own calls count as gestures here)
        override resume() {
          if (lifted.includes(window.event?.type ?? '')) allowed = true;
          return allowed ? super.resume() : Promise.reject(new DOMException('no gesture', 'NotAllowedError'));
        }
      };
    });
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    await expect(page.locator('#sound-toggle')).toContainText('Tap for sound');
    await page.locator('h1').first().tap();
    await page.waitForFunction(() => window.starMelee.sound.ctx!.state === 'running');
    await expect(page.locator('#sound-toggle')).not.toContainText('Tap for sound');
  });

  test('"Tap for sound" keeps its size until the finger lifts, so the tap opens nothing behind it', async ({
    page,
  }) => {
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    const button = page.locator('#sound-toggle');
    await expect(button).toContainText('Tap for sound');
    const before = (await button.boundingBox())!;
    const finger = { x: before.x + before.width / 2, y: before.y + before.height / 2, id: 1 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await page.evaluate(() => window.starMelee.sound.unlock()); // sound can start before the finger is up
    await page.waitForFunction(() => window.starMelee.sound.ready);
    expect(await button.boundingBox()).toEqual(before);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(button).not.toContainText('Tap for sound');
    await expect(page.locator('#ship-tip')).toHaveCount(0);
    expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
  });

  test('the sound button can be tapped while a thumb rests on the screen', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    const button = page.locator('#sound-toggle');
    await expect(button).toContainText('Tap for sound');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const centre = async () => {
      const b = (await button.boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const thumb = { x: 60, y: 60, id: 1 };
    const tapBesideThumb = async () => {
      const finger = { ...(await centre()), id: 2 };
      await touch('touchStart', [thumb, finger]);
      await touch('touchEnd', [finger]);
    };
    const muted = () => page.evaluate(() => window.starMelee.sound.muted);

    await touch('touchStart', [thumb]);
    await page.evaluate(() => window.starMelee.sound.unlock()); // (only some browsers let the resting thumb itself do it)
    await expect(button).not.toContainText('Tap for sound');
    await tapBesideThumb(); // the first tap opens the slider
    await expect(page.locator('#volume input')).toBeVisible();
    expect(await muted()).toBe(false);
    await tapBesideThumb(); // and the next mutes
    await expect.poll(muted).toBe(true);
    await touch('touchEnd', []);
  });

  test('a finger tapping elsewhere during a slider drag does not end it: where it is let go is what is saved', async ({
    page,
  }) => {
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    await page.locator('#menu h1').tap(); // lets sound start
    const button = page.locator('#sound-toggle'),
      slider = page.locator('#volume input');
    await button.tap(); // opens the slider
    await expect(slider).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      touchPoints: { x: number; y: number; id: number }[],
    ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const s = (await slider.boundingBox())!,
      b = (await button.boundingBox())!;
    const thumb = (at: number) => ({ x: s.x + s.width * at, y: s.y + s.height / 2, id: 1 });
    const other = { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 2 };
    await touch('touchStart', [thumb(0.9)]);
    await touch('touchMove', [thumb(0.75)]);
    await touch('touchStart', [thumb(0.75), other]); // on the speaker, which mutes
    await touch('touchEnd', [other]);
    await expect.poll(() => page.evaluate(() => window.starMelee.sound.muted)).toBe(true);
    await touch('touchMove', [thumb(0.2)]); // and the drag, going on, unmutes
    await expect.poll(() => page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
    await touch('touchEnd', []);
    const volume = await page.evaluate(() => window.starMelee.sound.volume);
    expect(volume).toBeLessThan(0.5);
    await page.reload();
    await waitForGame(page);
    expect(
      await page.evaluate(() => ({ muted: window.starMelee.sound.muted, volume: window.starMelee.sound.volume })),
    ).toEqual({ muted: false, volume });
  });

  test('a thumb that comes and goes elsewhere leaves "Tap for sound" its size until the finger on it lifts', async ({
    page,
  }) => {
    await page.clock.install();
    await openGame(page);
    await page.evaluate(() => window.starMelee.setRendering(false));
    const button = page.locator('#sound-toggle');
    await expect(button).toContainText('Tap for sound');
    const before = (await button.boundingBox())!;
    const thumb = { x: 60, y: 60, id: 1 },
      finger = { x: before.x + 8, y: before.y + before.height / 2, id: 2 }; // near the end that would shrink away
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [finger]);
    await page.evaluate(() => window.starMelee.sound.unlock()); // sound can start before the finger is up
    await page.waitForFunction(() => window.starMelee.sound.ready);
    await touch('touchStart', [finger, thumb]);
    await touch('touchEnd', [thumb]);
    await page.clock.runFor(500); // longer than the click is waited for
    expect(await button.boundingBox()).toEqual(before);
    await touch('touchEnd', [finger]);
    await expect(button).not.toContainText('Tap for sound');
    expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
  });
});
