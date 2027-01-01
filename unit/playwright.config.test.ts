import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

/** The address the UI tests open and the server they start, as a new process with this environment sees them. */
function settings(port?: string) {
  const env = { ...process.env, E2E_PORT: port ?? '' };
  const script =
    "import c from './playwright.config.ts'; console.log(JSON.stringify([c.use.baseURL, c.webServer.url, c.webServer.command]))";
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('..', import.meta.url),
    env,
    encoding: 'utf8',
  });
  return JSON.parse(out) as string[];
}

test('E2E_PORT gives each checkout its own server for the UI tests', () => {
  assert.deepEqual(settings('8791'), [
    'http://localhost:8791/',
    'http://localhost:8791/',
    'node tools/serve.ts --built 8791',
  ]);
  assert.deepEqual(settings(), [
    'http://localhost:8790/',
    'http://localhost:8790/',
    'node tools/serve.ts --built 8790',
  ]);
});
