// Similar existing paths for a missing one (src/runtime/files/near-paths.ts), on a temp tree: a typo in a middle folder, a
// wrong extension, a cut folder name.
// Owns: these assertions only. Never: network, Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { likeness, nearPaths } from '../../../src/runtime/files/near-paths.ts';

function tree() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-near-'));
  mkdirSync(path.join(dir, 'Example Project Folder', 'code', 'docs'), { recursive: true });
  writeFileSync(path.join(dir, 'Example Project Folder', 'code', 'docs', 'BUILD_LOG.md'), '');
  writeFileSync(path.join(dir, 'Example Project Folder', 'code', 'docs', 'OFFEN.md'), '');
  writeFileSync(path.join(dir, 'notes.md'), '');
  writeFileSync(path.join(dir, 'notes.txt'), '');
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('nearPaths follows a typo in a middle folder down to the real path, and names the nearest folder last', async (t) => {
  const { dir, done } = tree();
  t.after(done);
  const near = await nearPaths(path.join(dir, 'Exampl Project Workforce', 'code', 'docs', 'BUILD_LOG.md'));
  assert.equal(near[0].path, path.join(dir, 'Example Project Folder', 'code', 'docs', 'BUILD_LOG.md'));
  assert.equal(near[0].folder, false);
  assert.deepEqual(near.at(-1), { name: path.basename(dir), path: dir, folder: true });

  const ext = await nearPaths(path.join(dir, 'notes.mdx'));
  assert.equal(ext[0].path, path.join(dir, 'notes.md'), 'the closer sibling first');
  assert.ok(ext.some((entry) => entry.path === path.join(dir, 'notes.txt')), 'the other extension too');

  const folder = await nearPaths(path.join(dir, 'Example Project Folder', 'cod'));
  assert.deepEqual(folder[0], { name: 'code', path: path.join(dir, 'Example Project Folder', 'code'), folder: true });
});
