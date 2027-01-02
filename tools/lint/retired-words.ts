// Words that have given way to another for the same thing (.claude/rules/words.md), where tools/lint/lint.ts finds them again:
// in the names that a file declares, in its comments, and in its texts of more than one word. Not in .html.
//
// To retire a word: rename what has it, and add a line to RETIRED and its case to unit/tools/lint/retired-words.test.ts. Only one that hardly ever
// means something else there: "turn" has too many uses.

interface Retired {
  word: string;
  /** What to write instead. */
  instead: string;
  where: RegExp;
  /** Files about the time when the word was still used: saves, tweaks and messages of older releases. */
  except?: string[];
}
/** Online play, and the directories that show it or act on it. */
const ONLINE = /^((unit\/)?src|integration|e2e)\/(online|match|app|ui|gauntlet|melee)\//;
/** The game and what tests it. */
const GAME = /^((unit\/)?src|integration|e2e)\//;

const RETIRED: Retired[] = [
  {
    word: 'battle',
    instead: 'fight',
    where: /^(src|unit\/src|integration|e2e)\//,
    except: ['src/online/protocol.ts', 'unit/src/campaign/saved-campaign.test.ts'],
  },
  { word: 'rock', instead: 'asteroid', where: /^(unit\/)?src\/sim\// },
  { word: 'foe', instead: 'enemy', where: /^(unit\/)?src\/sim\// },
  { word: 'hulk', instead: 'wreck', where: /^(unit\/)?src\/sim\// },
  { word: 'fold', instead: 'teleport', where: /^(unit\/)?src\/(sim|ai)\// },
  { word: 'absent', instead: 'lost', where: ONLINE, except: ['src/online/protocol.ts'] },
  ...Object.entries({
    effector: 'subverter',
    klaw: 'claw',
    phaser: 'sheathed',
    psionic: 'psychic',
  }).map(([word, instead]) => ({ word, instead, where: GAME })),
  ...Object.entries({
    improbability: 'gamble',
    petunia: 'vanish',
    whale: 'asteroid',
    tea: 'refill',
  }).map(([word, instead]) => ({ word, instead, where: GAME, except: ['src/online/protocol.ts'] })),
  { word: 'parted', instead: 'stranded', where: ONLINE },
];

/** Of ships and upgrades. */
const NAMES = /ravager[ _]hulk|fold[ _]navigator|rock (drill|eater)/gi;

interface RetiredUse {
  start: number;
  end: number;
  message: string;
}

/** A node of the syntax tree, or a comment beside it. */
type Node = any;
interface Comment {
  value: string;
  start: number;
  end: number;
}

/** Where a file uses a retired word. `nodes`: all of its syntax tree. */
export function retiredWordsIn(file: string, nodes: Node[], comments: Comment[]): RetiredUse[] {
  const retired = RETIRED.filter(({ where, except }) => where.test(file) && !except?.includes(file));
  if (!retired.length) return [];
  const names = nodes.flatMap(declaredBy),
    prose = [...comments.map(asProse), ...nodes.flatMap(textIn)];
  return retired.flatMap(({ word, instead }) => {
    const message = `write ${instead}, not ${word} (.claude/rules/words.md)`;
    return [
      ...names.filter(({ text }) => isPartOf(word, text)),
      ...prose.flatMap((written) => whereSaid(word, written)),
    ].map(({ start, end }) => ({ start, end, message }));
  });
}

interface Written {
  text: string;
  start: number;
  end: number;
}

/** The names that a node gives to something. Not those of fields, which may be the config's, nor what is taken out of one by its own name. */
function declaredBy(n: Node): Written[] {
  if (n.type === 'VariableDeclarator') return namesIn(n.id);
  const named = /^(Function|Class|TSInterface|TSTypeAlias)/.test(n.type) ? namesIn(n.id) : [];
  const method = n.type === 'MethodDefinition' && !n.computed ? namesIn(n.key) : [];
  const caught = n.type === 'CatchClause' ? namesIn(n.param) : [];
  const imported = /^Import.*Specifier$/.test(n.type) && n.imported?.name !== n.local.name ? namesIn(n.local) : [];
  const params = Array.isArray(n.params) ? n.params.flatMap(namesIn) : [];
  return [...named, ...method, ...caught, ...imported, ...params];
}

function namesIn(n: Node): Written[] {
  switch (n?.type) {
    case 'Identifier':
    case 'PrivateIdentifier':
      return [{ text: n.name, start: n.start, end: n.start + n.name.length }]; // (without its type)
    case 'AssignmentPattern':
      return namesIn(n.left);
    case 'RestElement':
      return namesIn(n.argument);
    case 'ArrayPattern':
      return n.elements.flatMap(namesIn);
    case 'ObjectPattern':
      return n.properties.flatMap((p: Node) => (p.shorthand ? [] : namesIn(p.value ?? p)));
    default:
      return [];
  }
}

/** What a comment says, from behind its opening sign. */
const asProse = ({ value, start, end }: Comment): Written => ({ text: value, start: start + 2, end });

/** A text that somebody reads: of more than one word, or the id of a ship would count. What stands between tags is always read. */
function textIn(n: Node): Written[] {
  const text = textOf(n);
  const isRead = text !== undefined && (n.type === 'JSXText' || /[\w…] [\w…]/.test(text));
  return isRead ? [{ text, start: n.start, end: n.end }] : [];
}

function textOf(n: Node): string | undefined {
  if (n.type === 'TemplateLiteral') return asWritten(n);
  if (n.type === 'JSXText' || (n.type === 'Literal' && typeof n.value === 'string')) return n.value;
}

/** Is the word one of those that a name is made of? (`battle` is in `lastBattle`, not in `battleship`.) */
const isPartOf = (word: string, name: string): boolean =>
  name
    .replace(NAMES, '')
    .split(/(?<=[a-z])(?=[A-Z])|[_$\d]+/)
    .map((part) => part.toLowerCase())
    .some((part) => part === word || part === `${word}s`);

/** A template as it is in the source, each character in its place, but with dots for what is filled in and spaces for what is escaped. */
const asWritten = ({ start, quasis }: Node): string =>
  quasis.reduce((text: string, q: Node) => text.padEnd(q.start - start, '…') + q.value.raw.replace(/\\./gs, '  '), '');

/** Where the word is first said, and not as part of such a name, or of code that a comment quotes. */
function whereSaid(word: string, { text, start, end }: Written): { start: number; end: number }[] {
  const own = text.replace(/`[^`]*`/g, blanked).replace(NAMES, blanked),
    at = own.search(new RegExp(`(?<![\\w.-])${word}s?(?![\\w-])`, 'i'));
  return at < 0 ? [] : [{ start: start + at, end }];
}

const blanked = (s: string): string => ' '.repeat(s.length);
