// The parts of Sentry's library that the game uses (src/telemetry.ts loads them once the menu is up). Loading the
// library by its own name would bring all of it, session recording and a feedback form included: 2.5 times the download.

export { browserTracingIntegration, captureException, getGlobalScope, init, logger, metrics, setTags, startInactiveSpan } from '@sentry/browser';
