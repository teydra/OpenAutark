// The real task field startup and Give over a stand-in for this device's IndexedDB. A cached session
// may draw its own draft while offline. Only the identity on the new link can send its queue.
// Owns: these assertions. Never: a socket, a real picker or a device's data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {};
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { localFileBlob, stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { session, loadSession, resetSessionLink } = await import('../../../src/ui/lib/session.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { startLineSync, activeLineSync, queueLine, saveLineNow } = await import('../../../src/ui/tasks/line-sync.ts');
const { lineOf, waitingLines } = await import('../../../src/ui/tasks/page-state.ts');
const { LineOutbox } = await import('../../../src/ui/tasks/line-outbox.ts');

const device = (id: string): SessionInfo => ({ kind: 'device', device: id, allowedMethods: ['tasks.addLine', 'files.upload'], secure: true });
const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

test('Give waits for bytes and a durable record. A different pairing neither sees nor drains them', async (t) => {
  const values = new Map<string, unknown>();
  const gate = Promise.withResolvers<void>();
  let full = 'picked/';
  const kv: KeyValue = {
    get: async (key) => structuredClone(values.get(key)),
    set: async (key, value) => {
      if (key.startsWith('picked/')) await gate.promise;
      if (full && key.startsWith(full)) throw new Error('device full');
      values.set(key, structuredClone(value));
    },
    remove: async (key) => { values.delete(key); },
    values: async (prefix) => [...values].flatMap(([key, value]) => key.startsWith(prefix) ? [structuredClone(value)] : []),
    batch: async (changes) => {
      if (full && changes.some(({ key }) => key.startsWith(full))) throw new Error('device full');
      for (const { key, value } of structuredClone(changes)) {
        if (value === undefined) values.delete(key);
        else values.set(key, value);
      }
    },
  };
  Object.assign(pageStorage!, kv);
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (method: string, params: any) => {
    calls.push(method);
    if (method === 'files.upload') return { id: 'real', name: 'secret.png', mime: 'image/png', size: 5 };
    assert.deepEqual(params.attachments, [{ fileId: 'real', name: 'secret.png' }]);
    return { tasks: [], failed: [] };
  });
  const a = new LineOutbox('device:a');
  session.value = device('a'); // device-copy.ts, not a session.info answer
  rpc.status.value = 'open';
  startLineSync();
  await pause();
  const line = lineOf('main');
  const file = stageFile(new File(['hello'], 'secret.png', { type: 'image/png' }));
  line.files.value = [file];
  line.text.value = 'private';
  const give = () => queueLine('private', [file], { files: [] });
  const first = give();
  await pause();
  assert.equal(line.text.peek(), 'private');
  assert.deepEqual(await a.list(), []);
  gate.resolve();
  await first;
  assert.equal(line.text.peek(), 'private');
  assert.deepEqual(await a.list(), []);
  assert.ok(toasts.peek().some((toast) => toast.tone === 'error'));
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'hello');

  full = 'taskgive:';
  await give(); // enough room for bytes now, but not for the queue entry
  assert.deepEqual(line.files.peek(), [file]);
  assert.ok(values.has(file.fileId));
  assert.deepEqual(await a.list(), []);

  full = '';
  await give();
  assert.equal(line.text.peek(), '');
  assert.equal((await a.list()).length, 1);
  line.text.value = 'next for a';
  await saveLineNow();
  assert.deepEqual(waitingLines.peek().map((entry) => [entry.text, entry.attachments[0]?.name]), [['private', 'secret.png']], 'the page can show what waits');
  resetSessionLink();
  await pause();
  assert.deepEqual(calls, [], 'an open link and an old device copy do not authorize any task RPC');

  await loadSession(async () => device('b'));
  await pause();
  assert.equal(line.text.peek(), '');
  assert.deepEqual(line.files.peek(), []);
  assert.equal(line.aside.peek(), undefined);
  assert.deepEqual(waitingLines.peek(), [], 'another pairing sees nothing of it');
  assert.deepEqual(calls, []);
  line.text.value = 'b only';
  await saveLineNow();
  resetSessionLink();
  await loadSession(async () => device('a'));
  await pause();
  assert.equal(line.text.peek(), '');
  assert.equal(line.aside.peek()?.text, 'next for a');
  assert.deepEqual(calls, ['files.upload', 'tasks.addLine']);
  assert.deepEqual(await a.list(), []);
  assert.deepEqual(waitingLines.peek(), [], 'sent: the row is gone');
  assert.equal(await localFileBlob(file.fileId), undefined);
  activeLineSync()?.stop();
});
