// What the page reports by itself while none of the game's code runs (src/page-start.js), in an imitation of a page.
// That it is in the built pages: test/vite-config.test.ts. In a browser: e2e/telemetry.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCRIPT = readFileSync(new URL('../src/page-start.js', import.meta.url), 'utf8');
const TO = { envelope: 'https://sentry.example/envelope', release: 'abc123', liveHost: 'live.example' };
const LIVE = 'https://live.example/star-melee/', GAME = `${LIVE}assets/index-1.js`;

class Element { constructor(fields: object) { Object.assign(this, fields); } }
class HTMLScriptElement extends Element {}
class HTMLLinkElement extends Element {}

/** A page that has just opened. `fails`: something on it goes wrong. `sent`: what it reported, as the header and the content of each. */
function opened(at = LIVE, { webdriver = false } = {}) {
  const sent: [{ type: string }, Record<string, any>][] = [], timers: (() => void)[] = [];
  let hears!: (e: object) => void;
  const location = new URL(at);
  const page: Record<string, unknown> = {
    location, URL, URLSearchParams, crypto, HTMLScriptElement, HTMLLinkElement, REPORT_TO: TO,
    navigator: { webdriver, userAgent: 'Old Browser 9' },
    setTimeout: (job: () => void) => timers.push(job),
    addEventListener: (_: string, on: typeof hears) => { hears = on; },
    fetch: (_: string, { body }: { body: string }) => { sent.push(body.split('\n').slice(1).map((l) => JSON.parse(l)) as never); return Promise.resolve(); },
  };
  page.window = page;
  vm.createContext(page);
  page.window = vm.runInContext('globalThis', page);
  vm.runInContext(SCRIPT, page);
  const SyntaxErrorThere = vm.runInContext('SyntaxError', page) as typeof SyntaxError;
  const fails = (e: object) => { hears?.(e); for (const job of timers.splice(0)) job(); };
  return {
    page, sent, fails,
    throws: (error: Error, filename = GAME) => fails({ target: page.window, error, message: `Uncaught ${error.message}`, filename, lineno: 3, colno: 7 }),
    cantRead: () => fails({ target: page.window, error: new SyntaxErrorThere('Unexpected token'), message: 'SyntaxError: Unexpected token', filename: GAME, lineno: 1, colno: 1 }),
    script: () => fails({ target: new HTMLScriptElement({ type: 'module', src: GAME }) }),
  };
}

test('code that begins and then fails is an error, with where, the release and the browser', () => {
  const p = opened();
  p.throws(new TypeError('no such thing'));
  const [[{ type }, e]] = p.sent, [{ value, type: name, stacktrace }] = e.exception.values;
  assert.deepEqual([type, name, value, e.release, e.environment], ['event', 'TypeError', 'no such thing', 'abc123', 'production']);
  assert.deepEqual([stacktrace.frames[0].filename, stacktrace.frames[0].lineno], [GAME, 3]);
  assert.equal(e.request.headers['User-Agent'], 'Old Browser 9');
});

test('a browser that can\'t read the code is logged, and no error', () => {
  const p = opened();
  p.cantRead();
  const [[{ type }, { items: [log] }]] = p.sent;
  assert.deepEqual([type, log.body, log.attributes.user_agent.value], ['log', 'This browser can\'t read the game\'s code', 'Old Browser 9']);
});

test('a file that does not download is logged by its name', () => {
  const p = opened();
  p.fails({ target: new HTMLLinkElement({ rel: 'modulepreload', href: `${LIVE}assets/three-2.js?x` }) });
  assert.equal(p.sent.length, 0); // (the game may load it yet)
  p.script();
  assert.deepEqual(p.sent.map(([{ type }, l]) => [type, l.items[0].body, l.items[0].attributes.files.value]), [['log', 'A file of the game did not download', 'three-2.js']]);
});

test('a script whose own file does not download is logged by its name', () => {
  const p = opened();
  p.script();
  assert.equal(p.sent[0][1].items[0].attributes.files.value, 'index-1.js');
});

test('one page start is reported once', () => {
  const p = opened();
  p.throws(new Error('one'));
  p.throws(new Error('two'));
  assert.equal(p.sent.length, 1);
});

test('once the game reports its errors, the page does not', () => {
  const p = opened();
  p.page.gameReports = true;
  p.throws(new Error('one'));
  assert.deepEqual(p.sent, []);
});

test('an error of a browser extension is not the game\'s', () => {
  const p = opened();
  p.throws(new Error('theirs'), 'chrome-extension://abc/inject.js');
  assert.deepEqual(p.sent, []);
});

test('the pages in tools/ use the game\'s files too', () => {
  const p = opened(`${LIVE}tools/ship-gallery.html`);
  p.throws(new Error('one'));
  assert.equal(p.sent.length, 1);
});

test('an invite\'s room code stays out of the report', () => {
  const p = opened(`${LIVE}?join=QWXYZ`);
  p.throws(new Error('one'));
  assert.ok(!JSON.stringify(p.sent).includes('QWXYZ'));
});

const REPORTS: [string, string, boolean, string | null][] = [
  ['the live site', LIVE, false, 'production'],
  ['a test browser on the live site', LIVE, true, null],
  ['a test browser on the live site with ?telemetry', `${LIVE}?telemetry`, true, 'live-check'],
  ['another address', 'http://localhost:8000/', false, null],
  ['another address with ?telemetry', 'http://localhost:8000/?telemetry', false, 'dev'],
  ['?notelemetry', `${LIVE}?notelemetry`, false, null],
];
for (const [where, at, webdriver, environment] of REPORTS) {
  test(`${where}: ${environment ? `reported as ${environment}` : 'nothing is reported'}`, () => {
    const p = opened(at, { webdriver });
    p.throws(new Error('one'), new URL('assets/index-1.js', at).href);
    assert.deepEqual(p.sent.map(([, e]) => e.environment), environment ? [environment] : []);
  });
}
