// A small TypeScript project on the disk, for tests of the tools that ask TypeScript about one.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

/** The folder of a project with these files. It goes when the tests of the file are done. */
export function projectWith(files: Record<string, string>): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'star-melee-project-'));
  after(() => rmSync(folder, { recursive: true, force: true }));
  const settings = { compilerOptions: { strict: true, noEmit: true, allowImportingTsExtensions: true, types: [] } };
  for (const [name, text] of Object.entries({ 'tsconfig.json': JSON.stringify(settings), ...files })) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  return folder;
}
