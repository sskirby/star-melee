import '../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const patrols = readdirSync(new URL('.claude/skills/', root)).filter((name) => name.startsWith('patrol-'));
const skillOf = (patrol: string) => `.claude/skills/${patrol}/SKILL.md`;

/** The rows of the table of patrols, and the skill that each links to. */
const rows = read('patrols/README.md')
  .split('\n')
  .flatMap((line) => {
    const skill = /^\| \[.*?\]\(\.\.\/\.claude\/skills\/(.*?)\/SKILL\.md\)/.exec(line);
    return skill ? [{ patrol: skill[1], line }] : [];
  });

/** What the links of a patrol's row look for on GitHub. */
const searchesIn = (patrol: string) => {
  const { line } = rows.find((row) => row.patrol === patrol)!;
  return [...line.matchAll(/\(https:\/\/github\.com\/sskirby\/star-melee\/([^)]*)\)/g)].map((m) =>
    decodeURIComponent(m[1]).replaceAll('+', ' '),
  );
};

/** The files and folders of this repository that a text names between backticks, and the tools in its commands. Not patterns (`*`) or gaps to fill in (`<name>`), nor names without a folder. */
const pathsIn = (text: string) => {
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return [
    ...quoted.filter((name) => /^[\w.][\w.-]*\/[\w./-]*$/.test(name)),
    ...quoted.flatMap((command) => command.split(' ')).filter((word) => /^tools\/[\w./-]+$/.test(word)),
  ];
};

test('every patrol has one row in the table, and every row a patrol', () => {
  assert.deepEqual(rows.map((row) => row.patrol).sort(), patrols.sort());
});

for (const patrol of patrols) {
  const label = patrol.replace('patrol-', 'patrol: ').replaceAll('-', ' ');

  test(`${patrol}: its skill says which label its work gets`, () => {
    assert.ok(read(skillOf(patrol)).includes(`Your label is \`${label}\`.`), label);
  });

  test(`${patrol}: its row links to the pull requests and the issues with its label`, () => {
    assert.deepEqual(searchesIn(patrol), [`pulls?q=is:pr label:"${label}"`, `issues?q=is:issue label:"${label}"`]);
  });

  test(`${patrol}: only starts when it is told to`, () => {
    assert.ok(read(skillOf(patrol)).includes('\ndisable-model-invocation: true\n'));
  });
}

for (const file of ['patrols/README.md', ...patrols.map(skillOf)])
  test(`${file} names only paths that exist`, () => {
    const missing = pathsIn(read(file)).filter((path) => !existsSync(new URL(path, root)));
    assert.deepEqual(missing, []);
  });
