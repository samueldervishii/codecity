import type { Node } from 'web-tree-sitter';

/** "a.b.C" for a dotted name, without the annotations or type arguments Java allows in between. */
export function plainName(node: Node | null): string {
  if (!node) return '';
  if (!node.type.startsWith('scoped_')) return node.type === 'generic_type' ? plainName(node.namedChildren[0] ?? null) : node.text;
  return node.namedChildren.filter((n) => n && /identifier$|^generic_type$/.test(n.type)).map((n) => plainName(n)).join('.');
}

/** Name of a type without its arguments, or null for int, arrays and the like. */
export function typeName(type: Node | null | undefined): string | null {
  return type && /^(type_identifier|scoped_type_identifier|generic_type)$/.test(type.type) ? plainName(type) : null;
}

export const modifiers = (node: Node): Node | null => node.namedChildren.find((n) => n?.type === 'modifiers') ?? null;

/** The name as a list, empty when it is missing. */
export const nameOf = (node: Node): string[] => {
  const name = node.childForFieldName('name')?.text;
  return name ? [name] : [];
};
