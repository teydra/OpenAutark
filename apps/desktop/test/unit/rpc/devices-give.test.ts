// devices.give / giveBack / given at the RPC surface (handlers/devices.ts): the owner's own window only – no agent, no token,
// no person of the company, none of the owner's phones – and checked parameters.
// Owns: these assertions only. Never: what a gift does (company/give.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { register } from '../../../src/runtime/rpc/handlers/devices.ts';
import { allowedScope, HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';

const OWNER: ClientScope = { kind: 'owner', person: true };
const METHODS: Array<[string, unknown]> = [
  ['devices.give', { devices: ['dev_a'], to: 'per_anna0001' }], ['devices.giveBack', { id: 'dev_a' }], ['devices.given', { id: 'dev_a' }],
];

function setup() {
  const calls: unknown[][] = [];
  const table = new HandlerTable();
  register(table);
  const record = (name: string, result?: unknown) => (...args: unknown[]) => { calls.push([name, ...args]); return result; };
  const extras = { company: { give: record('give'), giveBack: record('giveBack'), given: record('given', {}) } };
  const call = async (method: string, params: unknown, scope: ClientScope = OWNER, gate = true) => {
    const entry = table.get(method)!;
    if (gate && !allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    return entry.handler(params as never, { scope, extras, services: {}, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext);
  };
  return { calls, call };
}

test('the owner at this device gives, gives back and asks', async () => {
  const { call, calls } = setup();
  assert.deepEqual(await call('devices.give', { devices: ['dev_a', 'dev_b'], to: 'per_anna0001', ceo: true, name: 'Kim' }), { ok: true });
  assert.deepEqual(await call('devices.giveBack', { id: 'dev_a' }), { ok: true });
  assert.deepEqual(await call('devices.given', { id: 'dev_a' }), {});
  assert.deepEqual(calls, [['give', { devices: ['dev_a', 'dev_b'], to: 'per_anna0001', ceo: true, name: 'Kim' }], ['giveBack', 'dev_a'], ['given', 'dev_a']]);
});

test('nobody else: an agent, a token, a member, a CEO person\'s device, the owner\'s phone – the handler refuses by itself too', async () => {
  const { call, calls } = setup();
  const scopes: ClientScope[] = [
    { kind: 'owner', agentId: 'ag_manager1' } as ClientScope, { kind: 'owner', person: true, agentId: 'ag_manager1' } as ClientScope, { kind: 'owner' },
    { kind: 'person', personId: 'per_anna0001', deviceId: 'dev_a', secure: true, role: 'member' } as ClientScope,
    { kind: 'person', personId: 'per_anna0001', deviceId: 'dev_a', secure: true, role: 'ceo' } as ClientScope,
    { kind: 'device', deviceId: 'dev_phone0000001', secure: true }, { kind: 'device', deviceId: 'dev_phone0000001' },
  ];
  for (const scope of scopes) for (const [method, params] of METHODS) for (const gate of [true, false]) {
    await assert.rejects(call(method, params, scope, gate), { code: 'forbidden' }, `${method} ${JSON.stringify(scope)} gate ${gate}`);
  }
  assert.deepEqual(calls, []);
});

test('parameters are checked before anything happens', async () => {
  const { call, calls } = setup();
  const wrong: unknown[] = [
    {}, { devices: [], to: 'per_anna0001' }, { devices: 'dev_a', to: 'per_anna0001' }, { devices: [1], to: 'per_anna0001' }, { devices: ['dev_a'] },
    { devices: ['dev_a'], to: 'per_anna0001', ceo: 'yes' }, { devices: ['dev_a'], to: 'per_anna0001', name: 'x'.repeat(81) }, { devices: ['dev_a'], to: 'per_anna0001', role: 'ceo' },
  ];
  for (const params of wrong) await assert.rejects(call('devices.give', params), { code: 'bad_request' }, JSON.stringify(params));
  assert.deepEqual(calls, []);
});
