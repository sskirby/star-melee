// Two commits measured side by side (tools/code-stats/compared.ts), in a repository made for it.
import '../../support/no-network.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compared } from '../../../tools/code-stats/compared.ts';
import type { Snapshot } from '../../../tools/code-stats/snapshot.ts';
import { AS_NOBODY, gitIn } from '../../support/git.ts';

const repo = mkdtempSync(path.join(os.tmpdir(), 'star-stats-'));
after(() => rmSync(repo, { recursive: true, force: true }));

function write(file: string, source: string): void {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), source);
}
function commitOn(day: string): void {
  gitIn(repo, 'add', '-A');
  execFileSync('git', [...AS_NOBODY, 'commit', '-qm', 'x'], {
    cwd: repo,
    env: { ...process.env, GIT_COMMITTER_DATE: `${day}T12:00:00Z` },
  });
}

// A hull in one line, from before there was a formatter, which moves among the 3D models later. And once more, after that.
gitIn(repo, 'init', '-q', '-b', 'main');
write('src/hulls/scrapper.ts', 'function scrapper() { plate(); wing(); engine(); cockpit(); antenna(); }\n');
write('src/page.js', 'function go(all) { for (const a of all) if (a) a(); }\n');
write('biome.json', '{ "root": true }\n');
commitOn('2026-12-20');
gitIn(repo, 'tag', 'early');
write('src/fight.ts', 'fight();\n');
commitOn('2026-12-24');
gitIn(repo, 'tag', 'middle');
mkdirSync(path.join(repo, 'src/render/models'), { recursive: true });
gitIn(repo, 'mv', 'src/hulls/scrapper.ts', 'src/render/models/scrapper.ts');
commitOn('2026-12-28');

const modelLines = ({ files }: Snapshot) => files.find((f) => f.purpose === '3D models')?.lines.length;

test('the earlier commit is the last one from so many days before', () => {
  assert.equal(compared(repo, 'HEAD', 3).before.day, '2026-12-24');
});

test('a model that has moved since counts among the 3D models in the earlier commit, laid out as today', () => {
  assert.equal(modelLines(compared(repo, 'HEAD', 7).before), 7);
});

test('so it does in the later one, if that is not the newest either', () => {
  assert.equal(modelLines(compared(repo, 'middle', 3).now), 7);
});

test('and in the earlier one of two that are both from before the move', () => {
  assert.equal(modelLines(compared(repo, 'middle', 3).before), 7);
});

test("the repository's own settings for Biome count as tooling", () => {
  const { files } = compared(repo, 'HEAD', 3).now;
  assert.equal(files.find((f) => f.path === 'biome.json')?.purpose, 'tooling');
});

test('JavaScript has its complexity counted too', () => {
  const { complexity } = compared(repo, 'HEAD', 3).now;
  assert.deepEqual(
    complexity.map((c) => [c.file.path, c.points]),
    [['src/page.js', 3]],
  );
});

test('with no commit from that long ago, it says what to do', () => {
  assert.throws(() => compared(repo, 'early', 3), { message: /try fewer --days, or git fetch --unshallow$/ });
});

test('a commit that is not there is named', () => {
  assert.throws(() => compared(repo, 'nosuch', 3), { message: /^No commit is called nosuch here/ });
});
