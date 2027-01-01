// What the sound board makes its cards with, for the sounds (sound-board.ts) and the music (music-cards.ts).

/** How many parts a wave is measured in: more than a canvas is likely to have pixels across. */
const PARTS = 2000;

/** The loudest of each part of the sound that a canvas shows. */
const waves = new WeakMap<Element, Float32Array>();

/** A canvas may get its size later, as its card is hidden, or another size. */
const resized = new ResizeObserver((entries) => {
  for (const { target } of entries) drawWave(target as HTMLCanvasElement);
});

/** Shows the wave of a sound on a canvas, at whatever size that has from now on. */
export function showWave(canvas: HTMLCanvasElement, sound: AudioBuffer): void {
  waves.set(canvas, peaksOf(sound.getChannelData(0)));
  drawWave(canvas);
  resized.observe(canvas);
}

function peaksOf(samples: Float32Array): Float32Array {
  const peaks = new Float32Array(PARTS);
  samples.forEach((sample, i) => {
    const part = Math.floor((i / samples.length) * PARTS);
    peaks[part] = Math.max(peaks[part], Math.abs(sample));
  });
  return peaks;
}

function drawWave(canvas: HTMLCanvasElement): void {
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio),
    h = (canvas.height = canvas.clientHeight * devicePixelRatio);
  const g = canvas.getContext('2d')!,
    peaks = waves.get(canvas)!;
  g.fillStyle = '#f2c14e';
  for (let x = 0; x < w; x++) {
    const first = Math.floor((x / w) * PARTS),
      peak = Math.max(...peaks.subarray(first, Math.max(first + 1, Math.floor(((x + 1) / w) * PARTS))));
    const bar = Math.min(1, peak) * h;
    g.fillRect(x, (h - bar) / 2, 1, Math.max(1, bar));
  }
}

/** A new element with these classes, and maybe this text. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
