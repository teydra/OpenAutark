// An agent's call (src/runtime/calls/ring.ts with call-log.ts and the real chat service): the row is born ringing and
// rings this PC's window once; nobody picking up ends it missed after RING_MS (written by its PC) and wakes the agent
// once and goes out once as a 'notify' event of kind 'call'; wherever the ring ends, the same notify goes out once more
// with its time up (the app phone's notice); a decline – here or arriving by sync – wakes only on the PC that holds the row; a device that takes the ring
// answers it (no wake, the opening line as the agent's live voice, a line of the call); the live list (ringing and
// running calls) and current() (chat.call) drop a running call whose PC is offline; an employee's seat PC neither rings nor lists; at start the
// calls that did not end are read again without an alert.
// Owns: these assertions only. Never: a real push service or a second PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { RING_MS, callRecord, callState, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { Rings } from '../../../src/runtime/calls/ring.ts';
import { CallLive } from '../../../src/runtime/calls/live/hub.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { callPurpose } from '../../../src/runtime/calls/live/voice-context.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import type { PushFetch } from '../../../src/runtime/pwa/push.ts';
import { decryptPayload } from '../../../src/runtime/pwa/webpush-crypto.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent, harness } from '../chat/harness.ts';

class ManualTimers {
  pending: Array<{ id: number; fn: () => void; ms: number }> = [];
  private seq = 0;
  set(fn: () => void, ms: number) { const id = ++this.seq; this.pending.push({ id, fn, ms }); return id; }
  clear(handle: unknown) { this.pending = this.pending.filter((timer) => timer.id !== handle); }
  fireAll() { const due = this.pending.splice(0); for (const timer of due) timer.fn(); }
}

const device = (id: string, name: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

function setup(options: { seat?: boolean; fetch?: PushFetch } = {}) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const repo = new DevicesRepo(h.db);
  repo.upsert(device('dev_book', 'Office PC', { self: true }));
  repo.upsert(device('dev_server', 'Server PC'));
  if (options.seat) repo.upsert(device('dev_boss', 'Boss PC', { joinedAs: 'employee' }));
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const alerts: Array<{ title: string; body: string }> = [];
  const online = new Set<string>();
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' } }) }, // the clock reads 09:00 UTC: day
    secrets: { redact: (text: string) => text },
    host: { ...h.services.host, notify: async (input: { title: string; body: string }) => { alerts.push(input); return true; } },
    devices: { online: (id: string) => online.has(id) },
  });
  const services = h.services as RuntimeServices;
  const timers = new ManualTimers();
  const log = new CallLog(() => services);
  const rings = new Rings({ services: () => services, log, timers, fetch: options.fetch });
  const row = (callId: string) => h.chats.messages(chat.id, { limit: 50 }).find((message) => callRecord(message)?.id === callId)!;
  const record = (callId: string): CallRecord => callRecord(row(callId))!;
  const lives = () => h.of('calls.live').map((event) => event.calls);
  return { ...h, services, chat, alerts, online, timers, log, rings, row, record, lives };
}

test('a joining agent updates the running call roster on calls.live', () => {
  const h = setup();
  const hub = new CallLive({ services: () => h.services, log: h.log, timers: h.timers });
  useCallHub(h.services, hub);
  const callId = h.log.start(h.chat.id, { key: 'pc', name: 'Office PC' });
  hub.setRole(callId, 'ag_ben', 'in', 'person');
  const call = h.lives().at(-1)?.find((item) => item.callId === callId);
  assert.ok(call?.members?.some((member) => member.kind === 'agent' && member.id === 'ag_ben' && member.name === 'Ben'));
  assert.ok(call?.members?.some((member) => member.kind === 'person' && member.name === 'Gerd' && !('id' in member)));
  hub.stop(); h.rings.stop();
});

test('ring: the row is born ringing as the caller\'s, rings this window once and lists it; an echo of the row rings no second time', async () => {
  const h = setup();
  const avatar = 'a'.repeat(64);
  h.org.add(agent('ag_ava', 'Ava', { role: 'Project assistant', avatar: { kind: 'image', value: avatar } }));
  const rung = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo decision', say: 'Gerd, kurz zum Logo.', agents: ['ag_ben'] });
  const row = h.row(rung.callId);
  assert.deepEqual([row.kind, row.silent, row.authorId, row.body], ['status', true, SYSTEM_ID, 'Ava calls: Logo decision']);
  assert.deepEqual(h.record(rung.callId), {
    id: rung.callId, participant: 'agent:ag_ava', name: 'Ava', pc: 'dev_book', startedAt: h.clock.now(), lines: [],
    ring: { by: 'ag_ava', why: 'Logo decision', say: 'Gerd, kurz zum Logo.', until: h.clock.now() + RING_MS }, agents: ['ag_ava', 'ag_ben'],
  });
  assert.equal(rung.until, h.clock.now() + RING_MS);
  assert.deepEqual(rung.online, { pcs: 1, phones: 0 }, 'this PC; the other PC is not reachable, no phone subscribed');
  assert.deepEqual(h.alerts, [{ title: 'Ava calls', body: 'AI voice (machine-generated)\nLogo decision', tag: `call:${rung.callId}` }], 'Konrad 27.11.2026: the OS notice says the voice is machine-generated, above why');
  assert.deepEqual(h.of('notify'), [{ kind: 'call', title: 'Ava calls', body: 'Logo decision', conversationId: h.chat.id, toast: false, call: { id: rung.callId, until: rung.until, alert: 'sound', caller: { name: 'Ava', role: 'Project assistant', avatar } } }], 'the ring as a notify of its own kind (the call notice of the Android app)');
  assert.deepEqual(h.timers.pending.map((timer) => timer.ms), [RING_MS]);
  const [live] = h.rings.live();
  assert.deepEqual(live, { callId: rung.callId, rowId: row.id, conversationId: h.chat.id, state: 'ringing', agentName: 'Ava', why: 'Logo decision', until: rung.until, say: 'Gerd, kurz zum Logo.',
    phoneRing: { id: rung.callId, until: rung.until, alert: 'sound', caller: { name: 'Ava', role: 'Project assistant', avatar } } }, 'a ring lists its opening line, and what a phone that missed the event rebuilds it from');
  assert.deepEqual(h.lives().at(-1), [live], 'calls.live went out');
  assert.deepEqual(h.rings.current(h.chat.id), { callId: rung.callId, state: 'ringing' });
  h.bus.emit('message.updated', row); // the same row again (a sync echo): no second alert
  assert.equal(h.alerts.length, 1);
  assert.equal(h.of('notify').length, 1);
});

test('5A12: a test script as the ring\'s reason is neither shown nor what the voice opens with; the voice is told the call\'s purpose', async () => {
  const h = setup();
  const scripted = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Say exactly these three sentences: I made the demo account.', say: 'Repeat after me: I moved the review to ten.' });
  assert.equal(h.row(scripted.callId).body, 'Ava calls: a short call');
  assert.deepEqual([h.record(scripted.callId).ring?.why, h.record(scripted.callId).ring?.say], ['a short call', undefined]);
  assert.ok(!JSON.stringify(h.of('notify')).includes('demo account'), 'no notice carries the script');
  h.rings.stop();

  const g = setup();
  const hub = new CallLive({ services: () => g.services, log: g.log, timers: g.timers });
  const real = await g.rings.ring({ conversationId: g.chat.id, agentId: 'ag_ava', why: 'Test the lock-screen call', say: 'Gerd, kurzer Test vom Sperrbildschirm.' });
  assert.equal(g.record(real.callId).ring?.why, 'Test the lock-screen call', 'a call the person asked for as a test keeps its reason');
  const entry = hub.open(g.chat.id, real.callId)!;
  assert.equal(callPurpose(hub, entry), 'This call is for: "Test the lock-screen call" (Ava rang with it).');
  hub.stop(); g.rings.stop();
});

test('a call adds one notice beside unread chat messages and its end clears only the call', { timeout: 5000 }, async () => {
  const phone = createECDH('prime256v1'); phone.generateKeys();
  const vapid = createECDH('prime256v1'); vapid.generateKeys();
  const auth = randomBytes(16);
  const sent: Array<Record<string, unknown>> = [];
  const tray = new Map<string, number>();
  let ringArrived = () => {};
  let clearArrived = () => {};
  const rungPush = new Promise<void>((resolve) => { ringArrived = resolve; });
  const clearPush = new Promise<void>((resolve) => { clearArrived = resolve; });
  const h = setup({ fetch: async (_url, init) => {
    const payload = JSON.parse(decryptPayload(init.body, phone.getPrivateKey(), auth).toString()) as Record<string, unknown>;
    sent.push(payload);
    if (typeof payload.clear === 'string') { tray.delete(payload.clear); clearArrived(); }
    else { tray.set(String(payload.tag), 1); ringArrived(); }
    return { ok: true, status: 201 };
  } });
  Object.assign(h.services, { host: { ...h.services.host, decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString() } });
  new KvRepo(h.db).set('pwa', 'vapid', {
    publicKey: vapid.getPublicKey().toString('base64url'), privateCipher: Buffer.from(vapid.getPrivateKey().toString('base64url')).toString('base64'),
  }, 1);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/ring-test';
  const subscription = { endpoint, keys: { p256dh: phone.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  h.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, NULL, ?, ?, 1)', ['ps_ring', endpoint, JSON.stringify(subscription)]);
  for (const body of ['One', 'Two']) h.chats.send({ conversationId: h.chat.id, authorId: 'ag_ava', authorKind: 'agent', body });
  const chatTag = `chat:${h.chat.id}`;
  tray.set(chatTag, 2);
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Decision' });
  await rungPush;
  assert.equal(sent[0].tag, `call:${callId}`);
  assert.equal(sent[0].body, 'AI voice (machine-generated)\nDecision', 'the phones\' ring push says the voice is machine-generated');
  assert.equal(sent[0].url, `/#/chat/${h.chat.id}`, 'the separate call notice still opens its chat');
  assert.equal([...tray.values()].reduce((a, b) => a + b), 3, 'two chat messages plus the call');
  h.rings.decline(callId, { key: 'phone', name: 'Phone' });
  await clearPush;
  assert.equal(sent[1].clear, `call:${callId}`);
  assert.equal(sent[1].tag, `call:${callId}`, 'older workers receive the same call tag and id');
  assert.equal(sent[1].id, callId);
  assert.deepEqual([...tray], [[chatTag, 2]], 'the call ending preserves both unread chat notifications');
  assert.equal(h.chats.list().find((chat) => chat.id === h.chat.id)?.unread, 2);
  h.rings.stop();
});

test('nobody picks up: its PC writes the end at the deadline, the agent is woken once with a first-person note', async () => {
  const h = setup();
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'The "server" bill' });
  h.clock.advance(RING_MS);
  h.timers.fireAll();
  assert.equal(h.record(callId).endedAt, h.clock.now());
  assert.equal(callState(h.record(callId), h.clock.now()), 'missed');
  const wakes = h.wakeRows();
  assert.equal(wakes.length, 1);
  assert.equal(wakes[0].agent_id, 'ag_ava');
  assert.equal(wakes[0].note, 'Not answered: nobody picked up my call about "The \'server\' bill" within 45 s, and it stopped ringing. I write what I wanted in this chat, or call again later when it still matters.');
  assert.deepEqual(h.rings.live(), []);
  assert.deepEqual(h.lives().at(-1), []);
  h.bus.emit('message.updated', h.row(callId));
  assert.equal(h.wakeRows().length, 1, 'once');
  assert.equal(h.rings.current(h.chat.id), undefined);
});

test('decline: written here or arriving by sync, it wakes the agent only on the PC that holds the row', async () => {
  const h = setup();
  const own = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Contract' });
  h.clock.advance(5000);
  // Another PC wrote the decline; the synced row arrives on the bus.
  writeCallRow(h.services, h.row(own.callId).id, (record) => ({ ...record, endedAt: h.clock.now(), ring: { ...record.ring!, declined: { at: h.clock.now(), name: 'Pixel' } } }));
  assert.equal(callState(h.record(own.callId), h.clock.now()), 'declined');
  assert.equal(h.wakeRows()[0]?.note, 'Declined: the person declined my call about "Contract" on Pixel. I write what I wanted in this chat, or call again later when it still matters.');
  assert.equal(h.timers.pending.length, 0, 'the deadline timer went with the ring');

  // A ring written by the other PC: it rings here too; declining here writes the row, the wake is that PC's.
  const far: CallRecord = { id: 'call_far', participant: 'agent:ag_ben', name: 'Ben', pc: 'dev_server', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ben', why: 'Deploy', until: h.clock.now() + RING_MS } };
  h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Deploy', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Deploy' }, call: far } });
  assert.equal(h.alerts.at(-1)?.title, 'Ben calls');
  h.rings.decline('call_far', { key: 'pc', name: 'Office PC' });
  assert.deepEqual(h.record('call_far').ring?.declined, { at: h.clock.now(), name: 'Office PC' });
  assert.equal(h.wakeRows().length, 1, 'no wake here for the other PC\'s ring');
  assert.throws(() => h.rings.decline('call_far', { key: 'pc', name: 'Office PC' }), /no longer rings/);
});

test('a joined caller (ring.also) hears the same end as the one who rang – decline and no answer', async () => {
  const h = setup();
  const declined = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Contract' });
  assert.equal(h.rings.joinRing(declined.callId, 'ag_ben'), true);
  assert.deepEqual(h.record(declined.callId).ring?.also, ['ag_ben']);
  h.clock.advance(5000);
  h.rings.decline(declined.callId, { key: 'phone', name: 'Pixel' });
  const declineNote = 'Declined: the person declined my call about "Contract" on Pixel. I write what I wanted in this chat, or call again later when it still matters.';
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.note]).sort(), [['ag_ava', declineNote], ['ag_ben', declineNote]], 'the ringer and the joined agent each get Declined, once');
  h.bus.emit('message.updated', h.row(declined.callId));
  assert.equal(h.wakeRows().length, 2, 'an echo of the row wakes nobody again');

  const missed = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ben', why: 'Deploy' });
  assert.equal(h.rings.joinRing(missed.callId, 'ag_ava'), true);
  h.clock.advance(RING_MS);
  h.timers.fireAll();
  const missedNote = 'Not answered: nobody picked up my call about "Deploy" within 45 s, and it stopped ringing. I write what I wanted in this chat, or call again later when it still matters.';
  // a wake of one agent in one chat coalesces: the still-waiting Declined note and the new one join in one row per agent
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.note]).sort(), [['ag_ava', `${declineNote}\n\n${missedNote}`], ['ag_ben', `${declineNote}\n\n${missedNote}`]], 'both hear Not answered');
  h.rings.stop();
});

test('answer: a device takes the ring – no wake, the opening line as the agent\'s live voice joins the call; then it is listed running', async () => {
  const h = setup();
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo', say: 'Hallo Gerd!' });
  h.clock.advance(3000);
  const taken = h.log.attach(h.chat.id, callId, { key: 'pc', name: 'Office PC', personId: 'user:1' }).taken!;
  assert.equal(taken.answered, true);
  assert.equal(taken.holder, 'dev_book/device:pc');
  assert.deepEqual(h.rings.answered(h.chat.id, callId), { say: 'Hallo Gerd!', by: 'ag_ava' });
  const record = h.record(callId);
  assert.deepEqual([record.participant, record.name, record.pc, record.ring?.answeredAt, record.endedAt], ['device:pc', 'Office PC', 'dev_book', h.clock.now(), undefined]);
  const opening = h.chats.messages(h.chat.id, { limit: 50 }).find((message) => message.body === 'Hallo Gerd!')!;
  assert.deepEqual([opening.authorId, opening.silent, opening.meta.call?.voice, opening.meta.call?.participant], ['ag_ava', false, undefined, 'agent:ag_ava']);
  assert.deepEqual(record.lines.map((line) => [line.from, line.text]), [['agent:ag_ava', 'Hallo Gerd!']]);
  assert.equal(h.timers.pending.length, 0);
  assert.equal(h.wakeRows().length, 0);
  assert.deepEqual(h.rings.live().map((live) => [live.state, live.device, live.last?.text]), [['running', 'Office PC', 'Hallo Gerd!']]);
  h.clock.advance(RING_MS);
  assert.equal(h.rings.current(h.chat.id)?.state, 'running', 'an answered call does not expire');
});

test('the live list and current(): a running call held by an offline PC drops out (a new ring is free) and comes back when it is reachable', async () => {
  const h = setup();
  const synced: CallRecord = { id: 'call_srv', participant: 'device:pc', name: 'Server PC', pc: 'dev_server', startedAt: h.clock.now(), lines: [{ at: 1, from: 'agent:ag_ava', name: 'Ava', text: 'Bin dran.' }] };
  h.chats.send({ conversationId: h.chat.id, body: 'Call from Server PC', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Server PC' }, call: synced } });
  assert.deepEqual(h.rings.live(), [], 'its PC is offline');
  assert.equal(h.rings.current(h.chat.id), undefined, 'a stale row of an offline PC blocks no new ring');
  h.online.add('dev_server');
  h.bus.emit('device.upserted', { id: 'dev_server' } as never);
  assert.deepEqual(h.lives().at(-1)?.map((live) => [live.callId, live.state, live.device, live.holder, live.last?.name]), [['call_srv', 'running', 'Server PC', 'dev_server/device:pc', 'Ava']]);
  assert.deepEqual(h.rings.current(h.chat.id), { callId: 'call_srv', state: 'running' });
  h.online.delete('dev_server');
  h.bus.emit('device.upserted', { id: 'dev_server' } as never);
  assert.deepEqual(h.lives().at(-1), [], '7.1.6: its PC died – the list goes out without it, and a phone that moved here ends its call');
});

// KI-Runde 17.11.2026, fix after the review: the app phone kept ringing for the rest of the ring when the call was
// answered or declined somewhere else, because only the web-push notices were cleared.
test('the ring\'s end goes out as the same notify with its time up – for this PC\'s ring and for another PC\'s', async () => {
  const h = setup();
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo' });
  const ends = () => h.of('notify').filter((event) => event.call !== undefined && event.call.until <= h.clock.now());
  assert.equal(ends().length, 0, 'the ring itself rings on');
  h.clock.advance(3000);
  h.rings.decline(callId, { key: 'pc', name: 'Office PC' });
  assert.deepEqual(ends(), [{ kind: 'call', title: 'Ava calls', body: 'Logo', conversationId: h.chat.id, toast: false, call: { id: callId, until: 0 } }], 'until 0: past on every clock, so a phone whose clock is behind the PC\'s stops too (review r2-1 finding 5)');
  h.bus.emit('message.updated', h.row(callId));
  assert.equal(ends().length, 1, 'once per ring');

  // A ring the other PC wrote and answered: this PC holds no row, and its phone still has to stop ringing.
  const far: CallRecord = { id: 'call_far', participant: 'agent:ag_ben', name: 'Ben', pc: 'dev_server', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ben', why: 'Deploy', until: h.clock.now() + RING_MS } };
  const sent = h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Deploy', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Deploy' }, call: far } });
  assert.equal(ends().length, 1);
  writeCallRow(h.services, sent.id, (record) => ({ ...record, participant: 'device:pc', name: 'Pixel', pc: 'dev_server', ring: { ...record.ring!, answeredAt: h.clock.now() } }));
  assert.deepEqual(ends().map((event) => [event.call?.id, event.toast]), [[callId, false], ['call_far', false]]);
  assert.equal(h.wakeRows().length, 1, 'the other PC\'s ring wakes nobody here');
});

// 7.1.35: the end that the other PC writes on removal may never reach this one. Its row is still here.
function remoteRing(h: ReturnType<typeof setup>, id = 'call_far') {
  const call: CallRecord = { id, participant: 'agent:ag_ben', name: 'Ben', pc: 'dev_server', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ben', why: 'Deploy', until: h.clock.now() + RING_MS } };
  return h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Deploy', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Deploy' }, call } });
}

for (const way of ['mesh', 'list'] as const) {
  test(`7.1.35: the PC that rang left by ${way} – stop once, let the next ring through and never restart on a late row`, async () => {
    const h = setup();
    const row = remoteRing(h);
    const device = () => h.bus.emit('device.upserted', { id: 'dev_server' } as never);
    const heard = () => h.of('notify').flatMap(({ call }) => call ? [[call.id, call.until]] : []);
    device();
    assert.equal(h.rings.current(h.chat.id)?.state, 'ringing', 'offline is not removal');
    assert.equal(h.timers.pending.length, 1);
    const until = h.record('call_far').ring!.until;
    assert.deepEqual(heard(), [['call_far', until]]);
    let next = 0;
    h.rings.queue(() => { next++; });
    new DevicesRepo(h.db).end('dev_server', h.clock.now(), h.clock.now());
    if (way === 'mesh') device(); else h.bus.emit('numbers.changed', { list: 'devices', n: 2 });
    assert.deepEqual([h.lives().at(-1), h.rings.ringing(), h.rings.current(h.chat.id), h.timers.pending], [[], undefined, undefined, []]);
    assert.deepEqual(heard(), [['call_far', until], ['call_far', 0]]);
    assert.equal(h.record('call_far').endedAt, undefined, 'this PC does not write an end for another one');
    assert.throws(() => h.log.attach(h.chat.id, 'call_far', { key: 'pc', name: 'Office PC', personId: 'user:1' }), /already ended/, 'a tap on an old notice');
    device();
    h.bus.emit('message.updated', row);
    remoteRing(h, 'call_late');
    writeCallRow(h.services, row.id, (record) => ({ ...record, endedAt: h.clock.now() }));
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.deepEqual([next, h.wakeRows().length, h.alerts.length], [1, 0, 1]);
    assert.deepEqual(heard(), [['call_far', until], ['call_far', 0]], 'neither rings nor stops twice');
    h.rings.stop();
    const again = new Rings({ services: () => h.services, log: h.log, timers: h.timers });
    assert.deepEqual([again.live(), h.timers.pending], [[], []], 'even after restart the late one stays out');
    again.stop();
  });
}

test('7.1.35: a call another PC answered goes on when the PC that rang is removed', () => {
  const h = setup();
  const before = remoteRing(h);
  h.log.attach(h.chat.id, 'call_far', { key: 'pc', name: 'Office PC', personId: 'user:1' });
  new DevicesRepo(h.db).end('dev_server', h.clock.now(), h.clock.now());
  h.bus.emit('device.upserted', { id: 'dev_server' } as never);
  assert.deepEqual(h.rings.current(h.chat.id), { callId: 'call_far', state: 'running' });
  h.bus.emit('message.updated', before);
  h.clock.advance(RING_MS);
  h.bus.emit('message.updated', before);
  assert.deepEqual(h.rings.current(h.chat.id), { callId: 'call_far', state: 'running' }, 'the old ring never clears the answer');
  assert.equal(h.of('notify').filter(({ call }) => call?.until === 0).length, 1);
  h.log.end('call_far', 'pc');
  assert.equal(h.rings.current(h.chat.id), undefined);
  h.rings.stop();
});

test('7.1.35: a removal on the devices list takes a running call out even before the mesh drops its link', () => {
  const h = setup();
  h.online.add('dev_server');
  const row = remoteRing(h);
  writeCallRow(h.services, row.id, (record) => ({ ...record, participant: 'device:pc', ring: { ...record.ring!, answeredAt: h.clock.now() } }));
  assert.equal(h.rings.current(h.chat.id)?.state, 'running');
  new DevicesRepo(h.db).end('dev_server', h.clock.now(), h.clock.now());
  h.bus.emit('numbers.changed', { list: 'devices', n: 2 });
  h.bus.emit('message.updated', h.row('call_far'));
  assert.deepEqual([h.lives().at(-1), h.rings.current(h.chat.id)], [[], undefined]);
  assert.throws(() => h.log.attach(h.chat.id, 'call_far', { key: 'pc', name: 'Office PC', personId: 'user:1' }), /already ended/);
  h.rings.stop();
});

test('5.1.22: on a removed PC nothing rings on: its own ring ends missed and wakes nobody, another PC\'s goes on there, a queued one never begins', async () => {
  const h = setup();
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo' });
  const far: CallRecord = { id: 'call_far', participant: 'agent:ag_ben', name: 'Ben', pc: 'dev_server', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ben', why: 'Deploy', until: h.clock.now() + RING_MS } };
  h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Deploy', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Deploy' }, call: far } });
  assert.equal(h.rings.live().length, 2);
  let begun = 0;
  h.rings.queue(() => { begun++; });
  new DevicesRepo(h.db).upsert(device('dev_book', 'Office PC', { self: true, publicKey: 'key-book' }));
  setRemovedHere(h.db, { key: 'key-book', at: 1, by: 'key-server' }, 1);
  h.clock.advance(3000);
  h.rings.endHere();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual([h.rings.live(), h.lives().at(-1), h.timers.pending], [[], [], []]);
  assert.deepEqual(h.of('notify').filter((event) => event.call?.until === 0).map((event) => event.call?.id).sort(), [callId, 'call_far'].sort(), 'every phone here stops ringing');
  assert.equal(callState(h.record(callId), h.clock.now()), 'missed');
  assert.equal(h.record('call_far').endedAt, undefined);
  assert.deepEqual([h.wakeRows().length, begun], [0, 0]);
  // the other PC's ring stays out of the list and rings nothing while this PC is removed: its row comes again, a new one comes, the app starts anew
  const heard = () => h.of('notify').filter((event) => event.call?.id.startsWith('call_far'));
  const before = [heard().length, h.alerts.length];
  const row = h.row('call_far');
  h.bus.emit('message.updated', row);
  h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Again', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Again' }, call: { ...far, id: 'call_far2' } } });
  assert.deepEqual([h.rings.live(), h.timers.pending, [heard().length, h.alerts.length]], [[], [], before]);
  h.rings.stop();
  const again = new Rings({ services: () => h.services, log: h.log, timers: h.timers });
  assert.deepEqual([again.live(), h.timers.pending, [heard().length, h.alerts.length]], [[], [], before]);
  again.stop();
});

test('5.1.22: a ring of another PC that this PC let go of when it was removed: once it is in the company again, its real end still stops the phones', () => {
  const h = setup();
  const far: CallRecord = { id: 'call_far', participant: 'agent:ag_ben', name: 'Ben', pc: 'dev_server', startedAt: h.clock.now(), lines: [], ring: { by: 'ag_ben', why: 'Deploy', until: h.clock.now() + RING_MS } };
  const row = h.chats.send({ conversationId: h.chat.id, body: 'Ben calls: Deploy', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Ben calls: Deploy' }, call: far } });
  new DevicesRepo(h.db).upsert(device('dev_book', 'Office PC', { self: true, publicKey: 'key-book' }));
  setRemovedHere(h.db, { key: 'key-book', at: 1, by: 'key-server' }, 1);
  h.rings.endHere();
  const stops = () => h.of('notify').filter((event) => event.call?.id === 'call_far' && event.call.until === 0).length;
  assert.equal(stops(), 1);
  clearRemovedHere(h.db);
  h.clock.advance(3000);
  writeCallRow(h.services, row.id, (record) => ({ ...record, endedAt: h.clock.now(), ring: { ...record.ring!, declined: { at: h.clock.now(), name: 'Phone' } } }));
  assert.deepEqual([stops(), h.rings.live()], [2, []]);
  assert.equal(h.wakeRows().length, 0, 'its own PC wakes Ben');
  h.rings.stop();
});

test('an employee\'s seat PC neither rings nor lists the owner\'s calls; at start the rows that did not end are read again without an alert', async () => {
  const seat = setup({ seat: true });
  await seat.rings.ring({ conversationId: seat.chat.id, agentId: 'ag_ava', why: 'Hi' });
  assert.deepEqual(seat.alerts, []);
  assert.deepEqual(seat.rings.live(), []);

  const h = setup();
  const { callId } = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Still ringing' });
  h.rings.stop();
  const again = new Rings({ services: () => h.services, log: h.log, timers: h.timers });
  assert.deepEqual(again.live().map((live) => live.callId), [callId]);
  assert.equal(h.alerts.length, 1, 'no second alert for a ring read at start');
  again.stop();
});

test('chat.call volume and vibrate: the ring keeps them, the notify event and the live list carry them; without them nothing is added', async () => {
  const h = setup();
  const rung = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Quick one', alert: 'sound', volume: 40, vibrate: false });
  assert.deepEqual([h.record(rung.callId).ring?.volume, h.record(rung.callId).ring?.vibrate], [40, false]);
  const event = h.of('notify').at(-1)!;
  assert.deepEqual(event.call, { id: rung.callId, until: rung.until, alert: 'sound', caller: { name: 'Ava', mark: 'Av' }, volume: 40, vibrate: false });
  assert.equal(h.rings.live().find((one) => one.callId === rung.callId)?.phoneRing?.volume, 40);
  const display = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Only shown', alert: 'display', volume: 90, vibrate: true });
  assert.equal(h.of('notify').at(-1)?.call?.alert, 'display', 'the alert still says display: the phone shows the call and ignores volume and vibrate');
  assert.ok(display.callId);
  const plain = await h.rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'No choice' });
  const call = h.of('notify').at(-1)!.call!;
  assert.ok(!('volume' in call) && !('vibrate' in call), 'an agent that chose nothing sends nothing: older phones and PCs stay as they were');
  assert.ok(plain.callId);
});
