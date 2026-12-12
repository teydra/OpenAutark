// agents.contextInspect at the RPC door: no production reads until 0P establishes authenticated attribution.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { capturesOf } from '../../../src/runtime/context/request-capture.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

test('Context RPC reveals no capture without trusted run attribution, even for the local person or the agent itself', async () => {
  const db = {};
  const store = capturesOf(db);
  for (const principal of ['company', 'user:7']) {
    store.capture(principal, { engine: 'claude', agentId: 'tom', runId: 'r1' }, (x) => x, () => 1)('outgoing', '{"system":"private"}');
    assert.ok(store.inspect(principal, { id: 'tom' }).record, 'a capture exists; the RPC must not expose it');
  }
  const services = {
    db, org: { require: () => ({}) },
    dispatcher: { activity: () => [{ agentId: 'tom', runId: 'r1' }] },
    runs: { get: () => ({ agentId: 'tom', id: 'r1', status: 'running', principal: 'user:7' }) },
  };
  const callers: ClientScope[] = [
    { kind: 'owner', person: true },
    { kind: 'device', deviceId: 'd', secure: true },
    { kind: 'owner', agentId: 'tom' },
    { kind: 'owner', agentId: 'mara' },
    { kind: 'agent', agentId: 'tom', runId: 'r1' },
    { kind: 'owner' },
    { kind: 'peer', deviceId: 'd' },
  ];
  const rpc = createHandlerTable().get('agents.contextInspect')!;
  for (const scope of callers) {
    const ctx = { scope, services } as unknown as HandlerContext;
    await assert.rejects(async () => rpc.handler({ id: 'tom' } as never, ctx), { code: 'forbidden' }, JSON.stringify(scope));
  }
});
