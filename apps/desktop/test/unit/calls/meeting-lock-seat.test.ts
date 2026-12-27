// A restricted meeting on an employee's PC: the employer's PC joins its call only when the employer is invited
// (runtime/calls/call-peer.ts takesPart). On that PC `human` is the employee and `owner` is the company's first CEO.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { takesPart } from '../../../src/runtime/calls/call-peer.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

test('the employer\'s PC takes part in a restricted meeting only when the employer is invited', () => {
  const h = harness();
  h.org.add(agent('ag_one', 'One'));
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_seat', { self: true }));
  repo.upsert(pc('dev_boss', { joinedAs: 'employee' } as Partial<DeviceRecord>));
  const s = h.services as RuntimeServices;
  const meeting = h.chats.create({ title: 'Invited only', agentIds: ['ag_one'], createdBy: HUMAN_ID, lead: 'ag_one', settings: { meeting: 'restricted' } });
  const group = h.chats.create({ agentIds: ['ag_one'], createdBy: HUMAN_ID, lead: 'ag_one' });
  assert.equal(takesPart(s, group.id, 'dev_boss'), true, 'an ordinary chat: as before');
  assert.equal(takesPart(s, meeting.id, 'dev_boss'), false, 'the employer is not invited');
  assert.equal(takesPart(s, meeting.id, 'dev_seat'), true, 'this PC itself');
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'owner', 'human', 1)", [meeting.id]);
  assert.equal(takesPart(s, meeting.id, 'dev_boss'), true, 'invited');
  h.db.run("UPDATE members SET left_at = 2 WHERE conversation_id = ? AND member_id = 'owner'", [meeting.id]);
  assert.equal(takesPart(s, meeting.id, 'dev_boss'), false, 'left again');
});
