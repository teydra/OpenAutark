// identity-sync P4 (cleanup 02.12.2026): Settings › Devices shows each device's number and whose it is. The number is the
// row's own (Device.n); the user's name is read from the numbers island when the row goes out (mesh view, MeshDeps.userName)
// – in devices.list and in every device.upserted the mesh sends (a rename, this device's caps, a removal, a phone's link
// change through emit), never stored. Owns: these assertions only. Never: a real network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Device } from '../../../src/shared/model/devices.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from './fakes.ts';

test('a device row names its user: in devices.list and in each device.upserted the mesh sends', async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock, name: 'Tower' });
  const names = new Map([[1, 'Noah'], [2, 'Anna']]);
  const { bus, events } = recordingBus();
  const mesh = new DeviceMesh({ db, identity, clock, log: silentLog, bus, dial: async () => { throw new Error('no network'); }, userName: (n) => names.get(n) });
  const repo = new DevicesRepo(db);
  repo.upsert({ id: 'dev_pixel', name: 'Pixel', kind: 'phone', role: 'client', fingerprint: 'fp_pixel', addresses: [], caps: {}, status: 'offline', self: false, pairedAt: 1, lastSeenAt: 1 });
  db.run('UPDATE devices SET user_n = 2 WHERE id = ?', ['dev_pixel']); // Anna's phone (the numbers island writes this column)
  const listed = new Map(mesh.list().map((device) => [device.id, device]));
  const self = listed.get(identity.deviceId)!;
  assert.equal(typeof self.n, 'number', 'this device has its number');
  assert.equal(self.userName, names.get(self.user!), 'this device: its user by name');
  assert.equal(listed.get('dev_pixel')!.userName, 'Anna');
  assert.equal(typeof listed.get('dev_pixel')!.n, 'number');

  const upserted = () => events.filter((entry) => entry.event === 'device.upserted').map((entry) => entry.data as Device);
  mesh.rename('dev_pixel', 'Anna’s Pixel');
  mesh.emit('dev_pixel'); // a phone's link changed (connect.ts)
  mesh.updateSelf({ name: 'Tower 2' });
  assert.deepEqual(upserted().map((device) => [device.name, device.userName]), [['Anna’s Pixel', 'Anna'], ['Anna’s Pixel', 'Anna'], ['Tower 2', names.get(self.user!)]]);

  const unnamed = new DeviceMesh({ db, identity, clock, log: silentLog, bus, dial: async () => { throw new Error('no network'); } });
  assert.equal(unnamed.list().find((device) => device.id === 'dev_pixel')!.userName, undefined, 'without the numbers: no name, the row as before');
});
