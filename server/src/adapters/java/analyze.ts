import type { Node, Tree } from 'web-tree-sitter';
import type { ClassInfo } from '@codeverse/shared';
import { checkErrors, lineOf, type Visit, walk } from '../treeSitter.ts';
import { emptyFacts, type FileFacts, type RawRef } from '../types.ts';
import { modifiers, nameOf, plainName, typeName } from './names.ts';
import { annotationsOf, injectedTypes, readRoutes, routePrefixes } from './spring.ts';

const DECISIONS = new Set([
  'if_statement', 'for_statement', 'enhanced_for_statement', 'while_statement', 'do_statement', 'catch_clause', 'ternary_expression',
]);
const FUNCTIONS = new Set(['method_declaration', 'constructor_declaration', 'compact_constructor_declaration']);
const TYPES = new Map<string, ClassInfo['kind']>([
  ['class_declaration', 'class'], ['interface_declaration', 'interface'], ['annotation_type_declaration', 'interface'],
  ['enum_declaration', 'enum'], ['record_declaration', 'record'],
]);
const VARIABLES = new Set(['variable_declarator', 'formal_parameter', 'spread_parameter', 'enhanced_for_statement', 'resource', 'catch_formal_parameter']);

/** Reads a Java tree. Only names are collected here; which file each one means is up to the resolver. */
export function analyze(tree: Tree, text: string): FileFacts {
  const facts = emptyFacts();
  facts.syntaxErrors = checkErrors(tree.rootNode, text.length);
  facts.namespace = '';
  facts.types = [];
  for (const node of tree.rootNode.namedChildren) {
    if (node?.type === 'package_declaration') facts.namespace = plainName(node.namedChildren.find((n) => /identifier$/.test(n?.type ?? '')) ?? null);
    if (node?.type === 'import_declaration') readImport(node, facts);
  }

  /** Types that hide same-named ones outside: nested and local classes, and type parameters. */
  const hiding: Set<string>[] = [new Set(tree.rootNode.namedChildren.flatMap((n) => (n && TYPES.has(n.type) ? nameOf(n) : [])))];
  const classes: { name: string; path: string; prefixes: string[] | null }[] = [];
  const functions: { complexity: number }[] = [];
  const used = new Map<string, { line: number; expression: boolean }>();
  const variables = new Set<string>();
  let loose = 0; // decisions outside any method

  const decide = () => {
    const scope = functions.at(-1);
    if (scope) scope.complexity++;
    else loose++;
  };
  const isHidden = (name: string) => hiding.some((names) => names.has(name));
  const use = (name: string, node: Node, expression = false) => {
    if (isHidden(name.split('.', 1)[0] as string)) return;
    const known = used.get(name);
    if (!known) used.set(name, { line: lineOf(node), expression });
    else if (!expression) known.expression = false;
  };

  walk(tree.rootNode, (type, cursor): Visit => {
    if (type === 'type_identifier') {
      use(cursor.nodeText, cursor.currentNode);
      return;
    }
    if (type === 'identifier') {
      const name = expressionType(cursor.currentNode);
      if (name) use(name, cursor.currentNode, !isAnnotationName(cursor.currentNode));
      return;
    }
    if (type === 'scoped_type_identifier') {
      use(plainName(cursor.currentNode), cursor.currentNode);
      return false;
    }
    if (DECISIONS.has(type)) decide();
    if (type === 'switch_label' && cursor.nodeText.startsWith('case')) return decide();
    if (type === 'binary_expression') {
      const operator = cursor.currentNode.childForFieldName('operator')?.type;
      if (operator === '&&' || operator === '||') decide();
      return;
    }
    if (VARIABLES.has(type)) {
      const name = cursor.currentNode.childForFieldName('name')?.text;
      if (name) variables.add(name);
      return;
    }
    if (FUNCTIONS.has(type)) {
      const node = cursor.currentNode;
      const owner = classes.at(-1);
      const own = type === 'method_declaration' ? nameOf(node)[0] : 'constructor';
      const info = { name: `${owner?.name ?? '?'}.${own}`, line: lineOf(node.childForFieldName('name') ?? node), complexity: 1 };
      facts.functions.push(info);
      if (owner?.prefixes) readRoutes(node, owner.prefixes, facts);
      functions.push(info);
      hiding.push(typeParameters(node));
      return () => { functions.pop(); hiding.pop(); };
    }
    const kind = TYPES.get(type);
    if (kind) {
      if (!cursor.nodeIsNamed) return;
      const node = cursor.currentNode;
      const name = nameOf(node)[0] ?? '?';
      const path = classes.length ? `${classes.at(-1)!.path}.${name}` : name;
      hiding.at(-1)!.add(name); // a local class is known from here on
      hiding.push(new Set([...typeParameters(node), ...memberTypes(node)]));
      const annotations = annotationsOf(node);
      const supertypes = readHeritage(node, kind, facts, isHidden);
      facts.classes.push({ name, kind, line: lineOf(node.childForFieldName('name') ?? node) });
      const words = modifiers(node)?.children.map((n) => n?.type) ?? [];
      facts.types!.push({ name: path, kind, abstract: words.includes('abstract'), public: words.includes('public'), supertypes });
      for (const { type: injected, line } of injectedTypes(node, annotations)) {
        if (!isHidden(injected.split('.', 1)[0] as string)) facts.refs.push({ kind: 'uses', symbol: injected, line, injected: true });
      }
      classes.push({ name, path, prefixes: routePrefixes(annotations) });
      return () => { classes.pop(); hiding.pop(); };
    }
    switch (type) {
      case 'package_declaration': case 'import_declaration':
        return false;
      case 'superclass': case 'super_interfaces': case 'extends_interfaces': {
        // Read by readHeritage. Only the type arguments count as further uses.
        for (const child of cursor.currentNode.descendantsOfType('type_arguments')) {
          for (const argument of child?.descendantsOfType(['type_identifier', 'scoped_type_identifier']) ?? []) {
            if (argument && argument.parent?.type !== 'scoped_type_identifier') use(plainName(argument), argument);
          }
        }
        return false;
      }
      case 'object_creation_expression': case 'enum_constant': { // an anonymous class
        const node = cursor.currentNode;
        const body = node.namedChildren.find((n) => n?.type === 'class_body');
        if (!body) return;
        const name = node.childForFieldName(type === 'enum_constant' ? 'name' : 'type')?.text.replace(/<.*/s, '') ?? '?';
        classes.push({ name, path: `${classes.at(-1)?.path ?? ''}.${name}`, prefixes: null });
        hiding.push(memberTypes(node));
        return () => { classes.pop(); hiding.pop(); };
      }
    }
  });

  for (const [symbol, { line, expression }] of used) {
    const ref: RawRef = { kind: 'uses', symbol, line };
    if (expression && variables.has(symbol)) ref.shadowed = true;
    facts.refs.push(ref);
  }
  facts.complexity = loose + facts.functions.reduce((sum, f) => sum + f.complexity, 0);
  return facts;
}

/**
 * Wildcards become a binding called "*". `import static a.B.run` binds "run" to "a.B.run":
 * whether that is a method or a nested class only shows once the types of the repo are known.
 */
function readImport(node: Node, facts: FileFacts): void {
  const name = plainName(node.namedChildren.find((n) => n?.type === 'scoped_identifier' || n?.type === 'identifier') ?? null);
  if (!name) return;
  const wildcard = node.namedChildren.some((n) => n?.type === 'asterisk');
  const isStatic = node.children.some((n) => n?.type === 'static');
  const specifier = wildcard ? `${name}.*` : name;
  facts.refs.push({ kind: 'imports', specifier, text: isStatic ? `static ${specifier}` : specifier, line: lineOf(node) });
  facts.bindings.push(wildcard ? { local: '*', imported: '*', specifier } : { local: name.slice(name.lastIndexOf('.') + 1), imported: '*', specifier });
}

function readHeritage(node: Node, kind: ClassInfo['kind'], facts: FileFacts, isHidden: (name: string) => boolean): string[] {
  const names: string[] = [];
  const add = (relation: 'extends' | 'implements', type: Node | null) => {
    const name = typeName(type);
    if (!type || !name) return;
    names.push(name);
    if (!isHidden(name.split('.', 1)[0] as string)) facts.refs.push({ kind: relation, symbol: name, line: lineOf(type) });
  };
  for (const clause of node.namedChildren) {
    if (clause?.type === 'superclass') add('extends', clause.namedChildren[0] ?? null);
    if (clause?.type !== 'super_interfaces' && clause?.type !== 'extends_interfaces') continue;
    for (const type of clause.namedChildren[0]?.namedChildren ?? []) add(kind === 'interface' ? 'extends' : 'implements', type);
  }
  return names;
}

/**
 * Name of the type that an identifier in an expression may stand for: `Foo` in `Foo.run()`,
 * or `com.acme.Foo` in `com.acme.Foo.run()`. Relies on types starting with a capital letter.
 */
function expressionType(node: Node): string | null {
  const parent = node.parent;
  if (!parent) return null;
  const name = node.text;
  if (/^[A-Z]/.test(name)) {
    const isObject = (parent.type === 'method_invocation' || parent.type === 'field_access') && parent.childForFieldName('object')?.id === node.id;
    const isFirst = (parent.type === 'method_reference' || parent.type === 'record_pattern') && parent.namedChildren[0]?.id === node.id;
    return isObject || isFirst || isAnnotationName(node) ? name : null;
  }
  let path = name;
  for (let at: Node = node, up: Node | null = parent; up?.type === 'field_access' && up.childForFieldName('object')?.id === at.id; at = up, up = up.parent) {
    const field = up.childForFieldName('field')?.text ?? '';
    path += `.${field}`;
    if (/^[A-Z]/.test(field)) return path;
  }
  return null;
}

const isAnnotationName = (node: Node): boolean =>
  (node.parent?.type === 'marker_annotation' || node.parent?.type === 'annotation') && node.parent.childForFieldName('name')?.id === node.id;

const typeParameters = (node: Node): Set<string> =>
  new Set(node.childForFieldName('type_parameters')?.namedChildren.flatMap((p) => p?.namedChildren.find((n) => n?.type === 'type_identifier')?.text ?? []));

/** Types declared directly inside another one. */
function memberTypes(node: Node): Set<string> {
  const bodies = node.namedChildren.filter((n) => n && /_body$/.test(n.type));
  const members = bodies.flatMap((body) => body!.namedChildren.flatMap((n) => (n?.type === 'enum_body_declarations' ? n.namedChildren : [n])));
  return new Set(members.flatMap((n) => (n && TYPES.has(n.type) ? nameOf(n) : [])));
}
