// PwaService access rules: a phone/browser device token works exactly while its accepted device row and token
// exist (B-078 D5, no switch); push config and subscriptions are bound to the calling device (DEV5A); B-087: one held
// from another of my PCs counts as on. The PC is served by `tailscale serve` here (SERVED, a fake status). A paired device
// is made by pair.ts (the pairing flow ends in an accepted row and a token; the PC serves no pairing link any more).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SettingsService } from '../../../src/runtime/contracts.ts';
import { createECDH } from 'node:crypto';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { VapidKeys } from '../../../src/runtime/pwa/vapid.ts';
import { SUBS_NS } from '../../../src/runtime/pwa/held.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { PwaState } from '../../../src/shared/model/devices.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';
import { pairDevice } from './pair.ts';

/** `tailscale serve status --json` of a PC whose https address forwards to the app's port. */
const SERVED = async () => JSON.stringify({ TCP: { 8443: { HTTPS: true } }, Web: { 'pc.tail1.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:47811' } } } } });

function setup() {
  const settings = { pwa: { enabled: true, bind: 'localhost' as 'localhost' | 'lan' | 'tailscale' } };
  const push = new PushService({ db: memoryDb(), clock: new ManualClock(), log: silentLog, vapid: async () => { throw new Error('not in these tests'); } });
  const { bus } = recordingBus();
  const db = memoryDb();
  const clock = new ManualClock();
  const pwa = new PwaService({
    db, clock, bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,',
    settings: {
      get: () => settings,
      update: (patch: { pwa?: Partial<typeof settings.pwa> }) => { Object.assign(settings.pwa, patch.pwa ?? {}); return settings; },
    } as unknown as SettingsService,
    interfaces: () => ({}), serveStatus: SERVED,
  });
  return { pwa, settings, db, clock };
}

test('B-078: no switch gates a paired device – its token works while its row and token exist, Remove ends it', async () => {
  const { pwa, settings, db } = setup();
  const { token, deviceId } = pairDevice(pwa, db, 'Phone');
  assert.deepEqual(pwa.authenticate(token), { kind: 'device', deviceId }, 'one tier: a paired phone is the owner (what needs a secure transport is the method\'s rule)');
  settings.pwa.enabled = false;
  assert.equal(pwa.authenticate(token)?.kind, 'device', 'the old switch value changes nothing');
  assert.equal((await pwa.state()).enabled, true, 'and the state never says "off"');
  await pwa.revoke(deviceId);
  assert.equal(pwa.authenticate(token), undefined);
  assert.equal(pwa.revoked(token), true);
});

test('a token issued before B-078 reads like every other (Einfach-Runde 2: the rules apply to everyone)', async () => {
  const { pwa, db } = setup();
  const before = pairDevice(pwa, db, 'Old browser', 'browser');
  db.run(`UPDATE tokens SET scope = '["todo","chat","tasks","settings","manage"]' WHERE device_id = ?`, [before.deviceId]); // as 0.3.x issued it
  assert.deepEqual(pwa.authenticate(before.token), { kind: 'device', deviceId: before.deviceId });
});

test('pairPhone stores the phone with its key and no token (identity-sync P8: its link and row name it); another key cannot take its id', () => {
  const { pwa, db } = setup();
  const pub = Buffer.alloc(32, 9).toString('base64url');
  const issued = pwa.pairPhone({ id: 'dev_phonepair01', name: 'Pixel 8', publicKey: pub });
  assert.equal(issued.deviceId, 'dev_phonepair01');
  assert.equal('token' in issued, false, 'no token: the phone\'s link names it');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tokens WHERE device_id = ?', ['dev_phonepair01'])?.n, 0);
  assert.throws(() => pwa.pairPhone({ id: 'dev_phonepair01', name: 'Other', publicKey: Buffer.alloc(32, 8).toString('base64url') }), (error: { code?: string }) => error.code === 'conflict');
  assert.throws(() => pwa.pairPhone({ id: 'dev_phonepair02', name: 'Bad', publicKey: 'AAAA' }), (error: { code?: string }) => error.code === 'bad_request');
});

test('pushConfig (DEV5A): the VAPID key for any paired device, "subscribed" only for its own stored subscription', async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const host = fakeHost();
  const settings = { pwa: { enabled: true, bind: 'localhost' as const } };
  const push = new PushService({ db, clock, log: silentLog, vapid: () => VapidKeys.load({ db, host, clock }) });
  const { bus, events } = recordingBus();
  const pwa = new PwaService({
    db, clock, bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,', interfaces: () => ({}), serveStatus: SERVED,
    settings: { get: () => settings, update: () => settings } as unknown as SettingsService,
  });
  const phone = pairDevice(pwa, db, 'Pixel');
  const other = pairDevice(pwa, db, 'Tablet', 'browser');
  const scope = pwa.authenticate(phone.token);
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const subscription = { endpoint: 'https://push.example/pixel', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } };

  const before = await pwa.pushConfig(scope, subscription.endpoint);
  assert.equal(before.pushReady, true);
  assert.equal(before.vapidPublicKey, (await VapidKeys.load({ db, host, clock })).publicKey);
  assert.equal(before.subscribed, false);
  pwa.pushSubscribe(subscription, scope);
  assert.equal((await pwa.pushConfig(scope, subscription.endpoint)).subscribed, true);
  assert.equal((await pwa.pushConfig(scope)).subscribed, true, 'any own subscription without an endpoint');
  assert.equal((await pwa.pushConfig(pwa.authenticate(other.token), subscription.endpoint)).subscribed, false, 'not another device\'s');

  const state = await pwa.state();
  assert.equal(state.vapidPublicKey, before.vapidPublicKey);
  assert.deepEqual(state.devices.map((device) => [device.name, device.notifications]).sort(), [['Pixel', true], ['Tablet', false]]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(events.some(({ event, data }) => event === 'pwa.updated' && (data as PwaState).devices.some((device) => device.notifications)), 'the owner sees it live');

  assert.equal(pwa.pushUnsubscribe(pwa.authenticate(other.token)), 0, 'another device removes nothing of this phone');
  assert.equal(pwa.pushUnsubscribe(scope, subscription.endpoint), 1);
  assert.equal((await pwa.pushConfig(scope)).subscribed, false);

  settings.pwa.enabled = false;
  assert.equal((await pwa.pushConfig(undefined)).pushReady, true, 'B-078: the old switch does not stop push');
});

test('B-087: a phone subscribed at another of my PCs is "on" here too (held through the roster), under this PC\'s own key', async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const host = fakeHost();
  const settings = { pwa: { enabled: true, bind: 'localhost' as const } };
  const push = new PushService({ db, clock, log: silentLog, vapid: () => VapidKeys.load({ db, host, clock }) });
  const pwa = new PwaService({
    db, clock, bus: recordingBus().bus, log: silentLog, push, port: () => 47811, qr: async () => 'data:image/png;base64,', interfaces: () => ({}), serveStatus: SERVED,
    settings: { get: () => settings, update: () => settings } as unknown as SettingsService,
  });
  const phone = pairDevice(pwa, db, 'iPhone');
  const other = pairDevice(pwa, db, 'Tablet', 'browser');
  const endpoint = 'https://web.push.apple.com/QA_iphone';
  // PC A made it under its own key; the roster brought it here (devices/sync/roster.ts).
  new KvRepo(db).set(SUBS_NS, endpoint, { endpoint, data: { endpoint, keys: { p256dh: 'p', auth: 'a' } }, deviceId: phone.deviceId, key: 'BKeyOfPcA' }, clock.now()); // held from my other PC (kinds/push.ts)

  const config = await pwa.pushConfig(pwa.authenticate(phone.token), endpoint);
  assert.equal(config.subscribed, true, 'the phone sees "on" here, so it has no reason to subscribe again under this PC\'s key');
  assert.equal(config.vapidPublicKey, (await VapidKeys.load({ db, host, clock })).publicKey, 'the key stays this PC\'s own');
  assert.equal((await pwa.pushConfig(pwa.authenticate(other.token), endpoint)).subscribed, false, 'not for another device');
  assert.equal((await pwa.pushConfig(pwa.authenticate(phone.token), 'https://web.push.apple.com/QA_other')).subscribed, false, 'not for another endpoint');
  assert.equal(push.count(), 0, 'nothing is stored in this PC\'s own subscriptions');
  const state = await pwa.state();
  assert.deepEqual(state.devices.map((device) => [device.name, device.notifications]).sort(), [['Tablet', false], ['iPhone', true]]);
});
