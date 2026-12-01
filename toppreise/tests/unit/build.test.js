import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildBundle, stripModuleSyntax, transformBetaBundle } from '../../tools/build.js';

test('stripModuleSyntax handles imports, wildcard re-exports, multiline exports and declarations', () => {
  const input = [
    'import { a,',
    '  b } from "./x.js";',
    'import "./style.css";',
    'export * from "./y.js";',
    'export * as foo from "./y.js";',
    'export { a,',
    '  b } from "./z.js";',
    'export {',
    '  foo,',
    '  bar as baz',
    '};',
    'export const x = 1;',
    'export let y = 2;',
    'export async function doThing() {}',
    'export default function main() {}',
    'export default class Engine {}'
  ].join('\n');

  const stripped = stripModuleSyntax(input);

  assert.ok(!stripped.includes('import'), 'all imports stripped');
  assert.ok(!stripped.includes('export'), 'all export keywords stripped');
  assert.ok(stripped.includes('const x = 1;'), 'const declaration preserved');
  assert.ok(stripped.includes('let y = 2;'), 'let declaration preserved');
  assert.ok(stripped.includes('async function doThing() {}'), 'async function preserved');
  assert.ok(stripped.includes('function main() {}'), 'default function preserved without export default');
  assert.ok(stripped.includes('class Engine {}'), 'default class preserved without export default');
});

test('importing build.js does not execute main() as a side effect', async () => {
  await import('../../tools/build.js');
  assert.ok(true);
});

test('stripModuleSyntax handles semicolon-less ASI imports and preserves template literals', () => {
  const input = [
    "import { a } from './x.js'",
    "import './side.js'",
    'function codegen() {',
    '  return `',
    '    import something from "pkg";',
    '    export const keep = 1;',
    '  `;',
    '}',
  ].join('\n');
  const stripped = stripModuleSyntax(input);
  assert.ok(!stripped.includes("from './x.js'"));
  assert.ok(!stripped.includes("import './side.js'"));
  assert.ok(stripped.includes('import something from "pkg";'));
  assert.ok(stripped.includes('export const keep = 1;'));
});

test('transformBetaBundle rewrites name, version, fallback, and branch URLs cleanly', () => {
  const base = buildBundle();
  const baseVersion = (base.match(/^\/\/\s*@version\s+(\S+)$/m) || [])[1];
  assert.ok(baseVersion, 'base bundle has @version');

  const beta = transformBetaBundle(base, 'feat/custom-deal-feed');
  assert.match(beta, /^\/\/\s*@name\s+\[Beta\]\s+Toppreise\.ch Suite:/m);
  assert.match(beta, new RegExp(`^//\\s*@version\\s+${baseVersion.replace(/\./g, '\\.')}-beta$`, 'm'));
  assert.ok(beta.includes(`|| '${baseVersion}-beta'`), 'runtime fallback synced to -beta');

  const expectedUrl = 'https://raw.githubusercontent.com/tazztone/userscripts/feat/custom-deal-feed/toppreise/toppreise.beta.user.js';
  assert.match(beta, new RegExp(`^//\\s*@updateURL\\s+${expectedUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(beta, new RegExp(`^//\\s*@downloadURL\\s+${expectedUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));

  // Must remain syntactically valid JS
  new vm.Script(beta, { filename: 'toppreise.beta.user.js' });
});

test('transformBetaBundle rejects invalid branches and encodes special branch chars', () => {
  const base = buildBundle();
  for (const bad of ['', '   ', 'main', 'HEAD', 'feat/bad branch']) {
    assert.throws(() => transformBetaBundle(base, bad), /Invalid beta branch/);
  }
  const encoded = transformBetaBundle(base, 'feat/a+b');
  assert.ok(
    encoded.includes('https://raw.githubusercontent.com/tazztone/userscripts/feat/a%2Bb/toppreise/toppreise.beta.user.js'),
    'special chars encoded while preserving slash'
  );
});
