// The bold ticks on a PC that does not run the agent (CEO 25.12.2026, 26.1.15: "once it is in an AI call, show the two ticks").
// Only the agent's own PC knows what a model call had, so the other one asks it (devices/sync/had-ask.ts) and hears when there
// is more (notices.ts `had`). Real chats, sync and receipts of several PCs on the fake mesh; the window's own rule (receiptFor)
// reads the answer as the page does.
// Owns: these assertions only. Never: a real mesh, engines, windows or network; when a call "had" a line is had-line.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hadLine, markHad } from '../../../src/runtime/chat/had-line.ts';
import { HAD_METHOD, serveHad } from '../../../src/runtime/devices/sync/had-ask.ts';
import { isOwnPc, pcPerson } from '../../../src/runtime/devices/sync/home.ts';
import { CHANGED_METHOD } from '../../../src/runtime/devices/sync/notices.ts';
import { MAX_LINES, type LineReceipt } from '../../../src/runtime/devices/sync/receipts.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { register as registerReceipts } from '../../../src/runtime/rpc/handlers/receipts.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { receiptFor } from '../../../src/ui/chat/receipts.ts';
import { agent, harness } from '../chat/harness.ts';
import { AGENT, company, LENA, open, settled } from './ceo-net.ts';
import { gate, link, type Net, type Pc } from './sync-net.ts';

const say = (pc: Pc, chatId: string, body: string): Message => {
  pc.h.clock.advance(1000);
  return pc.h.chats.send({ conversationId: chatId, authorId: 'human', authorKind: 'human', body });
};
/** The line's number in the store of `pc` (lines have other numbers on every PC). */
const seqOn = (pc: Pc, line: Message) => pc.h.db.get<{ seq: number }>('SELECT seq FROM messages WHERE id = ?', [line.id])!.seq;
/** A model call of the agent on `pc` had the chat up to `line`. */
const had = (pc: Pc, line: Message) => markHad(pc.h.services, line.conversationId, AGENT, seqOn(pc, line));

const table = new HandlerTable();
registerReceipts(table);

/** The chat open in the window of `pc`: it asks sync.receipts now and at every 'sync.seen', about the lines `shows` picks (all by default). */
function windowOn(pc: Pc, chatId: string, shows: (line: Message) => boolean = () => true) {
  let held: Record<string, LineReceipt> = {};
  const load = () => {
    const own = pc.h.chats.messages(chatId).filter((line) => line.authorKind === 'human' && line.kind === 'text' && shows(line));
    const ctx = { scope: { kind: 'owner', person: true }, services: pc.h.services } as unknown as HandlerContext;
    held = table.get('sync.receipts')!.handler({ conversationId: chatId, ids: own.map((line) => line.id) } as never, ctx) as Record<string, LineReceipt>;
  };
  load();
  pc.h.bus.on('sync.seen', load);
  const tick = (line: Message) => {
    const of = held[line.id];
    const home = pc.h.org.get(AGENT)?.deviceId;
    return receiptFor(line, pc.h.chats.members(chatId), (id) => Boolean(of?.members.includes(id)), () => !home || home === pc.id, (id) => Boolean(of?.seen.includes(id)));
  };
  return { load, tick };
}

const asked = (net: Net, from?: string) => net.calls.filter((call) => call.method === HAD_METHOD && (!from || call.from === from));
const hinted = (net: Net, from: string, to: string) => net.calls.filter((call) => call.method === CHANGED_METHOD && call.from === from && call.to === to && 'had' in (call.params as object)).length;

/** Whose each PC is, in the stored lists too: with several CEOs that is asked there (sync/home.ts ownRow), and the rig's own lists live in memory. */
function stored(net: Net): void {
  for (const pc of net.pcs.values()) {
    for (const user of net.users.values()) pc.h.db.run('INSERT OR IGNORE INTO users (n, ref, kind, added_at) VALUES (?, ?, ?, 0)', [user.n, user.ref ?? null, user.kind]);
    pc.h.db.run('UPDATE devices SET n = NULL'); // the rig numbers them otherwise, and a number is there once
    for (const { device, id } of net.pcs.values()) pc.h.db.run('UPDATE devices SET n = ?, user_n = ? WHERE id = ?', [device.n, device.user, id]);
  }
}

/** His PC that runs the agent and his notebook, with their chat open on the notebook. */
async function pair(t: Parameters<typeof company>[0]) {
  const { net, make } = company(t, false);
  const [host, note] = [make('dev_host', 1), make('dev_note', 1)];
  link(host, note);
  await settled();
  const chat = open(note);
  const first = say(note, chat, 'Please build it');
  await settled();
  const page = windowOn(note, chat);
  await settled();
  return { net, host, note, chat, first, page };
}

test('the notebook shows bold ticks as soon as a model call on the agent\'s PC had the line, while the turn still runs', async (t) => {
  const { host, first, page, chat } = await pair(t);
  assert.equal(page.tick(first), 'delivered', 'it is on the agent\'s PC, no call had it');
  had(host, first);
  await settled();
  assert.equal(page.tick(first), 'seen');
  assert.ok(host.h.chats.members(chat).find((member) => member.memberId === AGENT)!.readSeq < seqOn(host, first), 'the turn has not ended: its cursor waits');
});

test('a line the agent has not had stays as it is, whatever number it has on either PC', async (t) => {
  const { host, note, chat, first, page } = await pair(t);
  for (let i = 0; i < 3; i++) host.h.chats.send({ conversationId: chat, authorId: AGENT, authorKind: 'agent', body: `Step ${i}` });
  await settled();
  const second = say(note, chat, 'And the door');
  const third = say(note, chat, 'And the roof');
  await settled();
  had(host, second);
  await settled();
  assert.deepEqual([first, second, third].map(page.tick), ['seen', 'seen', 'delivered']);
  had(host, third);
  await settled();
  assert.equal(page.tick(third), 'seen', 'the last line too');
});

test('a line written on the notebook while the two were apart is not bold because a later one is, also when no window asks about it', async (t) => {
  const { net, host, note, chat, first } = await pair(t);
  net.part(host, note);
  const apart = say(note, chat, 'And the door');
  const later = say(host, chat, 'And the roof'); // written on the agent's own PC, so its call has this one first
  had(host, later);
  net.together(host, note);
  host.sync.core.online(note.id);
  note.sync.core.online(host.id);
  await settled();
  assert.ok(seqOn(note, apart) < seqOn(note, later), 'the rig: on the notebook it stands before the line the agent had');
  assert.ok(seqOn(host, apart) > seqOn(host, later), 'and after it on the agent\'s PC');
  windowOn(note, chat, (line) => line.id === later.id);
  await settled();
  const all = windowOn(note, chat);
  assert.deepEqual([first, apart].map(all.tick), ['seen', 'delivered'], 'the one no call had stays as it is');
  assert.ok(hadLine(note.h.db, chat, AGENT) < seqOn(note, apart));
  had(host, apart);
  await settled();
  assert.deepEqual([first, apart, later].map(all.tick), ['seen', 'seen', 'seen']);
});

test('a window that shows only the last line makes it bold, however many of his lines stand before it', async (t) => {
  const { host, note, chat } = await pair(t);
  let last!: Message;
  for (let i = 0; i < MAX_LINES + 5; i++) last = say(note, chat, `Point ${i}`);
  await settled();
  had(host, last);
  const page = windowOn(note, chat, (line) => line.id === last.id);
  await settled();
  assert.equal(page.tick(last), 'seen');
});

test('a turn that ended done makes them bold too: the agent\'s cursor on its own PC', async (t) => {
  const { host, chat, first, page } = await pair(t);
  host.h.chats.markRead(chat, AGENT, seqOn(host, first));
  await settled();
  assert.equal(page.tick(first), 'seen');
});

test('read while the notebook was away: the ticks turn bold once the link is back, without a new line', async (t) => {
  const { net, host, note, first, page } = await pair(t);
  net.part(host, note);
  had(host, first);
  page.load();
  await settled();
  assert.equal(page.tick(first), 'delivered', 'nobody can say it now');
  net.together(host, note);
  host.sync.core.online(note.id);
  note.sync.core.online(host.id);
  await settled();
  assert.equal(page.tick(first), 'seen');
});

test('an agent\'s PC of an older version does not know the question: the ticks stay at two, and nothing fails', async (t) => {
  const { host, first, page } = await pair(t);
  host.handlers.delete(HAD_METHOD);
  had(host, first);
  await settled();
  assert.equal(page.tick(first), 'delivered');
});

test('two PCs do not keep telling each other: a hint one way, a question the other, then quiet', async (t) => {
  const { net, host, note, chat, first } = await pair(t);
  windowOn(host, chat);
  await settled();
  const before = net.calls.length;
  had(host, first);
  await settled();
  const during = net.calls.slice(before);
  assert.deepEqual([hinted(net, 'dev_host', 'dev_note'), hinted(net, 'dev_note', 'dev_host')], [1, 0], 'what the notebook was told goes no further');
  assert.deepEqual(asked(net, 'dev_host'), [], 'the agent\'s own PC has nobody to ask');
  assert.ok(during.filter((call) => call.method === HAD_METHOD).length <= 2, `${during.length} calls`);
  assert.equal(hadLine(note.h.db, chat, AGENT), seqOn(note, first), 'kept in the notebook\'s own numbers');
  const after = net.calls.length;
  note.h.bus.emit('sync.seen', {});
  await settled();
  assert.equal(net.calls.length, after, 'a line known as read is not asked about again');
});

test('when two PCs swap numbers, each mark follows both its chat and its agent', (t) => {
  const h = harness();
  t.after(() => h.db.close());
  const agents = new AgentRepo(h.db);
  for (const [device, seq] of [[7, 8], [8, 13]] as const) {
    const member = h.org.add(agent(`1.${device}.4`, `Agent ${device}`));
    agents.save(member);
    const chat = h.chats.create({ id: `1.${device}.3`, agentIds: [member.id], createdBy: 'human', title: member.name });
    markHad(h.services, chat.id, member.id, seq);
  }
  h.db.tx(() => restamp(h.db, new Map(), new Map([[7, 8], [8, 7]])));
  assert.equal(hadLine(h.db, '1.8.3', '1.8.4'), 8);
  assert.equal(hadLine(h.db, '1.7.3', '1.7.4'), 13);
  assert.equal(hadLine(h.db, '1.7.3', '1.8.4'), 0);
});

test('a number moved: an old answer cannot mark a line now using the same ids or hold up its new question', async (t) => {
  const { net, host, note, chat, first, page } = await pair(t);
  const real = host.handlers.get(HAD_METHOD)!;
  const before = asked(net).length;
  const old = gate();
  host.handlers.set(HAD_METHOD, async () => { await old.passed; return { had: { [first.id]: [AGENT] } }; });
  page.load();
  page.load(); // another reading of the old chat is waiting
  note.h.bus.emit('numbers.changed', { list: 'devices', n: note.device.n });
  host.handlers.set(HAD_METHOD, real);
  page.load(); // same ids, but now they name a line the agent has not had
  const started = asked(net).length - before;
  old.open();
  await settled();
  assert.equal(started, 2, 'the new question did not wait for the old answer');
  assert.equal(asked(net).length, before + 3, 'the waiting reading went with the old question; the window read once more');
  assert.equal(hadLine(note.h.db, chat, AGENT), 0);
  assert.equal(page.tick(first), 'delivered');
  had(host, first);
  await settled();
  assert.equal(page.tick(first), 'seen', 'the new answer still counts');
});

test('a number that has nothing to do with the chat changes meanwhile: the answer is asked for once more, the tick does not stay thin', async (t) => {
  const { net, host, note, first, page } = await pair(t);
  const real = host.handlers.get(HAD_METHOD)!;
  const hold = gate();
  host.handlers.set(HAD_METHOD, async (params, from) => { await hold.passed; return real(params, from); });
  had(host, first);
  await settled();
  const before = asked(net).length;
  note.h.bus.emit('numbers.changed', { list: 'devices', n: note.device.n }); // a PC got a new name
  hold.open();
  await settled();
  assert.equal(asked(net).length, before + 1, 'asked once more, not in a circle');
  assert.equal(page.tick(first), 'seen');
});

test('one question at a time: what is read again meanwhile is one more question after it', async (t) => {
  const { net, host, page, first } = await pair(t);
  const real = host.handlers.get(HAD_METHOD)!;
  const hold = gate();
  host.handlers.set(HAD_METHOD, async (params, from) => { await hold.passed; return real(params, from); });
  const before = asked(net).length;
  for (let i = 0; i < 5; i++) page.load();
  assert.equal(asked(net).length, before + 1);
  hold.open();
  await settled();
  assert.equal(asked(net).length, before + 2);
  had(host, first);
  await settled();
  assert.equal(page.tick(first), 'seen', 'and the way is free again');
});

test('another CEO\'s PC: her own chat with the agent gets its bold ticks, his stays his', async (t) => {
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  link(host, lena);
  await settled();
  stored(net);
  assert.deepEqual([isOwnPc(host.h.db, 'dev_lena'), pcPerson(host.h.db, 'dev_lena')], [false, LENA], 'the rig: it is hers, not a second PC of his');
  const [his, hers] = [open(host), open(lena)];
  const hisLine = say(host, his, 'Check the order');
  const herLine = say(lena, hers, 'Check the invoice');
  await settled();
  const page = windowOn(lena, hers);
  await settled();
  assert.equal(page.tick(herLine), 'delivered');

  had(host, hisLine);
  await settled();
  assert.equal(hinted(net, 'dev_host', 'dev_lena'), 0, 'she does not hear that he is being worked for');
  assert.throws(() => serveHad(host.h.services, { chat: his, ids: [hisLine.id] }, 'dev_lena'), (error: { code?: string }) => error.code === 'forbidden');

  had(host, herLine);
  await settled();
  assert.equal(page.tick(herLine), 'seen');
});

test('a PC answers only for the agents it runs, and only a well-formed question of a PC it knows', async (t) => {
  const { host, note, chat, first } = await pair(t);
  had(host, first);
  await settled();
  const question = { chat, ids: [first.id] };
  assert.deepEqual(serveHad(host.h.services, question, 'dev_note').had, { [first.id]: [AGENT] });
  assert.deepEqual(serveHad(note.h.services, question, 'dev_host').had, { [first.id]: [] }, 'the notebook only knows it from the host');
  assert.throws(() => serveHad(host.h.services, question, 'dev_stranger'), (error: { code?: string }) => error.code === 'forbidden');
  for (const wrong of [null, {}, { chat }, { chat, ids: 'x' }, { chat, ids: [1] }, { chat, ids: Array(1000).fill('x') }]) {
    assert.throws(() => serveHad(host.h.services, wrong, 'dev_note'), (error: { code?: string }) => error.code === 'bad_request');
  }
});
