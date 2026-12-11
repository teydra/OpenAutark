// files.pickFolder – main shows the folder dialog for the restore purpose and answers a path
// (nothing is read or uploaded).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { folderDialogOptions, folderPurpose, pickFolder } from '../../../src/main/files-pick.ts';
import type { DialogOptions } from '../../../src/main/files-pick.ts';

const badRequest = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';
const root = process.platform === 'win32' ? 'C:\\Backups\\one' : '/backups/one';

function dialog(answer: { canceled: boolean; filePaths: string[] }) {
  const seen: DialogOptions[] = [];
  return { seen, deps: { showOpenDialog: async (options: DialogOptions) => { seen.push(options); return answer; } } };
}

test('pickFolder: restore answers the chosen folder; cancel answers null; only the known purpose', async () => {
  const chosen = dialog({ canceled: false, filePaths: [root] });
  assert.equal(await pickFolder('restore', chosen.deps), root);
  assert.deepEqual(chosen.seen[0], { title: 'Choose an Autark backup folder', buttonLabel: 'Choose backup', properties: ['openDirectory'] });

  assert.equal(await pickFolder('restore', dialog({ canceled: true, filePaths: [root] }).deps), null);
  assert.equal(await pickFolder('restore', dialog({ canceled: false, filePaths: [] }).deps), null);
  await assert.rejects(pickFolder('anything', chosen.deps), badRequest);
  await assert.rejects(pickFolder('restore', dialog({ canceled: false, filePaths: ['relative/dir'] }).deps), badRequest);
  assert.throws(() => folderPurpose({ purpose: 'restore' }), badRequest);
  // Each call gets its own options (the table is never handed out).
  folderDialogOptions('restore').properties.push('multiSelections');
  assert.ok(!folderDialogOptions('restore').properties.includes('multiSelections'));
});

test('pickFolder: the password-file purpose opens a FILE dialog (csv first) and answers the chosen path; cancel answers null', async () => {
  const file = process.platform === 'win32' ? 'D:\\Music\\export.csv' : '/home/a/Music/export.csv';
  const chosen = dialog({ canceled: false, filePaths: [file] });
  assert.equal(await pickFolder('password-file', chosen.deps), file);
  assert.deepEqual(chosen.seen[0].properties, ['openFile']);
  assert.deepEqual(chosen.seen[0].filters?.[0], { name: 'Password export (CSV)', extensions: ['csv'] });
  assert.equal(await pickFolder('password-file', dialog({ canceled: true, filePaths: [file] }).deps), null);
  assert.equal(folderPurpose('password-file'), 'password-file');
});

test('pickFolder: home folder uses only the chosen folder’s agent.json for suggestions', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'demo-project-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const chosen = dialog({ canceled: false, filePaths: [home] });
  const fallback = { home, name: path.basename(home), role: '' };
  await writeFile(path.join(home, 'package.json'), '{"name":"Not a suggestion","description":"Ignore this"}');
  assert.deepEqual(await pickFolder('agent-home', chosen.deps), fallback);
  assert.deepEqual(chosen.seen[0], { title: 'Choose a project folder for the agent', buttonLabel: 'Choose folder', properties: ['openDirectory'] });

  const manifest = path.join(home, 'agent.json');
  await writeFile(manifest, JSON.stringify({ name: 'Site developer', role: 'Build\nthe site', home: root, id: 'ignored' }));
  assert.deepEqual(await pickFolder('agent-home', chosen.deps), { home, name: 'Site developer', role: 'Build the site' });
  await writeFile(manifest, '{broken');
  assert.deepEqual(await pickFolder('agent-home', chosen.deps), fallback);
  assert.equal(await pickFolder('agent-home', dialog({ canceled: true, filePaths: [home] }).deps), null);
});
