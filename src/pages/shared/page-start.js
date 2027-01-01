// What the page says of itself while the game has not started: its files did not arrive, or did not run, so nothing in them
// can report it. It is put into each page as it is (pageStart in vite.config.ts), and a browser that can't run the game has to
// run it, so it is plain, old JavaScript. Once the game has started, src/telemetry/telemetry.ts reports instead.
//
// A file that did not arrive, or a browser that can't read the code, is a line in Sentry's logs. Code that began and then
// failed is an error. Sentry's library is one of the files that may be missing, so the reports are written out by hand here.
(function (to) {
  // As telemetryOn and whoReports in src/telemetry/telemetry.ts.
  var asked = new URLSearchParams(location.search),
    live = location.hostname === to.liveHost;
  if (asked.has('notelemetry') || !(asked.has('telemetry') || (live && !navigator.webdriver))) return;
  var onLiveSite = navigator.webdriver ? 'live-check' : 'production',
    environment = live ? onLiveSite : 'dev';
  var folder = new URL(location.pathname.indexOf('/tools/') < 0 ? '.' : '..', location.href).href,
    page = location.origin + location.pathname; // (without the invite code)
  var missing = [],
    told = false,
    tellMissing = null;

  /** `item` as Sentry takes it in an envelope: its header and what it holds. */
  function send(header, item) {
    fetch(to.envelope, {
      method: 'POST',
      keepalive: true,
      body: [{}, header, item]
        .map(function (part) {
          return JSON.stringify(part);
        })
        .join('\n')
    }).catch(function () {});
  }
  function id() {
    return Array.prototype.map
      .call(crypto.getRandomValues(new Uint8Array(16)), function (n) {
        return (n + 256).toString(16).slice(1);
      })
      .join('');
  }
  function log(line, about) {
    var all = {
        user_agent: navigator.userAgent,
        page: page,
        'sentry.release': to.release,
        'sentry.environment': environment
      },
      attributes = {};
    for (var more in about) all[more] = about[more];
    for (var key in all) attributes[key] = { value: all[key], type: 'string' };
    send(
      { type: 'log', item_count: 1, content_type: 'application/vnd.sentry.items.log+json' },
      {
        version: 2,
        ingest_settings: { infer_ip: 'never', infer_user_agent: 'never' }, // (as Sentry's library does: no IP addresses)
        items: [
          {
            timestamp: Date.now() / 1000,
            trace_id: id(),
            level: 'warn',
            severity_number: 13,
            body: line,
            attributes: attributes
          }
        ]
      }
    );
  }
  function error(err, message, frame) {
    told = true;
    send(
      { type: 'event' },
      {
        event_id: id(),
        timestamp: Date.now() / 1000,
        platform: 'javascript',
        level: 'error',
        release: to.release,
        environment: environment,
        sdk: { name: 'page-start', version: '1', settings: { infer_ip: 'never' } },
        tags: { where: 'page start' },
        request: { url: page, headers: { 'User-Agent': navigator.userAgent } },
        exception: {
          values: [
            {
              type: (err && err.name) || 'Error',
              value: withoutCode(message),
              stacktrace: { frames: [frame] },
              mechanism: { type: 'onerror', handled: false }
            }
          ]
        },
        extra: { stack: withoutCode(stackOf(err)) }
      }
    );
  }
  function stackOf(err) {
    return String((err && err.stack) || '');
  }
  function withoutCode(text) {
    return String(text).replace(/([?&]join=)[^&#\s:)]*/g, '$1');
  }
  function nameOf(url) {
    return String(url).split('?')[0].split('/').pop();
  }
  /** Where in the game's own files this text (an address, a stack) points to, or nothing: scripts that a browser, its extensions or an app put into the page are not ours. */
  function placeIn(text) {
    var at = new RegExp(
      folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^\\s?:()]+\\.(?:js|tsx?))[^\\s:()]*(?::(\\d+):(\\d+))?'
    ).exec(text);
    return (
      at && {
        filename: folder + at[1],
        function: '?',
        lineno: Number(at[2]) || undefined,
        colno: Number(at[3]) || undefined,
        in_app: true
      }
    );
  }

  addEventListener(
    'error',
    function (e) {
      var from = e.target;
      // (Without its styles the game starts, but nobody can play it. Others may put styles into the page, too.)
      if (from instanceof HTMLLinkElement && from.rel === 'stylesheet' && from.href.indexOf(folder) === 0)
        log('A file of the game did not download', { files: nameOf(from.href) });
      if (window.gameReports) return;
      if (from instanceof HTMLLinkElement && from.rel === 'modulepreload') missing.push(nameOf(from.href));
      if (told) return;
      if (from instanceof HTMLScriptElement && from.type === 'module') {
        told = true;
        // (The script only says that something it needs is missing. The links to those files, which may fail after it, say what.)
        tellMissing = function () {
          tellMissing = null;
          log('A file of the game did not download', { files: missing.join(' ') || nameOf(from.src) });
        };
        setTimeout(function () {
          if (tellMissing) tellMissing();
        }, 1000);
      } else if (from === window) {
        // (The address may be the page's, as Chrome has it for what JSON.parse throws. Of code that a browser can't read, the error has no place in its stack.)
        var err = e.error,
          ran = placeIn(stackOf(err)),
          frame = placeIn(e.filename) || ran;
        if (!frame) return;
        // (A file that lacks what another wants of it is a broken release.)
        if (err instanceof SyntaxError && !ran && !/provide an export|binding name/.test(err.message)) {
          told = true;
          log("This browser can't read the game's code", { file: nameOf(e.filename), why: e.message });
        } else {
          if (frame !== ran) {
            frame.lineno = e.lineno;
            frame.colno = e.colno;
          }
          error(err, (err && err.message) || e.message, frame);
        }
      }
    },
    true
  );
  addEventListener('unhandledrejection', function (e) {
    var frame = !window.gameReports && !told && placeIn(stackOf(e.reason));
    if (frame) error(e.reason, e.reason.message, frame);
  });
  addEventListener('pagehide', function () {
    if (tellMissing) tellMissing();
  });
})(REPORT_TO);
