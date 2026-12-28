import type { Node, Tree } from 'web-tree-sitter';
import { checkErrors, lineOf, type Visit, walk } from '../treeSitter.ts';
import { emptyFacts, type FileFacts } from '../types.ts';
import { HttpContext, readAssignment, readDecorator, readHttpCall, readParameter, readRouterCall, readWithItem } from './http.ts';
import { args, keyword, literal } from './strings.ts';

const DECISIONS = new Set([
  'if_statement', 'elif_clause', 'for_statement', 'while_statement', 'except_clause', 'except_group_clause', 'conditional_expression', 'boolean_operator',
]);

/** Reads a Python tree. */
export function analyze(tree: Tree, text: string): FileFacts {
  const facts = emptyFacts();
  facts.syntaxErrors = checkErrors(tree.rootNode, text.length);
  // All of them first, also those inside functions: code may use a name before the walk gets to its import.
  for (const node of tree.rootNode.descendantsOfType(['import_statement', 'import_from_statement'])) if (node) readImport(node, facts);
  readExports(tree.rootNode, facts);

  const http = new HttpContext(facts.bindings);
  const around: { kind: 'class' | 'function'; name: string }[] = [];
  const functions: { name: string; complexity: number }[] = [];
  let loose = 0; // decisions outside any function

  const decide = () => {
    const scope = functions.at(-1);
    if (scope) scope.complexity++;
    else loose++;
  };

  walk(tree.rootNode, (type, cursor): Visit => {
    if (DECISIONS.has(type)) return decide();
    switch (type) {
      case 'import_statement': case 'import_from_statement': case 'future_import_statement':
        return false;
      case 'case_clause':
        if (cursor.currentNode.namedChildren.find((n) => n?.type === 'case_pattern')?.text !== '_') decide();
        return;
      case 'function_definition': {
        const node = cursor.currentNode;
        const own = node.childForFieldName('name')?.text ?? '?';
        const outer = around.at(-1);
        const info = { name: outer?.kind === 'class' ? `${outer.name}.${own}` : own, line: lineOf(node), complexity: 1 };
        facts.functions.push(info);
        functions.push(info);
        around.push({ kind: 'function', name: own });
        http.enter();
        return () => { functions.pop(); around.pop(); http.leave(); };
      }
      case 'class_definition': {
        const node = cursor.currentNode;
        const name = node.childForFieldName('name')?.text ?? '?';
        facts.classes.push({ name, kind: 'class', line: lineOf(node) });
        readBases(node, facts);
        around.push({ kind: 'class', name });
        http.enter();
        return () => { around.pop(); http.leave(); };
      }
      case 'typed_parameter': case 'typed_default_parameter':
        return readParameter(cursor.currentNode, http);
      case 'assignment':
        return readAssignment(cursor.currentNode, facts, http);
      case 'as_pattern':
        return readWithItem(cursor.currentNode, http);
      case 'decorator':
        return readDecorator(cursor.currentNode, facts, http);
      case 'call': {
        const node = cursor.currentNode;
        readDynamicImport(node, facts);
        readRouterCall(node, facts, http);
        if (node.parent?.type !== 'decorator') readHttpCall(node, facts, http, functions.map((f) => f.name));
        return;
      }
    }
  });

  facts.complexity = loose + facts.functions.reduce((sum, f) => sum + f.complexity, 0);
  return facts;
}

/**
 * One reference for each imported name, because `from app import crud` may mean app/crud.py.
 * The specifier is "module:name", or just "module" when the module itself is imported.
 */
function readImport(node: Node, facts: FileFacts): void {
  const line = lineOf(node);
  const names = node.childrenForFieldName('name').flatMap((n) => {
    const name = n?.type === 'aliased_import' ? n.childForFieldName('name')?.text : n?.text;
    return name ? [{ name, alias: n?.type === 'aliased_import' ? n.childForFieldName('alias')?.text : undefined }] : [];
  });
  if (node.type === 'import_statement') {
    for (const { name, alias } of names) {
      facts.refs.push({ kind: 'imports', specifier: name, text: name, line });
      const top = name.split('.', 1)[0] as string; // `import a.b` only makes "a" known
      facts.bindings.push({ local: alias ?? top, imported: '*', specifier: alias ? name : top });
    }
    return;
  }
  const module = node.childForFieldName('module_name')?.text.replace(/\s/g, '');
  if (!module) return;
  if (node.namedChildren.some((n) => n?.type === 'wildcard_import')) facts.refs.push({ kind: 'imports', specifier: `${module}:*`, text: module, line });
  for (const { name, alias } of names) {
    facts.refs.push({ kind: 'imports', specifier: `${module}:${name}`, text: module, line });
    facts.bindings.push({ local: alias ?? name, imported: name, specifier: module });
  }
}

/** Every name the module has once it is loaded, including what it imports. */
function readExports(block: Node, facts: FileFacts): void {
  const own = (name: string | undefined) => { if (name) facts.exports.push({ name, local: name }); };
  for (const node of block.namedChildren) {
    switch (node?.type) {
      case 'decorated_definition':
        own(node.childForFieldName('definition')?.childForFieldName('name')?.text);
        break;
      case 'function_definition': case 'class_definition':
        own(node.childForFieldName('name')?.text);
        break;
      case 'expression_statement': {
        const left = node.namedChildren[0]?.type === 'assignment' ? node.namedChildren[0].childForFieldName('left') : null;
        for (const name of left?.type === 'pattern_list' ? left.namedChildren : [left]) if (name?.type === 'identifier') own(name.text);
        break;
      }
      case 'import_from_statement': {
        const from = node.childForFieldName('module_name')?.text.replace(/\s/g, '');
        if (node.namedChildren.some((n) => n?.type === 'wildcard_import')) facts.exports.push({ name: '*', local: '*', from });
        for (const n of node.childrenForFieldName('name')) {
          const name = (n?.type === 'aliased_import' ? n.childForFieldName('name') : n)?.text;
          if (name) facts.exports.push({ name: n!.childForFieldName('alias')?.text ?? name, local: name, from });
        }
        break;
      }
      case 'if_statement': case 'try_statement': case 'with_statement': case 'else_clause': case 'elif_clause': case 'except_clause': case 'finally_clause': case 'block':
        readExports(node, facts);
        break;
    }
  }
}

function readBases(node: Node, facts: FileFacts): void {
  for (const base of node.childForFieldName('superclasses')?.namedChildren ?? []) {
    const name = base?.type === 'subscript' ? base.childForFieldName('value') : base; // Repository[User]
    if (name && /^(identifier|attribute)$/.test(name.type) && /^[\w.]+$/.test(name.text)) facts.refs.push({ kind: 'extends', symbol: name.text, line: lineOf(name) });
  }
}

/** import_module("app.plugins") and __import__("app"). */
function readDynamicImport(node: Node, facts: FileFacts): void {
  const callee = node.childForFieldName('function')?.text ?? '';
  if (!/^((importlib\.)?import_module|__import__)$/.test(callee)) return;
  const name = args(node)[0] ?? keyword(node, 'name');
  if (name) facts.refs.push({ kind: 'imports', specifier: literal(name), text: literal(name) ?? node.text.slice(0, 80), line: lineOf(node) });
}
