// An agent whose PC is away waits; the chat says so – no more than is known – and the person may move it here with one click
// (src/ui/chat/pc-off.ts, 8-L13, CEO 20.12.2026 13:10: "agents can move to another PC, but NOT automatically"). Also: nothing
// in the runtime moves an agent by itself when its PC is away. The Start beside it: device-start.test.ts.
// Owns: these assertions only. Never: a real PC or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Device } from '../../../src/shared/model/devices.ts';
import { agentsWithPcOff, moveHereLabel, pcOffLine } from '../../../src/ui/chat/pc-off.ts';

const pc = (id: string, extra: Partial<Device> = {}): Device => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
});
const agent = (id: string, deviceId?: string, extra: Record<string, unknown> = {}) => [id, { id, name: id.toUpperCase(), deviceId, ...extra }] as const;
const member = (memberId: string, extra: Record<string, unknown> = {}) => ({ memberId, kind: 'agent' as const, ...extra });

test('only an active agent on my own offline PC counts', () => {
  const pcs = [pc('laptop', { self: true }), pc('tower', { status: 'offline' }), pc('nas')];
  const agents = new Map([agent('a', 'tower'), agent('b', 'nas'), agent('c'), agent('d', 'tower', { archivedAt: 1 }), agent('e', 'tower'), agent('f', 'unknown')]);
  const members = [member('a'), member('b'), member('c'), member('d'), member('e', { leftAt: 5 }), member('f'), { memberId: 'human', kind: 'human' as const }];
  assert.deepEqual(agentsWithPcOff(members, agents, pcs), [{ id: 'a', name: 'A', pc: 'tower', pcId: 'tower' }]);
});

test('a company PC (on an employee PC) is never offered to move', () => {
  const pcs = [pc('laptop', { self: true }), pc('office', { status: 'offline', joinedAs: 'employee' } as Partial<Device>)];
  assert.deepEqual(agentsWithPcOff([member('a')], new Map([agent('a', 'office')]), pcs), []);
});
