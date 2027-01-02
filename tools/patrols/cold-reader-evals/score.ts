// Finds what the cold reader's answers say of each fault, and counts it (README.md).

import path from 'node:path';
import type { Fault } from './faults.ts';

/** What the reader answered to one of the copies. */
export interface Answer {
  /** `1-a`: the copy, and which reading of it. */
  reading: string;
  text: string;
}

/** Something an answer may say of a fault, for somebody to judge. */
interface Claim {
  reading: string;
  /** Its place in `FAULTS`. */
  fault: number;
  /** Whether this copy has the fault, or the right version. */
  isPlanted: boolean;
  /** What a finding has to say to count. Of the right version: the same complaint. */
  says: string;
  /** What the answer may say of it: each finding that has its name, or the file of its comment. */
  findings: string[];
  /** Does one of them say that? Null until somebody has judged. */
  counts: boolean | null;
}

/** A claim for each fault and answer. Where no finding may be about it, there is nothing to judge. */
export function claimsIn(faults: Fault[], answers: Answer[]): Claim[] {
  return answers.flatMap(({ reading, text }) => {
    const all = findingsIn(reading, text);
    return faults.map((f, fault) => {
      const isPlanted = f.copy === Number(reading.split('-')[0]),
        findings = all.filter((finding) => mayBeAbout(finding, f, isPlanted));
      return { reading, fault, isPlanted, says: f.says, findings, counts: findings.length ? null : false };
    });
  });
}

/** An untrue comment may be reported by its file and line alone. */
function mayBeAbout(finding: string, { kind, edits = [], namesIfPlanted, namesIfRight }: Fault, isPlanted: boolean) {
  const names = isPlanted ? namesIfPlanted : namesIfRight,
    files = kind === 'untrue comment' ? edits.map(({ file }) => path.basename(file)) : [];
  return names.some((name) => mentions(finding, name)) || files.some((file) => finding.includes(file));
}

/** Whether a finding has this in it: a whole name, or a word, which may be a part of a longer name. */
const mentions = (finding: string, name: string): boolean =>
  /[a-z][A-Z]/.test(name) ? new RegExp(`\\b${name}\\b`).test(finding) : finding.toLowerCase().includes(name);

/** What the answer reports, each on one line. What it says of the ordinary change is no finding. */
export function findingsIn(reading: string, text: string): string[] {
  const [, ...parts] = text
    .split(/^[\W\d]*CHANGE\b/m)[0]
    .split(/^[\W\d]*(?:WRONG GUESSES|WORDS|NAMES AND COMMENTS)\b/m);
  const lists = parts.map(itemsOf);
  if (lists.length !== 3 || lists.includes(null))
    throw new Error(`${reading} should have a list, or "none", under WRONG GUESSES, WORDS and NAMES AND COMMENTS.`);
  return lists.flatMap((items) => items ?? []);
}

/** The items of a part, which may be listed in groups. Null if it isn't laid out as lists, so that nothing gets lost unseen. */
function itemsOf(part: string): string[] | null {
  if (/^\W*none\W*$/i.test(part)) return [];
  const lists = part
    .slice(part.indexOf('\n') + 1)
    .split(SUBHEADING)
    .filter((group) => group.trim())
    .map(itemsOfList);
  return lists.length && !lists.includes(null) ? lists.flatMap((items) => items ?? []) : null;
}

/** A line above a group of items, such as "Untrue comments:" or "**Misleading names** (worst first)": two words or more, and no code, or it may be a finding. */
const SUBHEADING =
  /^(?!.*(?:`|\.ts|[a-z][A-Z]))(?:#+ )?(?:\*\*[^*\n]+ [^*\n]+\*\*:?(?: \(.*\))?|[A-Za-z][^*\n]* [^*\n]*:)[ \t]*$/m;

/** The items of one list, with all that belongs to each. Null if something else stands there by itself. */
function itemsOfList(text: string): string[] | null {
  const list = text.replace(/^(\s*\n)+/, ''),
    first = /^( *)(?:[-*]|(?:#+ )?\**(\d+)[.)]\**)\s/.exec(list);
  if (!first) return null;
  const [, indent, number] = first,
    item = indent + (number ? String.raw`(?:#+ )?\**\d+[.)]\**\s` : String.raw`[-*]\s`);
  if (new RegExp(`\\n\\s*\\n(?!${item})${indent}\\S`).test(list)) return null;
  return list.split(new RegExp(`^(?=${item})`, 'm')).map((found) => found.replaceAll(/\s+/g, ' ').trim());
}

/** The report, in Markdown. */
export function report(faults: Fault[], answers: Answer[], claims: Claim[]): string {
  refuseUnlessReady(faults, answers, claims);
  const inPlanted = claims.filter((c) => c.isPlanted),
    kinds = [...new Set(faults.map((f) => f.kind))];
  return [
    `Planted faults found in one reading: ${share(inPlanted)}.`,
    ...[2, 3].map((n) => inSeveral(n, inPlanted)).filter((line) => line !== ''),
    `Right versions reported with the same complaint: ${share(claims.filter((c) => !c.isPlanted))}.`,
    `Findings in an answer: ${answers.map(({ reading, text }) => findingsIn(reading, text).length).join(', ')}.`,
    '',
    ...kinds.map((kind) => `- ${kind}: ${share(inPlanted.filter((c) => faults[c.fault].kind === kind))}`),
    '',
    '| Fault | Kind | Found in | Right version reported in |',
    '|---|---|---|---|',
    ...faults.map((f, i) =>
      rowOf(
        f,
        Object.groupBy(claimsAbout(i, claims), (c) => (c.isPlanted ? 'planted' : 'right')),
      ),
    ),
  ].join('\n');
}

function refuseUnlessReady(faults: Fault[], answers: Answer[], claims: Claim[]): void {
  const unjudged = (its: Claim[]) => JSON.stringify(its.map((c) => [c.reading, c.fault, c.findings]));
  if (unjudged(claims) !== unjudged(claimsIn(faults, answers)))
    throw new Error('The claims are not those of these answers: sort them again.');
  for (const copy of [1, 2])
    if (!answers.some(({ reading }) => reading.startsWith(`${copy}-`)))
      throw new Error(`No answer about copy ${copy}.`);
  const left = claims.filter((c) => typeof c.counts !== 'boolean').length;
  if (left) throw new Error(`${left} claims are still to be judged: make each \`counts\` true or false.`);
}

const claimsAbout = (fault: number, claims: Claim[]): Claim[] => claims.filter((c) => c.fault === fault);

const share = (claims: Claim[]): string =>
  `${outOf(claims)} (${percent(claims.filter((c) => c.counts).length / claims.length)})`;
const outOf = (claims: Claim[]): string => `${claims.filter((c) => c.counts).length} of ${claims.length}`;
const percent = (part: number): string => `${Math.round(100 * part)}%`;

/** How much several readings of the same code find together. Empty if there weren't as many. */
function inSeveral(n: number, inPlanted: Claim[]): string {
  const shares = [...Map.groupBy(inPlanted, (c) => c.fault).values()].map((its) =>
    foundByAny(n, its.filter((c) => c.counts).length, its.length),
  );
  if (shares.some(Number.isNaN)) return '';
  return `In ${n} readings together: ${percent(shares.reduce((sum, s) => sum + s, 0) / shares.length)}.`;
}

/** The chance that at least one of `n` readings, taken from `of`, is one of the `found` that have it. */
export function foundByAny(n: number, found: number, of: number): number {
  if (n > of) return Number.NaN;
  let missedByAll = 1;
  for (let i = 0; i < n; i++) missedByAll *= Math.max(0, of - found - i) / (of - i);
  return 1 - missedByAll;
}

const rowOf = (f: Fault, { planted = [], right = [] }: { planted?: Claim[]; right?: Claim[] }): string =>
  `| \`${f.namesIfPlanted[0]}\`: ${f.says} | ${f.kind} | ${outOf(planted)} | ${outOf(right)} |`;
