// The name a player may give themselves: what is left of one, wherever it comes from (typed here, or sent by
// another browser, which could send anything). It has no page and no imports, so that a server can check names with it too.

/** The most characters (code points) in a name. */
export const MAX_NAME = 16;
/** The names in a fight whose players gave none. */
export const NO_NAMES: readonly string[] = ['', ''];
/** No more of a text than this is looked at. */
const MOST_READ = 200;

/** Spaces of every kind, line breaks and tabs. */
const SPACES = /\s+/gu;
/** Scripts in which a joiner between two letters changes how they are written. */
const JOINING = [
  'Arabic',
  'Syriac',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Khmer',
]
  .map((s) => `\\p{Script=${s}}`)
  .join('');
/** An emoji, with its skin tone and what makes it a coloured picture. */
const EMOJI = '\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}]*';
/**
 * What shows as nothing, or turns the text around it: control, zero-width and direction characters, halves of a
 * character, blanks that don't count as spaces, and those with no meaning outside one font. The first group is what to
 * keep of them: joiners and the like where they belong. (No lookbehind, which older iPhones can't read.)
 */
const UNSEEN = new RegExp(
  `(${EMOJI}\\u200D(?=\\p{Extended_Pictographic})|${EMOJI}|[0-9#*]\\uFE0F(?=\\u20E3)|[${JOINING}][\\u064B-\\u0655]?[\\u200C\\u200D](?=\\p{L}))|[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Default_Ignorable_Code_Point}\\u2800\\u{1D159}]`,
  'gu',
);
/** Accents piled on one letter, past the four that Burmese and Tibetan need: they would reach over the lines above. */
const PILED = /(\p{M}{4})\p{M}+/gu;
/** What must not be cut in two: a flag, an emoji of several, a letter with its marks. */
const WHOLE = new RegExp(
  `\\p{Regional_Indicator}{2}|${EMOJI}(?:\\u200D${EMOJI})*|\\P{M}?[\\p{M}\\u200C\\u200D]*`,
  'gu',
);
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** What the game itself calls players ("You wins!" would read oddly). */
const TAKEN = /^(you|(player|p) ?\d)$/i;

const lengthOf = (text: string): number => [...text].length;

/** The start of a text, up to `most` characters, without cutting anything in two. */
function start(text: string, most: number): string {
  let fits = '';
  for (const [whole] of text.matchAll(WHOLE)) {
    if (lengthOf(fits + whole) > most) break;
    fits += whole;
  }
  return fits;
}

/** `value` as a name that is safe to show: at most MAX_NAME characters on one line. Empty if there is none in it. */
export function cleanName(value: unknown): string {
  if (typeof value !== 'string') return '';
  let name = tidy(value.slice(0, MOST_READ));
  // (What was between two characters is gone now, so a joiner may no longer belong there.)
  for (let again = tidy(name); again !== name; again = tidy(name)) name = again;
  return SEEN.test(name) && !TAKEN.test(name) ? name : '';
}

function tidy(text: string): string {
  const seen = text
    .normalize('NFC')
    .replace(SPACES, ' ')
    .replace(UNSEEN, (_, kept?: string) => kept ?? '')
    .normalize('NFC')
    .replace(PILED, '$1');
  return start(seen.replace(SPACES, ' ').trim(), MAX_NAME).replace(/[\s\u200C\u200D]+$/u, '');
}

/**
 * A name still being typed, with the text on either side of the cursor: no longer than a name may be. What was just
 * typed or pasted, before the cursor, gives way, not what stood after it. (A space at the end stays: more may follow.)
 */
export function typedName(before: string, after = ''): { before: string; after: string } {
  const rest = start(after, MAX_NAME);
  return { before: start(before, MAX_NAME - lengthOf(rest)), after: rest };
}
