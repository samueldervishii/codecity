import type { Node } from 'web-tree-sitter';

/** Content of a plain string literal, or of a template without substitutions. */
export function literal(node: Node | null | undefined): string | null {
  if (node?.type === 'string') return node.text.slice(1, -1);
  if (node?.type === 'template_string' && !node.namedChildren.some((c) => c?.type === 'template_substitution')) {
    return node.text.slice(1, -1);
  }
  return null;
}

const placeholder = (node: Node): string => `{${/^[\w.$]{1,40}$/.test(node.text) ? node.text : '…'}}`;

/**
 * Reads a string expression as a pattern, with unknown parts in braces:
 * `/items/${id}` becomes "/items/{id}". Constants from enclosing scopes are inlined.
 */
export function pattern(node: Node, depth = 0): string {
  if (depth > 6) return placeholder(node);
  const plain = literal(node);
  if (plain !== null) return plain;
  switch (node.type) {
    case 'template_string': {
      let result = '';
      let at = node.startIndex + 1;
      for (const child of node.namedChildren) {
        if (child?.type !== 'template_substitution') continue;
        result += node.text.slice(at - node.startIndex, child.startIndex - node.startIndex);
        const inner = child.namedChildren[0];
        result += inner ? pattern(inner, depth + 1) : '{…}';
        at = child.endIndex;
      }
      return result + node.text.slice(at - node.startIndex, -1);
    }
    case 'binary_expression': {
      const [left, right] = [node.childForFieldName('left'), node.childForFieldName('right')];
      if (node.childForFieldName('operator')?.type !== '+' || !left || !right) return placeholder(node);
      return pattern(left, depth + 1) + pattern(right, depth + 1);
    }
    case 'parenthesized_expression': case 'as_expression': case 'satisfies_expression':
    case 'non_null_expression': case 'await_expression': {
      const inner = node.namedChildren[0];
      return inner ? pattern(inner, depth + 1) : placeholder(node);
    }
    case 'new_expression': { // new URL('/path', base)
      const [first, base] = args(node);
      if (node.childForFieldName('constructor')?.text !== 'URL' || !first) return placeholder(node);
      const target = pattern(first, depth + 1);
      if (!base || /^https?:/.test(target)) return target;
      // Keep the base, even if unknown: it tells whose API this is.
      return `${pattern(base, depth + 1).replace(/\/$/, '')}/${target.replace(/^\//, '')}`;
    }
    case 'identifier': {
      const value = findConst(node, node.text);
      return value ? pattern(value, depth + 1) : placeholder(node);
    }
    default:
      return placeholder(node);
  }
}

const STRING_LIKE = new Set(['string', 'template_string', 'binary_expression', 'new_expression', 'as_expression', 'identifier']);

/** Initializer of the nearest enclosing `const name = <string>`. A parameter of that name hides it. */
function findConst(from: Node, name: string): Node | null {
  for (let scope = from.parent; scope; scope = scope.parent) {
    const parameters = scope.childForFieldName('parameters') ?? scope.childForFieldName('parameter');
    if (parameters?.descendantsOfType('identifier').some((n) => n?.text === name)) return null;
    if (scope.type !== 'statement_block' && scope.type !== 'program') continue;
    for (const statement of scope.namedChildren) {
      const declaration = statement?.type === 'export_statement' ? statement.childForFieldName('declaration') : statement;
      if (declaration?.type !== 'lexical_declaration' && declaration?.type !== 'variable_declaration') continue;
      for (const declarator of declaration.namedChildren) {
        if (declarator?.childForFieldName('name')?.text !== name) continue;
        const value = declarator.childForFieldName('value');
        const constant = declaration.childForFieldName('kind')?.text === 'const';
        return constant && value && STRING_LIKE.has(value.type) && value.text !== name ? value : null;
      }
    }
  }
  return null;
}

/** Value of a property in an object literal. */
export function property(object: Node | null | undefined, key: string): Node | null {
  if (object?.type !== 'object') return null;
  for (const child of object.namedChildren) {
    if (child?.type === 'pair') {
      const name = child.childForFieldName('key');
      if (name && (name.text === key || literal(name) === key)) return child.childForFieldName('value');
    }
    if (child?.type === 'shorthand_property_identifier' && child.text === key) return child;
  }
  return null;
}

export const hasSpread = (object: Node): boolean => object.namedChildren.some((c) => c?.type === 'spread_element');

/** Arguments of a call without comments. */
export const args = (call: Node): Node[] =>
  (call.childForFieldName('arguments')?.namedChildren ?? []).filter((n): n is Node => !!n && n.type !== 'comment');

export const isFunction = (node: Node | null | undefined): boolean =>
  node?.type === 'arrow_function' || node?.type === 'function_expression' || node?.type === 'generator_function';
