// A paired phone/browser against the real chat service and RPC server (Einfach-Runde 2, owner 30.11.2026: "the rules simply
// apply to everyone" – every paired device is the same, only the transport matters): what a phone may change in a chat,
// own-message edits, agent edits, the event side (over plain LAN http only the plain events of 'providers' and 'system'),
// the drafts it gets back and closing the live connections of a revoked device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { maySubscribe, mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { OWNER, TestClient, rpcFixture, settle } from './s1-helpers.ts';

const device = (secure = true, deviceId = 'dev_tier'): ClientScope => ({ kind: 'device', deviceId, secure });

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  f.org.add(agent('ag_ava', 'Ava'));
  const updates: Array<{ id: string; patch: Partial<Agent> }> = [];
  Object.assign(f.org, { update: (id: string, patch: Partial<Agent>) => { updates.push({ id, patch }); return { ...f.org.require(id), ...patch }; } });
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  return { ...f, chat, updates };
}

test("a device edits and deletes only the human's messages; nobody rewrites an agent's message (C6)", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const phone = new TestClient(f.server, device(false));
  const mine = f.chats.send({ conversationId: f.chat.id, body: 'Draft', authorId: 'human', authorKind: 'human' });
  const theirs = f.chats.send({ conversationId: f.chat.id, body: 'Agent answer', authorId: 'ag_ava', authorKind: 'agent' });
  assert.equal((await phone.call<{ body: string }>('messages.edit', { id: mine.id, body: 'Draft v2' })).body, 'Draft v2');
  assert.equal((await phone.request('messages.edit', { id: theirs.id, body: 'rewritten' })).error?.code, 'forbidden');
  assert.equal((await phone.request('messages.delete', { id: theirs.id })).error?.code, 'forbidden');
  assert.equal(f.chats.message(theirs.id)?.body, 'Agent answer');
  assert.equal((await phone.request('messages.edit', { id: 'msg_missing0001', body: 'x' })).error?.code, 'not_found');
  assert.deepEqual(await phone.call('messages.delete', { id: mine.id }), { ok: true });
  assert.equal(f.chats.message(mine.id), undefined);
  const owner = new TestClient(f.server, OWNER);
  assert.equal((await owner.request('messages.edit', { id: theirs.id, body: 'fixed typo' })).error?.code, 'forbidden'); // C6: an agent's answer stays what it said
  assert.equal(f.chats.message(theirs.id)?.body, 'Agent answer');
});

test('every phone edits agents; there are no permission or budget fields', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const phone = new TestClient(f.server, device(false));
  await phone.call('agents.update', { id: 'ag_ava', patch: { name: 'Ava Lee', role: 'Editor' } });
  await phone.call('agents.update', { id: 'ag_ava', patch: { team: 'Ops' } });
  assert.deepEqual(f.updates.map((entry) => entry.patch), [{ name: 'Ava Lee', role: 'Editor' }, { team: 'Ops' }]);
  assert.equal((await phone.request('agents.update', { id: 'ag_ava', patch: { permissions: { shell: true } } })).error?.code, 'bad_request');
  assert.equal((await phone.request('agents.update', { id: 'ag_ava', patch: { budget: { monthlyUsd: 5 } } })).error?.code, 'bad_request');
});

test('events: over plain LAN http the plain ones of providers and system; over a secure transport everything the owner hears', () => {
  const plain = device(false);
  const secure = device(true);
  for (const topic of ['providers', 'runs:ag_ava', 'chats', 'chat:ch_1', 'tasks', 'org', 'system'] as const) assert.ok(maySubscribe(plain, topic), topic);
  assert.ok(!maySubscribe(plain, 'browser:ag_ava') && maySubscribe(secure, 'browser:ag_ava'), "a browser's live frames over a secure transport only");
  assert.ok(mayReceive(plain, 'providers', 'usage.updated') && mayReceive(plain, 'providers', 'models.updated'));
  assert.ok(!mayReceive(plain, 'providers', 'account.upserted') && mayReceive(secure, 'providers', 'account.upserted'), 'B-078: accounts like accounts.*');
  assert.ok(mayReceive(plain, 'runs:ag_ava', 'run.item'));
  for (const event of ['settings.updated', 'theme.updated', 'knowledge.upserted', 'knowledge.removed', 'modes.changed', 'securityTexts.changed', 'work.state'] as const) assert.ok(mayReceive(plain, 'system', event), event);
  for (const kind of ['reply', 'important', 'done', 'info', 'todo', 'blocker', undefined]) assert.ok(mayReceive(plain, 'system', 'notify'), String(kind));
  // B-084 (D6) Settings › Devices on the phone, and what was the owner's alone (phone access): over a secure transport only
  for (const event of ['device.upserted', 'remote.updated', 'relay.updated', 'pwa.updated'] as const) {
    assert.ok(mayReceive(secure, 'system', event), event);
    assert.ok(!mayReceive(plain, 'system', event), `${event}: not over plain LAN http`);
  }
  assert.ok(!mayReceive({ kind: 'peer', deviceId: 'pc_b' }, 'system', 'theme.updated'), 'a linked PC never uses the client surface');
});

test('every phone gets the drafts back; phone access state only over a secure transport', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  await owner.call('ui.saveDraft', { conversationId: f.chat.id, text: 'half a secret plan' });
  const plain = new TestClient(f.server, device(false));
  const secure = new TestClient(f.server, device(true, 'dev_secure'));
  assert.deepEqual((await plain.call<{ drafts: Record<string, string> }>('ui.state')).drafts, { [f.chat.id]: 'half a secret plan' });
  for (const client of [owner, plain, secure]) await client.call('events.subscribe', { topics: ['system', 'tasks'] });
  for (const kind of ['reply', 'todo'] as const) f.bus.emit('notify', { kind, title: `${kind} title`, body: `${kind} body`, conversationId: f.chat.id });
  f.bus.emit('pwa.updated', { enabled: true, urls: ['http://192.168.1.5:47811'], secure: false, devices: [], pushReady: false });
  await settle();
  const kinds = (client: TestClient) => client.events('notify').map((e) => (e.data as { kind: string }).kind);
  assert.deepEqual(kinds(plain), ['reply', 'todo']);
  assert.deepEqual([owner.events('pwa.updated').length, secure.events('pwa.updated').length, plain.events('pwa.updated').length], [1, 1, 0]);
});

test("a notice's `to` splits it: 'pc' reaches the window, 'phone' only the phones (held at the PC, notify/service.ts)", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, device(false));
  for (const client of [owner, phone]) await client.call('events.subscribe', { topics: ['system'] });
  for (const to of ['pc', 'phone', undefined] as const) f.bus.emit('notify', { kind: 'reply', title: String(to), body: '', ...(to ? { to } : {}) });
  await settle();
  const titles = (client: TestClient) => client.events('notify').map((e) => (e.data as { title: string }).title);
  assert.deepEqual(titles(owner), ['pc', 'undefined']);
  assert.deepEqual(titles(phone), ['phone', 'undefined']);
});

test("a notice for one phone alone (`onlyDevice`, their own Moonwalk job there) reaches no other phone and no window", async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const [owner, here, other] = [OWNER, device(true, 'dev_here'), device(true, 'dev_other')].map((scope) => new TestClient(f.server, scope)) as [TestClient, TestClient, TestClient];
  for (const client of [owner, here, other]) await client.call('events.subscribe', { topics: ['system'] });
  f.bus.emit('notify', { kind: 'done', title: 'to it', body: '', to: 'phone', onlyDevice: 'dev_here' });
  f.bus.emit('notify', { kind: 'done', title: 'without to', body: '', onlyDevice: 'dev_here' });
  await settle();
  const titles = (client: TestClient) => client.events('notify').map((e) => (e.data as { title: string }).title);
  assert.deepEqual([titles(owner), titles(here), titles(other)], [[], ['to it', 'without to'], []]);
});

test('a revoked device loses its live connections at once; other devices and the owner stay', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const phone = new TestClient(f.server, device(true, 'dev_phone_a'));
  const other = new TestClient(f.server, device(true, 'dev_phone_b'));
  const owner = new TestClient(f.server, OWNER);
  f.bus.emit('device.upserted', { id: 'dev_phone_a', status: 'online' } as never);
  await settle();
  assert.equal(phone.raw.closed, false, 'a live device keeps its connection');
  f.bus.emit('device.upserted', { id: 'dev_phone_a', status: 'revoked', revokedAt: 1 } as never);
  await settle();
  assert.equal(phone.raw.closed, true);
  assert.equal(other.raw.closed, false);
  f.bus.emit('device.upserted', { id: 'dev_phone_b', status: 'online', revokedAt: 2 } as never); // revokedAt alone also ends it
  await settle();
  assert.equal(other.raw.closed, true);
  assert.ok((await owner.call<{ kind: string }>('session.info')).kind === 'owner', 'owner connections stay');
});
