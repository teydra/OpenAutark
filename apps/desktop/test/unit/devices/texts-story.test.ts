// The whole way of a chat's lines while every direct connection is blocked and no server of ours is asked: two people of a company
// write to each other, an app is closed in between, the link comes back in the middle, a voice message waits for it. Two PCs with
// their real services, change lists and signed company, on local relays, put together as devices/connect.ts does.
// Owns: these assertions. Never: the box and the relays (texts.test.ts), the rules of one line (text-chats.test.ts), a phone's own
// side (ui/relay-sends.test.ts and Android's PageTextsTest).

import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, Net, SECOND } from '../link/find-net.ts';
import { World, settle, stopAll } from '../company/rig.ts';
import { company, level, type Pc } from '../company/pcs.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { TextChats } from '../../../src/runtime/devices/rendezvous/text-chats.ts';
import { kvTexts } from '../../../src/runtime/devices/rendezvous/text-store.ts';
import { Texts } from '../../../src/runtime/devices/rendezvous/texts.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { silentLog } from './fakes.ts';
import { Air, companyOnRelays } from './ways-rig.ts';

const closing: Array<() => void> = [];
afterEach(() => { for (const close of closing.splice(0)) close(); stopAll(); });

const idOf = (pc: Pc): string => pc.dev.identity.deviceId;
const keyOf = (pc: Pc): string => pc.dev.company.selfKey;
const linked = (one: Pc, two: Pc): boolean => one.dev.mesh.online(idOf(two)) && two.dev.mesh.online(idOf(one));

interface App { texts: Texts; close(): void }
/** The app on this PC starts: what waits for others is read from its database again. */
function app(net: Net, air: Air, pc: Pc): App {
  const { s, dev, repo } = pc;
  const texts = new Texts({ store: kvTexts(s.db, s.clock), seconds: () => Math.floor(net.time.at / 1000), log: silentLog });
  const chats = new TextChats({
    s, texts, sync: () => pc.sync.core, rpc: { attach: () => { throw new Error('no phones here'); } }, scope: () => undefined, held: () => false,
    devices: () => repo.list().flatMap(({ id, publicKey }) => (publicKey && id !== idOf(pc) ? [{ id, key: publicKey }] : [])), online: (id) => dev.mesh.online(id),
  });
  const off = s.bus.on('device.upserted', ({ id }) => { if (dev.mesh.online(id)) chats.linked(id); });
  const found = companyOnRelays(net, air, dev, { texts });
  const others = found.ways.words!;
  found.ways.words = async (deviceId, word, answered) => { const key = repo.get(deviceId)?.publicKey; return key && word.w === 'text' ? texts.take(key, word) : others(deviceId, word, answered); };
  let open = true;
  const close = (): void => { if (!open) return; open = false; off(); chats.stop(); found.ways.stop(); found.finding.stop(); };
  closing.push(close);
  return { texts, close };
}
/** The CEO's PC and Bea's, each in a network that lets no direct connection through, and their 1:1 as Bea's knows it. */
async function blocked(): Promise<{ net: Net; air: Air; ceo: Pc; bea: Pc; chat: string }> {
  const { a: ceo, b: bea } = await company(new World({ realNumbers: true })), net = new Net(), air = Object.assign(new Air(), { blocked: true });
  const opened = findOrCreateDirect(ceo.s, HUMAN_ID, bea.dev.numbers.user(bea.dev.numbers.self()!.user)!.ref);
  await level(ceo, bea);
  const ref = ceo.s.db.get<{ ref: string }>('SELECT chat_ref AS ref FROM conversations WHERE id = ?', [opened])!.ref;
  const chat = bea.s.db.get<{ id: string }>('SELECT id FROM conversations WHERE chat_ref = ?', [ref])!.id;
  for (const { dev } of [ceo, bea]) dev.off = true;
  (await ceo.dev.mesh.connect(idOf(bea))).channel.close();
  await settle(10);
  assert.ok(!linked(ceo, bea));
  closing.push(() => net.stop());
  return { net, air, ceo, bea, chat };
}
/** What was noted is on its way, then this much time passes. */
async function pass(net: Net, ms: number): Promise<void> { await new Promise((resolve) => setTimeout(resolve, 400)); await net.time.advance(ms); await settle(10); }
/** Whoever sits at a PC is 'human' there (sync/employee.ts). */
function say(pc: Pc, chat: string, body: string, attachments: Attachment[] = []): void {
  pc.clock.advance(1000);
  pc.s.chats.send({ conversationId: chat, authorId: HUMAN_ID, authorKind: 'human', body, ...(attachments.length ? { attachments } : {}) });
}
const texts = (from: number, to: number, who = 'Text'): string[] => Array.from({ length: to - from + 1 }, (_, at) => `${who} ${from + at}`);
/** The lines of their 1:1, as this PC shows them. */
const shown = (pc: Pc, bea: Pc, chat: string): string[] => {
  const ref = bea.s.db.get<{ ref: string }>('SELECT chat_ref AS ref FROM conversations WHERE id = ?', [chat])!.ref;
  return pc.s.db.all<{ body: string }>(`SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.chat_ref = ? AND m.kind = 'text' ORDER BY m.created_at, m.seq`, [ref]).map((one) => one.body);
};

test('50 texts with the other app and then the own one closed in between: all there once and in order, and an answer comes back', async () => {
  const { net, air, ceo, bea, chat } = await blocked();
  let hers = app(net, air, bea);
  const first = app(net, air, ceo);
  for (const body of texts(1, 25)) say(bea, chat, body);
  await pass(net, 20 * SECOND);
  first.close();
  await pass(net, 2 * MINUTE);
  const before = shown(ceo, bea, chat);
  assert.ok(before.length > 0 && before.length < 25, `${before.length} came before it was closed`);
  for (const body of texts(26, 50)) say(bea, chat, body);
  await pass(net, MINUTE);
  hers.close();
  hers = app(net, air, bea);
  await pass(net, MINUTE);
  assert.deepEqual(shown(ceo, bea, chat), before, 'closed is closed');
  app(net, air, ceo);
  await pass(net, 6 * MINUTE);
  assert.deepEqual(shown(ceo, bea, chat), texts(1, 50));
  assert.deepEqual(hers.texts.waiting(keyOf(ceo)), []);
  const his = ceo.s.db.get<{ id: string }>('SELECT conversation_id AS id FROM messages WHERE body = ?', ['Text 50'])!.id;
  ceo.clock.advance(MINUTE); // each PC has a clock of its own here, and hers went on with every line
  say(ceo, his, 'Read them all');
  await pass(net, MINUTE);
  assert.deepEqual(shown(bea, bea, chat), [...texts(1, 50), 'Read them all']);
  assert.equal(air.opened.length, 0, 'no direct connection the whole time');
});

test('the link comes back in the middle: every text once and in order, and the voice message leaves with it', async () => {
  const { net, air, ceo, bea, chat } = await blocked();
  const hers = app(net, air, bea);
  app(net, air, ceo);
  for (const body of texts(1, 10)) say(bea, chat, body);
  say(bea, chat, 'Listen', [{ fileId: 'f'.repeat(64), name: 'voice.webm', mime: 'audio/webm', size: 1200 }]);
  for (const body of texts(11, 20)) say(bea, chat, body);
  await pass(net, 15 * SECOND);
  const before = shown(ceo, bea, chat);
  assert.ok(before.length > 0 && before.length < 20, `${before.length} came over the relays`);
  assert.equal(before.includes('Listen'), false);
  air.blocked = false;
  await pass(net, 5 * MINUTE);
  assert.ok(linked(ceo, bea), 'they found a way');
  await level(ceo, bea);
  await pass(net, MINUTE);
  assert.deepEqual(shown(ceo, bea, chat), [...texts(1, 10), 'Listen', ...texts(11, 20)]);
  assert.deepEqual(hers.texts.waiting(keyOf(ceo)), [], 'nothing goes twice');
});

test('a PC that was removed writes nothing any more', async () => {
  const { net, air, ceo, bea, chat } = await blocked();
  app(net, air, ceo);
  await net.time.advance(SECOND);
  ceo.clock.advance(1000);
  ceo.dev.company.remove(keyOf(bea));
  await settle(30);
  for (const body of texts(1, 3)) say(bea, chat, body);
  app(net, air, bea);
  await pass(net, 5 * MINUTE);
  assert.deepEqual(shown(ceo, bea, chat), []);
  assert.ok(removedHere(bea.s.db), 'and hears why');
});
