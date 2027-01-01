// What the page reports by itself while none of the game's code runs (src/pages/shared/page-start.js), in an imitation of a page.
// That it is in the built pages: unit/vite.config.test.ts. In a browser: e2e/telemetry/telemetry.spec.ts.
import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCRIPT = readFileSync(new URL('../../../../src/pages/shared/page-start.js', import.meta.url), 'utf8');
const TO = { envelope: 'https://sentry.example/envelope', release: 'abc123', liveHost: 'live.example' };
const LIVE = 'https://live.example/star-melee/',
  GAME = `${LIVE}assets/index-1.js`;

test("the script has no comma after the last argument of a call, which old browsers can't read", () =>
  assert.deepEqual(SCRIPT.match(/.*,\s*\)/g), null));

class Element {
  constructor(fields: object) {
    Object.assign(this, fields);
  }
}
class HTMLScriptElement extends Element {}
class HTMLLinkElement extends Element {}

/** A page that has just opened. `fails`: something on it goes wrong. `sent`: what it reported, as the header and the content of each. */
function opened(at = LIVE, { webdriver = false } = {}) {
  const sent: [{ type: string }, Record<string, any>][] = [],
    timers: (() => void)[] = [];
  const hears: Record<string, (e?: object) => void> = {};
  const location = new URL(at);
  const page: Record<string, unknown> = {
    location,
    URL,
    URLSearchParams,
    crypto,
    HTMLScriptElement,
    HTMLLinkElement,
    REPORT_TO: TO,
    navigator: { webdriver, userAgent: 'Old Browser 9' },
    setTimeout: (job: () => void) => timers.push(job),
    addEventListener: (type: string, on: (e?: object) => void) => {
      hears[type] = on;
    },
    fetch: (_: string, { body }: { body: string }) => {
      sent.push(
        body
          .split('\n')
          .slice(1)
          .map((l) => JSON.parse(l)) as never,
      );
      return Promise.resolve();
    },
  };
  page.window = page;
  vm.createContext(page);
  page.window = vm.runInContext('globalThis', page);
  vm.runInContext(SCRIPT, page);
  const SyntaxErrorThere = vm.runInContext('SyntaxError', page) as typeof SyntaxError;
  const wait = () => {
    for (const job of timers.splice(0)) job();
  };
  const fails = (e: object) => {
    hears.error?.(e);
  };
  return {
    page,
    sent,
    fails,
    wait,
    leaves: () => hears.pagehide(),
    rejects: (reason: Error) => hears.unhandledrejection({ reason }),
    throws: (error: Error, filename = GAME) =>
      fails({ target: page.window, error, message: `Uncaught ${error.message}`, filename, lineno: 3, colno: 7 }),
    /** `stack`: where the code was, if any of it ran. */
    syntaxError: (words = 'Unexpected token', stack = '', filename = GAME) =>
      fails({
        target: page.window,
        error: Object.assign(new SyntaxErrorThere(words), { stack: `SyntaxError: ${words}\n${stack}` }),
        message: `SyntaxError: ${words}`,
        filename,
        lineno: 1,
        colno: 1,
      }),
    noScript: () => fails({ target: new HTMLScriptElement({ type: 'module', src: GAME }) }),
    noLink: (rel: string, file: string) =>
      fails({ target: new HTMLLinkElement({ rel, href: `${LIVE}assets/${file}` }) }),
  };
}

/** What kind of thing each report is to Sentry. */
const kinds = (p: ReturnType<typeof opened>) => p.sent.map(([{ type }]) => type);
/** The error that the first report is of. */
const firstError = (p: ReturnType<typeof opened>) => p.sent[0][1].exception.values[0];
/** An error with this as its stack. */
const withStack = (message: string, stack: string) => Object.assign(new Error(message), { stack });

test('code that begins and then fails is an error, with where, the release and the browser', () => {
  const p = opened();
  p.throws(new TypeError('no such thing'));
  const [[{ type }, e]] = p.sent,
    { value, type: name, stacktrace } = firstError(p);
  assert.deepEqual(
    [type, name, value, e.release, e.environment],
    ['event', 'TypeError', 'no such thing', 'abc123', 'production'],
  );
  assert.deepEqual([stacktrace.frames[0].filename, stacktrace.frames[0].lineno], [GAME, 3]);
  assert.equal(e.request.headers['User-Agent'], 'Old Browser 9');
});

test("a browser that can't read the code is logged, and no error", () => {
  const p = opened();
  p.syntaxError();
  const [
    [
      { type },
      {
        items: [log],
      },
    ],
  ] = p.sent;
  assert.deepEqual(
    [type, log.body, log.attributes.user_agent.value],
    ['log', "This browser can't read the game's code", 'Old Browser 9'],
  );
});

test('code that runs and then throws a SyntaxError, as JSON.parse does, is an error', () => {
  const p = opened();
  p.syntaxError('Unexpected end of JSON input', `    at JSON.parse (<anonymous>)\n    at ${GAME}:3:7`, LIVE); // (Chrome gives the page's address)
  assert.equal(kinds(p)[0], 'event');
  assert.equal(firstError(p).stacktrace.frames[0].lineno, 3);
});

for (const words of [
  "The requested module './a.js' does not provide an export named 'b'",
  "Importing binding name 'b' is not found.",
]) {
  test(`a release whose files don't fit together is an error (${words})`, () => {
    const p = opened();
    p.syntaxError(words);
    assert.equal(kinds(p)[0], 'event');
  });
}

test('what fails before the game reports, without anybody waiting for it, is an error', () => {
  const p = opened();
  p.rejects(withStack('no zoom', `Error: no zoom\n    at boot (${GAME}:12:34)`));
  const {
    value,
    stacktrace: {
      frames: [frame],
    },
  } = firstError(p);
  assert.deepEqual([value, frame.filename, frame.lineno, frame.colno], ['no zoom', GAME, 12, 34]);
});

/** The names in the only line that it logged of files. */
const missing = (p: ReturnType<typeof opened>) =>
  p.sent.map(([, l]) => [l.items[0].body, l.items[0].attributes.files.value]);

test('a file that does not download is logged by its name', () => {
  const p = opened();
  p.noLink('modulepreload', 'three-2.js?x');
  assert.equal(p.sent.length, 0); // (the game may load it yet)
  p.noScript();
  p.wait();
  assert.deepEqual(missing(p), [['A file of the game did not download', 'three-2.js']]);
});

test('that name may come after the script has failed for want of it', () => {
  const p = opened();
  p.noScript();
  p.noLink('modulepreload', 'three-2.js');
  p.wait();
  assert.deepEqual(missing(p), [['A file of the game did not download', 'three-2.js']]);
});

test('a script whose own file does not download is logged by its name', () => {
  const p = opened();
  p.noScript();
  p.wait();
  assert.equal(missing(p)[0][1], 'index-1.js');
});

test('a player who leaves at once has it logged all the same, once', () => {
  const p = opened();
  p.noScript();
  p.leaves();
  p.wait();
  assert.equal(p.sent.length, 1);
});

test('missing styles are logged, also if the game has started', () => {
  const p = opened();
  p.page.gameReports = true;
  p.noLink('stylesheet', 'element-1.css');
  assert.deepEqual(missing(p), [['A file of the game did not download', 'element-1.css']]);
});

test('missing styles do not keep what else goes wrong from being reported', () => {
  const p = opened();
  p.noLink('stylesheet', 'element-1.css');
  p.throws(new Error('one'));
  assert.deepEqual(kinds(p), ['log', 'event']);
});

test("styles that others put into the page are not the game's", () => {
  const p = opened();
  p.fails({ target: new HTMLLinkElement({ rel: 'stylesheet', href: 'chrome-extension://abc/content.css' }) });
  assert.deepEqual(p.sent, []);
});

test("Sentry is told to work out no address of the player's", () => {
  const p = opened(),
    q = opened();
  p.throws(new Error('one'));
  q.syntaxError();
  assert.equal(p.sent[0][1].sdk.settings.infer_ip, 'never');
  assert.equal(q.sent[0][1].ingest_settings.infer_ip, 'never');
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

for (const [whose, file] of [
  ['a browser extension', 'chrome-extension://abc/inject.js'],
  ['a script put into the page', `${LIVE}?join=QWXYZ`],
  ['a script of no name', ''],
]) {
  test(`an error of ${whose} is not the game's`, () => {
    const p = opened(`${LIVE}?join=QWXYZ`);
    p.throws(new Error('theirs'), file);
    p.rejects(withStack('theirs', `Error: theirs\n    at ${file}:1:2`));
    assert.deepEqual(p.sent, []);
  });
}

test("the pages in tools/ use the game's files too", () => {
  const p = opened(`${LIVE}tools/model-gallery.html`);
  p.throws(new Error('one'));
  assert.equal(p.sent.length, 1);
});

test("an invite's room code stays out of the report", () => {
  const p = opened(`${LIVE}?join=QWXYZ`);
  p.throws(withStack(`failed at ${LIVE}?join=QWXYZ`, `Error\n    at ${GAME}:1:2\n    at ${LIVE}?join=QWXYZ:5:6`));
  assert.equal(p.sent.length, 1);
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
    assert.deepEqual(
      p.sent.map(([, e]) => e.environment),
      environment ? [environment] : [],
    );
  });
}
