// B-084 (devices/connect-signals.ts): host 'online' sends this PC to the meeting server at once like resume/unlock, and a
// connect request's notice carries the route to Settings › Devices, which the 'notify' event and the push channels keep.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICES_ROUTE, connectNotice, nudgesMeeting } from '../../../src/runtime/devices/connect-signals.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import type { RemoteIncoming } from '../../../src/shared/model/remote.ts';
import { ManualClock, recordingBus, silentLog } from './fakes.ts';

test('online, resume and unlock nudge the meeting server; suspend and lock do not', () => {
  assert.deepEqual((['resume', 'unlock', 'online', 'suspend', 'lock'] as const).filter(nudgesMeeting), ['resume', 'unlock', 'online']);
});

test('a connect request\'s notice opens Settings › Devices, on the event and on every push channel', () => {
  const view: RemoteIncoming = { id: 'ri_1', kind: 'company', deviceKind: 'phone', deviceId: 'dev_pixel0000001', name: 'Pixel', fingerprint: 'f'.repeat(64), expiresAt: 1, types: true };
  const notice = connectNotice(view);
  assert.equal(notice.route, '#/settings/devices');
  assert.equal(DEVICES_ROUTE, '#/settings/devices');
  assert.equal(notice.title, 'The phone Pixel asks to join');
  assert.equal(notice.body, 'As a device of the company. To accept, type the code it shows in Settings › Devices.');
  assert.equal(connectNotice({ ...view, kind: 'personal', deviceKind: 'pc', name: 'Tower', user: { n: 2, name: 'Lena' } }).body, "As Lena's device. To accept, type the code it shows in Settings › Devices.");

  // without the server: no name before the digits are right, nothing to type after them or with the QR code
  assert.deepEqual(connectNotice({ ...view, typed: 'digits' }), { kind: 'important', title: 'Somebody wants to join', body: 'Type the four digits the new device shows: Settings › Devices.', route: DEVICES_ROUTE });
  const right = connectNotice({ ...view, typed: 'accept' });
  assert.deepEqual([right.title, right.body], ['The phone Pixel asks to join', 'As a device of the company. To accept, open Settings › Devices.']);

  const { bus, events } = recordingBus();
  const settings = { get: () => ({ notifications: { enabled: true, sound: true, pushFor: [] } }) };
  const service = new Notifications({ bus, host: { notify: async () => true }, settings: settings as never, clock: new ManualClock(), log: silentLog });
  const pushed: unknown[] = [];
  service.addChannel((message) => { pushed.push(message); });
  service.notify(notice);
  assert.equal((events.find((entry) => entry.event === 'notify')?.data as { route?: string }).route, DEVICES_ROUTE);
  assert.equal((pushed[0] as { route?: string }).route, DEVICES_ROUTE);
});
