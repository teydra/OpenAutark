// Words given while the link is dead: the page may still think it is connected, or the link breaks under the call. Both ways the
// line waits on this device and reaches the PC once. A picture this device has no room for never takes the words with it.
// Owns: these assertions. Never: a socket, a real picker or a device's data.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, sessionConfirmed } = await import('../../../src/ui/lib/session.ts');
const { stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { NO_CHOICE } = await import('../../../src/shared/model/task-line.ts');
const { startLineSync, queueLine, saveLineNow } = await import('../../../src/ui/tasks/line-sync.ts');
const { sendLine } = await import('../../../src/ui/tasks/page-actions.ts');
const { lineOf, waitingLines } = await import('../../../src/ui/tasks/page-state.ts');

const disk = new Map<string, unknown>();
let full = '';
const fits = (key: string) => { if (full && key.startsWith(full)) throw new Error('device full'); };
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { fits(key); disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
  async batch(changes: Array<{ key: string; value?: unknown }>) {
    for (const { key } of changes) fits(key);
    for (const { key, value } of structuredClone(changes)) { if (value === undefined) disk.delete(key); else disk.set(key, value); }
  },
});
const pause = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const device: SessionInfo = { kind: 'device', device: 'a', allowedMethods: ['tasks.addLine', 'files.upload'], secure: true };
interface Given { clientId: string; text: string }
const given: Given[] = [];
let answer: () => unknown = () => ({ tasks: [], failed: [] });
Object.assign(rpc, { call: async (method: string, params: Given) => {
  if (method !== 'tasks.addLine') return {};
  given.push(params);
  return answer();
} });
const inStore = <T>(prefix: string) => [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value as T);
const queued = () => inStore<{ text: string }>('taskgive:').map((entry) => entry.text);
const kept = () => inStore<{ body: { text: string; attachments: unknown[] } }>('taskdraft:')[0]?.body;
const errors = () => toasts.peek().filter((toast) => toast.tone === 'error').length;
/** A reconnect: a new session object, also for the same pairing. */
const back = async () => { rpc.status.value = 'open'; await loadSession(async () => ({ ...device })); await pause(); };
const line = lineOf('main');
rpc.status.value = 'open';
startLineSync();
await back();
beforeEach(() => { given.length = 0; answer = () => ({ tasks: [], failed: [] }); });

test('words given on a closed link wait on this device, although the session was confirmed before', async () => {
  rpc.status.value = 'closed';
  assert.ok(sessionConfirmed(), 'losing the link does not take the confirmation back');
  line.text.value = 'buy milk';
  assert.equal(await queueLine('buy milk', [], { files: [] }), true);
  assert.equal(line.text.peek(), '');
  assert.deepEqual(queued(), ['buy milk']);
  assert.deepEqual(waitingLines.peek().map((entry) => entry.text), ['buy milk']);
  assert.equal(given.length, 0);
  await back();
  assert.deepEqual(given.map((params) => params.text), ['buy milk']);
  assert.deepEqual(queued(), []);
  assert.deepEqual(waitingLines.peek(), []);
});

test('on an open link words go straight to the PC', async () => {
  assert.equal(await queueLine('direct', [], { files: [] }), false);
  assert.deepEqual(queued(), []);
});

test('the link breaks under the call: the line waits under the same id, with no error shown', async () => {
  const before = errors();
  answer = () => { rpc.status.value = 'closed'; throw new RpcError({ code: 'unavailable', message: 'The connection was lost.' }); };
  line.text.value = 'call Ada';
  assert.equal(await sendLine('call Ada', NO_CHOICE, [], undefined, (id) => queueLine('call Ada', [], { files: [] }, NO_CHOICE, id)), 'waits');
  const first = given[0]!.clientId;
  assert.equal(line.text.peek(), '');
  assert.deepEqual(queued(), ['call Ada']);
  assert.equal(errors(), before);
  answer = () => ({ tasks: [], failed: [] });
  given.length = 0;
  await back();
  assert.deepEqual(given.map((params) => [params.clientId, params.text]), [[first, 'call Ada']]);
  assert.deepEqual(queued(), []);
});

test('a line the PC refuses does not wait', async () => {
  answer = () => { throw new RpcError({ code: 'bad_request', message: 'No.' }); };
  let asked = 0;
  assert.deepEqual(await sendLine('refused', NO_CHOICE, [], undefined, async () => { asked += 1; return true; }), { tasks: [], failed: ['refused'], keepFiles: true });
  assert.equal(asked, 0);
});

test('no room for the picture: the words are stored on this device, and the picture too once there is room', async () => {
  rpc.status.value = 'closed';
  full = 'picked/';
  line.files.value = [stageFile(new File(['abc'], 'big.png', { type: 'image/png' }))];
  line.text.value = 'with a picture';
  await pause();
  assert.deepEqual(kept(), { text: 'with a picture', attachments: [] });
  assert.equal(line.files.peek().length, 1, 'this page still has the picture');
  full = '';
  line.text.value = 'with a picture!';
  await saveLineNow();
  assert.equal(kept()?.text, 'with a picture!');
  assert.equal(kept()?.attachments.length, 1);
  line.files.value = [];
  line.text.value = '';
  await saveLineNow();
});

test('no room for a copy of a picture the PC has already: nothing is lost, so no error is shown', async () => {
  rpc.status.value = 'closed';
  const before = errors();
  full = 'picked/';
  const own = stageFile(new File(['abc'], 'there.png', { type: 'image/png' }));
  line.files.value = [{ ...own, fileId: 'on-the-pc', localId: own.fileId } as typeof own];
  line.text.value = 'with a picture the PC has';
  await pause();
  assert.equal(kept()?.text, 'with a picture the PC has');
  assert.deepEqual((kept()?.attachments as Array<{ fileId: string; localId?: string }>).map((file) => [file.fileId, file.localId]), [['on-the-pc', undefined]]);
  assert.equal(errors(), before);
  full = '';
  line.files.value = [];
  line.text.value = '';
  await saveLineNow();
});
