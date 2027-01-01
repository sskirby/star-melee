// A file of the game that is slow to arrive.
import type { Page } from '@playwright/test';

/** Hold back what the page asks for at addresses like this, until the function returned is called. */
export async function holdBack(page: Page, url: string): Promise<() => void> {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  await page.route(url, async (route) => {
    await held;
    await route.continue();
  });
  return () => arrive();
}
