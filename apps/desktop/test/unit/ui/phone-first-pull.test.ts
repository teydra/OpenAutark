// A phone that was just paired says it is loading until its first pull has ended once (5.1.29): the connection's own load is
// done long before its store holds the tasks and agents, so an empty list then said "Nothing to do." of a full company.
// Owns: these assertions on the lists' waiting words (shell/connection-line.ts notLoaded) over the phone's real store and
// page. Never: a real channel or IndexedDB (answers given by hand and a map).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../tools/helpers.ts';
import { readRow, TABLES } from '../../../src/runtime/devices/sync/tables.ts';
import type { FeedPage, FeedRow } from '../../../src/shared/api/methods-receipts.ts';
import { LocalPage } from '../../../src/ui/pwa/local-page.ts';
import { PhoneUnits, type Ask, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { readLocal } from '../../../src/ui/lib/local-store.ts';
import { loaded } from '../../../src/ui/lib/store.ts';
import { dropTask, taskViews } from '../../../src/ui/lib/task-map.ts';
import { down, notLoaded } from '../../../src/ui/shell/connection-line.ts';

/** '' is the loader (shell/NotLoaded.tsx), words name the PC the lists wait for; null, the lists' own empty words, is neither. */
const WAITS = /^(|Waiting for .+…)$/;
const POS = 'units.pos';

function memoryBackend(): UnitBackend & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key) => structuredClone(data.get(key)), set: async (key, value) => { data.set(key, structuredClone(value)); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

/** One task's row as it travels from a PC. */
function taskRow(): FeedRow {
  const h = setup();
  const task = h.tasks.create({ title: 'Call the baker', assigneeKind: 'human', createdBy: 'human', conversationId: h.chat.id });
  return { k: 'tasks', id: task.id, s: readRow(h.services, TABLES.find((one) => one.name === 'tasks')!, task.id, 'dev_self')!, l: 1, at: h.clock.now(), by: 'dev_self' };
}

/** A PC's list of `rows`, one row a page; `gate` holds or breaks each answer. */
const pcWith = (rows: FeedRow[], gate: (ask: Ask) => Promise<void> = async () => undefined, epoch = 'pc') => async (ask: Ask): Promise<FeedPage> => {
  await gate(ask);
  const after = ask.epoch === epoch ? ask.after ?? 0 : 0;
  return { rows: rows.slice(after, after + 1), next: Math.min(after + 1, rows.length), more: after + 1 < rows.length, epoch };
};

function clearTasks(): void {
  for (const id of [...taskViews.peek().keys()]) dropTask(id);
}

/** The phone's page opened on `backend`; the connection's own load (settings, session) is done, as loadAll leaves it. */
async function open(t: TestContext, backend: UnitBackend, ask: (ask: Ask) => Promise<FeedPage>): Promise<LocalPage> {
  clearTasks();
  readLocal(true);
  const page = new LocalPage(new PhoneUnits(backend, ask));
  t.after(() => { page.stop(); readLocal(false); loaded.value = false; clearTasks(); });
  await page.start();
  loaded.value = true;
  return page;
}

test('while the first pull is open the lists say they load; its end brings the rows and takes the words away', async (t) => {
  const row = taskRow();
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const page = await open(t, memoryBackend(), pcWith([row], () => held));
  const pull = page.units.pull();
  assert.match(notLoaded.value ?? '(nothing)', WAITS, 'nothing came yet: an empty list claims nothing');
  answer();
  await pull;
  assert.ok(taskViews.peek().has(row.id));
  assert.equal(notLoaded.value, null);
});

test('a company without tasks says so once the first pull has ended', async (t) => {
  const page = await open(t, memoryBackend(), pcWith([]));
  assert.match(notLoaded.value ?? '(nothing)', WAITS);
  await page.units.pull();
  assert.equal(notLoaded.value, null);
});

test('a pull that broke off half way is no end; the next one that gets there is', async (t) => {
  let broken = true;
  const page = await open(t, memoryBackend(), pcWith([taskRow(), taskRow()], async (ask) => { if (broken && ask.after) throw new Error('link lost'); }));
  await assert.rejects(page.units.pull(), /link lost/);
  assert.match(notLoaded.value ?? '(nothing)', WAITS);
  broken = false;
  await page.units.pull();
  assert.equal(notLoaded.value, null);
});

test('the link lost before the first pull ended: the lists wait for the PC', async (t) => {
  const page = await open(t, memoryBackend(), async () => { throw new Error('link lost'); });
  t.after(() => { down.value = false; });
  await assert.rejects(page.units.pull(), /link lost/);
  assert.equal(notLoaded.value, '', 'the loader');
  down.value = true; // away for longer than the grace
  assert.match(notLoaded.value ?? '(nothing)', /^Waiting for .+…$/);
});

test('a restart on a store that was filled once waits for nothing, also without a PC', async (t) => {
  const backend = memoryBackend();
  const first = await open(t, backend, pcWith([]));
  await first.units.pull();
  first.stop();
  await open(t, backend, async () => { throw new Error('no PC'); });
  assert.equal(notLoaded.value, null);
});

test('a store of an older version keeps showing its rows and counts as filled at its next whole pull', async (t) => {
  const row = taskRow();
  const backend = memoryBackend();
  backend.data.set(`unit:tasks/${row.id}`, { l: row.l, at: row.at, by: row.by, s: row.s });
  backend.data.set(POS, { epoch: 'pc', after: { pc: 1 } });
  const page = await open(t, backend, pcWith([row]));
  assert.ok(taskViews.peek().has(row.id), 'the rows are there before any PC answers');
  await page.units.pull();
  assert.equal(notLoaded.value, null);
});

test('a phone that forgot its store starts again', async (t) => {
  const page = await open(t, memoryBackend(), pcWith([]));
  await page.units.pull();
  assert.equal(notLoaded.value, null);
  await page.units.forget();
  assert.match(notLoaded.value ?? '(nothing)', WAITS);
  await page.units.pull();
  assert.equal(notLoaded.value, null);
});

test('outside a phone app the connection\'s own load decides, as before', (t) => {
  t.after(() => { loaded.value = false; });
  readLocal(false);
  loaded.value = false;
  assert.match(notLoaded.value ?? '(nothing)', WAITS);
  loaded.value = true;
  assert.equal(notLoaded.value, null);
});
