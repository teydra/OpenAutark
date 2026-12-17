// Round 58 G+H (main/workspace-tabs.ts): G – a tab an outside edit removed still answers spaceOf with its old space (the close
// handler in workspace-browser.ts files it in the recently closed tabs under that space, never under the global pane);
// H – a space's selection never names an entry that is not in its list: on read, close, reload, layout and save.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTabs, readSpaces, type TabFiles } from '../../../src/main/workspace-tabs.ts';
import { ClosedTabs } from '../../../src/main/workspace-tab-memory.ts';

const tasks = { id: 'tasks', panel: 'tasks' };
const a = { id: 'web-a', url: 'https://a.test/old' };
const doc = (tabs: unknown[], shown?: string, space = 'global') => `${JSON.stringify({ version: 2, spaces: { [space]: { ...(shown ? { shown } : {}), tabs } } }, null, 1)}\n`;

function fixture(initial: string) {
  const data = { text: initial as string | undefined };
  const files: TabFiles = { read: () => data.text, write: (_file, text) => { data.text = text; } };
  const boot = () => new PersonalTabs({ file: 'side.json', files });
  return { data, boot, tabs: boot() };
}

/** What the close handler of workspace-browser.ts does with one id main closes: file the page under the id's space, reopen from there. */
function closeAndReopen(tabs: PersonalTabs, closed: ClosedTabs, id: string, url: string, space: string) {
  closed.push({ url, space: tabs.spaceOf(id) }); // the handler's push (before saved.closed)
  tabs.closed(id);
  return { chat: closed.pop(space)?.url ?? null, global: closed.pop('global')?.url ?? null };
}

test('G: a tab removed from a chat space by an outside edit is reopened in that chat, not in the global pane', () => {
  const f = fixture(doc([a], undefined, 'chat:c'));
  f.tabs.shown('web-a', 'chat:c');
  f.data.text = JSON.stringify({ spaces: {} });
  const change = f.tabs.reload()!;
  assert.deepEqual(change.closed, ['web-a']);
  assert.equal(f.tabs.spaceOf('web-a'), 'chat:c');
  assert.deepEqual(closeAndReopen(f.tabs, new ClosedTabs(), 'web-a', a.url, 'chat:c'), { chat: a.url, global: null });
});

test('G: the old space is only a memory of the removal: closed() and a tab that never existed answer global', () => {
  const f = fixture(doc([a], undefined, 'chat:c'));
  f.tabs.shown('web-a', 'chat:c');
  f.data.text = JSON.stringify({ spaces: {} });
  f.tabs.reload();
  f.tabs.closed('web-a');
  assert.equal(f.tabs.spaceOf('web-a'), 'global');
  assert.equal(f.tabs.spaceOf('web-never'), 'global');
});

test('G: an ordinary close and reopen stays in the tab\'s own space', () => {
  const f = fixture(doc([a], undefined, 'chat:c'));
  f.tabs.shown('web-a', 'chat:c');
  assert.deepEqual(closeAndReopen(f.tabs, new ClosedTabs(), 'web-a', a.url, 'chat:c'), { chat: a.url, global: null });
});

test('H: a selected tab that is closed no longer is the saved selection, after a restart either', () => {
  const f = fixture(doc([a, tasks], 'web-a'));
  f.tabs.closed('web-a');
  assert.equal(f.tabs.shownOf('global'), undefined);
  f.tabs.save(new Map());
  assert.equal(f.boot().shownOf('global'), undefined);
  assert.deepEqual(f.boot().layout().global.tabs.map((tab) => tab.id), ['tasks']);
});

test('H: a file whose selection names no entry of its space has no selection', () => {
  assert.equal(readSpaces(doc([tasks], 'web-a'))!.global!.shown, undefined);
  assert.equal(readSpaces(doc([tasks], 'tasks'))!.global!.shown, 'tasks');
});

test('H: an outside edit that removes the selected tab drops the selection, and keeps an unrelated valid one', () => {
  const f = fixture(doc([a, tasks], 'web-a'));
  f.tabs.shown('web-a');
  f.data.text = doc([tasks], 'web-a');
  f.tabs.reload();
  assert.equal(f.tabs.shownOf('global'), undefined);
  const g = fixture(doc([a, tasks], 'tasks'));
  g.tabs.closed('web-a');
  assert.equal(g.tabs.shownOf('global'), 'tasks');
});

test('H: the window\'s next choice after a close is kept; a layout still naming the closed tab is not', () => {
  const f = fixture(doc([a, tasks], 'web-a'));
  f.tabs.closed('web-a');
  f.tabs.setLayout({ global: { shown: 'tasks', tabs: [tasks] } });
  assert.equal(f.tabs.shownOf('global'), 'tasks');
  f.tabs.setLayout({ global: { shown: 'web-a', tabs: [{ id: 'web-a', url: a.url }, tasks] } });
  assert.equal(f.tabs.shownOf('global'), undefined);
});

test('H: a selected website with no address yet is not saved as the selection', () => {
  const f = fixture(doc([tasks]));
  f.tabs.shown('web-b');
  f.tabs.setLayout({ global: { shown: 'web-b', tabs: [{ id: 'web-b', url: 'https://b.test/' }, tasks] } });
  f.tabs.save(new Map()); // web-b shows no web address yet and has none saved: it is no entry of the file
  assert.equal(f.boot().shownOf('global'), undefined);
});
