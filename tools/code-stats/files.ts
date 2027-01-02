// Which files count as code, what each is for, and its lines without blank ones and comments.

import { globSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseSync } from 'vite';

/** What a file is for. */
export type Purpose = 'implementation' | '3D models' | 'tests' | 'tooling';

export interface CodeFile {
  /** Where it was in the commit that it was read from. */
  readFrom: string;
  /** Where it is now, if it has moved since. */
  path: string;
  purpose: Purpose;
  language: string;
  source: string;
  /** Its lines of code, without the space around them. */
  lines: Line[];
  /** The syntax tree, of TypeScript and JavaScript. */
  program?: Node;
  comments: string[];
}

interface Line {
  number: number;
  text: string;
}

/** A node of the syntax tree. */
export type Node = any;

const LANGUAGES: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.json': 'JSON',
  '.css': 'CSS, HTML, SVG',
  '.html': 'CSS, HTML, SVG',
  '.svg': 'CSS, HTML, SVG',
  '.sql': 'SQL',
  '.tla': 'TLA+',
  '.cfg': 'TLA+',
  '.yml': 'YAML and TOML',
  '.toml': 'YAML and TOML',
};

/** Nobody wrote these by hand for the game: generated files, saved data, and pilots by AI models. */
const LEFT_OUT =
  /(^|\/)package-lock\.json$|^schemas\/|^public\/arena-fights\.json$|^pilots\/(arena|workshop\/rivals)\/|^(unit|integration|e2e|live|test)\/.*\.json$|\/good-run\.json$/;

/** The first that fits says what a file is for. `test/`, `leaderboard/` and `evals/` are from before the directories of today. */
const PURPOSES: [RegExp, Purpose][] = [
  // Ships, places and their textures: long lists of parts, which the limits of biome.json leave alone too.
  [/^src\/render\/(models|textures)\//, '3D models'],
  [/^(unit|integration|e2e|live|test|tla)\//, 'tests'],
  [/\.test\.ts$/, 'tests'],
  [/\/github-actions\/|^evals\//, 'tooling'],
  [/^(src|config|public|services|leaderboard)\//, 'implementation'],
  [/./, 'tooling'],
];

/** The code in this folder. `nameOf` gives the name that a file has now. */
export const filesIn = (folder: string, nameOf: (path: string) => string): CodeFile[] =>
  globSync(['**/*', '.github/**/*'], { cwd: folder, exclude: ['**/node_modules/**'] })
    .toSorted()
    .filter((path) => LANGUAGES[extname(path)] && !LEFT_OUT.test(path))
    .map((path) => codeFile(path, nameOf(path), readFileSync(join(folder, path), 'utf8')));

export function codeFile(readFrom: string, path: string, source: string): CodeFile {
  const language = LANGUAGES[extname(readFrom)];
  const about = { readFrom, path, purpose: purposeOf(path), language, source };
  if (!/Script$/.test(language))
    return { ...about, lines: linesOf(withoutPlainComments(source, language)), comments: [] };
  const { program, comments, errors } = parseSync(readFrom, source);
  if (errors.length) throw new Error(`${readFrom} doesn't parse: ${errors[0].message}`);
  return {
    ...about,
    lines: linesOf(withoutComments(source, comments)),
    program,
    comments: comments.map((c) => c.value),
  };
}

const purposeOf = (path: string): Purpose => PURPOSES.find(([pattern]) => pattern.test(path))![1];

const COMMENTS: Record<string, RegExp> = {
  'CSS, HTML, SVG': /\/\*[^]*?\*\/|<!--[^]*?-->/g,
  SQL: /--.*/g,
  'TLA+': /\(\*[^]*?\*\)|\\\*.*/g,
  'YAML and TOML': /^\s*#.*/gm,
};

const withoutPlainComments = (source: string, language: string): string =>
  COMMENTS[language] ? source.replace(COMMENTS[language], blanked) : source;

function withoutComments(source: string, comments: { start: number; end: number }[]): string {
  let code = '',
    at = 0;
  for (const { start, end } of comments) {
    code += source.slice(at, start) + blanked(source.slice(start, end));
    at = end;
  }
  return code + source.slice(at);
}

/** Only the line breaks of a comment, so that the lines after it keep their numbers. */
const blanked = (comment: string): string => comment.replace(/[^\n]/g, '');

const linesOf = (code: string): Line[] =>
  code
    .split('\n')
    .map((text, i) => ({ number: i + 1, text: text.trim() }))
    .filter(({ text }) => text && text !== '{}'); // (`{}` is what a comment of its own in JSX leaves)
