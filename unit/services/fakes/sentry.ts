// Sentry, as our services and jobs report to it: what was sent to it, read back.
import { mock } from 'node:test';
import type { MockTracker } from 'node:test';

/** What the tests read of an event that a service sent to Sentry. */
export interface SentryEvent {
  message: string;
  level: string;
  environment: string;
  release?: string;
  fingerprint: string[];
  extra: Record<string, unknown>;
  exception?: {
    values: {
      type: string;
      value: string;
      stacktrace: { frames: { function: string; filename: string; in_app: boolean }[] };
    }[];
  };
}

/** The event in the body of a request to Sentry. */
export const sentryEvent = (body: unknown): SentryEvent => JSON.parse((body as string).split('\n')[2]) as SentryEvent;

/** Answers every `fetch` as Sentry does, for the test that `tracker` is of, and gives the events as they come. */
export function sentryHears(tracker: MockTracker = mock): SentryEvent[] {
  const events: SentryEvent[] = [];
  tracker.method(globalThis, 'fetch', async (_: string, { body }: RequestInit) => {
    events.push(sentryEvent(body));
    return new Response('{}');
  });
  return events;
}
