// Composer drafts (ui/chat/composer/draft.ts): a save that went down with the connection stays an entry of the page's
// outbox and is written again – the draft as it is then – once rpc reconnects, so an attached dictation take the
// runtime's blob clean-up waits for reaches the drafts table; a save that went through or one the
// runtime refused is not repeated, and a pending change saves the draft on its own.
// Owns: these assertions only. Never: a real runtime (rpc.call and rpc.onOpen are fakes).

import { test } from 'node:test';
import { refs, showChats, target } from './bound-draft-chats.ts';
import assert from 'node:assert/strict';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';
import { LOST_TEXT, UNLINKED_PHONE } from '../../../src/ui/lib/rpc-error.ts';

const reconnects: Array<() => void> = [];
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { reconnects.push(fn); return () => undefined; };
const saves: Array<{ conversationId: string; chatRef: string; text: string; attachments: Attachment[] }> = [];
let answer: () => Promise<unknown> = async () => ({ ok: true });
(rpc as unknown as { call: unknown }).call = (method: string, params: (typeof saves)[number]) => {
  if (method === 'ui.saveDraft') saves.push(params);
  return answer();
};
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const connect = () => loadSession(async () => ({ kind: 'owner', secure: true, chatRefs: true, allowedMethods: [] }));
rpc.status.value = 'open';
await connect();
await showChats('cv_boot_secret', 'c1', 'c_way0', 'c_way1', 'c2', 'c3', 'c4', 'c_no_storage');
const { draftFor, flushDraft, saveDraftLocally, seedDrafts, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');

test('a draft read by desktop boot before ui.state takes its saved secret references once the snapshot arrives; one changed here keeps its own', () => {
  const early = draftFor('cv_boot_secret');
  assert.deepEqual(early.peek().secrets, []);
  seedDrafts({ draftRefs: refs('cv_boot_secret'), drafts: {}, secretDrafts: { cv_boot_secret: ['sec_test'] } }); // store.loadAll with ui.state
  assert.equal(draftFor('cv_boot_secret'), early, 'the same field');
  assert.deepEqual(early.peek().secrets, ['sec_test']);
  updateDraft('cv_boot_secret', { secrets: [] });
  flushDraft('cv_boot_secret');
  seedDrafts({ draftRefs: refs('cv_boot_secret'), drafts: {}, secretDrafts: { cv_boot_secret: ['sec_test'] } }); // a reconnect whose ui.state is older than the change
  assert.deepEqual(draftFor('cv_boot_secret').peek().secrets, [], 'changed on this page: never overwritten by a save');
  saves.length = 0;
});

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const LOST = () => Promise.reject(new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' }));
const TAKE: Attachment = { fileId: 'a'.repeat(64), name: 'Dictation 2026-10-21 09-30.webm', mime: 'video/webm', size: 7 };

/** Changes the draft and saves it at once (the debounce flushed); the answer arrives before it returns. */
async function save(conversationId: string, patch: Parameters<typeof updateDraft>[1]): Promise<void> {
  updateDraft(conversationId, patch);
  flushDraft(conversationId);
  await tick();
}

async function reconnect(): Promise<void> {
  rpc.status.value = 'open';
  for (const listener of reconnects) listener();
  await tick();
}

test('a save lost with the connection is written again after the reconnect, with the draft as it is then', async () => {
  rpc.status.value = 'open';
  answer = () => { rpc.status.value = 'closed'; return LOST(); };
  await save('c1', { text: 'Call Anna', attachments: [TAKE] });
  assert.equal(saves.length, 1, 'this call lost its answer');
  draftFor('c1').value = { ...draftFor('c1').value, text: 'Call Anna back' };
  answer = async () => ({ ok: true });
  await reconnect();
  assert.deepEqual(saves.slice(1), [{ ...target('c1'), text: 'Call Anna back', attachments: [TAKE] }]);
  await reconnect();
  assert.equal(saves.length, 2, 'a save that went through is not repeated');
});

test('a save the phone\'s link lost while the page still counts it as open is no refusal: it is written again', async () => {
  for (const [at, message] of [LOST_TEXT, UNLINKED_PHONE].entries()) { // the way to the PC changed (rpc-way.ts); the link just went away
    saves.length = 0;
    rpc.status.value = 'open';
    answer = () => Promise.reject(new RpcError({ code: 'unavailable', message }));
    await save(`c_way${at}`, { text: 'half a thought' });
    answer = async () => ({ ok: true });
    await reconnect();
    await reconnect();
    assert.deepEqual(saves.map((entry) => entry.text), ['half a thought', 'half a thought'], message);
  }
});

test('a refused save or an answered failure is not repeated; a pending change saves the draft itself', async () => {
  saves.length = 0;
  rpc.status.value = 'open';
  answer = () => Promise.reject(new RpcError({ code: 'bad_request', message: 'Invalid parameter "text".' }));
  await save('c2', { text: 'x' });
  rpc.status.value = 'open';
  answer = () => Promise.reject(new RpcError({ code: 'unavailable', message: 'The database is busy.' }));
  await save('c3', { text: 'y' });
  answer = async () => ({ ok: true });
  await reconnect();
  assert.deepEqual(saves.map((entry) => entry.conversationId), ['c2', 'c3'], 'the runtime answered both: nothing to write again');

  rpc.status.value = 'closed';
  answer = LOST;
  await save('c4', { text: 'first' });
  updateDraft('c4', { text: 'first and more' }); // the debounce is pending
  answer = async () => ({ ok: true });
  await reconnect();
  assert.equal(saves.length, 2, 'the pending change saves it, not the reconnect');
  flushDraft('c4');
  await tick();
  assert.deepEqual(saves.slice(2).map((entry) => entry.text), ['first and more']);
});

test('a page without storage has nothing to wait for: the draft counts as kept and goes to the PC', async () => {
  rpc.status.value = 'open';
  answer = async () => ({ ok: true });
  await connect();
  updateDraft('c_no_storage', { text: 'Only in memory' });
  assert.equal(await saveDraftLocally('c_no_storage'), true);
  await tick();
  assert.deepEqual(saves.filter((save) => save.conversationId === 'c_no_storage').map((save) => save.text), ['Only in memory']);
});
