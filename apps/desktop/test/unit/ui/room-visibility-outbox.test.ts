// A queued line must keep its original audience, even when the same chat returns as a company room.
// Owns: real delivery across a simulated reload and reconnect. Never: real storage, files or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIENCE_CHANGED } from '../../../src/shared/model/room-visibility.ts';
import { binding, lineSlot, showChats } from './outbox-chats.ts';
import type { OutboxLine } from '../../../src/ui/chat/pending-sends.ts';

Object.assign(globalThis, { indexedDB: {} });
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
const sent: Record<string, unknown>[] = [];
const openers: Array<() => void> = [];
Object.assign(rpc, {
  onOpen(fn: () => void) { openers.push(fn); return () => undefined; },
  on() { return () => undefined; },
  async call(method: string, params: Record<string, unknown>) {
    if (method !== 'messages.send') return { ok: true };
    sent.push(params);
    return { ...params, id: params.clientId, seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text',
      attachments: [], state: 'final', silent: false, meta: { chatRef: params.chatRef }, createdAt: 1000 };
  },
});
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { queueLine, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { loadSession, resetSessionLink } = await import('../../../src/ui/lib/session.ts');
const owner = () => loadSession(async () => ({ kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] }));
const make = (id: string, chat: string): OutboxLine => ({
  id, conversationId: chat, ...binding(chat), text: id, body: id, at: 1, level: 'normal', as: 'normal', mentions: [], attachments: [],
});

test('same id and reference, different audience: preserve offline drafts for explicit review; only a new Send gets the new nonce', async () => {
  const reloaded = make('msg_0000000000reload1', 'reload');
  const held = make('msg_0000000000queued1', 'offline');
  const slot = (line: OutboxLine) => lineSlot(line.conversationId, line.id);
  disk.set(slot(reloaded), reloaded);
  await showChats('reload', 'offline', 'slow');
  const delayed = make('msg_0000000000taking1', 'slow');
  // A Send tapped before dictation finished: dispatch will happen AFTER the audience changed.
  const tap = { conversationId: 'slow', ...binding('slow'), id: delayed.id, body: delayed.body, level: 'normal' as const, mentions: () => [] };
  await owner();
  startChatOutbox();
  assert.equal(await queueLine(held), false);
  assert.ok(disk.has(slot(held)));
  resetSessionLink();
  conversations.value = conversations.peek().map(chat => ({ ...chat, settings: { room: true as const, roomPublished: 'company-token' } }));
  rpc.status.value = 'open';
  for (const open of openers) open();
  await owner();
  updateDraft('slow', { text: delayed.body });
  assert.equal(await sendDraft(tap), false);
  for (const line of [held, reloaded, delayed]) {
    const saved = () => disk.get(slot(line)) as OutboxLine | undefined;
    for (let n = 0; n < 200 && !saved()?.review; n++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(saved()?.refused, AUDIENCE_CHANGED);
    assert.ok(saved()?.review);
    assert.equal(saved()?.roomPublished, undefined);
    assert.equal(saved()?.body, line.body);
  }
  assert.equal(sent.length, 0);
  const fresh = make('msg_0000000000public1', 'offline');
  updateDraft('offline', { text: fresh.body });
  assert.equal(await sendDraft({
    conversationId: 'offline', ...binding('offline'), id: fresh.id, body: fresh.body, level: 'normal', mentions: () => [],
    roomPublished: 'company-token',
  }), true);
  assert.deepEqual(sent.map(p => [p.clientId, p.roomPublished]), [[fresh.id, 'company-token']]);
});
