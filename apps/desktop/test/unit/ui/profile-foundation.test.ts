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

test('the Profile uses the existing CEO directory role for writes and offers no pairing secret without A', () => {
  const person: Person = {
    id: 'human', owner: true, role: 'ceo', name: 'Owner', title: '', avatar: { kind: 'emoji', value: 'O' },
    status: 'active', scopes: { spaces: [], startChats: true, assignAgents: false }, createdAt: 0, updatedAt: 0,
  };
  assert.equal(mayEditCompanyProfile(person), true);
  const guest: Person = { ...person, id: 'guest', owner: false, role: 'member', status: 'invited' };
  assert.equal(mayEditCompanyProfile(guest), false);
  assert.ok(profileDeviceRows(person, true, true).phoneKey);
  assert.equal(profileDeviceRows(person, true, true).phoneKey?.update, undefined);
  assert.ok(profileDeviceRows(guest, false, true).link);
  assert.equal(profileDeviceRows(guest, false, true).link?.qrUrl, undefined);
  assert.equal(profileDeviceRows(guest, false, false).link, undefined);
  assert.equal(profileDeviceRows({ ...guest, status: 'active', devices: [{ id: 'd', name: 'Phone', createdAt: 1 }] }, false, true).link, undefined);
});
