// A plugin's folder that cannot be read, and data that cannot be deleted: what the rest of the app is told.
// Owns: pluginFoldersNow and the words of forgetData. Never: the list of plugins (plugins.test.ts) or what Remove takes (settings-code.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { forgetData } from '../../../src/runtime/plugins/data-folder.ts';
import { pluginFoldersNow } from '../../../src/runtime/plugins/folder.ts';

test('the whole plugins folder moved away says nothing about one plugin; one folder less does', (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'plugin-folders-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  assert.equal(pluginFoldersNow(data), undefined);
  mkdirSync(path.join(data, 'plugins', 'weather'), { recursive: true });
  assert.deepEqual([...pluginFoldersNow(data)!], ['weather']);
  renameSync(path.join(data, 'plugins'), path.join(data, 'plugins-old'));
  assert.equal(pluginFoldersNow(data), undefined);
  mkdirSync(path.join(data, 'plugins'));
  assert.deepEqual([...pluginFoldersNow(data)!], []);
  rmSync(path.join(data, 'plugins'), { recursive: true });
  writeFileSync(path.join(data, 'plugins'), 'a file');
  assert.equal(pluginFoldersNow(data), undefined);
});
