// B-081: realtime voice (src/runtime/calls/realtime/session.ts) with a call it takes, against a fake engine: opening with
// an agent's ring in a 1:1 answers it – the voice speaks as the caller and is told to open with its line; another device
// opening the same call does not evict the running voice (calls v3: it joins the call there) unless the holder's own person
// moves it (`move`) – then the first session ends TAKEN_OVER; a session whose call row shows another holder
// (also by sync) ends TAKEN_OVER. A ring in a chat with more agents is the voice conversation's: realtime refuses before
// it takes anything. A start that fails (no key, provider down) leaves the ring ringing, so the voice conversation's take
// still answers it; a ring that rang out while the provider connected closes the engine.
// Owns: these assertions only. Never: a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { RING_MS, TAKEN_OVER, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { RealtimeCalls } from '../../../src/runtime/calls/realtime/session.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import type { VoiceEngine, VoiceEngineConfig } from '../../../src/runtime/calls/realtime/engine.ts';
import { agent, harness } from '../chat/harness.ts';

const timers: Timers = { set: () => 0, clear: () => undefined };
const PC = { key: 'pc', name: 'Office PC', personId: 'user:1' }; // the person the connection proves (rpc/handlers/calls.ts callDevice)

function setup(options: { group?: boolean; key?: string | null; beforeOpen?: () => void } = {}) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = options.group
    ? h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ben' })
    : h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const account = { id: 'acc_oai', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 };
  const key = options.key === null ? undefined : options.key ?? 'sk-test';
  Object.assign(h.services, {
    accounts: { list: () => [account], get: (id: string) => id === account.id ? account : undefined, apiKey: async () => key },
    catalog: { list: () => [{ provider: 'openai', model: 'gpt-realtime-mini', accounts: [] }] },
    settings: { get: () => ({ profile: { name: 'Gerd' }, routing: { allowPaidFallback: true } }) },
  });
  const services = h.services as RuntimeServices;
  const opened: Array<{ config: VoiceEngineConfig; texts: Array<{ text: string; respond?: boolean }>; closed: boolean }> = [];
  const engine: VoiceEngine = {
    id: 'fake',
    open: async (config) => {
      const session = { config, texts: [] as Array<{ text: string; respond?: boolean }>, closed: false };
      opened.push(session);
      options.beforeOpen?.();
      return { sendAudio() {}, interrupt() {}, inform() {}, redirect() {}, setQuiet() {}, addText: (_role, text, opts) => { session.texts.push({ text, respond: opts?.respond }); }, close: () => { session.closed = true; } };
    },
  };
  const log = new CallLog(() => services);
  const voices = new VoiceCalls({ services: () => services, log, fetch: () => Promise.reject(new Error('no network')), connect: (() => { throw new Error('no socket'); }) as never, socketEngine: () => engine });
  const realtime = new RealtimeCalls({ services: () => services, log, timers, voices: () => voices });
  const ring: CallRecord = { id: 'call_ring', participant: 'agent:ag_ava', name: 'Ava', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ava', why: 'Logo', say: 'Gerd, kurz zum Logo.', until: h.clock.now() + RING_MS } };
  const row = h.chats.send({ conversationId: chat.id, body: 'Ava calls: Logo', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ava calls: Logo' }, call: ring } });
  const record = () => callRecord(h.chats.message(row.id)!)!;
  return { ...h, services, chat, opened, log, realtime, row, record };
}

test('open with a ring in a 1:1: it answers as the caller and opens with its line', async () => {
  const h = setup();
  h.org.require('ag_ava').voice = { name: 'cedar', speed: 1.15 };
  const opened = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  assert.equal(opened.agentId, 'ag_ava');
  assert.match(h.opened[0].config.instructions, /I am Ava/);
  assert.equal(h.opened[0].config.speed, 1.15, 'an answered ring uses the agent’s speech speed too');
  // Calls rebuilt (07.12.2026): the opening line goes through the voice seam's tell.
  assert.equal(h.opened[0].texts.length, 1);
  assert.equal(h.opened[0].texts[0].respond, true);
  assert.match(h.opened[0].texts[0].text, /I say it now[\s\S]*\n"Gerd, kurz zum Logo\."$/);
  assert.deepEqual([h.record().participant, h.record().ring?.answeredAt], ['device:pc', h.clock.now()]);
});

// 21.1.69 (Vera's MUST on e01d72a10): the phone's realtime start asks `there`. It is the start that answers the ring, so the opening
// line is told by it – a first ask beside it would have answered the ring before and left the voice without its line.
test('open `there`: a ring of another reachable PC is refused before anything opens (naming it); the ring of this PC is answered and opens with its line', async () => {
  const h = setup();
  Object.assign(h.services, { devices: { online: (id: string) => id === 'dev_server' } });
  writeCallRow(h.services, h.row.id, (record) => ({ ...record, pc: 'dev_server' }));
  await assert.rejects(h.realtime.open(h.chat.id, PC, undefined, 'call_ring', true), (error: unknown) => (error as { code?: string }).code === 'conflict' && (error as { details?: { rang?: string } }).details?.rang === 'dev_server');
  assert.equal(h.opened.length, 0, 'no provider session was opened for a ring that is not this PC\'s');
  assert.equal(h.record().participant, 'agent:ag_ava', 'the ring is untouched');
  writeCallRow(h.services, h.row.id, (record) => { const { pc: _pc, ...rest } = record; return rest; }); // it rang here
  await h.realtime.open(h.chat.id, PC, undefined, 'call_ring', true);
  assert.equal(h.opened[0].texts.length, 1, 'the voice that answers the ring is told to open with the caller\'s line');
  assert.match(h.opened[0].texts[0].text, /"Gerd, kurz zum Logo\."$/);
  assert.equal(h.record().ring?.answeredAt, h.clock.now());
});

test('another person\'s device joins beside: the running voice stays, nobody is evicted', async () => {
  const h = setup();
  const first = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  await assert.rejects(h.realtime.open(h.chat.id, { key: 'dev_other', name: 'Other', personId: 'user:2' }, undefined, 'call_ring'), /you are in the call/, 'another person cannot take it');
  assert.equal((await h.realtime.pull(first.sessionId, 'pc', 0, AbortSignal.abort())).closed, undefined, 'the first session runs on');
  assert.equal(h.opened[0].closed, false);
  assert.equal(h.record().participant, 'device:pc', 'the holder stays');
  assert.deepEqual(h.record().joined?.map((leg) => leg.participant), ['device:dev_other'], 'in the call, without its voice');
});

test('3.1.182: the same person joins on another device and the voice comes along – the first session ends TAKEN_OVER, here or when the synced row shows another holder', async () => {
  const h = setup();
  const first = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  const second = await h.realtime.open(h.chat.id, { key: 'dev_phone', name: 'Pixel', personId: 'user:1' }, undefined, 'call_ring');
  assert.deepEqual(await h.realtime.pull(first.sessionId, 'pc', 0), { events: [], next: 0, closed: TAKEN_OVER });
  assert.equal(h.opened[0].closed, true);
  assert.equal(h.opened[1].texts.length, 0, 'a takeover opens with no line');
  assert.equal(h.record().participant, 'device:dev_phone');
  await assert.rejects(h.realtime.open(h.chat.id, PC), /already runs in this chat/, 'without the call no second session opens');

  writeCallRow(h.services, h.row.id, (record) => ({ ...record, participant: 'device:pc', name: 'Server PC', pc: 'dev_server' })); // another PC took it
  assert.equal((await h.realtime.pull(second.sessionId, 'dev_phone', 0)).closed, TAKEN_OVER);
  assert.equal(h.record().endedAt, undefined, 'the call goes on there');
});

test('a take by calls.start first, then the voice: the new holder opens it, and the next join of the person ends it', async () => {
  const h = setup();
  const phone = { key: 'dev_phone', name: 'Pixel', personId: 'user:1' };
  const first = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  h.log.attach(h.chat.id, 'call_ring', phone, { handoff: true }); // the call button's Join
  assert.equal((await h.realtime.pull(first.sessionId, 'pc', 0)).closed, TAKEN_OVER);
  const second = await h.realtime.open(h.chat.id, phone, undefined, 'call_ring');
  assert.equal(h.opened[1].closed, false);
  h.log.attach(h.chat.id, 'call_ring', PC, { handoff: true });
  assert.equal((await h.realtime.pull(second.sessionId, 'dev_phone', 0)).closed, TAKEN_OVER, 'it does not run on beside the new holder');
});

test('7.1.16: a joined device of another person that names no call gets no realtime voice; the holder still gets it', async () => {
  const h = setup();
  const other = { key: 'dev_other', name: 'Other', personId: 'user:2' };
  h.log.attach(h.chat.id, 'call_ring', PC);
  h.log.attach(h.chat.id, 'call_ring', other, { handoff: true });
  assert.deepEqual(h.record().joined?.map((leg) => leg.participant), ['device:dev_other']);
  await assert.rejects(h.realtime.open(h.chat.id, other), /you are in the call/);
  assert.equal(h.opened.length, 0, 'no provider session beside the holder\'s');
  await h.realtime.open(h.chat.id, PC);
  assert.equal(h.opened.length, 1);
});

test('7.1.16: the person\'s quiet device that names no call gets no realtime voice; the device they took the call to does', async () => {
  const h = setup();
  const phone = { key: 'dev_phone', name: 'Pixel', personId: 'user:1' };
  h.log.attach(h.chat.id, 'call_ring', PC);
  h.log.attach(h.chat.id, 'call_ring', phone, { handoff: true });
  assert.deepEqual([h.record().participant, h.record().joined?.map((leg) => [leg.participant, leg.quiet])], ['device:dev_phone', [['device:pc', true]]]);
  await assert.rejects(h.realtime.open(h.chat.id, PC), /you are in the call/);
  assert.equal(h.opened.length, 0);
  await h.realtime.open(h.chat.id, phone);
  assert.equal(h.opened.length, 1);
});

// Calls rebuilt (07.12.2026): this test asserted the old refusal ("several agents" – the voice conversation took such a ring).
test('a ring in a chat with more agents: the voice speaks as the caller for the whole team and names the others', async () => {
  const h = setup({ group: true });
  const opened = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  assert.equal(opened.agentId, 'ag_ava', 'the caller, not the chat\'s lead');
  assert.equal(h.opened.length, 1);
  assert.match(h.opened[0].config.instructions, /I am Ava/);
  assert.match(h.opened[0].config.instructions, /This call has more agents: Ben/);
  assert.deepEqual([h.record().participant, h.record().ring?.answeredAt], ['device:pc', h.clock.now()], 'the ring is answered');
});

test('a realtime start that fails leaves the ring ringing: the voice conversation\'s take still answers it', async () => {
  const noKey = setup({ key: null });
  await assert.rejects(noKey.realtime.open(noKey.chat.id, PC, undefined, 'call_ring'), /needs the API key/);
  assert.deepEqual([noKey.record().participant, noKey.record().ring?.answeredAt], ['agent:ag_ava', undefined]);
  assert.equal(noKey.log.attach(noKey.chat.id, 'call_ring', PC).taken?.answered, true, 'the fallback answers – the opening line follows');

  let late: ReturnType<typeof setup> | undefined;
  late = setup({ beforeOpen: () => late!.clock.advance(RING_MS + 1) }); // the ring rang out while the provider connected
  await assert.rejects(late.realtime.open(late.chat.id, PC, undefined, 'call_ring'), /already ended/);
  assert.equal(late.opened[0].closed, true, 'the engine closes');
  assert.equal(late.record().ring?.answeredAt, undefined);
});

// The old realtime voice may finish sending its last recording pieces after this same device has pressed Join again.
for (const stay of [undefined, 'first']) test('7.1.36: late close of a recorded call spares the next stay (before: ' + (stay ?? 'no stay') + ')', async () => {
  const h = setup();
  if (stay) h.log.attach(h.chat.id, 'call_ring', { ...PC, stay }, { handoff: true });
  const first = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  await h.realtime.pull(first.sessionId, 'pc', 0, AbortSignal.abort());
  h.log.attach(h.chat.id, 'call_ring', { ...PC, stay: 'next' }, { handoff: true });
  const me = h.log.who('pc');
  assert.equal(h.record().stays?.[me], 'next');
  h.realtime.close(first.sessionId, 'pc');
  assert.equal(h.opened[0].closed, true);
  assert.equal(h.record().endedAt, undefined);
  assert.equal(h.log.holder('call_ring'), me);
  assert.equal(h.record().out?.includes('next') ?? false, false);
  h.log.hangUp('call_ring', 'pc', 'next');
  assert.ok(h.record().endedAt);
});

test('7.1.36: close still hangs up the same stay that opened realtime voice', async () => {
  const h = setup();
  h.log.attach(h.chat.id, 'call_ring', { ...PC, stay: 'first' }, { handoff: true });
  const voice = await h.realtime.open(h.chat.id, PC, undefined, 'call_ring');
  h.realtime.close(voice.sessionId, 'pc');
  assert.ok(h.record().endedAt);
});

test('7.1.36: an older open cannot claim a new stay while the provider connects', async () => {
  const h = setup({ beforeOpen: () => { h.log.attach(h.chat.id, 'call_ring', { ...PC, stay: 'next' }, { handoff: true }); } });
  h.log.attach(h.chat.id, 'call_ring', { ...PC, stay: 'first' }, { handoff: true });
  await assert.rejects(h.realtime.open(h.chat.id, PC, undefined, 'call_ring'), (error: Error) => error.message === TAKEN_OVER);
  assert.equal(h.record().stays?.[h.log.who('pc')], 'next');
  assert.equal(h.record().endedAt, undefined);
});
