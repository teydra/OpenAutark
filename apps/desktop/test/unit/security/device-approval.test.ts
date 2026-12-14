import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';

test('device approval needs a secure person session even in Trust AI', async () => {
  const entry = createHandlerTable().get('remote.decide')!;
  const calls: unknown[] = [];
  const ctx = {
    services: {
      settings: { get: () => ({ profile: { name: 'Alex' } }) },
      security: { current: () => ({ mode: 'trust' }) },
    },
    extras: { remote: { decide: (...args: unknown[]) => { calls.push(args); } } },
    signal: new AbortController().signal,
  } as unknown as HandlerContext;
  const call = async (scope: ClientScope | undefined, secure: boolean, accept = true) => entry.handler(
    { id: 'rr_0000000000000001', accept } as never, { ...ctx, scope: scope!, secure },
  );
  for (const scope of [
    undefined,
    { kind: 'owner' },
    { kind: 'owner', agentId: 'ag_alex' },
    { kind: 'owner', agentId: 'ag_alex', person: true },
    { kind: 'peer', deviceId: 'other' },
  ] satisfies Array<ClientScope | undefined>) {
    await assert.rejects(call(scope, true), { code: 'forbidden' });
  }
  const phone = { kind: 'device', deviceId: 'phone', secure: true } as const;
  await assert.rejects(call({ ...phone, secure: false }, false), { code: 'forbidden' });
  assert.deepEqual(calls, []);
  await call({ kind: 'owner', person: true, desktop: true }, true);
  await call(phone, true);
  await call({ kind: 'owner', agentId: 'ag_alex' }, true, false);
  assert.deepEqual(calls.map((args) => (args as unknown[])[1]), [true, true, false]);
});
