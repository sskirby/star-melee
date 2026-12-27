// What the game reports, for the tests of it in Node: counts (GoatCounter) and errors and logs (Sentry). Importing
// this turns reporting on, so import it before anything of the game: src/telemetry.ts, loaded below, reads the address
// only then.
// It takes the place of Sentry's library too: the game's import of that gets this file.
import { registerHooks } from 'node:module';

/** The events counted, by name, oldest first. */
export const counted: string[] = [];
/** The errors reported, each with its tags. */
export const errors: { err: Error; tags: Record<string, string>; fingerprint?: string[] }[] = [];
/** The lines sent to Sentry's logs. */
export const logs: { line: string; attributes: Record<string, string> }[] = [];
/** The numbers sent to Sentry. */
export const sent: { name: string; value: number; attributes: Record<string, string> }[] = [];
/** Whether the game has loaded Sentry's library yet, as it does with the first error or log. */
export const sentry = { loaded: false };
/** Forget all that was reported. */
export function clearReports(): void { for (const list of [counted, errors, logs, sent]) list.length = 0; }

registerHooks({
  resolve: (name, context, next) => (name === '@sentry/browser' ? { url: import.meta.url, shortCircuit: true } : next(name, context)),
});

// What the game uses of the page to report.
Object.assign(globalThis, {
  location: new URL('http://localhost/?telemetry'),
  window: Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) }),
  screen: { width: 1400, height: 900 },
  devicePixelRatio: 1,
  matchMedia: () => ({ matches: false }),
  /** GoatCounter is told by loading a picture. */
  Image: class { set src(to: string) { counted.push(new URL(to).searchParams.get('p')!); } },
});

// What it uses of Sentry's library.
export const init = (): void => { sentry.loaded = true; };
/** What every report says of the device. */
export const device: { tags: Record<string, string>; attributes: Record<string, string> } = { tags: {}, attributes: {} };
export const setTags = (tags: Record<string, string>): void => { Object.assign(device.tags, tags); };
export const getGlobalScope = () => ({ setAttributes(a: Record<string, string>): void { Object.assign(device.attributes, a); } });
export const browserTracingIntegration = (): object => ({});
export function captureException(err: Error, { tags = {}, fingerprint }: { tags?: Record<string, string>; fingerprint?: string[] } = {}): void { errors.push({ err, tags, ...(fingerprint && { fingerprint }) }); }
const log = (line: string, attributes: Record<string, string>): void => { logs.push({ line, attributes }); };
export const logger = { info: log, warn: log };
const measured = (name: string, value: number, { attributes }: { attributes: Record<string, string> }): void => { sent.push({ name, value, attributes }); };
export const metrics = { count: measured, distribution: measured };
export const startInactiveSpan = () => ({ end(): void {} });

await import('../../src/telemetry.ts');
