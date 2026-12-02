// identity-sync P4: numbers come in where a user or a device comes in today. A device row stored through the one repo door
// (pairing, accepting a phone, a browser, the devices list) takes the next free number and keeps it when it is removed and paired
// again – an employer's PC (another company) none; a hire is a user with the next free number; with stamps on (P6: the sync
// takes the lists first) its id and a new space's are this device's next stamp; stamps off or a database without a numbered
// device keep the old shape (the fallback).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';
import { SEED, T, company } from './rig.ts';

const device = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
  id, name: id, kind: 'phone', role: 'client', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, pairedAt: T + 900, ...extra,
});

test('a device row stored through the repo takes the next free number, its person as user, and keeps it', () => {
  const db = company(SEED);
  const numbers = createNumbers({ db, clock: { now: () => T } });
  const repo = new DevicesRepo(db);
  const ipad = repo.upsert(device('dev_ipad', { kind: 'browser' }));
  assert.deepEqual([ipad.n, ipad.user], [6, 1], 'the next free number, the owner as its user');
  assert.equal(numbers.device(6)?.addedBy, 1, 'this device accepted it');
  repo.patch('dev_ipad', { status: 'revoked', revokedAt: T + 1000 });
  assert.equal(repo.get('dev_ipad')?.n, 6, 'a removed device keeps its number');
  assert.equal(repo.upsert(device('dev_ipad', { kind: 'browser' })).n, 6, 'paired again: the same number');
  assert.deepEqual([repo.upsert(device('dev_anna', { personId: 'per_anna0001' })).user, repo.get('dev_anna')?.n], [5, 7], "a person's phone is that person's");
  assert.equal(repo.upsert(device('dev_boss', { kind: 'pc', role: 'home', joinedAs: 'employee' })).n, undefined, "the employer's PC is another company's");
  assert.equal(repo.upsert(device('dev_gone', { revokedAt: T })).n, undefined, 'a row stored removed gets none');
});

test('a hire is a user with the next free number and, with stamps on, a stamp as its id; a space too; stamps off or no numbers – the old shape', () => {
  const off = company(SEED);
  createNumbers({ db: off, clock: { now: () => T } }); // stamps off: until the sync takes the lists first (P6)
  const before = new Org({ db: off, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') }).create({ name: 'Ole', role: 'Research', createdBy: 'human' });
  assert.match(before.id, /^ag_[0-9a-z]{8}$/, 'stamps off: the old shape');
  assert.equal(off.get<{ n: number }>('SELECT n FROM users WHERE ref = ?', [before.id])?.n, 7, 'and still a user with the next free number');

  const db = company(SEED);
  createNumbers({ db, clock: { now: () => T }, stampIds: true });
  const org = new Org({ db, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  const mara = org.create({ name: 'Mara', role: 'Research', createdBy: 'human' });
  assert.equal(mara.id, '1.1.1', "the CEO's first stamp on device 1");
  assert.equal(db.get<{ n: number }>('SELECT n FROM users WHERE ref = ?', [mara.id])?.n, 7, 'the next free user number');
  const nico = org.create({ name: 'Nico', role: 'Helper', createdBy: mara.id });
  assert.equal(nico.id, '7.1.1', "hired by Mara: Mara's own counter");
  const space = org.saveSpace({ name: 'Lab' });
  assert.ok(isStamp(space.id), space.id);

  const fresh = memoryDb(); // a database whose device has no number yet
  const solo = new Org({ db: fresh, bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
  assert.match(solo.ensureSeed()!.id, /^ag_[0-9a-z]{8}$/, 'the fallback: an old-shape id, nothing waits');
});
