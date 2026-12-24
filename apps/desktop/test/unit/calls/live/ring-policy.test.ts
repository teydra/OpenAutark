import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { HUMAN_ID, SYSTEM_ID } from '../../../../src/shared/ids.ts';
import { callRecord } from '../../../../src/shared/model/call.ts';
import { liveForDevice, ringForDevice } from '../../../../src/runtime/rpc/ring-device.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { ringTargets, type RingTarget } from '../../../../src/runtime/calls/live/presence.ts';
import { useCallHub } from '../../../../src/runtime/calls/live/hub-of.ts';
import { ringColleague, ringPerson } from '../../../../src/runtime/calls/live/ring-person.ts';
import { planRing, type RingAsk, type RingWorld } from '../../../../src/runtime/calls/live/ring-policy.ts';
import { endCallsHere } from '../../../../src/runtime/calls/end-here.ts';
import { createCalls, ringsOf, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import { NO_CALLS_HERE, REMOVED_REASON, clearRemovedHere, setRemovedHere } from '../../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../../src/runtime/devices/repo.ts';
import type { PushFetch } from '../../../../src/runtime/pwa/push.ts';
import { decryptPayload } from '../../../../src/runtime/pwa/webpush-crypto.ts';
import { KvRepo } from '../../../../src/runtime/store/kv.ts';
import { callTools } from '../../../../src/runtime/tools/builtin/call-tool.ts';
import { findOrCreateDirect } from '../../../../src/runtime/chat/direct.ts';
import type { ToolContext } from '../../../../src/runtime/tools/types.ts';
import { agent, harness } from '../../chat/harness.ts';
import { fakeVoice } from '../voice-fake.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noteInjectedInput, useInjectedFile } from '../../../../src/runtime/computer/injected.ts';
import { PointerInput, type PointerInputDeps } from '../../../../src/runtime/computer/pointer-input.ts';
import type { HelperClient } from '../../../../src/runtime/computer/helper.ts';
import { FakeHub } from './fake-hub.ts';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
// what this PC really injects must not reach the tests: their own file
const scratch = mkdtempSync(path.join(os.tmpdir(), 'ring-policy-'));
useInjectedFile(path.join(scratch, 'injected.json'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const PC: RingTarget = { device: 'dev_pc', name: 'Office PC', n: 1, kind: 'pc', self: true, inUse: true };
const LAPTOP: RingTarget = { device: 'dev_laptop', name: 'Laptop', n: 2, kind: 'pc', inUse: false };
const PHONE: RingTarget = { device: 'dev_pixel', name: 'Pixel phone', n: 3, kind: 'phone', inUse: false };

const world = (extra: Partial<RingWorld> = {}): RingWorld => ({
  targets: [PC, LAPTOP, PHONE], ...extra,
});
const ask = (extra: Partial<RingAsk> = {}): RingAsk => ({ agentId: 'ag_ava', devices: 'auto', alert: 'sound', ...extra });

test('all includes idle PCs; matching is exact and ambiguous names do not choose arbitrarily', () => {
  assert.deepEqual(planRing(ask({ devices: 'all' }), world()).devices.map((one) => one.device), ['dev_pc', 'dev_laptop', 'dev_pixel']);
  for (const name of ['Pixel', 'Office PC']) {
    assert.equal(planRing(ask({ devices: [name] }), world({ targets: [PC, { ...PC, device: 'other' }, PHONE] })).outcome, 'refused');
  }
});

test('planRing: auto rings the phones and a PC in use; named devices by id, number or name; unknown names are skipped', () => {
  const auto = planRing(ask(), world());
  assert.equal(auto.outcome, 'ring');
  assert.deepEqual(auto.devices.map((one) => one.device), ['dev_pc', 'dev_pixel']);
  assert.deepEqual(auto.skipped, [{ device: 'dev_laptop', name: 'Laptop', why: 'not in use now' }]);
  const nobody = planRing(ask(), world({ targets: [{ ...PC, inUse: false }, LAPTOP] }));
  assert.deepEqual(nobody.devices.map((one) => one.device), ['dev_pc', 'dev_laptop'], 'nobody at a PC and no phone: every PC');
  for (const name of ['dev_pixel', '3', 'device 3', '#3', 'Pixel phone', 'pixel phone']) {
    assert.deepEqual(planRing(ask({ devices: [name] }), world()).devices.map((one) => one.device), ['dev_pixel'], name);
  }
  const unknown = planRing(ask({ devices: ['Fridge', 'Laptop'] }), world());
  assert.deepEqual(unknown.devices.map((one) => one.device), ['dev_laptop'], 'a named PC rings even when not in use');
  assert.equal(unknown.skipped[0].device, 'Fridge');
  assert.equal(planRing(ask({ devices: ['Fridge'] }), world()).outcome, 'refused');
});

test('planRing: knock in the person\'s call; join a running ring; queue behind two; one ring at a time per agent, no other limit', () => {
  assert.deepEqual([planRing(ask(), world({ personCall: { callId: 'call_x' } })).outcome, planRing(ask(), world({ personCall: { callId: 'call_x' } })).callId], ['knock', 'call_x']);
  assert.equal(planRing(ask(), world({ ringing: { callId: 'call_r', agents: ['ag_ben'] } })).outcome, 'join-ring');
  assert.equal(planRing(ask(), world({ ringing: { callId: 'call_r', agents: ['ag_ben', 'ag_mia'] } })).outcome, 'queued');
  const own = planRing(ask(), world({ ringing: { callId: 'call_r', agents: ['ag_ava'] } }));
  assert.deepEqual([own.outcome, own.callId, own.devices], ['refused', 'call_r', []], 'my own ring runs: no second ring');
  assert.match(own.why ?? '', /still running; its answer .* comes as my result/);
  // No 3-per-hour cap and no 30-minute gap – ring after ring, urgent or not.
  for (let n = 0; n < 6; n += 1) assert.equal(planRing(ask(), world()).outcome, 'ring');
});

test('ringTargets: the person\'s own devices, this PC first, in use by idle time and last request; another person\'s and revoked devices never', async () => {
  const services = {
    clock: { now: () => NOW },
    host: { idleSeconds: async () => 30 },
    devices: { list: () => [
      { id: 'dev_pixel', n: 3, name: 'Pixel phone', kind: 'phone', status: 'online', self: false, lastSeenAt: NOW - 60_000 },
      { id: 'dev_pc', n: 1, name: 'Office PC', kind: 'pc', status: 'online', self: true },
      { id: 'dev_seat', n: 4, name: 'Seat PC', kind: 'pc', status: 'online', self: false, personId: 'per_ben' },
      { id: 'dev_old', n: 5, name: 'Old phone', kind: 'phone', status: 'revoked', self: false, revokedAt: 1 },
      { id: 'dev_web', n: 6, name: 'Browser', kind: 'browser', status: 'online', self: false, lastSeenAt: NOW - 10 * 60_000 },
    ] },
  } as unknown as RuntimeServices;
  assert.deepEqual(await ringTargets(services), [
    { device: 'dev_pc', name: 'Office PC', n: 1, kind: 'pc', self: true, inUse: true },
    { device: 'dev_pixel', name: 'Pixel phone', n: 3, kind: 'phone', inUse: true },
    { device: 'dev_web', name: 'Browser', n: 6, kind: 'phone', inUse: false },
  ]);
});

// ------------------------------------------------------------------ proof (b), end to end

function ringSetup() {
  const h = harness();
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  new DevicesRepo(h.db).upsert({ id: 'dev_pc', name: 'Office PC', kind: 'pc', role: 'home', fingerprint: 'fp_pc', addresses: [], caps: {}, status: 'online', self: true });
  const phone = createECDH('prime256v1'); phone.generateKeys();
  const vapid = createECDH('prime256v1'); vapid.generateKeys();
  const auth = randomBytes(16);
  const pushes: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
  const fetch: PushFetch = async (url, init) => {
    pushes.push({ endpoint: String(url), payload: JSON.parse(decryptPayload(init.body, phone.getPrivateKey(), auth).toString()) as Record<string, unknown> });
    return { ok: true, status: 201 };
  };
  const alerts: Array<{ title: string; silent?: boolean }> = [];
  Object.assign(h.services, {
    secrets: { redact: (text: string) => text },
    settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' } }) },
    host: { ...h.services.host, idleSeconds: async () => 10, notify: async (input: { title: string; silent?: boolean }) => { alerts.push(input); return true; }, decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString() },
    devices: {
      online: () => true,
      list: () => [
        { id: 'dev_pc', n: 1, name: 'Office PC', kind: 'pc', status: 'online', self: true },
        { id: 'dev_pixel', n: 2, name: 'Pixel', kind: 'phone', status: 'online', self: false, lastSeenAt: NOW },
        { id: 'dev_tab', n: 3, name: 'Tablet', kind: 'phone', status: 'online', self: false, lastSeenAt: NOW },
      ],
    },
  });
  new KvRepo(h.db).set('pwa', 'vapid', { publicKey: vapid.getPublicKey().toString('base64url'), privateCipher: Buffer.from(vapid.getPrivateKey().toString('base64url')).toString('base64') }, 1);
  for (const deviceId of ['dev_pixel', 'dev_tab']) {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${deviceId}`;
    const subscription = { endpoint, keys: { p256dh: phone.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
    new DevicesRepo(h.db).upsert({ id: deviceId, name: deviceId, kind: 'phone', role: 'home', fingerprint: `fp_${deviceId}`, addresses: [], caps: {}, status: 'online', self: false });
    h.db.run("INSERT INTO tokens (id, device_id, kind, hash, scope, created_at) VALUES (?, ?, 'device', ?, '[]', 1)", [`tok_${deviceId}`, deviceId, deviceId.padEnd(64, 'c')]);
    h.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, ?, ?, ?, 1)', [`ps_${deviceId}`, deviceId, endpoint, JSON.stringify(subscription)]);
  }
  const services = h.services as RuntimeServices;
  createCalls(services, { timers: { set: () => 0, clear: () => undefined }, fetch });
  // calls v3: without to, chat.call rings in a 1:1 and joins in a group – these rings go through the person's 1:1
  const chat = h.chats.get(findOrCreateDirect(services, HUMAN_ID, 'ag_ava'))!;
  const tool = callTools.find((one) => one.name === 'call.ring')!;
  const ctx: ToolContext = { agent: ava, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id };
  const call = async (args: Record<string, unknown>) => (await tool.run(args, ctx)).structured as Record<string, any>;
  const row = (callId: string) => h.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((one) => one?.id === callId)!;
  return { ...h, services, chat, call, row, pushes, alerts, phone: { key: phone.getPrivateKey(), auth }, stop: () => stopCalls(services) };
}

const pushed = async (pushes: unknown[], count: number) => { for (let i = 0; i < 100 && pushes.length < count; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

test('proof (b): an agent rings the person on one chosen phone, display only – only that phone gets the push, silent; this PC stays quiet', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  const result = await h.call({ to: 'human', why: 'Build is green', devices: ['Pixel'], alert: 'display' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ringing, [{ device: 'dev_pixel', name: 'Pixel', alert: 'display' }]);
  assert.deepEqual(result.skipped, []);
  assert.match(result.note, /Ringing: Pixel \(display only\)\./);
  const live = h.of('calls.live').at(-1)!.calls;
  for (const deviceId of ['dev_tab', 'dev_pixel']) {
    const scope = { kind: 'device' as const, deviceId };
    assert.equal(liveForDevice(h.services, scope, live).length, deviceId === 'dev_pixel' ? 1 : 0);
    assert.equal(ringForDevice(h.services, scope, live[0].phoneRing), deviceId === 'dev_pixel');
  }
  assert.deepEqual(liveForDevice(h.services, { kind: 'owner', person: true }, live), []);
  const record = h.row(result.callId);
  assert.deepEqual([record.ring?.alert, record.ring?.devices, record.ring?.urgent], ['display', ['dev_pixel'], undefined]);
  await pushed(h.pushes, 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(h.pushes.map((one) => [one.endpoint.split('/').at(-1), one.payload.alert, one.payload.silent]), [['dev_pixel', 'display', true]], 'only the chosen phone, without sound');
  assert.deepEqual(h.alerts, [], 'this PC was not chosen: no notice here');
  const notice = h.of('notify').find((event) => event.call?.id === result.callId);
  assert.deepEqual([notice?.call?.alert, notice?.call?.devices], ['display', [{ device: 'dev_pixel', name: 'Pixel', alert: 'display' }]], 'the Android app reads its own loudness from the notice');
});

test('proof (b): an agent rings the person on this PC with sound – the PC\'s notice sounds; no phone is pushed', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  const result = await h.call({ to: 'human', why: 'Quick decision', devices: ['Office PC'], alert: 'sound' });
  assert.deepEqual(result.ringing, [{ device: 'dev_pc', name: 'Office PC', alert: 'sound' }]);
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].silent, undefined, 'with sound');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(h.pushes, [], 'no phone chosen, none pushed');
  const live = h.of('calls.live').at(-1)?.calls.find((one) => one.callId === result.callId);
  assert.equal(live?.alert, 'sound', 'calls.live says how this PC rings');
});

/** The settings with the clock (09:00 UTC) inside the person's quiet hours. */
const atNight = (services: RuntimeServices) => Object.assign(services, { settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' }, notifications: { quietHours: { from: '08:00', to: '10:00' } } }) } });

test('quiet hours do not override the chosen alert for local or synced calls', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  atNight(h.services);
  const kept = h.db.get<{ data: string }>('SELECT data FROM push_subscriptions WHERE device_id = ?', ['dev_tab'])!;
  const endpoint = 'https://fcm.googleapis.com/fcm/send/browser';
  h.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, NULL, ?, ?, 1)', ['ps_browser', endpoint, JSON.stringify({ ...JSON.parse(kept.data), endpoint })]);
  const result = await h.call({ to: 'human', why: 'Server down', alert: 'sound' });
  await pushed(h.pushes, 3);
  assert.deepEqual(h.pushes.map((one) => [one.endpoint.split('/').at(-1), one.payload.alert, one.payload.silent]).sort(),
    [['browser', 'sound', undefined], ['dev_pixel', 'sound', undefined], ['dev_tab', 'sound', undefined]]);
  const notice = h.of('notify').find((event) => event.call?.id === result.callId);
  assert.equal(notice?.call?.alert, 'sound', 'what a phone with an id the PC does not know reads');
  assert.deepEqual([...new Set(notice?.call?.devices?.map((one) => one.alert))], ['sound']);
  // a ring another PC planned, arriving by sync: the same devices, same alert
  const now = h.clock.now();
  const record = { id: 'call_synced01', participant: 'agent:ag_ava', name: 'Ava', pc: 'dev_server', startedAt: now, lines: [], agents: ['ag_ava'], ring: { by: 'ag_ava', why: 'x', until: now + 45_000, alert: 'sound', devices: ['dev_pixel'] } };
  h.chats.send({ conversationId: h.chat.id, body: 'Ava calls: x', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'x' }, call: record } as never });
  const synced = h.of('notify').find((event) => event.call?.id === 'call_synced01');
  assert.deepEqual([synced?.call?.alert, synced?.call?.devices], ['sound', [{ device: 'dev_pixel', name: 'dev_pixel', alert: 'sound' }]]);
});

test('inviting a colleague ignores obsolete night and device settings', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  const subscription = JSON.parse(h.db.get<{ data: string }>('SELECT data FROM push_subscriptions WHERE device_id = ?', ['dev_tab'])!.data);
  new DevicesRepo(h.db).upsert({ id: 'dev_col', name: 'Colleague phone', kind: 'phone', role: 'home', fingerprint: 'fp_col', addresses: [], caps: {}, status: 'online', self: false });
  const endpoint = 'https://fcm.googleapis.com/fcm/send/dev_col';
  h.db.run("INSERT INTO tokens (id, device_id, kind, hash, scope, created_at) VALUES ('tok_col', 'dev_col', 'person', ?, ?, 1)", ['col'.padEnd(64, 'c'), JSON.stringify({ personId: 'per_ben' })]);
  h.db.run('INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, ?, ?, ?, 1)', ['ps_col', 'dev_col', endpoint, JSON.stringify({ ...subscription, endpoint })]);
  const sent: Array<{ alert: unknown; silent: unknown }> = [];
  const fetch: PushFetch = async () => ({ ok: true, status: 201 });
  const services = {
    ...h.services,
    chats: { members: () => [{ memberId: 'per_ben', kind: 'human' }] },
    people: { nameOf: () => 'Ben' },
  } as unknown as RuntimeServices;
  const hub = new FakeHub(() => h.clock.now());
  hub.open({ callId: 'call_1', conversationId: h.chat.id, lead: 'ag_ava', agents: [{ id: 'ag_ava', name: 'Ava' }] });
  useCallHub(services, hub);
  const phoneKey = h.phone;
  const spy: PushFetch = async (url, init) => {
    const payload = JSON.parse(decryptPayload(init.body, phoneKey.key, phoneKey.auth).toString()) as Record<string, unknown>;
    sent.push({ alert: payload.alert, silent: payload.silent });
    return fetch(url, init);
  };
  const ring = (agentId: string, options: { alert?: 'sound' | 'display'; byPerson?: boolean } = {}) =>
    ringColleague(services, hub.state('call_1')!, agentId, 'per_ben', 'Please look', { ...options, fetch: spy });
  const settings = (value: Record<string, unknown>) => Object.assign(services, { settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' }, ...value }) } });
  settings({});
  assert.deepEqual(await ring('ag_ava'), { person: 'per_ben', devices: ['dev_col'] });
  assert.deepEqual(sent.at(-1), { alert: 'sound', silent: undefined });
  assert.equal(hub.state('call_1')!.people[0].name, 'Ben', 'their name, not their id');
  assert.deepEqual(await ring('ag_ava'), { person: 'per_ben', devices: ['dev_col'] }, 'no limits: the same agent may ring again');
  settings({ notifications: { quietHours: { from: '08:00', to: '10:00' } }, calls: { ringNight: 'phone-sound' } });
  await ring('ag_theo');
  assert.deepEqual(sent.at(-1), { alert: 'sound', silent: undefined });
  settings({});
  await ring('ag_mia', { alert: 'display' });
  assert.deepEqual(sent.at(-1), { alert: 'display', silent: true });
  assert.equal('person' in await ring('ag_ava', { byPerson: true }), true, 'the person\'s own tap is not limited');
  settings({ calls: { ringNight: 'display', devices: { dev_col: 'never' } } });
  const count = sent.length;
  assert.deepEqual(await ring('ag_ava', { byPerson: true }), { person: 'per_ben', devices: ['dev_col'] });
  assert.equal(sent.length, count + 1);
  // 5.1.22: the PC is removed from the company while the push key is read – nobody is called into a call that is over here
  Object.assign(services, { host: { ...services.host, decrypt: async (cipher: Uint8Array) => { removedNow(services); return Buffer.from(cipher).toString(); } } });
  assert.deepEqual(await ring('ag_ava'), { why: NO_CALLS_HERE });
  assert.equal(sent.length, count + 1);
  // the same at the last wait: the key is read once more right before the push goes out
  clearRemovedHere(services.db);
  let read = 0;
  Object.assign(services, { host: { ...services.host, decrypt: async (cipher: Uint8Array) => { if (++read === 2) removedNow(services); return Buffer.from(cipher).toString(); } } });
  assert.deepEqual(await ring('ag_ava'), { why: NO_CALLS_HERE });
  assert.deepEqual([read, sent.length], [2, count + 1]);
  clearRemovedHere(services.db);
  assert.notDeepEqual(await ring('ag_ava'), { why: NO_CALLS_HERE }, 'in the company again: it rings');
  assert.equal(sent.length, count + 2);
});

/** The company took this PC out: its mark stands, and its calls ended with it (company/removed.ts). */
function removedNow(services: RuntimeServices): void {
  new DevicesRepo(services.db).upsert({ id: 'dev_pc', name: 'Office PC', kind: 'pc', role: 'home', fingerprint: 'fp_pc', publicKey: 'key-pc', addresses: [], caps: {}, status: 'online', self: true });
  setRemovedHere(services.db, { key: 'key-pc', at: 1, by: 'key-other' }, 1);
  endCallsHere(services, REMOVED_REASON);
}

test('5.1.22: a ring still being planned when the PC is removed reaches no phone', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  const rings = ringsOf(h.services)!;
  const ask = { conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo', devices: 'all' as const, alert: 'sound' as const };
  const host = h.services.host;
  // while the PC looks which devices the person uses
  Object.assign(h.services, { host: { ...host, idleSeconds: async () => { removedNow(h.services); return 10; } } });
  assert.deepEqual(await ringPerson(h.services, rings, ask), { callId: '', state: 'refused', ringing: [], skipped: [], note: NO_CALLS_HERE });
  assert.equal(h.chats.messages(h.chat.id, { limit: 20 }).length, 0, 'no call in the chat');
  // by any other way in
  await assert.rejects(rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo' }), new RegExp(NO_CALLS_HERE));
  assert.equal(h.chats.messages(h.chat.id, { limit: 20 }).length, 0);
  // while the phones' push key is read: the ring began, ended with the removal, and is not pushed after it
  clearRemovedHere(h.services.db);
  let read = 0;
  Object.assign(h.services, { host: { ...host, decrypt: async (cipher: Uint8Array) => { if (read++ === 0) removedNow(h.services); return Buffer.from(cipher).toString(); } } });
  const rung = await rings.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([rung.online.phones, h.pushes.filter((one) => one.payload.ring)], [0, []]);
  assert.ok(h.row(rung.callId).endedAt !== undefined);
  assert.ok(read > 0);
});

test('5.1.22: a removal at any wait before the push leaves the phones silent, also when the PC is back at once; the push that clears a ring still goes', async (t) => {
  for (const [when, back] of [[1, false], [1, true], [2, false], [2, true]] as const) {
    const h = ringSetup();
    t.after(h.stop);
    let read = 0;
    Object.assign(h.services, { host: { ...h.services.host, decrypt: async (cipher: Uint8Array) => {
      if (++read === when) { removedNow(h.services); if (back) clearRemovedHere(h.services.db); }
      return Buffer.from(cipher).toString();
    } } });
    await ringsOf(h.services)!.ring({ conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(read >= when, `wait ${when} came`);
    assert.deepEqual(h.pushes.filter((one) => one.payload.ring), [], `removed at wait ${when}, back: ${back}`);
    assert.ok(h.pushes.length > 0, 'what clears the ring was sent');
  }
});

test('5.1.22: a queued ring whose turn comes as the PC is removed wakes nobody', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  h.org.add(agent('ag_ben', 'Ben'));
  const rings = ringsOf(h.services)!;
  const bens = h.chats.create({ agentIds: ['ag_ben'], createdBy: HUMAN_ID });
  const first = await rings.ring({ conversationId: bens.id, agentId: 'ag_ben', why: 'Deploy' });
  const queued = await ringPerson(h.services, rings, { conversationId: h.chat.id, agentId: 'ag_ava', why: 'Logo', devices: 'all', alert: 'sound' });
  assert.equal(queued.state, 'queued');
  let asked = 0;
  Object.assign(h.services, { host: { ...h.services.host, idleSeconds: async () => { asked++; removedNow(h.services); return 10; } } });
  rings.decline(first.callId, { key: 'phone', name: 'Phone' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(asked, 1, 'its turn came');
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_ava'), []);
});

test('P3-6: Autark\'s own mouse and keyboard never make the person "at this PC" – another company\'s runtime\'s neither', async () => {
  const idle = { s: 30 };
  const services = { clock: { now: () => NOW }, host: { idleSeconds: async () => idle.s }, devices: { list: () => [] } } as unknown as RuntimeServices;
  const here = async () => (await ringTargets(services))[0].inUse;
  assert.equal(await here(), true, 'input 30 s ago, none of it ours');
  // an agent's click 30 s ago, through the helper every computer-use step takes
  let clock = NOW - 30_000;
  const input = new PointerInput({ now: () => clock } as unknown as PointerInputDeps);
  const helper = input.counted({ call: async () => { clock += 400; return {}; }, running: () => true, dispose: async () => undefined } as unknown as HelperClient);
  await helper.call('cursor');
  assert.equal(await here(), true, 'reading the pointer injects nothing');
  await helper.call('click', {});
  assert.equal(await here(), false, 'the last input is ours: unknown, so away');
  idle.s = 20;
  assert.equal(await here(), true, 'input 10 s after our step: the person');
  // a long typing step counts while it runs; a runtime that only reads the file sees it
  noteInjectedInput(NOW - 25_000, NOW - 2_000);
  assert.equal(await here(), false);
  const file = path.join(scratch, 'injected.json');
  useInjectedFile(file);
  assert.equal(await here(), false, 'from the file alone');
  useInjectedFile(path.join(scratch, 'none.json'));
  assert.equal(await here(), true);
  useInjectedFile(file);
});
