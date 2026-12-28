// A number may be reused while a send is waiting. The runtime checks the expected chat before a write,
// including a draft clear, a retry of an existing line and a pasted key waiting for encryption.
// Owns: these RPC checks with a test company and a fake vault host. Never: real keys, devices or hosts.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { newId } from '../../../src/shared/ids.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { noteDriven, resetDriven } from '../../../src/runtime/chat/driven-input.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { TestClient } from './s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';

const waiting = { code: 'unavailable' };

function setup(t: TestContext) {
  const r = peopleRig({ modules: [calls] });
  t.after(r.cleanup);
  const chat = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human' });
  const chatRef = r.chats.summary(chat.id).chatRef;
  assert.ok(chatRef);
  const target = { conversationId: chat.id, chatRef };
  const replace = () => r.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['replacement', chat.id]);
  return { ...r, target, replace };
}

test('a reconnect cannot start a call in the new holder of the number', async (t) => {
  const { owner, target, replace } = setup(t);
  replace();
  for (const method of ['calls.start', 'calls.realtimeOpen'] as const) {
    await assert.rejects(owner.call(method, target), waiting);
  }
});

test('a stale page cannot read or mark lines of the replacement or import a native file for it', async (t) => {
  const { owner, target, replace } = setup(t);
  await owner.call('messages.list', target);
  replace();
  await assert.rejects(owner.call('messages.list', target), waiting);
  await assert.rejects(owner.call('chats.markRead', { id: target.conversationId, chatRef: target.chatRef, seq: 1 }), waiting);
  await assert.rejects(owner.call('files.uploadPath', { ...target, path: 'not-an-absolute-path' }), waiting);
});

test('a stale draft write or clear leaves the current draft and its preview alone', async (t) => {
  const { owner, chats, target, replace } = setup(t);
  const save = (chatRef: unknown, text: string) => owner.call('ui.saveDraft', { ...target, chatRef, text });
  await save(target.chatRef, 'pending');
  assert.equal(chats.summary(target.conversationId).draft, 'pending');
  for (const wrong of ['', null, 2, 'other']) {
    const refused = typeof wrong === 'string' ? waiting : { code: 'bad_request' };
    await assert.rejects(save(wrong, 'wrong'), refused);
    await assert.rejects(save(wrong, ''), refused);
  }
  await assert.rejects(owner.call('ui.saveDraft', { conversationId: target.conversationId, text: '' }), waiting);
  assert.equal(chats.draft(target.conversationId)?.text, 'pending');
  replace();
  assert.equal(chats.draft(target.conversationId), undefined);
  assert.equal(chats.summary(target.conversationId).draft, undefined);
  const state = await owner.call<{ drafts: Record<string, string> }>('ui.state');
  assert.equal(state.drafts[target.conversationId], undefined);
  await assert.rejects(save(target.chatRef, 'stale'), waiting);
});

test('a bound retry acknowledges only a final line of this author and this chat identity', async (t) => {
  const { owner, chats, target, db, replace } = setup(t);
  const input = { ...target, body: 'Hello', clientId: newId('msg') };
  const send = () => owner.call<Message>('messages.send', input);
  const message = await send();
  assert.equal(message.id, input.clientId);
  assert.equal(message.meta.chatRef, target.chatRef);
  assert.deepEqual(await send(), message);
  assert.equal(chats.summary(target.conversationId).lastSeq, message.seq);
  db.run("UPDATE messages SET state = 'failed' WHERE id = ?", [message.id]);
  await assert.rejects(send(), waiting);
  db.run("UPDATE messages SET state = 'final' WHERE id = ?", [message.id]);
  replace();
  await assert.rejects(send(), waiting);
  await assert.rejects(owner.call('messages.send', { ...input, chatRef: 'replacement' }), waiting);
  const legacy = { conversationId: target.conversationId, body: 'Older client', clientId: newId('msg') };
  const unbound = await owner.call<Message>('messages.send', legacy);
  assert.equal(unbound.meta.chatRef, undefined);
  await assert.rejects(owner.call('messages.send', { ...legacy, chatRef: 'replacement' }), waiting);
});

test('the member variant accepts a bound send, keeps wake attribution and never returns another author’s retry', async (t) => {
  const { join, owner, wakes, chats, target } = setup(t);
  const member = await join('Anna');
  const direct = await member.client.call<ConversationSummary>('chats.direct', { memberId: 'ag_research' });
  assert.ok(direct.chatRef);
  const input = { conversationId: direct.id, chatRef: direct.chatRef, body: 'Check the notes', clientId: newId('msg') };
  const send = (params: unknown) => member.client.call<Message>('messages.send', params);
  await assert.rejects(send({ ...input, chatRef: 'wrong' }), waiting);
  await assert.rejects(send({ ...input, ...target }), { code: 'not_found' });
  await assert.rejects(send({ ...input, extra: true }), { code: 'bad_request' });
  const evidence: Array<string | undefined> = [];
  const wake = wakes.wake.bind(wakes);
  wakes.wake = (...args) => { evidence.push(args[1]?.memberId); return wake(...args); };
  const message = await send(input);
  assert.equal(message.meta.chatRef, direct.chatRef);
  assert.equal(message.authorId, 'human');
  assert.equal(chats.message(message.id)?.authorId, member.person.id);
  assert.equal((await send(input)).id, message.id);
  assert.deepEqual(evidence, [member.person.id]);
  await assert.rejects(owner.call('messages.send', input), waiting);
});

test('a paired member phone finds only its own chats and sends as that member', async (t) => {
  const { join, server, target, chats } = setup(t);
  const member = await join('Anna');
  const phone = new TestClient(server, { kind: 'person', deviceId: member.scope.deviceId, secure: true, personId: member.person.id });
  const direct = await phone.call<ConversationSummary>('chats.direct', { memberId: 'ag_research' });
  assert.ok(direct.chatRef);
  const lookup = (chatRef: string) => phone.call<ConversationSummary[]>('chats.list', { chatRef });
  assert.deepEqual(await lookup(target.chatRef), []);
  assert.deepEqual(await lookup(direct.chatRef), [await phone.call('chats.get', { id: direct.id })]);
  assert.deepEqual(await member.client.call('chats.list', { chatRef: direct.chatRef }), []);
  const input = { conversationId: direct.id, chatRef: direct.chatRef, body: 'From the bubble', via: 'phone', ultra: true, clientId: newId('msg') };
  const send = (params: unknown) => phone.call<Message>('messages.send', params);
  await assert.rejects(send({ ...input, conversationId: '9.9.999' }), waiting);
  await assert.rejects(send({ ...input, chatRef: 'wrong' }), waiting);
  await assert.rejects(send({ ...input, ...target }), { code: 'not_found' });
  await assert.rejects(send({ ...input, via: 'other' }), { code: 'bad_request' });
  await assert.rejects(member.client.call('messages.send', input), { code: 'bad_request' });
  const sent = await send(input);
  const saved = chats.message(sent.id);
  assert.equal(saved?.authorId, member.person.id);
  assert.equal(saved?.meta.chatRef, direct.chatRef);
  assert.equal(saved?.meta.via, 'phone');
  assert.equal(saved?.meta.ultra, true);
  assert.equal((await send(input)).id, sent.id);
});

test('a refused replay cannot capture keys, even after the typing has expired', async (t) => {
  const { services, db, clock, target, owner, chats } = setup(t);
  let encrypted = 0;
  const vault = new SecretVault({ db, clock, host: {
    encrypt: async () => { encrypted++; return new Uint8Array([0]); }, decrypt: async () => '',
  } });
  services.secrets = vault;
  const input = { ...target, clientId: newId('msg'), body: 'Bearer ' + 'sample123'.repeat(4) };
  t.after(resetDriven);
  noteDriven('computer.type', {}, 'ag_typist', Date.now());
  await assert.rejects(owner.call('messages.send', input), /agent.*screen/i);
  resetDriven();
  await assert.rejects(owner.call('messages.send', input), /agent.*screen/i);
  assert.equal(encrypted, 0);
  assert.deepEqual(vault.list(), []);
  assert.equal(chats.message(input.clientId), undefined);
});

test('a chat change during encryption prevents the vault insert and the send', async (t) => {
  const { services, db, clock, target, owner, replace, chats } = setup(t);
  let encrypted = 0;
  const vault = new SecretVault({ db, clock, host: {
    encrypt: async () => { encrypted++; replace(); return new Uint8Array([0]); },
    decrypt: async () => '',
  } });
  services.secrets = vault;
  const input = { ...target, clientId: newId('msg'), body: 'Bearer ' + 'sample123'.repeat(4) };
  await assert.rejects(owner.call('messages.send', { ...input, chatRef: 'wrong' }), waiting);
  assert.equal(encrypted, 0);
  await assert.rejects(owner.call('messages.send', input), waiting);
  assert.equal(encrypted, 1);
  assert.deepEqual(vault.list(), []);
  assert.equal(chats.message(input.clientId), undefined);
});

test('a move after saving the key is checked again before sending the line', async (t) => {
  const { services, db, clock, target, owner, replace, chats } = setup(t);
  const vault = new SecretVault({ db, clock, host: {
    encrypt: async () => new Uint8Array([0]), decrypt: async () => '',
  } });
  const save = vault.save.bind(vault);
  vault.save = async (...args) => {
    const stored = await save(...args);
    replace();
    return stored;
  };
  services.secrets = vault;
  const input = { ...target, clientId: newId('msg'), body: 'Bearer ' + 'sample123'.repeat(4) };
  await assert.rejects(owner.call('messages.send', input), waiting);
  assert.equal(vault.list().length, 1, 'saved under the original chat before it moved');
  assert.equal(chats.message(input.clientId), undefined);
});
