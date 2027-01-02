// The bar at the top of the sound board, which stays there with the music as the page is scrolled, and shrinks to leave room for the sounds.
// Its `data-shrunk` is what the styles go by (the variant `shrunk` of tools.css).

/** Scrolled further than this, in pixels, the bar is small. */
const SHRINKS_AFTER = 24;

const MORPH: KeyframeAnimationOptions = { duration: 220, easing: 'ease-out' };

export class MusicBar {
  private readonly bar: HTMLElement;
  private readonly below: HTMLElement;
  /** How far the page is scrolled when its first line is just under the small bar. */
  private startOfSounds = 0;

  /** `below`: what comes under the bar, and keeps clear of it while the page is at its top. */
  constructor(bar: HTMLElement, below: HTMLElement) {
    this.bar = bar;
    this.below = below;
    this.makeRoom();
    // The header is as wide as the window, and what its status says may take it another line. (A `resize` also comes when a phone's browser folds its own bar away, in the middle of the morph.)
    new ResizeObserver(() => this.makeRoom()).observe(bar.querySelector('header')!);
    addEventListener('scroll', () => this.followScroll(), { passive: true });
  }

  /** Go up to the first sound, if the page is scrolled past it. */
  backToFirstSound(): void {
    if (scrollY > this.startOfSounds) scrollTo(0, this.startOfSounds);
  }

  /** Call it when what is in the bar has changed. The room is always that of the large bar, so that nothing on the page moves when it shrinks. */
  makeRoom(): void {
    this.endMorph(); // (or a height on its way would be measured)
    this.shrink(true);
    const small = this.bar.offsetHeight;
    this.shrink(false);
    const large = this.bar.offsetHeight;
    this.below.style.paddingTop = `${large}px`;
    document.documentElement.style.scrollPaddingTop = `${small}px`; // (what gets the focus isn't left behind the bar)
    this.startOfSounds = Math.max(SHRINKS_AFTER + 1, large - small);
    this.shrink(scrollY > SHRINKS_AFTER);
  }

  private followScroll(): void {
    const shrunk = scrollY > SHRINKS_AFTER;
    if (shrunk === 'shrunk' in this.bar.dataset) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.shrink(shrunk);
    else this.morph(() => this.shrink(shrunk));
  }

  private shrink(shrunk: boolean): void {
    this.bar.toggleAttribute('data-shrunk', shrunk);
  }

  /** Make this change, and have the bar and all in it that moves glide from where they were. */
  private morph(change: () => void): void {
    const parts = [this.bar, ...this.bar.querySelectorAll<HTMLElement>('[data-morphs]')],
      from = parts.map((part) => part.getBoundingClientRect());
    this.endMorph();
    change();
    const to = parts.map((part) => part.getBoundingClientRect());
    parts.forEach((part, i) => part.animate(GLIDES[part.dataset.morphs as Morphs](from[i], to[i]), MORPH));
  }

  private endMorph(): void {
    for (const moving of this.bar.getAnimations({ subtree: true })) moving.cancel();
  }
}

/** What of an element glides, which its `data-morphs` says: a box its height, a picture its place and size, and words only their place, as they would look stretched. */
type Morphs = 'height' | 'size' | 'place';

const GLIDES: Readonly<Record<Morphs, (from: DOMRect, to: DOMRect) => Keyframe[]>> = {
  height: (from, to) => [{ height: `${from.height}px` }, { height: `${to.height}px` }],
  size: (from, to) => [
    {
      transformOrigin: '0 0',
      transform: `${moved(from, to)} scale(${from.width / to.width}, ${from.height / to.height})`,
    },
    { transformOrigin: '0 0', transform: 'none' },
  ],
  place: (from, to) =>
    from.width ? [{ transform: moved(from, to) }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], // (it may not have been there)
};

const moved = (from: DOMRect, to: DOMRect): string => `translate(${from.x - to.x}px, ${from.y - to.y}px)`;
