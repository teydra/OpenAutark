// Opt-in: node --test test/isolated/large-upload.test.ts. Needs 601 MiB free on the temp volume.
// The UI sends real bytes through a test RPC connection, not a physical phone. Each chat and disk is temporary.
// Owns: crossing the old 300 MiB boundary all the way to a readable attachment. Never: real company or device data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { agent } from '../unit/chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from '../unit/rpc/s1-helpers.ts';
import { createHandlerTable } from '../../src/runtime/rpc/handlers/index.ts';
import { CHUNK_BYTES, LINK_CHUNK_BYTES, uploadRef, type UploadRpc } from '../../src/ui/lib/files.ts';
import { loadSession, session, sessionDisconnected } from '../../src/ui/lib/session.ts';
import type { SessionInfo } from '../../src/shared/api/methods.ts';
import { conversations } from '../../src/ui/lib/chat-map.ts';
import { rpc } from '../../src/ui/lib/rpc.ts';
import type { ConversationSummary, Message } from '../../src/shared/model/chat.ts';

const size = 300 * 1024 * 1024 + 17;
// Generate the same bytes independent of the client's chunk size. No 300 MB fixture in memory or on disk.
function piece(start: number, end: number) {
  const part = new Uint8Array(Math.min(end, size) - start);
  for (let at = 0; at < part.length; at += LINK_CHUNK_BYTES) {
    part.fill(((start + at) / LINK_CHUNK_BYTES) % 251, at, at + LINK_CHUNK_BYTES);
  }
  return part;
}

for (const [scope, chunk] of [[OWNER, CHUNK_BYTES], [PHONE, LINK_CHUNK_BYTES]] as const) {
  test('a file over 300 MiB in a chat: ' + scope.kind, async (t) => {
    const f = rpcFixture({ table: createHandlerTable() });
    t.after(f.cleanup);
    t.after(() => { session.value = null; sessionDisconnected(); conversations.value = []; rpc.status.value = 'closed'; });
    f.org.add(agent('ag_ava', 'Ava'));
    const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
    const client = new TestClient(f.server, scope);
    const info = await loadSession(() => client.call<SessionInfo>('session.info'));
    assert.equal(info?.anySizeUpload, true);
    assert.equal(info?.chatRefs, true);
    const chatRef = f.chats.get(chat.id)?.chatRef;
    assert.ok(chatRef);
    const target = { conversationId: chat.id, chatRef };
    conversations.value = [{ id: chat.id, chatRef } as ConversationSummary];
    rpc.status.value = 'open';
    const blob = { size, type: 'application/octet-stream', slice: (a: number, b: number) => new Blob([piece(a, b)]) } as unknown as Blob;
    const file = await uploadRef(blob, 'film.bin', client as unknown as UploadRpc, chunk, target);
    assert.equal(file.size, size);
    const sent = await client.call<Message>('messages.send', {
      ...target, body: 'Film', attachments: [{ fileId: file.id, name: file.name }],
    });
    const lines = await client.call<Message[]>('messages.list', { conversationId: chat.id });
    const entry = lines.find((line) => line.id === sent.id)?.attachments?.[0];
    assert.equal(entry?.fileId, file.id);
    assert.equal(entry?.size, size);
    const expected = createHash('sha256');
    for (let at = 0; at < size; at += LINK_CHUNK_BYTES) expected.update(piece(at, at + LINK_CHUNK_BYTES));
    const actual = createHash('sha256');
    for await (const bytes of createReadStream(f.services.files.path(file.id))) actual.update(bytes);
    assert.equal(actual.digest('hex'), expected.digest('hex'));
  });
}
