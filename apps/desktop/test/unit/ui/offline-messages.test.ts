// The PC's projection and the page/native boundary, with a fake phone port and a scoped PC.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Message } from '../../../src/shared/model/chat.ts';
import { projectOfflinePage } from '../../../src/shared/model/offline-line.ts';
import { checkedPhoneSession } from '../../../src/ui/pwa/phone-session-gate.ts';
import { confirmOfflineSession, changedOfflineChat, forgetOfflineChat, recentChats, restoredChats, setOfflineOptIn, startOfflineMessages } from '../../../src/ui/pwa/offline-messages.ts';
import { adoptPort } from '../../../src/ui/pwa/native-port.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { route } from '../../../src/ui/lib/router.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

const row = (seq: number, patch: Partial<Message> = {}): Message => ({
  id: 'm' + seq, conversationId: 'c1', seq, authorId: 'human', authorKind: 'human', kind: 'text',
  body: 'hello ' + seq, attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: seq, ...patch,
});
const tick = () => Promise.resolve();

test('offline projection keeps the newest 20 from this chat, drops structured/quiet/non-final data and masks secrets', () => {
  const page = Array.from({ length: 25 }, (_, i) => row(i));
  page[23] = row(23, { silent: true });
  page[22] = row(22, { state: 'streaming' });
  page[21] = row(21, { conversationId: 'other' });
  page[20] = row(20, { kind: 'status' });
  page[24] = row(24, {
    body: 'Mail me at a@example.test; token=sentinel-a\n```ui\nprivate-output\n```\nknown-secret\nsecret://sec_fake',
    meta: { tool: 'private' }, attachments: [{ fileId: 'attachment-x', name: 'file.txt', mime: 'text/plain', size: 12 }],
  });
  const result = projectOfflinePage('c1', page, (text) => text.replace('known-secret', '[exact]'));
  assert.equal(result.length, 16);
  assert.equal(result[0].seq, 5);
  assert.equal(result.at(-1)?.body, 'Mail me at a@example.test; token=[redacted]\n[Block omitted]\n[exact]\n[redacted]');
  assert.deepEqual(Object.keys(result.at(-1)!).sort(), ['authorId', 'authorKind', 'body', 'conversationId', 'createdAt', 'id', 'kind', 'seq']);
  assert.deepEqual(recentChats(Array.from({ length: 10 }, (_, i) => 'c' + i), 'new'), ['new', 'c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  assert.deepEqual(recentChats(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
});

test('native vault only receives a scoped page after opt-in; edits replace it, and revocation defeats a queued restore', async (t) => {
  const sent: { t: string; [key: string]: unknown }[] = [];
  const stored = new Map<string, string>([['wf.draft', 'keep'], ['chat-out:1', 'keep']]);
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  };
  Object.defineProperties(globalThis, {
    navigator: { configurable: true, value: { userAgent: 'AutarkAndroid/0.0' } },
    document: { configurable: true, value: { visibilityState: 'visible', addEventListener() {} } },
    localStorage: { configurable: true, value: storage },
  });
  let checkExpiry: () => void = () => undefined;
  t.mock.method(globalThis, 'setInterval', (fn: () => void) => { checkExpiry = fn; });
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const scope = { kind: 'device' as const, secure: true, capabilities: ['chat' as const], allowedMethods: ['messages.offlineList' as const], offlineMessages: 'yes' as const };
  const page = (body: string) => projectOfflinePage('c1', [row(1, { body })], (value) => value);
  let live = page('first private text');
  const handlers = new Map<string, (event: { allowed: boolean }) => void>();
  t.mock.method(rpc, 'on', (key: string, handler: (event: { allowed: boolean }) => void) => {
    handlers.set(key, handler);
    return () => handlers.delete(key);
  });
  t.mock.method(rpc, 'call', async (method: string) => {
    assert.equal(method, 'messages.offlineList');
    return live;
  });
  const port = { onmessage: (_e: unknown) => {}, postMessage: (json: string) => sent.push(JSON.parse(json)), close() {} };
  const answer = (data: object) => port.onmessage({ data });
  const last = (type: string) => sent.findLast((line) => line.t === type);

  rpc.status.value = 'open';
  session.value = scope;
  route.value = { view: 'chat', id: 'c1' };
  startOfflineMessages();
  adoptPort(port as unknown as MessagePort);
  storage.setItem('wf.account', 'owner');
  checkedPhoneSession.value = true;
  confirmOfflineSession();
  answer({ t: 'offline', on: false, secure: true });
  await tick();
  assert.equal(last('offline.put'), undefined);

  setOfflineOptIn(true);
  assert.equal(last('offline')?.on, true);
  answer({ t: 'offline', on: true, secure: true });
  await tick();
  assert.deepEqual(last('offline.put')?.chats, [{ id: 'c1', loadedAt: now, openedAt: 1, lines: live }]);
  assert.ok([...stored.values()].every((text) => !text.includes('first private text')));

  live = page('edited text');
  changedOfflineChat('c1', true);
  assert.deepEqual(last('offline.drop'), { t: 'offline.drop', chat: 'c1' });
  await tick();
  assert.deepEqual(last('offline.put')?.chats, [{ id: 'c1', loadedAt: now, openedAt: 1, lines: live }]);

  checkedPhoneSession.value = false;
  rpc.status.value = 'closed';
  const restored = [{ id: 'c1', loadedAt: now, lines: live }];
  const request = last('offline.get')?.request;
  assert.ok(request);
  answer({ t: 'offline.copy', request, chats: restored });
  assert.equal(restoredChats.peek().get('c1')?.lines[0].body, 'edited text');
  now += 86_400_000;
  checkExpiry();
  assert.equal(restoredChats.peek().size, 0);
  forgetOfflineChat('c1');
  answer({ t: 'offline.copy', request, chats: restored });
  assert.equal(restoredChats.peek().size, 0);
  handlers.get('phone.offlineRule')?.({ allowed: false });
  assert.equal(last('offline')?.on, false, 'a known denial drops the copy without touching drafts');
  setOfflineOptIn(false);
  assert.equal(last('offline')?.on, false);
  assert.equal(stored.get('wf.draft'), 'keep');
  assert.equal(stored.get('chat-out:1'), 'keep');
});
