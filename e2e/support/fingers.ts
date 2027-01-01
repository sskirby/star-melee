// Several fingers on the screen at once, which Playwright's own `tap` can't do, and a pen, which it has none of.
import type { Page } from '@playwright/test';
import { middle } from './fixtures.ts';

interface Spot {
  x: number;
  y: number;
}
export interface Finger {
  /** It slides to there. */
  moveTo(to: Spot): Promise<void>;
  lift(): Promise<void>;
}

/** The fingers of somebody at a touch screen. Each stays down until it is lifted, whatever the others do. */
export async function fingersOn(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const touching = new Map<number, Spot>();
  let next = 1;
  const points = () => [...touching].map(([id, { x, y }]) => ({ x, y, id }));
  /** A finger comes down on the middle of this element, or on this spot. */
  const down = async (on: string | Spot): Promise<Finger> => {
    const id = next++;
    touching.set(id, typeof on === 'string' ? middle((await page.locator(on).boundingBox())!) : on);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points() });
    return {
      async moveTo(to) {
        touching.set(id, to);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points() });
      },
      async lift() {
        const at = touching.get(id)!;
        touching.delete(id);
        // (A touchEnd lifts only the fingers that it names.)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ ...at, id }] });
      },
    };
  };
  return {
    down,
    /** Another finger comes down and lifts again, while those that are down stay. */
    tap: async (on: string | Spot): Promise<void> => (await down(on)).lift(),
    /** All that are down lift at once. `inSeconds`: as if they had rested that long. */
    liftAll: async ({ inSeconds }: { inSeconds?: number } = {}): Promise<void> => {
      touching.clear();
      const timestamp = inSeconds === undefined ? undefined : Date.now() / 1000 + inSeconds;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp });
    },
  };
}

/** A stylus: it can hover over the screen, as a mouse does, and tap on it. */
export async function penOn(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', { x, y }: Spot) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      pointerType: 'pen',
      ...(type === 'mouseMoved'
        ? { buttons: 0 }
        : { button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }),
    });
  return {
    /** It is held over this spot, off the screen. */
    hover: async (over: Spot): Promise<void> => {
      await send('mouseMoved', over);
    },
    tap: async (on: Spot): Promise<void> => {
      await send('mousePressed', on);
      await send('mouseReleased', on);
    },
  };
}
