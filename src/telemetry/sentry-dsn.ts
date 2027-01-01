// Where Sentry takes reports, for the game (src/telemetry/telemetry.ts) and our services (services/shared/report.ts). It imports nothing.

/** Public by design: it only lets a page send events, not read them. */
export const SENTRY_DSN =
  'https://1d350dc6dd422f2d404684c8e31017c0@o4512629913550848.ingest.us.sentry.io/4512629979807744';
