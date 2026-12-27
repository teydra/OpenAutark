// F-52 wave 2 (UI): on a person's device chat uploads carry the same binding as the owner's.
// A small file outside a chat still goes inline.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { uploadRef } from '../../../src/ui/lib/files.ts';
import type { UploadRpc } from '../../../src/ui/lib/files.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session } from '../../../src/ui/lib/session.ts';

function fakeRpc() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const via = {
    async call(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      const ref = { id: 'b'.repeat(64), name: String(params.name), mime: 'text/plain', size: 3, createdAt: 1 } as FileRef;
      return method === 'files.upload' ? ref : { received: 3, file: ref };
    },
  } as unknown as UploadRpc;
  return { via, calls };
}

test('chat files go chunked with the id and reference for both a person and the owner; a small non-chat file stays inline', async () => {
  const { conversations } = await import('../../../src/ui/lib/store.ts');
  const target = { conversationId: 'ch_1', chatRef: 'ref:one' };
  conversations.value = [{ id: target.conversationId, chatRef: target.chatRef } as ConversationSummary];
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'text/plain' });
  negotiated.value = session.value = {
    kind: 'person', chatRefs: true, secure: true, allowedMethods: ['files.uploadChunk'],
    person: { id: 'per_1', name: 'Tom', title: '', scopes: DEFAULT_PERSON_SCOPES },
  };
  const status = rpc.status.peek();
  rpc.status.value = 'open';
  try {
    const person = fakeRpc();
    await uploadRef(blob, 'a.txt', person.via, undefined, target);
    assert.equal(person.calls[0].method, 'files.uploadChunk');
    assert.equal(person.calls[0].params.conversationId, 'ch_1');
    assert.equal(person.calls[0].params.chatRef, 'ref:one');
    assert.equal(person.calls[0].params.final, true);

    negotiated.value = session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };
    const owner = fakeRpc();
    await uploadRef(blob, 'a.txt', owner.via, undefined, target);
    assert.equal(owner.calls[0].method, 'files.uploadChunk');
    assert.equal(owner.calls[0].params.conversationId, 'ch_1');
    assert.equal(owner.calls[0].params.chatRef, 'ref:one');
    assert.equal(owner.calls[0].params.final, true);

    await uploadRef(blob, 'a.txt', owner.via);
    assert.equal(owner.calls[1].method, 'files.upload');
    assert.equal(owner.calls[1].params.conversationId, undefined);
    assert.equal(owner.calls[1].params.chatRef, undefined);
  } finally {
    rpc.status.value = status;
    negotiated.value = session.value = null;
  }
});
