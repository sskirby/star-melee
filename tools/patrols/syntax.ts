// The syntax tree of a file, as the parser of the linter gives it (ESTree).

/** A node of the tree. */
export type Node = any;

/** A node and all below it, from the top down. */
export function nodesIn(n: Node): Node[] {
  const found: Node[] = [];
  const look = (node: Node): void => {
    found.push(node);
    for (const child of childrenOf(node)) look(child);
  };
  look(n);
  return found;
}

export const childrenOf = (n: Node): Node[] =>
  Object.values(n)
    .flat()
    .filter((v: Node) => typeof v?.type === 'string');
