// A chat's lines between devices of a company that no link joins (rendezvous/text-chats.ts): what a person wrote is on the other PC
// and goes to the phone, a phone's line is written by the PC as over its link, and nothing of it counts twice once the link is back.
// Owns: these assertions. Never: the way over the relays itself (texts.test.ts): here a word is handed from one box to the other.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { TextChats } from '../../../src/runtime/devices/rendezvous/text-chats.ts';
import { kvTexts } from '../../../src/runtime/devices/rendezvous/text-store.ts';
import { Texts, type Msg } from '../../../src/runtime/devices/rendezvous/texts.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { fakeExtras } from '../rpc/s1-helpers.ts';
import { AGENT, company, open, say, settled } from './ceo-net.ts';
import { silentLog } from './fakes.ts';
import { link, record, relink, type Net, type Pc } from './sync-net.ts';

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Box { pc: Pc; texts: Texts; chats: TextChats; scopes: Map<string, ClientScope>; held: Set<string>; linked: Set<string> }
function box(t: TestContext, net: Net, pc: Pc): Box {
  const texts = new Texts({ store: kvTexts(pc.h.db, pc.h.clock), seconds: () => Math.floor(pc.h.clock.now() / 1000), log: silentLog });
  const server = new RpcServer({ services: () => pc.h.services, extras: fakeExtras });
  const scopes = new Map<string, ClientScope>(), held = new Set<string>(), linked = new Set<string>();
  const chats = new TextChats({
    s: pc.h.services, texts, sync: () => pc.sync.core, rpc: server, scope: (id) => scopes.get(id), held: (id) => held.has(id),
    devices: () => pc.repo.list().filter((one) => !one.self).map((one) => ({ id: one.id, key: one.publicKey! })),
    online: (id) => linked.has(id) || pc.h.services.devices.online(id),
  });
  t.after(() => { chats.stop(); server.close(); });
  return { pc, texts, chats, scopes, held, linked };
}
/** What waits at `from` for `to` goes over, the oldest first; what is not kept stays. */
async function carry(from: Box, to: Box): Promise<number> {
  let went = 0;
  for (;;) {
    const [due] = from.texts.due(`key_${to.pc.id}`);
    if (!due || due.word.w !== 'text') return went;
    try { await to.texts.take(`key_${from.pc.id}`, JSON.parse(JSON.stringify(due.word)) as typeof due.word); } catch { return went; }
    due.told();
    went++;
  }
}
/** What waits for a phone, taken by it. */
function taken(from: Box, phone: string): Msg[] {
  const got: Msg[] = [];
  for (let [due] = from.texts.due(`key_${phone}`); due?.word.w === 'text'; [due] = from.texts.due(`key_${phone}`)) { got.push(due.word.msg as Msg); due.told(); }
  return got;
}
const bodies = (pc: Pc, chat: string): string[] => pc.h.db.all<{ body: string }>('SELECT body FROM messages WHERE conversation_id = ? ORDER BY created_at, seq', [chat]).map((one) => one.body);
const lines = (msgs: Msg[]): string[] => msgs.flatMap((msg) => (msg.rows as unknown as Array<{ k: string; s: { body?: string } }>).filter((one) => one.k === 'messages').map((one) => one.s.body!));

/** A phone of `user`, known to `pc`, with this scope there. */
function phoneAt(net: Net, at: Box, id: string, user: number, scope?: ClientScope): string {
  const entry: DeviceEntry = { n: net.devices.size + 1, user, kind: 'phone', name: id, key: `key_${id}`, commOnly: false, addedAt: 0 };
  net.devices.set(id, entry);
  at.pc.numbers.know({ list: 'devices', entry });
  at.pc.repo.upsert(record(id, { kind: 'phone', role: 'client' }));
  if (scope) at.scopes.set(id, scope);
  return id;
}

test('two PCs without a link: a new chat and its lines are there once and in order, and the link changes nothing', async (t) => {
  const { net, make } = company(t);
  const [one, two] = [make('dev_one', 1), make('dev_two', 1)];
  link(one, two);
  await settled();
  const [here, there] = [box(t, net, one), box(t, net, two)];
  net.part(one, two);
  const chat = open(one);
  for (let n = 1; n <= 12; n++) say(one, chat, `line ${n}`);
  await wait(500);
  assert.equal(await carry(here, there), 12);
  const all = Array.from({ length: 12 }, (_, at) => `line ${at + 1}`);
  assert.deepEqual(bodies(two, chat), all);
  await wait(500);
  assert.deepEqual(there.texts.waiting('key_dev_one'), [], 'what came from there does not go back');

  say(one, chat, 'line 13');
  await wait(500);
  assert.equal(here.texts.waiting('key_dev_two').length, 1);
  net.together(one, two);
  relink(net);
  here.chats.linked('dev_two');
  await settled();
  assert.deepEqual(here.texts.waiting('key_dev_two'), [], 'the link brings it');
  assert.deepEqual(bodies(two, chat), [...all, 'line 13']);
});

test('a removed PC, and one whose person changed, write nothing', async (t) => {
  const { net, make } = company(t);
  const [one, two] = [make('dev_one', 1), make('dev_two', 1)];
  link(one, two);
  await settled();
  const [here, there] = [box(t, net, one), box(t, net, two)];
  net.part(one, two);
  const chat = open(one);
  say(one, chat, 'before');
  await wait(500);
  two.numbers.know({ list: 'devices', entry: { ...one.device, removedAt: 5 } });
  assert.equal(await carry(here, there), 1, 'it is not offered again');
  assert.deepEqual(bodies(two, chat), []);
});

test('a phone without a link: its line is written once, its row comes back, and people\'s lines go to it', async (t) => {
  const { net, make } = company(t);
  const pc = make('dev_one', 1), at = box(t, net, pc);
  const phone = phoneAt(net, at, 'dev_phone', 1, { kind: 'device', deviceId: 'dev_phone', secure: true });
  const chat = open(pc);
  say(pc, chat, 'from the PC');
  await wait(500);
  const first = taken(at, phone);
  assert.deepEqual(lines(first), ['from the PC']);
  const chatRef = pc.h.db.get<{ ref: string }>('SELECT chat_ref AS ref FROM conversations WHERE id = ?', [chat])!.ref;
  const text: Msg = { kind: 'send', params: { conversationId: chat, chatRef, body: 'from the phone', clientId: 'msg_fromthephone1' } };
  for (let twice = 0; twice < 2; twice++) await at.texts.take(`key_${phone}`, { w: 'text', msg: text });
  await wait(500);
  assert.deepEqual(bodies(pc, chat), ['from the PC', 'from the phone']);
  const back = taken(at, phone);
  assert.deepEqual([...new Set(lines(back))], ['from the phone']);
  assert.equal((back[0]!.rows as unknown as Array<{ k: string; id: string }>).find((one) => one.k === 'messages')!.id, 'msg_fromthephone1');

  const other = phoneAt(net, at, 'dev_other', 1, { kind: 'device', deviceId: 'dev_other', secure: true });
  say(pc, chat, 'the answer', AGENT);
  await wait(500);
  assert.deepEqual([lines(taken(at, phone)), taken(at, other)], [['the answer'], []], 'an answer goes to the phone that asked this way');

  at.linked.add(phone);
  say(pc, chat, 'over the link');
  await wait(500);
  assert.deepEqual(at.texts.waiting(`key_${phone}`), []);
});

test('a phone that was let go, one that waits, a wrong chat, and a file', async (t) => {
  const { net, make } = company(t);
  const pc = make('dev_one', 1), at = box(t, net, pc);
  const phone = phoneAt(net, at, 'dev_phone', 1);
  const chat = open(pc);
  const chatRef = pc.h.db.get<{ ref: string }>('SELECT chat_ref AS ref FROM conversations WHERE id = ?', [chat])!.ref;
  const text = (more: Record<string, string | string[]>): Msg => ({ kind: 'send', params: { conversationId: chat, chatRef, body: 'hello', clientId: 'msg_x1', ...more } });
  const comes = (msg: Msg): Promise<void> => at.texts.take(`key_${phone}`, { w: 'text', msg });
  await comes(text({}));
  assert.deepEqual(bodies(pc, chat), [], 'removed: it does not count, and is not offered again');
  at.held.add(phone);
  await assert.rejects(comes(text({})), 'held: it comes again');
  at.held.clear();
  at.scopes.set(phone, { kind: 'device', deviceId: phone, secure: true });
  await comes(text({ attachments: ['f'] }));
  await wait(400);
  assert.deepEqual(at.texts.waiting(`key_${phone}`), []);
  await comes(text({ chatRef: 'another-chat' }));
  await comes(text({ clientId: 'msg_x2', replyTo: 'msg_notthere1', body: '' }));
  assert.deepEqual(taken(at, phone).map((no) => [no.kind, no.id, no.code]), [['no', 'msg_x1', 'unavailable'], ['no', 'msg_x2', 'bad_request']]);
  assert.deepEqual(bodies(pc, chat), []);
  await comes(text({ clientId: 'msg_x3', conversationId: 'ch_oldnumber1' }));
  assert.deepEqual(bodies(pc, chat), ['hello'], 'the chat has another number by now');
});

test('dictated words are written, a recording waits for the link', async (t) => {
  const { net, make } = company(t);
  const pc = make('dev_one', 1), at = box(t, net, pc);
  const phone = phoneAt(net, at, 'dev_phone', 1, { kind: 'device', deviceId: 'dev_phone', secure: true });
  const chat = open(pc);
  const chatRef = pc.h.db.get<{ ref: string }>('SELECT chat_ref AS ref FROM conversations WHERE id = ?', [chat])!.ref;
  const said = (clientId: string, body: string, speech: Record<string, string>): Promise<void> =>
    at.texts.take(`key_${phone}`, { w: 'text', msg: { kind: 'send', params: { conversationId: chat, chatRef, body, clientId, speech } } });
  await said('msg_dictated1', 'dictated', { source: 'endpoint' });
  await said('msg_recorded1', 'recorded', { source: 'endpoint', recording: 'f'.repeat(64) });
  assert.deepEqual(bodies(pc, chat), ['dictated']);
});

test('the notice of a line goes to the phone that got it this way, and is dropped once the chat is read', async (t) => {
  const { net, make } = company(t);
  const pc = make('dev_one', 1), at = box(t, net, pc);
  const phone = phoneAt(net, at, 'dev_phone', 1, { kind: 'device', deviceId: 'dev_phone', secure: true });
  const chat = open(pc);
  const tell = (more: Record<string, unknown> = {}): void => pc.h.bus.emit('notify', { conversationId: chat, title: 'Anna', body: 'hello', ...more } as never);
  const notes = (): string[] => at.texts.waiting(`key_${phone}`).filter((id) => id.startsWith('note|'));
  tell();
  await wait(1200);
  assert.deepEqual(notes(), [], 'no line of this chat went to it');
  say(pc, chat, 'hello');
  await wait(500);
  tell();
  tell({ to: 'pc' });
  tell({ notDevice: phone });
  tell({ onlyDevice: 'dev_another' });
  await wait(1200);
  assert.equal(notes().length, 1);
  tell({ clear: true });
  assert.deepEqual(notes(), []);
  pc.h.clock.advance(1000);
  tell();
  await wait(1200);
  pc.h.clock.advance(59 * 60_000);
  const [note] = taken(at, phone).filter((msg) => msg.kind === 'note');
  assert.equal((note!.data as { title: string }).title, 'Anna');
  say(pc, chat, 'more');
  await wait(500);
  tell();
  await wait(1200);
  assert.equal(notes().length, 1);
  pc.h.clock.advance(61 * 60_000);
  assert.deepEqual(notes(), [], 'after an hour it says nothing new');
  say(pc, chat, 'and more');
  await wait(500);
  at.linked.add(phone);
  tell();
  await wait(1200);
  assert.deepEqual(notes(), [], 'its link brings it');
});
