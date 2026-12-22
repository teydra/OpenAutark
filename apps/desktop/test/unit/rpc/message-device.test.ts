// 2.1.173: every line of a person stores the device it was written on, taken from the connection it came in on – typed,
// dictated and photo messages, from the PC's own window, a paired phone and a colleague's device – and the agent reads it as
// the company's own numbers behind the name ("1.6" = user 1 on device 6), looked up when the line is read.
// Owns: these assertions only. The road between PCs: ../devices/sync-message-device.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER as OWNER_USER } from '../devices/sync-net.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from './s1-helpers.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import { steerInput } from '../../../src/runtime/agents/dispatch-steer.ts';
import { plainInitiatorMessage } from '../../../src/runtime/chat/delivery-initiator.ts';
import { viewMessage } from '../../../src/runtime/people/perspective.ts';

const PC_KEY = 'key_dev_self';
const PHONE_KEY = 'key_dev_phone';
const device = (n: number, id: string, kind: DeviceEntry['kind']): DeviceEntry => ({ n, user: 1, kind, name: id, key: `key_${id}`, ref: id, commOnly: false, addedAt: 0 });

/** This PC is device 1, the phone device 6; the chat has one agent. */
function fixture() {
  const f = rpcFixture();
  for (const [id, kind, self] of [['dev_self', 'pc', 1], ['dev_phone', 'phone', 0]] as const) {
    f.db.run('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, id, kind, self ? 'home' : 'client', `fp_${id}`, `key_${id}`, self]);
  }
  const numbers = new FakeNumbers(f.bus, { user: 1, device: 1 });
  numbers.know({ list: 'users', entry: OWNER_USER });
  numbers.know({ list: 'devices', entry: device(1, 'dev_self', 'pc') });
  numbers.know({ list: 'devices', entry: device(6, 'dev_phone', 'phone') });
  (f.services as { numbers: unknown }).numbers = numbers;
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' });
  const send = async (scope: ClientScope, params: Record<string, unknown>) => {
    const sent = await new TestClient(f.server, scope).call<{ id: string }>('messages.send', { conversationId: chat.id, ...params });
    return f.chats.message(sent.id)!;
  };
  return { ...f, numbers, chat, send };
}

const lineOf = (services: RuntimeServices, message: Message) => renderMessages(renderContext(services, 'ag_ava'), [message], { images: false }).lines[0];
/** What stands between the title and the time: the name and its numbers. */
const nameIn = (line: string) => line.slice(1, line.indexOf(']')).split(' · ').at(-2);

test('a typed, a dictated and a photo message store the device of the connection they came in on, and the agent reads its numbers', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const photo = await f.services.files.put(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'), 'screen.png', 'image/png');
  for (const [scope, key, numbers] of [[OWNER, PC_KEY, '1.1'], [PHONE, PHONE_KEY, '1.6']] as const) {
    const typed = await f.send(scope, { body: 'The badge is wrong' });
    const dictated = await f.send(scope, { body: 'The badge is wrong', speech: { source: 'endpoint' } });
    const picture = await f.send(scope, { body: '', attachments: [{ fileId: photo.id }] });
    for (const message of [typed, dictated, picture]) {
      assert.equal(message.meta.device, key);
      const line = lineOf(f.services, message);
      assert.ok(nameIn(line)?.endsWith(` ${numbers}`), line);
    }
    assert.equal(dictated.meta.via, 'voice', 'the voice mark stays what it was');
  }
});

test('the steered line of a running turn shows the numbers too', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const line = await f.send(PHONE, { body: 'Stop, the other page' });
  const steer = steerInput(f.services, 'ag_ava', f.chat.id, line.seq - 1);
  assert.match(JSON.stringify(steer), / 1\.6 · /);
});

test('the device comes from the connection, never from what the page says; a launch token has none', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const claimed = await new TestClient(f.server, PHONE).request('messages.send', { conversationId: f.chat.id, body: 'x', device: PC_KEY, meta: { device: PC_KEY } });
  const stored = f.chats.messages(f.chat.id).filter((message) => message.authorId === 'human');
  assert.ok(claimed.error || stored.at(-1)?.meta.device === PHONE_KEY, 'refused or the phone\'s own key');
  assert.ok(stored.every((message) => message.meta.device !== PC_KEY));
  const service = f.chats.send({ conversationId: f.chat.id, authorId: 'human', authorKind: 'human', body: 'x', meta: { device: PC_KEY }, readOn: 'dev_phone' });
  assert.equal(service.meta.device, PHONE_KEY);
  assert.equal(f.chats.send({ conversationId: f.chat.id, authorId: 'human', authorKind: 'human', body: 'x', meta: { device: PC_KEY } }).meta.device, undefined);
  assert.equal(f.chats.send({ conversationId: f.chat.id, authorId: 'ag_ava', authorKind: 'agent', body: 'x', readOn: 'dev_phone' }).meta.device, undefined, 'an agent\'s line has none');
  const token = await f.send({ kind: 'owner' }, { body: 'from a script' });
  assert.equal(token.meta.device, undefined);
});

test('the first line of a new chat stores the device', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const chat = await new TestClient(f.server, PHONE).call<{ id: string }>('chats.create', { agentIds: ['ag_ava'], firstMessage: 'Hello' });
  assert.equal(f.chats.messages(chat.id).find((message) => message.authorId === 'human')?.meta.device, PHONE_KEY);
});

test('the numbers are looked up when the line is read: a moved one is the new one, a removed device keeps its own, an unknown key leaves the user', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const line = await f.send(PHONE, { body: 'Hi' });
  const phone = f.numbers.deviceList.get(6)!;
  f.numbers.deviceList.delete(6);
  f.numbers.know({ list: 'devices', entry: { ...phone, n: 9 } });
  assert.ok(nameIn(lineOf(f.services, line))?.endsWith(' 1.9'), 'moved');
  f.numbers.know({ list: 'devices', entry: { ...phone, n: 9, removedAt: 5 } });
  assert.ok(nameIn(lineOf(f.services, line))?.endsWith(' 1.9'), 'removed');
  f.numbers.deviceList.delete(9);
  assert.ok(nameIn(lineOf(f.services, line))?.endsWith(' 1'), 'unknown here: the user alone');
});

test('an older line without a device reads as before, also a call line with the name it was stored with', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const line = await f.send(PHONE, { body: 'Hi' });
  const { device: _device, ...rest } = line.meta;
  const old: Message = { ...line, meta: rest };
  const name = nameIn(lineOf(f.services, old));
  assert.equal(nameIn(lineOf(f.services, line)), `${name} 1.6`, 'the numbers are all that is new');
  assert.doesNotMatch(name ?? '', /\d/);
  const call = { id: 'call_1', name: 'Pixel' } as unknown as Message['meta']['call'];
  assert.match(lineOf(f.services, { ...old, meta: { ...rest, call } }), /from Pixel/);
  const now = lineOf(f.services, { ...line, meta: { ...line.meta, call } });
  assert.doesNotMatch(now, /Pixel/);
  assert.match(now, / 1\.6 · /);
});

test('a line with only its device in the meta still opens a chat as a plain first message', async (t) => {
  const f = fixture();
  t.after(() => f.cleanup());
  const base = await f.send(PHONE, { body: 'Hi' });
  const line: Message = { ...base, authorId: 'per_lena000001', meta: { device: PHONE_KEY } };
  assert.equal(plainInitiatorMessage(line, 'per_lena000001'), true);
  assert.equal(plainInitiatorMessage({ ...line, meta: { device: PHONE_KEY, via: 'voice' } }, 'per_lena000001'), false);
});

test('a colleague\'s line stores their own device; nobody else is shown it, they are', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const ben = await r.join('Ben Vogt');
  r.db.run('INSERT OR IGNORE INTO devices (id, name, kind, role, fingerprint) VALUES (?, ?, ?, ?, ?)', [anna.scope.deviceId, 'Anna Pixel', 'phone', 'client', 'fp_anna']);
  r.db.run('UPDATE devices SET public_key = ? WHERE id = ?', ['key_anna', anna.scope.deviceId]);
  const room = r.chats.create({ title: 'Launch', agentIds: ['ag_research'], people: [anna.person.id, ben.person.id], createdBy: 'human' });
  const sent = await anna.client.call<Message>('messages.send', { conversationId: room.id, body: 'On my way' });
  const stored = r.chats.message(sent.id)!;
  assert.equal(stored.meta.device, 'key_anna');
  assert.equal(viewMessage(anna.person.id, stored).meta.device, 'key_anna');
  assert.equal(viewMessage(ben.person.id, stored).meta.device, undefined);
  const seen = await ben.client.call<unknown>('messages.list', { conversationId: room.id });
  assert.ok(JSON.stringify(seen).includes('On my way'));
  assert.ok(!JSON.stringify(seen).includes('key_anna'), 'not on the wire either');
});
