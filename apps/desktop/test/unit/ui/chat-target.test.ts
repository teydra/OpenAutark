// A saved chat target outlives one PC's numbering, but permission to use it lasts only for this link.
// Owns: UI resolution and RPC replay checks. Never: connects to a real PC or writes a real draft.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { chatTarget, checkChatTarget, resolveChat } from '../../../src/ui/lib/chat-target.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';
import { loadSession, resetSessionLink, session } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const oldPC: SessionInfo = { kind: 'device', secure: true, allowedMethods: ['messages.send', 'ui.saveDraft', 'chats.list'] };
const currentPC: SessionInfo = { ...oldPC, chatRefs: true };
const original = { conversationId: '1.1.4', chatRef: 'ref-a' };

function row(id: string, chatRef?: string): ConversationSummary {
  return { id, chatRef, title: 'Same title', titleNamed: true, createdBy: 'human', pinned: false, settings: {},
    lastSeq: 0, createdAt: 1, updatedAt: 1, members: [], unread: 0, openTasks: 0 };
}

afterEach(() => {
  resetSessionLink();
  session.value = null;
  conversations.value = [];
});

test('a cached list allows capture, but only a live session supporting chat references allows dispatch', async () => {
  conversations.value = [row('1.1.4', 'ref-a')];
  session.value = currentPC;
  assert.deepEqual(chatTarget('1.1.4'), original);
  assert.throws(() => checkChatTarget(original));
  await loadSession(async () => oldPC);
  assert.throws(() => checkChatTarget(original));
  await loadSession(async () => currentPC);
  checkChatTarget(original);
  resetSessionLink();
  assert.throws(() => checkChatTarget(original), 'the previous answer is still on screen, not proof on a new link');
});

test('after number reuse a saved reference waits for its own chat, then only its new address works', async () => {
  await loadSession(async () => currentPC);
  conversations.value = [row('1.1.4', 'ref-a')];
  const saved = chatTarget('1.1.4')!;
  conversations.value = [row('1.1.4', 'ref-b')];
  assert.equal(chatTarget('1.1.4')?.chatRef, 'ref-b');
  assert.equal(resolveChat(saved.chatRef), undefined);
  assert.throws(() => checkChatTarget(saved));
  conversations.value = [...conversations.peek(), row('1.2.9', 'ref-a')];
  const moved = resolveChat(saved.chatRef)!;
  assert.deepEqual(moved, { conversationId: '1.2.9', chatRef: 'ref-a' });
  assert.throws(() => checkChatTarget(saved));
  checkChatTarget(moved);
});

test('duplicate numbers or references block both lookup directions, not unrelated chats', () => {
  const a = row('1.1.4', 'ref-a');
  const other = row('1.1.7', 'ref-c');
  for (const clash of [a, row(a.id), row(a.id, 'ref-b'), row('1.2.9', 'ref-a')]) {
    conversations.value = [a, clash, other];
    for (const item of [a, clash]) {
      assert.equal(chatTarget(item.id), undefined);
      assert.equal(resolveChat(item.chatRef), undefined);
    }
    assert.equal(resolveChat('ref-c')?.conversationId, other.id);
  }
  conversations.value = [a, row('1.1.8')];
  assert.equal(chatTarget('1.1.8'), undefined, 'an old summary supplies no proof');
  assert.deepEqual(resolveChat('ref-a'), original, 'a completed refresh clears the ambiguity');
});

test('reconnect drains ordinary calls but a bound write needs an explicit retry after session.info', async (t) => {
  const sent: { method: string; params?: unknown }[] = [];
  let socket: FakeSocket;
  let info = currentPC;
  class FakeSocket {
    onopen!: () => void;
    onclose!: (event: { code: number }) => void;
    onmessage!: (event: { data: string }) => void;
    constructor() { socket = this; }
    send(data: string) {
      const { id, method, params } = JSON.parse(data);
      if (!method) return; // Hello
      if (method !== 'system.info' && method !== 'session.info') sent.push({ method, params });
      const result = method === 'system.info' ? { version: OLDEST_PC } : method === 'session.info' ? info
        : method === 'chats.list' ? [] : { ok: true };
      this.onmessage({ data: JSON.stringify({ id, result }) });
    }
    close() {}
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = {
    window: { addEventListener() {} }, document: { addEventListener() {}, visibilityState: 'visible' },
    location: { protocol: 'https:', host: 'phone.test', hash: '' }, localStorage: { getItem: () => null }, WebSocket: FakeSocket,
  };
  for (const [key, value] of Object.entries(page)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else Reflect.deleteProperty(globalThis, key); });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  t.after(() => resetNativePort());
  const { rpc, NOT_SENT } = await import(new URL('../../../src/ui/lib/rpc.ts?chat-target', import.meta.url).href) as typeof import('../../../src/ui/lib/rpc.ts');
  const negotiate = () => loadSession((method) => rpc.call(method));
  rpc.start();
  const first = socket!;
  first.onopen();
  await negotiate();
  first.onclose({ code: 1006 });
  const draft = { ...original, text: 'keep this' };
  const unsent = { code: 'unavailable', message: NOT_SENT };
  const rejected = assert.rejects(rpc.call('ui.saveDraft', draft), unsent);
  const ordinary = rpc.call('chats.list');
  t.mock.timers.tick(0);
  assert.notEqual(socket!, first);
  socket!.onopen();
  await rejected;
  assert.deepEqual(await ordinary, []);
  await assert.rejects(rpc.call('messages.send', { ...original, body: 'wait' }), unsent);
  info = oldPC;
  await negotiate();
  await assert.rejects(rpc.call('ui.saveDraft', draft), unsent);
  assert.deepEqual(sent.map((frame) => frame.method), ['chats.list']);
  info = currentPC;
  await negotiate();
  assert.deepEqual(await rpc.call('ui.saveDraft', draft), { ok: true });
  assert.deepEqual(sent.slice(1), [{ method: 'ui.saveDraft', params: draft }]);
});

test('a direct or task reply follows the original room, never the chat now at the old number', async () => {
  const { roomFromReply } = await import('../../../src/ui/lib/chat-reply.ts');
  const old = row('1.1.4', 'ref-a');
  conversations.value = [row('1.1.4', 'ref-b')];
  assert.equal(roomFromReply(old), undefined);
  assert.equal(conversations.peek()[0]?.chatRef, 'ref-b');
  conversations.value = [...conversations.peek(), row('1.2.4', 'ref-a')];
  assert.equal(roomFromReply(old), '1.2.4');
  conversations.value = [row('1.2.4', 'ref-a')];
  assert.equal(roomFromReply(old), '1.2.4');
  assert.equal(conversations.peek().length, 1);
  conversations.value = [];
  assert.equal(roomFromReply(old), old.id);
});

test('opening a delayed direct reply navigates only to the current address of the requested chat', async (t) => {
  const { openDirect } = await import('../../../src/ui/chat/direct.ts');
  const { rpc } = await import('../../../src/ui/lib/rpc.ts');
  const { go } = await import('../../../src/ui/lib/router.ts');
  const opened: string[] = [];
  t.mock.method(go, 'chat', (id: string) => opened.push(id));
  t.mock.method(rpc, 'call', async () => row('1.1.4', 'ref-a'));
  conversations.value = [row('1.1.4', 'ref-b'), row('1.2.4', 'ref-a')];
  assert.equal(await openDirect('ag_ava'), true);
  assert.deepEqual(opened, ['1.2.4']);
});
