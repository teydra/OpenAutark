// wf sender (01.12.2026, task_mwk9c2vm): an automatic sender – chats.connectExternal with `sendOnly` – over the real chat
// services, RPC server and handler table. Its member is 'ext:api:auto-<key>:<label>' and reads as automatic everywhere
// (shared isAutomaticSender, the agents' render, the tools); its token sends into its own chat as that member (authorKind
// 'external', never the person) and reaches nothing else: another chat, reading, events, uploads and posting `as` someone
// are refused; removing the member revokes the token (later sends refused, a new Hello closes with 4403). A plain external
// agent keeps all six methods. The wf side is test/unit/cli/wf-sender.test.ts.
// Owns: these checks. Never: opens a network socket or uses real accounts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { externalMemberLabel, isAutomaticSender, isExternalAgent } from '../../../src/shared/model/external-agents.ts';
import { authenticateExternal, externalAgentSockets, revokedExternal } from '../../../src/runtime/bridges/external-agents.ts';
import { authorName } from '../../../src/runtime/context/render.ts';
import { authorName as toolAuthorName } from '../../../src/runtime/tools/builtin/util.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { CLOSE, ClientSockets, Keepalive } from '../../../src/runtime/http/ws.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { nullLogger } from '../fakes.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  f.org.add(agent('ag_lena', 'Lena'));
  const chat = f.chats.create({ title: 'Monitoring', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  const other = f.chats.create({ title: 'Private', agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  const owner = new TestClient(f.server, OWNER);
  const connect = async (params: Record<string, unknown>) => {
    const made = await owner.call<{ memberId: string; token: string }>('chats.connectExternal', { conversationId: chat.id, ...params });
    const scope = authenticateExternal(f.services, made.token)!;
    return { ...made, scope, client: new TestClient(f.server, scope) };
  };
  return { f, chat, other, owner, connect };
}

class FakeSocket extends EventEmitter {
  readyState = 1;
  readonly OPEN = 1;
  readonly CONNECTING = 0;
  bufferedAmount = 0;
  closedWith?: number;
  send(): void {}
  close(code: number): void { this.closedWith ??= code; this.readyState = 2; }
  ping(): void {}
  terminate(): void {}
}

test('connect with sendOnly: an automatic member (ext:api:auto-…), its token row marked send-only, read as automatic everywhere', async (t) => {
  const s = setup();
  t.after(s.f.cleanup);
  const { memberId, token } = await s.connect({ name: 'HostUp alarm (automatic)', sendOnly: true });
  assert.match(memberId, /^ext:api:auto-[0-9a-f]{10}:HostUp-alarm-automatic$/);
  assert.equal(isExternalAgent(memberId), true, 'still an external agent: removable in Members, mentionable');
  assert.equal(isAutomaticSender(memberId), true);
  assert.equal(isAutomaticSender('ext:api:0123456789:auto-Bot'), false, 'a label cannot make an automatic sender');
  assert.equal(s.f.chats.members(s.chat.id).find((m) => m.memberId === memberId)?.kind, 'external');
  const row = s.f.db.get<{ scope: string }>(`SELECT scope FROM tokens WHERE kind = 'external-agent'`)!;
  assert.deepEqual(JSON.parse(row.scope), { conversationId: s.chat.id, sendOnly: true });
  assert.ok(!JSON.stringify(s.f.db.all(`SELECT * FROM tokens`)).includes(token), 'only the hash is stored');

  assert.equal(externalMemberLabel(memberId), 'HostUp-alarm-automatic (automatic sender, not a person)');
  const ctx = { services: { org: { get: () => undefined } } as unknown as RuntimeServices, agentId: 'ag_lena', humanName: 'Stanislaus', zone: 'UTC', now: 0 };
  assert.equal(authorName(ctx, { authorId: memberId, authorKind: 'external' }), 'HostUp-alarm-automatic (automatic sender, not a person)');
  assert.equal(authorName(ctx, { authorId: 'ext:api:0123456789:Research-Bot', authorKind: 'external' }), 'Research-Bot (external agent)', 'external agents read as before');
  const services = { settings: { get: () => ({ profile: { name: 'Stanislaus' } }) }, org: { get: () => undefined } };
  assert.equal(toolAuthorName({ services } as unknown as ToolContext, memberId), 'HostUp-alarm-automatic (automatic sender, not a person)');
});

test('the send-only token posts into its own chat as itself – never as the person – and reaches nothing else', async (t) => {
  const s = setup();
  t.after(s.f.cleanup);
  const { memberId, client } = await s.connect({ name: 'HostUp alarm', sendOnly: true });
  const sent = await client.call<Message>('messages.send', { conversationId: s.chat.id, body: 'HostUp: 2 of 3 checks failed', silent: true, clientId: 'wf-1' });
  assert.deepEqual([sent.authorId, sent.authorKind, sent.silent], [memberId, 'external', true]);
  const stored = s.f.chats.messages(s.chat.id).filter((m) => m.kind !== 'status');
  assert.deepEqual(stored.map((m) => [m.authorId, m.authorKind]), [[memberId, 'external']], 'no line as the person');
  assert.ok(!stored.some((m) => m.authorId === HUMAN_ID));

  const elsewhere = await client.request('messages.send', { conversationId: s.other.id, body: 'not my chat' });
  assert.equal(elsewhere.error?.code, 'forbidden', 'another chat is refused');
  assert.equal(s.f.chats.messages(s.other.id).filter((m) => m.kind !== 'status').length, 0);
  for (const [method, params] of [
    ['chats.get', { id: s.chat.id }],
    ['messages.list', { conversationId: s.chat.id }],
    ['events.subscribe', { topics: [`chat:${s.chat.id}`] }],
    ['files.upload', { name: 'a.txt', dataBase64: 'YQ==' }],
  ] as const) {
    const answer = await client.request(method, params);
    assert.deepEqual([answer.error?.code, answer.error?.details?.reason], ['forbidden', 'send_only'], method);
  }
  for (const method of ['chats.list', 'tasks.list', 'tasks.create', 'chats.members', 'messages.edit']) {
    assert.equal((await client.request(method, {})).error?.code, 'forbidden', method);
  }
  const posing = await client.request('messages.send', { conversationId: s.chat.id, body: 'x', as: { key: 'stanislaus', name: 'Stanislaus Hees' } });
  assert.equal(posing.error?.code, 'bad_request', 'an automatic sender posts only as itself');
  const important = await client.request('messages.send', { conversationId: s.chat.id, body: 'x', priority: 'important' });
  assert.equal(important.error?.code, 'bad_request', 'important only with trusted, as before');

  const alarm = await s.connect({ name: 'Deletion alarm', sendOnly: true, trusted: true }); // wf sender create --important
  const loud = await alarm.client.call<Message>('messages.send', { conversationId: s.chat.id, body: '@Lena deletion failed', priority: 'important' });
  assert.deepEqual([loud.authorId, loud.priority], [alarm.memberId, 'important']);
  assert.equal((await alarm.client.request('messages.list', { conversationId: s.chat.id })).error?.details?.reason, 'send_only', 'trusted, still send-only');

  const plain = await s.connect({ name: 'Research Bot' });
  assert.equal(isAutomaticSender(plain.memberId), false);
  assert.ok(Array.isArray(await plain.client.call('messages.list', { conversationId: s.chat.id })), 'a plain external agent still reads its chat');
});

test('revoking: removing the member ends the token – sends refused, a new Hello closes with 4403', async (t) => {
  const s = setup();
  t.after(s.f.cleanup);
  const { memberId, token, client } = await s.connect({ name: 'HostUp alarm', sendOnly: true });
  const keepalive = new Keepalive();
  t.after(() => keepalive.stop());
  const sockets = new ClientSockets({
    rpc: { attach: () => () => {}, handleHttp: async () => ({ id: 0 }) },
    authenticate: () => undefined,
    external: externalAgentSockets(() => s.f.services as RuntimeServices),
    keepalive,
    log: () => nullLogger,
  });
  const open = () => {
    const ws = new FakeSocket();
    sockets.accept(ws as never, true);
    ws.emit('message', Buffer.from(JSON.stringify({ protocol: 1, token, client: 'cli' })), false);
    return ws;
  };
  assert.equal(open().closedWith, undefined, 'accepted while live');
  await s.owner.call('chats.members', { id: s.chat.id, remove: [memberId] }); // what wf sender revoke calls
  assert.equal(authenticateExternal(s.f.services, token), undefined);
  assert.equal(revokedExternal(s.f.services, token), true);
  assert.equal(open().closedWith, CLOSE.revoked);
  const after = await client.request('messages.send', { conversationId: s.chat.id, body: 'still here?' });
  assert.equal(after.error?.code, 'forbidden');
  assert.equal(s.f.chats.messages(s.chat.id).filter((m) => m.kind !== 'status').length, 0);
});
