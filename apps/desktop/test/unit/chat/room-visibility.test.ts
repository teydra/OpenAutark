// Sharing the same room: recheck the person, the review and the absence of private material at commit.
// Owns: real RPC, database and call-row assertions on an isolated company. Never: real devices, calls or services.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Conversation } from '../../../src/shared/model/chat.ts';
import { AUDIENCE_CHANGED, type RoomVisibilityPreview } from '../../../src/shared/model/room-visibility.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as registerCalls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { keepEveryoneIn } from '../../../src/runtime/chat/everyone.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { registerRoomVisibility } from '../../../src/runtime/rpc/handlers/chats-room-visibility.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TestClient } from '../rpc/s1-helpers.ts';

const method = 'chats.roomVisibility';
const setup = () => peopleRig({ modules: [registerRoomVisibility] });
async function create(client: TestClient, people: string[] = []) {
  const { id, chatRef } = await client.call<Conversation>('chats.create', { title: 'Standup', access: 'restricted', people });
  assert.ok(chatRef);
  const review = { id, chatRef, action: 'review' };
  const publish = (revision: string) => client.call(method, { id, chatRef, action: 'company', revision });
  return { id, chatRef, review, publish, check: () => client.call<RoomVisibilityPreview>(method, review) };
}

test('only the creator confirms, entry is reviewed, and linked views get the new audience on the same chat', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const s = r.services as RuntimeServices;
  const stop = keepEveryoneIn(s);
  t.after(stop);
  const invited = await r.join('Sam');
  const outside = await r.join('Jo');
  const tablet = r.device(outside.person.id, 'Tablet').client;
  const { id, chatRef, review, publish, check } = await create(r.owner, [invited.person.id]);
  const agent = new TestClient(r.server, { kind: 'owner', agentId: 'ag_manager' });
  await assert.rejects(invited.client.call(method, review));
  await assert.rejects(outside.client.call('chats.get', { id }));
  await assert.rejects(agent.call(method, review));
  await assert.rejects(r.owner.call(method, { ...review, chatRef: 'wrong' }));
  await assert.rejects(r.owner.call(method, { ...review, action: 'company' }));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { room: true } }));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { roomPublished: 'not-a-review' } }));
  const first = await check();
  assert.equal(first.entry, 'open');
  assert.equal(s.chats.get(id)?.settings.roomEntry, 'ask', 'review does not open the private meeting');
  await r.owner.call('chats.update', { id, settings: { roomEntry: 'open' } });
  await assert.rejects(publish(first.revision));
  assert.equal(s.chats.get(id)?.settings.meeting, 'restricted');
  const now = await check();
  assert.equal(now.entry, 'open');
  await assert.rejects(invited.client.call(method, { ...review, action: 'company', revision: now.revision }));
  assert.deepEqual(await publish(now.revision), { state: 'company' });
  const shared = s.chats.get(id)!;
  assert.equal(shared.chatRef, chatRef);
  assert.equal(shared.settings.meeting, undefined);
  assert.equal(shared.settings.roomMatching, undefined, 'nobody decided: on, like in every company meeting');
  assert.equal(shared.settings.roomEntry, 'open');
  const { roomPublished } = shared.settings;
  assert.ok(roomPublished);
  for (const client of [invited.client, outside.client, tablet]) {
    const view = await client.call<Conversation>('chats.get', { id });
    assert.equal(view.settings.room, true);
    assert.equal(view.settings.roomPublished, roomPublished);
  }
  await assert.rejects(publish(now.revision));
  await assert.rejects(r.owner.call('chats.update', { id, settings: { roomPublished: null } }));
  for (const [client, clientId] of [[r.owner, 'queued-owner'], [invited.client, 'queued-person']] as const) {
    const held = { conversationId: id, chatRef, body: 'private draft', clientId };
    await assert.rejects(client.call('messages.send', held), { message: AUDIENCE_CHANGED });
    await assert.rejects(client.call('messages.send', { conversationId: id, body: 'old view' }), { message: AUDIENCE_CHANGED });
    await assert.rejects(client.call('messages.send', { ...held, roomPublished: 'wrong' }), { message: AUDIENCE_CHANGED });
  }
  const lines = s.chats.messages(id);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].authorKind, 'system');
  assert.match(lines[0].body, /whole company/);
  for (const [client, clientId] of [[r.owner, 'new-owner'], [invited.client, 'new-person']] as const) {
    await client.call('messages.send', { conversationId: id, chatRef, clientId, roomPublished, body: 'company update' });
  }
  assert.equal(s.chats.messages(id).length, 3);
});

test('a person can share their own empty meeting with the reviewed company entry', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const sam = await r.join('Sam');
  const room = await create(sam.client);
  const before = await room.check();
  assert.equal(before.entry, 'open');
  await room.publish(before.revision);
  const saved = r.chats.get(room.id)!.settings;
  assert.equal(saved.roomEntry, 'open');
  assert.equal(saved.automaticEntry, undefined);
});

test('a default changed between review and move requires another review, including when it opens entry', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const room = await create(r.owner);
  await r.owner.call('settings.update', { calls: { roomDefaults: { company: 'ask' } } });
  const first = await room.check();
  assert.equal(first.entry, 'ask');
  await r.owner.call('settings.update', { calls: { roomDefaults: { company: 'open' } } });
  await assert.rejects(room.publish(first.revision), { code: 'conflict' });
  assert.equal(r.chats.get(room.id)?.settings.meeting, 'restricted');
  const current = await room.check();
  assert.equal(current.entry, 'open');
  await room.publish(current.revision);
  assert.equal(r.chats.get(room.id)?.settings.roomEntry, 'open');
  assert.match(r.chats.messages(room.id)[0].body, /join directly/);
});

test('choosing Ask even when it matches the default survives a move; the internal mark is not a setting', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const room = await create(r.owner);
  assert.equal(r.chats.get(room.id)?.settings.automaticEntry, 'ask');
  await r.owner.call('chats.update', { id: room.id, settings: { roomEntry: 'ask' } });
  assert.equal(r.chats.get(room.id)?.settings.automaticEntry, undefined);
  await assert.rejects(r.owner.call('chats.update', { id: room.id, settings: { automaticEntry: 'ask' } }));
  const choice = await room.check();
  assert.equal(choice.entry, 'ask');
  await room.publish(choice.revision);
  assert.equal(r.chats.get(room.id)?.settings.roomEntry, 'ask');
  assert.match(r.chats.messages(room.id)[0].body, /requires approval/);
});

test('older private meetings: keep a saved choice, including edits that left a stale mark; missing means use the company default', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const repo = new ConversationRepo((r.services as RuntimeServices).db);
  for (const [saved, expected] of [[{}, 'open'], [{ roomEntry: 'ask' }, 'ask'], [{ roomEntry: 'ask', automaticEntry: 'open' }, 'ask']] as const) {
    const room = await create(r.owner);
    const chat = r.chats.get(room.id)!;
    delete chat.settings.roomEntry;
    delete chat.settings.automaticEntry;
    repo.update({ ...chat, settings: { ...chat.settings, ...saved } });
    const preview = await room.check();
    assert.equal(preview.entry, expected);
    await room.publish(preview.revision);
    assert.equal(r.chats.get(room.id)?.settings.roomEntry, expected);
    assert.equal(r.chats.get(room.id)?.settings.automaticEntry, undefined);
  }
});

test('a failed notice rolls the audience change back before any member sees it', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const s = r.services as RuntimeServices;
  const stop = keepEveryoneIn(s);
  t.after(stop);
  const jo = await r.join('Jo');
  const c = await create(r.owner);
  const { revision } = await c.check();
  s.db.run('CREATE TEMP TRIGGER no_notice BEFORE INSERT ON messages BEGIN SELECT RAISE(IGNORE); END');
  await assert.rejects(c.publish(revision));
  assert.equal(s.chats.get(c.id)?.settings.meeting, 'restricted');
  assert.equal(s.chats.get(c.id)?.lastSeq, 0);
  assert.equal(s.chats.messages(c.id).length, 0);
  await assert.rejects(jo.client.call('chats.get', { id: c.id }));
});

test('a private start delayed past sharing is refused; a fresh call and its spoken lines use the new audience', async t => {
  const r = peopleRig({ modules: [registerCalls] });
  const s = r.services as RuntimeServices;
  const { log, realtime } = createCalls(s);
  t.after(() => { stopCalls(s); r.cleanup(); });
  const open = t.mock.method(realtime, 'open', async () => ({ sessionId: 'test', model: 'test', agentId: 'ag_manager' }));
  const c = await create(r.owner);
  const held = { conversationId: c.id, chatRef: c.chatRef };
  const changed = { code: 'conflict', message: AUDIENCE_CHANGED };
  await c.publish((await c.check()).revision);
  for (const method of ['calls.start', 'calls.realtimeOpen']) {
    await assert.rejects(r.owner.call(method, held), changed);
    await assert.rejects(r.owner.call(method, { conversationId: c.id }), changed);
    await assert.rejects(r.owner.call(method, { ...held, roomPublished: 'other' }), changed);
  }
  assert.equal(open.mock.callCount(), 0);
  assert.equal(s.chats.messages(c.id).length, 1); // only the notice
  const roomPublished = s.chats.get(c.id)!.settings.roomPublished;
  assert.ok(roomPublished);
  const fresh = { ...held, roomPublished };
  const { callId } = await r.owner.call<{ callId: string }>('calls.start', fresh);
  assert.ok(log.live(c.id, callId, 'pc'));
  await assert.rejects(r.owner.call('calls.start', { ...held, callId }), changed);
  await r.owner.call('calls.realtimeOpen', { ...fresh, callId });
  assert.equal(open.mock.callCount(), 1);
  const line = { ...held, body: 'spoken', speech: { source: 'endpoint', live: true, call: callId } };
  await assert.rejects(r.owner.call('messages.send', line), changed);
  await assert.rejects(r.owner.call('messages.send', { ...line, roomPublished: 'other' }), changed);
  await r.owner.call('messages.send', { ...line, roomPublished });
  assert.equal(s.chats.messages(c.id).filter(m => m.body === line.body).length, 1);
  await r.owner.call('calls.end', { callId });
});

test('a pending answer rechecks the audience after waiting for voice, before attaching', async t => {
  const r = setup();
  const s = r.services as RuntimeServices;
  createCalls(s);
  t.after(() => { stopCalls(s); r.cleanup(); });
  const { id, chatRef, check } = await create(r.owner);
  const { revision } = await check();
  // Invoke the two handlers in one turn: an old ring id has no row to block publication.
  // The answer has passed its initial checks but is suspended at voiceReached.
  const table = new HandlerTable();
  registerCalls(table);
  const ctx: HandlerContext = { services: s, scope: OWNER, extras: r.extras, topics: new Set(), signal: new AbortController().signal };
  const pending = table.get('calls.start')!.handler({ conversationId: id, chatRef, callId: 'old_ring' }, ctx);
  table.get(method)!.handler({ id, chatRef, action: 'company', revision }, ctx);
  assert.ok(s.chats.get(id)?.settings.roomPublished);
  await assert.rejects(Promise.resolve(pending), { code: 'conflict', message: AUDIENCE_CHANGED });
});

test('a call during review blocks publication both while running and after hang-up', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const s = r.services as RuntimeServices;
  const c = await create(r.owner);
  const { revision } = await c.check();
  const log = new CallLog(() => s);
  try {
    const call = log.start(c.id, { key: 'pc', name: 'Office' });
    await assert.rejects(c.publish(revision));
    log.hangUp(call, 'pc');
    await assert.rejects(c.check());
    assert.equal(s.chats.get(c.id)?.settings.meeting, 'restricted');
    assert.ok(s.chats.messages(c.id).some(line => line.meta.call?.id === call));
  } finally { log.stop(); }
});

test('messages, saved drafts, uploads and a possible offline replica keep the meeting private; nothing is removed', async t => {
  const r = setup();
  t.after(() => r.cleanup());
  const s = r.services as RuntimeServices;
  const jo = await r.join('Jo');
  for (const kind of ['message', 'draft', 'upload', 'pc']) {
    const { id, check, publish } = await create(r.owner);
    const { revision } = await check();
    if (kind === 'message') await r.owner.call('messages.send', { conversationId: id, body: 'first private line' });
    if (kind === 'draft') s.db.run("INSERT INTO drafts(conversation_id, text, updated_at) VALUES (?, 'draft', 1)", [id]);
    if (kind === 'upload') s.db.run("INSERT INTO person_uploads(file_id, person_id, conversation_id, name, size, created_at) VALUES ('f', ?, ?, 'note', 3, 1)", [jo.person.id, id]);
    if (kind === 'pc') s.db.run("INSERT INTO devices(id, name, kind, role, fingerprint) VALUES ('other_pc', 'Other PC', 'pc', 'home', 'other')");
    await assert.rejects(publish(revision));
    await assert.rejects(check());
    await assert.rejects(jo.client.call('chats.get', { id }));
    assert.equal(s.chats.get(id)?.settings.meeting, 'restricted');
    if (kind === 'message') assert.equal(s.chats.messages(id)[0].body, 'first private line');
    if (kind === 'draft') assert.ok(s.db.get("SELECT 1 FROM drafts WHERE conversation_id = ? AND text = 'draft'", [id]));
    if (kind === 'upload') assert.ok(s.db.get("SELECT 1 FROM person_uploads WHERE conversation_id = ? AND file_id = 'f'", [id]));
  }
});
