// Keeps the tests off the network (not a test file itself): `fetch` refuses all but this computer, so that no test can send a report to the real
// Sentry, or ask the live leaderboard anything. A test whose code should have an answer puts a stand-in in place of `fetch` (unit/services/fakes/sentry.ts).
// unit/support/chance.ts brings this along. Programs that a test starts are not held back.

const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

const realFetch = globalThis.fetch;
globalThis.fetch = async (request, init) => {
  const { protocol, hostname, origin } = new URL(request instanceof Request ? request.url : request);
  if (protocol.startsWith('http') && !THIS_COMPUTER.includes(hostname))
    throw new TypeError(`A test may not reach ${origin}: give it a stand-in for fetch`);
  return realFetch(request, init);
};
