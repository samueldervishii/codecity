import type { Node } from 'web-tree-sitter';
import { lineOf } from '../treeSitter.ts';
import type { Binding, FileFacts } from '../types.ts';
import { args, keyword, literal, pattern } from './strings.ts';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const CLIENTS = new Set(['requests.Session', 'requests.session', 'requests.sessions.Session', 'httpx.Client', 'httpx.AsyncClient']);
/** Constructors of things that have routes, and the argument with the prefix of all of them. */
const ROUTERS = new Map([['FastAPI', null], ['Flask', null], ['APIRouter', 'prefix'], ['Blueprint', 'url_prefix'], ['APIBlueprint', 'url_prefix']]);
/** Names that mean "a router" when its creation is out of sight. */
const ROUTER_NAME = /(^|[._])(app|api|router|bp|blueprint)$/i;

/** What is known about routers and HTTP clients at the current point of the walk. */
export class HttpContext {
  readonly #libraries: Map<string, string>;
  readonly #imported: Set<string>;
  readonly routers = new Map<string, string>();
  /** Clients by name, one map for each function or class around the current node. */
  readonly #clients: Map<string, string>[] = [new Map()];

  constructor(bindings: readonly Binding[]) {
    this.#imported = new Set(bindings.map((b) => b.local));
    this.#libraries = new Map(bindings.filter((b) => /^(requests|httpx)(\.|$)/.test(b.specifier))
      .map((b) => [b.local, b.imported === '*' ? b.specifier : `${b.specifier}.${b.imported}`]));
  }

  enter(): void { this.#clients.push(new Map()); }
  leave(): void { this.#clients.pop(); }
  get atModuleLevel(): boolean { return this.#clients.length === 1; }

  /** "httpx.get" for whatever this file calls it, or null when it is not from requests or httpx. */
  library(name: string): string | null {
    if (!/^[\w.]+$/.test(name)) return null;
    const [head, ...rest] = name.split('.') as [string, ...string[]];
    const origin = this.#libraries.get(head);
    return origin === undefined ? null : [origin, ...rest].join('.');
  }

  isImported(name: string): boolean { return this.#imported.has(name.split('.', 1)[0] as string); }

  client(name: string): string | undefined {
    for (let i = this.#clients.length - 1; i >= 0; i--) {
      const base = this.#clients[i]!.get(name);
      if (base !== undefined) return base;
    }
    return undefined;
  }

  /** What is assigned to self belongs to the class around the method. */
  addClient(name: string, base: string): void {
    this.#clients.at(name.startsWith('self.') && this.#clients.length > 2 ? -2 : -1)!.set(name, base);
  }
}

/** Base URL if this creates an HTTP client, else null. */
function clientBase(node: Node | null | undefined, http: HttpContext): string | null {
  const call = node?.type === 'await' ? node.namedChildren[0] : node;
  if (call?.type !== 'call' || !CLIENTS.has(http.library(call.childForFieldName('function')?.text ?? '') ?? '')) return null;
  const base = keyword(call, 'base_url');
  return base ? pattern(base) : '';
}

/** `client = httpx.Client()`, `self.http = requests.Session()`, `router = APIRouter(prefix="/items")`. */
export function readAssignment(node: Node, facts: FileFacts, http: HttpContext): void {
  const [left, right, type] = [node.childForFieldName('left'), node.childForFieldName('right'), node.childForFieldName('type')];
  if (!left || !/^[\w.]+$/.test(left.text)) return;
  const base = clientBase(right, http) ?? (type && isClientType(type, http) ? '' : null);
  if (base !== null) {
    http.addClient(left.text, base);
    if (http.atModuleLevel) facts.httpClients.push({ name: left.text, baseUrl: base });
  }
  const kind = right?.type === 'call' ? right.childForFieldName('function')?.text.replace(/^.*\./, '') ?? '' : '';
  const prefixName = ROUTERS.get(kind);
  if (!right || prefixName === undefined) return;
  const prefix = prefixName ? keyword(right, prefixName) : null;
  http.routers.set(left.text, prefix ? pattern(prefix) : '');
}

/** `with httpx.Client() as client` */
export function readWithItem(node: Node, http: HttpContext): void {
  const name = node.namedChildren.find((n) => n?.type === 'as_pattern_target')?.text;
  const base = clientBase(node.namedChildren[0], http);
  if (name && base !== null) http.addClient(name, base);
}

/** `def load(client: httpx.AsyncClient)` */
export function readParameter(node: Node, http: HttpContext): void {
  const name = node.childForFieldName('name') ?? node.namedChildren[0];
  const type = node.childForFieldName('type');
  if (name?.type === 'identifier' && type && isClientType(type, http)) http.addClient(name.text, '');
}

const isClientType = (type: Node, http: HttpContext): boolean =>
  (type.text.match(/[A-Za-z_][\w.]*/g) ?? []).some((name) => CLIENTS.has(http.library(name) ?? ''));

const join = (base: string, url: string): string =>
  !base || /^https?:\/\//.test(url) ? url : `${base.replace(/\/$/, '')}/${url.replace(/^\//, '')}`;

/** Calls made with requests and httpx. */
export function readHttpCall(call: Node, facts: FileFacts, http: HttpContext, scopes: string[]): void {
  const callee = call.childForFieldName('function');
  if (!callee) return;
  const add = (verb: string, base: string, viaBinding?: string): void => {
    const list = args(call);
    const generic = verb === 'request' || verb === 'stream'; // these take the method first
    if (!generic && !VERBS.has(verb)) return;
    const url = keyword(call, 'url') ?? list[generic ? (keyword(call, 'method') ? 0 : 1) : 0];
    if (!url || (viaBinding && !/^(string|concatenated_string|binary_operator)$/.test(url.type))) return;
    const method = generic ? literal(keyword(call, 'method') ?? list[0])?.toUpperCase() ?? null : verb.toUpperCase();
    facts.httpCalls.push({ method, url: join(base, pattern(url)), line: lineOf(call), scopes: [...scopes], ...(viaBinding && { viaBinding }) });
  };

  const known = http.library(callee.text);
  if (known) return add(known.replace(/^(requests|httpx)(\.api)?\./, ''), '');
  const object = callee.childForFieldName('object');
  const verb = callee.childForFieldName('attribute')?.text ?? '';
  if (callee.type !== 'attribute' || !object) return;
  const base = http.client(object.text) ?? clientBase(object, http);
  if (base !== null && base !== undefined) return add(verb, base);
  // api.get("/items") where api is imported: only the linker can tell whether it is an HTTP client.
  if (/^[\w.]+$/.test(object.text) && http.isImported(object.text)) add(verb, '', object.text);
}

// ---- Routes ----

/** `@router.get("/x")` and `@app.route("/x", methods=["GET"])`. */
export function readDecorator(node: Node, facts: FileFacts, http: HttpContext): void {
  const call = node.namedChildren.find((n) => n?.type === 'call');
  const callee = call?.childForFieldName('function');
  const router = callee?.childForFieldName('object')?.text;
  const verb = callee?.childForFieldName('attribute')?.text ?? '';
  if (!call || callee?.type !== 'attribute' || !router) return;
  if (VERBS.has(verb)) addRoutes(call, router, [verb.toUpperCase()], facts, http);
  else if (verb === 'route' || verb === 'api_route') addRoutes(call, router, methodsOf(call), facts, http);
  else if (verb === 'websocket') addRoutes(call, router, ['WEBSOCKET'], facts, http);
}

/** Routes and prefixes set by a call: add_url_rule, add_api_route, include_router, register_blueprint and mount. */
export function readRouterCall(call: Node, facts: FileFacts, http: HttpContext): void {
  const callee = call.childForFieldName('function');
  const router = callee?.childForFieldName('object')?.text;
  const verb = callee?.childForFieldName('attribute')?.text ?? '';
  if (callee?.type !== 'attribute' || !router) return;
  if (verb === 'add_url_rule' || verb === 'add_api_route') return addRoutes(call, router, methodsOf(call), facts, http, true);
  const list = args(call);
  let child: Node | null | undefined;
  let prefix: Node | null | undefined;
  if (verb === 'include_router') [child, prefix] = [keyword(call, 'router') ?? list[0], keyword(call, 'prefix')];
  else if (verb === 'register_blueprint') [child, prefix] = [keyword(call, 'blueprint') ?? list[0], keyword(call, 'url_prefix')];
  else if (verb === 'mount' && isRouter(router, http)) [prefix, child] = [keyword(call, 'path') ?? list[0], keyword(call, 'app') ?? list[1]];
  if (!child || !/^[\w.]+$/.test(child.text)) return;
  facts.mounts.push({ router, prefix: (http.routers.get(router) ?? '') + (prefix ? pattern(prefix) : ''), child: { local: child.text }, line: lineOf(call) });
}

const isRouter = (name: string, http: HttpContext): boolean => http.routers.has(name) || ROUTER_NAME.test(name);

function methodsOf(call: Node): string[] {
  const list = keyword(call, 'methods');
  if (!list) return ['GET'];
  const names = list.namedChildren.flatMap((n) => literal(n)?.toUpperCase() ?? []);
  return names.length ? names : ['ALL']; // decided at run time
}

function addRoutes(call: Node, router: string, methods: string[], facts: FileFacts, http: HttpContext, sure = isRouter(router, http)): void {
  if (http.client(router) !== undefined || http.library(router)) return;
  const target = keyword(call, 'path') ?? keyword(call, 'rule') ?? args(call)[0];
  if (!target) return;
  const path = pattern(target);
  // Paths start with a slash. Otherwise only a real router tells a route from some other decorator.
  if (!path.startsWith('/') && !((path === '' || path.startsWith('{')) && sure)) return;
  for (const method of methods) facts.routes.push({ method, path: (http.routers.get(router) ?? '') + path || '/', line: lineOf(call), router });
}
