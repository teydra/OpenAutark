// Structure guards for src/ (npm run boundaries; part of npm run check):
// - the layer import rules from docs/ARCHITECTURE.md §2:
//   shared → nothing outside shared · runtime → shared (+ node) · main/preload → shared (+ electron)
//   ui → shared (+ browser libs). Nobody imports ui except the ui build;
// - oversized files (soft limit 300 lines, hard limit 450) so modules stay small (a *.generated.ts is written by a
//   script and read by nobody: no size limit);
// - the wf terminal client's own rules (C7) and shared code without platform globals (SM10);
// - F08: modules nothing imports (orphans – unreachable from ENTRIES, stylesheets through their
//   @import chain; relative imports that point at no module fail too), stylesheets without a
//   single rule, and source files whose leading comment has no "Owns:" line (db/migrations are
//   SQL text and exempt). Imports are statements: import-like text in strings or comments is none;
// - bridges (src/runtime/bridge/*, one-time conversions of older data): each names the release it ships in
//   ("bridge 0.3.16" in its leading comment) and is due two releases later – a warning names one that is due, counted
//   from the newer of package.json's version and the newest bridge, and one that names no release.
//   The update floor (Einfach-Runde 2, 30.11.2026): an install updates from 0.3.21 or newer; phones and linked devices
//   older than that are not served by compat code. Code only an older version needs is deleted, not kept; a conversion
//   that must stay lives here with its release (the release it first ships in), so this check says when it is due.
// The checkers work on an in-memory tree { 'src/…' posix path → text } and are exported for
// test/unit/scripts/check-boundaries.test.ts; run as a script it checks this package's src/.
// Owns: these structure rules, ENTRIES and KNOWN_ORPHANS. Never: changes or deletes a file.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const posix = path.posix;
const layers = ['shared', 'host', 'runtime', 'main', 'preload', 'ui'];
const allowed = {
  shared: ['shared'],
  host: ['shared', 'host'],
  runtime: ['shared', 'host', 'runtime'],
  main: ['shared', 'host', 'main'],
  preload: ['shared', 'preload'],
  ui: ['shared', 'ui'],
};
const forbiddenPackages = {
  shared: [/^node:/, /^electron/, /^preact/],
  host: [/^electron/, /^preact/],
  runtime: [/^electron$/, /^preact/],
  ui: [/^node:/, /^electron/],
};

/** Modules that start a graph: the bundle entries of scripts/build.mjs and files loaded by path. */
export const ENTRIES = [
  'src/main/index.ts',
  'src/preload/index.ts',
  'src/runtime/entry-electron.ts',
  'src/runtime/cli.ts',
  'src/runtime/engines/codex/release.ts', // release validation imported by scripts/codex-watch.mjs
  'src/runtime/wf-cli/wf.ts',
  'src/ui/main.tsx',
  'src/ui/pwa/sw.ts',
  'src/ui/sandbox/wf.ts',
  'src/ui/lib/pcm-worklet.ts', // D13: the microphone's AudioWorklet module, bundled as its own file (app/ui/pcm-worklet.js)
  'src/ui/preview/page.ts', // 17.11.2026: the video preview window's page with mediabunny inside (app/media-preview-page.js, main/media-preview.ts)
  'src/ui/hosted/shell.ts', // the iPhone web app's shell (apps/website/src/app/shell.js, scripts/hosted-bundle.mjs)
  'src/ui/hosted/sw.ts', // its service worker (apps/website/src/app/sw.js)
  'src/runtime/devices/sleeper-main.ts', // 19.11.2026: the wake helper (app/sleeper.mjs, main/sleeper.ts)
  'src/ui/tour/phone-page.tsx', // the Android app's feedback video page (assets/tour.html, scripts/tour-page.mjs)
  'src/ui/tour/phone-page.css', // its stylesheet, bundled into the same page
  'src/shared/model/browser-export.ts', // the guided browser export driven for real on a throwaway profile (scripts/browser-export-guided.mjs)
  'src/runtime/secrets/browser-export-guided.ts', // … the same wait the app runs
];

// Synthetic range graph: checked separately, not in any app entry or bundle.
const HELD_SYNTHETIC_ENTRY = 'src/runtime/ranges/service.ts';

/** Modules nothing imports yet, on purpose, with the reason. Warned about, never silently ignored. */
export const KNOWN_ORPHANS = {
  'src/ui/hosted/personal-todo-session.ts': 'Rebuild C 31.1.3: hosted test harness only, pending the app boundary gate',
  'src/ui/lib/personal-todo-projection.ts': 'Rebuild C 31.1.3: standalone projection pending the app boundary gate',
  'src/runtime/scope.ts': 'Rebuild A step 0: tested tag API only; remove when a production tag reader lands',
};

// Bundled only by test/e2e/company-calendar.test.mjs. Only these five modules can
// rely on the fixture for coverage. Shared helpers still need a production caller.
const COMPANY_FIXTURE = 'test/fixtures/company-calendar/main.tsx';
const COMPANY_ONLY = [
  'src/runtime/calendar/company-overlay.ts',
  'src/runtime/context/company-work-candidate.ts',
  'src/shared/model/company-calendar.ts',
  'src/ui/tasks/CompanyCalendar.tsx',
  'src/ui/tasks/company-layer.ts',
];

// Exact project edges, including re-exports and types. Unlisted modules are leaves.
const COMPANY_IMPORTS = {
  [COMPANY_FIXTURE]: [...COMPANY_ONLY, 'src/ui/tasks/when-text.ts'],
  'src/runtime/calendar/company-overlay.ts': ['src/shared/model/company-calendar.ts', 'src/shared/model/day-settings.ts', 'src/shared/text/when.ts'],
  'src/ui/tasks/CompanyCalendar.tsx': ['src/shared/model/company-calendar.ts', 'src/ui/tasks/when-text.ts'],
  'src/ui/tasks/company-layer.ts': ['src/shared/model/company-calendar.ts', 'src/shared/text/when.ts', 'src/ui/tasks/calendar-model.ts'],
  'src/ui/tasks/when-text.ts': ['src/shared/model/day-settings.ts', 'src/shared/text/when.ts'],
  'src/shared/model/day-settings.ts': ['src/shared/text/when.ts'],
  'src/shared/text/when.ts': ['src/shared/text/durations.ts', 'src/shared/model/day-settings.ts'],
  'src/ui/tasks/calendar-model.ts': [
    'src/shared/model/calendar.ts', 'src/shared/ids.ts', 'src/shared/model/day-settings.ts', 'src/shared/model/tasks.ts',
    'src/shared/text/when.ts', 'src/ui/tasks/when-text.ts', 'src/ui/tasks/page-model.ts',
  ],
  'src/ui/tasks/page-model.ts': [
    'src/shared/ids.ts', 'src/shared/model/origin.ts', 'src/shared/model/people.ts', 'src/shared/model/todo-later.ts',
    'src/shared/model/tasks.ts', 'src/shared/model/waiting-cards.ts', 'src/ui/tasks/when-text.ts',
  ],
  'src/shared/model/calendar.ts': ['src/shared/model/tasks.ts'],
  'src/shared/model/tasks.ts': ['src/shared/blocks/catalog.ts', 'src/shared/model/chat.ts', 'src/shared/model/origin.ts', 'src/shared/ids.ts'],
  'src/shared/blocks/catalog.ts': ['src/shared/ids.ts', 'src/shared/model/tasks.ts'],
  'src/shared/model/chat.ts': ['src/shared/text/step-label.ts', 'src/shared/voice/marks.ts'],
  'src/shared/model/origin.ts': ['src/shared/model/splits.ts'],
  'src/shared/model/people.ts': ['src/shared/model/org.ts'],
  'src/shared/model/todo-later.ts': ['src/shared/ids.ts', 'src/shared/model/tasks.ts'],
  'src/shared/model/waiting-cards.ts': ['src/shared/ids.ts', 'src/shared/model/ask-view.ts', 'src/shared/model/tasks.ts'],
  'src/shared/model/ask-view.ts': ['src/shared/blocks/catalog.ts', 'src/shared/model/tasks.ts'],
  'src/shared/model/splits.ts': ['src/shared/model/runs.ts', 'src/shared/model/origin.ts'],
  'src/shared/model/runs.ts': ['src/shared/model/origin.ts'],
};

// Existing erased declarations only. Never follow a provider module or permit a value import.
const PROVIDER_TYPES = {
  'src/shared/model/org.ts': "import type { ModelPolicy } from './providers.ts';",
  'src/shared/model/splits.ts': "import type { Effort, EngineId } from './providers.ts';",
  'src/shared/model/runs.ts': "import type { Effort, EngineId } from './providers.ts';",
};

const MODULE = /\.(?:ts|tsx|mjs|css)$/;
// Statements only: an import or export at the start of a line, so import-like text in a string
// or a comment is no import; dynamic import() anywhere except on comment lines.
const STATIC_IMPORT = /^\s*(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]/gm;
const SIDE_EFFECT_IMPORT = /^\s*import\s+['"]([^'"]+)['"]/gm;
const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g;
// A relative import with one of these endings (or none) must point at a module in the tree.
const MODULE_SPEC = /(?:^|\/)[^/.]+$|\.(?:ts|tsx|mjs|js|css)$/;
const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** A module (script or stylesheet) the graph checks look at; type declarations are not. */
export const isModule = (file) => MODULE.test(file) && !file.endsWith('.d.ts');

/** Every import specifier of a script (static, re-export, side-effect, dynamic) or stylesheet. */
export function importSpecs(file, text) {
  if (file.endsWith('.css')) return [...stripCssComments(text).matchAll(CSS_IMPORT)].map((match) => match[1]);
  const code = text.split('\n').filter((line) => !COMMENT_LINE.test(line)).join('\n');
  return [STATIC_IMPORT, SIDE_EFFECT_IMPORT, DYNAMIC_IMPORT].flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1]));
}

/** The tree file a relative specifier points at (.ts/.tsx/index.ts tried, `.js` read as `.ts`), if any. */
export function resolveSpec(from, spec, files) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const stem = base.replace(/\.js$/, '');
  return [base, `${stem}.ts`, `${stem}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => files.has(candidate));
}

// Keep comments and quoted text out of the statement matcher. Use a placeholder
// for each literal so a comment cannot supply the target of an import.
function companySpecs(file, text, problems) {
  const literals = [];
  const tokens = /(?<!\\)\/\/[^\r\n]*|(?<!\\)\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g;
  const code = text.replace(tokens, (token) => {
    // Never discard a possible statement inside an ambiguous multiline token.
    if (token.split('\n').slice(1).some((line) => !COMMENT_LINE.test(line) && /\b(?:import|export|require)\b/.test(line))) {
      problems.push(`${file}: ambiguous company fixture import`);
    }
    if (token.startsWith('/')) return ' ';
    if (token.startsWith('`')) {
      if (token.includes('${') && /\b(?:import|require)\b/.test(token)) problems.push(`${file}: unsupported company fixture import in template`);
      return 'template';
    }
    literals.push(token.slice(1, -1));
    return `'${literals.length - 1}'`;
  });
  const specs = importSpecs(file, code);
  const statements = code.match(/\bimport\b|\bexport\s*(?:type\s*)?(?:\*|\{[^}]*\}\s*from\b)/g) ?? [];
  if (statements.length !== specs.length || /\brequire\b/.test(code)) {
    problems.push(`${file}: unsupported company fixture import (use one literal import per line)`);
  }
  // Regex literals can look like comment delimiters. Keep every edge the
  // standard checker sees as well, even when the two readings disagree.
  return new Set([...importSpecs(file, text), ...specs.map((index) => literals[index] ?? '')]);
}

/** Check the fixture independently, even where it shares a helper with the app. */
function companyFixtureModules(files, problems) {
  if (!files.has(COMPANY_FIXTURE)) return new Set();
  for (const [file, text] of files) {
    if (!file.startsWith('src/') || !text.includes('company-calendar/')) continue;
    for (const spec of companySpecs(file, text, problems)) {
      if (spec.startsWith('.') && resolveSpec(file, spec, files) === COMPANY_FIXTURE) {
        problems.push(`${file}: imports ${spec} (company fixture is test-only)`);
      }
    }
  }
  const seen = new Set([COMPANY_FIXTURE]);
  for (const file of seen) {
    let text = files.get(file);
    if (PROVIDER_TYPES[file] && files.has('src/shared/model/providers.ts')) {
      text = text.split('\n').filter((line) => line.trim() !== PROVIDER_TYPES[file]).join('\n');
    }
    for (const spec of companySpecs(file, text, problems)) {
      if (!spec.startsWith('.')) {
        if (file === COMPANY_FIXTURE && spec === 'preact') continue;
        if (file === 'src/ui/tasks/CompanyCalendar.tsx' && spec === 'preact/hooks') continue;
        problems.push(`${file}: imports package ${spec} (not allowed in company fixture)`);
        continue;
      }
      const target = resolveSpec(file, spec, files);
      if (!target) problems.push(`${file}: imports ${spec} (unresolved company fixture dependency)`);
      else if (!COMPANY_IMPORTS[file]?.includes(target)) problems.push(`${file}: imports ${spec} (not allowed in company fixture)`);
      else seen.add(target);
    }
  }
  return seen;
}

/** Modules no entry reaches through relative imports (sorted). Targets not in the tree are skipped. */
export function orphanModules(files, entries = ENTRIES) {
  const seen = new Set();
  const stack = entries.filter((entry) => files.has(entry));
  while (stack.length) {
    const file = stack.pop();
    if (file === COMPANY_FIXTURE || seen.has(file)) continue;
    seen.add(file);
    for (const spec of importSpecs(file, files.get(file))) {
      const target = spec.startsWith('.') ? resolveSpec(file, spec, files) : undefined;
      if (target) stack.push(target);
    }
  }
  return [...files.keys()].filter((file) => file !== COMPANY_FIXTURE && isModule(file) && !seen.has(file)).sort();
}

/** Relative imports of a module under src that point at no module there (sorted by file). */
export function unresolvedImports(files) {
  const found = [];
  for (const [file, text] of files) {
    if (!isModule(file)) continue;
    for (const spec of importSpecs(file, text)) {
      if (!spec.startsWith('.') || !MODULE_SPEC.test(spec) || resolveSpec(file, spec, files)) continue;
      if (posix.normalize(posix.join(posix.dirname(file), spec)).startsWith('src/')) found.push({ file, spec });
    }
  }
  return found.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : 0));
}

/** Stylesheets with nothing but comments and whitespace. */
export function emptyStylesheets(files) {
  return [...files].filter(([file, text]) => file.endsWith('.css') && !stripCssComments(text).trim()).map(([file]) => file).sort();
}

/** The comment block a file starts with (line or block comments, a shebang skipped). */
export function leadingComment(text) {
  const lines = [];
  let inBlock = false;
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (inBlock) { lines.push(line); if (trimmed.includes('*/')) inBlock = false; continue; }
    if (!lines.length && (!trimmed || trimmed.startsWith('#!'))) continue;
    if (trimmed.startsWith('//')) { lines.push(line); continue; }
    if (trimmed.startsWith('/*')) { lines.push(line); inBlock = !trimmed.slice(2).includes('*/'); continue; }
    break;
  }
  return lines.join('\n');
}

/** Modules whose leading comment has no "Owns:" line (db migrations are exempt). */
export function missingOwnsHeaders(files) {
  return [...files]
    .filter(([file, text]) => isModule(file) && !file.startsWith('src/runtime/db/migrations/') && !/\bOwns:/.test(leadingComment(text)))
    .map(([file]) => file).sort();
}

// SM10: shared code runs in every layer (node runtime, Electron main, the browser/phone page –
// e.g. the voice conversation's state machine), so it touches no platform global and starts no
// timer itself (both are injected). Comments and string literals do not count.
const codeOnly = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\s.*$/gm, '')
  .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, "''");
const platformGlobal = /\b(?:process|Buffer|document|navigator|localStorage|sessionStorage|window)\s*\.|\brequire\s*\(|\b(?:setTimeout|setInterval|setImmediate)\s*\(/g;
// C7: the wf terminal client (src/runtime/wf-cli, its own bundle app/wf.mjs) is a plain RPC client:
// it imports src/shared and its own folder only (packages: node: builtins only), and nothing in
// src imports it.
const cliDir = 'src/runtime/wf-cli/';
// 3.1.161 (PHONE-ANSWER-DESIGN.md): a phone caller is a stranger – the phone leg (src/runtime/calls/phone/) gets narrow
// injected inputs, never the runtime's services, a chat, a task, the agent dispatcher, the call rows or the chat voice.
const phoneDir = 'src/runtime/calls/phone/';
const PHONE_FORBIDDEN = [/^src\/runtime\/chat\//, /^src\/runtime\/tasks\//, /^src\/runtime\/contracts(\.ts|\/)/, /^src\/runtime\/calls\/live\/(bridge|voice-events)\.ts$/, /^src\/runtime\/calls\/call-log\.ts$/, /^src\/runtime\/calls\/voice\/voice-calls\.ts$/];

/** Layer imports, file sizes, the wf-cli rules and shared code's platform globals. */
export function layerProblems(files) {
  const problems = [];
  const warnings = [];
  for (const [file, text] of files) {
    const layer = file.split('/')[1];
    if (!file.startsWith('src/') || !layers.includes(layer) || !/\.(?:ts|tsx|mjs)$/.test(file)) continue;
    const lines = file.endsWith('.generated.ts') ? 0 : text.split('\n').length;
    if (lines > 450) problems.push(`${file}: ${lines} lines (hard limit 450 – split it)`);
    else if (lines > 300) warnings.push(`${file}: ${lines} lines (soft limit 300)`);
    const inCli = file.startsWith(cliDir);
    for (const spec of importSpecs(file, text)) {
      if (/^(node:)?child_process$/.test(spec) && file !== 'src/host/child-process.ts') {
        problems.push(`${file}: import subprocess APIs from src/host/child-process.ts (no Windows console)`);
      }
      if (!spec.startsWith('.')) {
        for (const pattern of forbiddenPackages[layer] ?? []) {
          if (pattern.test(spec)) problems.push(`${file}: imports package ${spec} (not allowed in ${layer})`);
        }
        if (inCli && !spec.startsWith('node:')) problems.push(`${file}: imports package ${spec} (wf-cli: node: builtins only)`);
        continue;
      }
      const target = posix.normalize(posix.join(posix.dirname(file), spec));
      const targetLayer = target.startsWith('src/') ? target.split('/')[1] : undefined;
      if (layers.includes(targetLayer) && !allowed[layer].includes(targetLayer)) problems.push(`${file}: imports ${spec} (${layer} → ${targetLayer} not allowed)`);
      if (inCli && !target.startsWith(cliDir) && !target.startsWith('src/shared/')) problems.push(`${file}: imports ${spec} (wf-cli may import shared and wf-cli only)`);
      if (!inCli && target.startsWith(cliDir)) problems.push(`${file}: imports ${spec} (wf-cli is a separate bundle; nothing imports it)`);
      if (file.startsWith(phoneDir) && PHONE_FORBIDDEN.some((rule) => rule.test(target))) problems.push(`${file}: imports ${spec} (the phone leg gets injected inputs only – no services, chats, tasks, dispatcher or call rows)`);
    }
    if (layer === 'shared') {
      for (const match of codeOnly(text).matchAll(platformGlobal)) {
        problems.push(`${file}: uses ${match[0].replace(/\s*[.(]$/, '')} (shared runs in every layer – inject it)`);
      }
    }
  }
  return { problems, warnings };
}

const BRIDGE_DIR = 'src/runtime/bridge/';
const BRIDGE_RELEASE = /\bbridge (\d+)\.(\d+)\.(\d+)\b/i;
const releaseOf = (text) => text?.match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1, 4).map(Number);
const newer = (a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

/** Bridges two releases past the one they ship in (or naming none); `version`: this package's (package.json). */
export function bridgeWarnings(files, version) {
  const bridges = [...files].filter(([file]) => file.startsWith(BRIDGE_DIR) && isModule(file))
    .map(([file, text]) => ({ file, release: leadingComment(text).match(BRIDGE_RELEASE)?.slice(1, 4).map(Number) }));
  const now = [releaseOf(version), ...bridges.map((bridge) => bridge.release)].filter(Boolean).sort(newer).at(-1);
  const warnings = [];
  for (const { file, release } of bridges.sort((a, b) => (a.file < b.file ? -1 : 1))) {
    if (!release) { warnings.push(`${file}: names no release (write "bridge <version>" in its leading comment)`); continue; }
    const due = release[0] === now[0] && release[1] === now[1] ? now[2] - release[2] >= 2 : newer(now, release) > 0;
    if (due) warnings.push(`${file}: bridge ${release.join('.')} – two releases past it (${now.join('.')}), delete it with its calls`);
  }
  return warnings;
}

/** All checks over one tree: problems fail the run, warnings are printed. */
export function checkTree(files, options = {}) {
  const entries = options.entries ?? ENTRIES;
  const known = options.knownOrphans ?? KNOWN_ORPHANS;
  const { problems, warnings } = layerProblems(files);
  const company = companyFixtureModules(files, problems);
  warnings.push(...bridgeWarnings(files, options.version));
  for (const entry of entries) if (!files.has(entry)) problems.push(`${entry}: entry not found (update ENTRIES in scripts/check-boundaries.mjs)`);
  const held = !options.entries && files.has(HELD_SYNTHETIC_ENTRY);
  if (held) {
    const appOrphans = new Set(orphanModules(files, entries));
    for (const file of files.keys()) {
      if ((file.startsWith('src/runtime/ranges/') || file === 'src/runtime/store/ranges.ts') && !appOrphans.has(file)) {
        problems.push(`${file}: synthetic-only history tagging must not be reachable from an app entry (provenance hold)`);
      }
    }
  }
  const orphans = orphanModules(files, held ? [...entries, HELD_SYNTHETIC_ENTRY] : entries);
  for (const file of orphans) {
    if (COMPANY_ONLY.includes(file) && company.has(file)) continue;
    if (known[file]) warnings.push(`${file}: imported by nothing (known: ${known[file]})`);
    else problems.push(`${file}: imported by nothing – import it where it is used, or add it to ENTRIES if something loads it by path`);
  }
  for (const file of Object.keys(known)) {
    if (files.has(file) && !orphans.includes(file)) warnings.push(`${file}: imported now – drop it from KNOWN_ORPHANS`);
  }
  for (const { file, spec } of unresolvedImports(files)) problems.push(`${file}: imports ${spec} (no such module under src)`);
  for (const file of emptyStylesheets(files)) problems.push(`${file}: no CSS rule outside comments (fill it or drop its @import)`);
  for (const file of missingOwnsHeaders(files)) problems.push(`${file}: no "Owns:" line in its header comment`);
  return { problems, warnings };
}

/** Read src and the one isolated fixture. Other tests cannot supply dependencies. */
export async function readTree(root) {
  const files = new Map();
  files.set(COMPANY_FIXTURE, await readFile(path.join(root, COMPANY_FIXTURE), 'utf8'));
  for (const entry of await readdir(path.join(root, 'src'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !MODULE.test(entry.name)) continue;
    const full = path.join(entry.parentPath, entry.name);
    files.set(path.relative(root, full).split(path.sep).join('/'), await readFile(full, 'utf8'));
  }
  return files;
}

// Run as a script (node ≥ 24 sets import.meta.main); importing it for the tests checks nothing.
if (import.meta.main) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const { problems, warnings } = checkTree(await readTree(root), { version });
  for (const warning of warnings) console.warn('warn ', warning);
  if (problems.length) {
    for (const problem of problems) console.error('error', problem);
    process.exit(1);
  }
  console.log(`boundaries ok (${warnings.length} warnings)`);
}
