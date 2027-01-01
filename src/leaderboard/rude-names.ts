// Which names the shared leaderboard refuses at once: those with a word in them that is rude whatever it stands next to. The
// game says so while a name is typed, and the service (services/leaderboard/cloudflare/worker.ts) looks again. A word that also has a harmless meaning isn't
// here, as Claude judges every name before the list shows it (services/leaderboard/github-actions/rude-names/check.ts). Like src/settings/player-name.ts, it needs no page.

import { cleanName } from '../settings/player-name.ts';

/** Refused wherever they are in a word. */
const ANYWHERE = [
  'fuck',
  'cunt',
  'nigger',
  'nigga',
  'faggot',
  'bitch',
  'asshole',
  'arsehole',
  'wanker',
  'blowjob',
  'bullshit',
  'cocksuck',
  'shithead',
  'shitface',
  'dickhead',
  'hitler',
  'paedophil',
  'pedophil',
];
/** Refused as a whole word, with or without an s: other words and names have them in them (Penistone, Pornchai). */
const WHOLE = [
  'shit',
  'shitty',
  'rapist',
  'fag',
  'retard',
  'pedo',
  'paedo',
  'nazi',
  'slut',
  'whore',
  'twat',
  'porn',
  'penis',
  'penise',
  'wank',
  'kkk',
  'jizz',
];

/** Digits and signs that people write for letters. */
const LETTERS: Record<string, string> = {
  0: 'o',
  1: 'i',
  '!': 'i',
  '|': 'i',
  3: 'e',
  4: 'a',
  '@': 'a',
  5: 's',
  $: 's',
  7: 't',
  '+': 't',
  8: 'b',
  9: 'g',
};

/** Any of these words, also with a letter drawn out ("fuuuck"). A single one counts as that from three on: Poorna and Rapper are names. */
const anyOf = (words: string[]): string =>
  words.map((w) => w.replace(/(.)\1*/g, (run) => (run.length > 1 ? `${run}+` : `${run}(?:${run}{2,})?`))).join('|');
/** Harmless words that have one of the first kind in them. (No lookbehind, which older iPhones can't read: what stood before is kept.) */
const HARMLESS = /(^|[^\p{L}])(?:scunthorpe|snigger(?:s|ed|ing|er|ers)?)(?!\p{L})/gu;
const anywhere = new RegExp(anyOf(ANYWHERE)),
  whole = new RegExp(`^(?:${anyOf(WHOLE)})s?$`);

/** Has it one of these words in it, also in a simple disguise? */
export function isRude(name: string): boolean {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(HARMLESS, '$1');
  // As it is, and with its digits and signs read as letters.
  return [plain, plain.replace(/[01345789!|@$+]/g, (c) => LETTERS[c])].some((text) => {
    // Single letters in a row, "f.u.c.k", make one word. (Not other words: Ewan Kerr is nobody's insult.)
    const words = text
      .replace(
        /(^|[^\p{L}])((?:\p{L}[^\p{L}]+){2,}\p{L})(?!\p{L})/gu,
        (_, before: string, spaced: string) => before + spaced.replace(/[^\p{L}]/gu, ''),
      )
      .split(/[^\p{L}]+/u);
    return words.some((w) => anywhere.test(w) || whole.test(w));
  });
}

/** The name as the list shows it, or null if there is nothing in it to show, or it is rude. */
export function nameToShow(sent: unknown): string | null {
  const name = cleanName(sent);
  return name && !isRude(name) ? name : null;
}
