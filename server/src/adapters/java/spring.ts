import type { Node } from 'web-tree-sitter';
import { lineOf } from '../treeSitter.ts';
import type { FileFacts } from '../types.ts';
import { modifiers, typeName } from './names.ts';

export interface Annotation { name: string; node: Node }

/** Annotations of a class, method, field or parameter, without the package some are written with. */
export const annotationsOf = (node: Node): Annotation[] =>
  (modifiers(node)?.namedChildren ?? []).flatMap((n) => (n?.type === 'annotation' || n?.type === 'marker_annotation'
    ? [{ name: (n.childForFieldName('name')?.text ?? '').replace(/^.*\./s, ''), node: n }] : []));

// ---- Routes ----

const MAPPINGS = new Map([
  ['GetMapping', 'GET'], ['PostMapping', 'POST'], ['PutMapping', 'PUT'], ['PatchMapping', 'PATCH'], ['DeleteMapping', 'DELETE'], ['RequestMapping', null],
]);
/** Interfaces that describe calls to another service. They use the same annotations but serve nothing. */
const CLIENTS = new Set(['FeignClient', 'HttpExchange']);

/** Paths from the class's own @RequestMapping, or null when its methods are not routes. */
export function routePrefixes(annotations: Annotation[]): string[] | null {
  if (annotations.some(({ name }) => CLIENTS.has(name))) return null;
  const mapping = annotations.find(({ name }) => name === 'RequestMapping');
  return mapping ? paths(mapping.node) : [''];
}

/** A mapping without a method answers every method. It is listed as ALL. */
export function readRoutes(method: Node, prefixes: string[], facts: FileFacts): void {
  for (const { name, node } of annotationsOf(method)) {
    const verb = MAPPINGS.get(name);
    if (verb === undefined) continue;
    const verbs = verb ? [verb] : values(argument(node, 'method')).map((n) => n.text.replace(/^.*\./s, ''));
    for (const prefix of prefixes) {
      for (const path of paths(node)) {
        const full = `/${[prefix, path].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
        for (const each of verbs.length ? verbs : ['ALL']) facts.routes.push({ method: each, path: full, line: lineOf(node), router: null });
      }
    }
  }
}

const paths = (annotation: Node): string[] => {
  const found = values(argument(annotation, 'value') ?? argument(annotation, 'path')).map((n) => pattern(n));
  return found.length ? found : [''];
};

/** `@A(x)` is short for `@A(value = x)`. */
function argument(annotation: Node, key: string): Node | null {
  for (const child of annotation.childForFieldName('arguments')?.namedChildren ?? []) {
    if (child?.type === 'element_value_pair') {
      if (child.childForFieldName('key')?.text === key) return child.childForFieldName('value');
    } else if (child && !child.type.endsWith('comment') && key === 'value') return child;
  }
  return null;
}

const values = (node: Node | null): Node[] =>
  (node?.type === 'element_value_array_initializer' ? node.namedChildren : [node]).filter((n): n is Node => !!n && !n.type.endsWith('comment'));

/** Text of a string expression. Constants of this file are filled in; anything else is shown in braces. */
function pattern(node: Node, depth = 0): string {
  if (node.type === 'string_literal') return node.text.replace(/^"+|"+$/g, '').replace(/\\(.)/g, '$1');
  if (node.type === 'parenthesized_expression' && node.namedChildren[0]) return pattern(node.namedChildren[0], depth);
  const [left, right] = [node.childForFieldName('left'), node.childForFieldName('right')];
  if (node.type === 'binary_expression' && left && right) return pattern(left, depth) + pattern(right, depth);
  const value = depth < 5 && /^[\w.]+$/.test(node.text) ? constant(node, node.text) : null;
  return value ? pattern(value, depth + 1) : `{${/^[\w.]{1,60}$/.test(node.text) ? node.text : '…'}}`;
}

/** Value of `static final String NAME = ...` in this file, for "NAME" or "Holder.NAME". */
function constant(from: Node, reference: string): Node | null {
  const [name, holder] = reference.split('.').reverse() as [string, string | undefined];
  let root = from;
  while (root.parent) root = root.parent;
  for (const field of root.descendantsOfType(['field_declaration', 'constant_declaration'])) {
    const owner = field?.parent?.parent?.childForFieldName('name')?.text;
    if (!field || (holder && owner !== holder)) continue;
    if (field.type === 'field_declaration' && !/\bfinal\b/.test(modifiers(field)?.text ?? '')) continue;
    for (const declarator of field.namedChildren) {
      if (declarator?.type === 'variable_declarator' && declarator.childForFieldName('name')?.text === name) return declarator.childForFieldName('value');
    }
  }
  return null;
}

// ---- Injection ----

/** Classes that Spring or CDI creates, so that their constructor parameters are injected. */
const MANAGED = new Set([
  'Component', 'Service', 'Repository', 'Controller', 'RestController', 'ControllerAdvice', 'RestControllerAdvice', 'Configuration',
  'SpringBootApplication', 'Named', 'Singleton', 'ApplicationScoped', 'RequestScoped', 'SessionScoped', 'Dependent', 'Stateless',
]);
const INJECT = new Set(['Autowired', 'Inject', 'Resource']);
/** Holders whose content is what gets injected: List<Rule> means every Rule. */
const HOLDERS = new Set(['List', 'Set', 'Collection', 'Map', 'Optional', 'ObjectProvider', 'ObjectFactory', 'Provider', 'Instance', 'Lazy']);

/** Types handed to a class by its framework, through annotated fields or its constructor. */
export function injectedTypes(node: Node, annotations: Annotation[]): { type: string; line: number }[] {
  const members = node.childForFieldName('body')?.namedChildren.filter((n): n is Node => !!n) ?? [];
  const managed = annotations.some(({ name }) => MANAGED.has(name));
  const isMarked = (member: Node) => annotationsOf(member).some(({ name }) => INJECT.has(name));
  const constructors = members.filter((n) => n.type === 'constructor_declaration');
  const fields = members.filter((n) => n.type === 'field_declaration');
  const chosen = constructors.filter((n) => isMarked(n) || (managed && constructors.length === 1));
  // Lombok writes the constructor: one parameter per final field without a value.
  const byLombok = managed && annotations.some(({ name }) => name === 'RequiredArgsConstructor' || name === 'AllArgsConstructor');
  const holders = [
    ...fields.filter((field) => isMarked(field) || (byLombok && isUnsetFinal(field))),
    ...chosen.flatMap((n) => n.childForFieldName('parameters')?.namedChildren.filter((p): p is Node => p?.type === 'formal_parameter') ?? []),
  ];
  return holders.flatMap((holder) => {
    const type = held(holder.childForFieldName('type'));
    return type ? [{ type, line: lineOf(holder) }] : [];
  });
}

function isUnsetFinal(field: Node): boolean {
  const text = modifiers(field)?.text ?? '';
  return /\bfinal\b/.test(text) && !/\bstatic\b/.test(text) && !field.childForFieldName('declarator')?.childForFieldName('value');
}

function held(type: Node | null): string | null {
  const name = typeName(type);
  if (!type || !name || type.type !== 'generic_type' || !HOLDERS.has(name.replace(/^.*\./, ''))) return name;
  return held(type.namedChildren.find((n) => n?.type === 'type_arguments')?.namedChildren.at(-1) ?? null);
}
