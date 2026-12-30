// What the page says of itself while the game has not started: its files did not arrive, or did not run, so nothing in them
// can report it. It is put into each page as it is (pageStart in vite.config.ts), and a browser that can't run the game has to
// run it, so it is plain, old JavaScript. Once the game has started, src/telemetry.ts reports instead.
//
// A file that did not arrive, or a browser that can't read the code, is a line in Sentry's logs. Code that began and then
// failed is an error. Sentry's library is one of the files that may be missing, so the reports are written out by hand here.
(function (to) {
  // As telemetryOn and whoReports in src/telemetry.ts.
  var asked = new URLSearchParams(location.search), live = location.hostname === to.liveHost;
  if (asked.has('notelemetry') || !(asked.has('telemetry') || (live && !navigator.webdriver))) return;
  var environment = !live ? 'dev' : navigator.webdriver ? 'live-check' : 'production';
  var folder = new URL(location.pathname.indexOf('/tools/') < 0 ? '.' : '..', location.href).href, page = location.origin + location.pathname; // (without the invite code)
  var missing = [], told = false;

  /** `item` as Sentry takes it in an envelope: its header and what it holds. */
  function send(header, item) {
    told = true;
    fetch(to.envelope, { method: 'POST', keepalive: true, body: [{}, header, item].map(function (part) { return JSON.stringify(part); }).join('\n') }).catch(function () {});
  }
  function id() {
    return Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), function (n) { return (n + 256).toString(16).slice(1); }).join('');
  }
  function log(line, about) {
    var all = { user_agent: navigator.userAgent, page: page, 'sentry.release': to.release, 'sentry.environment': environment }, attributes = {};
    for (var more in about) all[more] = about[more];
    for (var key in all) attributes[key] = { value: all[key], type: 'string' };
    send({ type: 'log', item_count: 1, content_type: 'application/vnd.sentry.items.log+json' }, {
      items: [{ timestamp: Date.now() / 1000, trace_id: id(), level: 'warn', severity_number: 13, body: line, attributes: attributes }],
    });
  }
  function error(e) {
    var err = e.error, frame = { filename: e.filename, function: '?', lineno: e.lineno, colno: e.colno, in_app: true };
    send({ type: 'event' }, {
      event_id: id(), timestamp: Date.now() / 1000, platform: 'javascript', level: 'error', release: to.release, environment: environment,
      tags: { where: 'page start' }, request: { url: page, headers: { 'User-Agent': navigator.userAgent } },
      exception: { values: [{ type: (err && err.name) || 'Error', value: String((err && err.message) || e.message), stacktrace: { frames: [frame] }, mechanism: { type: 'onerror', handled: false } }] },
      extra: { stack: String((err && err.stack) || '') },
    });
  }
  function nameOf(url) { return String(url).split('?')[0].split('/').pop(); }

  addEventListener('error', function (e) {
    if (window.gameReports || told) return;
    var from = e.target;
    if (from instanceof HTMLLinkElement && from.rel === 'modulepreload') missing.push(nameOf(from.href));
    else if (from instanceof HTMLScriptElement && from.type === 'module') {
      told = true;
      // (The script only says that something it needs is missing. The links to those files, which may fail after it, say what.)
      setTimeout(function () { log('A file of the game did not download', { files: missing.join(' ') || nameOf(from.src) }); }, 1000);
    } else if (from === window && e.filename.indexOf(folder) === 0) { // (not a browser extension's)
      if (e.error instanceof SyntaxError) log('This browser can\'t read the game\'s code', { file: nameOf(e.filename), why: e.message });
      else error(e);
    }
  }, true);
})(REPORT_TO);
