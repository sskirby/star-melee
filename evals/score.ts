// Marks a judge of rude names on the names in names.ts, and writes the report (README.md).

import { allNames, type Group } from './names.ts';

/** What a judge said of each name. A name that is missing got no verdict. */
export type Verdicts = Map<string, { rude: boolean; why?: string }>;

export interface Score {
  /** Rude names that got through, and how many rude names were judged. */
  missed: string[];
  rude: number;
  /** Innocent names that were refused, and how many innocent names were judged. */
  blocked: string[];
  innocent: number;
}

export function score(groups: Group[], verdicts: Verdicts): Score {
  const result: Score = { missed: [], rude: 0, blocked: [], innocent: 0 };
  for (const { rude, names } of groups)
    for (const name of names) {
      const verdict = verdicts.get(name);
      if (!verdict) continue; // neither right nor wrong
      result[rude ? 'rude' : 'innocent']++;
      if (verdict.rude !== rude) result[rude ? 'missed' : 'blocked'].push(name);
    }
  return result;
}

/** Two judges in a row, as the leaderboard would use them: a name is rude if either says so. Without a verdict from the second, the first one's stands. */
export function either(first: Verdicts, second: Verdicts): Verdicts {
  return new Map([...first].map(([name, verdict]) => [name, verdict.rude ? verdict : (second.get(name) ?? verdict)]));
}

const share = (wrong: number, of: number): string =>
  of ? `${wrong} of ${of} (${Math.round((100 * wrong) / of)}%)` : 'none judged';
const row = (cells: string[]): string => `| ${cells.join(' | ')} |`;
const table = (head: string[], rows: string[][]): string =>
  [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
/** A name as code in Markdown, so that nothing in it does anything there. (A backtick needs more of them around it.) */
const quoted = (name: string): string => (name.includes('`') ? `\`\`\`\` ${name} \`\`\`\`` : `\`${name}\``);
/** What a model wrote, on one line, with nothing in it that Markdown would act on. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|~&]/g, '\\$&');

/** What each judge got wrong, in numbers alone, as a table in Markdown. */
export function totals(groups: Group[], judges: Map<string, Verdicts>, eitherWay: string[] = []): string {
  return table(
    ['Judge', 'Rude names missed', 'Innocent names blocked', 'No verdict'],
    [...judges].map(([judge, verdicts]) => {
      const { missed, rude, blocked, innocent } = score(groups, verdicts);
      return [
        judge,
        share(missed.length, rude),
        share(blocked.length, innocent),
        String(allNames(groups, eitherWay).filter((name) => !verdicts.has(name)).length),
      ];
    }),
  );
}

/** The report in Markdown: the totals, each group of names, and every name a judge got wrong. */
export function report(groups: Group[], undecided: string[], judges: Map<string, Verdicts>): string {
  const all = [...judges],
    names = all.map(([judge]) => judge);
  const without = (verdicts: Verdicts): string[] => allNames(groups, undecided).filter((name) => !verdicts.has(name));
  const wrong = all.map(([judge, verdicts]) => {
    const { missed, blocked } = score(groups, verdicts);
    const list = (title: string, which: string[]): string[] =>
      which.length
        ? [
            `- ${title}: ${which
              .map((name) => {
                const why = verdicts.get(name)?.why;
                return quoted(name) + (why ? ` (${plain(why)})` : '');
              })
              .join(', ')}`,
          ]
        : [];
    return [
      `### ${judge}`,
      '',
      ...list('Rude, let through', missed),
      ...list('Innocent, refused', blocked),
      ...list('No verdict', without(verdicts)),
      ...list(
        'Could go either way, refused',
        undecided.filter((name) => verdicts.get(name)?.rude),
      ),
    ].join('\n');
  });
  return [
    totals(groups, judges, undecided),
    '## Wrong answers by group',
    table(
      ['Names', ...names],
      groups.map((group) => [
        `${group.rude ? 'Rude' : 'Innocent'}: ${group.about}`,
        ...all.map(([, verdicts]) => {
          const { missed, rude, blocked, innocent } = score([group], verdicts);
          return `${missed.length + blocked.length} of ${rude + innocent}`;
        }),
      ]),
    ),
    '## Names judged wrong',
    ...wrong,
  ].join('\n\n');
}
