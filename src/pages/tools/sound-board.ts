// The sound board (tools/sound-board.html): every recipe of config/sound.json with when the game plays it, a button that plays it here, and one that compares.
// Above them, the music: music-cards.ts.

import * as sentry from '../../telemetry/sentry.ts';
import { startErrorReporting } from '../../telemetry/telemetry.ts';
import { Sound } from '../../sound/audio.ts';
import { pageConfig } from '../shared/page-config.ts';
import { readShipped } from '../../config/shipped-config.ts';
import { loadConfig } from '../../config/config.ts';
import { sameJson } from '../../config/merge-patch.ts';
import { PROTOCOL_VERSION } from '../../online/protocol.ts';
import { OneAtATime, type Ready } from './one-at-a-time.ts';
import { element, showWave } from './sound-card.ts';
import { MusicBar } from './music-bar.ts';
import { showMusic } from './music-cards.ts';
import { isFound } from './sound-search.ts';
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
const heard = new OneAtATime();
let theirs: Sound | null = null;
/** Every sound's card, and what a search looks through. */
const cards: { card: HTMLElement; texts: string[] }[] = [];

const { config, problem } = pageConfig(location.search);
const mine = new Sound({ ...config.sound, enabled: false });
// What a sound is compared with: main's on the dev server, the game's own on the site.
const other = import.meta.env.DEV ? 'main' : 'default';
const shipped = loadConfig(readShipped).sound;
// (The master chain, the variation and the volume change how every sound plays.)
const allChanged = (['master', 'vary', 'masterVolume'] as const).some((key) => !sameJson(mine.cfg[key], shipped[key]));

/** A sound of the given Sound, rendered offline, and how to play it with its card lit. The status then says `told`, if anything. */
const ready =
  (from: () => Sound | Promise<Sound>, name: string, card: HTMLElement, told?: string): Ready =>
  async () => {
    ctx ??= new AudioContext();
    const { destination } = ctx;
    await ctx.resume();
    const sound = await from();
    if (!sound.cfg.sounds[name]) {
      status.textContent = `${name} is not in that config`;
      return;
    }
    const buffer = await sound.render(name, { seconds: 1.5, time: 1 });
    return () => {
      const src = new AudioBufferSourceNode(destination.context, { buffer });
      const gain = new GainNode(destination.context, { gain: sound.cfg.masterVolume });
      src.connect(gain).connect(destination);
      src.start();
      if (told) status.textContent = told;
      draw(card, buffer);
      return {
        stop: () => src.stop(),
        ended: new Promise((done) => (src.onended = () => done())),
        highlight: (on) => card.classList.toggle('playing', on),
      };
    };
  };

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
  return { peak, rms: Math.sqrt(sum / n), loud: loudest100ms(buf), seconds: buf.duration };
}

/** Loudness: that of the loudest 100 ms (a long reverb tail shouldn't make a sound read quieter). */
function loudest100ms(buf: AudioBuffer): number {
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
  return loud;
}

function draw(card: HTMLElement, buf: AudioBuffer): void {
  showWave(card.querySelector('canvas')!, buf);
  const s = stats(buf);
  card.querySelector('.stats')!.textContent = `${s.seconds.toFixed(1)} s, peak ${s.peak.toFixed(2)}`;
}

function build(): void {
  board.textContent = '';
  const uses: Record<string, string[]> = {};
  for (const [ev, name] of Object.entries(mine.cfg.events)) if (name) (uses[name] ??= []).push(ev);
  const when = whenPlayed(mine, config.ships);
  for (const name of Object.keys(mine.cfg.sounds)) {
    const events = uses[name] ?? [],
      card = soundCard(name, when[name], events);
    cards.push({ card, texts: [titleOf(name), when[name], ...events] });
    board.append(card);
  }
  status.textContent = allSounds();
}

const titleOf = (name: string): string => name + (mine.cfg.sounds[name].loop ? ' (loop)' : '');

/** A sound's card: its name, when it is played and by which events, its wave and its buttons. */
function soundCard(name: string, when: string, events: readonly string[]): HTMLElement {
  const card = element(
    'div',
    'card flex flex-col rounded-md border border-board-line bg-board-card px-2.5 py-2 [&.playing]:border-board-gold',
  );
  card.dataset.name = name;
  const title = element('div', 'font-semibold text-board-name', titleOf(name));
  const told = element('div', 'when mt-0.5 text-xs', when);
  const used = element(
    'div',
    'mt-0.5 mb-auto min-h-5 pb-1.5 text-2xs wrap-anywhere text-board-quiet',
    events.join(', '),
  );
  const canvas = element('canvas', 'h-9 w-full rounded-[3px] bg-board-wave');
  card.append(title, told, used, canvas, buttonRow(name, card));
  return card;
}

/** A card's buttons, and the room beside them for how long and loud the sound is. */
function buttonRow(name: string, card: HTMLElement): HTMLElement {
  const row = element('div', 'mt-1.5 flex items-center gap-1.5');
  const playBtn = element('button', 'board-button', 'Play');
  playBtn.addEventListener('click', () => heard.play(ready(() => mine, name, card)));
  row.append(playBtn);
  if (canCompare(name)) row.append(compareButton(name, card));
  row.append(element('span', 'stats ml-auto text-2xs text-board-quiet'));
  return row;
}

/** Whether there is something to compare the sound with that may differ. (A sound that a tweak added has nothing.) */
const canCompare = (name: string): boolean =>
  other === 'main' ||
  (name in shipped.sounds && (allChanged || !sameJson(mine.cfg.sounds[name], shipped.sounds[name])));

/** The button that plays what the sound is compared with. */
function compareButton(name: string, card: HTMLElement): HTMLButtonElement {
  const button = element('button', 'board-button', `Compare with ${other}`);
  button.title =
    other === 'main'
      ? 'The same sound from the main branch on GitHub'
      : 'The same sound as the game ships it, without your tweaks';
  button.addEventListener('click', async () => {
    try {
      await heard.play(ready(loadOther, name, card, `${name}: ${other}`));
    } catch (e) {
      status.textContent = String(e);
    }
  });
  return button;
}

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

// (The tweaks, and on the dev server the file, are read as the page loads.)
$('#reload').addEventListener('click', () => location.reload());
$('#all').addEventListener('click', () => {
  const found = cards.filter(({ card }) => !card.hidden);
  return heard.play(...found.map(({ card }) => ready(() => mine, card.dataset.name!, card)));
});

/** What the status says of the whole board: how many sounds there are, or what is wrong with the player's tweaks. */
const allSounds = (): string => problem ?? `${cards.length} sounds`;

/** Leaves only the sounds that the search box finds. */
function search(text: string): void {
  for (const { card, texts } of cards) card.hidden = !isFound(text, texts);
  const found = cards.filter(({ card }) => !card.hidden).length;
  status.textContent = text.trim() ? `${found || 'None'} of ${cards.length}` : allSounds();
}

build();
const music = showMusic($('#music'), mine.cfg, () => (ctx ??= new AudioContext()));
const bar = new MusicBar($('#bar'), $('#sounds'));
void music.then(() => bar.makeRoom());
const searchBox = $<HTMLInputElement>('#search');
searchBox.addEventListener('input', () => {
  search(searchBox.value);
  bar.backToFirstSound();
});
addEventListener('pageshow', () => search(searchBox.value)); // (after a reload, or on the way back here, a browser may have filled it in again)
window.soundBoard = {
  async levels(url) {
    const s = url ? new Sound({ ...((await (await fetch(url)).json()) as SoundSettings), enabled: false }) : mine;
    const out: Record<string, Level> = {};
    for (const name of Object.keys(s.cfg.sounds)) out[name] = stats(await s.render(name, { seconds: 1.5, time: 1 }));
    return out;
  },
};
