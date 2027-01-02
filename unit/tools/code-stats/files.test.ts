// Which files the code stats count, what each is for, and its lines of code (tools/code-stats/files.ts).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeFile, filesIn } from '../../../tools/code-stats/files.ts';

const folder = mkdtempSync(path.join(os.tmpdir(), 'star-stats-files-'));
after(() => rmSync(folder, { recursive: true, force: true }));

const textOf = (name: string, source: string) => codeFile(name, name, source).lines.map((l) => l.text);

test('blank lines and comments are no lines of code', () => {
  assert.deepEqual(textOf('src/a.ts', '// what it is\n\nlet a = 1; // one\n/* more\n   of it */\nlet b = 2;\n'), [
    'let a = 1;',
    'let b = 2;',
  ]);
});

test('what looks like a comment in a string is code', () => {
  assert.deepEqual(textOf('src/a.ts', "const site = 'https://example.com';\n"), [
    "const site = 'https://example.com';",
  ]);
});

test('a line keeps its number when a comment above it spans several', () => {
  assert.equal(codeFile('src/a.ts', 'src/a.ts', '/* one\n two */\nlet a = 1;\n').lines[0].number, 3);
});

const COMMENTED = {
  'services/a.sql': '-- why\nSELECT 1;\n',
  'src/a.css': '/* why */\na { top: 0 }\n',
  'src/a.html': '<!-- why\n so -->\n<p>\n',
  'tla/a.tla': '\\* why\n(* and\n so *)\nVARIABLE x\n',
  '.github/workflows/a.yml': '# why\non: push\n',
};
for (const [name, source] of Object.entries(COMMENTED))
  test(`comments don't count in ${path.extname(name)} either`, () => assert.equal(textOf(name, source).length, 1));

const PURPOSES = {
  'src/sim/fight.ts': 'implementation',
  'src/render/models/hulls/carrier.ts': '3D models',
  'src/render/textures/skygen.ts': '3D models',
  'config/game.json': 'implementation',
  'services/usage/cloudflare/worker.ts': 'implementation',
  'services/leaderboard/github-actions/check.ts': 'tooling',
  'unit/src/sim/fight.test.ts': 'tests',
  'tla/Match.tla': 'tests',
  'tools/serve.ts': 'tooling',
  'vite.config.ts': 'tooling',
};
for (const [name, purpose] of Object.entries(PURPOSES))
  test(`${name} is ${purpose}`, () => assert.equal(codeFile(name, name, '').purpose, purpose));

test('a file that has moved counts for what it is where it is now', () => {
  assert.equal(codeFile('lib/a.ts', 'src/a.ts', '').purpose, 'implementation');
});

test('generated files, saved data and the pilots of AI models are left out', () => {
  const names = [
    'src/a.ts',
    'package-lock.json',
    'schemas/a.json',
    'unit/golden/a.json',
    'pilots/arena/a.js',
    'README.md',
  ];
  for (const name of names) {
    mkdirSync(path.join(folder, path.dirname(name)), { recursive: true });
    writeFileSync(path.join(folder, name), '');
  }
  assert.deepEqual(
    filesIn(folder, (name) => name).map((f) => f.path),
    ['src/a.ts'],
  );
});

test('a file that does not parse stops it, by name', () => {
  assert.throws(() => codeFile('src/a.ts', 'src/a.ts', 'const = ;'), { message: /^src\/a\.ts doesn't parse/ });
});
