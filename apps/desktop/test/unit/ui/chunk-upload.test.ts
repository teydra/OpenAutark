// A large upload over a line that breaks (src/ui/lib/chunk-upload.ts) against the PC's own upload code
// (src/runtime/rpc/uploads.ts): only the line between them, the blob store and the clock are fakes.
// Owns: where the next try goes on, and when it starts again. Never: the outbox's rounds (outbox.test.ts) or the RPC transport.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { toErrorData } from '../../../src/shared/errors.ts';
import { ChunkUploads } from '../../../src/runtime/rpc/uploads.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { forgetUpload, sendChunks, unfinishedUploads, type UploadRpc } from '../../../src/ui/lib/chunk-upload.ts';

const TEXT = '0123456789'; // 3 bytes a chunk: 012 345 678 9
const CHUNK = 3;

/** One PC and the line to it. `cut` breaks the line: before a chunk arrives, or before its answer comes back. */
function pc(t: TestContext) {
  const temp = mkdtempSync(path.join(tmpdir(), 'chunk-upload-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const stored = new Map<string, string>();
  const keep = (bytes: Uint8Array, name: string) => {
    const id = `f${stored.size + 1}`;
    stored.set(id, Buffer.from(bytes).toString());
    return { id, name, mime: 'text/plain', size: bytes.length, createdAt: 1 };
  };
  const files = {
    put: async (bytes: Uint8Array, name: string) => keep(bytes, name),
    putPath: async (file: string) => keep(readFileSync(file), path.basename(file)),
    get: (id: string) => (stored.has(id) ? { id } : undefined),
  };
  const boot = () => new ChunkUploads({ temp, files: files as never, clock: { now: () => Date.now() } as never });
  const at = { uploads: boot(), owner: 'owner', cut: undefined as undefined | { index: number; when: 'before' | 'after' } };
  const got: string[] = [];
  const ids: string[] = [];
  const via = {
    async call(_method: string, params: { uploadId: string; index: number; dataBase64: string; final: boolean; name: string }) {
      const cut = at.cut?.index === params.index ? at.cut.when : undefined;
      const lost = () => { at.cut = undefined; return new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' }); };
      if (cut === 'before') throw lost();
      got.push(Buffer.from(params.dataBase64, 'base64').toString());
      ids.push(params.uploadId);
      let answer;
      try { answer = await at.uploads.chunk({ ...params, owner: at.owner }); } catch (error) { throw new RpcError(toErrorData(error)); }
      if (cut === 'after') throw lost();
      return answer;
    },
  } as unknown as UploadRpc;
  return { at, got, ids, stored, via, restart: () => { at.uploads = boot(); } };
}
const blob = () => new Blob([TEXT], { type: 'text/plain' });
const lost = { code: 'unavailable' };

test('a chunk that never arrived: the next try sends that one and the rest, nothing before it', async (t) => {
  const { at, got, stored, via } = pc(t);
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'one' });
  at.cut = { index: 2, when: 'before' };
  await assert.rejects(send(), lost);
  assert.deepEqual(got, ['012', '345']);
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '9']);
  forgetUpload('one');
});

test('a chunk whose answer was lost: the PC names the one it waits for, and the file is whole', async (t) => {
  const { at, got, stored, via } = pc(t);
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'two' });
  at.cut = { index: 1, when: 'after' };
  await assert.rejects(send(), lost);
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got, ['012', '345', '345', '678', '9'], 'only the unanswered chunk went twice');
  forgetUpload('two');
});

test('the last answer was lost, or the message behind the file: the last chunk alone goes again and names the same file', async (t) => {
  const { at, got, stored, via } = pc(t);
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'three' });
  at.cut = { index: 3, when: 'after' };
  await assert.rejects(send(), lost);
  const first = await send();
  const again = await send();
  assert.equal(first.id, again.id);
  assert.equal(stored.size, 1, 'stored once');
  assert.equal(stored.get(first.id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '9', '9', '9']);
  forgetUpload('three');
});

test('a PC that no longer knows the upload, and a file it no longer has, get it from the start', async (t) => {
  const { at, got, stored, via, restart } = pc(t);
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'four' });
  at.cut = { index: 2, when: 'before' };
  await assert.rejects(send(), lost);
  restart();
  const file = await send();
  assert.equal(stored.get(file.id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '012', '345', '678', '9']);
  stored.clear();
  got.length = 0;
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got, ['9', '012', '345', '678', '9']);
  forgetUpload('four');
});

test('the answer to the first chunk was lost: the next try is an upload of its own, the file whole on a restarted PC too', async (t) => {
  for (const [text, chunks] of [[TEXT, ['012', '012', '345', '678', '9']], ['01', ['01', '01']]] as const) {
    const { at, got, ids, stored, via, restart } = pc(t);
    const send = () => sendChunks(new Blob([text]), 'a.txt', { via, chunk: CHUNK, resume: 'first' });
    at.cut = { index: 0, when: 'after' };
    await assert.rejects(send(), lost);
    assert.equal(unfinishedUploads(), 0, 'nothing to go on with yet');
    restart();
    assert.equal(stored.get((await send()).id), text);
    assert.deepEqual(got, chunks);
    assert.notEqual(ids[0], ids[1], 'a PC of an earlier version puts a first chunk behind the bytes it still has of the same id');
    forgetUpload('first');
  }
});

test('an upload begun as somebody else starts again; a fresh one that is refused stays refused', async (t) => {
  const { at, got, stored, via } = pc(t);
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'five' });
  at.cut = { index: 2, when: 'before' };
  await assert.rejects(send(), lost);
  at.owner = 'device:other';
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got.slice(-4), ['012', '345', '678', '9']);
  forgetUpload('five');

  let asked = 0;
  const closed = { call: async () => { asked++; throw new RpcError({ code: 'forbidden', message: 'Not for this device.' }); } } as unknown as UploadRpc;
  await assert.rejects(sendChunks(blob(), 'a.txt', { via: closed, chunk: CHUNK, resume: 'closed' }), { code: 'forbidden' });
  assert.equal(asked, 1);
  assert.equal(unfinishedUploads(), 0, 'nothing is kept of a refused upload');
});

test('a chat whose number changed gets the file from the start under its new one, a finished file too; the same number goes on', async (t) => {
  const { at, got, ids, stored, via } = pc(t);
  const send = (conversationId: string) => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'seven', chat: { conversationId, chatRef: 'ref' } });
  at.cut = { index: 2, when: 'before' };
  await assert.rejects(send('1.1.1'), lost);
  assert.equal(stored.get((await send('1.2.1')).id), TEXT);
  assert.deepEqual(got, ['012', '345', '012', '345', '678', '9']);
  assert.equal(new Set(ids).size, 2);
  got.length = 0;
  assert.equal(stored.get((await send('1.2.1')).id), TEXT);
  assert.deepEqual(got, ['9'], 'the last chunk alone names the stored file');
  got.length = 0;
  assert.equal(stored.get((await send('1.3.1')).id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '9']);
  forgetUpload('seven');
});

test('an answer that comes while somebody else is here does not count; back again, the same upload goes on', async (t) => {
  const { at, got, ids, stored, via } = pc(t);
  let away = false;
  const send = () => sendChunks(blob(), 'a.txt', { via, chunk: CHUNK, resume: 'eight', afterCall: () => { if (away) throw new Error('Waiting for this person to reconnect.'); } });
  at.cut = { index: 2, when: 'before' };
  await assert.rejects(send(), lost);
  away = true;
  at.owner = 'device:other';
  await assert.rejects(send(), /Waiting/, 'not the refusal meant for the other person');
  at.owner = 'owner';
  await assert.rejects(send(), /Waiting/, 'the chunk arrived, its answer was thrown away');
  away = false;
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '678', '678', '9']);
  assert.equal(new Set(ids).size, 1);
  forgetUpload('eight');
});

test('a PC that always names another chunk ends in its error instead of a loop', async () => {
  let asked = 0;
  const odd = { call: async (_method: string, { index }: { index: number }) => { asked++; throw new RpcError({ code: 'conflict', message: 'Wrong order.', details: { expected: index ? 0 : 1 } }); } } as unknown as UploadRpc;
  await assert.rejects(sendChunks(blob(), 'a.txt', { via: odd, chunk: CHUNK, resume: 'odd' }), { code: 'conflict' });
  assert.equal(asked, 4);
  assert.equal(unfinishedUploads(), 0);
});

test('without a name nothing is kept; another size or 30 minutes later it starts again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const { at, got, stored, via } = pc(t);
  at.cut = { index: 1, when: 'before' };
  await assert.rejects(sendChunks(blob(), 'a.txt', { via, chunk: CHUNK }), lost);
  assert.equal(unfinishedUploads(), 0);

  const send = (data = blob()) => sendChunks(data, 'a.txt', { via, chunk: CHUNK, resume: 'six' });
  at.cut = { index: 1, when: 'before' };
  await assert.rejects(send(), lost);
  got.length = 0;
  assert.equal(stored.get((await send(new Blob(['abcd']))).id), 'abcd');
  assert.deepEqual(got, ['abc', 'd']);

  at.cut = { index: 1, when: 'before' };
  await assert.rejects(send(), lost);
  t.mock.timers.setTime(1_000 + 31 * 60_000);
  got.length = 0;
  assert.equal(stored.get((await send()).id), TEXT);
  assert.deepEqual(got, ['012', '345', '678', '9']);
  forgetUpload('six');
  assert.equal(unfinishedUploads(), 0);
});
