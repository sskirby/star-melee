// What the code stats refuse (tools/code-stats/code-stats.ts). CI has no history to run them on: the report itself is in report.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../../../tools/code-stats/code-stats.ts', import.meta.url));

test('a number of days that is none is refused, with what to write', () => {
  const { status, stderr } = spawnSync(process.execPath, [TOOL, '--days', 'week'], { encoding: 'utf8' });
  assert.equal(status, 1);
  assert.ok(stderr.includes('--days takes a number of days, such as 7'), stderr);
});
