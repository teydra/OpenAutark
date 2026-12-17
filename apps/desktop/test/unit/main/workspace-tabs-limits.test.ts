// Round 58 I+J (main/workspace-tabs.ts): I – the 30-website cap skips only the excess websites (later panels, their order and a
// selected trailing panel stay, in every space); J – a panel whose path-derived id is long (another PC's file) is kept when the
// whole entry fits the entry budget, in the layout and after a restart; an oversized entry is still dropped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTabs, readSpaces, type TabFiles } from '../../../src/main/workspace-tabs.ts';
import { appTabId, fromSideSpace, toSideSpace, type TabEntry } from '../../../src/ui/workspace/browser-model.ts';

const tasks = { id: 'tasks', panel: 'tasks' };
const sites = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => ({ id: `web-${prefix}${i}`, url: `https://${prefix}${i}.test/` }));
const doc = (spaces: Record<string, { shown?: string; tabs: unknown[] }>) => `${JSON.stringify({ version: 2, spaces }, null, 1)}\n`;

function fixture(initial: string) {
  const data = { text: initial as string | undefined };
  const files: TabFiles = { read: () => data.text, write: (_file, text) => { data.text = text; } };
  const boot = () => new PersonalTabs({ file: 'side.json', files });
  return { data, boot, tabs: boot() };
}

test('I: a 31st website is skipped, the Tasks panel after it stays', () => {
  const read = readSpaces(doc({ global: { tabs: [...sites('s', 31), tasks] } }))!;
  assert.equal(read.global.tabs.filter((tab) => !tab.panel).length, 30);
  assert.deepEqual(read.global.tabs.at(-1), tasks);
  assert.equal(read.global.tabs.some((tab) => tab.id === 'web-s30'), false);
});

test('I: panels between and after the excess websites keep their order, and a selected trailing panel stays selected', () => {
  const notes = { id: 'notes:c', panel: 'notes', conversationId: 'c' };
  const read = readSpaces(doc({ global: { shown: 'tasks', tabs: [...sites('s', 30), { id: 'web-x', url: 'https://x.test/' }, notes, { id: 'web-y', url: 'https://y.test/' }, tasks] } }))!;
  assert.deepEqual(read.global.tabs.slice(30).map((tab) => tab.id), ['notes:c', 'tasks']);
  assert.equal(read.global.shown, 'tasks');
});

test('I: the cap counts per space, and an excess website in one space does not hide the panels of another', () => {
  const read = readSpaces(doc({ global: { tabs: [...sites('g', 32), tasks] }, 'chat:c': { tabs: [...sites('c', 31), tasks] } }))!;
  for (const key of ['global', 'chat:c']) {
    assert.equal(read[key].tabs.filter((tab) => !tab.panel).length, 30, key);
    assert.equal(read[key].tabs.at(-1)?.id, 'tasks', key);
  }
});

test('I: a started PersonalTabs holds 30 websites and the panel, and a save keeps both', () => {
  const { data, tabs } = fixture(doc({ global: { tabs: [...sites('s', 31), tasks] } }));
  assert.equal(tabs.ids().length, 30);
  tabs.save(new Map(tabs.ids().map((id) => [id, `https://${id}.test/`])));
  assert.equal(readSpaces(data.text)!.global.tabs.at(-1)?.id, 'tasks');
});

const farFile = { kind: 'file', path: `/home/${'project-folder/'.repeat(40)}report.pdf`, device: 'linux' } as const;
const entriesOf = (list: Array<Record<string, unknown>>): TabEntry[] => list.map((tab) => ({ ...tab, id: appTabId(tab as never) }) as TabEntry);

test('J: another PC\'s file with a long path survives the layout and a restart', () => {
  const { boot, tabs } = fixture(doc({ global: { tabs: [tasks] } }));
  const id = appTabId(farFile);
  assert.ok(id.length > 600, `id is ${id.length} characters`);
  tabs.setLayout({ global: toSideSpace(entriesOf([{ kind: 'tasks' }, farFile]), id) });
  tabs.save(new Map());
  for (const layout of [tabs.layout().global, boot().layout().global]) {
    assert.deepEqual(fromSideSpace(layout).map((tab) => tab.kind), ['tasks', 'file']);
    assert.equal(layout.shown, id);
  }
});

test('J: a short local path keeps its stable id, and a file of another PC keeps its device-qualified one', () => {
  const local = { kind: 'file', path: '/tmp/a.txt' } as const;
  const { boot, tabs } = fixture(doc({ global: { tabs: [] } }));
  tabs.setLayout({ global: toSideSpace(entriesOf([local, { ...farFile, path: '/tmp/a.txt' }]), 'file:/tmp/a.txt') });
  tabs.save(new Map());
  assert.deepEqual(boot().layout().global.tabs.map((tab) => tab.id), ['file:/tmp/a.txt', 'file@linux:/tmp/a.txt']);
});

test('J: an entry too big for the entry budget is still dropped, in the layout and in a hand-edited file', () => {
  const huge = { ...farFile, path: `/home/${'x'.repeat(1200)}` };
  const { tabs } = fixture(doc({ global: { tabs: [tasks] } }));
  tabs.setLayout({ global: toSideSpace(entriesOf([{ kind: 'tasks' }, huge]), appTabId(huge)) });
  assert.deepEqual(tabs.layout().global.tabs.map((tab) => tab.id), ['tasks']);
  assert.equal(tabs.layout().global.shown, undefined);
  const read = readSpaces(doc({ global: { tabs: [tasks, { id: 'file:' + 'y'.repeat(3000), panel: 'file', path: 'y' }] } }))!;
  assert.deepEqual(read.global.tabs.map((tab) => tab.id), ['tasks']);
});
