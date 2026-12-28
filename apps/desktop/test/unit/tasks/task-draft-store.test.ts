// The owner's one unsent task line on the PC (T123, 19.12.2026; runtime/tasks/draft.ts, handlers task-center.ts): the window and
// the phone read and save the same one, the other side hears that it changed (ids only), a save from an older state overwrites
// nothing and gives the line as it is, a file the PC lacks is named and not refused, a file in the line counts as used, and a
// person of the organisation neither reads, saves nor hears of it.
// Owns: these assertions only. Never: the merge (tasks-page/task-draft-merge.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstUse } from '../../../src/runtime/files/references.ts';
import { personMayReceive } from '../../../src/runtime/people/events.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register as taskCenter } from '../../../src/runtime/rpc/handlers/task-center.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import type { SaveTaskDraftResult, TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  return { ...f, pc: new TestClient(f.server, OWNER), phone: new TestClient(f.server, TODO_ONLY) };
}

const save = (client: TestClient, from: { store: string; rev: number }, text: string, files: string[] = [], id = `s-${text.replace(/\n/g, "-")}`) =>
  client.call<SaveTaskDraftResult>('tasks.saveDraft', { store: from.store, rev: from.rev, save: id, text, attachments: files.map((fileId) => ({ fileId })) });
const read = (client: TestClient) => client.call<TaskDraft>('tasks.draft');
const upload = (client: TestClient, name: string) => client.call<{ id: string }>('files.upload', { name, mime: 'audio/wav', dataBase64: Buffer.from(`RIFF\x24\0\0\0WAVEfmt ${name}`).toString('base64') });

test('the window and the phone have one unsent line; the other side hears that it changed, without its words', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  await f.phone.call('events.subscribe', { topics: ['system'] });
  const none = await read(f.pc);
  assert.deepEqual(none, { recalls: true, store: '', rev: 0, text: '', attachments: [] });
  const take = await upload(f.pc, 'take.wav');
  const first = await save(f.pc, none, 'Call the bank', [take.id], 'pc1');
  assert.equal(first.saved, true);
  await settle();
  assert.deepEqual(f.phone.events('task.draft').map((event) => event.data), [{ store: first.store, rev: 1, save: 'pc1' }]);
  assert.equal(mayReceive({ ...TODO_ONLY, secure: false } as never, 'system', 'task.draft'), true, 'a phone over the plain home network hears it too: ids only');
  const there = await read(f.phone);
  assert.deepEqual([there.store, there.rev, there.text, there.save], [first.store, 1, 'Call the bank', 'pc1']);
  assert.deepEqual(there.attachments.map(({ fileId, name, mime }) => [fileId, name, mime]), [[take.id, 'take.wav', 'audio/wav']], 'the recording has its name and type');
  assert.notEqual(firstUse(f.db, take.id), undefined, 'a recording of the unsent line is in use: the clean-up leaves it');
  const sent = await save(f.phone, there, '');
  assert.deepEqual([sent.saved, sent.rev], [true, 2]);
  assert.deepEqual([(await read(f.pc)).text, (await read(f.pc)).attachments], ['', []]);
});

test('a save from an older state overwrites nothing and brings the line as it is', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const none = await read(f.pc);
  const first = await save(f.pc, none, 'From the PC');
  const late = await save(f.phone, none, 'From the phone');
  assert.deepEqual(late, { saved: false, store: first.store, rev: 1, text: 'From the PC', attachments: [], save: 's-From the PC' });
  assert.equal((await read(f.pc)).text, 'From the PC');
  assert.equal((await save(f.phone, { store: 'another', rev: 1 }, 'From the phone')).saved, false, 'a state of another line (its data was lost) counts as older');
  assert.equal((await save(f.phone, { store: first.store, rev: 1 }, 'Both')).saved, true);
  const same = await save(f.pc, none, 'Both');
  assert.deepEqual(same, { saved: true, store: first.store, rev: 2 }, 'the same words are agreed, whatever state they came from');
  assert.equal((await read(f.pc)).rev, 2);
});

test('a file this PC does not have is named and left out; more files than one task takes stay', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const takes = [];
  for (let at = 0; at < 21; at++) takes.push((await upload(f.phone, `take-${at}.wav`)).id);
  const gone = 'f'.repeat(64);
  const result = await save(f.phone, await read(f.phone), 'Long', [...takes, gone]);
  assert.deepEqual([result.saved, 'missing' in result && result.missing], [true, [gone]]);
  assert.deepEqual((await read(f.pc)).attachments.map((file) => file.fileId), takes);
});

test('a person of the organisation neither reads, saves nor hears of the owner\'s line', async (t) => {
  const r = peopleRig({ modules: [taskCenter] });
  t.after(r.cleanup);
  const anna = await r.join('Anna');
  const refused = async (method: string, params?: unknown) => (await anna.client.request(method, params)).error?.code;
  assert.deepEqual([await refused('tasks.draft'), await refused('tasks.saveDraft', { store: '', rev: 0, save: 's', text: 'x', attachments: [] })], ['forbidden', 'forbidden']);
  const scope = { kind: 'person', personId: 'per_a', deviceId: 'd', tokenId: 't', role: 'ceo', secure: true } as const;
  assert.equal(personMayReceive({} as never, scope, 'system', 'task.draft', { store: 'line_1', rev: 1, save: 's' }), false);
});

test('a stale copy carried from another PC cannot bring deleted rows and files back; new work survives', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const a = await upload(f.pc, 'old.wav');
  const b = await upload(f.pc, 'new.wav');
  const old = 'Earlier idea\nSecond line';
  const first = await save(f.pc, await read(f.pc), old + '\nNew idea', [a.id, b.id]);
  const empty = await save(f.phone, first, '');
  const late = await f.pc.call<SaveTaskDraftResult>('tasks.saveDraft', {
    store: empty.store, rev: empty.rev, carried: ['r:0', 'r:1', 'r:3', 'r:4', 'f:' + a.id], save: 'late', text: old + '\nNew idea\n' + old,
    attachments: [{ fileId: a.id }, { fileId: b.id }],
  });
  const now = await read(f.phone);
  assert.ok(late.saved);
  assert.equal(now.rev, empty.rev + 1);
  assert.equal(late.corrected?.text, now.text);
  assert.deepEqual([now.text, now.attachments.map((file) => file.fileId)], ['New idea', [b.id]]);
  await save(f.phone, now, old, [a.id]);
  assert.equal((await read(f.pc)).text, old, 'these same words deliberately typed again are new');
});

test('a page that never heard the deletion carries an old draft from a different PC, also with a lost reply', async (t) => {
  const { pc, side, storage } = await import('../tasks-page/line-rig.ts');
  const { saveTaskDraft, taskDraft } = await import('../../../src/runtime/tasks/draft.ts');
  const f = setup();
  t.after(f.cleanup);
  const old = 'Earlier idea\nSecond line';
  const first = await save(f.pc, await read(f.pc), old);
  await save(f.phone, first, '');
  const other = pc();
  other.save({ store: '', rev: 0, save: 'earlier', text: old, attachments: [] });
  const here = {
    ...pc(),
    get line() { return { ...taskDraft(f.services), recalls: true as const }; },
    save(draft: import('../../../src/shared/model/task-draft.ts').SaveTaskDraft) {
      return saveTaskDraft(f.services, { ...draft, attachments: [] });
    },
  };
  for (const loseAnswers of [0, 1]) {
    const kv = storage();
    const away = side(other, kv);
    await away.sync.begin();
    await away.sync.settle();
    assert.equal(away.row(), old);
    away.crash();
    const back = side(here, kv);
    back.state.loseAnswers = loseAnswers;
    await back.sync.begin();
    assert.equal(here.line.text, '');
    if (!loseAnswers) assert.equal(back.row(), undefined);
    await back.sync.settle();
    back.crash();
    const again = side(here, kv);
    await again.sync.begin();
    assert.deepEqual([again.row(), again.field.text.peek(), await again.entries()], [undefined, '', []]);
    again.crash();
  }
});
