// The tables that the tool prints, in Markdown.

import { SWEEP } from './changes.ts';
import type { Compared } from './compared.ts';
import { COPY_LINES } from './copies.ts';
import type { CodeFile, Purpose } from './files.ts';
import { COMPLEX, type Snapshot } from './snapshot.ts';
import type { Unit, UnitKind } from './units.ts';

/** How many lines each list of outliers has. */
const LISTED = 10,
  LISTED_OF_THE_REST = 3;
/** The limits of tools/lint and biome.json. */
const LONG_FUNCTION = 60,
  LONG_FILE = 1500;

export const report = (m: Compared): string =>
  [
    `# Code at ${m.now.commit} (${m.now.day}), against ${m.before.commit} (${m.before.day})`,
    section('Lines of code', linesByLanguage(m.now.files)),
    section('Sizes', sizes(m.now)),
    section('Largest files, by lines of code', largestFiles(m.now.files)),
    section('Largest functions', largest(m.now, 'function')),
    section('Largest functions of the 3D models', largestModels(m.now)),
    section('Largest classes', largest(m.now, 'class')),
    section('Largest interfaces', largest(m.now, 'interface')),
    section('Functions with the most arguments', mostArguments(m.now)),
    section('Hardest functions to follow', hardest(m.now)),
    section('Trend', trend(m)),
    section('Areas of src/, without the 3D models', areas(m)),
    section('Hot spots: complex, and changed often', hotSpots(m)),
    section('Files that import the most others', importers(m.now)),
  ].join('\n\n');

const section = (title: string, body: string): string => `## ${title}\n\n${body}`;

// ---- Sizes ----

const PURPOSES: Purpose[] = ['implementation', '3D models', 'tests', 'tooling'];

function linesByLanguage(files: CodeFile[]): string {
  const languages = [...Map.groupBy(files, (f) => f.language)]
    .map(([language, those]) => ({ language, lines: PURPOSES.map((p) => linesIn(those, p)) }))
    .toSorted((a, b) => sum(b.lines) - sum(a.lines));
  const totals = PURPOSES.map((p) => linesIn(files, p));
  return table(
    ['Language', 'Implementation', '3D models', 'Tests', 'Infrastructure and tooling'],
    [...languages.map(({ language, lines }) => [language, ...lines.map(count)]), ['**Total**', ...totals.map(count)]],
  );
}

function sizes(s: Snapshot): string {
  const functions = unitsFor(s, 'implementation', 'function');
  const rows: [string, number[]][] = [
    ['Lines of a function or method with a name', linesOf(functions)],
    ['Lines of a class', linesOf(unitsFor(s, 'implementation', 'class'))],
    ['Lines of an interface', linesOf(unitsFor(s, 'implementation', 'interface'))],
    ['Arguments of a function', functions.map((f) => f.args)],
    ['Lines of a function of the 3D models', linesOf(unitsFor(s, '3D models', 'function'))],
  ];
  return table(
    ['In the implementation', 'Count', 'Average', 'Median', '90% have at most', 'Largest'],
    rows.map(([what, sizes]) => [
      what,
      count(sizes.length),
      mean(sizes).toFixed(1),
      ...[0.5, 0.9, 1].map((share) => count(quantile(sizes, share))),
    ]),
  );
}

const linesOf = (units: Unit[]): number[] => units.map((u) => u.lines);

const unitsFor = ({ units }: Snapshot, purpose: Purpose, kind: UnitKind): Unit[] =>
  units.filter((u) => u.kind === kind && u.file.purpose === purpose);

// ---- Outliers ----

/** The most of the implementation, and a few of the rest. */
const largestFiles = (files: CodeFile[]): string =>
  PURPOSES.map((purpose) => {
    const largest = files
      .filter((f) => f.purpose === purpose && f.program)
      .toSorted((a, b) => b.lines.length - a.lines.length)
      .slice(0, purpose === 'implementation' ? LISTED : LISTED_OF_THE_REST);
    return `- **${purpose}:** ${largest.map((f) => `${f.path} ${count(f.lines.length)}`).join(', ')}`;
  }).join('\n');

const largest = (s: Snapshot, kind: UnitKind): string =>
  table(
    ['Name', 'Lines of code'],
    unitsFor(s, 'implementation', kind)
      .toSorted((a, b) => b.lines - a.lines)
      .slice(0, LISTED)
      .map((u) => [placed(u), count(u.lines)]),
  );

const largestModels = (s: Snapshot): string =>
  unitsFor(s, '3D models', 'function')
    .toSorted((a, b) => b.lines - a.lines)
    .slice(0, LISTED_OF_THE_REST)
    .map((u) => `${placed(u)} ${count(u.lines)}`)
    .join(', ');

/** How many functions take as many as the most of them do, and as many as one less, and so on: they often tie. */
function mostArguments(s: Snapshot): string {
  const byArgs = [...Map.groupBy(unitsFor(s, 'implementation', 'function'), (u) => u.args)].toSorted(
    ([a], [b]) => b - a,
  );
  const rows = byArgs.slice(0, LISTED_OF_THE_REST).map(([args, those]) => [
    `${args}: ${those
      .slice(0, LISTED)
      .map((u) => `\`${u.name}\``)
      .join(', ')}`,
    count(those.length),
  ]);
  return table(['Arguments, and functions that take so many', 'Functions'], rows);
}

const placed = (u: Unit): string => `\`${u.name}\` ${u.file.path}:${u.line}`;

const hardest = ({ complexity, units }: Snapshot): string =>
  table(
    ['Name', 'Points of complexity'],
    complexity
      .slice(0, LISTED)
      .map(({ file, line, points }) => [`${nameAt(units, file, line)} ${file.path}:${line}`, count(points)]),
  );

/** The name of the function of this line, where its arguments end, or of what it is in if it has none. */
function nameAt(units: Unit[], file: CodeFile, line: number): string {
  const around = units.filter((u) => u.file === file && u.line <= line && u.lastLine >= line),
    nearest = around.toSorted((a, b) => b.line - a.line || a.lastLine - b.lastLine)[0];
  if (!nearest) return 'one without a name,';
  return nearest.kind === 'function' && line <= nearest.bodyLine
    ? `\`${nearest.name}\``
    : `one without a name in \`${nearest.name}\`,`;
}

// ---- The trend ----

function trend({ now, before, changes }: Compared): string {
  const rows = trendOf(now).map(([what, value], i) => [what, trendOf(before)[i][1], value]);
  const perCommit = changes.filesPerCommit;
  return `${table(['', before.day, now.day], rows)}

Between the two, ${perCommit.length} commits changed the game's code, half of them ${quantile(perCommit, 0.5)} files or fewer, and a tenth ${quantile(perCommit, 0.9)} or more.`;
}

function trendOf(s: Snapshot): [string, string][] {
  const functions = unitsFor(s, 'implementation', 'function'),
    complex = s.complexity.filter((c) => c.points > COMPLEX).length;
  const code = linesIn(s.files, 'implementation'),
    searched = linesIn(
      s.files.filter((f) => f.program),
      'implementation',
    );
  const importing = [...s.imports.values()].map((i) => i.length);
  return [
    ['Lines of implementation', count(code)],
    ['Lines of tests for each of those', (linesIn(s.files, 'tests') / code).toFixed(2)],
    ['Functions: average lines', mean(functions.map((f) => f.lines)).toFixed(1)],
    [`Functions of more than ${LONG_FUNCTION} lines`, count(functions.filter((f) => f.lines > LONG_FUNCTION).length)],
    [`Functions of more than ${COMPLEX} points of complexity`, `${complex} (${percent(complex, s.functions)})`],
    [
      `Files of more than ${count(LONG_FILE)} lines, tests too`,
      count(s.files.filter((f) => lengthOf(f) > LONG_FILE).length),
    ],
    ['Files that a file of src/ imports, on average', mean(importing).toFixed(1)],
    ['Files of src/ in a circle of imports', count(s.circles.flat().length)],
    [`Lines in copies of ${COPY_LINES} lines or more`, `${count(s.copied)} (${percent(s.copied, searched)})`],
    ...Object.entries(s.escapes).map(([how, times]): [string, string] => [`Checks got around: ${how}`, count(times)]),
  ];
}

/** With blank lines and comments, as the limit counts them. */
const lengthOf = (file: CodeFile): number => file.source.split('\n').length - 1;

// ---- Where to look ----

function areas({ now, changes }: Compared): string {
  const byArea = Map.groupBy(
    now.files.filter((f) => f.program && f.purpose === 'implementation' && f.path.startsWith('src/')),
    (f) => f.path.split('/')[1],
  );
  const rows = [...byArea].map(([area, files]) => {
    const points = now.complexity.filter((c) => files.includes(c.file)).map((c) => c.points);
    const lines = sum(files.map((f) => f.lines.length));
    return {
      area,
      files: files.length,
      lines,
      complex: points.filter((p) => p > COMPLEX).length,
      density: (sum(points) / lines) * 100,
      changes: sum(files.map((f) => changes.times.get(f.path) ?? 0)),
    };
  });
  return table(
    [
      'Directory',
      'Files',
      'Lines',
      `Functions over ${COMPLEX} points`,
      'Points for 100 lines',
      'Times its files changed',
    ],
    rows
      .toSorted((a, b) => b.lines - a.lines)
      .map((r) => [r.area, count(r.files), count(r.lines), count(r.complex), r.density.toFixed(1), count(r.changes)]),
  );
}

function hotSpots({ now, changes }: Compared): string {
  const points = pointsByFile(now);
  const files = now.files
    .map((file) => ({ file, points: points.get(file) ?? 0, times: changes.times.get(file.path) ?? 0 }))
    .filter(({ points, times }) => points * times > 0)
    .toSorted((a, b) => b.points * b.times - a.points * a.times)
    .slice(0, LISTED);
  const rows = files.map(({ file, points, times }) => [
    file.path,
    count(points),
    count(times),
    count(file.lines.length),
  ]);
  return `${table(['File', 'Points of complexity', 'Times changed', 'Lines of code'], rows)}

Without ${changes.sweeps} commits that changed more than ${SWEEP} files of the game's code at once.`;
}

const pointsByFile = ({ complexity }: Snapshot): Map<CodeFile, number> =>
  new Map([...Map.groupBy(complexity, (c) => c.file)].map(([file, all]) => [file, sum(all.map((c) => c.points))]));

const importers = ({ imports }: Snapshot): string =>
  [...imports]
    .toSorted(([, a], [, b]) => b.length - a.length)
    .slice(0, LISTED)
    .map(([path, of]) => `${path} ${of.length}`)
    .join(', ');

// ---- Numbers ----

const linesIn = (files: CodeFile[], purpose: Purpose): number =>
  sum(files.filter((f) => f.purpose === purpose).map((f) => f.lines.length));

const sum = (all: number[]): number => all.reduce((a, b) => a + b, 0);
const mean = (all: number[]): number => (all.length ? sum(all) / all.length : 0);
/** The smallest that at least this share of them don't exceed. */
const quantile = (all: number[], share: number): number =>
  all.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(all.length * share) - 1)] ?? 0;

const count = (n: number): string => n.toLocaleString('en-US');
const percent = (part: number, whole: number): string => `${((part / (whole || 1)) * 100).toFixed(1)}%`;

const table = (head: string[], rows: string[][]): string =>
  [head, head.map((_, i) => (i ? '---:' : '---')), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
