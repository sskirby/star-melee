// What the game reports, for the tests of it in Node: counts (GoatCounter) and errors and logs (Sentry). Importing
// this turns reporting on, so import it before anything of the game: src/telemetry/telemetry.ts, loaded below, reads the address
// only then.
// It takes the place of Sentry's library too.
import * as self from './reports.ts';

/** The events counted, by name, oldest first. */
export const counted: string[] = [];
/** The errors reported, each with its tags. */
export const errors: { err: Error; tags: Record<string, string>; fingerprint?: string[] }[] = [];
/** The lines sent to Sentry's logs. */
export const logs: { line: string; attributes: Record<string, string> }[] = [];
/** What was counted in Sentry. */
export const sent: { name: string; value: number; attributes: Record<string, string> }[] = [];
/** The spans sent to Sentry: one for each match. */
export const spans: { op: string; attributes: Record<string, string | number> }[] = [];
/** What the game left on the trail that goes with an error, oldest first. */
export const trail: string[] = [];
/** How the game set Sentry's library up. */
export let options: {
  transport(options: object): typeof fetch;
  beforeBreadcrumb(crumb: object): object | null;
  beforeSendSpan(span: object): object;
  beforeSend(event: object): {
    tags: Record<string, string>;
    contexts: Record<string, Record<string, string | number>>;
  };
};
/** Forget all that was reported. */
export function clearReports(): void {
  for (const list of [counted, errors, logs, sent, spans, trail]) list.length = 0;
}

// What the game uses of the page to report.
Object.assign(globalThis, {
  location: new URL('http://localhost/?telemetry'),
  window: Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }),
  screen: { width: 1400, height: 900 },
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false }),
  /** GoatCounter is told by loading a picture. */
  Image: class {
    set src(to: string) {
      counted.push(new URL(to).searchParams.get('p')!);
    }
  },
});

// What it uses of Sentry's library.
export const init = (o: typeof options): void => {
  options = o;
};
export const addBreadcrumb = ({ message }: { message: string }): void => {
  trail.push(message);
};
/** What every report says of the device. */
export const device: { tags: Record<string, string>; attributes: Record<string, string> } = {
  tags: {},
  attributes: {},
};
export const setTags = (tags: Record<string, string>): void => {
  Object.assign(device.tags, tags);
};
export const getGlobalScope = () => ({
  setAttributes(a: Record<string, string>): void {
    Object.assign(device.attributes, a);
  },
});
export const makeFetchTransport = (_: object, send: typeof fetch): typeof fetch => send;
export const browserTracingIntegration = (): object => ({});
export function captureException(
  err: Error,
  { tags = {}, fingerprint }: { tags?: Record<string, string>; fingerprint?: string[] } = {},
): void {
  errors.push({ err, tags, ...(fingerprint && { fingerprint }) });
}
const log = (line: string, attributes: Record<string, string>): void => {
  logs.push({ line, attributes });
};
export const logger = { warn: log };
const measured = (name: string, value: number, { attributes }: { attributes: Record<string, string> }): void => {
  sent.push({ name, value, attributes });
};
export const metrics = { count: measured };
export const startInactiveSpan = (span: (typeof spans)[number]) => ({
  end(): void {
    spans.push(span);
  },
});

const { startErrorReporting } = await import('../../../../src/telemetry/telemetry.ts');
/** The version of online play that every report says. */
export const PROTOCOL = 7;
startErrorReporting(self as never, PROTOCOL);
