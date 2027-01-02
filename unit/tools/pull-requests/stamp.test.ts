import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasStamp, missing, statusFor, withStamp } from '../../../tools/pull-requests/stamp.ts';

const A = 'a'.repeat(40),
  B = 'b'.repeat(40);
const review = (body: string, author_association = 'OWNER') => ({ body, author_association });
const REVIEWS = [review('Looks nice'), review('Adversarial review: 7 findings, 4 survived.')];

const BODY = 'Fixes the flak gun.\r\n\r\nVerified: fired it.';
/** The description of a PR whose commit A was verified. */
const verified = () => withStamp(BODY, 'verify', A, 'Fired it\non two ships');

test('a stamp goes on one line above the description, which stays as it was', () => {
  const once = verified();
  assert.ok(once.startsWith(`**Verified** at ${A}: Fired it on two ships\n`), once);
  assert.ok(once.endsWith(BODY), once);
});

test('a stamp counts for its own commit and its own skill only', () => {
  const once = verified();
  assert.ok(hasStamp(once, 'verify', A));
  assert.ok(!hasStamp(once, 'verify', B));
  assert.ok(!hasStamp(once, 'review', A));
});

test('a new stamp replaces the old one', () => {
  const twice = withStamp(verified(), 'verify', B, 'Again');
  assert.ok(hasStamp(twice, 'verify', B));
  assert.ok(!hasStamp(twice, 'verify', A));
  assert.ok(twice.includes('Fixes the flak gun.'));
});

test('a stamp replaces no line that a person wrote', () => {
  const body = '**Verified** at 1280x720 and on a phone: it fits.';
  assert.ok(withStamp(body, 'verify', A, 'Played it').endsWith(body));
});

const reviewed = withStamp('', 'review', A, '4 fixed'),
  both = withStamp(reviewed, 'verify', A, 'Played it');

test('a commit is ready with both stamps and the review they speak of', () =>
  assert.deepEqual(missing(both, A, REVIEWS), []));

test('the stamps of one commit do not make the next one ready', () =>
  assert.equal(missing(both, B, REVIEWS).length, 2));

for (const [without, body, reviews, first] of [
  ['the "Verified" stamp', reviewed, REVIEWS, 'no "Verified" stamp'],
  ['the review', both, [review('Looks nice')], 'no review'],
  ['a review by the owner (anyone can post one)', both, [review('Adversarial review: fine', 'NONE')], 'no review'],
] as const)
  test(`a commit is not ready without ${without}`, () => {
    const said = missing(body, A, [...reviews]).join();
    assert.ok(said.startsWith(first), said);
  });

test('a commit without its stamps shows as waiting for them, not as failed', () => {
  const none = statusFor(missing('', A, []));
  assert.equal(none.state, 'pending');
  assert.match(none.description, /no review .*no "Reviewed" stamp.*no "Verified" stamp/);
  assert.ok(none.description.length <= 140, 'GitHub refuses a longer one');
  assert.equal(statusFor([]).state, 'success');
});

/**
 * Runs the check on a PR with this description, with a stand-in for `gh`, which first runs `trouble`: code that may use `args`, `url` and `before`,
 * how often the same was asked already. Returns whether it passed, what it posted and how many requests it made.
 */
function checkPrDespite(trouble: string, body: string, ...flags: string[]) {
  const folder = mkdtempSync(path.join(tmpdir(), 'star-stamp-')),
    asked = path.join(folder, 'posted');
  try {
    writeFileSync(
      path.join(folder, 'gh'),
      `#!${process.execPath}
const args = process.argv.slice(2), url = args.find((a) => a.startsWith('repos/'));
if (require('path').basename(process.cwd()) !== 'pull-requests') process.exit(1); // (the real one finds the repository from there)
const log = ${JSON.stringify(path.join(folder, 'requests'))}, { appendFileSync, readFileSync } = require('fs');
appendFileSync(log, url + '\\n');
const before = readFileSync(log, 'utf8').split('\\n').filter((l) => l === url).length - 1;
${trouble}
if (args.includes('POST')) require('fs').writeFileSync(${JSON.stringify(asked)}, args.join('\\n'));
else console.log(JSON.stringify(url.includes('/reviews') ? ${JSON.stringify(REVIEWS)} : { head: { sha: '${A}' }, body: ${JSON.stringify(body)}, author_association: 'OWNER' }));
`,
      { mode: 0o755 },
    );
    const { status } = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../../../tools/pull-requests/stamp.ts', import.meta.url)), 'check', '7', ...flags],
      {
        cwd: folder,
        env: { ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, STAMP_RETRY_MS: '1' },
      },
    );
    let posted: string[] = [];
    try {
      posted = readFileSync(asked, 'utf8').split('\n');
    } catch {
      /* nothing was */
    }
    const requests = readFileSync(path.join(folder, 'requests'), 'utf8').trim().split('\n').length;
    return { passed: status === 0, posted, requests };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
/** The same with a GitHub that has no trouble. */
function checkPr(body: string, ...flags: string[]) {
  const { passed, posted } = checkPrDespite('', body, ...flags);
  return { passed, posted };
}
const stamped = withStamp(withStamp('', 'review', A, '4 fixed'), 'verify', A, 'Played it');

for (const [what, body, state] of [
  ['lacks its stamps', '', 'pending'],
  ['has them', stamped, 'success'],
]) {
  test(`check --report passes, and sets the check to ${state} on a commit that ${what}`, () => {
    const { passed, posted } = checkPr(body, '--report');
    assert.ok(passed);
    for (const arg of [`repos/{owner}/{repo}/statuses/${A}`, 'context=Reviewed and verified', `state=${state}`])
      assert.ok(posted.includes(arg), `${arg} in ${posted}`);
  });
}

test('check without --report fails on a commit that lacks its stamps, and posts nothing', () =>
  assert.deepEqual(checkPr(''), { passed: false, posted: [] }));

test('check without --report passes on a commit that has its stamps, and posts nothing', () =>
  assert.deepEqual(checkPr(stamped), { passed: true, posted: [] }));

/** What `gh` does with an error of GitHub's that comes without a word. */
const WORDLESS = `{ console.error('unexpected end of JSON input'); process.exit(1); }`;

for (const [what, trouble] of [
  ['fails without a word', `if (!before) ${WORDLESS}`],
  ['was asked too much at once', `if (!before) { console.error('gh: Slow down (HTTP 429)'); process.exit(1); }`],
  ['gives an empty answer', `if (!before && !args.includes('POST')) process.exit(0);`],
  ['breaks off halfway', `if (!before && !args.includes('POST')) { console.log('[{"body": "Adv'); process.exit(0); }`],
])
  test(`check --report asks again when GitHub ${what}`, () => {
    const { passed, posted } = checkPrDespite(trouble, stamped, '--report');
    assert.ok(passed);
    assert.ok(posted.includes('state=success'), String(posted));
  });

test('check --report fails, and posts nothing, when GitHub goes on giving no answer', () =>
  assert.deepEqual(checkPrDespite(`if (url.includes('/reviews')) ${WORDLESS}`, stamped, '--report'), {
    passed: false,
    posted: [],
    requests: 1 + 4,
  }));

test('check --report does not ask again for what GitHub refused', () => {
  const refused = `{ console.error('gh: Not Found (HTTP 404)'); process.exit(1); }`;
  assert.deepEqual(checkPrDespite(refused, stamped, '--report'), { passed: false, posted: [], requests: 1 });
});
