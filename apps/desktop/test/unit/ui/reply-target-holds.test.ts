// Round 62 F + G (research/2026-12-17-round62.md): the reply target and the saved draft around Send.
// F: a reply picked (or picked and cancelled) while the chat entry write is in flight still empties the saved draft on the PC; text typed
//    meanwhile is never cleared.
// G: a refused line comes back beside a reply the person picked meanwhile: the newer pick stays the target and the notice says so; with no
//    pick in between the original quote is restored.
// Owns: these assertions. Never: a real runtime (rpc.call and rpc.onOpen are fakes; page storage is a map).

import { test } from 'node:test';
import { plainKey, showChats, target } from './bound-draft-chats.ts';
import assert from 'node:assert/strict';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {}; // makes lib/outbox.ts build its page adapter, replaced by a map below
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');

const pc = new Map<string, string>();
const disk = new Map<string, unknown>();
let writing: PromiseWithResolvers<void> | undefined;
let answer: ((params: Record<string, unknown>) => Promise<unknown>) | undefined;
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') { pc.set(params.conversationId as string, params.text as string); return { ok: true }; }
  if (method !== 'messages.send') throw new Error(method);
  return answer!(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) {
    if (key.startsWith('chat-v2:') && writing) await writing.promise;
    disk.set(key, structuredClone(value));
  },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
const { loadSession } = await import('../../../src/ui/lib/session.ts');
rpc.status.value = 'open';
await loadSession(async () => ({ kind: 'owner', secure: true, chatRefs: true, allowedMethods: [] }));

await showChats('picked', 'cancelled', 'typed', 'G', 'H', 'ch_late');
const { draftFor, flushDraft, setReply, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
rpc.status.value = 'open';
startChatOutbox();

const tick = () => new Promise((resolve) => setImmediate(resolve));
const draft = (id: string) => draftFor(id).peek();
const send = (id: string) => sendDraft({ conversationId: id, body: draft(id).text, level: draft(id).level, mentions: () => [] });
const echo = (params: Record<string, unknown>) => ({ ...params, id: params.clientId, attachments: [], seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', state: 'final', silent: false, meta: { chatRef: params.chatRef }, createdAt: Date.now() });
const old = 'msg_old0000000001', next = 'msg_new0000000002';

/** A Send whose chat entry write is held; `during` runs while it is held. Returns what the PC holds after it was released. */
async function sendHeld(id: string, during: () => void): Promise<string | undefined> {
  answer = async (params) => echo(params);
  updateDraft(id, { text: 'already sent' }); flushDraft(id); await tick();
  writing = Promise.withResolvers<void>();
  const pending = send(id); await tick();
  during();
  writing.resolve(); writing = undefined;
  await pending; await tick();
  return pc.get(id);
}

test('F: a reply picked, or picked and cancelled, while the entry write is held still empties the saved draft; the pick stays', async () => {
  assert.equal(await sendHeld('picked', () => setReply('picked', next)), '', 'the sent text is gone from the PC');
  assert.equal(draft('picked').replyTo, next, 'the pick stays');
  assert.equal(await sendHeld('cancelled', () => { setReply('cancelled', next); setReply('cancelled', null); }), '');
  assert.equal(draft('cancelled').replyTo, undefined);
});

test('F: text typed while the entry write is held is never cleared', async () => {
  const saved = await sendHeld('typed', () => { setReply('typed', next); updateDraft('typed', { text: 'newer words' }); });
  assert.equal(draft('typed').text, 'newer words');
  await new Promise((resolve) => setTimeout(resolve, 700)); // the debounced save of the newer text
  assert.equal(pc.get('typed'), 'newer words', `saved: ${saved}`);
});

test('G: a refusal keeps a reply picked meanwhile and says so; with no pick the original quote comes back', async () => {
  const refuse = Promise.withResolvers<void>();
  answer = async () => { await refuse.promise; throw new RpcError({ code: 'bad_request', message: 'Try another file.' }); };
  updateDraft('G', { text: 'first answer', replyTo: old });
  const pending = send('G'); await tick();
  setReply('G', next); refuse.resolve();
  await pending; await tick();
  assert.equal(draft('G').text, 'first answer');
  assert.equal(draft('G').replyTo, next, 'the newer pick holds');
  assert.match(draft('G').notSent ?? '', /replies to the message you picked/, 'the notice names the changed target');

  const again = Promise.withResolvers<void>();
  answer = async () => { await again.promise; throw new RpcError({ code: 'bad_request', message: 'Try another file.' }); };
  updateDraft('H', { text: 'plain answer', replyTo: old });
  const second = send('H'); await tick();
  again.resolve(); await second; await tick();
  assert.equal(draft('H').replyTo, old, 'no pick: the original quote returns');
  assert.doesNotMatch(draft('H').notSent ?? '', /pick/i);
});

test('a late chat write clears only its sending member, not the next member or owner', async () => {
  const { session } = await import('../../../src/ui/lib/session.ts');
  const person = (id: string) => ({ kind: 'person', secure: true, chatRefs: true, allowedMethods: [], person: { id } }) as unknown as NonNullable<typeof session.value>;
  const chat = 'ch_late';
  await loadSession(async () => person('per_before'));
  updateDraft(chat, { text: 'send this' }); flushDraft(chat); await tick();
  writing = Promise.withResolvers<void>();
  answer = async (params) => echo(params);
  const pending = send(chat);
  await tick();
  disk.set(plainKey('person:per_after:', chat), { ...target(chat), rev: 'req_after/1', at: 1, text: 'keep this', attachments: [] });
  await loadSession(async () => person('per_after'));
  writing.resolve(); writing = undefined;
  await pending; await tick();
  const text = (who: string) => (disk.get(plainKey('person:' + who + ':', chat)) as { text: string }).text;
  assert.equal(text('per_before'), '');
  assert.equal(text('per_after'), 'keep this');
  assert.ok(!pc.has(chat));
});
