// What the game sent to Sentry, for the browser tests: how to have it sent at once, and to read it from the bodies of its
// requests, which are envelopes (a line of header, then two lines for each item: its header and what it holds).
import type { Page } from '@playwright/test';

/** Sentry gathers what it is told for some seconds, unless the page goes out of sight: have it send all of it now. */
export const sendNow = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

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
