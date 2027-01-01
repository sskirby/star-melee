// The parts of Sentry's library that the game uses (src/telemetry/telemetry.ts). Loading the
// library by its own name would bring all of it, session recording and a feedback form included: 2.5 times the download.

export {
  addBreadcrumb,
  browserTracingIntegration,
  captureException,
  getGlobalScope,
  init,
  logger,
  makeFetchTransport,
  metrics,
  setTags,
  startInactiveSpan,
} from '@sentry/browser';
