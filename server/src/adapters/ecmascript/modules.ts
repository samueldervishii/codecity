import type { Node } from 'web-tree-sitter';
import { lineOf } from '../treeSitter.ts';
import type { FileFacts } from '../types.ts';
import { args, literal } from './strings.ts';

/** `import ... from './x'` and `import x = require('./x')`. */
export function readImport(node: Node, facts: FileFacts): void {
  const required = node.namedChildren.find((c) => c?.type === 'import_require_clause');
  const specifier = literal(node.childForFieldName('source') ?? required?.childForFieldName('source'));
  if (specifier === null) return;
  facts.refs.push({ kind: 'imports', specifier, text: specifier, line: lineOf(node) });
  const bind = (local: Node | null | undefined, imported: string) => {
    if (local) facts.bindings.push({ local: local.text, imported, specifier });
  };
  if (required) bind(required.namedChildren.find((c) => c?.type === 'identifier'), 'default');
  const clause = node.namedChildren.find((c) => c?.type === 'import_clause');
  for (const part of clause?.namedChildren ?? []) {
    if (part?.type === 'identifier') bind(part, 'default');
    if (part?.type === 'namespace_import') bind(part.namedChildren[0], '*');
    if (part?.type === 'named_imports') {
      for (const item of part.namedChildren) {
        const name = item?.childForFieldName('name');
        if (name) bind(item?.childForFieldName('alias') ?? name, literal(name) ?? name.text);
      }
    }
  }
}

/** `const x = require('./x')` and `const { a, b: c } = require('./x')`. */
export function readRequire(name: Node, specifier: string, facts: FileFacts): void {
  if (name.type === 'identifier') facts.bindings.push({ local: name.text, imported: 'default', specifier });
  if (name.type !== 'object_pattern') return;
  for (const part of name.namedChildren) {
    if (part?.type === 'shorthand_property_identifier_pattern') {
      facts.bindings.push({ local: part.text, imported: part.text, specifier });
    } else if (part?.type === 'pair_pattern') {
      const [key, value] = [part.childForFieldName('key'), part.childForFieldName('value')];
      if (key && value?.type === 'identifier') facts.bindings.push({ local: value.text, imported: key.text, specifier });
    }
  }
}

/** Specifier of `require('./x')`, or null. */
export function requireSpecifier(node: Node | null | undefined): string | null {
  if (node?.type !== 'call_expression' || node.childForFieldName('function')?.text !== 'require') return null;
  return literal(args(node)[0]);
}

/** Records what an export statement offers. Returns true if it is `export ... from`. */
export function readExport(node: Node, facts: FileFacts): boolean {
  const from = literal(node.childForFieldName('source')) ?? undefined;
  if (from !== undefined) facts.refs.push({ kind: 'imports', specifier: from, text: from, line: lineOf(node) });

  const clause = node.namedChildren.find((c) => c?.type === 'export_clause');
  if (clause) {
    for (const item of clause.namedChildren) {
      const name = item?.childForFieldName('name');
      if (!name) continue;
      const local = literal(name) ?? name.text;
      const alias = item?.childForFieldName('alias');
      facts.exports.push({ name: alias ? literal(alias) ?? alias.text : local, local, from });
    }
    return from !== undefined;
  }
  if (from !== undefined) {
    const namespace = node.namedChildren.find((c) => c?.type === 'namespace_export');
    facts.exports.push({ name: namespace?.namedChildren[0]?.text ?? '*', local: '*', from });
    return true;
  }

  const declaration = node.childForFieldName('declaration');
  const isDefault = node.children.some((c) => c?.type === 'default');
  const value = node.childForFieldName('value');
  if (isDefault) {
    const name = declaration?.childForFieldName('name') ?? (value?.type === 'identifier' ? value : null);
    facts.exports.push({ name: 'default', local: name?.text ?? 'default' });
    return false;
  }
  for (const name of declaredNames(declaration)) facts.exports.push({ name, local: name });
  // TypeScript's `export = foo`
  if (!declaration && node.namedChildren[0]?.type === 'identifier') {
    facts.exports.push({ name: 'default', local: node.namedChildren[0].text });
  }
  return false;
}

function declaredNames(declaration: Node | null): string[] {
  if (!declaration) return [];
  const name = declaration.childForFieldName('name');
  if (name) return [name.text];
  const names: string[] = [];
  for (const declarator of declaration.namedChildren) {
    const target = declarator?.type === 'variable_declarator' ? declarator.childForFieldName('name') : null;
    if (target?.type === 'identifier') names.push(target.text);
    else if (target) {
      for (const n of target.descendantsOfType(['shorthand_property_identifier_pattern', 'identifier'])) if (n) names.push(n.text);
    }
  }
  return names;
}

/** `module.exports = X`, `module.exports = { a, b }` and `exports.a = X`. */
export function readCommonJsExport(left: Node, right: Node, facts: FileFacts): void {
  const target = left.text;
  if (target === 'module.exports') {
    facts.exports.push({ name: 'default', local: right.type === 'identifier' ? right.text : 'default' });
    if (right.type !== 'object') return;
    for (const item of right.namedChildren) {
      if (item?.type === 'shorthand_property_identifier') facts.exports.push({ name: item.text, local: item.text });
      const [key, value] = [item?.childForFieldName('key'), item?.childForFieldName('value')];
      if (key && value) facts.exports.push({ name: key.text, local: value.type === 'identifier' ? value.text : key.text });
    }
    return;
  }
  const name = /^(?:module\.)?exports\.([\w$]+)$/.exec(target)?.[1];
  if (name) facts.exports.push({ name, local: right.type === 'identifier' ? right.text : name });
}
