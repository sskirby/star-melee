// A stand-in for the workers that paint the game's pictures (src/render/textures/texture-worker.ts): it answers at once, with plain
// pictures of the right size. Painting the real ones takes a CI machine several seconds for each sky and planet. For tests
// that need the pictures to be there, not what is in them. The real workers: planets.spec.ts.
import type { Page } from '@playwright/test';
import type { JobReply, JobRequest, TextureJob, runHere } from '../../../src/render/textures/texgen.ts';

/** What a job makes, all in one colour. (This goes to the page as text, so it can use nothing from outside. unit/e2e/support/fakes/painter.test.ts compares its sizes with the real ones.) */
export function paintPlain(job: TextureJob): ReturnType<typeof runHere> {
  /** `pixels` pixels of this colour. */
  const plain = (pixels: number, ...colour: number[]) => {
    const px = new Uint8ClampedArray(pixels * colour.length);
    for (let i = 0; i < px.length; i++) px[i] = colour[i % colour.length];
    return px;
  };
  const grey = [128, 128, 128, 255],
    flat = [128, 128, 255, 255];
  switch (job.kind) {
    case 'planet':
      return {
        surface: plain(job.size ** 2, ...grey),
        relief: plain(job.size ** 2, 128, 128, 255, 0),
        clouds: (job.spec.clouds ?? 0.75) > 0 ? plain(job.size ** 2, 0) : null,
      };
    case 'sky':
      return plain(1920 * (job.y1 - job.y0), 30, 30, 30, 0);
    case 'galaxy':
      return plain(job.galaxy.size ** 2, 30, 30, 30, 255);
    case 'plating':
      return { map: plain(1024 ** 2, ...grey), normal: plain(1024 ** 2, ...flat), finish: plain(1024 ** 2, ...grey) };
    case 'skin':
      return { map: plain(512 ** 2, ...grey), normal: plain(512 ** 2, ...flat) };
    case 'rock':
      return {
        position: new Float32Array(6 * 25 ** 2 * 3).map((_, i) => (i % 3 ? 0 : 1)),
        map: plain(384 * 256, ...grey),
        normal: plain(384 * 256, ...flat),
        finish: plain(384 * 256, ...grey),
        heat: plain(384 * 256, 0, 0, 0, 255),
      };
    case 'puff':
      return plain(256 ** 2, ...grey);
  }
}

/** Before `openGame`: every picture is a plain one, and there at once. */
export async function plainPictures(page: Page): Promise<void> {
  const setUp = (paint: typeof paintPlain) => {
    class PlainPainter {
      onmessage: ((e: { data: JobReply }) => void) | null = null;
      postMessage({ id, job }: JobRequest): void {
        setTimeout(() => this.onmessage?.({ data: { id, result: paint(job) } }));
      }
      terminate(): void {}
    }
    Object.assign(window, { Worker: PlainPainter });
  };
  await page.addInitScript(`(${setUp.toString()})(${paintPlain.toString()})`);
}
