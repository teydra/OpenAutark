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

test('J: an entry too big for the entry budget is still dropped, in the layout and in a hand-edited file', () => {
  const huge = { ...farFile, path: `/home/${'x'.repeat(1200)}` };
  const { tabs } = fixture(doc({ global: { tabs: [tasks] } }));
  tabs.setLayout({ global: toSideSpace(entriesOf([{ kind: 'tasks' }, huge]), appTabId(huge)) });
  assert.deepEqual(tabs.layout().global.tabs.map((tab) => tab.id), ['tasks']);
  assert.equal(tabs.layout().global.shown, undefined);
  const read = readSpaces(doc({ global: { tabs: [tasks, { id: 'file:' + 'y'.repeat(3000), panel: 'file', path: 'y' }] } }))!;
  assert.deepEqual(read.global.tabs.map((tab) => tab.id), ['tasks']);
});
