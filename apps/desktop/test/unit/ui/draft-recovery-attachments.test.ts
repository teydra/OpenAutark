// Round 62 D + H (research/2026-12-17-round62.md): the saved draft copy and the PC's snapshots against the field.
// D: the draft save a reload left in the outbox (startDraftSaves) is read from storage after the page started; a change made on this
//    page since – typing or a saved clear, saved and answered by the PC already – wins over it, and the old text never goes to the PC;
//    an untouched field (also one a PC snapshot filled first) still takes it.
// H: an untouched draft takes a refreshed attachment's metadata (the displayed name too, same file id); a draft edited here and an
//    identical snapshot are left as they are.
// Owns: these assertions. Never: a real runtime (rpc.call and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

const pc = new Map<string, string>();
const written: Array<[string, string]> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') { pc.set(params.conversationId as string, params.text as string); written.push([params.conversationId as string, params.text as string]); }
  return { ok: true };
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;

const disk = new Map<string, unknown>();
const boot = Promise.withResolvers<void>();
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) {
    const rows = [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value));
    if (prefix === 'owner-draft:') await boot.promise;
    return rows;
  },
});

const { loadSession } = await import('../../../src/ui/lib/session.ts');
const connect = () => loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [] }));
rpc.status.value = 'open';
await connect();
const { clearDraft, draftFor, flushDraft, seedDrafts, startDraftSaves, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const stale = (conversationId: string, text: string) => disk.set(`owner-draft:${conversationId}`, { conversationId, at: 10, text, attachments: [] });

test('D: a change made here while the recovery read is pending wins – typing and a saved clear – and the old text never reaches the PC; an untouched field takes the offline draft', async () => {
  stale('typed', 'old'); stale('cleared', 'old'); stale('fresh', 'offline');
  seedDrafts({ drafts: { fresh: 'PC snapshot' } }); // a PC snapshot arrived before the read returned
  rpc.status.value = 'open';
  startDraftSaves();
  await tick();
  updateDraft('typed', { text: 'new' }); flushDraft('typed');
  updateDraft('cleared', { text: 'something' }); flushDraft('cleared'); clearDraft('cleared');
  await tick();
  assert.equal(pc.get('typed'), 'new', 'the PC confirmed the new text');
  assert.equal(pc.get('cleared'), '', 'the PC confirmed the clear');
  boot.resolve();
  await tick();
  assert.equal(draftFor('typed').peek().text, 'new');
  assert.equal(draftFor('cleared').peek().text, '');
  assert.equal(draftFor('fresh').peek().text, 'offline');
  assert.equal(disk.has('draft:typed'), false, 'no legacy draft to resurrect');
  assert.equal(disk.has('draft:cleared'), false, 'the clear also retired its unscoped predecessor');
  assert.equal(pc.get('typed'), 'new');
  assert.equal(pc.get('cleared'), '');
  assert.deepEqual(written.filter(([, text]) => text === 'old'), [], 'the old text was never written to the PC');
});

const file = (name: string): Attachment => ({ fileId: 'a'.repeat(64), name, mime: 'text/plain', size: 3 });

test('H: an untouched draft takes the refreshed attachment name; an edited one and an identical snapshot stay as they are', () => {
  seedDrafts({ draftFiles: { h1: [file('old.txt')], h2: [file('old.txt')], h3: [file('old.txt')] } });
  updateDraft('h2', { text: 'mine' });
  const before = draftFor('h3').peek();
  seedDrafts({ draftFiles: { h1: [file('approved.txt')], h2: [file('approved.txt')], h3: [file('old.txt')] } });
  assert.equal(draftFor('h1').peek().attachments[0].name, 'approved.txt', 'the displayed name follows the refresh');
  assert.equal(draftFor('h2').peek().attachments[0].name, 'old.txt', 'edited on this page: never replaced');
  assert.equal(draftFor('h3').peek(), before, 'an identical snapshot does not touch the draft');
});
