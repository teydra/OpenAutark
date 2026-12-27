// Bound uploads through real RPC, sessions and blob storage. The last write may finish after a chat list or access change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newId } from '../../../src/shared/ids.ts';
import { ChunkUploads } from '../../../src/runtime/rpc/uploads.ts';
import { peopleRig } from '../people/rig.ts';

const chunk = (uploadId: string, index: number, final = false) => ({
  uploadId, index, final, name: 'note.txt', dataBase64: Buffer.from('abc').toString('base64'),
});

async function setup() {
  const r = peopleRig();
  const anna = await r.join('Anna');
  function target(title: string) {
    const { id } = r.chats.create({ title, createdBy: 'human', agentIds: ['ag_research'], people: [anna.person.id] });
    const chatRef = r.chats.get(id)?.chatRef;
    assert.ok(chatRef);
    return { conversationId: id, chatRef };
  }
  const rows = () => r.db.all<{ conversation_id: string }>('SELECT conversation_id FROM person_uploads WHERE person_id = ?', [anna.person.id])
    .map(row => row.conversation_id);
  return { r, anna, rows, first: target('First'), other: target('Other') };
}

test('each chunk needs the same live chat and ref, even when the caller can use both chats', async (t) => {
  const { r, anna, rows, first, other } = await setup();
  t.after(() => r.cleanup());
  for (const client of [r.owner, anna.client]) {
    const uploadId = newId('up');
    const start = chunk(uploadId, 0);
    const end = chunk(uploadId, 1, true);
    for (const chatRef of [other.chatRef, null, '']) {
      const bad = await client.request('files.uploadChunk', { ...start, ...first, chatRef });
      assert.equal(bad.error?.code, 'unavailable');
    }
    assert.equal((await client.request('files.uploadChunk', { ...start, chatRef: first.chatRef })).error?.code, 'unavailable');
    await client.call('files.uploadChunk', { ...start, ...first });
    for (const changed of [other, { conversationId: first.conversationId }, {}]) {
      const bad = await client.request('files.uploadChunk', { ...end, ...changed });
      assert.equal(bad.error?.code, 'unavailable');
    }
    assert.deepEqual(rows(), []);
    const done = await client.call<{ file: { size: number } }>('files.uploadChunk', { ...end, ...first });
    assert.equal(done.file.size, 6);
  }
  assert.deepEqual(rows(), [first.conversationId]);
});

for (const change of ['number', 'membership', 'device'] as const) {
  test('a change of ' + change + ' during storage prevents the final person upload association', async (t) => {
    const { r, anna, rows, first } = await setup();
    t.after(() => r.cleanup());
    const files = r.services.files;
    const put = files.put.bind(files);
    files.put = async (...args) => {
      const file = await put(...args);
      if (change === 'number') r.db.run("UPDATE conversations SET chat_ref = chat_ref || '-changed' WHERE id = ?", [first.conversationId]);
      if (change === 'membership') r.chats.setMembers(first.conversationId, { remove: [anna.person.id] }, 'human');
      if (change === 'device') r.service.tokens.revokeDevice(anna.person.id, anna.scope.deviceId);
      return file;
    };
    const result = await anna.client.request('files.uploadChunk', { ...chunk(newId('up'), 0, true), ...first });
    assert.equal(result.error?.code, { number: 'unavailable', membership: 'not_found', device: 'forbidden' }[change]);
    assert.deepEqual(rows(), []);
  });
}

test('the last chunk of a finished upload, sent again, names its file to its own chat only', async (t) => {
  const { r, first, other } = await setup();
  t.after(() => r.cleanup());
  const uploads = new ChunkUploads({ temp: r.paths.temp, files: r.services.files, clock: r.clock });
  const last = { ...chunk(newId('up'), 0, true), owner: 'owner' };
  const done = await uploads.chunk({ ...last, ...first });
  assert.ok(done.file);
  assert.equal((await uploads.chunk({ ...last, ...first })).file?.id, done.file.id);
  for (const target of [other, { ...first, chatRef: other.chatRef }, {}]) {
    await assert.rejects(async () => uploads.chunk({ ...last, ...target }), { code: 'unavailable' });
  }
});

test('a fresh upload after restart never inherits bytes from the old session', async (t) => {
  const { r, first, other } = await setup();
  t.after(() => r.cleanup());
  const deps = { temp: r.paths.temp, files: r.services.files, clock: r.clock };
  const uploadId = newId('up');
  await new ChunkUploads(deps).chunk({ ...chunk(uploadId, 0), ...first, owner: 'owner' });
  const restarted = new ChunkUploads(deps);
  await restarted.chunk({ ...chunk(uploadId, 0), ...other, owner: 'owner', dataBase64: '' });
  const done = await restarted.chunk({ ...chunk(uploadId, 1, true), ...other, owner: 'owner' });
  assert.equal(done.file?.size, 3);
});
