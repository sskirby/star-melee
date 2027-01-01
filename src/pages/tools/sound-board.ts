// The sound board (tools/sound-board.html): every recipe of config/sound.json with when the game plays it, a button that plays it here, and one that compares.

import * as sentry from '../../telemetry/sentry.ts';
import { startErrorReporting } from '../../telemetry/telemetry.ts';
import { Sound } from '../../sound/audio.ts';
import { pageConfig } from '../shared/page-config.ts';
import { readShipped } from '../../config/shipped-config.ts';
import { loadConfig } from '../../config/config.ts';
import { sameJson } from '../../config/merge-patch.ts';
import { PROTOCOL_VERSION } from '../../online/protocol.ts';
import { whenPlayed } from './when-played.ts';
import { $ } from '../../browser/element.ts';
import type { SoundSettings } from '../../config/sound-recipe.ts';

/** How long a sound is and how loud. */
interface Level {
  peak: number;
  rms: number;
  loud: number;
  seconds: number;
}

declare global {
  /** For scripted checks: the level of every sound in this config or, given a URL, in the one there. */
  interface Window {
    soundBoard: { levels(url?: string): Promise<Record<string, Level>> };
  }
}

const MAIN_URL = 'https://raw.githubusercontent.com/sskirby/star-melee/main/config/sound.json';
startErrorReporting(sentry, PROTOCOL_VERSION);
const board = $('#board');
const status = $('#status');
let ctx: AudioContext | null = null;
let current: AudioBufferSourceNode | null = null;
let theirs: Sound | null = null;

const { config, problem } = pageConfig(location.search);
const mine = new Sound({ ...config.sound, enabled: false });
// What a sound is compared with: main's on the dev server, the game's own on the site.
const other = import.meta.env.DEV ? 'main' : 'default';
const loadOther = async (): Promise<Sound> => {
  if (theirs) return theirs;
  let cfg: SoundSettings;
  if (other === 'main') {
    const res = await fetch(MAIN_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`main's sound.json: HTTP ${res.status}`);
    cfg = (await res.json()) as SoundSettings;
  } else cfg = loadConfig(readShipped).sound;
  return (theirs = new Sound({ ...cfg, enabled: false }));
};
const shipped = loadConfig(readShipped).sound;
// (The master chain, the variation and the volume change how every sound plays.)
const allChanged = (['master', 'vary', 'masterVolume'] as const).some((key) => !sameJson(mine.cfg[key], shipped[key]));

/** Render offline with the given Sound and play it; resolves when it ends. */
async function play(sound: Sound, name: string, card?: HTMLElement): Promise<void> {
  ctx ??= new AudioContext();
  await ctx.resume();
  const r = sound.cfg.sounds[name];
  if (!r) {
    status.textContent = `${name} is not in that config`;
    return;
  }
  const buf = await sound.render(name, { seconds: 1.5, time: 1 });
  current?.stop();
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = sound.cfg.masterVolume ?? 0.5;
  src.connect(g).connect(ctx.destination);
  src.start();
  current = src;
  card?.classList.add('playing');
  if (card) draw(card.querySelector('canvas')!, buf);
  return new Promise<void>((done) => {
    src.onended = () => {
      card?.classList.remove('playing');
      done();
    };
  });
}

function stats(buf: AudioBuffer): Level {
  let peak = 0,
    sum = 0,
    n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]);
      if (v > peak) peak = v;
      sum += d[i] * d[i];
      n++;
    }
  }
  // Loudness: the loudest 100 ms (a long reverb tail shouldn't make a sound read quieter).
  const win = Math.floor(buf.sampleRate * 0.1);
  let loud = 0;
  for (let i0 = 0; i0 + win <= buf.length; i0 += win / 2) {
    let e = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = i0; i < i0 + win; i++) e += d[i] * d[i];
    }
    loud = Math.max(loud, Math.sqrt(e / (win * buf.numberOfChannels)));
  }
  return { peak, rms: Math.sqrt(sum / n), loud, seconds: buf.duration };
}

function draw(canvas: HTMLCanvasElement, buf: AudioBuffer): void {
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio),
    h = (canvas.height = canvas.clientHeight * devicePixelRatio);
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#f2c14e';
  const d = buf.getChannelData(0),
    step = Math.max(1, Math.floor(d.length / w));
  for (let x = 0; x < w; x++) {
    let m = 0;
    for (let i = x * step; i < (x + 1) * step && i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
    const bar = Math.min(1, m) * h;
    g.fillRect(x, (h - bar) / 2, 1, Math.max(1, bar));
  }
  const s = stats(buf);
  canvas
    .closest('.card')!
    .querySelector('.stats')!.textContent = `${s.seconds.toFixed(1)} s, peak ${s.peak.toFixed(2)}`;
}

function build(): void {
  board.textContent = '';
  const uses: Record<string, string[]> = {};
  for (const [ev, name] of Object.entries(mine.cfg.events)) if (name) (uses[name] ??= []).push(ev);
  const when = whenPlayed(mine, config.ships);
  for (const name of Object.keys(mine.cfg.sounds)) {
    const card = document.createElement('div');
    card.className =
      'card flex flex-col rounded-md border border-board-line bg-board-card px-2.5 py-2 [&.playing]:border-board-gold';
    card.dataset.name = name;
    const title = document.createElement('div');
    title.className = 'font-semibold text-board-name';
    title.textContent = name + (mine.cfg.sounds[name].loop ? ' (loop)' : '');
    const told = document.createElement('div');
    told.className = 'when mt-0.5 text-xs';
    told.textContent = when[name];
    const used = document.createElement('div');
    used.className = 'mt-0.5 mb-auto min-h-5 pb-1.5 text-2xs wrap-anywhere text-board-quiet';
    used.textContent = (uses[name] ?? []).join(', ');
    const canvas = document.createElement('canvas');
    canvas.className = 'h-9 w-full rounded-[3px] bg-board-wave';
    const row = document.createElement('div');
    row.className = 'mt-1.5 flex items-center gap-1.5';
    const playBtn = document.createElement('button');
    playBtn.className = 'board-button';
    playBtn.textContent = 'Play';
    playBtn.addEventListener('click', () => play(mine, name, card));
    const otherBtn = document.createElement('button');
    otherBtn.className = 'board-button';
    otherBtn.textContent = `Compare with ${other}`;
    otherBtn.title =
      other === 'main'
        ? 'The same sound from the main branch on GitHub'
        : 'The same sound as the game ships it, without your tweaks';
    otherBtn.addEventListener('click', async () => {
      try {
        await play(await loadOther(), name, card);
        status.textContent = `${name}: ${other}`;
      } catch (e) {
        status.textContent = String(e);
      }
    });
    const st = document.createElement('span');
    st.className = 'stats ml-auto text-2xs text-board-quiet';
    row.append(playBtn);
    // (A sound that a tweak added has nothing to be compared with.)
    if (
      other === 'main' ||
      (name in shipped.sounds && (allChanged || !sameJson(mine.cfg.sounds[name], shipped.sounds[name])))
    )
      row.append(otherBtn);
    row.append(st);
    card.append(title, told, used, canvas, row);
    board.append(card);
  }
  status.textContent = problem ?? `${Object.keys(mine.cfg.sounds).length} sounds`;
}

// (The tweaks, and on the dev server the file, are read as the page loads.)
$('#reload').addEventListener('click', () => location.reload());
$('#all').addEventListener('click', async () => {
  for (const card of board.querySelectorAll<HTMLElement>('.card')) await play(mine, card.dataset.name!, card);
});

build();
window.soundBoard = {
  async levels(url) {
    const s = url ? new Sound({ ...((await (await fetch(url)).json()) as SoundSettings), enabled: false }) : mine;
    const out: Record<string, Level> = {};
    for (const name of Object.keys(s.cfg.sounds)) out[name] = stats(await s.render(name, { seconds: 1.5, time: 1 }));
    return out;
  },
};
