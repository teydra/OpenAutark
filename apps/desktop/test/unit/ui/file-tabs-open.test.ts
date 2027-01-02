// The ways to a path (src/ui/workspace/file-tabs.ts, B-081): Open on reopens the same path on another PC in the tab's
// own place; a picture met as a file opens in the Media tab in place; an app-own file meant to be made opens straight in
// the editor, any other missing path on the not-found page; a similar path of that page opens as what it is; a linked
// PC's file is saved to this PC (that PC stores it, this PC shows the copy in its folder), and off the desktop every file
// offers its save.
// Owns: these assertions only. Never: a real PC, a socket or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { openFileTab, openPathOn, saveHere, saveHereWords, savesHere } from '../../../src/ui/workspace/file-tabs.ts';
import { openPanel, tabsOf } from '../../../src/ui/workspace/pages.ts';

const SPACE = 'global';
const ids = () => tabsOf(SPACE).map((tab) => tab.id);

test('Open on puts the same path of another PC in the tab\'s place, and back', () => {
  openPanel({ kind: 'tasks' }, undefined, SPACE);
  openFileTab('/notes/a.md', undefined, SPACE);
  openPanel({ kind: 'screen' }, undefined, SPACE);
  const before = ids();
  const at = before.indexOf('file:/notes/a.md');
  openPathOn({ id: 'file:/notes/a.md', kind: 'file', path: '/notes/a.md' }, 'dev_tower', SPACE);
  assert.equal(ids()[at], 'file@dev_tower:/notes/a.md', 'same place');
  assert.equal(ids().length, before.length, 'nothing else moved');
  openPathOn({ id: 'file@dev_tower:/notes/a.md', kind: 'file', path: '/notes/a.md' }, undefined, SPACE);
  assert.deepEqual(ids(), before);

  openPanel({ kind: 'folder', path: '/notes' }, undefined, SPACE);
  openPathOn({ id: 'folder:/notes', kind: 'folder', path: '/notes' }, 'dev_tower', SPACE);
  assert.ok(ids().includes('folder@dev_tower:/notes'));
  assert.ok(!ids().includes('folder:/notes'));
});

test('a linked PC\'s file is brought here: stored there, its copy shown in its folder here', async (t) => {
  t.after(() => { session.value = null; });
  session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };
  const calls: Array<[string, unknown]> = [];
  Object.assign(rpc, {
    call: async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'files.uploadPath') return { id: 'f'.repeat(64), name: 'report.zip', mime: 'application/zip', size: 3 };
      if (method === 'files.open') return { ok: true };
      throw new Error(method);
    },
  });
  assert.equal(savesHere('dev_tower', true), true, 'a linked PC\'s file on the desktop');
  assert.equal(savesHere(undefined, true), false, 'this PC\'s own file: nothing to save');
  assert.equal(savesHere(undefined, false), true, 'off the desktop (the phone) every file');
  assert.equal(saveHereWords(true).label, 'Show a copy here', 'the desktop\'s copy lives in temp for a day: no "save" in its name');
  assert.match(saveHereWords(true).hint ?? '', /for a day/);
  assert.equal(saveHereWords(false).hint, undefined, 'the phone\'s save is lasting');
  await saveHere('C:\\work\\report.zip', 'dev_tower', true);
  assert.deepEqual(calls, [
    ['files.uploadPath', { path: 'C:\\work\\report.zip', device: 'dev_tower' }],
    ['files.open', { id: 'f'.repeat(64), reveal: true }],
  ]);
});
