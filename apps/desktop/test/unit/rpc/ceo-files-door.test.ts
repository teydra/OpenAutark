// Two CEOs of one company, at the door of one PC: the files, the notes and the keys of the other's own chat with an agent.
// A file stands in a list only when a chat of the caller has it too; asked for by its id or its chat's the first CEO sees it
// as the chat itself, and for a later CEO it does not exist. Nobody changes, deletes or stores anything in the other's chat.
// Owns: media.* (rpc/handlers/media.ts, media/repo.ts, media/delete.ts), notes.* (rpc/handlers/notes.ts), the keys taken
// out of a chat (secrets/chat-capture.ts, secrets/text-capture.ts) and what secrets.list says of them, as answers and as the
// media event, through the real server.
// Never: the chat's lines (ceo-chats-door.test.ts), the library itself (media/), or a real keychain.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { withMediaHook } from '../../../src/runtime/media/hook.ts';
import { MediaService } from '../../../src/runtime/media/service.ts';
import { saveNotes } from '../../../src/runtime/notes/store.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import type { MediaUses } from '../../../src/shared/model/media-uses.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import type { SecretInfo } from '../../../src/shared/model/security.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { MemoryLogger } from '../fakes.ts';
import { type At, code, FIRST, OTTO, pc, SECOND } from './ceo-pc.ts';
import { settle, TestClient } from './s1-helpers.ts';

const phone = (at: At) => new TestClient(at.server, { kind: 'device', deviceId: 'dev_phone', secure: true });
const session = (at: At) => new TestClient(at.server, { kind: 'owner', agentId: OTTO });

/** Files, oldest first: one of mine, one in no chat, one their chat had first and mine attaches, one of theirs that mine only names, three of theirs. */
async function files(t: TestContext, user: 1 | 2, users?: UserEntry[]) {
  const at = pc(t, user, users);
  const media = new MediaService({ services: () => at.services, pdfPages: async () => undefined });
  at.services.files = withMediaHook(at.services.files, (file) => media.onFileStored(file), new MemoryLogger());
  at.extras.media = media;
  const put = async (name: string) => {
    at.clock.advance(1000);
    return at.services.files.put(new TextEncoder().encode(`the content of ${name}`), `${name}.txt`, 'text/plain');
  };
  const attach = (conversationId: string, body: string, file: FileRef) => at.chats.send({
    conversationId, authorId: 'human', authorKind: 'human', body, attachments: [{ fileId: file.id, name: file.name, mime: file.mime, size: file.size }],
  });
  const own = await put('own');
  attach(at.mine.id, 'Order', own);
  const free = await put('free');
  const both = await put('both');
  attach(at.theirs.id, 'Payroll both', both);
  attach(at.mine.id, 'Order both', both);
  const named = await put('named');
  attach(at.theirs.id, 'Payroll named', named);
  at.chats.send({ conversationId: at.mine.id, authorId: OTTO, authorKind: 'agent', body: `It is ${named.id} there` });
  const theirs: FileRef[] = [];
  for (const name of ['pay1', 'pay2', 'pay3']) {
    const file = await put(name);
    attach(at.theirs.id, `Payroll ${name}`, file);
    theirs.push(file);
  }
  await media.idle();
  return { at, media, own, free, both, theirs };
}
const KEY = ['sk', 'live_51HxYzAbCdEfGh1234567890abcdef'].join('_'); // put together at run time, as in secrets/text-capture.test.ts
/** A vault without a real keychain. */
function keys(at: At): SecretVault {
  const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') };
  const vault = new SecretVault({ db: at.db, host, clock: at.clock });
  Object.assign(at.services, { secrets: vault });
  return vault;
}
const names = async (client: TestClient, params: object = {}) =>
  (await client.call<MediaInfo[]>('media.list', params)).map((file) => file.name.replace('.txt', '')).sort();

for (const user of [1, 2] as const) {
  const seen = user === 1 ? undefined : 'not_found';
  const changed = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: the Media list leaves out what only the other CEO's chat has, before its limit counts`, async (t) => {
    const { at, both, theirs } = await files(t, user);
    for (const client of [at.window, at.phone]) {
      assert.deepEqual(await names(client), ['both', 'free', 'named', 'own']);
      assert.deepEqual(await names(client, { limit: 2 }), ['both', 'named'], 'the three newer ones do not use it up');
      assert.deepEqual(await names(client, { conversationId: at.mine.id }), ['own']);
      const inTheirs = await client.request('media.list', { conversationId: at.theirs.id });
      assert.deepEqual([(inTheirs.result as MediaInfo[] | undefined)?.length, inTheirs.error?.code], user === 1 ? [5, undefined] : [undefined, 'not_found']);
      assert.deepEqual(await names(client, { fileIds: [theirs[0].id, both.id] }), user === 1 ? ['both', 'pay1'] : ['both']);
      const [shared] = await client.call<MediaInfo[]>('media.list', { fileIds: [both.id] });
      assert.equal(shared.conversationId, user === 1 ? at.theirs.id : undefined, 'a later CEO is not told which chat of the other has it');
    }
    assert.equal((await names(session(at))).length, 7, 'an agent\'s own session lists as before');
  });

  test(`CEO ${user}: a file of the other CEO's chat is neither described nor deleted from here, and its uses name no line of it`, async (t) => {
    const { at, media, own, free, both, theirs } = await files(t, user);
    for (const client of [at.window, phone(at)]) {
      assert.equal(await code(client, 'media.describe', { fileId: theirs[0].id, description: 'x' }), changed);
      assert.equal(await code(client, 'media.describe', { fileId: both.id, description: 'the shared one' }), undefined);
      for (const file of [theirs[0], both]) {
        const messageIds = media.uses(file.id).messages.map((message) => message.id);
        assert.equal(await code(client, 'media.delete', { fileId: file.id, messageIds }), 'forbidden', file.name);
        assert.ok(at.services.files.get(file.id), 'it is still there');
      }
      const uses = await client.call<MediaUses>('media.uses', { fileId: both.id });
      const by = (chat: string) => uses.messages.find((message) => message.conversationId === chat);
      assert.equal(by(at.mine.id)?.preview, 'Order both');
      assert.deepEqual(Object.keys(by(at.theirs.id)!).sort(), ['conversationId', 'id']);
      assert.equal(JSON.stringify(uses).includes('Payroll'), false);
    }
    assert.deepEqual([media.get(theirs[0].id)?.description, media.get(both.id)?.description], [undefined, 'the shared one']);
    const mine = media.uses(own.id).messages.map((message) => message.id);
    assert.equal(await code(at.window, 'media.delete', { fileId: free.id }), undefined);
    assert.equal(await code(phone(at), 'media.delete', { fileId: own.id, messageIds: mine }), undefined);
    assert.deepEqual([free, own].map((file) => at.services.files.get(file.id)), [undefined, undefined]);
  });

  test(`CEO ${user}: a changed file of the other CEO's chat is told only where that chat is open`, async (t) => {
    const { at, media, own, theirs } = await files(t, user);
    const list = new TestClient(at.server, { kind: 'owner', person: true });
    await list.call('events.subscribe', { topics: ['chats', `chat:${at.mine.id}`] });
    await at.window.call('events.subscribe', { topics: ['chats', `chat:${at.mine.id}`, `chat:${at.theirs.id}`] });
    media.describe(own.id, { description: 'mine' }, OTTO);
    media.describe(theirs[0].id, { description: 'theirs' }, OTTO);
    await settle();
    const told = (client: TestClient) => client.events('media.upserted').map((event) => (event.data as MediaInfo).description);
    assert.deepEqual(told(list), ['mine']);
    assert.deepEqual(told(at.window), user === 1 ? ['mine', 'theirs'] : ['mine']);
  });

  test(`CEO ${user}: the notes of the other CEO's chat are read by its id by the first CEO only, and written by neither`, async (t) => {
    const at = pc(t, user);
    for (const chat of [at.mine, at.theirs]) saveNotes(at.services, chat.id, 'as it was', OTTO);
    for (const client of [at.window, at.phone]) {
      for (const method of ['notes.get', 'notes.meta']) {
        assert.deepEqual([await code(client, method, { conversationId: at.mine.id }), await code(client, method, { conversationId: at.theirs.id })], [undefined, seen], method);
      }
      assert.equal(await code(client, 'notes.save', { conversationId: at.theirs.id, text: 'changed' }), changed);
      assert.equal(await code(client, 'notes.save', { conversationId: at.mine.id, text: 'changed' }), undefined);
    }
    const text = async (conversationId: string) => (await session(at).call<{ text: string }>('notes.get', { conversationId })).text;
    assert.deepEqual([await text(at.mine.id), await text(at.theirs.id)], ['changed', 'as it was'], 'an agent\'s own session reads both');
  });

  test(`CEO ${user}: no key is taken out of the other CEO's chat or stored for it`, async (t) => {
    const at = pc(t, user);
    const vault = keys(at);
    const word = (chat: At['mine']) => chat.line.body.split(' ')[1];
    for (const [i, client] of [at.window, phone(at)].entries()) {
      assert.equal(await code(client, 'secrets.fromMessage', { messageId: at.theirs.line.id, value: word(at.theirs) }), changed);
      assert.equal(await code(client, 'secrets.capture', { conversationId: at.theirs.id, value: 'hidden', clientId: `theirs_${i}` }), changed);
      assert.equal(await code(client, 'messages.send', { conversationId: at.theirs.id, body: `Pay with ${KEY}`, clientId: `send_${i}` }), changed);
    }
    assert.deepEqual([vault.list().length, at.chats.message(at.theirs.line.id)?.body], [0, at.theirs.line.body]);
    assert.equal(await code(phone(at), 'secrets.capture', { conversationId: at.mine.id, value: 'hidden', clientId: 'mine_1' }), undefined);
    assert.equal(await code(at.window, 'secrets.fromMessage', { messageId: at.mine.line.id, value: word(at.mine) }), undefined);
    assert.match(at.chats.message(at.mine.line.id)!.body, /^question secret:/);
    assert.equal(vault.list().length, 2);
  });

  test(`CEO ${user}: the key list, which both CEOs see, shows neither the line nor the chat a key came from`, async (t) => {
    const at = pc(t, user);
    keys(at);
    assert.equal(await code(at.window, 'messages.send', { conversationId: at.mine.id, body: `Payroll key: ${KEY} for Anna`, clientId: 'send_1' }), undefined);
    for (const client of [at.window, phone(at)]) {
      const [entry, ...more] = await client.call<SecretInfo[]>('secrets.list');
      assert.deepEqual([entry.label, entry.description, entry.conversationId, more.length], ['Payroll key', undefined, undefined, 0]);
    }
  });
}

test('with one CEO nothing is left out: every file is listed and described, its uses name every line, and all notes are open', async (t) => {
  const { at, both, theirs } = await files(t, 1, [FIRST]);
  assert.equal((await names(at.window)).length, 7);
  assert.deepEqual(await names(at.window, { limit: 2 }), ['pay2', 'pay3']);
  assert.equal(await code(at.window, 'media.describe', { fileId: theirs[0].id, description: 'x' }), undefined);
  const uses = await at.window.call<MediaUses>('media.uses', { fileId: both.id });
  assert.deepEqual(uses.messages.map((message) => message.preview).sort(), ['Order both', 'Payroll both']);
  assert.equal(await code(at.window, 'notes.save', { conversationId: at.theirs.id, text: 'changed' }), undefined);
});

test('the key list says what a key is for when nobody else could be kept from it: with one CEO, also after the second became an employee', async (t) => {
  for (const users of [[FIRST], [FIRST, { ...SECOND, role: 'member' as const }]]) {
    const at = pc(t, 1, users);
    keys(at);
    await at.window.call('messages.send', { conversationId: at.mine.id, body: `Payroll key: ${KEY} for Anna`, clientId: 'send_1' });
    const [entry] = await at.window.call<SecretInfo[]>('secrets.list');
    assert.match(entry.description ?? 'nothing', /^Payroll key: \S+ for Anna$/, `${users.length} in the company`);
    assert.ok(!entry.description!.includes(KEY), 'the words around the key, never the key');
  }
});
