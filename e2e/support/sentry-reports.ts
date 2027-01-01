// What the game sent to Sentry and GoatCounter, for the browser tests: how to catch it, how to have Sentry's sent at once, and
// how to read that from the bodies of its requests, which are envelopes (a line of header, then two lines for each item: its
// header and what it holds).
import { expect, type Page } from '@playwright/test';

/** The bodies of what the page sends to Sentry from now on. */
export async function sentryBodies(page: Page): Promise<string[]> {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  return bodies;
}

/** The addresses that the page counts at GoatCounter from now on. */
export async function goatCounterHits(page: Page): Promise<URL[]> {
  const hits: URL[] = [];
  await page.route('https://*.goatcounter.com/**', (route) => {
    hits.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  return hits;
}

/** Sentry gathers what it is told for some seconds, unless the page goes out of sight: have it send all of it now. */
export const sendNow = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

/** Expect of what `read` finds, once it has been sent: Sentry is told to send all it has before each look. */
export const expectSent = <T>(page: Page, read: () => T) =>
  expect.poll(
    async () => {
      await sendNow(page);
      return read();
    },
    { timeout: 15000 },
  );

const itemsOf = (bodies: string[], type: string): string[] =>
  bodies.flatMap((body) => {
    const lines = body.split('\n');
    return lines.filter((_, i) => i > 1 && i % 2 === 0 && JSON.parse(lines[i - 1]).type === type);
  });

/** The messages of the errors sent. */
export const errorsSent = (bodies: string[]): string[] =>
  itemsOf(bodies, 'event').flatMap((e) =>
    (JSON.parse(e).exception?.values ?? []).map((ex: { value: string }) => ex.value),
  );

/** The lines sent to its logs. */
export interface SentLog {
  level: string;
  body: string;
  attributes: Record<string, { value: unknown }>;
}
export const logsSent = (bodies: string[]): SentLog[] => itemsOf(bodies, 'log').flatMap((l) => JSON.parse(l).items);
