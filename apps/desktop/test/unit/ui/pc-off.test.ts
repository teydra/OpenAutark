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

test('the words', () => {
  const konrad = { name: 'Konrad', pc: 'Tower' };
  assert.equal(pcOffLine(konrad), 'Konrad runs on Tower, and Tower can\'t be reached right now – the work waits there until it is back.', 'nothing known yet');
  assert.equal(pcOffLine(konrad, { waiting: true }), 'Konrad runs on Tower. Tower is on, but Autark is closed there – the work waits until it starts.');
  assert.equal(pcOffLine(konrad, { waiting: true, rests: true }), 'Konrad runs on Tower. Autark is resting there and starts by itself when there is work.');
  assert.equal(pcOffLine(konrad, { waiting: false }), 'Konrad runs on Tower, and Tower can\'t be reached – it may be off, asleep or offline. The work waits there until it is back.');
  assert.equal(pcOffLine(konrad, { waiting: true, error: 'Autark did not start on Tower. Try again, or open it there.' }),
    'Konrad runs on Tower. Autark did not start on Tower. Try again, or open it there. The work waits there until it is back.', 'why the last start brought nothing comes first');
  for (const known of [{}, { waiting: true }, { waiting: false }]) assert.doesNotMatch(pcOffLine(konrad, known), /Tower is off/, 'nobody can know that from here');
  assert.equal(moveHereLabel('teydra-server'), 'Move to teydra-server');
  assert.equal(moveHereLabel(undefined), 'Move to this PC');
});

test('the move is the person\'s click only: the component calls agents.update in its click handler, nowhere else', () => {
  const source = readFileSync(path.resolve('src/ui/chat/PcOff.tsx'), 'utf8');
  assert.equal(source.match(/rpc\.call\('agents\.update'/g)?.length, 1);
  assert.match(source, /onClick=\{\(\) => void move\(agent\.id\)\}/);
  assert.doesNotMatch(source, /useEffect/);
  assert.equal(source.match(/startPc\(/g)?.length, 1);
  assert.match(source, /onClick=\{\(\) => void startPc\(pc\)\}/, 'and so is the start');
});
