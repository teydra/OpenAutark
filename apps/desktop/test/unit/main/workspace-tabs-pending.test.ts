// Round 58 E+F (main/workspace-tabs.ts): E – an address an outside edit asked for stays the saved one while the page still
// loads (interim publications show the old address) until the page landed; F – a discarded tab keeps its whole address
// across a reload that did not change its saved entry.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PersonalTabs, type TabFiles } from '../../../src/main/workspace-tabs.ts';

const tasks = { id: 'tasks', panel: 'tasks' };
const doc = (tabs: unknown[]) => `${JSON.stringify({ version: 2, spaces: { global: { tabs } } }, null, 1)}\n`;
const page = (id: string, url: string) => ({ id, url });
const OLD = 'https://a.test/old';
const NEW = 'https://a.test/new';
const live = (url: string) => new Map([['web-a', url]]);

function fixture(initial: string) {
  const data = { text: initial as string | undefined };
  const files: TabFiles = { read: () => data.text, write: (_file, text) => { data.text = text; } };
  const boot = () => new PersonalTabs({ file: 'side.json', files });
  return { data, boot, tabs: boot() };
}

/** A live tab whose saved address an outside edit changes to /new: reload asked for it. */
function asked() {
  const f = fixture(doc([page('web-a', OLD)]));
  f.tabs.shown('web-a');
  f.data.text = doc([page('web-a', NEW)]);
  assert.deepEqual(f.tabs.reload()?.navigate, [{ id: 'web-a', url: NEW }]);
  return f;
}

test('E: the first publication while the page still loads keeps the requested address, a restart reads it', () => {
  const { tabs, boot } = asked();
  tabs.save(live(OLD)); // did-start-loading: the page still reports /old
  assert.equal(boot().restoredUrl('web-a'), NEW);
});

test('E: once the page landed, the live address is saved again (no pin)', () => {
  const { tabs, boot } = asked();
  tabs.save(live(OLD));
  tabs.landed('web-a');
  tabs.save(live(NEW));
  assert.equal(boot().restoredUrl('web-a'), NEW);
  tabs.save(live('https://a.test/next')); // ordinary navigation saves promptly
  assert.equal(boot().restoredUrl('web-a'), 'https://a.test/next');
});

test('E: a failed or cancelled load lets the live address win; a close drops the request', () => {
  const failed = asked();
  failed.tabs.save(live(OLD));
  failed.tabs.landed('web-a'); // did-fail-load / stop: the page stayed at /old
  failed.tabs.save(live(OLD));
  assert.equal(failed.boot().restoredUrl('web-a'), OLD);

  const closed = asked();
  closed.tabs.closed('web-a');
  closed.tabs.shown('web-a'); // an id is never reused in the app; this shows only that no request is left behind
  closed.tabs.save(live(OLD));
  assert.equal(closed.boot().restoredUrl('web-a'), OLD);
});

test('E: an unrelated edit while the load is pending keeps the request', () => {
  const { data, tabs, boot } = asked();
  tabs.save(live(OLD));
  data.text = doc([page('web-a', NEW), tasks]); // the writer adds Tasks
  tabs.reload();
  tabs.save(live(OLD));
  assert.equal(boot().restoredUrl('web-a'), NEW);
});

test('F: a discarded tab keeps its whole address when an unrelated edit reloads the file; the disk keeps the site only', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/')]));
  const full = 'https://a.test/login';
  tabs.shown('web-a');
  tabs.save(live(full));
  tabs.discard('web-a', full);
  assert.equal(tabs.restoredUrl('web-a'), full);
  data.text = doc([page('web-a', 'https://a.test/'), tasks]);
  tabs.reload();
  assert.equal(tabs.restoredUrl('web-a'), full);
  assert.equal(JSON.parse(data.text).spaces.global.tabs[0].url, 'https://a.test/');
});

test('F: a real replacement of a sleeping tab\'s address still counts', () => {
  const { data, tabs } = fixture(doc([page('web-a', 'https://a.test/')]));
  tabs.shown('web-a');
  tabs.discard('web-a', 'https://a.test/login');
  data.text = doc([page('web-a', 'https://b.test/')]);
  tabs.reload();
  assert.equal(tabs.restoredUrl('web-a'), 'https://b.test/');
});
