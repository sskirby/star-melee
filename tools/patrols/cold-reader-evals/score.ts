// Finds what the cold reader's answers say of each fault, and counts it (README.md).

import type { Fault, Kind } from './faults.ts';

/** What the reader answered to one of the copies. */
export interface Answer {
  /** `1-a`: the copy, and which reading of it. */
  reading: string;
  text: string;
}

/** Something an answer may say of a fault, for somebody to judge. */
export interface Claim {
  reading: string;
  /** Its place in `FAULTS`. */
  fault: number;
  /** Whether this copy has the fault, or the right version. */
  isPlanted: boolean;
  /** What a finding has to say to count. Of the right version: the same complaint. */
  says: string;
  /** What the answer says of it: each finding that names it. */
  findings: string[];
  /** Does one of them say that? Null until somebody has judged. */
  counts: boolean | null;
}

/** A claim for each fault and answer. Where no finding names it, there is nothing to judge. */
export const claimsIn = (faults: Fault[], answers: Answer[]): Claim[] =>
  answers.flatMap((answer) =>
    faults.map((f, fault) => {
      const isPlanted = f.copy === copyOf(answer),
        findings = findingsIn(answer.text).filter((text) => names(text, isPlanted ? f.planted : f.right));
      return {
        reading: answer.reading,
        fault,
        isPlanted,
        says: f.says,
        findings,
        counts: findings.length ? null : false,
      };
    }),
  );

const copyOf = ({ reading }: { reading: string }): number => Number(reading.split('-')[0]);

/** The items of its lists, each on one line, from the part that follows the score on. What is said of the ordinary change is no finding. */
export function findingsIn(text: string): string[] {
  const findings: string[] = [];
  for (const line of partWithFindings(text).split('\n')) {
    if (/^\s*([-*]|\d+\.)\s/.test(line)) findings.push(line.trim());
    else if (/^\s+\S/.test(line) && findings.length) findings.push(`${findings.pop()} ${line.trim()}`);
  }
  return findings;
}

function partWithFindings(text: string): string {
  const [, after = ''] = text.split(/^\W*WRONG GUESSES\b/m);
  return after.split(/^\W*CHANGE\b/m)[0];
}

/** Whether a finding has one of these in it: a whole name, or a word, which may be a part of a longer name. */
const names = (finding: string, marks: string[]): boolean =>
  marks.some((mark) =>
    /[a-z][A-Z]/.test(mark) ? new RegExp(`\\b${mark}\\b`).test(finding) : finding.toLowerCase().includes(mark),
  );

/** The report, in Markdown. */
export function report(faults: Fault[], answers: Answer[], claims: Claim[]): string {
  const left = claims.filter((c) => c.counts === null).length;
  if (left) throw new Error(`${left} claims are still to be judged: make each \`counts\` true or false.`);
  const planted = claims.filter((c) => c.isPlanted),
    kinds = [...new Set(faults.map((f) => f.kind))];
  return [
    `Planted faults found in one reading: ${share(planted)}.`,
    ...[2, 3].map((n) => inSeveral(n, planted)).filter((line) => line !== ''),
    `Right versions reported with the same complaint: ${share(claims.filter((c) => !c.isPlanted))}.`,
    `Findings in an answer: ${answers.map(({ text }) => findingsIn(text).length).join(', ')}.`,
    '',
    ...kinds.map((kind) => `- ${kind}: ${share(planted.filter((c) => faults[c.fault].kind === kind))}`),
    '',
    '| Fault | Kind | Found in | Right version reported in |',
    '|---|---|---|---|',
    ...faults.map((f, i) =>
      rowOf(
        f,
        claims.filter((c) => c.fault === i),
      ),
    ),
  ].join('\n');
}

const share = (claims: Claim[]): string => {
  const found = claims.filter((c) => c.counts).length;
  return `${found} of ${claims.length} (${percent(found / (claims.length || 1))})`;
};
const percent = (part: number): string => `${Math.round(100 * part)}%`;

const rowOf = ({ kind, planted, says }: { kind: Kind; planted: string[]; says: string }, claims: Claim[]): string => {
  const readings = (isPlanted: boolean) => {
    const its = claims.filter((c) => c.isPlanted === isPlanted);
    return `${its.filter((c) => c.counts).length} of ${its.length}`;
  };
  return `| \`${planted[0]}\`: ${says} | ${kind} | ${readings(true)} | ${readings(false)} |`;
};

/** How much several readings of the same code find together. Empty if there weren't as many. */
function inSeveral(n: number, planted: Claim[]): string {
  const shares = [...Map.groupBy(planted, (c) => c.fault).values()].map((its) =>
    foundByAny(n, its.filter((c) => c.counts).length, its.length),
  );
  if (!shares.length || shares.some(Number.isNaN)) return '';
  return `In ${n} readings together: ${percent(shares.reduce((sum, s) => sum + s, 0) / shares.length)}.`;
}

/** The chance that at least one of `n` readings, taken from `of`, is one of the `found` that have it. */
export function foundByAny(n: number, found: number, of: number): number {
  if (n > of) return Number.NaN;
  let missedByAll = 1;
  for (let i = 0; i < n; i++) missedByAll *= Math.max(0, of - found - i) / (of - i);
  return 1 - missedByAll;
}
