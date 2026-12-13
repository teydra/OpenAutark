import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Person } from '../../../src/shared/model/people.ts';
import { hasScopedWorkReader, mayEditCompanyProfile, profileDeviceRows, profileRunAccess } from '../../../src/ui/team/profile-foundation.ts';

test('a live record alone never authorizes reading its task, device or model', () => {
  const view = profileRunAccess({
    agentId: 'ag_a', runId: 'run_a', taskId: 'private_task', startedAt: 12, note: 'private', model: 'private_model', deviceId: 'private_pc',
  });
  assert.equal(view.opened, undefined);
  assert.equal(view.forName, undefined, 'do not infer a principal from a task, requester or device');
  assert.equal(hasScopedWorkReader(), false, 'no authorized Work reader before A');
});

test('Profile authorization fails closed without an authenticated session and never trusts directory rows', () => {
  const person: Person = {
    id: 'human', owner: true, role: 'ceo', name: 'Owner', title: '', avatar: { kind: 'emoji', value: 'O' },
    status: 'active', scopes: { spaces: [], startChats: true, assignAgents: false }, createdAt: 0, updatedAt: 0,
  };
  assert.equal(mayEditCompanyProfile(null), false);
  assert.equal(mayEditCompanyProfile(person as never), false);
  const guest: Person = { ...person, id: 'guest', owner: false, role: 'member', status: 'invited' };
  assert.equal(mayEditCompanyProfile(guest as never), false);
  assert.equal(mayEditCompanyProfile({ kind: 'person', secure: true, allowedMethods: ['settings.update'] }), false,
    'an authenticated colleague looking at a stale owner row is still not the owner');
  assert.equal(mayEditCompanyProfile({ kind: 'owner', secure: true, allowedMethods: [] }), true);
  assert.equal(mayEditCompanyProfile({ kind: 'device', secure: false, allowedMethods: ['settings.update'] }), false);
  assert.equal(mayEditCompanyProfile({ kind: 'device', secure: true, allowedMethods: [] }), false);
  assert.equal(mayEditCompanyProfile({ kind: 'device', secure: true, allowedMethods: ['settings.update'] }), true);
  assert.ok(profileDeviceRows(person, true, true).phoneKey);
  assert.equal(profileDeviceRows(person, true, true).phoneKey?.update, undefined);
  assert.ok(profileDeviceRows(guest, false, true).link);
  assert.equal(profileDeviceRows(guest, false, true).link?.qrUrl, undefined);
  assert.equal(profileDeviceRows(guest, false, false).link, undefined);
  assert.equal(profileDeviceRows({ ...guest, status: 'active', devices: [{ id: 'd', name: 'Phone', createdAt: 1 }] }, false, true).link, undefined);
});
