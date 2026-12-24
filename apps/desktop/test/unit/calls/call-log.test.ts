// A call as one value in its chat (src/runtime/calls/call-log.ts) with the real chat service: calls.start opens one quiet
// row per chat (returns it again; another device comes into it), every line after it in that chat joins its lines while it is open –
// the person's, every agent's answer once final (also one that arrives by the bus like a synced row), quiet lines only
// with the call's id, a hand-over note of the call – edits and deletions follow, also after the end and only in this PC's
// call rows; the newest CALL_LINES stay; it ends with calls.end (only its device's), the device's connection, or – let go
// at a stop – at the next start, at its last line.
// The RPC: calls.start/calls.end with the connection's device, the connection closing ends the call.
// Owner 19.11.2026: devices join a running call beside its holder (here and from another PC), each leaves alone, the holder's
// place goes to the next device, the last one ends it; calls.start with join.
// Team-Call 21.11.2026: records and join notes name the person of the device (the PC's profile name, here Gerd).
// Owns: these assertions only. Never: audio or a real device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { CALL_LINES, CALL_LINE_TEXT, callHolder, callLength, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { fakeVoice } from './voice-fake.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { agent, harness } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const PC = { key: 'pc', name: 'laptop' };
/** The person the connection proves (rpc/handlers/calls.ts callDevice): only a leg with it answers a ring or moves a call. */
const ME = 'user:1';
const PHONE_DEVICE = { key: 'dev_phone', name: 'Pixel' };
/** 3.1.91: a line of a call carries its id (the voice and turn-finish.ts mark it); an unmarked row stays the chat's. */
const of = (id: string, participant = 'device:pc', name = 'laptop') => ({ meta: { call: { id, participant, name } } });

/** Timers that run only when the test says (the grace of a closed connection, 3.1.237). */
function fakeTimers() {
  const tasks = new Map<number, () => void>();
  let next = 0;
  return {
    set: (fn: () => void) => { tasks.set(++next, fn); return next; },
    clear: (handle: unknown) => { tasks.delete(handle as number); },
    run: () => { for (const [key, fn] of [...tasks]) { tasks.delete(key); fn(); } },
    pending: () => tasks.size,
  };
}

function setup() {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.org.add(agent('ag_mia', 'Mia'));
  const chat = h.chats.create({ agentIds: ['ag_jonas', 'ag_mia'], createdBy: HUMAN_ID, lead: 'ag_jonas' });
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Gerd' } }) } });
  const timers = fakeTimers();
  const log = new CallLog(() => h.services as RuntimeServices, timers);
  const record = (callId: string): CallRecord => h.chats.messages(chat.id, { limit: 200 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  const say = (body: string, extra: Partial<Parameters<typeof h.chats.send>[0]> = {}) => h.chats.send({ conversationId: chat.id, body, authorId: HUMAN_ID, authorKind: 'human', ...extra });
  const answer = (agentId: string, body: string, extra: Partial<Parameters<typeof h.chats.send>[0]> = {}) => h.chats.send({ conversationId: chat.id, body, authorId: agentId, authorKind: 'agent', ...extra });
  return { ...h, chat, log, timers, record, say, answer };
}

test('calls.start: one quiet row per chat, returned again while open; an unknown chat is not found', () => {
  const h = setup();
  const before = h.say('Before the call');
  const id = h.log.start(h.chat.id, PC);
  assert.equal(h.log.start(h.chat.id, PC), id, 'the open one again');
  assert.equal(h.log.start(h.chat.id, PC, undefined, 'call_unknown'), id, 'a call it does not know: the open one');
  const row = h.chats.messages(h.chat.id, { limit: 10 }).find((m) => callRecord(m)?.id === id)!;
  assert.deepEqual([row.kind, row.silent, row.body, row.authorKind], ['status', true, 'Call from laptop', 'system']);
  assert.deepEqual(callRecord(row), { id, participant: 'device:pc', name: 'laptop', person: 'Gerd', startedAt: h.clock.now(), lines: [] });
  assert.equal(callRecord(before), undefined);
  assert.equal(h.log.start(h.chat.id, PHONE_DEVICE), id, 'another device comes into the chat\'s call: no second one beside it');
  assert.equal(h.chats.messages(h.chat.id, { limit: 20 }).filter((m) => callRecord(m)).length, 1);
  assert.throws(() => h.log.start('ch_missing', PC), /Chat not found/);
});

test('lines: the final lines marked with the call\'s id, quiet or not – an unmarked row stays the chat\'s (3.1.91); edits and deletions follow', () => {
  const h = setup();
  const old = h.say('An older line');
  const id = h.log.start(h.chat.id, PC);
  h.clock.advance(1000);
  const spoken = h.say('Jonas, wie weit bist du?', { speech: { source: 'endpoint', live: true }, meta: { call: { id, participant: 'device:pc', name: 'laptop' } } });
  h.answer('ag_mia', 'Background note', { silent: true }); // quiet, not of the call
  const held = h.say('Held for the talker', { silent: true, meta: { call: { id, participant: 'device:pc', name: 'laptop' } } });
  h.chats.postAgentMessage(h.chat.id, 'ag_jonas', 'run_1', { body: 'Fast fertig.', meta: { model: 'GPT-6', ...of(id, 'agent:ag_jonas', 'Jonas').meta } });
  h.answer('ag_mia', 'Typed beside the call'); // not marked: a row of the chat, no line of the call
  h.chats.status(h.chat.id, { type: 'note', text: 'Handed over in the call: export', details: { callId: id } }, { authorId: 'ag_jonas' });
  h.chats.status(h.chat.id, { type: 'note', text: 'Some other note' });
  h.chats.edit(old.id, 'An older line, edited', HUMAN_ID); // before the call: no line
  h.chats.edit(spoken.id, 'Jonas, wie weit bist du jetzt?', HUMAN_ID);
  assert.deepEqual(h.record(id).lines.map((line) => [line.from, line.name, line.text, line.messageId === undefined]), [
    ['device:pc', 'Gerd', 'Jonas, wie weit bist du jetzt?', false],
    ['device:pc', 'Gerd', 'Held for the talker', false],
    ['agent:ag_jonas', 'Jonas', 'Fast fertig.', false],
    ['agent:ag_jonas', 'Jonas', 'Handed over in the call: export', false],
  ]);
  assert.equal(h.record(id).lines[0].at, spoken.createdAt);
  h.chats.removeMessage(held.id, HUMAN_ID);
  assert.deepEqual(h.record(id).lines.map((line) => line.text), ['Jonas, wie weit bist du jetzt?', 'Fast fertig.', 'Handed over in the call: export']);
});

test('a row that arrives by the bus like a synced one joins; the newest CALL_LINES stay, each line capped', () => {
  const h = setup();
  const id = h.log.start(h.chat.id, PC);
  const synced = h.answer('ag_jonas', 'From the home PC', of(id, 'agent:ag_jonas', 'Jonas'));
  h.bus.emit('message.created', synced); // the sync's event for an applied row: no second line
  assert.equal(h.record(id).lines.filter((line) => line.messageId === synced.id).length, 1);
  for (let index = 0; index < CALL_LINES + 5; index++) h.say(`Line ${index}`, of(id));
  const lines = h.record(id).lines;
  assert.equal(lines.length, CALL_LINES);
  assert.equal(lines.at(-1)?.text, `Line ${CALL_LINES + 4}`);
  h.say('x'.repeat(CALL_LINE_TEXT + 50), of(id));
  assert.equal(h.record(id).lines.at(-1)?.text.length, CALL_LINE_TEXT);
});

test('end: only its device ends it, later answers stay outside; the connection closing ends it', () => {
  const h = setup();
  const id = h.log.start(h.chat.id, PC);
  h.clock.advance(282_000);
  assert.throws(() => h.log.end(id, PHONE_DEVICE.key), /another device/);
  h.log.end(id, PC.key);
  h.log.end(id, PC.key); // again: nothing to end
  assert.equal(h.record(id).endedAt, h.record(id).startedAt + 282_000);
  assert.equal(callLength(h.record(id).endedAt! - h.record(id).startedAt), '4:42');
  h.answer('ag_jonas', 'Late answer', of(id, 'agent:ag_jonas', 'Jonas'));
  assert.equal(h.record(id).lines.length, 0, 'an answer after the end stays a row of its own');
  const next = h.log.start(h.chat.id, PC);
  assert.notEqual(next, id, 'a new call after the end');
  h.log.end(next, PC.key);

  const connection = new AbortController();
  const phone = h.log.start(h.chat.id, PHONE_DEVICE, connection.signal);
  connection.abort();
  assert.ok(h.record(phone).endedAt !== undefined, 'the device left');
});

test('after the end, edits and deletions still follow – in the call rows this PC wrote, never in another PC\'s', () => {
  const h = setup();
  const device = (id: string, name: string, self: boolean): DeviceRecord => ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self });
  new DevicesRepo(h.db).upsert(device('dev_book', 'laptop', true));
  const id = h.log.start(h.chat.id, PC);
  const secret = h.say('my secret thing', of(id));
  const kept = h.answer('ag_jonas', 'Noted.', of(id, 'agent:ag_jonas', 'Jonas'));
  h.log.end(id, PC.key);
  assert.equal(h.record(id).pc, 'dev_book', 'the PC that writes it');
  const far: CallRecord = { id: 'call_far', participant: 'device:pc', name: 'office-pc', pc: 'dev_server', startedAt: 1, endedAt: 2, lines: [{ at: 1, from: 'agent:ag_jonas', name: 'Jonas', text: 'Noted.', messageId: kept.id }] };
  const theirs = h.chats.send({ conversationId: h.chat.id, body: 'Call from office-pc', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from office-pc' }, call: far } });
  h.chats.edit(kept.id, 'Noted, I am on it.', 'ag_jonas');
  h.chats.removeMessage(secret.id, HUMAN_ID);
  assert.deepEqual(h.record(id).lines.map((line) => [line.messageId, line.text]), [[kept.id, 'Noted, I am on it.']], 'the deleted line is gone, the edited one says the new words');
  assert.deepEqual(callRecord(h.chats.message(theirs.id)!)?.lines.map((line) => line.text), ['Noted.'], 'another PC\'s call row is that PC\'s to write');
});

test('a stop lets calls go; the next start ends them at their last line, announced so they travel', () => {
  const h = setup();
  const id = h.log.start(h.chat.id, PC);
  h.clock.advance(5000);
  const line = h.say('Last words', of(id));
  h.log.stop();
  h.clock.advance(3_600_000);
  h.say('After the stop', of(id));
  assert.equal(h.record(id).endedAt, undefined);
  assert.equal(h.record(id).lines.length, 1, 'nothing joins after the stop');
  const next = new CallLog(() => h.services as RuntimeServices);
  const announced: Message[] = [];
  h.bus.on('message.updated', (message) => announced.push(message));
  assert.equal(next.endLeftOpen(), 1);
  assert.equal(h.record(id).endedAt, line.createdAt);
  assert.ok(announced.some((message) => callRecord(message)?.id === id));
  assert.equal(next.endLeftOpen(), 0, 'once');
});

test('B-081 take: the person\'s other device of this PC joins and takes the call – no end, no second row; a late line of the old one joins it', () => {
  const h = setup();
  const told: string[] = [];
  h.log.onStart((_chat, callId) => told.push(`start ${callId}`));
  h.log.onEnd((_chat, callId, handOver) => told.push(`end ${callId} ${handOver}`));
  const id = h.log.start(h.chat.id, { ...PC, personId: ME });
    const attached = h.log.attach(h.chat.id, id, { ...PHONE_DEVICE, personId: ME }, { handoff: true });
  assert.equal(attached.kind, 'take', 'the same person\'s explicit Join brings the call here');
  const taken = attached.taken!;
  assert.deepEqual(told, [`start ${id}`, `start ${id}`], 'the voice hears of the start (and of the take: it keeps its session), no end');
  assert.deepEqual([taken.callId, taken.answered, taken.holder], [id, false, '/device:dev_phone']);
  assert.deepEqual([h.record(id).participant, h.record(id).name, h.record(id).endedAt], ['device:dev_phone', 'Pixel', undefined]);
  assert.deepEqual(h.record(id).joined?.map((device) => device.participant), ['device:pc'], '3.1.182: the PC window stays in as its person\'s quiet leg');
  assert.equal(h.log.start(h.chat.id, PC, undefined, id), id, 'a late line of the PC window belongs to the call');
  assert.equal(h.chats.messages(h.chat.id, { limit: 20 }).filter((m) => callRecord(m)).length, 1, 'one bubble');
  h.say('Weiter am Handy', of(id, 'device:dev_phone', 'Pixel'));
  assert.deepEqual(h.record(id).lines.map((line) => line.text), ['Weiter am Handy'], 'the lines go on in the same row');
  h.log.end(id, PHONE_DEVICE.key); // a hang-up on the device with the sound
  assert.ok(h.record(id).endedAt !== undefined, 'the person\'s quiet PC leg left with it: the call ended');
  assert.throws(() => h.log.attach(h.chat.id, id, PC), /already ended/);
  assert.throws(() => h.log.attach(h.chat.id, 'call_none', PC), /Call not found/);
  assert.deepEqual(told.at(-1), `end ${id} true`);

  // A call whose row is deleted leaves this PC: its voice hears it, without a hand-over (review r2-2 finding 9).
  const gone = h.log.start(h.chat.id, PC);
  const row = h.chats.messages(h.chat.id, { limit: 20 }).find((m) => callRecord(m)?.id === gone)!;
  h.bus.emit('message.removed', { id: row.id, conversationId: h.chat.id } as never);
  assert.deepEqual(told.at(-1), `end ${gone} false`);
});

test('B-081 take by another PC: the synced row with another holder lets the call go here without an end; the next start leaves it', () => {
  const h = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true });
  const ends: string[] = [];
  h.log.onEnd((_chat, callId, handOver) => ends.push(`${callId} ${handOver}`));
  const id = h.log.start(h.chat.id, PC);
  const rowId = h.chats.messages(h.chat.id, { limit: 10 }).find((m) => callRecord(m)?.id === id)!.id;
  writeCallRow(h.services as RuntimeServices, rowId, (record) => ({ ...record, participant: 'device:pc', name: 'office-pc', pc: 'dev_server' })); // as the sync applies it
  assert.deepEqual(ends, [`${id} false`], 'the voice here closes its session without a hand-over: the other PC holds the call now');
  h.say('Said on the other PC', of(id));
  assert.equal(h.record(id).lines.length, 0, 'this PC writes its lines no more');
  h.log.end(id, PC.key);
  assert.equal(h.record(id).endedAt, undefined, 'not this PC\'s call to end');
  assert.equal(h.log.start(h.chat.id, PC, undefined, id), id, 'a late line joins the call there');
  h.log.stop();
  assert.equal(new CallLog(() => h.services as RuntimeServices).endLeftOpen(), 0);
  assert.equal(h.record(id).endedAt, undefined, 'the next start leaves another PC\'s row');
});

test('B-081 take of a ring that rang out is refused', () => {
  const h = setup();
  const ring: CallRecord = { id: 'call_ring', participant: 'agent:ag_jonas', name: 'Jonas', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_jonas', why: 'x', until: h.clock.now() + 1000 } };
  h.chats.send({ conversationId: h.chat.id, body: 'Jonas calls: x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Jonas calls: x' }, call: ring } });
  h.clock.advance(1000);
  assert.throws(() => h.log.attach(h.chat.id, 'call_ring', { ...PC, personId: ME }), /already ended/);
});

test('21.1.69: a ring the phone answers `there` is the ringing PC\'s while it is reachable – another PC refuses (naming it, one log line); without it, or with that PC gone, it is answered here', () => {
  const h = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true });
  const reachable = new Set(['dev_server']);
  const lines: string[] = [];
  Object.assign(h.services, { devices: { online: (id: string) => reachable.has(id) }, log: { debug() {}, info: (text: string, fields?: object) => { lines.push(`${text} ${JSON.stringify(fields)}`); }, warn() {}, error() {} } });
  const ring = (id: string, pc: string): string => {
    const record: CallRecord = { id, participant: 'agent:ag_jonas', name: 'Jonas', pc, startedAt: h.clock.now(), lines: [], ring: { by: 'ag_jonas', why: 'x', until: h.clock.now() + 45_000 } };
    h.chats.send({ conversationId: h.chat.id, body: 'Jonas calls: x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Jonas calls: x' }, call: record } });
    return id;
  };
  const phone = { ...PHONE_DEVICE, personId: ME };
  const far = ring('call_far', 'dev_server');
  assert.throws(() => h.log.attach(h.chat.id, far, phone, { there: true }), (error: unknown) => (error as { code?: string }).code === 'conflict' && (error as { details?: { rang?: string } }).details?.rang === 'dev_server');
  assert.equal(lines.length, 1, 'the refused answer leaves one line');
  assert.match(lines[0]!, /refused.*call_far.*dev_phone.*dev_server/);
  assert.equal(h.record(far).participant, 'agent:ag_jonas', 'the ring is untouched: this PC did not take it');
  assert.equal(h.record(far).pc, 'dev_server');

  const here = h.log.attach(h.chat.id, ring('call_here', 'dev_book'), phone, { there: true });
  assert.deepEqual([here.kind, here.taken?.answered, h.record('call_here').pc], ['answer', true, 'dev_book'], 'a ring of this PC is answered here');

  reachable.clear();
  const gone = h.log.attach(h.chat.id, far, phone, { there: true });
  assert.deepEqual([gone.kind, gone.taken?.answered], ['answer', true], 'the PC that rang is not reachable: answered here, as before');

  reachable.add('dev_server');
  const plain = h.log.attach(h.chat.id, ring('call_plain', 'dev_server'), phone);
  assert.deepEqual([plain.kind, plain.taken?.answered, h.record('call_plain').pc], ['answer', true, 'dev_book'], 'a browser or an older app asks without `there`: answered here, as before');
});

test('rpc: calls.start and calls.end with the connection\'s device; its connection closing ends its call', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_jonas', 'Jonas'));
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  assert.equal((await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id })).callId, callId);
  const record = (id: string) => f.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((call) => call?.id === id)!;
  assert.equal(record(callId).participant, 'device:pc');
  await assert.rejects(phone.call('calls.end', { callId }), /another device/);
  const own = await phone.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  assert.equal(own.callId, callId);
  assert.equal(record(callId).participant, 'device:dev_phone', '3.1.182: the person\'s join on the phone brings the call there');
  assert.deepEqual(record(callId).joined?.map((d) => d.participant), ['device:pc'], 'the PC stays in, quiet');
  await owner.call('calls.start', { conversationId: chat.id, callId });
  assert.equal(record(callId).participant, 'device:pc', 'and its Join brings the sound back');
  assert.deepEqual(record(callId).joined?.map((d) => d.participant), ['device:dev_phone'], 'the phone is the quiet one now');
  phone.detach();
  assert.equal(record(callId).endedAt, undefined, 'only the quiet phone left');
  await owner.call('calls.end', { callId });
  assert.ok(record(callId).endedAt !== undefined);
});

/** The start answer without the live state and the engine offer the rebuilt calls add (own tests: calls/live, calls/voice). */
const bare = (answer: unknown): Record<string, unknown> => { const { live: _live, voice: _voice, ...rest } = answer as Record<string, unknown>; return rest; };

test('B-081 rpc: calls.live lists a ring; calls.start with its id answers it with the opening line, another device takes it over; calls.decline', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_jonas', 'Jonas'));
  Object.assign(f.services, { secrets: { redact: (text: string) => text } });
  const { rings } = createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const rung = await rings.ring({ conversationId: chat.id, agentId: 'ag_jonas', why: 'Budget', say: 'Kurz zum Budget.' });
  const listed = await phone.call<{ calls: Array<{ callId: string; state: string }> }>('calls.live');
  assert.deepEqual(listed.calls.map((call) => [call.callId, call.state]), [[rung.callId, 'ringing']]);
  assert.deepEqual(bare(await phone.call('calls.start', { conversationId: chat.id, callId: rung.callId })), { callId: rung.callId, holder: '/device:dev_phone', say: 'Kurz zum Budget.' });
  assert.deepEqual(bare(await owner.call('calls.start', { conversationId: chat.id, callId: rung.callId, takeover: true })), { callId: rung.callId, holder: '/device:pc' }, 'the PC window takes it over');
  const other = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const second = await rings.ring({ conversationId: other.id, agentId: 'ag_jonas', why: 'Later' });
  assert.deepEqual(await owner.call('calls.decline', { callId: second.callId }), { ok: true });
  await assert.rejects(owner.call('calls.decline', { callId: second.callId }), /no longer rings/);
  await assert.rejects(owner.call('calls.start', { conversationId: other.id, callId: second.callId }), /already ended/);
});

test('21.1.69 rpc: the phone answers a ring `there` – the PC that did not ring refuses it and says so, a plain answer is taken here and logged', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_jonas', 'Jonas'));
  const lines: string[] = [];
  Object.assign(f.services, { secrets: { redact: (text: string) => text }, devices: { online: (id: string) => id === 'dev_server' }, log: { debug() {}, info: (text: string, fields?: object) => { lines.push(`${text} ${JSON.stringify(fields)}`); }, warn() {}, error() {} } });
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const phone = new TestClient(f.server, PHONE);
  const record: CallRecord = { id: 'call_far', participant: 'agent:ag_jonas', name: 'Jonas', pc: 'dev_server', startedAt: f.clock.now(), lines: [], ring: { by: 'ag_jonas', why: 'x', until: f.clock.now() + 45_000 } };
  f.chats.send({ conversationId: chat.id, body: 'Jonas calls: x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Jonas calls: x' }, call: record } });
  await assert.rejects(phone.call('calls.start', { conversationId: chat.id, callId: 'call_far', there: true }), /rings on another PC/);
  assert.deepEqual(lines.map((line) => line.replace(/ \{.*/, '')), ['call answer refused: the call rings on another PC'], 'the refused answer leaves its line');
  assert.equal((await phone.call<{ callId: string }>('calls.start', { conversationId: chat.id, callId: 'call_far' })).callId, 'call_far', 'without `there` (a browser, an older app) it is answered here');
  assert.ok(lines.some((line) => /^call answered here .*call_far.*dev_phone/.test(line)), 'the answer that arrives leaves its line');
});

// ------------------------------------------------------------------ owner 19.11.2026: several devices in one call

test('join: a second device of this PC joins beside the holder – its lines join the call, it leaves alone, the holder leaving hands the call to it, the last one ends it', () => {
  const h = setup();
  const told: string[] = [];
  h.log.onStart((_chat, callId) => told.push(`start ${callId}`));
  h.log.onEnd((_chat, callId, handOver) => told.push(`end ${callId} ${handOver}`));
  const id = h.log.start(h.chat.id, PC);
  const phone = new AbortController();
  assert.equal(h.log.joinDevice(h.chat.id, id, PHONE_DEVICE, phone.signal), '/device:dev_phone', 'how the call names it');
  assert.equal(h.log.joinDevice(h.chat.id, id, PC), '/device:pc', 'the holder joining is already in');
  assert.deepEqual(h.record(id).joined, [{ participant: 'device:dev_phone', name: 'Pixel', person: 'Gerd' }]);
  assert.equal(h.log.start(h.chat.id, PHONE_DEVICE, undefined, id), id, 'a line of the joined device names the call');
  assert.equal(h.log.start(h.chat.id, PHONE_DEVICE), id, 'and finds it without its id');
  h.say('Vom Handy', { speech: { source: 'endpoint', live: true }, meta: { call: { id, participant: 'device:dev_phone', name: 'Pixel' } } });
  assert.deepEqual(h.record(id).lines.map((line) => line.text), ['Pixel joined the call', 'Vom Handy'], 'the join is a line of the call');
  assert.equal(h.chats.messages(h.chat.id, { limit: 20 }).filter((m) => callRecord(m)).length, 1, 'one bubble');

  h.log.end(id, PHONE_DEVICE.key);
  assert.deepEqual([h.record(id).joined, h.record(id).endedAt, h.record(id).participant], [undefined, undefined, 'device:pc'], 'only the phone left');
  assert.equal(h.record(id).lines.at(-1)?.text, 'Pixel left the call');
  h.log.joinDevice(h.chat.id, id, PHONE_DEVICE, phone.signal);
  h.log.end(id, PC.key);
  assert.deepEqual([h.record(id).participant, h.record(id).name, h.record(id).joined, h.record(id).endedAt], ['device:dev_phone', 'Pixel', undefined, undefined], 'the holder left: the phone holds the call');
  assert.equal(h.log.holder(id), '/device:dev_phone');
  assert.deepEqual(told, [`start ${id}`], 'no end and no new start while the call goes on');
  h.say('Weiter', of(id, 'device:dev_phone', 'Pixel'));
  assert.equal(h.record(id).lines.at(-1)?.text, 'Weiter', 'its lines go on in the same row');
  phone.abort();
  assert.ok(h.record(id).endedAt !== undefined, 'the last device\'s connection closed: the call ended');
  assert.deepEqual(told.at(-1), `end ${id} true`);
  assert.throws(() => h.log.joinDevice(h.chat.id, id, PC), /not running/);
  assert.throws(() => h.log.joinDevice(h.chat.id, 'call_none', PC), /Call not found/);
  assert.throws(() => h.log.end(h.log.start(h.chat.id, PC), PHONE_DEVICE.key), /another device/, 'a device not in the call ends nothing');
});

test('join: a take keeps the devices joined; a line of a device whose connection closed joins the running call again, one of a device that left with calls.end is a line only', () => {
  const h = setup();
  const LAPTOP = { key: 'dev_laptop', name: 'Laptop', personId: ME };
  const id = h.log.start(h.chat.id, { ...PC, personId: ME });
  h.log.joinDevice(h.chat.id, id, PHONE_DEVICE);
  h.log.joinDevice(h.chat.id, id, LAPTOP);
  assert.equal(h.log.attach(h.chat.id, id, LAPTOP, { handoff: true }).kind, 'take');
  assert.deepEqual([h.record(id).participant, h.record(id).joined?.map((device) => device.participant)], ['device:dev_laptop', ['device:dev_phone', 'device:pc']], 'the taker holds it, the phone stays in, the PC as its person\'s quiet leg');
  h.log.end(id, LAPTOP.key);
  assert.deepEqual([h.record(id).participant, h.record(id).endedAt, h.record(id).joined], ['device:dev_phone', undefined, undefined], 'the quiet PC left with the laptop; the phone (no proven person) holds it');
  const tablet = { key: 'dev_tablet', name: 'Tablet' };
  const connection = new AbortController();
  h.log.joinDevice(h.chat.id, id, tablet, connection.signal);
  connection.abort();
  assert.equal(h.record(id).joined, undefined, 'its connection closed: it left');
  assert.equal(h.log.start(h.chat.id, tablet, undefined, id), id, 'its next line names the running call: in again, no second call');
  assert.deepEqual(h.record(id).joined?.map((device) => device.name), ['Tablet']);
  h.log.end(id, tablet.key); // the person hung up there (review: its late line sent after the end)
  assert.equal(h.log.start(h.chat.id, tablet, undefined, id), id, 'a late line still belongs to the call');
  assert.equal(h.record(id).joined, undefined, 'but the device stays out: no member nobody can end');
  assert.equal(h.log.start(h.chat.id, LAPTOP, undefined, id), id, 'the laptop that left with calls.end too');
  assert.equal(h.record(id).joined, undefined);
  h.log.joinDevice(h.chat.id, id, tablet); // its Join brings it back
  assert.deepEqual(h.record(id).joined?.map((device) => device.name), ['Tablet']);
});

test('join across PCs: a device here joins a call another PC holds (a guest) by a note, never by writing that row; the row naming it the holder makes this PC the writer', () => {
  const h = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true });
  Object.assign(h.services, { devices: { online: (id: string) => id === 'dev_server' } });
  const told: string[] = [];
  h.log.onStart((_chat, callId) => told.push(`start ${callId}`));
  const far: CallRecord = { id: 'call_far', participant: 'device:dev_phone', name: 'Pixel', pc: 'dev_server', startedAt: h.clock.now(), lines: [] };
  const row = h.chats.send({ conversationId: h.chat.id, body: 'Call from Pixel', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Pixel' }, call: far } });
  const sync = (change: (record: CallRecord) => CallRecord) => writeCallRow(h.services as RuntimeServices, row.id, change); // as the other PC's write arrives
  const notes = () => h.chats.messages(h.chat.id, { limit: 50 }).filter((m) => m.meta.status?.details?.callId === 'call_far').map((m) => [m.body, m.meta.status?.details?.device]);
  const written = JSON.stringify(h.record('call_far'));
  assert.equal(h.log.joinDevice(h.chat.id, 'call_far', PC), 'dev_book/device:pc');
  assert.equal(JSON.stringify(h.record('call_far')), written, 'the other PC\'s row is not written here');
  assert.deepEqual(notes(), [['laptop joined the call', { participant: 'device:pc', name: 'laptop', pc: 'dev_book', person: 'Gerd' }]], 'the note the holder PC applies');
  assert.equal(h.log.start(h.chat.id, PC, undefined, 'call_far'), 'call_far', 'its lines go into that call');
  sync((record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'laptop', pc: 'dev_book' }] })); // the holder applied the note
  sync((record) => ({ ...record, participant: 'device:pc', name: 'laptop', pc: 'dev_book', joined: undefined })); // the phone left there
  assert.equal(h.log.holder('call_far'), 'dev_book/device:pc', 'this PC writes the call now');
  assert.deepEqual(told, ['start call_far']);
  h.say('Jetzt hier', of('call_far'));
  assert.equal(h.record('call_far').lines.at(-1)?.text, 'Jetzt hier');
  h.log.end('call_far', PC.key);
  assert.ok(h.record('call_far').endedAt !== undefined, 'the last device');

  const two = h.chats.send({ conversationId: h.chat.id, body: 'Call from Pixel', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Pixel' }, call: { ...far, id: 'call_two', lines: [] } } });
  h.log.joinDevice(h.chat.id, 'call_two', PC);
  writeCallRow(h.services as RuntimeServices, two.id, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'laptop', pc: 'dev_book' }] })); // applied there
  h.log.stop();
  assert.equal(new CallLog(() => h.services as RuntimeServices).endLeftOpen(), 1);
  const last = h.chats.messages(h.chat.id, { limit: 50 }).at(-1)!;
  assert.deepEqual([last.body, last.meta.status?.details?.callId, last.meta.status?.details?.left], ['laptop left the call', 'call_two', true], 'after a stop this PC\'s device leaves by note');
  assert.equal(h.record('call_two').endedAt, undefined, 'the call is the other PC\'s');
});

test('join notes on the PC that holds the call: a synced join or leave changes the row\'s devices; a note of a call held elsewhere changes nothing here', () => {
  const h = setup();
  const id = h.log.start(h.chat.id, PC);
  const office = { participant: 'device:pc', name: 'office-pc', pc: 'dev_server' };
  const synced = (callId: string, left: boolean) => h.chats.send({ conversationId: h.chat.id, body: 'x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'x', details: { callId, device: office, ...(left ? { left: true } : {}) } } } });
  synced(id, false);
  synced(id, false);
  assert.deepEqual(h.record(id).joined, [office], 'once');
  synced(id, true);
  assert.equal(h.record(id).joined, undefined);
  h.log.end(id, PC.key);
  synced(id, false); // a join that arrives after the end
  assert.deepEqual([h.record(id).joined, h.record(id).endedAt !== undefined], [undefined, true], 'the ended call stays ended');
});

test('join: the holder leaving with only a device on another PC in hands the call to that PC when it is reachable, else ends it', () => {
  const h = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true });
  let online = true;
  Object.assign(h.services, { devices: { online: (id: string) => online && id === 'dev_server' } });
  const ends: string[] = [];
  h.log.onEnd((_chat, callId, handOver) => ends.push(`${callId} ${handOver}`));
  const id = h.log.start(h.chat.id, PC);
  const rowId = h.chats.messages(h.chat.id, { limit: 10 }).find((m) => callRecord(m)?.id === id)!.id;
  writeCallRow(h.services as RuntimeServices, rowId, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'office-pc', pc: 'dev_server' }] })); // that PC's guest joined
  h.log.end(id, PC.key);
  assert.deepEqual([h.record(id).pc, h.record(id).participant, h.record(id).name, h.record(id).joined, h.record(id).endedAt], ['dev_server', 'device:pc', 'office-pc', undefined, undefined]);
  assert.deepEqual(ends, [`${id} false`], 'it left this PC without an end');
  online = false;
  const next = h.log.start(h.chat.id, PC);
  const nextRow = h.chats.messages(h.chat.id, { limit: 10 }).find((m) => callRecord(m)?.id === next)!.id;
  writeCallRow(h.services as RuntimeServices, nextRow, (record) => ({ ...record, joined: [{ participant: 'device:pc', name: 'office-pc', pc: 'dev_server' }] }));
  h.log.end(next, PC.key);
  assert.ok(h.record(next).endedAt !== undefined, 'nobody reachable takes it: it ends');
});

test('the row says whose app draws the recording sign, and it follows the call to its next holder', () => {
  const h = setup();
  new DevicesRepo(h.db).upsert({ id: 'dev_book', name: 'laptop', kind: 'pc', role: 'home', fingerprint: 'fp_book', addresses: [], caps: {}, status: 'online', self: true });
  Object.assign(h.services, { devices: { online: () => true } });
  for (const signs of [true, undefined] as const) {
    const id = h.log.start(h.chat.id, { ...PC, signs: true });
    assert.equal(h.record(id).signs, 'dev_book/device:pc', 'the holder by its name');
    h.log.joinDevice(h.chat.id, id, { ...PHONE_DEVICE, ...(signs ? { signs } : {}) });
    assert.equal(h.record(id).joined?.[0]?.signs, signs);
    h.log.end(id, PC.key);
    assert.deepEqual([callHolder(h.record(id)), h.record(id).signs], ['dev_book/device:dev_phone', signs && 'dev_book/device:dev_phone'], 'handed on here');
    const office = { participant: 'device:pc', name: 'office-pc', pc: 'dev_server', ...(signs ? { signs } : {}) };
    h.chats.send({ conversationId: h.chat.id, body: 'x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'x', details: { callId: id, device: office } } } });
    h.log.end(id, PHONE_DEVICE.key);
    assert.deepEqual([callHolder(h.record(id)), h.record(id).signs], ['dev_server/device:pc', signs && 'dev_server/device:pc'], 'handed to another PC');
    writeCallRow(h.services as RuntimeServices, h.chats.messages(h.chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === id)!.id, (record) => ({ ...record, endedAt: h.clock.now() }));
  }
});

test('a page that says it only now signs its legs that stand: in the row here, by a note to the PC that holds the call', () => {
  const h = setup();
  const s = h.services as RuntimeServices;
  const id = h.log.start(h.chat.id, PC);
  h.log.joinDevice(h.chat.id, id, PHONE_DEVICE);
  assert.deepEqual([h.record(id).signs, h.record(id).joined?.[0]?.signs], [undefined, undefined]);
  h.log.showsRecording({ ...PC, signs: true });
  h.log.showsRecording({ ...PHONE_DEVICE, signs: true });
  assert.deepEqual([h.record(id).signs, h.record(id).joined?.[0]?.signs], [callHolder(h.record(id)), true]);
  h.log.end(id);
  const notes = () => h.chats.messages(h.chat.id, { limit: 100 }).map((m) => m.meta.status?.details).filter((details) => details?.callId === 'call_far').map((details) => (details!.device as { signs?: true }).signs);
  const far: CallRecord = { id: 'call_far', participant: 'device:pc', name: 'office-pc', pc: 'dev_server', startedAt: h.clock.now(), lines: [] };
  const row = h.chats.send({ conversationId: h.chat.id, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call: far } });
  h.log.joinDevice(h.chat.id, 'call_far', PC);
  const me = { participant: 'device:pc', name: 'laptop' };
  writeCallRow(s, row.id, (record) => ({ ...record, joined: [me] }));
  h.log.showsRecording({ ...PC, signs: true });
  assert.deepEqual(notes(), [undefined], 'an older app holds the call: it would not write it');
  writeCallRow(s, row.id, (record) => ({ ...record, signs: 'dev_server/device:pc' }));
  h.log.showsRecording({ ...PC, signs: true });
  assert.deepEqual(notes(), [undefined, true]);
  writeCallRow(s, row.id, (record) => ({ ...record, joined: [{ ...me, signs: true }] }));
  h.log.showsRecording({ ...PC, signs: true });
  assert.deepEqual(notes(), [undefined, true], 'once');
});

test('rpc: the person\'s second device joins and gets the sound, the first stays in quiet; a start without the call\'s id (a line) never takes the sound back, its Join does', async (t) => {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_jonas', 'Jonas'));
  const timers = fakeTimers();
  createCalls(f.services as RuntimeServices, { timers });
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const owner = new TestClient(f.server, OWNER);
  const phone = new TestClient(f.server, PHONE);
  const record = (id: string) => f.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((call) => call?.id === id)!;
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  assert.deepEqual(bare(await phone.call('calls.start', { conversationId: chat.id, join: true })), { callId, holder: '/device:dev_phone' }, 'an older page\'s join flag changes nothing');
  assert.deepEqual(bare(await phone.call('calls.start', { conversationId: chat.id, callId })), { callId, holder: '/device:dev_phone' });
  assert.deepEqual(bare(await phone.call('calls.start', { conversationId: chat.id })), { callId, holder: '/device:dev_phone' }, 'the voice conversation\'s own start finds it');
  assert.deepEqual(bare(await owner.call('calls.start', { conversationId: chat.id })), { callId, holder: '/device:pc', joined: true, own: true }, 'the PC is in, quiet: the sound is on the person\'s phone');
  assert.deepEqual(record(callId).joined?.map((device) => device.participant), ['device:pc']);
  assert.deepEqual(bare(await owner.call('calls.start', { conversationId: chat.id, callId })), { callId, holder: '/device:pc' }, 'its Join takes the sound back');
  assert.deepEqual(record(callId).joined?.map((device) => device.participant), ['device:dev_phone']);
  phone.detach();
  timers.run(); // its closed connection waits for it first (3.1.237)
  assert.deepEqual([record(callId).joined, record(callId).endedAt], [undefined, undefined], 'only the quiet phone left');
  await owner.call('calls.end', { callId });
  assert.ok(record(callId).endedAt !== undefined);
});

test('rpc: a group start without flags: the person\'s second device gets the sound, the first stays in quiet – nobody is evicted', async (t) => {
  const table = s1Table(); calls(table);
  const f = rpcFixture({ table }); t.after(f.cleanup);
  f.org.add(agent('ag_alex', 'Alex')); f.org.add(agent('ag_sam', 'Sam'));
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_alex', 'ag_sam'], createdBy: HUMAN_ID });
  const owner = new TestClient(f.server, OWNER); const phone = new TestClient(f.server, PHONE);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  const joined = await phone.call<{ callId: string; joined?: boolean }>('calls.start', { conversationId: chat.id });
  assert.equal(joined.callId, callId); assert.equal(joined.joined, undefined);
  const record = f.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((call) => call?.id === callId)!;
  assert.equal(record.participant, 'device:dev_phone');
  assert.deepEqual(record.joined?.map((d) => d.participant), ['device:pc']);
});

test('a phone whose link closed and came back within the grace keeps its call (3.1.237: S9 call ended 17 s in when its direct link was dialed again)', () => {
  const h = setup();
  const S9 = { ...PHONE_DEVICE, personId: ME }; // the person's phone, as its connection proves it (a leg that is no person leaves at once)
  const first = new AbortController();
  const id = h.log.start(h.chat.id, S9, first.signal);
  first.abort(); // the link closed ...
  assert.equal(h.record(id).endedAt, undefined, 'the call waits');
  assert.equal(h.timers.pending(), 1);
  const second = new AbortController();
  assert.equal(h.log.start(h.chat.id, S9, second.signal, id), id, '... and the device\'s next request comes on its new link: the same call');
  assert.equal(h.timers.pending(), 0, 'the wait is over');
  h.timers.run();
  assert.equal(h.record(id).endedAt, undefined, 'still running after the old wait would have ended it');
  second.abort(); // the new link closes for good
  h.timers.run();
  assert.ok(h.record(id).endedAt !== undefined, 'the new link ends the call as before');
});

test('a hang-up or a take clears the wait of a closed connection: nothing ends later', () => {
  const h = setup();
  const link = new AbortController();
  const id = h.log.start(h.chat.id, { ...PHONE_DEVICE, personId: ME }, link.signal);
  link.abort();
  assert.equal(h.timers.pending(), 1);
  h.log.end(id, PHONE_DEVICE.key); // calls.end
  assert.equal(h.timers.pending(), 0);
  assert.ok(h.record(id).endedAt !== undefined);
});

/** 3.1.237: a call of the person's phone in which nobody speaks – only the phone's link is closed and dialed again. */
function silentPhoneCall(t: { after(fn: () => void): void }) {
  const table = s1Table(); calls(table);
  const f = rpcFixture({ table }); t.after(f.cleanup);
  f.org.add(agent('ag_jonas', 'Jonas'));
  const timers = fakeTimers();
  createCalls(f.services as RuntimeServices, { timers });
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID });
  const record = (id: string) => f.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((call) => call?.id === id)!;
  return { f, timers, chat, record, link: new TestClient(f.server, PHONE) };
}

test('rpc: a phone\'s new connection takes its silent call up – no spoken line, no calls.start – and the call outlives the grace', async (t) => {
  const s = silentPhoneCall(t);
  const { callId } = await s.link.call<{ callId: string }>('calls.start', { conversationId: s.chat.id });
  s.link.detach(); // the app killed the direct link that did not answer within 2 s ...
  assert.equal(s.timers.pending(), 1, 'the call waits for the phone');
  const again = new TestClient(s.f.server, PHONE); // ... and dialed again at once; it sends nothing into the call
  assert.equal(s.timers.pending(), 0, 'the new connection took the leg up');
  s.timers.run(); // 30 s and 1 ms of silence later
  assert.equal(s.record(callId).endedAt, undefined, 'the call is still running');
  again.detach(); // the phone leaves for good
  s.timers.run();
  assert.ok(s.record(callId).endedAt !== undefined, 'the last connection of the device closing still ends the call after the grace');
});

test('rpc: on a network change the phone\'s new connection comes up before its old one is found dead – the call goes on with the new one', async (t) => {
  const s = silentPhoneCall(t);
  const { callId } = await s.link.call<{ callId: string }>('calls.start', { conversationId: s.chat.id });
  const again = new TestClient(s.f.server, PHONE); // the new link is up first ...
  assert.equal(s.timers.pending(), 0, 'nothing waits yet');
  s.link.detach(); // ... then the PC notices the old socket is dead
  assert.equal(s.timers.pending(), 0, 'the leg went on with the new connection at once');
  s.timers.run();
  assert.equal(s.record(callId).endedAt, undefined, 'the call outlives the grace');
  again.detach(); // the phone leaves for good
  s.timers.run();
  assert.ok(s.record(callId).endedAt !== undefined, 'its last connection closing still ends the call after the grace');
});

test('rpc: a phone that never comes back leaves its call after the grace; another device\'s new connection does not keep it', async (t) => {
  const s = silentPhoneCall(t);
  const { callId } = await s.link.call<{ callId: string }>('calls.start', { conversationId: s.chat.id });
  s.link.detach();
  const other = new TestClient(s.f.server, { kind: 'device', deviceId: 'dev_other' }); // a different device connects: not this leg's link
  assert.equal(s.timers.pending(), 1, 'still waiting for the phone');
  s.timers.run();
  assert.ok(s.record(callId).endedAt !== undefined, 'the grace is over: the call ends');
  other.detach();
});
