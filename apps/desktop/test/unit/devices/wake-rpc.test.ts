import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { HandlerTable, allowedScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/devices.ts';

const wakeKey = 'wk_TEST_public_half_not_a_real_key';
const devices = [{ id: 'dev_test', caps: { wakeKey, os: 'win32' } }];
const table = new HandlerTable();
register(table);
const entry = table.get('devices.list')!;
const call = async (scope: ClientScope) => entry.handler(undefined, {
  scope,
  services: { devices: { list: () => devices } },
} as unknown as HandlerContext);

test('devices.list RPC refuses named agent sessions, even in an owner scope', async () => {
  for (const scope of [{ kind: 'owner', agentId: 'ag_test' }, { kind: 'owner', person: true, agentId: 'ag_test' }] as const) {
    await assert.rejects(() => call(scope), { code: 'forbidden' });
  }
});

test('devices.list RPC retains wake capability on an unbound CLI without the key', async () => {
  assert.deepEqual(await call({ kind: 'owner' }), [{ id: 'dev_test', caps: { os: 'win32', wakeable: true } }]);
  assert.equal(devices[0].caps.wakeKey, wakeKey);
});

test('devices.list RPC retains the wake key for desktop and secure device sessions', async () => {
  assert.deepEqual(await call({ kind: 'owner', person: true }), devices);
  const phone = { kind: 'device', deviceId: 'dev_phone', capabilities: ['settings'], secure: true } as const;
  const scope = { ...phone, capabilities: [...phone.capabilities] };
  assert.ok(allowedScope(entry.scope, scope));
  assert.deepEqual(await call(scope), devices);
});
