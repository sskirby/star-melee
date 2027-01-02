// That the /verify skill's example finds the kit (tools/pictures/verify-kit.ts). The kit itself needs a browser: e2e/support/verify-kit.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);

test("the skill's example imports the kit from where it is", () => {
  const skill = readFileSync(new URL('.claude/skills/verify/SKILL.md', root), 'utf8'),
    from = /import \{ openKit \} from '(.*)';/.exec(skill)![1];
  assert.ok(existsSync(new URL(from, new URL('.verify/', root))), from);
});
