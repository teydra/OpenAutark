// devices.keep (rpc/handlers/devices.ts): a person lets a device go that is on hold – in the window, with the person token or on
// their paired phone. It lets a device in, so an agent's own wf, the runtime.json token and a guest are refused in every mode.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { OWNER, TestClient, rpcFixture } from './s1-helpers.ts';

const PERSON: Record<string, ClientScope> = { window: { kind: 'owner', person: true, desktop: true }, token: OWNER, phone: { kind: 'device', deviceId: 'dev_phone', secure: true } };
const NOT_PERSON: Record<string, ClientScope> = {
  agentWf: { kind: 'owner', agentId: 'ag_tom' }, runtimeJson: { kind: 'owner' }, guest: { kind: 'owner', guest: true, agentId: 'ag_far' },
  employee: { kind: 'person', personId: 'per_anna000000', deviceId: 'dev_anna00000001', tokenId: 'tok_1' }, plainPhone: { kind: 'device', deviceId: 'dev_phone' },
};

test('devices.keep: the person\'s windows and phone reach it, nobody else does, in Trust AI too', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  const kept: string[] = [];
  Object.assign(f.extras, { company: { keep: (id: string) => { kept.push(id); } } });
  Object.assign(f.services, { security: { current: () => ({ mode: 'trust' }), check: () => 'open', gate: async () => ({ ok: true }) } });
  for (const [who, scope] of Object.entries(PERSON)) {
    assert.deepEqual(await new TestClient(f.server, scope).call('devices.keep', { id: 'dev_desk' }), { ok: true }, who);
    assert.deepEqual(kept.splice(0), ['dev_desk'], who);
  }
  for (const [who, scope] of Object.entries(NOT_PERSON)) {
    await assert.rejects(new TestClient(f.server, scope).call('devices.keep', { id: 'dev_desk' }), (error: { code?: string }) => error.code === 'forbidden', who);
  }
  await assert.rejects(new TestClient(f.server, OWNER).call('devices.keep', {}), (error: { code?: string }) => error.code === 'bad_request', 'no id');
  assert.deepEqual(kept, []);
});
