// A side of a fight or a player that is compared with a bare 0, 1 or -1, as in `side === 0` or `online.me !== 1`, which tools/lint/lint.ts finds: each has a
// name that says whose it is (src/sim/world/sides.ts, src/config/players.ts). The type checker refuses a bare number where one of them is asked
// for, but not in a comparison. Nor does it mind the truth of one (`if (side)`), which says "not the first" of a 0, or `1 - side` for the other.
//
// It goes by the name that the value has, as the linter doesn't know its type: an object that goes by one of these (a `player` that plays
// recordings) needs a name that says what it is. Nor can it find a number that is called something else, such as `i` or `ship`.

/** What is a side or a player wherever it is called this, and what to write for it. */
const NAMED: Record<string, string> = {
  side: 'OURS, THEIRS, BLUE_TEAM, ORANGE_TEAM or NO_SIDE, or otherSide(side) (src/sim/world/sides.ts)',
  winner: 'OURS, THEIRS, BLUE_TEAM, ORANGE_TEAM or NO_SIDE (src/sim/world/sides.ts)',
  me: 'isHost, isGuest or watching, or HOST, PLAYER_2 or otherPlayer(me) (src/config/players.ts)',
  player:
    'PLAYER_1 or PLAYER_2 (src/config/players.ts), or for a ship playerAt or shipOf(PLAYER_1) (src/sim/world/seats.ts)',
};

/** Where a side is the left or the right of a shape or of the page, and not of a fight. */
const LEFT_OR_RIGHT = /^src\/(render\/(models|textures|fx)\/|pages\/arena\.tsx)/;

const COMPARISONS = ['===', '!==', '<', '>', '<=', '>='];

interface BareNumber {
  start: number;
  end: number;
  message: string;
}

/** Those in a file, given all the `nodes` of its syntax tree. */
export function bareNumbersIn(file: string, nodes: readonly Node[]): BareNumber[] {
  if (LEFT_OR_RIGHT.test(file)) return [];
  return nodes.flatMap((n) => {
    const name = comparedWithNumber(n) ?? takenFromOne(n) ?? askedForTruth(n);
    if (!name) return [];
    const message = `say which ${name} it is: ${NAMED[name]}. If it is no number, call it something else`;
    return [{ start: n.start, end: n.end, message }];
  });
}

/** A node of the tree. What it holds depends on its type. */
type Node = any;

function comparedWithNumber(n: Node): string | undefined {
  if (n.type !== 'BinaryExpression' || !COMPARISONS.includes(n.operator)) return undefined;
  if (isSmallNumber(n.right)) return nameOf(n.left);
  return isSmallNumber(n.left) ? nameOf(n.right) : undefined;
}

/** `1 - side`. */
const takenFromOne = (n: Node): string | undefined =>
  n.type === 'BinaryExpression' && n.operator === '-' && n.left.raw === '1' ? nameOf(n.right) : undefined;

/** `!side`, `side ? a : b`, `if (side)`, `while (side)` or `side && a`, and the last part of a longer condition: `if (a && side)`. */
function askedForTruth(n: Node): string | undefined {
  const asked = conditionOf(n);
  return asked && nameOf(lastPart(asked));
}

/** What a node goes by: what `!` turns round, what an `if` or a loop asks, or what comes before `&&`. */
function conditionOf(n: Node): Node | undefined {
  if (n.type === 'UnaryExpression' && n.operator === '!') return n.argument;
  if (n.type === 'LogicalExpression' && n.operator !== '??') return n.left;
  return CONDITIONS.includes(n.type) ? n.test : undefined;
}

const CONDITIONS = ['IfStatement', 'ConditionalExpression', 'WhileStatement', 'DoWhileStatement', 'ForStatement'];

/** What is asked last in `a && b`, the other parts being looked at by themselves. */
function lastPart(n: Node): Node {
  if (n.type === 'ParenthesizedExpression') return lastPart(n.expression);
  return n.type === 'LogicalExpression' ? lastPart(n.right) : n;
}

function isSmallNumber(n: Node): boolean {
  const x = n.type === 'UnaryExpression' && n.operator === '-' ? n.argument : n;
  return x.type === 'Literal' && (x.raw === '0' || x.raw === '1');
}

/** The name in NAMED that a value goes by, its own or as part of something: `side`, `ship.side`, `online?.me`. */
function nameOf(n: Node): string | undefined {
  const x = n.type === 'ChainExpression' || n.type === 'TSNonNullExpression' ? n.expression : n,
    name = x.type === 'MemberExpression' && !x.computed ? x.property.name : x.name;
  return Object.hasOwn(NAMED, name ?? '') ? name : undefined;
}
