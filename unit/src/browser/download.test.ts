// Downloading a file that is served beside the page (src/browser/download.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import '../../support/chance.ts';
import { DownloadError, downloadJson } from '../../../src/browser/download.ts';

/** Stands in for the network: answers each request with the next of `answers` (then the last again). */
function network(t: TestContext, answers: (() => Response)[]): { asked: number; requests: unknown[][] } {
  const seen = { asked: 0, requests: [] as unknown[][] };
  t.mock.method(globalThis, 'fetch', async (...request: unknown[]) => {
    seen.requests.push(request);
    return answers[Math.min(seen.asked++, answers.length - 1)]();
  });
  // The waits between tries take no time.
  t.mock.method(globalThis, 'setTimeout', (run: () => void) => {
    queueMicrotask(run);
  });
  return seen;
}
const dropped = (): Response => {
  throw new TypeError('Failed to fetch');
};
/** The connection drops halfway through the file. */
const cutShort = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"a":'));
        c.error(new TypeError('network error'));
      },
    }),
  );
const status = (status: number) => () => new Response('', { status });
const whole = () => new Response('{"a":1}');

test('a file that does not arrive is asked for twice more', async (t) => {
  const seen = network(t, [dropped, cutShort, whole]);
  assert.deepEqual(await downloadJson('x.json'), { a: 1 });
  assert.equal(seen.asked, 3);
});

for (const [what, answer, why] of [
  ['whose connection drops', dropped, 'Failed to fetch'],
  ['whose server is in trouble', status(503), '503'],
] as const) {
  test(`a file ${what} each time is a failed download that names it`, async (t) => {
    const seen = network(t, [answer]);
    await assert.rejects(
      downloadJson('x.json'),
      (e: Error) => e instanceof DownloadError && e.message === `Could not download x.json (${why})`,
    );
    assert.equal(seen.asked, 3);
  });
}

for (const code of [408, 429, 500]) {
  test(`a server too busy to answer (${code}) is asked again`, async (t) => {
    const seen = network(t, [status(code), whole]);
    assert.deepEqual(await downloadJson('x.json'), { a: 1 });
    assert.equal(seen.asked, 2);
  });
}

for (const [what, answer, says] of [
  ['missing', status(404), 'Could not load x.json (404)'],
  ['broken', () => new Response('{'), 'x.json is not valid JSON'],
] as const) {
  test(`a file that is ${what} is not asked for again`, async (t) => {
    const seen = network(t, [answer]);
    await assert.rejects(
      downloadJson('x.json'),
      (e: Error) => !(e instanceof DownloadError) && e.message.startsWith(says),
    );
    assert.equal(seen.asked, 1);
  });
}

test("a file is never taken from the browser's cache without asking whether it is still right", async (t) => {
  const seen = network(t, [whole]);
  await downloadJson('x.json');
  assert.deepEqual(seen.requests[0], ['x.json', { cache: 'no-cache' }]);
});
