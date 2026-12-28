// Loads all four grammars in one process and parses a small file with each.
import { createRequire } from 'node:module';
import { Language, Parser } from 'web-tree-sitter';

const require = createRequire(import.meta.url);
const cases = [
  ['typescript', 'tree-sitter-typescript/tree-sitter-typescript.wasm', 'interface A { x: number }\nexport const f = (a: A): number => a.x;\n', 'interface_declaration'],
  ['tsx', 'tree-sitter-typescript/tree-sitter-tsx.wasm', 'export const C = ({ n }: { n: string }) => <p className="x">{n}</p>;\n', 'jsx_element'],
  ['javascript', 'tree-sitter-javascript/tree-sitter-javascript.wasm', 'import x from "./x.js";\nclass A { go() { return x?.y ?? 1; } }\n', 'class_declaration'],
  ['python', 'tree-sitter-python/tree-sitter-python.wasm', 'from .a import b\n@app.get("/x")\nasync def f(a: int) -> int:\n    return a\n', 'decorated_definition'],
  ['java', 'tree-sitter-java/tree-sitter-java.wasm', 'package a.b;\nrecord P(int x) {}\nclass A extends B implements C { void f() {} }\n', 'record_declaration'],
];

await Parser.init();
let failed = 0;
const loaded = [];
for (const [name, wasm, code, expected] of cases) {
  try {
    loaded.push([name, await Language.load(require.resolve(wasm)), code, expected]);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: load: ${error.message}`);
  }
}
// Parse only after all are loaded, to prove that they coexist.
for (const [name, language, code, expected] of loaded) {
  try {
    const parser = new Parser();
    parser.setLanguage(language);
    const root = parser.parse(code).rootNode;
    const ok = !root.hasError && root.descendantsOfType(expected).length > 0;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} abi=${language.abiVersion} root=${root.type} found=${expected}:${root.descendantsOfType(expected).length}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: parse: ${error.message}`);
  }
}
process.exit(failed ? 1 : 0);
