// devices.give / giveBack / given at the RPC surface (handlers/devices.ts): the owner's own window, and in Trust AI mode whoever has the owner
// token (a local agent, a `wf --data`; CEO 20.12.2026) – in Secure mode no token, never a person of the company or the owner's phones – and checked parameters.
// Owns: these assertions only. Never: what a gift does (company/give.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { register } from '../../../src/runtime/rpc/handlers/devices.ts';
import { allowedScope, HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { isPersonScope } from '../../../src/runtime/security/rpc-guard.ts';
import { fixture, nextMessage, openSocket, PERSON_TOKEN } from '../http/fixture.ts';

const OWNER: ClientScope = { kind: 'owner', desktop: true, person: true };
const METHODS: Array<[string, unknown]> = [
  ['devices.give', { devices: ['dev_a'], to: 'per_anna0001' }], ['devices.giveBack', { id: 'dev_a' }], ['devices.given', { id: 'dev_a' }],
];

function setup() {
  const calls: unknown[][] = [];
  const table = new HandlerTable();
  register(table);
  const record = (name: string, result?: unknown) => (...args: unknown[]) => { calls.push([name, ...args]); return result; };
  const extras = { company: { give: record('give'), giveBack: record('giveBack'), given: record('given', {}) } };
  const call = async (method: string, params: unknown, scope: ClientScope = OWNER, gate = true, services: unknown = {}) => {
    const entry = table.get(method)!;
    if (gate && !allowedScope(entry.rule, scope)) throw new WorkforceError('forbidden', 'Not allowed');
    return entry.handler(params as never, { scope, extras, services, topics: new Set(), signal: new AbortController().signal, secure: true } as unknown as HandlerContext);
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

test('nobody else: an agent, a token, a member, a CEO person\'s device, the owner\'s phone, the person\'s token over http, the app\'s own link – the handler refuses by itself too', async () => {
  const { call, calls } = setup();
  const scopes: ClientScope[] = [
    { kind: 'owner', person: true }, { kind: 'owner', main: true, person: true }, { kind: 'owner', desktop: true }, { kind: 'owner', desktop: true, person: true, agentId: 'ag_manager1' },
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

test('in Trust AI mode a named local agent and a session that names none (a `wf --data`, the person\'s token) give, give back and ask; in Secure mode, archived, unknown, a guest or a phone they do not', async () => {
  const { call, calls } = setup();
  const world = (mode: string, agent?: unknown) => ({ security: { current: () => ({ mode }) }, settings: { get: () => ({ security: { mode } }) }, org: { get: () => agent } });
  const live = { name: 'Manager' };
  const agent: ClientScope = { kind: 'owner', agentId: 'ag_manager1' };
  for (const scope of [agent, { kind: 'owner' }, { kind: 'owner', person: true }] as ClientScope[]) {
    for (const [method, params] of METHODS) await call(method, params, scope, true, world('trust', live));
  }
  assert.deepEqual(calls.map(([name]) => name), ['give', 'giveBack', 'given', 'give', 'giveBack', 'given', 'give', 'giveBack', 'given']);
  calls.length = 0;
  const refused: Array<[ClientScope, unknown]> = [
    [agent, world('secure', live)], [agent, world('trust')], [agent, world('trust', { ...live, archivedAt: 1 })], [{ kind: 'owner' }, world('secure', live)],
    [{ kind: 'owner', person: true }, world('secure', live)], [{ kind: 'owner', agentId: 'ag_manager1', guest: true }, world('trust', live)],
    [{ kind: 'device', deviceId: 'dev_phone0000001', secure: true }, world('trust', live)],
    [{ kind: 'peer', deviceId: 'pc' }, world('trust', live)], [{ kind: 'agent', agentId: 'ag_manager1', runId: 'r' }, world('trust', live)],
  ];
  for (const [scope, services] of refused) for (const [method, params] of METHODS) {
    await assert.rejects(call(method, params, scope, false, services), { code: 'forbidden' }, `${method} ${JSON.stringify(scope)}`);
  }
  assert.deepEqual(calls, []);
});

test('over the real http server the person\'s token – a command line, a browser here – is the person, but not the window (outside Trust AI mode)', async () => {
  const f = fixture();
  try {
    const { port } = await f.server.listen();
    const ws = await openSocket(`ws://127.0.0.1:${port}/ws`);
    ws.send(JSON.stringify({ protocol: 1, token: PERSON_TOKEN, client: 'cli' }));
    ws.send(JSON.stringify({ id: 1, method: 'session.info' }));
    await nextMessage(ws);
    ws.close();
    const scope = f.rpc.attached[0]!.scope;
    assert.equal(isPersonScope(scope), true);
    const { call, calls } = setup();
    for (const [method, params] of METHODS) await assert.rejects(call(method, params, scope), { code: 'forbidden' }, method);
    assert.deepEqual(calls, []);
  } finally { await f.close(); }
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
