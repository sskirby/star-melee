// What the code stats say of a wrong option (tools/code-stats/code-stats.ts). What they print: report.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../../../tools/code-stats/code-stats.ts', import.meta.url));

test('a number of days that is none is refused in one line, with what to write', () => {
  const { status, stderr } = spawnSync(process.execPath, [TOOL, '--days', 'week'], { encoding: 'utf8' });
  assert.equal(status, 1);
  assert.equal(stderr.trim(), '--days takes a number of days, such as 7');
});
