import '../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const patrols = readdirSync(new URL('.claude/skills/', root)).filter((name) => name.startsWith('patrol-'));
const skillOf = (patrol: string) => `.claude/skills/${patrol}/SKILL.md`;

/** The rows of the table of patrols, each by the skill that it links to. */
const rows = new Map(
  read('patrols/README.md')
    .split('\n')
    .flatMap((line) => {
      const skill = /^\| \[.*?\]\(\.\.\/\.claude\/skills\/(.*?)\/SKILL\.md\)/.exec(line);
      return skill ? [[skill[1], line] as const] : [];
    }),
);

/** The files and folders of this repository that a text names between backticks, and the tools in its commands. Not patterns (`*`) or gaps to fill in (`<name>`). */
const pathsIn = (text: string) => {
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return [
    ...quoted.filter((name) => /^[\w.][\w.-]*\/[\w./-]*$/.test(name)),
    ...quoted.flatMap((command) => command.split(' ')).filter((word) => /^tools\/[\w./-]+$/.test(word)),
  ];
};

test('every patrol has a row in the table, and every row a patrol', () => {
  assert.deepEqual([...rows.keys()].sort(), patrols.sort());
});

for (const patrol of patrols) {
  const label = patrol.replace('patrol-', 'patrol: ').replaceAll('-', ' ');

  test(`${patrol}: its row links to what has the label that its skill puts on its work`, () => {
    assert.ok(read(skillOf(patrol)).includes(`Your label is \`${label}\`.`), label);
    assert.ok(
      decodeURIComponent(rows.get(patrol)!).includes(`label:"${label.replaceAll(' ', '+')}"`),
      rows.get(patrol),
    );
  });

  test(`${patrol}: only starts when it is told to`, () => {
    assert.ok(read(skillOf(patrol)).includes('\ndisable-model-invocation: true\n'));
  });
}

for (const file of ['patrols/README.md', ...patrols.map(skillOf)])
  test(`${file} names only files that exist`, () => {
    const missing = pathsIn(read(file)).filter((path) => !existsSync(new URL(path, root)));
    assert.deepEqual(missing, []);
  });
