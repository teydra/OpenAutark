// Files a mini-app to-do hands back (X03, runtime/tasks/app-files.ts and blocks.file): a stored
// take is registered only for an agent's open ```app todo=true block, idempotently and within the
// block's limits; every refused file stored in the last two minutes goes to the blob clean-up (a
// file already queued keeps its due time; an older file is never queued), and one the block refuses
// for its type or size counts against the block's bytes (the refusal names the totals). The to-do's
// answer attaches only registered files – the ones its data names
// (nested too), or all when it names none – to the person's line (B-076: the take by its name, its stored
// path in the agent's context; no wake note), keeps them as evidence and releases the registry; a decline
// releases it too. Device scopes: 'todo'.
// Owns: these assertions only. Never: real engines, timers or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECLAIM_NS } from '../../../src/runtime/files/references.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { APP_FILES_NS, APP_FILE_FRESH_MS, appAnswerFileIds, appFileIds, registerAppFile, releaseAppFiles } from '../../../src/runtime/tasks/app-files.ts';
import { APP_TYPE_REFUSAL } from '../../../src/shared/blocks/app-files.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { agent } from '../chat/harness.ts';
import { TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const APP = 'Record it:\n```app title="Voice take" todo=true reason=physical permissions="microphone"\n<button>Done</button>\n```';
type Fixture = ReturnType<typeof rpcFixture>;

/** A short mono 16-bit WAV (RIFF header, so the store sniffs audio/wav); `salt` makes other bytes. */
function wav(seconds = 0.2, salt = 0): Uint8Array {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); ascii(8, 'WAVE'); ascii(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.round(Math.sin((i + salt * 7) / 3) * 8000), true);
  return bytes;
}

/** Ava's message with the app (or `body`) and the to-do it became (none for fences that are no to-do). */
function setup(f: Fixture, body = APP, meta?: { via: 'bridge' }) {
  if (!f.org.get('ag_ava')) f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const message = meta
    ? f.chats.send({ conversationId: chat.id, body, authorId: 'ag_ava', authorKind: 'agent', meta })
    : f.chats.postAgentMessage(chat.id, 'ag_ava', `run_${Math.random().toString(36).slice(2)}`, { body, state: 'final' });
  const [todo] = f.tasks.ingestBlocks(message, [], []);
  return { chat, message, todo };
}

/** Records what reaches the store's clean-up instead of queuing it. */
function spyReclaim(f: Fixture): string[][] {
  const calls: string[][] = [];
  (f.services.files as unknown as { reclaim(ids: Iterable<string>): void }).reclaim = (ids) => { calls.push([...ids]); };
  return calls;
}

const put = (f: Fixture, bytes: Uint8Array, name: string, mime?: string): Promise<FileRef> => f.services.files.put(bytes, name, mime);
const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { code?: string }) => error.code ?? 'error');

test('the answer attaches exactly the named take, wakes Ava with its path, keeps it as evidence and releases the rest', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const reclaimed = spyReclaim(f);
  const { chat, message, todo } = setup(f);
  const take = await put(f, wav(0.2, 1), 'take.wav');
  const retake = await put(f, wav(0.2, 2), 'retake.wav');
  for (const file of [retake, take]) registerAppFile(f.services, { messageId: message.id, blockIndex: 0, fileId: file.id });
  f.db.run('DELETE FROM wakes');

  const phone = new TestClient(f.server, TODO_ONLY);
  const answer = { take: { fileId: take.id, name: 'take.wav', mime: 'audio/wav', size: take.size } };
  await phone.call('blocks.answer', { messageId: message.id, blockIndex: 0, answer, clientId: `app:b_${message.id}_0` });
  const done = f.tasks.get(todo.id)!;
  assert.equal(done.status, 'done');
  assert.equal(done.result?.summary, 'Done in mini-app · take: take.wav');
  assert.deepEqual(done.result?.evidence, [{ kind: 'file', label: 'take.wav', ref: take.id }]);
  const receipt = f.chats.messages(chat.id).find((item) => item.kind === 'answer')!;
  assert.equal(receipt.body, 'Done in mini-app\ntake: take.wav', 'the take by its name, never its id');
  assert.deepEqual(receipt.attachments.map((item) => [item.fileId, item.name, item.mime]), [[take.id, 'take.wav', 'audio/wav']]);
  const woken = f.wakeRows().filter((wake) => wake.agent_id === 'ag_ava');
  assert.deepEqual(woken.map((wake) => [wake.reason, wake.note]), [['message', null]], 'woken as for a typed line');
  assert.ok(!receipt.attachments.some((item) => item.fileId === retake.id), 'the take it did not name is not offered');
  assert.equal(new KvRepo(f.db).get(APP_FILES_NS, `${message.id}:0`), undefined, 'the registry entry is gone');
  assert.deepEqual(reclaimed, [[retake.id]], 'the unnamed take goes to the clean-up');
  assert.equal(await code(phone.call('blocks.file', { messageId: message.id, blockIndex: 0, fileId: take.id })), 'conflict', 'a finished to-do takes no more files');
});

test('data that names no registered file hands back all; an unregistered id is never attached or given a path', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  const reclaimed = spyReclaim(f);
  const { chat, message, todo } = setup(f);
  const first = await put(f, wav(0.1, 1), 'first.wav');
  const second = await put(f, wav(0.1, 2), 'second.wav');
  const stranger = await put(f, wav(0.1, 3), 'stranger.wav'); // stored, but never registered for this block
  for (const file of [first, second]) registerAppFile(f.services, { messageId: message.id, blockIndex: 0, fileId: file.id });
  f.db.run('DELETE FROM wakes');

  f.tasks.answer({ messageId: message.id, blockIndex: 0, answer: { file: stranger.id, files: [stranger.id], ok: true }, by: HUMAN_ID });
  const receipt = f.chats.messages(chat.id).find((item) => item.kind === 'answer')!;
  assert.deepEqual(receipt.attachments.map((item) => item.fileId), [first.id, second.id], 'all registered, in order');
  assert.equal(receipt.body, 'Done in mini-app\nfile: a file\nfiles: a file\nok: yes', 'an unregistered id is never named');
  assert.ok(!receipt.body.includes(stranger.id) && !receipt.body.includes('stranger.wav'));
  assert.deepEqual(f.tasks.get(todo.id)?.result?.evidence?.map((item) => item.ref), [first.id, second.id]);
  assert.deepEqual(reclaimed, [], 'everything registered was handed back');

  assert.deepEqual(appAnswerFileIds({ a: [{ b: { c: 'x' } }] }, ['x', 'y']), ['x'], 'nested four levels deep');
  assert.deepEqual(appAnswerFileIds({ a: { b: { c: { d: { e: 'x' } } } } }, ['x', 'y']), ['x', 'y'], 'deeper is not read: names none');
  assert.deepEqual(appAnswerFileIds(null, ['x']), ['x']);
  assert.deepEqual(appAnswerFileIds({ take: 'x' }, []), []);
});
