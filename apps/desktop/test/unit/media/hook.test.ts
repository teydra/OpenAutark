// The FileStore media hook (src/runtime/media/hook.ts): every successful put/putPath reaches
// the listener with the stored FileRef, results and errors of the store are unchanged, and a
// failing listener never fails an upload.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { withMediaHook, type FileStoredListener } from '../../../src/runtime/media/hook.ts';
import { MemoryLogger } from '../fakes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';

function setup(onStored: FileStoredListener) {
  const temp = tempDir();
  const log = new MemoryLogger();
  const blobs = new Blobs({ db: memoryDb(), blobs: path.join(temp.dir, 'blobs'), clock: clock(), log });
  const files = withMediaHook(blobs, onStored, log);
  return { temp, log, blobs, files };
}

test('put and putPath notify the listener with the stored FileRef (also for known content)', async () => {
  const seen: FileRef[] = [];
  const chats: (string | undefined)[] = [];
  const { temp, blobs, files } = setup((file, ctx) => { seen.push(file); chats.push(ctx?.conversationId); });
  try {
    assert.equal(files, blobs); // same object: other members and identity unchanged
    const stored = await files.put(new TextEncoder().encode('hello'), 'note.txt');
    assert.deepEqual(seen, [stored]);
    assert.deepEqual(files.get(stored.id), stored);

    const source = path.join(temp.dir, 'clip.txt');
    writeFileSync(source, 'from disk');
    const fromPath = await files.putPath(source, 'text/plain', 'chat-a');
    assert.equal(fromPath.name, 'clip.txt');
    assert.deepEqual(seen.at(-1), fromPath);
    assert.equal(existsSync(source), true);

    await files.put(new TextEncoder().encode('hello'), 'again.txt'); // same sha256 → same row
    assert.equal(seen.length, 3);
    assert.equal(seen[2].id, stored.id);

    const upload = path.join(temp.dir, 'upload.txt');
    writeFileSync(upload, 'an upload');
    const taken = await files.putPath(upload, 'text/plain', 'chat-b', { take: true });
    assert.equal(existsSync(upload), false, 'the option reaches the store: the temp file became the stored one');
    assert.deepEqual(seen.at(-1), taken);
    assert.deepEqual(chats, [undefined, 'chat-a', undefined, 'chat-b'], 'working chat survives with or without a move');
  } finally { temp.cleanup(); }
});

test('a copy for one use reaches the listener only with the work it is for; from a path the source stays', async () => {
  const seen: [string, string | undefined][] = [];
  const { temp, blobs, files } = setup((file, ctx) => { seen.push([file.id, ctx?.conversationId]); });
  try {
    const voice = await files.putTemporary!(new TextEncoder().encode('window'), 'Window.wav', 'audio/wav', 1000);
    voice.release();
    assert.deepEqual(seen, [], 'a voice window is no medium');

    const source = path.join(temp.dir, 'chart.txt');
    writeFileSync(source, 'a chart');
    const copy = await files.putTemporary!(source, 'chart.txt', 'text/plain', 1000, { conversationId: 'chat-a' });
    const again = await files.putTemporary!(source, 'chart.txt', 'text/plain', 1000, {});
    assert.deepEqual(seen, [[copy.ref.id, 'chat-a'], [copy.ref.id, undefined]]);
    assert.deepEqual([copy.ref.name, copy.ref.size, again.ref.id], ['chart.txt', 7, copy.ref.id]);
    assert.equal(existsSync(source), true);
    copy.release();
    again.release();
    assert.equal(blobs.cleanup.queued(), 2);
    await files.putPath(source, 'text/plain');
    assert.equal(blobs.cleanup.queued(), 1, 'stored normally, it stays');
  } finally { blobs.cleanup.dispose(); temp.cleanup(); }
});

test('a failing store call never reaches the listener and keeps its error', async () => {
  const seen: FileRef[] = [];
  const { temp, files } = setup((file) => seen.push(file));
  try {
    await assert.rejects(files.put(new Uint8Array(0), 'empty.txt'), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
    await assert.rejects(files.putPath(path.join(temp.dir, 'missing.bin')), (error: unknown) => error instanceof WorkforceError && error.code === 'not_found');
    assert.equal(seen.length, 0);
  } finally { temp.cleanup(); }
});

test('a throwing listener is logged and the upload still succeeds', async () => {
  const { temp, log, files } = setup(() => { throw new Error('media down'); });
  try {
    const stored = await files.put(new TextEncoder().encode('still stored'), 'a.txt');
    assert.equal(stored.size, 12);
    const warning = log.entries.find((entry) => entry.message === 'media hook failed');
    assert.equal(warning?.level, 'warn');
    assert.equal(warning?.data?.id, stored.id);
  } finally { temp.cleanup(); }
});
