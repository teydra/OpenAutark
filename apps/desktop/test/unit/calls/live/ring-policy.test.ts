// RingPolicy (src/runtime/calls/live/ring-policy.ts, Calls rebuilt DESIGN 07.12.2026 §5.7) as a pure table – day and
// night, device setting, alert, urgent and "phone may ring for urgent calls"; knock while the person is in a call; join a
// running ring, queue behind a ring of two; the limits; 'auto' and named devices – and proof (b) end to end: an agent rings
// the person on one chosen device, display only or with sound (chat.call → ring.ts → the ring row, the PC's notice, the
// phones' pushes and the notify event the Android app rings from).
// Owns: these assertions only. Never: a real phone (no ring tests on the person's phones – an emulator or this PC only).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import { callRecord } from '../../../../src/shared/model/call.ts';
import { CALL_SETTINGS_DEFAULT, type CallSettings } from '../../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { ringTargets, type RingTarget } from '../../../../src/runtime/calls/live/presence.ts';
import { deviceAlert, isNight, planRing, RING_AGENT_GAP_MS, type RingAsk, type RingWorld } from '../../../../src/runtime/calls/live/ring-policy.ts';
import { createCalls, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../../src/runtime/devices/repo.ts';
import type { PushFetch } from '../../../../src/runtime/pwa/push.ts';
import { decryptPayload } from '../../../../src/runtime/pwa/webpush-crypto.ts';
import { KvRepo } from '../../../../src/runtime/store/kv.ts';
import { callTools } from '../../../../src/runtime/tools/builtin/call-tool.ts';
import type { ToolContext } from '../../../../src/runtime/tools/types.ts';
import { agent, harness } from '../../chat/harness.ts';
import { fakeVoice } from '../voice-fake.ts';

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const PC: RingTarget = { device: 'dev_pc', name: 'Office PC', n: 1, kind: 'pc', self: true, inUse: true };
const LAPTOP: RingTarget = { device: 'dev_laptop', name: 'Laptop', n: 2, kind: 'pc', inUse: false };
const PHONE: RingTarget = { device: 'dev_pixel', name: 'Pixel phone', n: 3, kind: 'phone', inUse: false };

const world = (extra: Partial<RingWorld> = {}, settings: Partial<CallSettings> = {}): RingWorld => ({
  now: NOW, night: false, settings: { ...CALL_SETTINGS_DEFAULT, ...settings }, targets: [PC, LAPTOP, PHONE], recent: [], ...extra,
});
const ask = (extra: Partial<RingAsk> = {}): RingAsk => ({ agentId: 'ag_ava', devices: 'auto', alert: 'sound', urgent: false, ...extra });

test('deviceAlert: the table of day/night × setting × alert × urgent × ringNight', () => {
  type Row = [night: boolean, kind: 'pc' | 'phone', setting: 'sound' | 'display' | 'never' | undefined, alert: 'sound' | 'display', urgent: boolean, ringNight: 'display' | 'phone-sound', expected: string];
  const rows: Row[] = [
    [false, 'phone', undefined, 'sound', false, 'display', 'sound'],
    [false, 'phone', undefined, 'display', false, 'display', 'display'],
    [false, 'pc', 'display', 'sound', false, 'display', 'display'],
    [false, 'pc', 'never', 'sound', true, 'phone-sound', 'why'],
    [true, 'pc', undefined, 'sound', true, 'phone-sound', 'display'],
    [true, 'phone', undefined, 'sound', false, 'phone-sound', 'display'],
    [true, 'phone', undefined, 'sound', true, 'display', 'display'],
    [true, 'phone', undefined, 'sound', true, 'phone-sound', 'sound'],
    [true, 'phone', 'display', 'sound', true, 'phone-sound', 'display'],
    [true, 'phone', undefined, 'display', true, 'phone-sound', 'display'],
  ];
  for (const [night, kind, setting, alert, urgent, ringNight, expected] of rows) {
    const out = deviceAlert({ alert, kind, ...(setting ? { setting } : {}), night, urgent, ringNight });
    assert.equal('why' in out ? 'why' : out.alert, expected, JSON.stringify({ night, kind, setting, alert, urgent, ringNight }));
  }
  assert.equal(isNight(Date.UTC(2026, 11, 7, 23, 0), 'UTC'), true);
  assert.equal(isNight(Date.UTC(2026, 11, 7, 12, 0), 'UTC'), false);
  assert.equal(isNight(Date.UTC(2026, 11, 7, 12, 0), 'UTC', { from: '11:00', to: '13:00' }), true, 'the person\'s quiet hours');
});

test('planRing: auto rings the phones and a PC in use; named devices by id, number or name; unknown names are skipped', () => {
  const auto = planRing(ask(), world());
  assert.equal(auto.outcome, 'ring');
  assert.deepEqual(auto.devices.map((one) => one.device), ['dev_pc', 'dev_pixel']);
  assert.deepEqual(auto.skipped, [{ device: 'dev_laptop', name: 'Laptop', why: 'not in use now' }]);
  const nobody = planRing(ask(), world({ targets: [{ ...PC, inUse: false }, LAPTOP] }));
  assert.deepEqual(nobody.devices.map((one) => one.device), ['dev_pc', 'dev_laptop'], 'nobody at a PC and no phone: every PC');
  for (const name of ['dev_pixel', '3', 'device 3', '#3', 'Pixel phone', 'pixel']) {
    assert.deepEqual(planRing(ask({ devices: [name] }), world()).devices.map((one) => one.device), ['dev_pixel'], name);
  }
  const unknown = planRing(ask({ devices: ['Fridge', 'Laptop'] }), world());
  assert.deepEqual(unknown.devices.map((one) => one.device), ['dev_laptop'], 'a named PC rings even when not in use');
  assert.equal(unknown.skipped[0].device, 'Fridge');
  assert.equal(planRing(ask({ devices: ['Fridge'] }), world()).outcome, 'refused');
});

test('planRing: loudness – display only by setting or at night, said in skipped; never-devices refuse', () => {
  const display = planRing(ask({ devices: ['Pixel phone'], alert: 'display' }), world());
  assert.deepEqual(display.devices, [{ device: 'dev_pixel', name: 'Pixel phone', alert: 'display' }]);
  assert.deepEqual(display.skipped, []);
  const capped = planRing(ask({ devices: ['Pixel phone'] }), world({}, { devices: { dev_pixel: 'display' } }));
  assert.deepEqual([capped.devices[0].alert, capped.skipped[0]?.why], ['display', 'its setting: display only']);
  const night = planRing(ask(), world({ night: true }));
  assert.deepEqual(night.devices.map((one) => one.alert), ['display', 'display']);
  assert.ok(night.skipped.some((one) => one.why === 'night: display only'));
  const urgentNight = planRing(ask({ urgent: true }), world({ night: true }, { ringNight: 'phone-sound' }));
  assert.deepEqual(urgentNight.devices.map((one) => [one.device, one.alert]), [['dev_pc', 'display'], ['dev_pixel', 'sound']]);
  const never = planRing(ask({ devices: ['Pixel phone'] }), world({}, { devices: { dev_pixel: 'never' } }));
  assert.equal(never.outcome, 'refused');
});

test('planRing: knock in the person\'s call; join a running ring; queue behind two; the limits', () => {
  assert.deepEqual([planRing(ask(), world({ personCall: { callId: 'call_x' } })).outcome, planRing(ask(), world({ personCall: { callId: 'call_x' } })).callId], ['knock', 'call_x']);
  assert.equal(planRing(ask(), world({ ringing: { callId: 'call_r', agents: ['ag_ben'] } })).outcome, 'join-ring');
  assert.equal(planRing(ask(), world({ ringing: { callId: 'call_r', agents: ['ag_ben', 'ag_mia'] } })).outcome, 'queued');
  const three = [{ by: 'ag_ben', at: NOW - 50 * 60_000 }, { by: 'ag_mia', at: NOW - 40 * 60_000 }, { by: 'ag_theo', at: NOW - 10 * 60_000 }];
  const full = planRing(ask({ urgent: true }), world({ recent: three }));
  assert.deepEqual([full.outcome, /3 times in the last hour/.test(full.why ?? '')], ['refused', true], 'three per hour, urgent or not');
  const mine = planRing(ask(), world({ recent: [{ by: 'ag_ava', at: NOW - 10 * 60_000 }] }));
  assert.equal(mine.outcome, 'refused');
  assert.match(mine.why ?? '', /in 20 min/);
  assert.equal(planRing(ask({ urgent: true }), world({ recent: [{ by: 'ag_ava', at: NOW - 10 * 60_000 }] })).outcome, 'ring', 'urgent passes the 30 minutes');
  assert.equal(planRing(ask(), world({ recent: [{ by: 'ag_ava', at: NOW - RING_AGENT_GAP_MS - 1 }] })).outcome, 'ring');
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
  createCalls(services, { voice: fakeVoice(() => '').opener, timers: { set: () => 0, clear: () => undefined }, fetch });
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const tool = callTools.find((one) => one.name === 'chat.call')!;
  const ctx: ToolContext = { agent: ava, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id };
  const call = async (args: Record<string, unknown>) => (await tool.run(args, ctx)).structured as Record<string, any>;
  const row = (callId: string) => h.chats.messages(chat.id, { limit: 20 }).map((m) => callRecord(m)).find((one) => one?.id === callId)!;
  return { ...h, services, chat, call, row, pushes, alerts, stop: () => stopCalls(services) };
}

const pushed = async (pushes: unknown[], count: number) => { for (let i = 0; i < 100 && pushes.length < count; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

test('proof (b): an agent rings the person on one chosen phone, display only – only that phone gets the push, silent; this PC stays quiet', async (t) => {
  const h = ringSetup();
  t.after(h.stop);
  const result = await h.call({ why: 'Build is green', devices: ['Pixel'], alert: 'display' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ringing, [{ device: 'dev_pixel', name: 'Pixel', alert: 'display' }]);
  assert.deepEqual(result.skipped, []);
  assert.match(result.note, /Ringing: Pixel \(display only\)\./);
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
  const result = await h.call({ why: 'Quick decision', devices: ['Office PC'], alert: 'sound' });
  assert.deepEqual(result.ringing, [{ device: 'dev_pc', name: 'Office PC', alert: 'sound' }]);
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].silent, undefined, 'with sound');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(h.pushes, [], 'no phone chosen, none pushed');
  const live = h.of('calls.live').at(-1)?.calls.find((one) => one.callId === result.callId);
  assert.equal(live?.alert, 'sound', 'calls.live says how this PC rings');
});
