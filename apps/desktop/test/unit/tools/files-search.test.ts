// files.search (tools/builtin/files-search.ts), F2 (01.11.2026): without a path it searches the workspace, then the
// person's home folder – without the home's app data folders, dependency folders, hidden entries and (inside files)
// OneDrive; a workspace inside the home is not searched twice; a path keeps the search there; a single file is searched
// inside.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchTool } from '../../../src/runtime/tools/builtin/files-search.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

function world(options: { workspaceInHome?: boolean; noHome?: boolean; redact?: (value: string) => string } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-files-search-'));
  const home = path.join(dir, 'home');
  const workspace = options.workspaceInHome === false ? path.join(dir, 'workspace') : path.join(home, 'Workforce');
  const put = (rel: string, body = 'x\n') => { const file = path.join(home, rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, body); };
  mkdirSync(workspace, { recursive: true });
  mkdirSync(path.join(workspace, 'notes'), { recursive: true });
  writeFileSync(path.join(workspace, 'notes', 'plan-alpha.md'), 'Alpha target in the workspace\n');
  put(path.join('Documents', 'Projekt Alpha', 'alpha-brief.md'), 'Intro\nThe Alpha target: three clients\n');
  put(path.join('AppData', 'Local', 'cache', 'alpha-cache.txt'), 'Alpha target cached\n');
  put(path.join('Library', 'Caches', 'alpha-lib.txt'), 'Alpha target cached\n');
  put(path.join('Projekte', 'site', 'node_modules', 'alpha-pkg', 'index.js'), '// Alpha target\n');
  put(path.join('Projekte', 'site', '.git', 'alpha-ref'), 'Alpha target\n');
  put(path.join('OneDrive', 'alpha-cloud.md'), 'Alpha target in the cloud\n');
  // Browser profiles hold the person's private life (task 3.4.8): Linux keeps them in dot folders and snap, Windows in AppData, a Mac in Library.
  put(path.join('.mozilla', 'firefox', 'x1.default-release', 'storage', 'default', 'https+++claude.ai', 'idb', 'alpha-site.sqlite'), 'Alpha target in site storage\n');
  put(path.join('.config', 'google-chrome', 'Default', 'alpha-cookies'), 'Alpha target in cookies\n');
  put(path.join('snap', 'firefox', 'common', 'alpha-snap-profile.txt'), 'Alpha target in a snap profile\n');
  const tool = searchTool({ resolve: async (_ctx, given) => path.resolve(workspace, given ?? '.'), home: () => (options.noHome ? path.join(dir, 'missing') : home) });
  const ctx = { services: { paths: { workspace }, secrets: { redact: options.redact ?? ((value: string) => value) } }, signal: new AbortController().signal } as never;
  const run = async (args: Record<string, unknown>) => {
    const out = await tool.run(args as never, ctx) as ToolOutput;
    return { error: out.isError === true, lines: out.content.map((part) => ('text' in part ? part.text : '')).join('').split('\n') };
  };
  return { dir, home, workspace, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('without a path: the workspace first, then the home folder – app data, dependency and hidden folders left out, the workspace once', async () => {
  const w = world();
  try {
    const { error, lines } = await w.run({ query: 'alpha' });
    assert.equal(error, false, lines.join('\n'));
    assert.equal(lines[0], `4 hits shown for "alpha" in names below the workspace and ${w.home}:`);
    assert.equal(lines[1], 'notes/plan-alpha.md', 'the workspace first, relative');
    assert.deepEqual(lines.slice(2, 5).sort(), [
      path.join(w.home, 'Documents', 'Projekt Alpha', 'alpha-brief.md'),
      `${path.join(w.home, 'Documents', 'Projekt Alpha')}/`,
      path.join(w.home, 'OneDrive', 'alpha-cloud.md'),
    ].sort(), lines.join('\n'));
    const text = lines.join('\n');
    for (const absent of ['alpha-cache', 'alpha-lib', 'alpha-pkg', 'alpha-ref', 'Workforce']) assert.ok(!text.includes(absent), `not searched: ${absent}`);
    assert.match(lines.at(-1)!, /^Looked at \d+ entries\.$/);
  } finally { w.cleanup(); }
});

test('without a path, inside files: the home is searched too, but not its OneDrive (reading a cloud-only file downloads it)', async () => {
  const w = world({ workspaceInHome: false });
  try {
    const { lines } = await w.run({ query: 'alpha target', content: true });
    assert.equal(lines[0], `2 hits shown for "alpha target" inside files below the workspace and ${w.home}:`);
    assert.equal(lines[1], 'notes/plan-alpha.md:1: Alpha target in the workspace');
    assert.equal(lines[2], `${path.join(w.home, 'Documents', 'Projekt Alpha', 'alpha-brief.md')}:2: The Alpha target: three clients`);
    assert.ok(!lines.join('\n').includes('OneDrive'));
    for (const absent of ['alpha-site', 'alpha-cookies', 'alpha-snap-profile', 'alpha-cache', 'alpha-lib']) assert.ok(!lines.join('\n').includes(absent), `browser and app data not searched: ${absent}`);
  } finally { w.cleanup(); }
});

test('inside files: the quoted line holds the match however far in it is, and a secret the excerpt cuts is still masked', async () => {
  const secret = 'hunter2-hunter2-hunter2';
  const w = world({ redact: (value) => value.split(secret).join('[secret]') });
  try {
    writeFileSync(path.join(w.workspace, 'log.txt'), [`${'x'.repeat(300)}Tariff.pdf`, `${'y'.repeat(250)}${secret}${'z'.repeat(40)}Tariff`, `Tariff ${'y'.repeat(180)}${secret}`].join('\n'));
    for (const target of ['log.txt', '.']) {
      const lines = (await w.run({ query: 'tariff', path: target, content: true })).lines;
      assert.match(lines[1], /^log\.txt:1: …x+Tariff\.pdf$/, lines.join('\n'));
      assert.match(lines[2], /^log\.txt:2: …y*\[secret\]z+Tariff$/, lines.join('\n'));
      assert.ok(!lines.join('\n').includes('hunter2'), `no part of the secret: ${lines[3]}`);
    }
  } finally { w.cleanup(); }
});
