// Round 58 C+D (main/workspace-tabs.ts): an unreadable tab list is never read as an empty layout. Reload keeps the live tabs
// and the constructor keeps the only old file; an intentional empty layout, a valid removal and a valid move still work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTabs, readSpaces, type TabFiles } from '../../../src/main/workspace-tabs.ts';

const a = { id: 'web-a', url: 'https://a.test/old' };
const tasks = { id: 'tasks', panel: 'tasks' };
const doc = (spaces: unknown) => JSON.stringify({ version: 2, spaces });

function fixture(data: Record<string, string | undefined>, failWrite = false) {
  const files: TabFiles = {
    read: (file) => data[file],
    write: (file, text) => { if (failWrite) throw new Error('read-only'); data[file] = text; },
    remove: (file) => { delete data[file]; },
  };
  return new PersonalTabs({ file: 'side', oldFile: 'old', files });
}

test('C: a space the writer left unreadable closes nothing and the tab stays', () => {
  const data: Record<string, string | undefined> = { side: doc({ global: { tabs: [a] } }) };
  const tabs = fixture(data);
  tabs.shown('web-a');
  for (const bad of [{ global: { tabs: null } }, { global: 'x' }, { global: null }, { global: { tabs: [a] }, 'chat:c': { tabs: {} } }]) {
    data.side = doc(bad);
    assert.equal(tabs.reload(), undefined, JSON.stringify(bad));
    assert.deepEqual(tabs.ids(), ['web-a']);
  }
});

test('C: an intentional empty layout and a valid removal still close; a bad entry beside good ones is only left out', () => {
  const data: Record<string, string | undefined> = { side: doc({ global: { tabs: [a, { id: 'web-b', url: 'https://b.test/' }] } }) };
  const tabs = fixture(data);
  tabs.shown('web-a');
  data.side = doc({ global: { tabs: [a, { id: 7 }, tasks] } });
  assert.deepEqual(tabs.reload(), { closed: ['web-b'], navigate: [] });
  assert.deepEqual(readSpaces('{"spaces":{}}'), {});
  assert.deepEqual(readSpaces(doc({ global: { tabs: [] } })), {});
  data.side = doc({});
  assert.deepEqual(tabs.reload(), { closed: ['web-a'], navigate: [] });
});

test('D: an old list cut off in the middle is neither replaced nor removed', () => {
  const data: Record<string, string | undefined> = { old: '{"tabs":[{"id":"web-a",' };
  fixture(data);
  assert.equal(data.old, '{"tabs":[{"id":"web-a",');
  assert.equal(data.side, undefined);
});

test('D: a valid old list moves over once; a failed write keeps it', () => {
  const old = JSON.stringify({ tabs: [a] });
  const moved: Record<string, string | undefined> = { old };
  assert.deepEqual(fixture(moved).ids(), ['web-a']);
  assert.equal(moved.old, undefined);
  assert.deepEqual(readSpaces(moved.side)?.global?.tabs, [a]);
  const kept: Record<string, string | undefined> = { old };
  assert.deepEqual(fixture(kept, true).ids(), ['web-a']);
  assert.equal(kept.old, old);
});
