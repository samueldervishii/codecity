import type { Node, Tree } from 'web-tree-sitter';
import type { ClassInfo } from '@codeverse/shared';
import { checkErrors, lineOf, type Visit, walk } from '../treeSitter.ts';
import { emptyFacts, type FileFacts } from '../types.ts';
import { axiosInstance, controllerPaths, HttpContext, readDeclarator, readHttpCall, readNestRoutes, readRoute } from './http.ts';
import { readCommonJsExport, readExport, readImport, readRequire, requireSpecifier } from './modules.ts';
import { args, literal } from './strings.ts';

const DECISIONS = new Set([
  'if_statement', 'for_statement', 'for_in_statement', 'while_statement', 'do_statement',
  'switch_case', 'catch_clause', 'ternary_expression',
]);
const FUNCTIONS = new Set([
  'function_declaration', 'generator_function_declaration', 'function_expression', 'generator_function',
  'arrow_function', 'method_definition',
]);
const CLASS_KINDS = new Map<string, ClassInfo['kind']>([
  ['class_declaration', 'class'], ['abstract_class_declaration', 'class'], ['class', 'class'],
  ['interface_declaration', 'interface'], ['enum_declaration', 'enum'],
]);
/** Wrappers whose callback is really the named thing: const Row = memo(() => ...). */
const WRAPPERS = /^(React\.)?(memo|forwardRef|useCallback|observer)$/;

/** Reads a TypeScript or JavaScript tree. The two grammars share their node names. */
export function analyze(tree: Tree, text: string): FileFacts {
  const facts = emptyFacts();
  facts.syntaxErrors = checkErrors(tree.rootNode, text.length);
  readTopLevelImports(tree.rootNode, facts);

  const imported = new Set(facts.bindings.map((b) => b.local));
  const http = new HttpContext();
  const nest = facts.bindings.some((b) => b.local === 'Controller' && b.specifier === '@nestjs/common');
  const classes: { name: string; controller: string[] | null }[] = [];
  /** Named functions around the current node. */
  const scopes: { name: string; complexity: number }[] = [];
  const seenUses = new Set<string>();
  let looseDecisions = 0; // outside any named function

  const decide = () => {
    const scope = scopes.at(-1);
    if (scope) scope.complexity++;
    else looseDecisions++;
  };

  walk(tree.rootNode, (type, cursor): Visit => {
    if (type === 'identifier') {
      if (imported.has(cursor.nodeText)) readUse(cursor.currentNode, facts, seenUses);
      return;
    }
    if (DECISIONS.has(type)) return decide();
    if (type === 'binary_expression') {
      const operator = cursor.currentNode.childForFieldName('operator')?.type;
      if (operator === '&&' || operator === '||' || operator === '??') decide();
      return;
    }
    if (FUNCTIONS.has(type)) {
      const node = cursor.currentNode;
      const className = classes.at(-1);
      const name = functionName(node, className?.name);
      if (name === null) return; // an anonymous callback counts toward the function around it
      if (type === 'method_definition' && className?.controller) readNestRoutes(node, className.controller, facts);
      const scope = { name, complexity: 1 };
      const info = { name, line: lineOf(node), complexity: 1 };
      facts.functions.push(info);
      scopes.push(scope);
      return () => {
        scopes.pop();
        info.complexity = scope.complexity;
      };
    }
    const kind = CLASS_KINDS.get(type);
    if (kind) {
      if (!cursor.nodeIsNamed) return; // the "class" keyword
      const node = cursor.currentNode;
      const name = node.childForFieldName('name')?.text ?? parentName(node) ?? 'default';
      facts.classes.push({ name, kind, line: lineOf(node) });
      readHeritage(node, facts);
      if (kind !== 'class') return;
      classes.push({ name, controller: nest ? controllerPaths(node) : null });
      return () => { classes.pop(); };
    }
    switch (type) {
      case 'import_statement':
        return false; // read by readTopLevelImports
      case 'export_statement': {
        const node = cursor.currentNode;
        const baseUrl = axiosInstance(node.childForFieldName('value'));
        if (baseUrl !== null) facts.httpClients.push({ name: 'default', baseUrl });
        return readExport(node, facts) ? false : undefined;
      }
      case 'variable_declarator': {
        const node = cursor.currentNode;
        const [name, value] = [node.childForFieldName('name'), node.childForFieldName('value')];
        if (name?.type === 'identifier' && value) readDeclarator(name.text, value, facts, http);
        return;
      }
      case 'assignment_expression': {
        const node = cursor.currentNode;
        const [left, right] = [node.childForFieldName('left'), node.childForFieldName('right')];
        if (left?.type === 'member_expression' && right) readCommonJsExport(left, right, facts);
        return;
      }
      case 'new_expression':
        return readAssetUrl(cursor.currentNode, facts);
      case 'call_expression': {
        const node = cursor.currentNode;
        readModuleCall(node, facts);
        const routes = facts.routes.length;
        const done = readRoute(node, facts, http);
        if (facts.routes.length === routes) readHttpCall(node, facts, http, scopes.map((s) => s.name), imported);
        return done;
      }
    }
  });

  facts.complexity = looseDecisions + facts.functions.reduce((sum, f) => sum + f.complexity, 0);
  return facts;
}

/** Imports are read first, because code may use an import that appears below it. */
function readTopLevelImports(root: Node, facts: FileFacts): void {
  for (const node of root.namedChildren) {
    if (node?.type === 'import_statement') readImport(node, facts);
    if (node?.type !== 'lexical_declaration' && node?.type !== 'variable_declaration') continue;
    for (const declarator of node.namedChildren) {
      const [name, value] = [declarator?.childForFieldName('name'), declarator?.childForFieldName('value')];
      // const x = require('./x') and const x = require('./x').x
      const member = value?.type === 'member_expression' ? value.childForFieldName('property')?.text : undefined;
      const specifier = requireSpecifier(member ? value?.childForFieldName('object') : value);
      if (!name || specifier === null) continue;
      if (member && name.type === 'identifier') facts.bindings.push({ local: name.text, imported: member, specifier });
      else if (!member) readRequire(name, specifier, facts);
    }
  }
}

/** Name to list a function under, or null for an anonymous callback. */
function functionName(node: Node, className: string | undefined): string | null {
  const own = node.childForFieldName('name')?.text;
  if (node.type === 'method_definition') {
    if (node.parent?.type === 'class_body') return `${className ?? 'default'}.${own}`;
    const owner = node.parent ? parentName(node.parent) : null;
    return owner ? `${owner}.${own}` : null;
  }
  if (own && node.type.endsWith('_declaration')) return own;
  const parent = node.parent;
  if (parent?.type === 'public_field_definition' || parent?.type === 'field_definition') {
    const field = parent.childForFieldName('name') ?? parent.childForFieldName('property');
    return `${className ?? 'default'}.${field?.text}`;
  }
  if (parent?.type === 'pair' && parent.parent) { // const api = { list: () => ... }
    const owner = parentName(parent.parent);
    const key = parent.childForFieldName('key');
    return owner && key ? `${owner}.${literal(key) ?? key.text}` : null;
  }
  const call = parent?.type === 'arguments' ? parent.parent : null;
  if (call && WRAPPERS.test(call.childForFieldName('function')?.text ?? '')) return parentName(call) ?? own ?? null;
  return parentName(node) ?? own ?? null;
}

/** Name of the variable, assignment target or default export that holds this value. */
function parentName(node: Node): string | null {
  let parent = node.parent;
  while (parent?.type === 'parenthesized_expression' || parent?.type === 'as_expression' || parent?.type === 'satisfies_expression') {
    parent = parent.parent;
  }
  if (parent?.type === 'variable_declarator') {
    const name = parent.childForFieldName('name');
    return name?.type === 'identifier' ? name.text : null;
  }
  if (parent?.type === 'assignment_expression') {
    const left = parent.childForFieldName('left')?.text ?? '';
    return /^[\w$.]{1,80}$/.test(left) ? left.replace(/^(module\.)?exports\./, '') : null;
  }
  return parent?.type === 'export_statement' ? 'default' : null;
}

function readHeritage(node: Node, facts: FileFacts): void {
  const add = (kind: 'extends' | 'implements', target: Node | null) => {
    const name = target?.type === 'generic_type' ? target.childForFieldName('name') : target;
    if (name && /^[\w$.]+$/.test(name.text)) facts.refs.push({ kind, symbol: name.text, line: lineOf(name) });
  };
  for (const clause of node.namedChildren) {
    if (clause?.type === 'extends_type_clause') clause.namedChildren.forEach((type) => add('extends', type));
    if (clause?.type !== 'class_heritage') continue;
    for (const part of clause.namedChildren) {
      if (part?.type === 'extends_clause') add('extends', part.childForFieldName('value'));
      else if (part?.type === 'implements_clause') part.namedChildren.forEach((type) => add('implements', type));
      else add('extends', part); // JavaScript has no extends_clause node
    }
  }
}

/** import('./x') and require('./x'). */
function readModuleCall(node: Node, facts: FileFacts): void {
  const callee = node.childForFieldName('function');
  if (callee?.type !== 'import' && callee?.text !== 'require') return;
  const first = args(node)[0];
  if (!first) return;
  facts.refs.push({ kind: 'imports', specifier: literal(first), text: literal(first) ?? node.text.slice(0, 80), line: lineOf(node) });
}

/** new URL('./worker.js', import.meta.url): how workers and assets are referenced. */
function readAssetUrl(node: Node, facts: FileFacts): void {
  if (node.childForFieldName('constructor')?.text !== 'URL') return;
  const [first, second] = args(node);
  const specifier = literal(first);
  if (specifier && second?.text === 'import.meta.url') {
    facts.refs.push({ kind: 'references', specifier, text: specifier, line: lineOf(node) });
  }
}

function readUse(node: Node, facts: FileFacts, seen: Set<string>): void {
  const parent = node.parent;
  const isObject = parent?.type === 'member_expression' && parent.childForFieldName('object')?.id === node.id;
  const member = isObject ? parent.childForFieldName('property')?.text ?? null : null;
  const use = { local: node.text, member, line: lineOf(node) };
  const key = `${use.local}.${use.member}:${use.line}`;
  if (!seen.has(key)) facts.uses.push(use);
  seen.add(key);
}

