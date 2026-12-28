// The person's other PCs for the Files cells (src/ui/workspace/linked-pcs.ts, B-081): only the person's own linked PCs count (no
// phone, this PC, an employee's PC, the employer's PC, another CEO's PC, a revoked or pairing one); they and the team's PCs
// (team/runs-on.ts) come from the one device list (src/ui/lib/devices.ts): one devices.list while views hold it, the
// device events keep it current, a reconnect reads it again – and once no view holds it, nothing is read or followed.
// Owns: these assertions only. Never: a real PC, a socket or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Signal } from '@preact/signals';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { people } from '../../../src/ui/lib/people.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { devices, holdDevices } from '../../../src/ui/lib/devices.ts';
import { pcs } from '../../../src/ui/team/runs-on.ts';
import { isOwnPc, linkedPcs, pcName, rootPcs } from '../../../src/ui/workspace/linked-pcs.ts';

const pc = (id: string, extra: Partial<Device> = {}): Device => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});

test('isOwnPc keeps the person\'s own other PCs only', () => {
  assert.equal(isOwnPc(pc('tower')), true);
  assert.equal(isOwnPc(pc('tower', { status: 'offline', joinedAs: 'ceo' })), true, 'offline still counts (the menu says so)');
  assert.equal(isOwnPc(pc('me', { self: true })), false);
  assert.equal(isOwnPc(pc('phone', { kind: 'phone' })), false);
  assert.equal(isOwnPc(pc('lena', { personId: 'pe_1' })), false, 'an employee\'s PC');
  assert.equal(isOwnPc(pc('boss', { joinedAs: 'employee' })), false, 'the employer\'s PC');
  assert.equal(isOwnPc(pc('old', { status: 'revoked' })), false);
  assert.equal(isOwnPc(pc('new', { status: 'pairing' })), false);
  const me = pc('me', { self: true, user: 1, userName: 'Ada' });
  assert.equal(isOwnPc(pc('second', { user: 1, userName: 'Ada' }), me), true);
  assert.equal(isOwnPc(pc('study', { user: 2, userName: 'Ben' }), me), false, 'another CEO\'s PC');
  assert.equal(isOwnPc(pc('unknown'), me), true, 'one CEO: a PC that names no owner is theirs');
  assert.equal(isOwnPc(pc('unknown'), me, true), false, 'several CEOs: it is nobody\'s');
  assert.equal(isOwnPc(pc('study', { user: 2 }), pc('me', { self: true }), true), false, 'this PC names no owner: another CEO\'s PC is not listed');
  assert.equal(isOwnPc(pc('second', { user: 1 }), me, true), true);
  const list = devices as Signal<Device[]>; // read-only for the views
  list.value = [me, pc('study', { user: 2 }), pc('unknown')];
  assert.deepEqual(linkedPcs.value.map((one) => one.id), ['unknown']);
  people.value = [{ id: 'per_ben', name: 'Ben', role: 'ceo', status: 'active' } as Person];
  assert.deepEqual(linkedPcs.value, [], 'another CEO in the people list');
  people.value = [{ id: 'owner', name: 'Olga', role: 'ceo', status: 'active', fromEmployer: true } as Person];
  assert.deepEqual(linkedPcs.value.map((one: Device) => one.id), ['unknown'], 'the CEO of the company this PC joined is not one');
  people.value = [];
  list.value = [];
});

test('one device list while a view holds it: read once, followed, read again after a reconnect; let go, nothing more', async () => {
  const heard = new Map<string, (data: unknown) => void>();
  const opened = new Set<() => void>();
  let lists = 0;
  let answer: Device[] = [pc('tower', { name: 'Tower' }), pc('me', { self: true }), pc('phone', { kind: 'phone' })];
  Object.assign(rpc, {
    call: async (method: string) => { if (method === 'devices.list') { lists++; return answer; } throw new Error(method); },
    on: (event: string, fn: (data: unknown) => void) => { heard.set(event, fn); return () => { heard.delete(event); }; },
    onOpen: (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; },
  });
  session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] } as unknown as SessionInfo;
  const releaseTeam = holdDevices();
  const releaseTab = holdDevices();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(lists, 1, 'two views, one devices.list');
  assert.deepEqual(devices.value.map((d) => d.id), ['tower', 'me', 'phone']);
  assert.deepEqual(linkedPcs.value.map((d) => d.id), ['tower']);
  assert.deepEqual(pcs.value.map((d) => d.id), ['tower', 'me'], 'the team PCs come from the same list');
  assert.equal(pcName('tower'), 'Tower');
  assert.equal(pcName('dev_unknown'), 'another PC');

  heard.get('device.upserted')!(pc('tower', { name: 'Tower', status: 'offline' }));
  assert.equal(linkedPcs.value[0].status, 'offline', 'replaced in place');
  heard.get('device.upserted')!(pc('laptop', { name: 'Laptop' }));
  assert.deepEqual(linkedPcs.value.map((d) => d.id), ['tower', 'laptop']);
  heard.get('device.upserted')!(pc('laptop', { name: 'Laptop', status: 'revoked' }));
  assert.deepEqual(linkedPcs.value.map((d) => d.id), ['tower'], 'a revoked PC is no linked PC');

  answer = [pc('tower', { name: 'Tower' })];
  for (const fn of opened) fn();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(lists, 2, 'a reconnect while held reads it again, once');
  assert.deepEqual(rootPcs().map((d) => d.id), ['tower'], 'one Files cell per own linked PC');

  releaseTeam();
  releaseTeam(); // a second release changes nothing
  assert.equal(opened.size, 1, 'still held by the other view');
  releaseTab();
  assert.equal(opened.size, 0, 'nobody holds it: no reload after a reconnect');
  assert.equal(heard.size, 0, 'and no events followed');
  assert.deepEqual(rootPcs().map((d) => d.id), ['tower'], 'the last list stays for the next view');
});
