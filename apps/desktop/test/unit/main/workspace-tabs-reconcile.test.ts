// Round 58 A+B (main/workspace-tabs.ts reload): a tab or a move made here since the last shared file version is not an outside
// deletion or an outside address change; only what the writer saw and changed counts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTabs, type TabFiles } from '../../../src/main/workspace-tabs.ts';

const tasks = { id: 'tasks', panel: 'tasks' };
const doc = (tabs: unknown[]) => `${JSON.stringify({ version: 2, spaces: { global: { tabs } } }, null, 1)}\n`;
const page = (id: string, url: string) => ({ id, url });
const saved = (text: string | undefined) => JSON.parse(text!).spaces.global.tabs as Array<{ id: string; url?: string }>;

function fixture(initial: string) {
  const data = { text: initial as string | undefined };
  const files: TabFiles = { read: () => data.text, write: (_file, text) => { data.text = text; } };
  return { data, tabs: new PersonalTabs({ file: 'side.json', files }) };
}

test('A: a website opened here while an outside edit waits is kept, not closed; the next save holds both', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/old')]));
  data.text = doc([page('web-a', 'https://a.test/old'), tasks]); // the writer adds Tasks
  tabs.shown('web-b');
  tabs.save(new Map([['web-b', 'https://b.test/']])); // defers to the pending edit
  assert.deepEqual(tabs.reload(), { closed: [], navigate: [] });
  assert.deepEqual(tabs.ids(), ['web-a', 'web-b']);
  tabs.save(new Map([['web-a', 'https://a.test/old'], ['web-b', 'https://b.test/']]));
  assert.deepEqual(saved(data.text).map((tab) => tab.id).sort(), ['tasks', 'web-a', 'web-b']);
});

test('A: a real outside deletion still closes its tab, and a tab closed here stays closed', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/old'), page('web-c', 'https://c.test/')]));
  tabs.shown('web-b', 'global');
  data.text = doc([page('web-c', 'https://c.test/'), tasks]); // the writer drops web-a and adds Tasks
  assert.deepEqual(tabs.reload(), { closed: ['web-a'], navigate: [] });
  assert.deepEqual(tabs.ids(), ['web-c', 'web-b']);
  tabs.closed('web-b');
  data.text = doc([page('web-c', 'https://c.test/'), tasks, page('web-b', 'https://b.test/')]); // a stale copy lists it again
  tabs.reload();
  assert.deepEqual(tabs.ids(), ['web-c']);
});

test('B: a move made here while a panel edit waits is not sent back; the next save keeps the new address and the panel', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/old')]));
  tabs.shown('web-a');
  data.text = doc([page('web-a', 'https://a.test/old'), tasks]);
  tabs.save(new Map([['web-a', 'https://a.test/new']])); // defers
  assert.deepEqual(tabs.reload(), { closed: [], navigate: [] });
  tabs.save(new Map([['web-a', 'https://a.test/new']]));
  assert.deepEqual(saved(data.text), [page('web-a', 'https://a.test/new'), tasks]);
});

test('B: a deliberate outside change of address is still followed', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/old')]));
  tabs.shown('web-a');
  data.text = doc([page('web-a', 'https://a.test/outside'), tasks]);
  tabs.save(new Map([['web-a', 'https://a.test/new']]));
  assert.deepEqual(tabs.reload(), { closed: [], navigate: [{ id: 'web-a', url: 'https://a.test/outside' }] });
});
