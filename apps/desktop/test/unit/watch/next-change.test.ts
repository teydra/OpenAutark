// A watch never goes silent, and a new watch sees the next change: a folder watcher that errors is opened again, and a watch
// made or set again takes its own first look at once – also when a read for its page or phone was already on the way.
// Owns: these assertions only. Never: the network, a real phone, or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { agent } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { noticesOf, type PhoneNotice } from '../../../src/runtime/phone/notifications.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { watchOf } from '../../../src/runtime/watch/fire.ts';
import { seeFolder } from '../../../src/runtime/watch/folder.ts';
import { NoticeReader } from '../../../src/runtime/watch/notification.ts';
import { PAGE_EVERY_MS, PageReader } from '../../../src/runtime/watch/page.ts';
import { Watches } from '../../../src/runtime/watch/service.ts';

function setup(t: { after(fn: () => void): void }) {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  /** tasks.add, or tasks.update of `id`; one clock tick later each time, so every watch has its own key. */
  const set = async (when: unknown, id?: string) => {
    f.clock.advance(1);
    const tool = taskTools.find((entry) => entry.name === (id ? 'tasks.update' : 'tasks.add'))!;
    const ctx = { agent: f.org.get('ag_ava'), runId: 'run_1', mode: 'general', services: f.services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
    const result = (await tool.run(id ? { id, when } : { title: 'Tell me.', when }, ctx)) as ToolOutput;
    assert.ok(!result.isError, JSON.stringify(result.content));
    return id ?? (result.structured as { taskId: string }).taskId;
  };
  const notes = (id: string) => f.services.wakes.list('ag_ava').filter((wake) => wake.taskId === id && wake.note?.startsWith('What I watch')).map((wake) => wake.note!);
  return { f, set, notes };
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400 && !done(); i++) await sleep(5);
  assert.ok(done(), what);
}

function folderWatch(t: { after(fn: () => void): void }) {
  const s = setup(t);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  const service = new Watches(s.f.services, { debounceMs: 1 });
  t.after(() => { service.stop(); rmSync(dir, { recursive: true, force: true }); });
  const listed = (id: string) => new KvRepo(s.f.services.db).has('watch', `folder:${watchOf(s.f.services, id)!.key}`);
  return { ...s, dir, service, listed };
}

test('folder: after an OS watcher error the next minute opens it again and reports what came meanwhile', async (t) => {
  const { set, notes, dir, service, listed } = folderWatch(t);
  const handles: Array<EventEmitter & { closed: boolean; close(): void }> = [];
  t.mock.method(fs, 'watch', () => {
    const handle = Object.assign(new EventEmitter(), { closed: false, close() { this.closed = true; } });
    handles.push(handle);
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const id = await set({ folder: dir });
  service.sync();
  await until(() => listed(id), 'the first listing');
  handles[0].emit('error', new Error('volume unavailable'));
  writeFileSync(path.join(dir, 'invoice.pdf'), '1');
  await service.tick();
  await until(() => notes(id).length > 0, 'the file that came after the error wakes');
  assert.match(notes(id)[0], /added "invoice\.pdf"/);
  await service.tick();
  assert.deepEqual(handles.map((handle) => handle.closed), [true, false], 'one new watcher, kept');
});

test('folder: the same folder set again takes its own first look, so the next file wakes', async (t) => {
  const { set, notes, dir, service, listed } = folderWatch(t);
  const id = await set({ folder: dir });
  service.sync();
  await until(() => listed(id), 'the first listing');
  await set({ folder: dir }, id);
  service.sync();
  await until(() => listed(id), 'the watch set again is listed before anything moves');
  writeFileSync(path.join(dir, 'invoice.pdf'), '1');
  await until(() => notes(id).length > 0, 'the next file wakes');
  assert.match(notes(id)[0], /added "invoice\.pdf"/);
});

test('page: a second watch on a page is read at once, once, and sees the next change', async (t) => {
  const { f, set, notes } = setup(t);
  let body = 'Price 10';
  let reads = 0;
  const reader = new PageReader(f.services, async () => { reads++; return body; });
  await set({ page: 'https://shop.example/tv' });
  await reader.check();
  const second = await set({ page: 'https://shop.example/tv', part: 'Price' });
  await set({ page: 'https://shop.example/tv', part: 'Nowhere' });
  await reader.check();
  await reader.check();
  assert.equal(reads, 2, 'one early read for the new watches, none for a part that is not there');
  body = 'Price 5';
  f.clock.advance(PAGE_EVERY_MS);
  await reader.check();
  assert.match(notes(second)[0] ?? '', /"10" → "5"/);
});

test('page: a watch made while its page is being read gets its first look right after; a failing page keeps its wait', async (t) => {
  const { f, set, notes } = setup(t);
  let body = 'Price 10';
  let reads = 0;
  let fail = false;
  let hold: Promise<void> | undefined;
  const reader = new PageReader(f.services, async () => {
    reads++;
    await hold;
    if (fail) throw new Error('offline');
    return body;
  });
  await set({ page: 'https://shop.example/tv' });
  const gate = Promise.withResolvers<void>();
  hold = gate.promise;
  const pending = reader.check();
  const second = await set({ page: 'https://shop.example/tv', part: 'Price' });
  await reader.check();
  assert.equal(reads, 1, 'one read at a time');
  hold = undefined;
  gate.resolve();
  await pending;
  assert.equal(reads, 2, 'the watch made meanwhile is read right after');
  body = 'Price 5';
  f.clock.advance(PAGE_EVERY_MS);
  await reader.check();
  assert.match(notes(second)[0] ?? '', /"10" → "5"/);
  fail = true;
  f.clock.advance(PAGE_EVERY_MS);
  await reader.check();
  const before = reads;
  await set({ page: 'https://shop.example/tv' });
  await reader.check();
  assert.equal(reads, before, 'a new watch does not cut a failed page\'s wait short');
});

test('page and folder: a read that comes back after the task watches something else wakes nobody', async (t) => {
  const { f, set, notes } = setup(t);
  let body = 'Price 10';
  let hold: Promise<void> | undefined;
  const reader = new PageReader(f.services, async () => { await hold; return body; });
  const page = await set({ page: 'https://shop.example/tv', part: 'Price' });
  await reader.check();
  const gate = Promise.withResolvers<void>();
  hold = gate.promise;
  body = 'Price 5';
  f.clock.advance(PAGE_EVERY_MS);
  const pending = reader.check();
  await set({ mail: { subject: 'Shipping' } }, page);
  gate.resolve();
  await pending;
  assert.deepEqual(notes(page), [], 'the old page');

  const folder = await set({ folder: os.tmpdir() });
  await seeFolder(f.services, folder, os.tmpdir(), async () => ({}));
  const listing = Promise.withResolvers<Record<string, string>>();
  const late = seeFolder(f.services, folder, os.tmpdir(), () => listing.promise);
  await set({ mail: { subject: 'Shipping' } }, folder);
  listing.resolve({ 'a.pdf': '1:1' });
  await late;
  assert.deepEqual(notes(folder), [], 'the old folder');
});

test('notification: a watch made while the phone is being asked gets its first look right after', async (t) => {
  const { f, set, notes } = setup(t);
  const S9 = 'dev_s9000000001';
  let buffer: PhoneNotice[] = [];
  let asked = 0;
  let hold: Promise<void> | undefined;
  Object.assign(f.services, { phones: { useOf: () => 'on', here: () => ({ app: [S9], adb: [] }), notices: async (_id: string, since: number) => {
    asked++;
    await hold;
    return { serial: S9, notices: buffer.filter((notice) => notice.at > since) };
  } } });
  const reader = new NoticeReader(f.services);
  const first = await set({ notification: { from: 'Anna' } });
  await reader.check();
  assert.equal(asked, 1, 'nothing new: one pull');
  const gate = Promise.withResolvers<void>();
  hold = gate.promise;
  const pending = reader.check();
  const second = await set({ notification: { text: 'arrived' } });
  await reader.check();
  assert.equal(asked, 2, 'one request at a time');
  hold = undefined;
  gate.resolve();
  await pending;
  assert.equal(asked, 3, 'the watch made meanwhile is asked for right after');
  buffer = noticesOf(S9, { notices: [{ key: 'n1', at: 100, app: 'chat.example', label: 'Chat', title: 'Anna', text: 'Parcel arrived', actions: [] }] }).notices;
  await reader.check();
  assert.deepEqual([notes(first).length, notes(second).length], [1, 1]);
});
