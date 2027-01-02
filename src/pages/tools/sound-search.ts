// The search box of the sound board: which sounds it finds.

/** Whether all that is searched for is somewhere in these texts of a sound, in any order and in small or capital letters. */
export function isFound(search: string, texts: readonly string[]): boolean {
  const all = texts.join(' ').toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => all.includes(word));
}
