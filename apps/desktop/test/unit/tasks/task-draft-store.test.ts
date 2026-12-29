// The unsent task line left from when the Tasks page and the phone's bubble shared one (19.12. to 29.12.2026; shared/model/task-draft.ts,
// runtime/tasks/draft.ts, handlers task-center.ts). It may be the only copy of what somebody dictated: it stays with its files until
// it is emptied, an older state empties nothing, no new words come in, and a person of the organisation neither reads, empties nor
// hears of it. And whose copy stays when a device meets it for the first time: handover.
// Owns: these assertions only. Never: the page's side (tasks-page/line-handover.test.ts) or the phone's (DraftHandoverTest.java).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstUse } from '../../../src/runtime/files/references.ts';
import { personMayReceive } from '../../../src/runtime/people/events.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register as taskCenter } from '../../../src/runtime/rpc/handlers/task-center.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { handover, type SaveTaskDraftResult, type TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  return {
    ...f, pc: new TestClient(f.server, OWNER), phone: new TestClient(f.server, TODO_ONLY),
    /** As a version of before 29.12.2026 left it. */
    left: (line: TaskDraft) => new KvRepo(f.db).set('ui', 'taskDraft', line, 1),
  };
}

const save = (client: TestClient, from: { store: string; rev: number }, text = '', files: string[] = [], more: object = {}) =>
  ({ store: from.store, rev: from.rev, save: 'up_1', text, attachments: files.map((fileId) => ({ fileId })), ...more, client });
const call = ({ client, ...params }: ReturnType<typeof save>) => client.call<SaveTaskDraftResult>('tasks.saveDraft', params);
const read = (client: TestClient) => client.call<TaskDraft>('tasks.draft');
const upload = (client: TestClient, name: string) => client.call<{ id: string }>('files.upload', { name, mime: 'audio/wav', dataBase64: Buffer.from(`RIFF\x24\0\0\0WAVEfmt ${name}`).toString('base64') });

test('a line left there stays with its recording until it is emptied; the other side hears of it without its words', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  assert.deepEqual(await read(f.pc), { store: '', rev: 0, text: '', attachments: [] });
  await f.phone.call('events.subscribe', { topics: ['system'] });
  const take = await upload(f.pc, 'take.wav');
  const line: TaskDraft = { store: 'line_1', rev: 7, text: 'Call the bank', attachments: [{ fileId: take.id, name: 'take.wav', mime: 'audio/wav', size: 20 }], save: 'up_0' };
  f.left(line);
  assert.deepEqual([await read(f.pc), await read(f.phone)], [line, line]);
  assert.notEqual(firstUse(f.db, take.id), undefined, 'the clean-up leaves its recording');
  assert.deepEqual(await call(save(f.phone, line)), { saved: true, store: 'line_1', rev: 8 });
  await settle();
  assert.deepEqual(f.phone.events('task.draft').map((event) => event.data), [{ store: 'line_1', rev: 8, save: 'up_1' }]);
  assert.equal(mayReceive({ ...TODO_ONLY, secure: false } as never, 'system', 'task.draft'), true, 'a phone over the plain home network hears it too: ids only');
  assert.deepEqual(await read(f.pc), { store: 'line_1', rev: 8, text: '', attachments: [], save: 'up_1' });
  assert.notEqual(firstUse(f.db, take.id), undefined, 'the recording may still be on its way into the task');
});

test('no new words come in, an older state empties nothing, and a phone of before that lost its answer agrees again', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const refused = async (params: ReturnType<typeof save>) => {
    const { client, ...rest } = params;
    return (await client.request('tasks.saveDraft', rest)).error?.code;
  };
  assert.equal(await refused(save(f.phone, { store: '', rev: 0 }, 'Typed in the bubble')), 'not_found');
  assert.equal((await read(f.pc)).text, '');
  const line: TaskDraft = { store: 'line_1', rev: 7, text: 'Call the bank', attachments: [] };
  f.left(line);
  assert.equal(await refused(save(f.phone, line, 'Call the bank today')), 'not_found', 'not_found: the old phone app goes quiet and keeps its text');
  assert.equal(await refused(save(f.phone, line, 'x'.repeat(200_000), ['f'.repeat(64)], { carried: ['r:0'] })), 'not_found', 'also one that is too long');
  assert.deepEqual(await call(save(f.phone, { store: 'line_1', rev: 6 })), { saved: false, ...line });
  assert.deepEqual(await call(save(f.phone, { store: 'line_0', rev: 7 })), { saved: false, ...line });
  assert.deepEqual(await call(save(f.phone, { store: 'line_1', rev: 6 }, 'Call the bank')), { saved: true, store: 'line_1', rev: 7 });
  assert.deepEqual(await read(f.pc), line);
});

test('a person of the organisation neither reads, empties nor hears of the owner\'s line', async (t) => {
  const r = peopleRig({ modules: [taskCenter] });
  t.after(r.cleanup);
  const anna = await r.join('Anna');
  const refused = async (method: string, params?: unknown) => (await anna.client.request(method, params)).error?.code;
  assert.deepEqual([await refused('tasks.draft'), await refused('tasks.saveDraft', { store: '', rev: 0, save: 's', text: '', attachments: [] })], ['forbidden', 'forbidden']);
  const scope = { kind: 'person', personId: 'per_a', deviceId: 'd', tokenId: 't', role: 'ceo', secure: true } as const;
  assert.equal(personMayReceive({} as never, scope, 'system', 'task.draft', { store: 'line_1', rev: 1, save: 's' }), false);
});

test('whose copy stays when a device meets the line: never none, and two only where they are two texts', () => {
  const line = (rev: number, text = 'Call the bank'): TaskDraft => ({ store: 'line_1', rev, text, attachments: [] });
  const at = { store: 'line_1', rev: 7 };
  assert.equal(handover(line(7), undefined, true, true), 'keep', 'they never met');
  assert.equal(handover(line(7), { store: 'line_0', rev: 7 }, false, true), 'keep', 'another PC\'s line');
  assert.equal(handover(line(7), { store: 'line_1', rev: 9 }, false, true), 'keep', 'the PC came back from a backup');
  assert.equal(handover(line(7), at, false, false), 'drop', 'the same text, written elsewhere: it stays there');
  assert.equal(handover(line(7), at, false, true), 'withdraw', 'the same text, written here: it stays here');
  assert.equal(handover(line(7), at, true, false), 'withdraw', 'written on, sent or deleted here');
  assert.equal(handover(line(8, ''), at, false, true), 'drop', 'sent or deleted elsewhere');
  assert.equal(handover(line(8), at, true, true), 'keep', 'both wrote on: two texts');
  assert.equal(handover(line(7, ''), at, true, true), 'keep', 'nothing there to take back');
});
