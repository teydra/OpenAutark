// The unsent task line stays on this device until he sends it (owner, 29.12.2026) and is never lost there: over a restart, with
// a second tab, with a full device, with a file only this page has, with an answer that got lost.
// What becomes a task of its own, and that it arrives once: line-own-entries.test.ts. What is left of the line page and bubble
// once shared: line-handover.test.ts. The sides: line-rig.ts.
// Owns: these assertions only. Never: a page, a socket or a microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACE } from '../../../src/shared/flow/again.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { NO_CHOICE } from '../../../src/shared/model/task-line.ts';
import type { KeptLine } from '../../../src/ui/tasks/line-sync.ts';

const { bytes, cold, connected, LineOutbox, lost, pc, rec, side, storage, typed, wait } = await import('./line-rig.ts');
const { localFileBlob, stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { LineDrafts } = await import('../../../src/ui/tasks/line-drafts.ts');
const { isKeptLine } = await import('../../../src/ui/tasks/line-sync.ts');

test('a crash offline keeps text and recordings on the device; a new page has them before any PC answers', async () => {
  const server = pc();
  const first = side(server);
  first.state.open = false;
  await first.sync.begin();
  first.type('Ask Anna'); first.add('c'); await wait(20); // no save's pace waited for
  first.crash();
  const again = side(server, first.kv);
  again.state.open = false;
  again.type('typed before'); // the field was there first
  await again.sync.begin();
  assert.equal(again.line.text.peek(), 'typed before');
  assert.deepEqual((await again.entries()).map((one) => [one.text, one.refused, one.attachments.map((file) => file.fileId)]), [['Ask Anna', true, ['c']]]);
  again.crash();
  const third = side(server, first.kv);
  third.state.open = false;
  await third.sync.begin();
  assert.equal(third.line.text.peek(), 'typed before', 'an empty field takes what was kept');
  assert.equal((await third.entries()).length, 1);
  third.crash();
});

test('what he writes and picks stays on this device: the PC and another device see nothing of it before he sends it', async (t) => {
  await connected();
  const server = pc(), here = side(server), other = side(server);
  await here.sync.begin(); await other.sync.begin();
  const asked: string[] = [];
  t.mock.method(rpc, 'call', async (method: string) => { asked.push(method); throw lost(); });
  const calls = here.state.calls;
  here.type('Just text');
  here.line.files.value = [stageFile(new File(['picture'], 'page.png', { type: 'image/png' }))];
  await wait(60);
  here.online(false); here.online(true); await wait(60);
  assert.deepEqual([asked, server.line.text, server.emptied], [[], '', 0]);
  assert.equal(here.state.calls, calls + 1, 'it only looks for the line left there');
  assert.deepEqual([other.line.text.peek(), other.onPc(), await other.entries()], ['', undefined, []]);
  assert.equal((here.kv.map.get('taskdraft:line') as KeptLine).body.text, 'Just text');
  here.type(''); here.line.files.value = []; await wait(40);
  assert.equal(here.kv.map.size, 0, 'nothing is unsent: nothing is kept on this device');
  here.crash(); other.crash();
});

test('before a restart: it has to be kept here, else it says no', async () => {
  const here = side(pc());
  await here.sync.begin();
  here.type('Keep me');
  await here.sync.settle();
  here.kv.fails = true;
  here.type('Keep me too');
  await assert.rejects(here.sync.settle(), /not saved/);
  here.kv.fails = false;
  await here.sync.settle();
  assert.equal((here.kv.map.get('taskdraft:line') as KeptLine).body.text, 'Keep me too');
  here.crash();
});

test('an entry of another shape is not taken for a line', () => {
  const entry = { key: 'line', at: 1, body: { text: 'a', attachments: [] }, base: { store: '', rev: 0, body: { text: '', attachments: [] } }, sent: [] };
  assert.equal(isKeptLine(entry), true, 'one from before 29.12.2026');
  assert.equal(isKeptLine({ key: 'line', at: 1, body: entry.body }), true);
  for (const bad of [null, {}, { ...entry, body: {} }, { ...entry, base: {} }, { ...entry, sent: [{}] }, { ...entry, key: 'x' }]) assert.equal(isKeptLine(bad), false);
});

test('offline Give survives a restart and a lost answer without sending a local id or making a second task', async (t) => {
  await connected();
  const server = pc(), first = side(server);
  first.online(false);
  await first.sync.begin();
  const file = stageFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  first.type('Review');
  first.line.files.value = [file];
  await first.sync.give('Review', [file], { files: [] });
  assert.equal(first.line.text.peek(), '');
  assert.deepEqual(first.files(), []);
  first.crash();
  await cold(file.fileId);
  const again = side(server, first.kv);
  const calls: string[] = [];
  let uploads = 0;
  t.mock.method(rpc, 'call', async (method: string, params: any) => {
    if (method === 'files.upload') {
      if (++uploads === 1) { again.online(false); throw lost(); }
      return { id: 'a', name: 'notes.txt', mime: 'text/plain', size: 5 };
    }
    assert.equal(method, 'tasks.addLine');
    assert.equal(params.text, 'Review');
    assert.deepEqual(params.attachments, [{ fileId: 'a', name: 'notes.txt' }]);
    calls.push(params.clientId);
    if (calls.length === 1) { again.online(false); throw lost(); }
    return { tasks: [], failed: [] };
  });
  await again.sync.begin();
  assert.equal(uploads, 1);
  assert.equal(calls.length, 0);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'hello');
  again.online(true); await wait(50);
  assert.equal(calls.length, 1);
  again.crash();
  await cold(file.fileId);
  const last = side(server, again.kv);
  await last.sync.begin();
  assert.equal(calls.length, 2);
  assert.ok(calls[0]);
  assert.equal(calls[0], calls[1]);
  assert.equal(await localFileBlob(file.fileId), undefined);
  assert.equal(last.kv.map.size, 0);
});

test('two offline tabs: each Give survives the other draft writer and an unrelated third draft', async (t) => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await Promise.all([a.sync.begin(), b.sync.begin()]);
  for (const [tab, name] of [[a, 'a'], [b, 'b']] as const) {
    tab.type(name); tab.add(name);
    await tab.sync.give(name, tab.line.files.peek(), { files: [] });
  }
  a.type('c'); a.add('c'); await a.sync.settle();
  a.crash(); b.crash();
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (_: string, params: any) => {
    calls.push(params.text);
    return { tasks: [], failed: [] };
  });
  const next = side(server, a.kv);
  await next.sync.begin();
  assert.deepEqual(calls.sort(), ['a', 'b']);
  assert.equal(next.line.text.peek(), 'c');
  assert.deepEqual(next.files(), ['c']);
  next.crash();
});


test('another tab removed the picked draft: Give checks the bytes again before acknowledging a durable queue entry', async (t) => {
  await connected();
  const server = pc(), a = side(server);
  a.online(false);
  await a.sync.begin();
  const file = stageFile(new File(['X'], 'x.txt', { type: 'text/plain' }));
  a.type('Send X');
  a.line.files.value = [file];
  await a.sync.settle();

  // A different JS realm clears both records, not the live picker held only by tab A.
  const sibling = new LineDrafts('taskdraft:', a.kv);
  assert.equal((await sibling.load())?.body.attachments[0]?.fileId, file.fileId);
  await sibling.write();
  await bytes.remove(file.fileId);
  await a.sync.give('Send X', [file], { files: [] });
  assert.equal(a.line.text.peek(), '');
  a.crash();
  await cold(file.fileId);

  const sent: string[] = [];
  t.mock.method(rpc, 'call', async (method: string, params: any) => {
    if (method === 'files.upload') return { id: 'a', name: 'x.txt', mime: 'text/plain', size: 1 };
    sent.push(params.text);
    assert.deepEqual(params.attachments, [{ fileId: 'a', name: 'x.txt' }]);
    return { tasks: [], failed: [] };
  });
  const next = side(server, a.kv);
  await next.sync.begin();
  assert.deepEqual(sent, ['Send X']);
  assert.equal(next.line.text.peek(), '');
  assert.equal(await localFileBlob(file.fileId), undefined);
  next.crash();
});

test('a sibling clearing the same pick while Give is committing cannot race the last-reference check', async () => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await a.sync.begin();
  const file = stageFile(new File(['X'], 'x.txt'));
  a.line.files.value = [file];
  await a.sync.settle();
  await b.sync.begin();
  assert.deepEqual(b.files(), [file.fileId]);
  const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const commit = a.kv.batch!.bind(a.kv);
  a.kv.batch = async (changes) => {
    entered.resolve();
    await finish.promise;
    await commit(changes);
  };
  const give = a.sync.give('', [file], { files: [] });
  await entered.promise;
  b.line.files.value = [];
  await wait(20);
  finish.resolve();
  await give;
  await wait(20);
  a.crash(); b.crash();
  assert.equal((await new LineOutbox('owner', a.kv).list()).length, 1);
  await cold(file.fileId);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
});

test('a Give in an already open offline tab does not replace or clear the other unsent picked draft', async () => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await Promise.all([a.sync.begin(), b.sync.begin()]);
  const file = stageFile(new File(['X'], 'x.txt'));
  a.type('Keep this');
  a.line.files.value = [file];
  await a.sync.settle();
  b.type('Unrelated');
  await b.sync.settle();
  assert.equal((await a.kv.values('taskdraft:')).length, 2);
  await b.sync.give('Unrelated', [], { files: [] });
  a.crash(); b.crash();
  await cold(file.fileId);
  const next = side(server, a.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Keep this');
  assert.deepEqual(next.files(), [file.fileId]);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
  const queued = await new LineOutbox('owner', a.kv).list();
  assert.deepEqual(queued.map((p) => [p.text, p.attachments]), [['Unrelated', []]]);
  next.crash();
});

for (const from of ['draft', 'draft with a later pick']) {
  test(`a crash right after a Give of a ${from} was committed leaves one queued task and no editable copy of it`, async () => {
    const server = pc(), here = side(server);
    here.online(false);
    await here.sync.begin();
    const file = stageFile(new File(['X'], 'x.txt'));
    here.type('Review');
    here.line.files.value = [file];
    await here.sync.settle();
    const later = from === 'draft with a later pick' ? ['b'] : [];
    for (const id of later) here.add(id);
    const commit = here.kv.batch!.bind(here.kv);
    here.kv.batch = async (changes) => { await commit(changes); here.crash(); };
    await here.sync.give('Review', [file], { files: [] });
    assert.equal(here.line.text.peek(), 'Review', 'the page went before it could clear its field');
    await cold(file.fileId);
    const again = side(server, here.kv);
    again.online(false);
    await again.sync.begin();
    assert.equal(again.line.text.peek(), '');
    assert.deepEqual(again.files(), later, 'only what was not given is still unsent');
    const queued = await new LineOutbox('owner', here.kv).list();
    assert.deepEqual(queued.map((p) => [p.text, p.refused, p.attachments.map((f) => f.fileId)]), [['Review', undefined, [file.fileId]]]);
    assert.equal((await here.kv.values('taskdraft:')).length, later.length);
    assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
    again.crash();
  });
}

test('a Give this device cannot store leaves the field and its draft as they were, and the next Give takes both', async () => {
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  here.type('Review'); here.add('a');
  await here.sync.settle();
  toasts.value = [];
  here.kv.fails = true;
  await here.sync.give('Review', here.line.files.peek(), { files: [] });
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['Task not queued. Keep this page open and try again']);
  assert.equal(here.line.text.peek(), 'Review');
  assert.deepEqual(here.files(), ['a']);
  const queue = new LineOutbox('owner', here.kv);
  assert.deepEqual(await queue.list(), []);
  assert.equal((here.kv.map.get('taskdraft:line') as KeptLine).body.text, 'Review');
  here.kv.fails = false;
  await here.sync.give('Review', here.line.files.peek(), { files: [] });
  assert.equal(here.line.text.peek(), '');
  assert.equal((await queue.list()).length, 1);
  assert.deepEqual(await here.kv.values('taskdraft:'), []);
  here.crash();
});

test('online, a device that can store nothing leaves the Give to the page once the PC has its files', async (t) => {
  t.mock.method(rpc, 'call', async () => { throw new RpcError({ code: 'unavailable', message: 'No link' }); });
  const [here, status] = [side(pc()), rpc.status.peek()];
  rpc.status.value = 'closed'; // the file's upload has nowhere to go in here
  here.kv.fails = true; // full, or a browser without storage
  await here.sync.begin();
  const file = await stageFile(new File(['X'], 'plan.png', { type: 'image/png' }));
  here.type('Review'); here.line.files.value = [file];
  toasts.value = [];
  here.line.giving.value = true; // as on the page: no background draft upload during the Give
  const give = () => here.sync.give('Review', here.line.files.peek(), { files: [] });
  const refused = () => toasts.peek().some((toast) => toast.title === 'Task not queued. Keep this page open and try again');
  assert.equal(await give(), true, 'its file is still on this device alone: nothing may go yet');
  assert.ok(refused());
  toasts.value = [];
  here.line.files.value = [{ ...file, fileId: 'a', localId: file.fileId } as Attachment];
  assert.equal(await give(), false, 'the page gives it directly');
  assert.ok(!refused());
  assert.equal(here.line.text.peek(), 'Review', 'the page clears the field once the task stands');
  assert.deepEqual(await new LineOutbox('owner', here.kv).list(), []);
  here.crash();
  rpc.status.value = status;
});

test('a Give whose file was taken out meanwhile says so and keeps the line', async () => {
  const here = side(pc());
  await here.sync.begin();
  here.type('Review'); here.add('a');
  const files = here.line.files.peek();
  here.line.files.value = [];
  toasts.value = [];
  assert.equal(await here.sync.give('Review', files, { files: [] }), true);
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['The files changed. Give the task again']);
  assert.equal(here.line.text.peek(), 'Review');
  assert.deepEqual(await new LineOutbox('owner', here.kv).list(), []);
  here.crash();
});

test('a Give from a tab with an older copy leaves the draft another tab wrote since', async () => {
  const server = pc(), a = side(server);
  a.online(false);
  await a.sync.begin();
  a.type('Old'); await a.sync.settle();
  const b = side(server, a.kv);
  b.online(false);
  await b.sync.begin();
  assert.equal(b.line.text.peek(), 'Old');
  a.type('Old and more'); a.add('a'); await a.sync.settle();
  await b.sync.give('Old', [], { files: [] });
  a.crash(); b.crash();
  const next = side(server, a.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Old and more');
  assert.deepEqual(next.files(), ['a']);
  assert.deepEqual((await new LineOutbox('owner', a.kv).list()).map((p) => p.text), ['Old']);
  next.crash();
});

for (const action of ['edit', 'delete', 'send']) {
  test(`two tabs on one unsent task: ${action} in one leaves the other tab's pick in the field alone`, async () => {
    const server = pc(), a = side(server), b = side(server, a.kv);
    a.online(false); b.online(false);
    assert.ok(await a.sync.park('Old', NO_CHOICE, ['Old']));
    await Promise.all([a.sync.begin(), b.sync.begin()]);
    assert.equal(a.line.text.peek(), '');
    const file = stageFile(new File(['A'], 'a.txt'));
    a.line.files.value = [file];
    await a.sync.settle();
    const [entry] = await b.entries();
    assert.ok(entry);
    if (action === 'edit') assert.equal(await b.sync.edit(entry.id, 'Other'), entry.id);
    else await (action === 'delete' ? b.sync.remove(entry.id) : b.sync.send(entry.id));
    a.crash(); b.crash();
    await cold(file.fileId);
    const left = (await a.entries()).map((one) => [one.text, one.refused]);
    assert.deepEqual(left, action === 'delete' ? [] : action === 'edit' ? [['Other', true]] : [['Old', undefined]]);
    const next = side(server, a.kv);
    next.online(false);
    await next.sync.begin();
    assert.deepEqual(next.files(), [file.fileId]);
    assert.equal(await (await localFileBlob(file.fileId))?.text(), 'A');
    next.crash();
  });
}

test('a failed draft write after the bytes were stored warns once and retries offline without another keystroke', async () => {
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  toasts.value = [];
  here.kv.fails = true;
  const file = stageFile(new File(['Keep me'], 'note.txt'));
  here.line.files.value = [file];
  await assert.rejects(here.sync.settle(), /not saved/);
  assert.ok(await bytes.get(file.fileId));
  here.type('Latest');
  await assert.rejects(here.sync.settle(), /not saved/);
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['Could not save this task']);
  here.kv.fails = false;
  await wait(PACE.page.first + 150);
  here.crash();
  await cold(file.fileId);
  const next = side(pc(), here.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Latest');
  assert.deepEqual(next.files(), [file.fileId]);
  next.crash();
});

for (const partial of [false, true]) {
  test(`a ${partial ? 'partially' : 'fully'} refused Give never borrows a new reminder’s files or time, even over a restart`, async (t) => {
    const server = pc(), a = side(server);
    a.online(false);
    await a.sync.begin();
    const text = partial ? 'Review\nCall 09:00' : 'Call 09:00';
    a.type(text); a.add('a');
    a.line.choice.value = { picked: '09:00', dropped: new Set() };
    await a.sync.give(text, a.line.files.peek(), { files: [] });
    a.type('Shop 10:00'); a.add('b');
    a.line.choice.value = { picked: '10:00', dropped: new Set() };
    const seen: Array<{ text: string; picked: string; attachments: Array<{ fileId: string }> }> = [];
    t.mock.method(rpc, 'call', async (_: string, params: any) => {
      seen.push(params);
      if (params.text === text) {
        if (partial) return { tasks: [], failed: ['Call 09:00'] };
        throw new RpcError({ code: 'forbidden', message: 'No' });
      }
      return { tasks: [], failed: [] };
    });
    a.online(true); await wait(60);
    assert.equal(a.line.text.peek(), 'Shop 10:00');
    assert.deepEqual(a.files(), ['b']);
    await a.sync.settle(); a.crash();
    const again = side(server, a.kv);
    await again.sync.begin();
    assert.equal(again.line.text.peek(), 'Shop 10:00');
    assert.equal(again.line.choice.peek().picked, '10:00');
    await again.sync.give('Shop 10:00', again.line.files.peek(), { files: [] });
    await wait(60);
    assert.deepEqual(seen.map((p) => [p.text, p.picked, p.attachments.map((file) => file.fileId)]), [
      [text, '09:00', ['a']], ['Shop 10:00', '10:00', ['b']],
    ]);
    assert.equal(again.line.text.peek(), '');
    const left = (await again.entries()).map((one) => [one.text, one.refused, one.picked, one.attachments.map((file) => file.fileId)]);
    assert.deepEqual(left, [['Call 09:00', true, '09:00', partial ? [] : ['a']]]);
    again.crash();
  });
}
