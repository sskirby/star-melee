// TypeScript's language server, asked from a script (tools/patrols/language-server.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startLanguageServer } from '../../../tools/patrols/language-server.ts';
import { projectWith } from './project.ts';

test('whoever waits for a server that stops is told', async () => {
  const server = await startLanguageServer(projectWith({ 'a.ts': 'const go = 1;\n' }));
  const answer = server.rename('a.ts', { line: 0, character: 6 }, 'depart');
  server.stop();
  await assert.rejects(answer, /language server stopped/);
});

test('a server that has stopped is not waited for', async () => {
  const server = await startLanguageServer(projectWith({ 'a.ts': 'const go = 1;\n' }));
  server.stop();
  await assert.rejects(server.rename('a.ts', { line: 0, character: 6 }, 'depart'));
  await assert.rejects(server.rename('a.ts', { line: 0, character: 6 }, 'depart'), /language server stopped/);
});

test('what the server answers with an error is an error here', async () => {
  const server = await startLanguageServer(projectWith({ 'a.ts': 'const go = 1;\n' }));
  await assert.rejects(server.rename('missing.ts', { line: 0, character: 0 }, 'depart'), /^Error: TypeScript: /);
  server.stop();
});
