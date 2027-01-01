// What the sound board makes its cards with, for the sounds (sound-board.ts) and the music (music-cards.ts).

export function drawWave(canvas: HTMLCanvasElement, buf: AudioBuffer): void {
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
