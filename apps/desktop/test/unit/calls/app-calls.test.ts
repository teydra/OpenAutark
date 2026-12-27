// Incoming phone and app calls in Meetings: who may report, what an app that is off leaves behind, the meeting a shown
// call gets and who sees it, repeats, a second phone, the end of a call, a restart and the 6 hour limit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig, settle } from '../people/rig.ts';
import { OWNER, TestClient } from '../rpc/s1-helpers.ts';
import { FakeNumbers, OWNER as FIRST_CEO } from '../devices/sync-net.ts';
import { register as appCalls } from '../../../src/runtime/rpc/handlers/app-calls.ts';
import { APP_CALL_OPEN_MS, appCallsOf, stopAppCalls } from '../../../src/runtime/calls/app/meetings.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { keepEveryoneIn } from '../../../src/runtime/chat/everyone.ts';
import { companyChat } from '../../../src/runtime/people/access.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { AppCallResult, AppCallRule } from '../../../src/shared/model/app-calls.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';

const WHATSAPP = 'com.whatsapp';

function fakeTimers() {
  const pending = new Map<number, () => void>();
  let next = 0;
  const timers: Timers = {
    set: (fn) => { pending.set(++next, fn); return next; },
    clear: (handle) => { pending.delete(handle as number); },
  };
  return { timers, pending, fire: () => { for (const [id, fn] of [...pending]) { pending.delete(id); fn(); } } };
}

function rig(t: { after(fn: () => void): void }) {
  const r = peopleRig({ modules: [appCalls] });
  const times = fakeTimers();
  appCallsOf(r.services, times.timers);
  t.after(() => { stopAppCalls(r.services); r.cleanup(); });
  const notices: Array<Record<string, unknown>> = [];
  r.bus.on('person.notice', (note) => notices.push(note as unknown as Record<string, unknown>));
  const devices = new DevicesRepo(r.db);

  function phoneRow(id: string, name: string, kind: 'phone' | 'browser' = 'phone') {
    const known = devices.get(id);
    devices.upsert({
      fingerprint: id, addresses: [], caps: {}, status: 'offline', self: false, pairedAt: r.clock.now(), role: 'client',
      ...known, id, name, kind, publicKey: `key-${id}`,
    } as never);
  }

  /** A phone of this PC's user: a device connection. */
  function ownPhone(id = 'dev_own', name = 'My phone') {
    phoneRow(id, name);
    return new TestClient(r.server, { kind: 'device', deviceId: id, secure: true });
  }

  /** Another person with their phone. */
  async function other(name: string) {
    const joined = await r.join(name);
    phoneRow(joined.scope.deviceId, `${name}'s phone`);
    return joined;
  }

  const report = (client: TestClient, patch: Record<string, unknown> = {}) => client.call<AppCallResult>('appCalls.report',
    { key: 'call-1', call: 'c1', app: WHATSAPP, label: 'WhatsApp', caller: 'Caller One', state: 'ringing', ...patch });
  /** The phone's first send: no caller yet. */
  const unnamed = (client: TestClient, patch: Record<string, unknown> = {}) => client.call<AppCallResult>('appCalls.report',
    { key: 'call-1', call: 'c1', app: WHATSAPP, label: 'WhatsApp', state: 'ringing', ...patch });
  const on = (client: TestClient, mode = 'private', title?: string) =>
    client.call('appCalls.set', { app: WHATSAPP, mode, ...(title === undefined ? {} : { title }) });
  const lines = (id: string) => r.chats.messages(id).map((message) => message.body);
  const chatCount = () => Number(r.db.get('SELECT COUNT(*) AS n FROM conversations')!.n);
  const seen = async (client: TestClient) => (await client.call<ConversationSummary[]>('chats.list')).map((chat) => chat.id);
  const stored = () => JSON.stringify(['appcalls.rules', 'appcalls.open'].map((ns) => new KvRepo(r.db).list(ns)));

  return { ...r, times, notices, phoneRow, ownPhone, other, report, unnamed, on, lines, chatCount, seen, stored };
}

test('only the phone app reports, and no agent reads or sets the switches', async (t) => {
  const r = rig(t);
  await assert.rejects(r.report(r.owner), /phone app/, 'the own window is no phone');
  await assert.rejects(r.report(new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' })), /phone app/);
  r.phoneRow('dev_web', 'A browser', 'browser');
  await assert.rejects(r.report(new TestClient(r.server, { kind: 'device', deviceId: 'dev_web', secure: true })), /phone app/);
  r.ownPhone();
  await assert.rejects(r.report(new TestClient(r.server, { kind: 'device', deviceId: 'dev_own', secure: false })));
  const agent = new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' });
  await assert.rejects(agent.call('appCalls.list'));
  await assert.rejects(agent.call('appCalls.set', { app: WHATSAPP, mode: 'company' }));
});

test('an app that is off stores no caller and makes no meeting; it is then listed with its switch', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  const before = r.chatCount();
  assert.deepEqual(await r.report(phone, { app: 'org.example.voip', label: 'Example' }), { shown: false });
  assert.equal(r.chatCount(), before);
  assert.ok(!r.stored().includes('Caller One'));
  assert.equal(r.notified.length, 0);
  const { apps } = await r.owner.call<{ apps: AppCallRule[] }>('appCalls.list');
  assert.deepEqual(apps.find((app) => app.app === 'org.example.voip'), { app: 'org.example.voip', label: 'Example', mode: 'off' });
  assert.equal(apps.find((app) => app.app === WHATSAPP)?.mode, 'off');
});

test('a private call is one temporary meeting: ringing, answered, ended', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner);
  const ringing = await r.report(phone);
  assert.equal(ringing.shown, true);
  const id = ringing.meetingId!;
  const chat = r.chats.get(id)!;
  assert.equal(chat.title, 'Caller One');
  assert.equal(chat.settings.meeting, 'restricted');
  assert.equal(chat.settings.temporary, true);
  assert.equal(chat.settings.room, undefined);
  assert.deepEqual(chat.settings.source, { kind: 'whatsapp', label: 'WhatsApp' });
  assert.equal(companyChat(r.db, id), false);
  assert.match(r.lines(id).join('\n'), /Ringing on My phone\. The sound of this call stays on that phone\./);
  const rings = r.notified.filter((note) => note.conversationId === id);
  assert.equal(rings.length, 1);
  assert.equal(rings[0]!.notDevice, 'dev_own');

  const count = r.lines(id).length;
  assert.deepEqual(await r.report(phone), ringing, 'the same report again');
  assert.equal(r.lines(id).length, count);
  assert.deepEqual(await r.report(phone, { state: 'active' }), ringing);
  assert.deepEqual(await r.report(phone, { state: 'active' }), ringing);
  assert.equal(r.lines(id).filter((line) => line.startsWith('Call answered')).length, 1);
  assert.equal(r.notified.filter((note) => note.conversationId === id).length, 1, 'no second notification');

  assert.deepEqual(await r.report(phone, { state: 'ended' }), ringing);
  assert.ok(r.chats.get(id)!.archivedAt);
  assert.ok(r.lines(id).includes('Call ended.'));
  assert.ok(r.events.some((entry) => entry.event === 'notify' && (entry.data as { clear?: boolean }).clear === true));
  assert.deepEqual(await r.report(phone, { state: 'ended' }), { shown: false }, 'the key is forgotten');
  assert.equal(new KvRepo(r.db).list('appcalls.open').length, 0);
});

test('a custom meeting name replaces the caller, who is then neither shown nor stored', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner, 'private', 'Phone meeting');
  const { meetingId } = await r.report(phone);
  assert.equal(r.chats.get(meetingId!)!.title, 'Phone meeting');
  const everything = JSON.stringify([r.chats.get(meetingId!), r.lines(meetingId!), r.notified, r.stored()]);
  assert.ok(!everything.includes('Caller One'));
});

test('a private call is the person’s own: nobody else sees it, and their switches are their own', async (t) => {
  const r = rig(t);
  const anna = await r.other('Anna');
  const ben = await r.other('Ben');
  await r.on(anna.client);
  assert.deepEqual(await r.report(ben.client), { shown: false }, 'Ben did not switch it on');
  const { meetingId } = await r.report(anna.client);
  assert.ok((await r.seen(anna.client)).includes(meetingId!));
  assert.ok(!(await r.seen(ben.client)).includes(meetingId!));
  await assert.rejects(ben.client.call('chats.get', { id: meetingId }));
  assert.equal(companyChat(r.db, meetingId!), false, 'not a company chat a CEO reads');
  assert.equal(r.notified.length, 0, 'not the PC user’s notification');
  assert.equal(r.notices.length, 1);
  assert.equal(r.notices[0]!.personId, anna.person.id);
  assert.equal(r.notices[0]!.notDevice, anna.scope.deviceId);

  // the same key from Ben's phone is Ben's call and leaves Anna's alone
  await r.on(ben.client);
  const bens = await r.report(ben.client);
  assert.notEqual(bens.meetingId, meetingId);
  await r.report(ben.client, { state: 'ended' });
  assert.equal(r.chats.get(meetingId!)!.archivedAt, undefined);
});

test('an employee’s private call is kept from the first CEO: not listed, not by id, no lines, no search hit, no event', async (t) => {
  const r = rig(t);
  const numbers = new FakeNumbers(r.bus, { user: 1, device: 1 }); // as in a real company: the window knows whose PC it is
  numbers.know({ list: 'users', entry: FIRST_CEO });
  numbers.know({ list: 'devices', entry: { n: 1, user: 1, kind: 'pc', name: 'PC', key: 'key_1', commOnly: false, addedAt: 0 } });
  (r.services as RuntimeServices).numbers = numbers;
  const anna = await r.other('Anna');
  await r.on(anna.client);
  for (const client of [r.owner, anna.client]) await client.call('events.subscribe', { topics: ['chats'] });

  const id = (await r.report(anna.client)).meetingId!;
  await r.owner.call('events.subscribe', { topics: ['chats', `chat:${id}`] }).catch(() => {}); // refused or silent, both keep it shut
  await anna.client.call('events.subscribe', { topics: ['chats', `chat:${id}`] });
  await r.report(anna.client, { state: 'active' });
  // The call's own status lines are never searchable, so the search is for a note Anna writes into her meeting.
  await anna.client.call('messages.send', { conversationId: id, body: 'pineapple follow-up' });
  await assert.rejects(r.owner.call('messages.send', { conversationId: id, body: 'hi' }), /not found/i, 'no writing into it');
  await settle();

  const hits = async (client: TestClient) => (await client.call<{ message: Message }[]>('chats.search', { text: 'pineapple' })).map((hit) => hit.message.conversationId);
  const listed = async (client: TestClient) => (await client.call<ConversationSummary[]>('chats.list', { includeHidden: true })).map((chat) => chat.id);
  const rows = (client: TestClient) => client.events('conversation.upserted').map((event) => (event.data as ConversationSummary).id);
  const written = (client: TestClient) => client.events('message.created').map((event) => (event.data as Message).conversationId);
  // Anna gets all of it, so what the CEO lacks is kept from them and not merely absent.
  assert.ok((await listed(anna.client)).includes(id), 'listed for Anna');
  assert.ok((await hits(anna.client)).includes(id), 'a search hit for Anna');
  assert.ok(rows(anna.client).includes(id), 'a list row for Anna');
  assert.ok(written(anna.client).includes(id), 'a line for Anna');

  assert.ok(!(await listed(r.owner)).includes(id), 'not listed');
  await assert.rejects(r.owner.call('chats.get', { id }), /not found/i, 'not by id');
  await assert.rejects(r.owner.call('messages.list', { conversationId: id }), /not found/i, 'no lines');
  assert.ok(!(await hits(r.owner)).includes(id), 'no search hit');
  await r.report(anna.client, { state: 'ended' });
  await settle();
  assert.ok(!rows(r.owner).includes(id), 'no list row');
  assert.ok(!written(r.owner).includes(id), 'no line');
  assert.ok(!JSON.stringify(r.owner.events('person.notice')).includes(id), 'no notice');
});
test('a company call is a company meeting that others see', async (t) => {
  const r = rig(t);
  t.after(keepEveryoneIn(r.services));
  const anna = await r.other('Anna');
  const ben = await r.other('Ben');
  await r.on(anna.client, 'company');
  const { meetingId } = await r.report(anna.client);
  const chat = r.chats.get(meetingId!)!;
  assert.equal(chat.settings.room, true);
  assert.equal(chat.settings.temporary, true);
  assert.equal(chat.settings.meeting, undefined);
  assert.ok((await r.seen(ben.client)).includes(meetingId!));
});

test('two phones of one person: two calls, ending one leaves the other', async (t) => {
  const r = rig(t);
  const first = r.ownPhone('dev_a', 'First phone');
  const second = r.ownPhone('dev_b', 'Second phone');
  await r.on(r.owner);
  const a = await r.report(first);
  const b = await r.report(second);
  assert.notEqual(a.meetingId, b.meetingId);
  await r.report(first, { state: 'ended' });
  assert.ok(r.chats.get(a.meetingId!)!.archivedAt);
  assert.equal(r.chats.get(b.meetingId!)!.archivedAt, undefined);
});

test('a meeting the person removed is not made again for that call, but the next call under its key is shown', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner);
  const { meetingId } = await r.report(phone);
  r.chats.archive(meetingId!);
  const count = r.chatCount();
  assert.deepEqual(await r.report(phone, { state: 'active' }), { shown: false });
  assert.equal(r.chatCount(), count);

  const next = await r.report(phone, { call: 'c2', caller: 'Caller Two' });
  assert.equal(next.shown, true);
  assert.equal(r.chats.get(next.meetingId!)!.title, 'Caller Two');
});

test('an outgoing call makes no meeting; a call that rang but is heard of only once answered does', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner);
  const count = r.chatCount();
  assert.deepEqual(await r.report(phone, { state: 'active' }), { shown: false });
  assert.equal(r.chatCount(), count);
  const rings = r.notified.length;
  const late = await r.report(phone, { key: 'call-2', state: 'active', incoming: true });
  assert.match(r.lines(late.meetingId!).join('\n'), /Call in progress on My phone/);
  assert.equal(r.notified.length, rings, 'nothing rings');
});

test('the caller is asked for only when the app is on and has no name of its own', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  const count = r.chatCount();
  assert.deepEqual(await r.unnamed(phone), { shown: false }, 'off: never asked');
  await r.on(r.owner);
  assert.deepEqual(await r.unnamed(phone), { shown: false, wantsCaller: true });
  assert.equal(r.chatCount(), count, 'nothing made before the answer');
  const named = await r.report(phone, { caller: '' });
  assert.equal(r.chats.get(named.meetingId!)!.title, 'WhatsApp call');
  assert.deepEqual(await r.unnamed(phone), named, 'an open call asks nothing');
  await r.on(r.owner, 'private', 'Phone meeting');
  const fixed = await r.unnamed(phone, { key: 'call-2' });
  assert.equal(r.chats.get(fixed.meetingId!)!.title, 'Phone meeting');
});

test('a second call under the same key ends the first; a restarted phone app keeps its call', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner);
  const first = await r.report(phone);
  await r.report(phone, { state: 'active' });
  const second = await r.report(phone, { call: 'c2', caller: 'Caller Two' });
  assert.notEqual(second.meetingId, first.meetingId);
  assert.ok(r.chats.get(first.meetingId!)!.archivedAt);
  assert.equal(r.chats.get(second.meetingId!)!.title, 'Caller Two');

  assert.deepEqual(await r.report(phone, { call: 'c3', state: 'active' }), second, 'no ring: the same call');
  assert.equal(r.chats.get(second.meetingId!)!.archivedAt, undefined);
});

test('after the phone app started anew during a call, its meeting offers no button any more', async (t) => {
  const r = rig(t);
  const asked = phoneActs(r, () => ['hangup']);
  const phone = r.ownPhone();
  await r.on(phone);
  const id = (await r.report(phone, { call: 'b-c1' })).meetingId!;
  await r.report(phone, { call: 'b-c1', state: 'active' });
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, ['hangup']);
  const sent = asked.length;
  await r.report(phone, { call: 'b-c2', state: 'active' });
  await r.report(phone, { call: 'b-c2', state: 'active' });
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, []);
  await assert.rejects(phone.call('appCalls.act', { meetingId: id, action: 'hangup' }), /on the phone itself/);
  assert.equal(asked.length, sent);
});

test('what the phone no longer shows is closed, for that phone only', async (t) => {
  const r = rig(t);
  const first = r.ownPhone('dev_a', 'First phone');
  const second = r.ownPhone('dev_b', 'Second phone');
  await r.on(r.owner);
  const gone = await r.report(first);
  const kept = await r.report(first, { key: 'call-2' });
  const other = await r.report(second);
  await first.call('appCalls.here', { keys: ['call-2'] });
  assert.ok(r.chats.get(gone.meetingId!)!.archivedAt);
  assert.equal(r.chats.get(kept.meetingId!)!.archivedAt, undefined);
  assert.equal(r.chats.get(other.meetingId!)!.archivedAt, undefined);
  await assert.rejects(r.owner.call('appCalls.here', { keys: [] }), /phone app/);
});

test('after a restart the same call stays one meeting, and one without an end is closed after 6 hours', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(r.owner);
  const first = await r.report(phone);
  const count = r.chatCount();
  stopAppCalls(r.services);
  assert.equal(r.times.pending.size, 0);
  appCallsOf(r.services, r.times.timers);
  assert.equal(r.times.pending.size, 1, 'the open call is watched again');
  assert.deepEqual(await r.report(phone), first);
  assert.equal(r.chatCount(), count);

  r.clock.advance(APP_CALL_OPEN_MS - 1);
  r.times.fire();
  assert.equal(r.chats.get(first.meetingId!)!.archivedAt, undefined);
  r.clock.advance(1);
  r.times.fire();
  assert.ok(r.chats.get(first.meetingId!)!.archivedAt);
  assert.match(r.lines(first.meetingId!).join('\n'), /No end was reported/);
  assert.equal(new KvRepo(r.db).list('appcalls.open').length, 0);
  assert.equal(r.times.pending.size, 0);
});

test('the end of an earlier call under the same key leaves the running one alone', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(phone);
  const a = await r.report(phone);
  assert.equal((await r.report(phone, { state: 'ended' })).meetingId, a.meetingId);
  const b = await r.report(phone, { call: 'c2', state: 'active', incoming: true });
  assert.notEqual(b.meetingId, a.meetingId);
  assert.deepEqual(await r.report(phone, { state: 'ended' }), { shown: false }); // sent again, its answer was lost
  assert.equal(r.chats.get(b.meetingId!)!.archivedAt, undefined);
});

test('a call that could not be closed is tried again', async (t) => {
  const r = rig(t);
  const phone = r.ownPhone();
  await r.on(phone);
  const first = await r.report(phone);
  const archive = t.mock.method(r.chats, 'archive', () => { throw new Error('busy'); });
  r.clock.advance(APP_CALL_OPEN_MS);
  r.times.fire();
  assert.equal(new KvRepo(r.db).list('appcalls.open').length, 1);
  assert.equal(r.times.pending.size, 1);
  archive.mock.restore();
  r.times.fire();
  assert.ok(r.chats.get(first.meetingId!)!.archivedAt);
  assert.equal(new KvRepo(r.db).list('appcalls.open').length, 0);
});

test('the switches: an empty name removes the custom one, an absent one keeps it', async (t) => {
  const r = rig(t);
  const whatsapp = async () => (await r.owner.call<{ apps: AppCallRule[] }>('appCalls.list')).apps.find((app) => app.app === WHATSAPP)!;
  await r.on(new TestClient(r.server, OWNER), 'private', 'Phone meeting');
  await r.on(r.owner, 'company');
  assert.deepEqual(await whatsapp(), { app: WHATSAPP, label: 'WhatsApp', mode: 'company', title: 'Phone meeting' });
  await r.on(r.owner, 'company', '');
  assert.deepEqual(await whatsapp(), { app: WHATSAPP, label: 'WhatsApp', mode: 'company' });
});

/** The phone's side of 'call' steps: what it was asked, and what it says it can do. */
function phoneActs(r: ReturnType<typeof rig>, can: () => string[] | Error) {
  const asked: Array<{ device: string; action: string; key: string; call: string }> = [];
  (r.services as { devices: unknown }).devices = {
    ...r.services.devices,
    call: async (device: string, _method: string, params: { op: string; args: { action: string; key: string; call: string } }) => {
      assert.equal(params.op, 'call');
      asked.push({ device, ...params.args });
      if (params.args.action !== 'can') return {};
      const answer = can();
      if (answer instanceof Error) throw answer;
      return { can: answer };
    },
  };
  return asked;
}

test('a call offers what its phone can do, and only its own person’s tap reaches that phone', async (t) => {
  const r = rig(t);
  let offers = ['decline', 'answer', 'record'];
  const asked = phoneActs(r, () => offers);
  const phone = r.ownPhone();
  const anna = await r.other('Anna');
  await r.on(phone);
  const id = (await r.report(phone, { call: 'b-c1' })).meetingId!;
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, ['answer', 'decline'], 'only what there is a button for');
  const act = (client: TestClient, action: string) => client.call('appCalls.act', { meetingId: id, action });
  await act(phone, 'answer');
  assert.deepEqual(asked.at(-1), { device: 'dev_own', action: 'answer', key: 'call-1', call: 'b-c1' });
  const sent = asked.length;
  await assert.rejects(act(phone, 'hangup'), /on the phone itself/);
  await assert.rejects(act(anna.client, 'answer'), /is over/, 'another person has no such call');
  await assert.rejects(act(new TestClient(r.server, { kind: 'owner', agentId: 'ag_research' }), 'answer'));
  assert.equal(asked.length, sent, 'nothing refused reaches the phone');

  offers = ['hangup'];
  await r.report(phone, { call: 'b-c1', state: 'active' });
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, ['hangup']);
  await act(phone, 'hangup');
  assert.equal(asked.at(-1)!.action, 'hangup');
  await r.report(phone, { call: 'b-c1', state: 'ended' });
  await assert.rejects(act(phone, 'hangup'), /is over/);
});

test('a phone that cannot say what it can do leaves the meeting without buttons', async (t) => {
  const r = rig(t);
  phoneActs(r, () => new Error('No such step.'));
  const phone = r.ownPhone();
  await r.on(phone);
  const id = (await r.report(phone, { call: 'b-c1' })).meetingId!;
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, undefined);
  await assert.rejects(phone.call('appCalls.act', { meetingId: id, action: 'answer' }), /on the phone itself/);
});

test('an older phone app is never asked about buttons; a repeated report asks again', async (t) => {
  const r = rig(t);
  let offers: string[] = [];
  const asked = phoneActs(r, () => offers);
  const phone = r.ownPhone();
  await r.on(phone);
  await r.report(phone);
  await settle();
  assert.equal(asked.length, 0);
  await r.report(phone, { state: 'ended' });
  const id = (await r.report(phone, { call: 'b-c2' })).meetingId!;
  await settle();
  offers = ['answer'];
  await r.report(phone, { call: 'b-c2' });
  await settle();
  assert.deepEqual(r.chats.get(id)!.settings.source?.can, ['answer']);
});
