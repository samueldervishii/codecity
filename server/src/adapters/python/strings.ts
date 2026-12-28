import type { Node } from 'web-tree-sitter';

/** Positional arguments of a call. */
export const args = (call: Node): Node[] =>
  (call.childForFieldName('arguments')?.namedChildren ?? [])
    .filter((n): n is Node => !!n && n.type !== 'keyword_argument' && n.type !== 'comment' && !n.type.endsWith('_splat'));

export function keyword(call: Node, name: string): Node | null {
  for (const n of call.childForFieldName('arguments')?.namedChildren ?? []) {
    if (n?.type === 'keyword_argument' && n.childForFieldName('name')?.text === name) return n.childForFieldName('value');
  }
  return null;
}

/** Content of a string without run-time parts, else null. */
export function literal(node: Node | null | undefined): string | null {
  if (node?.type !== 'string' && node?.type !== 'concatenated_string') return null;
  return node.descendantsOfType('interpolation').length ? null : pattern(node);
}

const placeholder = (node: Node): string => `{${/^[\w.]{1,40}$/.test(node.text) ? node.text : '…'}}`;

/**
 * Reads a string expression as a pattern, with unknown parts in braces: f"/items/{id}" becomes
 * "/items/{id}". Names that are given a string exactly once, further out in the file, are filled in.
 */
export function pattern(node: Node, depth = 0): string {
  if (depth > 6) return placeholder(node);
  switch (node.type) {
    case 'string':
      return node.namedChildren.map((part) => {
        if (part?.type === 'string_content') return part.text;
        const inner = part?.type === 'interpolation' ? part.childForFieldName('expression') : null;
        return inner ? pattern(inner, depth + 1) : '';
      }).join('');
    case 'concatenated_string':
      return node.namedChildren.map((part) => (part?.type === 'string' ? pattern(part, depth) : '')).join('');
    case 'parenthesized_expression': case 'await': {
      const inner = node.namedChildren[0];
      return inner ? pattern(inner, depth + 1) : placeholder(node);
    }
    case 'binary_operator': {
      const [left, right] = [node.childForFieldName('left'), node.childForFieldName('right')];
      const operator = node.childForFieldName('operator')?.type;
      if (!left || !right) return placeholder(node);
      if (operator === '+') return pattern(left, depth + 1) + pattern(right, depth + 1);
      return operator === '%' && literal(left) !== null ? pattern(left, depth + 1).replace(/%\(?(\w*)\)?[sdr]/g, (_, name: string) => `{${name || '…'}}`) : placeholder(node);
    }
    case 'call': { // "/items/{}".format(id)
      const callee = node.childForFieldName('function');
      const text = callee?.childForFieldName('attribute')?.text === 'format' ? callee.childForFieldName('object') : null;
      return text && /string$/.test(text.type) ? pattern(text, depth + 1).replace(/\{\d*(:[^}]*)?\}/g, '{…}') : placeholder(node);
    }
    case 'identifier': {
      const value = findConst(node, node.text);
      return value ? pattern(value, depth + 1) : placeholder(node);
    }
    default:
      return placeholder(node);
  }
}

const STRING_LIKE = new Set(['string', 'concatenated_string', 'binary_operator', 'identifier', 'parenthesized_expression', 'call']);

/** The one string assigned to a name in the nearest scope that has it. A parameter of that name hides it. */
function findConst(from: Node, name: string): Node | null {
  for (let scope = from.parent; scope; scope = scope.parent) {
    if (scope.type === 'function_definition' || scope.type === 'lambda') {
      if (scope.childForFieldName('parameters')?.descendantsOfType('identifier').some((n) => n?.text === name)) return null;
    }
    const body = scope.type === 'module' ? scope : scope.type === 'function_definition' ? scope.childForFieldName('body') : null;
    if (!body) continue;
    const found = body.descendantsOfType(['assignment', 'augmented_assignment'])
      .filter((n): n is Node => n?.childForFieldName('left')?.text === name && functionAround(n) === functionAround(body.type === 'module' ? body : body.namedChildren[0] ?? body));
    if (found.length === 0) continue;
    const value = found[0]!.childForFieldName('right');
    return found.length === 1 && found[0]!.type === 'assignment' && value && STRING_LIKE.has(value.type) && value.text !== name ? value : null;
  }
  return null;
}

function functionAround(node: Node): number | null {
  for (let at = node.parent; at; at = at.parent) if (at.type === 'function_definition' || at.type === 'class_definition') return at.id;
  return null;
}
