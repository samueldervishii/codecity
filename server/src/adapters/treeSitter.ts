import { createRequire } from 'node:module';
import { Language, type Node, Parser, type Tree, type TreeCursor } from 'web-tree-sitter';
import { ParseFailure } from './types.ts';

const require = createRequire(import.meta.url);
let runtime: Promise<void> | undefined;

/** Loads a grammar from its npm package, for example "tree-sitter-java/tree-sitter-java.wasm". */
export async function loadParser(wasm: string): Promise<Parser> {
  runtime ??= Parser.init();
  await runtime;
  const parser = new Parser();
  parser.setLanguage(await Language.load(require.resolve(wasm)));
  return parser;
}

/** Parses, hands the tree to `read`, and always frees the tree's WASM memory. */
export function withTree<T>(parser: Parser, text: string, timeoutMs: number, read: (tree: Tree) => T): T {
  const deadline = Date.now() + timeoutMs;
  const tree = parser.parse(text, null, { progressCallback: () => Date.now() > deadline });
  if (!tree) {
    parser.reset();
    throw new ParseFailure('parsing took too long');
  }
  try {
    return read(tree);
  } finally {
    tree.delete();
  }
}

/** What to do after visiting a node: skip its children, or run something once they are done. */
export type Visit = void | false | (() => void);

/** Depth-first walk without recursion, so deeply nested code cannot overflow the stack. */
export function walk(root: Node, enter: (type: string, cursor: TreeCursor) => Visit): void {
  const cursor = root.walk();
  const leave: (Visit)[] = [];
  try {
    for (;;) {
      const visit = enter(cursor.nodeType, cursor);
      if (visit !== false && cursor.gotoFirstChild()) {
        leave.push(visit);
        continue;
      }
      if (typeof visit === 'function') visit();
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return;
        const done = leave.pop();
        if (typeof done === 'function') done();
        if (leave.length === 0) return;
      }
    }
  } finally {
    cursor.delete();
  }
}

/**
 * Counts syntax errors. tree-sitter recovers from errors instead of failing, so
 * a file only counts as unparseable when most of it could not be understood.
 */
export function checkErrors(root: Node, length: number): number {
  if (!root.hasError) return 0;
  if (root.type === 'ERROR') throw new ParseFailure('syntax not recognized');
  let count = 0;
  let broken = 0;
  walk(root, (type, cursor) => {
    if (type === 'ERROR') {
      count++;
      broken += cursor.endIndex - cursor.startIndex;
      return false;
    }
    if (cursor.nodeIsMissing) count++;
  });
  if (broken > length / 2) throw new ParseFailure('syntax not recognized');
  return count;
}

export const lineOf = (node: Node): number => node.startPosition.row + 1;
