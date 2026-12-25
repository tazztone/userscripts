#!/usr/bin/env node
/**
 * Zero-dependency Bundler for Toppreise.ch Suite Userscript
 * Compiles modular sources from src/ into the distributable toppreise.user.js artifact.
 *
 * Usage:
 *   node tools/build.js                         # Build toppreise.user.js
 *   node tools/build.js --check                 # Verify toppreise.user.js matches build output (CI check)
 *   node tools/build.js --beta [--branch=<ref>] # Build side-by-side toppreise.beta.user.js for branch
 *   node tools/build.js --beta --check          # Verify toppreise.beta.user.js matches beta build output
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOPPREISE_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(TOPPREISE_DIR, 'src');
const OUTPUT_FILE = path.join(TOPPREISE_DIR, 'toppreise.user.js');
const BETA_OUTPUT_FILE = path.join(TOPPREISE_DIR, 'toppreise.beta.user.js');
const DEMO_BUNDLE_FILE = path.join(TOPPREISE_DIR, 'site', 'demo', 'toppreise.user.js');

function stripModuleSyntax(code) {
  return code
    // Remove single-line import statements (with or without trailing semicolon)
    .replace(/^import\s+[^\n;]+from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
    // Remove multiline import statements
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    // Remove export default class/function name
    .replace(/^export\s+default\s+(async\s+)?(function|class)\s+/gm, '$1$2 ')
    // Remove export default expression / identifier / object
    .replace(/^export\s+default\s+[^;]+;\s*$/gm, '')
    // Replace export const / let / var / function / class / async function
    .replace(/^export\s+(async\s+)?(const|let|var|function|class)\s+/gm, '$1$2 ')
    // Remove export * from ... / export * as foo from ...
    .replace(/^export\s*\*\s*(?:as\s+[A-Za-z_$][\w$]*\s+)?from\s+[^;]+;\s*$/gm, '')
    // Remove export { ... } [from '...']
    .replace(/^export\s*\{[^}]*\}\s*(?:from\s+[^;]+)?;\s*$/gm, '')
    .trim();
}

export { stripModuleSyntax };

export function buildBundle() {
  // Styles assemble from parts in order (barrel composes STYLES at runtime;
  // its import/export lines strip out, leaving `const STYLES = …`).
  const STYLE_PARTS = [
    'ui/styles/tokens.js',
    'ui/styles/cards.js',
    'ui/styles/badges.js',
    'ui/styles/chrome.js',
    'ui/styles/category-tree.js',
    'ui/styles/overlays.js',
    'ui/styles/floating-cta.js',
    'ui/styles/batch.js',
    'ui/styles/custom-feed.js',
    'ui/styles.js',
    'ui/styles/shadow-sections.js',
    'ui/styles/shadow-modal.js'
  ];
  const stylesCode = STYLE_PARTS.map(rel => stripModuleSyntax(fs.readFileSync(path.join(SRC_DIR, rel), 'utf-8'))).join('\n\n');
  // Relpaths in load-bearing bundle order.
  const MODULES = [
    'page/selectors.js',
    'page/sanitize.js',
    'utils/common.js',
    'domain/price.js',
    'domain/deal-score.js',
    'domain/custom-feed.js',
    'state/idb.js',
    'scanner/cache.js',
    'ui/mini-toggle.js',
    'state/config-store.js',
    'state/config-migrate.js',
    'state/config.js',
    'state/config-sync.js',
    'state/store.js',
    'state/sightings.js',
    'state/activity-log.js',
    'state/net.js',
    'page/adapter.js',
    'page/cards.js',
    'page/card-filters.js',
    'page/product-offers.js',
    'features/category-tree-model.js',
    'features/category-tree-actions.js',
    'features/category-tree.js',
    'ui/popout-dialog.js',
    'ui/sparkline.js',
    'features/discord-recipe.js',
    'utils/ai-cache.js',
    'features/tavily-search.js',
    'features/openrouter-search.js',
    'features/batch-actions.js',
    'features/share-discord.js',
    'page/sort.js',
    'page/feed-refresh.js',
    'features/custom-feed-fetcher.js',
    'features/custom-feed-pool.js',
    'features/dealer-seed.js',
    'features/dealer-catalog.js',
    'scanner/transport.js',
    'scanner/scanner.js',
    'ui/fresh-glow.js',
    'ui/badges/dom-helpers.js',
    'ui/badges/deal-badge.js',
    'ui/badges/deal-verdict.js',
    'ui/badges/card-share.js',
    'ui/badges/card-ai-popover.js',
    'ui/ai-launcher-popover.js',
    'ui/badges/card-dealer.js',
    'ui/badges/card-alarm.js',
    'ui/badges/card-chrome.js',
    'ui/badges.js',
    'ui/toast.js',
    'ui/duplicate-guard.js',
    'ui/diag-modal.js',
    'ui/shell.js',
    'ui/modal-template-sections.js',
    'ui/modal-ai-section.js',
    'ui/modal-template.js',
    'ui/modal-bindings.js',
    'ui/modal-actions.js',
    'ui/modal.js',
    'ui/modal-share-preview.js',
    'ui/calc-preset-data.js',
    'ui/calc-preview.js',
    'ui/toolbar-calc.js',
    'ui/toolbar-filter.js',
    'ui/toolbar.js',
    'features/price-alarm.js',
    'features/batch-runners.js',
    'ui/batch-dialogs.js',
    'ui/batch-popover.js',
    'ui/custom-feed-config.js',
    'ui/custom-feed-controls.js',
    'ui/custom-feed-view.js',
    'ui/floating-cta.js',
    'features/product-detail.js',
  ];
  const banner = r => `// ─── MODULE: src/${r} `.padEnd(79, '─');
  const modulesBlock = MODULES.map(rel => {
    const code = stripModuleSyntax(fs.readFileSync(path.join(SRC_DIR, rel), 'utf-8'));
    const padded = code.split('\n').map(line => line.trim() ? `  ${line}` : line).join('\n');
    return `  ${banner(rel)}\n${padded}`;
  }).join('\n\n');
  const rawAppCode = fs.readFileSync(path.join(SRC_DIR, 'app.js'), 'utf-8');

  // Strip top imports from app.js
  const appCodeClean = stripModuleSyntax(rawAppCode);

  // Extract Userscript metadata header
  const headerMatch = appCodeClean.match(/(\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==)/);
  if (!headerMatch) {
    throw new Error('UserScript metadata header not found in src/app.js');
  }
  const header = headerMatch[1];

  // Version single-source: the @version header is authoritative; the runtime
  // fallback literal in the IIFE body must match it or --check fails.
  const headerVersion = (header.match(/@version\s+(\S+)/) || [])[1];
  const fallbackVersion = (appCodeClean.match(/\|\|\s*'(\d+\.\d+\.\d+)'/) || [])[1];
  if (!headerVersion) throw new Error('No @version found in src/app.js header');
  if (fallbackVersion !== headerVersion) {
    throw new Error(`Version drift: header @version ${headerVersion} but runtime fallback '${fallbackVersion}'. Sync the fallback literal in src/app.js.`);
  }

  // Extract everything after metadata header up to (() => { 'use strict';
  const afterHeader = appCodeClean.slice(headerMatch.index + headerMatch[0].length);
  const iifeIndex = afterHeader.indexOf("(() => {");
  if (iifeIndex === -1) {
    throw new Error("Could not find '(() => {' in src/app.js");
  }

  const topDeclarations = afterHeader.slice(0, iifeIndex).trim();
  const restOfIife = afterHeader.slice(iifeIndex);

  // restOfIife starts with (() => { ... find 'use strict';
  const strictMatch = restOfIife.match(/\(\(\)\s*=>\s*\{\s*['"]use strict['"];?/);
  if (!strictMatch) {
    throw new Error("Could not find 'use strict' inside IIFE");
  }

  const iifeBody = restOfIife.slice(strictMatch.index + strictMatch[0].length).trim();

  // Assemble the bundle
  const bundle = `${header}

// ─── GENERATED BUNDLE - DO NOT EDIT DIRECTLY ─────────────────────────────────
// Source modules are located in src/.
// Built with: node tools/build.js
// ─────────────────────────────────────────────────────────────────────────────

${topDeclarations}

// ─── STYLES ──────────────────────────────────────────────────────────────────
${stylesCode}

(() => {
  'use strict';

${modulesBlock}

  // ─── APPLICATION & LIFECYCLE LOGIC ──────────────────────────────────────────
${iifeBody}
`;

  return bundle;
}

export function transformBetaBundle(bundle, branch) {
  const b = typeof branch === 'string' ? branch.trim() : '';
  if (!b || b === 'main' || b === 'HEAD' || /\s/.test(b)) {
    throw new Error(`Invalid beta branch "${branch}". Use a non-main branch name (or pass --branch=<name>).`);
  }
  const encodedBranch = b.split('/').map(encodeURIComponent).join('/');
  const headerMatch = bundle.match(/(\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==)/);
  if (!headerMatch) {
    throw new Error('UserScript metadata header not found in bundle');
  }
  const origHeader = headerMatch[1];
  const versionMatch = origHeader.match(/^\/\/\s*@version\s+(\S+)$/m);
  if (!versionMatch) {
    throw new Error('No @version found in bundle header');
  }
  const baseVersion = versionMatch[1];
  const betaVersion = baseVersion.endsWith('-beta') ? baseVersion : `${baseVersion}-beta`;
  const betaUrl = `https://raw.githubusercontent.com/tazztone/userscripts/${encodedBranch}/toppreise/toppreise.beta.user.js`;

  let nextHeader = origHeader;
  if (!/^\/\/\s*@name\s+/m.test(nextHeader)) {
    throw new Error('No @name found in bundle header');
  }
  nextHeader = nextHeader.replace(/^(\/\/\s*@name\s+)(?!\[Beta\]\s)(.+)$/m, '$1[Beta] $2');
  if (!/^\/\/\s*@name\s+\[Beta\]\s/m.test(nextHeader)) {
    throw new Error('Failed to prefix @name with [Beta]');
  }
  nextHeader = nextHeader.replace(/^(\/\/\s*@version\s+)\S+$/m, `$1${betaVersion}`);
  if (!/^\/\/\s*@updateURL\s+\S+$/m.test(nextHeader)) {
    throw new Error('No @updateURL found in bundle header');
  }
  nextHeader = nextHeader.replace(/^(\/\/\s*@updateURL\s+)\S+$/m, `$1${betaUrl}`);
  if (!/^\/\/\s*@downloadURL\s+\S+$/m.test(nextHeader)) {
    throw new Error('No @downloadURL found in bundle header');
  }
  nextHeader = nextHeader.replace(/^(\/\/\s*@downloadURL\s+)\S+$/m, `$1${betaUrl}`);

  const beforeHeader = bundle.slice(0, headerMatch.index);
  const afterHeader = bundle.slice(headerMatch.index + origHeader.length);
  const escapedBase = baseVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fallbackRe = new RegExp(`(\\|\\|\\s*')${escapedBase}(')`);
  if (!fallbackRe.test(afterHeader)) {
    throw new Error(`Runtime version fallback '${baseVersion}' not found in bundle body`);
  }
  const nextBody = afterHeader.replace(fallbackRe, `$1${betaVersion}$2`);
  return `${beforeHeader}${nextHeader}${nextBody}`;
}

function resolveBetaBranch(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--branch=')) return arg.slice('--branch='.length);
    if (arg === '--branch' && i + 1 < argv.length) return argv[i + 1];
  }
  return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: TOPPREISE_DIR,
    encoding: 'utf-8'
  }).trim();
}

function main() {
  const isCheckMode = process.argv.includes('--check');
  const isBetaMode = process.argv.includes('--beta');

  if (isBetaMode) {
    const branch = resolveBetaBranch(process.argv);
    console.log(`🔨 Assembling Toppreise Beta Userscript bundle (branch: ${branch})...`);
    const baseBundle = buildBundle();
    const betaBundle = transformBetaBundle(baseBundle, branch);

    try {
      new vm.Script(betaBundle, { filename: 'toppreise.beta.user.js' });
    } catch (err) {
      console.error('❌ Syntax validation failed on generated beta bundle:');
      console.error(err.message);
      process.exit(1);
    }

    const bundleSizeKb = (Buffer.byteLength(betaBundle, 'utf-8') / 1024).toFixed(2);
    const bundleLines = betaBundle.split('\n').length;
    const betaVersion = (betaBundle.match(/^\/\/\s*@version\s+(\S+)$/m) || [])[1];
    const betaUrl = (betaBundle.match(/^\/\/\s*@downloadURL\s+(\S+)$/m) || [])[1];

    if (isCheckMode) {
      if (!fs.existsSync(BETA_OUTPUT_FILE)) {
        console.error(`❌ Beta output file ${BETA_OUTPUT_FILE} does not exist.`);
        process.exit(1);
      }
      const currentOnDisk = fs.readFileSync(BETA_OUTPUT_FILE, 'utf-8');
      if (currentOnDisk !== betaBundle) {
        console.error('❌ Drift detected! toppreise.beta.user.js does not match beta build output.');
        console.error('Run "node tools/build.js --beta" to regenerate the beta bundle.');
        process.exit(1);
      }
      console.log(`✅ Beta build check passed! toppreise.beta.user.js is up-to-date (v${betaVersion}, ${bundleLines} lines, ${bundleSizeKb} KB).`);
      return;
    }

    const tmpFile = `${BETA_OUTPUT_FILE}.tmp.${process.pid}.${Date.now()}`;
    try {
      fs.writeFileSync(tmpFile, betaBundle, 'utf-8');
      fs.renameSync(tmpFile, BETA_OUTPUT_FILE);
    } catch (err) {
      try { fs.unlinkSync(tmpFile); } catch {}
      throw err;
    }
    console.log(`✅ Successfully generated ${path.relative(process.cwd(), BETA_OUTPUT_FILE)}:`);
    console.log(`   • Version: v${betaVersion}`);
    console.log(`   • Branch : ${branch}`);
    console.log(`   • Size   : ${bundleSizeKb} KB`);
    console.log(`   • Lines  : ${bundleLines}`);
    console.log(`   • Install: ${betaUrl}`);
    return;
  }

  console.log('🔨 Assembling Toppreise Userscript bundle...');
  const bundle = buildBundle();

  // Syntax validation (no execution, no tmp file, no child process).
  try {
    new vm.Script(bundle, { filename: 'toppreise.user.js' });
  } catch (err) {
    console.error('❌ Syntax validation failed on generated bundle:');
    console.error(err.message);
    process.exit(1);
  }

  const bundleSizeKb = (Buffer.byteLength(bundle, 'utf-8') / 1024).toFixed(2);
  const bundleLines = bundle.split('\n').length;

  if (isCheckMode) {
    if (!fs.existsSync(OUTPUT_FILE)) {
      console.error(`❌ Output file ${OUTPUT_FILE} does not exist.`);
      process.exit(1);
    }
    const currentOnDisk = fs.readFileSync(OUTPUT_FILE, 'utf-8');
    if (currentOnDisk !== bundle) {
      console.error('❌ Drift detected! toppreise.user.js does not match src/ modules.');
      console.error('Run "node tools/build.js" to regenerate the bundle.');
      process.exit(1);
    }
    if (fs.existsSync(DEMO_BUNDLE_FILE)) {
      const demoOnDisk = fs.readFileSync(DEMO_BUNDLE_FILE, 'utf-8');
      if (demoOnDisk !== bundle) {
        console.error('❌ Drift detected! site/demo/toppreise.user.js does not match bundle.');
        console.error('Run "node tools/build.js" to regenerate the bundle.');
        process.exit(1);
      }
    }
    console.log(`✅ Build check passed! toppreise.user.js is up-to-date (${bundleLines} lines, ${bundleSizeKb} KB).`);
    return;
  }

  const tmpFile = `${OUTPUT_FILE}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpFile, bundle, 'utf-8');
    fs.renameSync(tmpFile, OUTPUT_FILE);
    if (fs.existsSync(path.dirname(DEMO_BUNDLE_FILE))) {
      const demoTmp = `${DEMO_BUNDLE_FILE}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(demoTmp, bundle, 'utf-8');
      fs.renameSync(demoTmp, DEMO_BUNDLE_FILE);
    }
  } catch (err) {
    try { fs.unlinkSync(tmpFile); } catch {}
    throw err;
  }
  console.log(`✅ Successfully generated ${path.relative(process.cwd(), OUTPUT_FILE)}:`);
  console.log(`   • Size : ${bundleSizeKb} KB`);
  console.log(`   • Lines: ${bundleLines}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main();
