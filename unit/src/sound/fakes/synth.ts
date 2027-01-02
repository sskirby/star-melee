// A stand-in for the browser's audio, for tests of when Sound (src/sound/audio.ts) starts and stops
// one-shot sounds: a clock the test moves by hand, and a synth that only notes what it was asked to play.

import { Sound } from '../../../../src/sound/audio.ts';
import type { PlayedSound, Synth } from '../../../../src/sound/synth.ts';
import shipped from '../../../../config/sound.json' with { type: 'json' };
import type { Input, SoundConfig } from '../../../../src/config/types.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Gate } from '../../../../src/sim/world/entities.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

/** The game's sound settings, with these in place of its own. */
export const soundConfig = (cfg: Partial<SoundConfig>): SoundConfig => ({
  ...(shipped as unknown as SoundConfig),
  ...cfg,
});

/** A sound the fake synth played: when it started, when it would end by itself, and when it was faded out, if it was. */
export interface Played {
  start: number;
  end: number;
  fadedAt: number | null;
}

export class FakeSynth {
  played: Played[] = [];
  clock: { currentTime: number };

  constructor(clock: { currentTime: number }) {
    this.clock = clock;
  }

  oneShot(_recipe: unknown, start: number, _pan: number, ev: { time?: number }): PlayedSound {
    const p: Played = { start, end: start + (ev.time ?? 0.5), fadedAt: null };
    this.played.push(p);
    const gain = {
      gain: {
        setTargetAtTime: (to: number) => {
          if (to === 0) p.fadedAt = this.clock.currentTime;
        },
      },
    };
    return { gain, out: { disconnect() {} }, end: p.end } as unknown as PlayedSound;
  }

  /** The sounds that can be heard now. */
  sounding(): Played[] {
    return this.played.filter((p) => p.fadedAt === null && p.end > this.clock.currentTime);
  }
}

/** A Sound that is on, playing into a FakeSynth. Move `clock.currentTime` to let time pass. */
export function fakeSound(cfg: Partial<SoundConfig>): {
  sound: Sound;
  synth: FakeSynth;
  clock: { currentTime: number };
} {
  const clock = { currentTime: 0, state: 'running' };
  const sound = new Sound(soundConfig(cfg));
  const synth = new FakeSynth(clock);
  sound.ctx = clock as unknown as AudioContext;
  sound.synth = synth as unknown as Synth;
  sound.muted = false;
  return { sound, synth, clock };
}

/** A fight heard for so many steps: each moves the audio's clock on with the world, and then the sound looks. */
export function hearSteps(
  w: Fight,
  sound: Sound,
  clock: { currentTime: number },
  steps: number,
  keys: Partial<Input>[] = [],
) {
  for (let i = 0; i < steps; i++) {
    w.step(keys);
    clock.currentTime += w.dt;
    sound.update(w);
  }
}

/** A gate that is opening. Nobody has lost a ship: it only stands for one. */
export const openingGate = (): Gate => ({ id: 99, kind: 'gate', player: shipNumber(0), x: 0, y: 0, r: 50, t: 1 });
