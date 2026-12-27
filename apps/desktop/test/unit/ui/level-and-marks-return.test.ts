// Round 62 I + J (research/2026-12-17-round62.md): what a refused line gives back to the field.
// I: "Send as important" refused – the draft comes back at the level it went out with, so the usual Send retries as important; a
//    slash command's text carries its own level (the draft's level stays); a successful send resets the level.
// J: a refused dictated line comes back beside newer typed text with its unsure places (moved to where its words now stand) and its
//    spoken flag; a retry carries both.
// Owns: these assertions. Never: a real runtime (rpc.call and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');

const disk = new Map<string, unknown>();
const calls: Record<string, unknown>[] = [];
let answer: (params: Record<string, unknown>) => Promise<unknown> = async () => { throw new Error('no answer set'); };
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') return { ok: true };
  if (method !== 'messages.send') throw new Error(method);
  calls.push(params);
  return answer(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
negotiated.value = session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { dictatedDrafts, markDictated } = await import('../../../src/ui/chat/composer/draft-speech.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
conversations.value = ['I', 'I2', 'I3', 'I4', 'J', 'J2'].map((id) => ({ id, chatRef: 'ref:' + id, members: [{ memberId: 'ag_eva', kind: 'agent' }] } as unknown as ConversationSummary));
rpc.status.value = 'open';
startChatOutbox();

const tick = () => new Promise((resolve) => setImmediate(resolve));
const draft = (id: string) => draftFor(id).peek();
const echo = (params: Record<string, unknown>) => ({ ...params, id: params.clientId, attachments: [], seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', state: 'final', silent: false, meta: { chatRef: params.chatRef }, createdAt: Date.now() });
const refuse = async () => { throw new RpcError({ code: 'bad_request', message: 'Try another file.' }); };
const of = (id: string) => calls.filter((params) => params.conversationId === id);
/** The draft goes out as `body` at `level`; a refusal is answered after `during` ran (what the person does while the line is out). */
async function sendRefused(id: string, level: 'normal' | 'important', body: string, during: () => void = () => undefined): Promise<void> {
  const gate = Promise.withResolvers<void>();
  answer = async () => { await gate.promise; return refuse(); };
  const pending = sendDraft({ conversationId: id, body, level, mentions: () => [] }); await tick();
  during(); gate.resolve(); await pending; await tick();
}
const unsure = (start: number, end: number) => ({ start, end, pct: 52, alts: [{ t: 'Perris', pct: 43 }] });

test('I: after a refusal the menu\'s "Send as important" retries as important with the usual Send', async () => {
  updateDraft('I', { text: 'urgent' });
  await sendRefused('I', 'important', 'urgent');
  assert.equal(draft('I').text, 'urgent');
  assert.equal(draft('I').level, 'important', 'the field is back at the level it went out with');
  answer = async (params) => echo(params);
  await sendDraft({ conversationId: 'I', body: draft('I').text, level: draft('I').level, mentions: () => [] });
  assert.deepEqual(of('I').map((params) => params.priority), ['important', 'important']);
  assert.equal(draft('I').level, 'normal', 'a successful send resets the level');
});

test('I: an ordinary refused line stays normal; a slash command\'s level is not copied onto the draft', async () => {
  updateDraft('I2', { text: 'plain' });
  await sendRefused('I2', 'normal', 'plain');
  assert.equal(draft('I2').level, 'normal');
  updateDraft('I3', { text: '/important hello' });
  await sendRefused('I3', 'important', 'hello');
  assert.equal(draft('I3').text, '/important hello');
  assert.equal(draft('I3').level, 'normal', 'the command text carries its level');
});

test('I: a newer draft keeps its own level when an important line comes back', async () => {
  updateDraft('I4', { text: 'first' });
  await sendRefused('I4', 'important', 'first', () => updateDraft('I4', { text: 'second', level: 'normal' }));
  assert.equal(draft('I4').level, 'normal');
  assert.equal(draft('I4').text, 'second\n\nfirst');
});

test('J: a refused dictated line keeps its unsure place and spoken flag beside newer text; a retry carries them', async () => {
  updateDraft('J', { text: 'Paris', marks: { uncertain: [unsure(0, 5)] } });
  markDictated('J');
  await sendRefused('J', 'normal', 'Paris', () => updateDraft('J', { text: 'new' }));
  assert.equal(draft('J').text, 'new\n\nParis');
  assert.deepEqual(draft('J').marks?.uncertain?.map(({ start, end }) => [start, end]), [[5, 10]], 'the mark stays on Paris, not on "new"');
  assert.equal(dictatedDrafts.peek().has(recordKey('J')), true, 'the spoken flag is back');
  answer = async (params) => echo(params);
  await sendDraft({ conversationId: 'J', body: draft('J').text, level: 'normal', mentions: () => [] });
  const retry = of('J')[1] as { marks?: { uncertain?: { start: number; end: number }[] }; speech?: unknown };
  assert.deepEqual(retry.marks?.uncertain?.map(({ start, end }) => [start, end]), [[5, 10]]);
  assert.ok(retry.speech, 'the retry says it was spoken');
});

test('J: both sides keep their marks, over a blank line and a character outside the BMP', async () => {
  const text = '😀 Rome';
  updateDraft('J2', { text, marks: { uncertain: [unsure(3, 7)], dictated: [{ start: 0, end: 7 }] } });
  markDictated('J2');
  const typed = 'Paris';
  await sendRefused('J2', 'normal', text, () => updateDraft('J2', { text: typed, marks: { uncertain: [unsure(0, 5)] } }));
  assert.equal(draft('J2').text, `${typed}\n\n${text}`);
  const offset = typed.length + 2;
  assert.deepEqual(draft('J2').marks?.uncertain?.map(({ start, end }) => [start, end]), [[0, 5], [offset + 3, offset + 7]]);
  assert.equal(draft('J2').text.slice(offset + 3, offset + 7), 'Rome');
  assert.deepEqual(draft('J2').marks?.dictated, [{ start: offset, end: offset + 7 }]);
});
