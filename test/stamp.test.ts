import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasStamp, missing, statusFor, withStamp } from '../tools/stamp.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const review = (body: string, author_association = 'OWNER') => ({ body, author_association });
const REVIEWS = [review('Looks nice'), review('Adversarial review: 7 findings, 4 survived.')];

test('a stamp counts for its own commit only, and a new one replaces it', () => {
  const body = 'Fixes the flak gun.\r\n\r\nVerified: fired it.';
  const once = withStamp(body, 'verify', A, 'Fired it\non two ships');
  assert.ok(hasStamp(once, 'verify', A));
  assert.ok(once.startsWith(`**Verified** at ${A}: Fired it on two ships\n`), 'on one line');
  assert.ok(!hasStamp(once, 'verify', B));
  assert.ok(!hasStamp(once, 'review', A));
  assert.ok(once.endsWith(body), 'the rest of the description stays as it was');
  const twice = withStamp(once, 'verify', B, 'Again');
  assert.ok(hasStamp(twice, 'verify', B));
  assert.ok(!hasStamp(twice, 'verify', A));
  assert.ok(twice.includes('Fixes the flak gun.'));
});

test('a stamp replaces no line that a person wrote', () => {
  const body = '**Verified** at 1280x720 and on a phone: it fits.';
  assert.ok(withStamp(body, 'verify', A, 'Played it').endsWith(body));
});

test('a commit is ready with both stamps and the review they speak of', () => {
  const reviewed = withStamp('', 'review', A, '4 fixed'), both = withStamp(reviewed, 'verify', A, 'Played it');
  assert.deepEqual(missing(both, A, REVIEWS), []);
  assert.equal(missing(both, B, REVIEWS).length, 2);
  assert.match(missing(reviewed, A, REVIEWS).join(), /^no "Verified" stamp/);
  assert.match(missing(both, A, [review('Looks nice')]).join(), /^no review/);
  assert.match(missing(both, A, [review('Adversarial review: fine', 'NONE')]).join(), /^no review/, 'anyone can post a review');
});

test('a commit without its stamps shows as waiting for them, not as failed', () => {
  const none = statusFor(missing('', A, []));
  assert.equal(none.state, 'pending');
  assert.match(none.description, /no review .*no "Reviewed" stamp.*no "Verified" stamp/);
  assert.ok(none.description.length <= 140, 'GitHub refuses a longer one');
  assert.equal(statusFor([]).state, 'success');
});

test('check --report sets the check on the commit and passes either way; without it, a commit that lacks its stamps fails', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'kirby-stamp-'));
  /** Runs the check on a PR with this description, with a stand-in for `gh`. Returns whether it passed, and what it posted. */
  const run = (body: string, ...flags: string[]) => {
    const asked = path.join(folder, 'posted');
    rmSync(asked, { force: true });
    writeFileSync(path.join(folder, 'gh'), `#!${process.execPath}
const args = process.argv.slice(2), url = args.find((a) => a.startsWith('repos/'));
if (require('path').basename(process.cwd()) !== 'tools') process.exit(1); // (the real one finds the repository from there)
if (args.includes('POST')) require('fs').writeFileSync(${JSON.stringify(asked)}, args.join('\\n'));
else console.log(JSON.stringify(url.includes('/reviews') ? ${JSON.stringify(REVIEWS)} : { head: { sha: '${A}' }, body: ${JSON.stringify(body)}, author_association: 'OWNER' }));
`, { mode: 0o755 });
    const { status } = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/stamp.ts', import.meta.url)), 'check', '7', ...flags], { cwd: folder, env: { ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}` } });
    let posted: string[] = [];
    try { posted = readFileSync(asked, 'utf8').split('\n'); } catch { /* nothing was */ }
    return { passed: status === 0, posted };
  };
  try {
    const stamped = withStamp(withStamp('', 'review', A, '4 fixed'), 'verify', A, 'Played it');
    for (const [body, state] of [['', 'pending'], [stamped, 'success']]) {
      const { passed, posted } = run(body, '--report');
      assert.ok(passed);
      for (const arg of [`repos/{owner}/{repo}/statuses/${A}`, 'context=Reviewed and verified', `state=${state}`]) assert.ok(posted.includes(arg), `${arg} in ${posted}`);
    }
    assert.deepEqual(run(''), { passed: false, posted: [] });
    assert.deepEqual(run(stamped), { passed: true, posted: [] });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
