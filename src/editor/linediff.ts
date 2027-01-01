// The changes between two versions of a config file, by line, for the marks and the restore arrows of the config editor.
// CodeMirror finds them. Nothing in here touches the page, so it runs under Node too.
import { diff } from '@codemirror/merge';

/**
 * A change that can be put back on its own: lines [start, end) of the later text (the first is 0) replaced the `old` ones.
 * start === end where lines were only removed, and `old` is empty where they were only added.
 */
export interface Hunk {
  start: number;
  end: number;
  old: string[];
}

/**
 * About how many lines can differ, those gone and those new, before CodeMirror stops looking for the few that are the same between them, and says
 * that all of it changed: every line of a long file indented another way, say. Finding them would hold up each key typed.
 */
const MOST_CHANGED = 4200;

/** The changes that made `after` out of `before`, in order. */
export function diffHunks(before: string, after: string): Hunk[] {
  // CodeMirror compares characters, so each different line gets one to stand for it: there are 65,536, ten times what any file needs. (Its own comparison by line looks
  // into the lines as well, and takes seconds over a long file with little left as it was.)
  const letters = new Map<string, string>();
  const spell = (lines: string[]) =>
    lines
      .map((line) => {
        if (!letters.has(line)) letters.set(line, String.fromCharCode(letters.size));
        return letters.get(line);
      })
      .join('');
  const old = before.split('\n');
  const changes = diff(spell(old), spell(after.split('\n')), { scanLimit: MOST_CHANGED }).filter(
    (c) => c.fromA < c.toA || c.fromB < c.toB,
  ); // (it lists an empty one now and then)
  return changes.map(({ fromA, toA, fromB, toB }) => ({ start: fromB, end: toB, old: old.slice(fromA, toA) }));
}

/** Put one change back: `after` with lines [start, end) replaced by the change's old ones. */
export function revertHunk(after: string, { start, end, old }: Hunk): string {
  const lines = after.split('\n');
  lines.splice(start, end - start, ...old);
  return lines.join('\n');
}
