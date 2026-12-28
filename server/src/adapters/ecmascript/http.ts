import type { Node } from 'web-tree-sitter';
import { lineOf } from '../treeSitter.ts';
import type { FileFacts } from '../types.ts';
import { requireSpecifier } from './modules.ts';
import { args, hasSpread, isFunction, literal, pattern, property } from './strings.ts';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
/** Names that mean "a router" when its creation is out of sight, as in `(app) => app.get(...)`. */
const ROUTER_NAME = /^(app|router|server|fastify|\w+Router)$/;

/** Routers and HTTP clients known by name at the current point of the walk. */
export class HttpContext {
  /** Router variable to the prefix it was registered under inside this file. */
  readonly routers = new Map<string, string>();
  /** HTTP client variable to its base URL. */
  readonly clients = new Map<string, string>([['axios', '']]);
}

/** Notices `const app = express()` and `const api = axios.create({ baseURL })`. */
export function readDeclarator(name: string, value: Node, facts: FileFacts, http: HttpContext): void {
  const root = innermostCall(value);
  const callee = root?.childForFieldName('function')?.text ?? '';
  if (/^(express|fastify|Fastify|Router|express\.Router)$/.test(callee)) http.routers.set(name, '');
  const baseUrl = axiosInstance(value);
  if (baseUrl !== null) {
    http.clients.set(name, baseUrl);
    facts.httpClients.push({ name, baseUrl });
  }
}

/** Base URL if this is `axios.create(...)`, else null. */
export function axiosInstance(node: Node | null | undefined): string | null {
  if (node?.type !== 'call_expression' || node.childForFieldName('function')?.text !== 'axios.create') return null;
  const base = property(args(node)[0], 'baseURL');
  return base ? pattern(base) : '';
}

function innermostCall(node: Node | null): Node | null {
  let call: Node | null = null;
  for (let at = node; at;) {
    if (at.type === 'call_expression') { call = at; at = at.childForFieldName('function'); }
    else if (at.type === 'member_expression') at = at.childForFieldName('object');
    else if (at.type === 'await_expression') at = at.namedChildren[0] ?? null;
    else break;
  }
  return call;
}

const methodOf = (options: Node | undefined): string | null => {
  if (!options) return 'GET';
  if (options.type !== 'object') return null;
  const method = property(options, 'method');
  if (method) return literal(method)?.toUpperCase() ?? null;
  return hasSpread(options) ? null : 'GET';
};

const join = (base: string, url: string): string =>
  !base || /^https?:\/\//.test(url) ? url : `${base.replace(/\/$/, '')}/${url.replace(/^\//, '')}`;

/** Outgoing HTTP calls: fetch, axios, axios instances and generated clients. */
export function readHttpCall(call: Node, facts: FileFacts, http: HttpContext, scopes: string[], imported: ReadonlySet<string>): void {
  const callee = call.childForFieldName('function');
  const [first, second] = args(call);
  if (!callee || !first) return;
  const add = (method: string | null, url: string, viaBinding?: string): void => {
    facts.httpCalls.push({ method, url, line: lineOf(call), scopes: [...scopes], ...(viaBinding && { viaBinding }) });
  };

  if (/^((window|globalThis|self)\.)?fetch$/.test(callee.text)) return add(methodOf(second), pattern(first));

  // client(config) and client(url, config)
  if (callee.type === 'identifier' && http.clients.has(callee.text)) {
    const base = http.clients.get(callee.text) as string;
    const url = property(first, 'url');
    if (first.type !== 'object') add(methodOf(second), join(base, pattern(first)));
    else if (url) add(methodOf(first), join(base, pattern(url)));
    return;
  }

  const verb = callee.childForFieldName('property')?.text ?? '';
  const object = callee.childForFieldName('object');
  const url = property(first, 'url');
  if (callee.type === 'member_expression' && object) {
    const base = http.clients.get(object.text);
    if (base !== undefined) {
      if (VERBS.has(verb)) add(verb.toUpperCase(), join(base, pattern(first)));
      else if (verb === 'request' && url) add(methodOf(first), join(base, pattern(url)));
      return;
    }
    // Generated clients: (options.client ?? client).get({ url: '/api/items' })
    if (VERBS.has(verb) && url && literal(url)?.startsWith('/')) return add(verb.toUpperCase(), literal(url) as string);
    // api.get('/items') where api is imported: only the linker can tell whether it is an HTTP client.
    if (VERBS.has(verb) && object.type === 'identifier' && imported.has(object.text) && isUrlLike(first)) {
      return add(verb.toUpperCase(), pattern(first), object.text);
    }
  }
  // Generated clients: request(OpenAPI, { method: 'GET', url: '/api/items' })
  if (verb === 'route') return;
  for (const argument of args(call)) {
    const [target, method] = [literal(property(argument, 'url')), literal(property(argument, 'method'))];
    if (target?.startsWith('/') && method && !property(argument, 'handler')) return add(method.toUpperCase(), target);
  }
}

const isUrlLike = (node: Node): boolean => /^(string|template_string|binary_expression)$/.test(node.type);

/** Express and Fastify routes, and routers mounted on other routers. */
export function readRoute(call: Node, facts: FileFacts, http: HttpContext): (() => void) | undefined {
  const callee = call.childForFieldName('function');
  const object = callee?.childForFieldName('object');
  const verb = callee?.childForFieldName('property')?.text ?? '';
  if (callee?.type !== 'member_expression' || !object) return;
  const list = args(call);
  const first = list[0];

  // router.route('/x').get(handler).post(handler)
  if (VERBS.has(verb) && object.type === 'call_expression') {
    const chain = routeChain(object);
    if (chain && isRouter(chain.router, http)) addRoutes(facts, http, chain.router, verb, chain.path, call);
    return;
  }
  if (object.type !== 'identifier' || !isRouter(object.text, http) || !first) return;
  const router = object.text;

  if ((VERBS.has(verb) || verb === 'all') && list.length >= 2) addRoutes(facts, http, router, verb, first, call);
  else if (verb === 'route' && first.type === 'object') { // fastify.route({ method, url, handler })
    const [url, method] = [property(first, 'url') ?? property(first, 'path'), property(first, 'method')];
    const methods = method?.type === 'array' ? method.namedChildren : [method];
    for (const m of methods) if (url && literal(m)) addRoutes(facts, http, router, literal(m) as string, url, call);
  } else if (verb === 'use') {
    const hasPath = isUrlLike(first);
    for (const child of hasPath ? list.slice(1) : list) addMount(facts, http, router, hasPath ? pattern(first) : '', child, call);
  } else if (verb === 'register') {
    const prefixNode = property(list[1], 'prefix');
    const prefix = prefixNode ? pattern(prefixNode) : '';
    if (!isFunction(first)) {
      addMount(facts, http, router, prefix, first, call);
      return;
    }
    // An inline plugin: its first parameter is a router, but only inside the function.
    const parameter = first.childForFieldName('parameters')?.namedChildren[0] ?? first.childForFieldName('parameter');
    const name = parameter?.childForFieldName('pattern')?.text ?? parameter?.text;
    if (!name) return;
    const before = http.routers.get(name);
    http.routers.set(name, (http.routers.get(router) ?? '') + prefix);
    return () => {
      if (before === undefined) http.routers.delete(name);
      else http.routers.set(name, before);
    };
  }
}

const isRouter = (name: string, http: HttpContext): boolean =>
  !http.clients.has(name) && (http.routers.has(name) || ROUTER_NAME.test(name));

function routeChain(node: Node): { router: string; path: Node } | null {
  for (let at: Node | null = node; at?.type === 'call_expression';) {
    const callee: Node | null = at.childForFieldName('function');
    const object: Node | null = callee?.childForFieldName('object') ?? null;
    const path = args(at)[0];
    if (callee?.childForFieldName('property')?.text === 'route' && object && path) return { router: object.text, path };
    at = object;
  }
  return null;
}

function addRoutes(facts: FileFacts, http: HttpContext, router: string, verb: string, target: Node, call: Node): void {
  for (const node of target.type === 'array' ? target.namedChildren : [target]) {
    if (!node || node.type === 'regex') continue;
    const path = pattern(node);
    // An empty path is the mount point itself. Anything else that is not a path is not a route.
    if (path !== '' && !/^[/*{]/.test(path)) continue;
    facts.routes.push({
      method: verb.toUpperCase(), path: (http.routers.get(router) ?? '') + path || '/', line: lineOf(call), router,
    });
  }
}

function addMount(facts: FileFacts, http: HttpContext, router: string, prefix: string, child: Node, call: Node): void {
  const specifier = requireSpecifier(child);
  const target = specifier !== null ? { specifier } : child.type === 'identifier' ? { local: child.text } : null;
  if (target) facts.mounts.push({ router, prefix: (http.routers.get(router) ?? '') + prefix, child: target, line: lineOf(call) });
}

// ---- NestJS ----

const NEST_VERBS = new Map([
  ['Get', 'GET'], ['Post', 'POST'], ['Put', 'PUT'], ['Patch', 'PATCH'], ['Delete', 'DELETE'],
  ['Head', 'HEAD'], ['Options', 'OPTIONS'], ['All', 'ALL'],
]);

const decoratorCall = (node: Node): { name: string; args: Node[] } | null => {
  const call = node.namedChildren[0];
  const name = call?.type === 'call_expression' ? call.childForFieldName('function')?.text : undefined;
  return call && name ? { name, args: args(call) } : null;
};

/** Paths given to @Controller(), or null if the class is not a controller. */
export function controllerPaths(classNode: Node): string[] | null {
  const holders = classNode.parent?.type === 'export_statement' ? [classNode, classNode.parent] : [classNode];
  for (const decorator of holders.flatMap((holder) => holder.namedChildren)) {
    if (decorator?.type !== 'decorator') continue;
    const call = decoratorCall(decorator);
    if (call?.name !== 'Controller') continue;
    const first = call.args[0];
    return paths(first?.type === 'object' ? property(first, 'path') : first);
  }
  return null;
}

const paths = (node: Node | null | undefined): string[] => {
  if (!node) return [''];
  return (node.type === 'array' ? node.namedChildren : [node]).filter((n): n is Node => !!n).map((n) => pattern(n));
};

/** Routes of a NestJS controller method, from the decorators above it. */
export function readNestRoutes(method: Node, controller: string[], facts: FileFacts): void {
  for (let at = method.previousNamedSibling; at?.type === 'decorator' || at?.type === 'comment'; at = at.previousNamedSibling) {
    const call = at.type === 'decorator' ? decoratorCall(at) : null;
    const verb = NEST_VERBS.get(call?.name ?? '');
    if (!call || !verb) continue;
    for (const base of controller) {
      for (const path of paths(call.args[0])) {
        const full = `/${[base, path].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
        facts.routes.push({ method: verb, path: full, line: lineOf(at), router: null });
      }
    }
  }
}
