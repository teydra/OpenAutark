// F08 – the structure guards of scripts/check-boundaries.mjs on small in-memory trees: orphan
// modules (reached from the entries through imports, re-exports, side-effect and dynamic imports
// and @import chains; known orphans warn, stale ones too; import-like text in strings and comments
// is no import; a missing target is reported, not followed), stylesheets without a rule, the
// "Owns:" line in the leading comment (migrations and type declarations exempt), bridges two releases past the one
// they ship in, and the layer, size, wf-cli and shared-globals rules it already had. On the real package: ENTRIES exist and
// cover every bundle entry of scripts/build.mjs and every src module a script imports.
// Owns: these assertions only. Never: writes files or runs the script as a process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bridgeWarnings, checkTree, emptyStylesheets, ENTRIES, importSpecs, KNOWN_ORPHANS, layerProblems, leadingComment, missingOwnsHeaders,
  orphanModules, readTree, resolveSpec, unresolvedImports,
} from '../../../scripts/check-boundaries.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HEADER = '// What this is.\n// Owns: it. Never: more.\n';
const tree = (files: Record<string, string>) => new Map(Object.entries(files));

function app(extra: Record<string, string> = {}) {
  return tree({
    'src/ui/main.tsx': `${HEADER}import { a } from './a.ts';\nimport './styles/index.css';\nconst lazy = () => import('./lazy.tsx');\n`,
    'src/ui/a.ts': `${HEADER}export { b } from './lib/b.ts';\nimport type { T } from '../shared/t.ts';\nimport { c } from './c';\n`,
    'src/ui/lib/b.ts': `${HEADER}export const b = 1;\n`,
    'src/ui/c.ts': `${HEADER}export const c = 1;\n`,
    'src/shared/t.ts': `${HEADER}export type T = 1;\n`,
    'src/ui/lazy.tsx': `${HEADER}export default 1;\n`,
    'src/ui/styles/index.css': '/* Entry.\n   Owns: order. Never: rules. */\n@import "./base.css";\n/* @import "./ghost.css"; */\n',
    'src/ui/styles/base.css': '/* Base. Owns: base. Never: areas. */\na { color: inherit; }\n',
    'src/ui/env.d.ts': 'declare const x: 1;\n',
    ...extra,
  });
}
const ENTRY = ['src/ui/main.tsx'];

const fixture = 'test/fixtures/company-calendar/main.tsx';
const overlay = 'src/runtime/calendar/company-overlay.ts';
const candidate = 'src/runtime/context/company-work-candidate.ts';
const calendar = 'src/shared/model/company-calendar.ts';
const controls = 'src/ui/tasks/CompanyCalendar.tsx';
const layer = 'src/ui/tasks/company-layer.ts';

test('only the five exact company modules can rely on fixture imports', () => {
  const files = tree({
    'src/ui/main.tsx': HEADER,
    [fixture]: HEADER + [
      "import { render } from 'preact';",
      "import '../../../src/runtime/calendar/company-overlay.js';",
      "import { copy } from '../../../src/runtime/context/company-work-candidate.ts';",
      "import '../../../src/ui/tasks/CompanyCalendar.tsx';",
      "import '../../../src/ui/tasks/company-layer';",
    ].join('\n'),
    [overlay]: HEADER + "import type { Day } from '../../shared/model/company-calendar.ts';",
    [candidate]: HEADER,
    [calendar]: HEADER,
    [controls]: HEADER + "import { useId } from 'preact/hooks';",
    [layer]: HEADER,
  });
  assert.ok(!ENTRIES.includes(fixture));
  assert.deepEqual(orphanModules(files), [overlay, candidate, calendar, controls, layer]);
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, []);

  // Even an allowed helper needs a real caller. A sibling has no exception at all.
  files.set('src/ui/tasks/when-text.ts', HEADER);
  files.set('src/ui/tasks/company-layer-extra.ts', HEADER);
  files.set(controls, HEADER + "import './when-text.ts';\nimport './company-layer-extra.ts';");
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, [
    `${controls}: imports ./company-layer-extra.ts (not allowed in company fixture)`,
    'src/ui/tasks/company-layer-extra.ts: imported by nothing – import it where it is used, or add it to ENTRIES if something loads it by path',
    'src/ui/tasks/when-text.ts: imported by nothing – import it where it is used, or add it to ENTRIES if something loads it by path',
  ]);
  files.set(overlay, HEADER);
  assert.ok(checkTree(files, { entries: ENTRY }).problems.some((p) => p.startsWith(`${calendar}: imported by nothing`)));
});

test('the company fixture rejects shell, provider, cross-fixture, unlisted and missing imports', () => {
  const files = tree({
    'src/ui/main.tsx': HEADER,
    'src/runtime/providers/client.ts': HEADER,
    'src/shared/unrelated.ts': HEADER,
    'test/fixtures/other/main.tsx': HEADER,
  });
  for (const spec of [
    '../../../src/ui/main.tsx', '../../../src/runtime/providers/client.ts', '../../../src/shared/unrelated.ts',
    '../other/main.tsx', '../missing/main.tsx', './missing.json', '../../../src/ui/tasks/company-layer.ts',
    'node:fs', 'electron', 'preact/compat', 'preact/hooks', 'other-package',
  ]) {
    files.set(fixture, HEADER + `import '${spec}';`);
    const { problems } = checkTree(files, { entries: ENTRY });
    assert.ok(problems.some((p) => p.startsWith(fixture) && p.includes(spec) && p.includes('company fixture')), spec);
    assert.ok(problems.some((p) => p.startsWith('src/shared/unrelated.ts: imported by nothing')));
  }
});

test('company restrictions follow shared helpers even when the app also imports them', () => {
  const helper = 'src/ui/tasks/when-text.ts';
  const files = tree({
    'src/ui/main.tsx': HEADER + "import './tasks/when-text.ts';",
    [fixture]: HEADER + "import '../../../src/ui/tasks/CompanyCalendar.tsx';",
    [controls]: HEADER + "export { dateText } from './when-text.ts';",
    [helper]: HEADER,
  });
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, []);
  for (const statement of [
    "export * from '../main.tsx';",
    "import type { T } from '../../../test/fixtures/other/main.tsx';",
    "import '../../../outside';",
    "const lazy = () => import('other-package');",
    "import 'preact';",
    "const lazy = (name) => import(name);",
    "const mod = require('other-package');",
    'const label = `result: ${require("other-package")}`;',
    'const label = `result: ${import(name)}`;',
    "export*from'other-package';",
    "const n = 1; import 'other-package';",
    "/* lazy */ import('other-package');",
  ]) {
    files.set(helper, HEADER + statement);
    const { problems } = checkTree(files, { entries: ENTRY });
    assert.ok(problems.some((p) => p.startsWith(helper) && p.includes('company fixture')), statement);
  }
});

test('comments cannot supply a permitted target for a different company import', () => {
  const files = tree({
    'src/ui/main.tsx': HEADER,
    [fixture]: HEADER + 'import * as other /* moved from "preact" */ from "../other/main.tsx";',
  });
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, [
    `${fixture}: imports ../other/main.tsx (unresolved company fixture dependency)`,
  ]);
  files.set(fixture, HEADER + "import '../../../src/ui/tasks/CompanyCalendar.tsx';");
  for (const spec of ['../main.tsx', 'other-package', '../../../test/fixtures/other/main.tsx']) {
    files.set(controls, HEADER + `export * /* formerly from "preact/hooks" */ from "${spec}";`);
    const { problems } = checkTree(files, { entries: ENTRY });
    assert.ok(problems.some((p) => p.startsWith(controls) && p.includes(spec)), spec);
  }
  // An escaped slash in a regex must not open a block comment.
  for (const statement of ["import '../main.tsx';", 'export * /* formerly from "preact/hooks" */ from "../main.tsx";']) {
    files.set(controls, HEADER + String.raw`const trailing = /\/*$/;
${statement}
/* next section */`);
    assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, [
      `${controls}: imports ../main.tsx (not allowed in company fixture)`,
    ]);
  }
});

test('an app entry cannot import the company fixture to reach another module', () => {
  const files = tree({
    'src/ui/main.tsx': HEADER + "import '../../test/fixtures/company-calendar/main';",
    [fixture]: HEADER + "import '../../../src/ui/tasks/when-text.ts';",
    'src/ui/tasks/when-text.ts': HEADER,
  });
  const { problems } = checkTree(files, { entries: ENTRY });
  assert.ok(problems.some((p) => p.includes('company fixture is test-only')));
  assert.ok(problems.some((p) => p.startsWith('src/ui/tasks/when-text.ts: imported by nothing')));
});

test('existing shared provider types do not allow a transitive provider value import', () => {
  const splits = 'src/shared/model/splits.ts';
  const types = "import type { Effort, EngineId } from './providers.ts';";
  const files = tree({
    'src/ui/main.tsx': HEADER + "import './tasks/calendar-model.ts';",
    [fixture]: HEADER + "import '../../../src/ui/tasks/company-layer.ts';",
    [layer]: HEADER + "import './calendar-model.ts';",
    'src/ui/tasks/calendar-model.ts': HEADER + "import './page-model.ts';",
    'src/ui/tasks/page-model.ts': HEADER + "import '../../shared/model/origin.ts';",
    'src/shared/model/origin.ts': HEADER + "import './splits.ts';",
    [splits]: HEADER + types,
    'src/shared/model/providers.ts': HEADER,
  });
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, []);
  files.set(splits, HEADER + types + "\nimport './providers.ts';");
  assert.deepEqual(checkTree(files, { entries: ENTRY }).problems, [
    `${splits}: imports ./providers.ts (not allowed in company fixture)`,
  ]);
});

test('orphans: whatever an entry reaches is used, the rest is reported', () => {
  assert.deepEqual(orphanModules(app(), ENTRY), []);
  const files = app({
    'src/ui/dead.ts': `${HEADER}export const dead = 1;\n`,
    'src/ui/styles/ghost.css': '/* Ghost. Owns: x. Never: y. */\nb { color: inherit; }\n',
    'src/ui/only-dead.ts': `${HEADER}import { dead } from './dead.ts';\n`,
  });
  // A commented-out @import does not count; a module imported only by an orphan is an orphan too.
  assert.deepEqual(orphanModules(files, ENTRY), ['src/ui/dead.ts', 'src/ui/only-dead.ts', 'src/ui/styles/ghost.css']);
  assert.equal(resolveSpec('src/ui/a.ts', './c', files), 'src/ui/c.ts');
  assert.equal(resolveSpec('src/ui/a.ts', '../shared/t.ts', files), 'src/shared/t.ts');
  assert.deepEqual(importSpecs('src/ui/main.tsx', files.get('src/ui/main.tsx')!).sort(), ['./a.ts', './lazy.tsx', './styles/index.css']);
});

test('imports are statements; a target that is missing or no module is reported, never followed', () => {
  const files = app({
    'src/ui/main.tsx': [
      `${HEADER}import { a } from './a.ts';\nimport './styles/index.css';\nconst lazy = () => import('./lazy.tsx');`,
      "import data from './data.json' with { type: 'json' };",
      "import { js } from './js.js';",
      "import { gone } from './gone.ts';",
      "// was: export { old } from './old.ts'",
      "/* import { older } from './older.ts'; */",
      " * import('./doc.tsx') in a doc comment",
      `const sample = "import x from './in-string.ts'";`,
      '',
    ].join('\n'),
    'src/ui/js.ts': `${HEADER}export const js = 1;\n`,
    'src/ui/old.ts': `${HEADER}export const old = 1;\n`,
    'src/ui/styles/index.css': '/* Entry. Owns: order. Never: rules. */\n@import "./base.css";\n@import "./missing.css";\n',
  });
  assert.deepEqual(importSpecs('src/ui/main.tsx', files.get('src/ui/main.tsx')!).sort(), ['./a.ts', './data.json', './gone.ts', './js.js', './lazy.tsx', './styles/index.css']);
  assert.equal(resolveSpec('src/ui/main.tsx', './js.js', files), 'src/ui/js.ts', 'a .js specifier means the .ts module');
  assert.equal(resolveSpec('src/ui/main.tsx', './gone.ts', files), undefined);
  // Only the commented-out import's module is unused; nothing crashes on a missing target.
  assert.deepEqual(orphanModules(files, ENTRY), ['src/ui/old.ts']);
  assert.deepEqual(unresolvedImports(files), [
    { file: 'src/ui/main.tsx', spec: './gone.ts' },
    { file: 'src/ui/styles/index.css', spec: './missing.css' },
  ]);
  const { problems } = checkTree(files, { entries: ENTRY, knownOrphans: {} });
  assert.deepEqual(problems, [
    'src/ui/old.ts: imported by nothing – import it where it is used, or add it to ENTRIES if something loads it by path',
    'src/ui/main.tsx: imports ./gone.ts (no such module under src)',
    'src/ui/styles/index.css: imports ./missing.css (no such module under src)',
  ]);
  // Imports that leave src (resources, package files) are not this check's business.
  assert.deepEqual(unresolvedImports(tree({ 'src/runtime/x.ts': `${HEADER}import p from '../../package.ts';\n` })), []);
});

test('checkTree: unknown orphans fail, known ones warn (and say when they are imported now), entries must exist', () => {
  const files = app({ 'src/ui/dead.ts': `${HEADER}export const dead = 1;\n`, 'src/ui/later.ts': `${HEADER}export const later = 1;\n` });
  const known = { 'src/ui/later.ts': 'wired by a later package', 'src/ui/c.ts': 'was unused' };
  const { problems, warnings } = checkTree(files, { entries: [...ENTRY, 'src/ui/gone.ts'], knownOrphans: known });
  assert.deepEqual(problems, [
    'src/ui/gone.ts: entry not found (update ENTRIES in scripts/check-boundaries.mjs)',
    'src/ui/dead.ts: imported by nothing – import it where it is used, or add it to ENTRIES if something loads it by path',
  ]);
  assert.deepEqual(warnings, [
    'src/ui/later.ts: imported by nothing (known: wired by a later package)',
    'src/ui/c.ts: imported now – drop it from KNOWN_ORPHANS',
  ]);
  assert.deepEqual(checkTree(app(), { entries: ENTRY, knownOrphans: {} }), { problems: [], warnings: [] });
});

test('empty stylesheets: comments and whitespace only', () => {
  const files = tree({
    'src/ui/styles/empty.css': '/* Header only.\n   Owns: nothing. Never: anything. */\n\n  \n',
    'src/ui/styles/blank.css': '',
    'src/ui/styles/index.css': '/* Owns: order. Never: rules. */\n@import "./empty.css";\n',
    'src/ui/styles/one.css': '/* Owns: x. Never: y. */\n.x { gap: 1px; }\n',
  });
  assert.deepEqual(emptyStylesheets(files), ['src/ui/styles/blank.css', 'src/ui/styles/empty.css']);
  const { problems } = checkTree(files, { entries: [], knownOrphans: {} });
  assert.ok(problems.includes('src/ui/styles/empty.css: no CSS rule outside comments (fill it or drop its @import)'));
});

test('Owns headers: the leading comment must name what the file owns', () => {
  const long = `${Array.from({ length: 34 }, (_, i) => `// rule ${i}`).join('\n')}\n// Owns: those rules. Never: more.\n\nexport {};\n`;
  const files = tree({
    'src/runtime/long.ts': long, // "Owns:" deep inside a long header is fine
    'src/main/entry.mjs': `#!/usr/bin/env node\n\n${HEADER}`,
    'src/ui/styles/x.css': '/* Area.\n   Owns: `x-*`. Never: y. */\n.x { gap: 1px; }\n',
    'src/runtime/late.ts': 'export const a = 1;\n// Owns: too late – not a header.\n',
    'src/shared/never-only.ts': '// Shapes things.\n// Never: owns anything.\nexport {};\n',
    'src/ui/styles/bare.css': '.y { gap: 1px; }\n',
    'src/runtime/db/migrations/030-x.ts': '// Migration 30: a column.\nexport const sql = ``;\n',
    'src/ui/env.d.ts': 'declare const x: 1;\n',
  });
  assert.deepEqual(missingOwnsHeaders(files), ['src/runtime/late.ts', 'src/shared/never-only.ts', 'src/ui/styles/bare.css']);
  assert.equal(leadingComment('\n\n/* a\n b */\n// c\ncode\n// d'), '/* a\n b */\n// c');
  assert.equal(leadingComment('/* one line */ \nx'), '/* one line */ ');
});

test('bridges: one two releases past the one it ships in is named, one naming no release too', () => {
  const bridge = (release: string) => `// Bridge ${release} (a round): one-time conversions.\n// Owns: them. Never: more.\n`;
  const files = tree({
    'src/runtime/bridge/a-1111.ts': bridge('0.3.14'),
    'src/runtime/bridge/b-1311.ts': bridge('0.3.15'),
    'src/runtime/bridge/c-1511.ts': bridge('0.3.16'),
    'src/runtime/bridge/d-1611.ts': bridge('of the 16.11. round'),
    'src/runtime/tasks/not-a-bridge.ts': bridge('0.1.0'),
  });
  assert.deepEqual(bridgeWarnings(files, '0.2.0'), [ // the tree's package.json: the newest bridge counts
    'src/runtime/bridge/a-1111.ts: bridge 0.3.14 – two releases past it (0.3.16), delete it with its calls',
    'src/runtime/bridge/d-1611.ts: names no release (write "bridge <version>" in its leading comment)',
  ]);
  assert.deepEqual(bridgeWarnings(files, '0.4.0').length, 4, 'a newer minor: every bridge with a release is due');
  assert.deepEqual(bridgeWarnings(tree({ 'src/runtime/bridge/c-1511.ts': bridge('0.3.16') }), '0.3.17'), [], 'one release later: not yet');
  assert.ok(checkTree(files, { entries: [], knownOrphans: {}, version: '0.2.0' }).warnings.some((line) => line.includes('a-1111.ts: bridge 0.3.14')));
});

test('layer, size, wf-cli and shared-global rules still hold', () => {
  const lines = (n: number) => `${HEADER}${'\n'.repeat(n - 3)}`;
  const { problems, warnings } = layerProblems(tree({
    'src/ui/x.ts': `${HEADER}import { a } from '../runtime/a.ts';\nimport 'electron';\n`,
    'src/runtime/y.ts': `${HEADER}import { app } from 'electron';\nimport { run } from './wf-cli/run.ts';\n`,
    'src/runtime/wf-cli/z.ts': `${HEADER}import { a } from '../a.ts';\nimport ws from 'ws';\n`,
    'src/shared/s.ts': `${HEADER}// setTimeout( in a comment is fine\nconst t = 'process.env';\nsetTimeout(() => {}, 1);\n`,
    'src/main/big.ts': lines(451),
    'src/main/mid.ts': lines(301),
    'src/runtime/rpc/docs.generated.ts': lines(900),
    'src/main/ok.ts': `${HEADER}import { s } from '../shared/s.ts';\nimport { app } from 'electron';\n`,
  }));
  assert.deepEqual(problems, [
    'src/ui/x.ts: imports ../runtime/a.ts (ui → runtime not allowed)',
    'src/ui/x.ts: imports package electron (not allowed in ui)',
    'src/runtime/y.ts: imports package electron (not allowed in runtime)',
    'src/runtime/y.ts: imports ./wf-cli/run.ts (wf-cli is a separate bundle; nothing imports it)',
    'src/runtime/wf-cli/z.ts: imports ../a.ts (wf-cli may import shared and wf-cli only)',
    'src/runtime/wf-cli/z.ts: imports package ws (wf-cli: node: builtins only)',
    'src/shared/s.ts: uses setTimeout (shared runs in every layer – inject it)',
    'src/main/big.ts: 451 lines (hard limit 450 – split it)',
  ]);
  assert.deepEqual(warnings, ['src/main/mid.ts: 301 lines (soft limit 300)']);
});

test('the phone leg imports no services, chats, tasks, dispatcher or call rows (3.1.161)', () => {
  const { problems } = layerProblems(tree({
    'src/runtime/calls/phone/a.ts': `${HEADER}import { x } from '../../chat/service.ts';\nimport type { RuntimeServices } from '../../contracts.ts';\nimport { b } from '../live/bridge.ts';\nimport { c } from '../voice/voice-calls.ts';\nimport { d } from '../call-log.ts';\nimport { e } from '../audio-port/rtc-leg.ts';\n`,
    'src/runtime/calls/phone-wiring.ts': `${HEADER}import { x } from '../chat/direct.ts';\n`,
  }));
  assert.deepEqual(problems.map((line) => line.replace(/ \(the phone leg.*$/, '')), [
    'src/runtime/calls/phone/a.ts: imports ../../chat/service.ts',
    'src/runtime/calls/phone/a.ts: imports ../../contracts.ts',
    'src/runtime/calls/phone/a.ts: imports ../live/bridge.ts',
    'src/runtime/calls/phone/a.ts: imports ../voice/voice-calls.ts',
    'src/runtime/calls/phone/a.ts: imports ../call-log.ts',
  ]);
});

test('desktop code cannot bypass the no-console subprocess adapters', () => {
  const { problems } = layerProblems(tree({
    'src/main/one.ts': HEADER + "import {spawn as launch} from 'node:child_process';",
    'src/runtime/two.ts': HEADER + "const child = await import('child_process');",
    'src/runtime/three.ts': HEADER + "import {spawn as launch} from '../host/child-process.ts';",
    'src/host/child-process.ts': HEADER + "import {spawn} from 'node:child_process';",
  }));
  assert.deepEqual(problems, [
    'src/main/one.ts: import subprocess APIs from src/host/child-process.ts (no Windows console)',
    'src/runtime/two.ts: import subprocess APIs from src/host/child-process.ts (no Windows console)',
  ]);
});

test('the real package: ENTRIES exist and cover every bundle entry and every src module a script imports', async () => {
  const files = await readTree(root);
  assert.ok(files.has('src/ui/styles/index.css') && files.has('src/runtime/tools/builtin/ui.ts'), 'posix keys for scripts and stylesheets');
  for (const entry of ENTRIES) assert.ok(files.has(entry), `${entry} is listed in ENTRIES but missing`);
  for (const file of Object.keys(KNOWN_ORPHANS)) assert.ok(files.has(file), `${file} is a known orphan that no longer exists`);
  assert.deepEqual(unresolvedImports(files), [], 'every relative import of src points at a module there');
  const build = readFileSync(path.join(root, 'scripts', 'build.mjs'), 'utf8');
  const entryPoints = [...build.matchAll(/entryPoints:\s*[[{]([^\]}]*)[\]}]/g)].flatMap((match) => [...match[1].matchAll(/'(src\/[^']+)'/g)].map((m) => m[1]));
  assert.ok(entryPoints.length >= 9, `found only ${entryPoints.join(', ')}`);
  const scripts = readdirSync(path.join(root, 'scripts')).filter((name) => name.endsWith('.mjs'));
  const fromScripts = scripts.flatMap((name) => importSpecs(name, readFileSync(path.join(root, 'scripts', name), 'utf8')))
    .filter((spec) => spec.startsWith('../src/')).map((spec) => spec.slice(3));
  for (const file of [...entryPoints, ...fromScripts]) assert.ok(ENTRIES.includes(file), `${file} is loaded by scripts/ but not in ENTRIES`);
});

test('the history tagger is checked synthetically but must not be reachable from an app entry', () => {
  const files = new Map(ENTRIES.map((file) => [file, HEADER]));
  files.set('src/runtime/ranges/service.ts', HEADER + "import '../store/ranges.ts';");
  files.set('src/runtime/store/ranges.ts', HEADER);
  const held = checkTree(files).problems;
  assert.ok(!held.some((p) => p.includes('ranges') && p.includes('imported by nothing')));
  files.set('src/runtime/entry-electron.ts', HEADER + "import './store/ranges.ts';");
  assert.ok(checkTree(files).problems.some((p) => p.includes('store/ranges.ts') && p.includes('synthetic-only')));
  files.set('src/runtime/entry-electron.ts', HEADER + "import './ranges/service.ts';");
  assert.ok(checkTree(files).problems.some((p) => p.includes('ranges/service.ts') && p.includes('synthetic-only')));
});
