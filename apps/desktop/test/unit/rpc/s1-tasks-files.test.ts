// Task/to-do/schedule, org/run, knowledge and file handlers (R3-S1) against real services:
// task lifecycle as the human, widget to-dos completed as answers, device limits, reorder,
// run cancel, chunked uploads, reads and path confinement for opening files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { newId } from '../../../src/shared/ids.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { ChunkUploads } from '../../../src/runtime/rpc/uploads.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import type { KnowledgeItem } from '../../../src/shared/model/knowledge.ts';
import { OWNER, PHONE, TODO_ONLY, TestClient, rpcFixture } from './s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() }); // the whole table: the person's line is tasks.addLine (task-center.ts)
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  return { ...f, chat, owner: new TestClient(f.server, OWNER), phone: new TestClient(f.server, PHONE), todo: new TestClient(f.server, TODO_ONLY) };
}

const b64 = (text: string) => Buffer.from(text).toString('base64');
/** A calendar slot an hour ahead: a line with a time is the person's own to-do, one without goes to the router (tasks/quick.ts). */
const slot = (clock: { now(): number }) => clock.now() + 3_600_000;


test('tasks.list accepts completedSince (recently finished, newest first)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const early = await f.phone.call<TaskView>('tasks.create', { conversationId: f.chat.id, title: 'Early' });
  const late = await f.phone.call<TaskView>('tasks.create', { conversationId: f.chat.id, title: 'Late' });
  await f.phone.call('tasks.create', { conversationId: f.chat.id, title: 'Open' });
  await f.phone.call('tasks.finish', { id: early.id });
  f.clock.advance(5000);
  const since = f.clock.now();
  await f.phone.call('tasks.finish', { id: late.id });
  const recent = await f.phone.call<TaskView[]>('tasks.list', { status: ['done', 'dropped'], completedSince: since, limit: 50 });
  assert.deepEqual(recent.map((task) => task.title), ['Late']);
  assert.equal((await f.phone.call<TaskView[]>('tasks.list', { completedSince: 0 })).length, 2, 'finished tasks only');
  const negative = await f.phone.request('tasks.list', { completedSince: -1 });
  assert.equal(negative.error?.code, 'bad_request');
  assert.equal(negative.error?.details?.param, 'completedSince');
});

test('chunked uploads above the in-memory size keep the client mime (streamed putPath)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const uploads = new ChunkUploads({ temp: f.paths.temp, files: f.services.files, clock: f.clock, inMemoryMax: 4 });
  const adts = Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f, 0xfc, 0x00, 0x00]); // AAC (ADTS): no magic we sniff
  const uploadId = newId('up');
  const head = { uploadId, name: 'voice note', mime: 'audio/aac', owner: 'owner' };
  await uploads.chunk({ ...head, index: 0, dataBase64: adts.subarray(0, 5).toString('base64'), final: false });
  const { file } = await uploads.chunk({ ...head, index: 1, dataBase64: adts.subarray(5).toString('base64'), final: true });
  assert.equal(file?.mime, 'audio/aac');
  assert.equal(file?.name, 'voice note');
  assert.equal(file?.size, adts.length);
});

test('tasks.complete on a widget to-do is an answer; every phone finishes agent work too (Einfach-Runde 2)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const [todo] = (await f.todo.call<AddLineResult>('tasks.addLine', { text: 'Call the bank about the card', clientId: 'l1', slotAt: slot(f.clock) })).tasks;
  assert.equal(todo.assigneeKind, 'human');
  assert.equal(todo.conversationId, undefined, 'B-054: a to-do from the To-do area is chat-free');
  assert.ok(todo.widget);
  assert.ok((await f.todo.call<TaskView[]>('todos.list')).some((entry) => entry.id === todo.id));
  const done = await f.todo.call<TaskView>('tasks.finish', { id: todo.id, note: 'called' });
  assert.equal(done.status, 'done');
  assert.deepEqual(done.result?.answer, { done: true, note: 'called' });
  assert.ok(!f.db.get("SELECT 1 FROM messages WHERE kind = 'answer'"), 'B-054: no chat, so no receipt – the answer is stored on the to-do');

  const agentTask = f.tasks.create({ conversationId: f.chat.id, title: 'Agent work', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  assert.equal((await f.todo.request('tasks.list')).error, undefined, 'every phone reads the tasks');
  assert.equal((await f.todo.call<TaskView>('tasks.finish', { id: agentTask.id })).status, 'done');
});

test('B-054: a typed line (tasks.addLine) makes a chat-free to-do; no hidden To-do chat is made', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const before = f.chats.list({ includeHidden: true }).length;
  const [todo] = (await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Sign the contract', clientId: 'l2', slotAt: slot(f.clock) })).tasks;
  assert.equal(todo.conversationId, undefined);
  assert.equal(f.chats.list({ includeHidden: true }).length, before, 'no stand-in chat');
  assert.ok((await f.owner.call<TaskView[]>('todos.list')).some((entry) => entry.id === todo.id), 'on For you');
});

test('tasks.delete removes a task', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const b = f.tasks.create({ conversationId: f.chat.id, title: 'B', createdBy: 'human' });
  await f.owner.call('tasks.delete', { id: b.id });
  assert.equal(f.tasks.get(b.id), undefined);
});

test('runs: items, cancel interrupts only running runs; agents.activity comes from the dispatcher', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  // Einfach-Runde 2 point 3: no chat keeps a retry record of its own any more (agents/redelivery.ts went) – an outage puts
  // the turn's own wake back and the dispatcher's account gate holds it (test/unit/dispatcher/account-gate.test.ts).
  const run = f.services.runs.start({ id: newId('run'), agentId: 'ag_ava', conversationId: f.chat.id, trigger: 'message' });
  f.services.runs.item(run.id, { kind: 'tool_call', name: 'shell', data: { cmd: 'ls' } });
  assert.equal((await f.owner.call<unknown[]>('runs.items', { runId: run.id })).length, 1);
  await f.owner.call('runs.cancel', { runId: run.id });
  assert.deepEqual(f.dispatcher.interrupts, [{ agentId: 'ag_ava', conversationId: f.chat.id }]);
  f.services.runs.finish(run.id, { status: 'done' });
  await f.owner.call('runs.cancel', { runId: run.id });
  assert.equal(f.dispatcher.interrupts.length, 1, 'finished runs are not interrupted again');
  assert.equal((await f.owner.request('runs.cancel', { runId: 'run_missing' })).error?.code, 'not_found');
  f.dispatcher.active = [{ agentId: 'ag_ava', runId: run.id, note: 'editing', startedAt: 0 }];
  assert.equal((await f.phone.call<unknown[]>('agents.activity')).length, 1);
  assert.equal((await f.phone.call<unknown[]>('runs.items', { runId: run.id })).length, 1, 'C5: a chat device reads the run details');
  for (const fields of [{ taskId: 'task_other' }, { splitId: 'split_other' }]) {
    const other = f.services.runs.start({ id: newId('run'), agentId: 'ag_ava', conversationId: f.chat.id, trigger: 'task', ...fields });
    await f.owner.call('runs.cancel', { runId: other.id });
  }
});

test('runs.cancel stops the run by id when the dispatcher can (never another turn of the agent)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const cancelled: string[] = [];
  Object.assign(f.dispatcher, { cancelRun: async (runId: string) => { cancelled.push(runId); return true; } });
  const run = f.services.runs.start({ id: newId('run'), agentId: 'ag_ava', trigger: 'task' }); // no chat
  await f.owner.call('runs.cancel', { runId: run.id });
  assert.deepEqual(cancelled, [run.id]);
  assert.deepEqual(f.dispatcher.interrupts, [], 'no agent-wide interrupt');
});

test('knowledge: list pages with a numeric cursor', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const store = new KnowledgeStore({ db: f.db, clock: f.clock, bus: f.bus });
  (f.services as { knowledge: unknown }).knowledge = store;
  for (let i = 0; i < 3; i++) {
    f.clock.advance(1);
    store.memoryWrite({ title: `Fact ${i}`, text: `Body ${i}`, kind: 'fact', by: 'human' });
  }
  const page1 = await f.owner.call<{ items: KnowledgeItem[]; next?: string }>('knowledge.list', { limit: 2 });
  assert.equal(page1.items.length, 2);
  assert.equal(page1.items[0].createdBy, 'human');
  assert.equal(page1.next, '2');
  const page2 = await f.owner.call<{ items: KnowledgeItem[]; next?: string }>('knowledge.list', { limit: 2, cursor: page1.next });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.next, undefined);
  assert.equal((await f.owner.request('knowledge.list', { cursor: 'abc' })).error?.code, 'bad_request');
  assert.equal((await f.phone.request('knowledge.list', {})).error, undefined, 'every phone reads knowledge');
});

test('files: base64 upload, get and read with a size cap', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const ref = await f.phone.call<FileRef>('files.upload', { name: 'notes.txt', dataBase64: b64('hello world') });
  assert.equal(ref.mime, 'text/plain');
  assert.equal((await f.phone.call<FileRef>('files.get', { id: ref.id })).size, 11);
  const read = await f.phone.call<{ dataBase64: string; mime: string }>('files.read', { id: ref.id });
  assert.equal(Buffer.from(read.dataBase64, 'base64').toString(), 'hello world');
  assert.equal((await f.phone.request('files.read', { id: ref.id, maxBytes: 5 })).error?.code, 'bad_request');
  assert.equal((await f.phone.request('files.upload', { name: 'x', dataBase64: '***' })).error?.code, 'bad_request');
  assert.equal((await f.phone.request('files.get', { id: 'a'.repeat(64) })).error?.code, 'not_found');
});

test('files.uploadChunk assembles chunks in order, per owner, and cleans up', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const uploadId = newId('up');
  const parts = ['first-', 'second-', 'third'];
  const chunk = (client: TestClient, index: number, final = false) =>
    client.request('files.uploadChunk', { uploadId, index, dataBase64: b64(parts[index]), final, name: 'take 1.txt', mime: 'text/plain' });
  assert.deepEqual((await chunk(f.phone, 0)).result, { received: 6 });
  assert.equal((await chunk(f.phone, 2)).error?.code, 'conflict', 'index order is enforced');
  assert.equal((await chunk(f.owner, 1)).error?.code, 'forbidden', 'another client cannot append');
  assert.deepEqual((await chunk(f.phone, 1)).result, { received: 13 });
  const last = await chunk(f.phone, 2, true);
  const file = (last.result as { received: number; file: FileRef }).file;
  assert.equal(file.name, 'take 1.txt');
  assert.equal(file.size, 18);
  assert.equal(Buffer.from(await f.services.files.read(file.id)).toString(), 'first-second-third');
  assert.deepEqual(readdirSync(path.join(f.paths.temp, 'uploads')), [], 'temp data removed');
  assert.equal((await chunk(f.phone, 1)).error?.code, 'not_found', 'finished uploads cannot continue');
  assert.deepEqual((await chunk(f.phone, 2, true)).result, last.result, 'the last chunk again (its answer was lost) names the same file');
  assert.equal((await chunk(f.owner, 2, true)).error?.code, 'forbidden', 'nobody else learns of it');
  f.clock.advance(31 * 60_000);
  assert.equal((await chunk(f.phone, 2, true)).error?.code, 'not_found', 'as long as an unfinished upload, no longer');
  assert.equal((await f.phone.request('files.uploadChunk', { uploadId: 'bad', index: 0, dataBase64: '', name: 'x' })).error?.code, 'bad_request');
});

test('files.uploadChunk sessions expire after 30 minutes without chunks', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const uploadId = newId('up');
  await f.phone.call('files.uploadChunk', { uploadId, index: 0, dataBase64: b64('abc'), name: 'a.txt' });
  f.clock.advance(31 * 60_000);
  assert.equal((await f.phone.request('files.uploadChunk', { uploadId, index: 1, dataBase64: b64('def'), name: 'a.txt', final: true })).error?.code, 'not_found');
});

/** The PC's upload code over the fixture's store and clock; `boot` again is the app started anew on the same disk. */
function uploadsOf(f: ReturnType<typeof setup>) {
  const root = path.join(f.paths.temp, 'uploads');
  const boot = () => new ChunkUploads({ temp: f.paths.temp, files: f.services.files, clock: f.clock });
  const uploadId = newId('up');
  const send = async (to: ChunkUploads, index: number, text: string, final = false) =>
    to.chunk({ uploadId, index, dataBase64: b64(text), final, name: 'a.txt', mime: 'text/plain', owner: 'owner' });
  const text = async (file?: FileRef) => Buffer.from(await f.services.files.read(file!.id)).toString();
  return { root, boot, send, text };
}

test('a first chunk that comes again under the same id stands in the file once: after a restart, and as its session expires', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const { boot, send, text } = uploadsOf(f);
  await send(boot(), 0, 'abc');
  const uploads = boot();
  await send(uploads, 0, 'abc');
  assert.equal(await text((await send(uploads, 1, 'def', true)).file), 'abcdef');

  await send(uploads, 0, 'ghi');
  f.clock.advance(31 * 60_000);
  await send(uploads, 0, 'ghi'); // the folder of the expired one is being removed right now
  assert.equal(await text((await send(uploads, 1, 'jkl', true)).file), 'ghijkl');
});

test('a chunk that could not be written ends the upload: nothing goes behind half a chunk', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const { root, boot, send, text } = uploadsOf(f);
  const uploads = boot();
  await send(uploads, 0, 'abc');
  const file = path.join(root, readdirSync(root)[0]!, 'a.txt');
  rmSync(file);
  mkdirSync(file); // stands for a disk that takes no more
  await assert.rejects(send(uploads, 1, 'def'));
  assert.equal(uploads.open, 0);
  assert.deepEqual(readdirSync(root), []);
  await assert.rejects(send(uploads, 1, 'def'), { code: 'not_found' });
  await send(uploads, 0, 'abc');
  assert.equal(await text((await send(uploads, 1, 'def', true)).file), 'abcdef');
});

test('the sweep removes what an earlier run left, never the folder of a long upload that still goes on', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const { root, boot, send, text } = uploadsOf(f);
  const uploads = boot();
  await send(uploads, 0, 'abc');
  const running = path.join(root, readdirSync(root)[0]!);
  const left = path.join(root, newId('up'));
  mkdirSync(left);
  const old = new Date(f.clock.now() - 40 * 60_000);
  for (const dir of [left, running]) utimesSync(dir, old, old);
  f.clock.advance(11 * 60_000);
  await send(uploads, 1, 'def');
  for (let i = 0; i < 100 && existsSync(left); i++) await new Promise((done) => setTimeout(done, 20));
  assert.ok(!existsSync(left), 'the leftover is gone');
  assert.ok(existsSync(running), 'the running one stays');
  assert.equal(await text((await send(uploads, 2, 'ghi', true)).file), 'abcdefghi');
});

const GB = 1024 ** 3;
/** The upload code with a disk of its own; `upload` is one file on its way, each with its own id. */
function onDisk(f: ReturnType<typeof setup>, free: () => number, more: Partial<ConstructorParameters<typeof ChunkUploads>[0]> = {}) {
  const root = path.join(f.paths.temp, 'uploads');
  const uploads = new ChunkUploads({ temp: f.paths.temp, files: f.services.files, clock: f.clock, free: async () => free(), ...more });
  const upload = (name: string, size?: number, owner = 'owner') => {
    const uploadId = newId('up');
    return async (index: number, text: string, final = false) => uploads.chunk({ uploadId, index, dataBase64: b64(text), final, name, size, owner });
  };
  const text = async (file?: FileRef) => Buffer.from(await f.services.files.read(file!.id)).toString();
  return { root, uploads, upload, text, folders: () => existsSync(root) ? readdirSync(root).length : 0 };
}
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await new Promise((next) => setTimeout(next, 20)); };

test('no upload is too large by itself: the room on the disk decides, and a file that names its size hears it with the first chunk', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  let free = 10 * GB;
  const { uploads, upload, text, folders } = onDisk(f, () => free);
  const film = upload('film.mp4', 5 * GB);
  assert.equal((await film(0, 'abc')).received, 3, 'far over the 300 MB of before');
  await assert.rejects(upload('series.mkv', 20 * GB)(0, 'abc'), { code: 'bad_request', message: 'The PC has room for 9.7 GB, and series.mkv has 20.0 GB.' });
  assert.equal(uploads.open, 1, 'the refused one is forgotten');
  assert.equal(folders(), 1);

  free = 0; // something else filled the disk meanwhile
  const note = upload('note.txt'); // an app from before names no size
  await note(0, 'abc');
  assert.equal(await text((await note(1, 'def', true)).file), 'abcdef', 'a small file always goes in');
  await assert.rejects(film(1, 'def'), { code: 'bad_request', message: 'The PC has no more room for film.mp4.' });
  assert.equal(uploads.open, 0);
  assert.equal(folders(), 0, 'and what lay here of it gave its room back');
});

test('on a short disk an upload nobody goes on with gives its room to the next one of the same device, never one of another device', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const disk = { folders: () => 0 };
  const { uploads, upload, folders } = onDisk(f, () => 10 * GB - 4 * GB * disk.folders()); // every started upload holds 4 GB
  disk.folders = folders;
  const left = upload('left.mp4', 4 * GB, 'device:a');
  const other = upload('other.mp4', GB, 'device:b');
  await left(0, 'abc');
  await other(0, 'abc');
  const next = upload('next.mp4', 5 * GB, 'device:a');
  await assert.rejects(next(0, 'abc'), { code: 'bad_request', message: 'The PC has room for 1.7 GB, and next.mp4 has 5.0 GB.' });
  assert.equal(uploads.open, 2, 'the other one may still be on its way');
  f.clock.advance(3 * 60_000);
  assert.equal((await next(0, 'abc')).received, 3);
  await assert.rejects(left(1, 'def'), { code: 'not_found' });
  assert.equal((await other(1, 'def')).received, 6);
  assert.equal(folders(), 2);
});

test('an upload nobody goes on with leaves the disk after 30 minutes, also when no other upload ever comes', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const armed: { fire: () => void; ms: number }[] = [];
  const timers = { set: (fire: () => void, ms: number) => armed.push({ fire, ms }), clear: () => undefined };
  const { uploads, upload, folders } = onDisk(f, () => 10 * GB, { timers });
  const film = upload('film.mp4', GB);
  await film(0, 'abc');
  f.clock.advance(10 * 60_000);
  await film(1, 'def');
  assert.deepEqual(armed.map((timer) => timer.ms), [30 * 60_000 + 1000]);
  f.clock.advance(20 * 60_000 + 1000);
  armed[0]!.fire();
  assert.equal(uploads.open, 1, 'its last chunk is only 20 minutes old');
  assert.equal(armed[1]?.ms, 10 * 60_000);
  f.clock.advance(10 * 60_000);
  armed[1]!.fire();
  assert.equal(uploads.open, 0);
  await until(() => folders() === 0);
  assert.equal(folders(), 0);
  assert.equal(armed.length, 2, 'no open upload, no timer');
});

test('a busy final chunk survives expiry and a lost answer, without a second write', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const armed: (() => void)[] = [];
  const timers = { set: (fire: () => void) => armed.push(fire), clear: () => undefined };
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  let writes = 0;
  const store = f.services.files;
  const files = Object.assign(Object.create(store) as typeof store, {
    putPath: async (...args: Parameters<typeof store.putPath>) => {
      writes++;
      await gate;
      return store.putPath(...args);
    },
  });
  const { upload, uploads, folders, text } = onDisk(f, () => 10 * GB, { files, inMemoryMax: 4, timers });
  const send = upload('film.txt', 6);
  assert.equal((await send(0, '')).received, 0);
  const last = send(1, 'abcdef', true);
  await until(() => writes === 1);
  assert.equal(writes, 1);
  f.clock.advance(31 * 60_000);
  armed[0]!();
  assert.equal(uploads.open, 1, 'still visible to the sweep and to retries');
  assert.equal(armed.length, 1, 'no busy loop while hashing');
  const retry = send(1, 'abcdef', true);
  resume();
  assert.deepEqual(await last, await retry);
  assert.equal(await text((await retry).file), 'abcdef');
  assert.equal(writes, 1);
  assert.equal(folders(), 0);
});

test('the last chunk makes a large upload the stored file itself; a disk that is full then is said in words', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  let full = false;
  const taken: unknown[] = [];
  const store = f.services.files;
  const files = Object.assign(Object.create(store) as typeof store, {
    putPath: async (...args: Parameters<typeof store.putPath>) => {
      if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      taken.push(args.slice(2));
      return store.putPath(...args);
    },
  });
  const { uploads, upload, text, folders } = onDisk(f, () => 10 * GB, { files, inMemoryMax: 4 });
  const film = upload('film.txt');
  await film(0, 'abc');
  assert.equal(await text((await film(1, 'def', true)).file), 'abcdef');
  assert.deepEqual(taken, [[undefined, { take: true }]]);
  assert.equal(folders(), 0);
  full = true;
  await assert.rejects(upload('next.txt')(0, 'abcdefg', true), { code: 'bad_request', message: 'The PC has no more room for next.txt.' });
  assert.equal(uploads.open, 0);
  assert.equal(folders(), 0);
});

test('files.openPath only opens files in the workspace or data folder, never executables or account homes', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const report = path.join(f.paths.workspace, 'report.pdf');
  writeFileSync(report, '%PDF-1.4');
  const script = path.join(f.paths.workspace, 'run.bat');
  writeFileSync(script, 'echo hi');
  mkdirSync(path.join(f.paths.accounts, 'codex-1'), { recursive: true });
  const auth = path.join(f.paths.accounts, 'codex-1', 'auth.json');
  writeFileSync(auth, '{}');
  const outside = path.join(path.dirname(f.paths.workspace), 'elsewhere.txt');
  writeFileSync(outside, 'x');

  await f.owner.call('files.openPath', { path: report });
  await f.owner.call('files.openPath', { path: script, reveal: true });
  assert.equal(f.opened.length, 2);
  assert.equal((await f.owner.request('files.openPath', { path: script })).error?.code, 'forbidden');
  writeFileSync(`${script}.`, 'echo hi'); // Windows drops the trailing dot (same file); elsewhere a second file
  assert.equal((await f.owner.request('files.openPath', { path: `${script}.` })).error?.code, 'forbidden', 'trailing dot does not hide .bat');
  assert.equal((await f.owner.request('files.openPath', { path: auth })).error?.code, 'forbidden');
  assert.equal((await f.owner.request('files.openPath', { path: outside })).error?.code, 'forbidden');
  assert.equal((await f.owner.request('files.openPath', { path: path.join(f.paths.workspace, '..', 'elsewhere.txt') })).error?.code, 'forbidden');
  assert.equal((await f.owner.request('files.openPath', { path: path.join(f.paths.workspace, 'missing.pdf') })).error?.code, 'not_found');
  assert.equal((await f.phone.request('files.openPath', { path: report })).error?.code, 'forbidden', 'owner only');
});

test('files.open opens a named copy of the blob (with an extension)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0]);
  const ref = await f.owner.call<FileRef>('files.upload', { name: 'screenshot', dataBase64: png.toString('base64') });
  await f.owner.call('files.open', { id: ref.id });
  const opened = f.opened[0].path;
  assert.equal(path.basename(opened), 'screenshot.png');
  assert.ok(opened.startsWith(path.join(f.paths.temp, 'open')));
  assert.deepEqual(readFileSync(opened), png);
  assert.equal((await f.phone.request('files.open', { id: ref.id })).error?.code, 'forbidden');

  // "setup.exe." / "setup.exe " would run as setup.exe on Windows (and the copy drops the dot).
  for (const name of ['setup.exe.', 'setup.exe ', 'tool.searchconnector-ms']) {
    const exe = await f.owner.call<FileRef>('files.upload', { name, dataBase64: b64(`MZ ${name}`) });
    assert.equal((await f.owner.request('files.open', { id: exe.id })).error?.code, 'forbidden', name);
  }
  const before = f.opened.length;
  const exe = await f.owner.call<FileRef>('files.upload', { name: 'setup.exe.', dataBase64: b64('MZ setup.exe.') });
  await f.owner.call('files.open', { id: exe.id, reveal: true });
  assert.equal(f.opened.length, before + 1, 'show in folder stays possible');
});

test('files.open: bytes still on another PC are a clear error, APKs go directly to their folder', async (t) => {
  // Owner 05.11.2026 20:18: the APK posted on the server, clicked on the notebook → ENOENT copyfile, "Something went wrong".
  const f = setup();
  t.after(f.cleanup);
  const apk = Buffer.from('PK android package');
  const ref = await f.owner.call<FileRef>('files.upload', { name: 'Autark-Android-preview.apk', dataBase64: apk.toString('base64') });
  rmSync(f.services.files.path(ref.id));
  const missing = await f.owner.request('files.open', { id: ref.id });
  assert.equal(missing.error?.code, 'unavailable', 'no linked PC has the bytes: a named error, not internal');

  writeFileSync(f.services.files.path(ref.id), apk);
  const host = f.services.host;
  const open = host.openPath;
  const calls: Array<{ target: string; reveal: boolean | undefined }> = [];
  host.openPath = async (target, reveal) => {
    calls.push({ target, reveal });
    // Real Electron on Windows returns success while opening the app chooser, not an error.
    return open(target, reveal);
  };
  await f.owner.call('files.open', { id: ref.id });
  const shown = f.opened.at(-1);
  assert.equal(shown?.reveal, true, 'shown in its folder instead');
  assert.equal(path.basename(shown?.path ?? ''), 'Autark-Android-preview.apk');
  assert.deepEqual(readFileSync(shown?.path ?? ''), apk);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reveal, true, 'no OS-open attempt or app chooser for an Android installer');
});

test('B-080: files.open opens once – a failed open is that failure, never a second open in the folder', async (t) => {
  // Live 07.11.2026: the editor started 29 s after the click, the host's timeout fired first and Explorer opened too.
  const f = setup();
  t.after(f.cleanup);
  const ref = await f.owner.call<FileRef>('files.upload', { name: 'report.unassigned', dataBase64: b64('report') });
  const host = f.services.host;
  const calls: Array<{ target: string; reveal: boolean | undefined }> = [];
  host.openPath = async (target, reveal) => {
    calls.push({ target, reveal });
    throw new Error('No application is associated with the specified file for this operation.');
  };
  const before = f.opened.length;
  const failed = await f.owner.request('files.open', { id: ref.id });
  assert.ok(failed.error, "the open's own failure reaches the client");
  assert.deepEqual(calls.map((call) => call.reveal), [false], 'exactly one host call, no reveal');
  assert.equal(f.opened.length, before, 'nothing shown in a folder');
  calls.length = 0;
  await f.owner.request('files.open', { id: ref.id, reveal: true });
  assert.deepEqual(calls.map((call) => call.reveal), [true], 'showing it in its folder is asked for on its own');
});

test('the phone bubble gives its draft through the one task door: the Tasks field\'s line rule, files on the first, a retry makes nothing twice', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const text = 'Call the dentist tomorrow at 9:00\nBuy a stamp';
  const before = await f.todo.call<TaskView[]>('todos.list');
  const image = await f.phone.call<FileRef>('files.upload', { name: 'screen.png', dataBase64: b64('test attachment') });
  const send = { text, clientId: 'bubble', attachments: [{ fileId: image.id }], from: 'phone' };
  const { tasks: [task, another] } = await f.phone.call<AddLineResult>('tasks.addLine', send);
  assert.equal(task.title, 'Call the dentist');
  assert.equal(typeof task.at, 'number');
  assert.equal(another.title, 'Buy a stamp');
  assert.notEqual(another.assigneeKind, 'human', 'a line without a time that names nobody goes to the router (07.12.2026)');
  assert.equal(task.conversationId, undefined);
  assert.equal(task.files?.[0]?.fileId, image.id);
  assert.ok(!another.files?.length);
  const again = (await f.phone.call<AddLineResult>('tasks.addLine', send)).tasks;
  assert.deepEqual(again.map((made) => made.id), [task.id, another.id], 'the same clientId answers the first tasks');
  assert.equal((await f.todo.call<TaskView[]>('todos.list')).length, before.length + 1, 'the timed line is the person\'s own');
});
