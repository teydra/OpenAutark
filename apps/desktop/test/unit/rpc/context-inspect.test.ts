// agents.contextInspect at the RPC door: the person reads every agent's request, an agent only its own, during its turn.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { capturesOf } from '../../../src/runtime/context/request-capture.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

/** `live`: the running turns, each with the principal it acts for (absent: the company). */
async function call(scope: ClientScope, target: string, live: { agentId: string; principal?: string }[]): Promise<unknown> {
  const db = {};
  capturesOf(db).capture('company', { engine: 'claude', agentId: 'tom', runId: 'r0' }, (x) => x, () => 1)('outgoing', '{"system":"toms"}');
  const runs = live.map((turn, i) => ({ ...turn, id: `r${i}`, status: 'running' }));
  const services = {
    db, org: { require: () => ({}) },
    dispatcher: { activity: () => runs.map((run) => ({ agentId: run.agentId, runId: run.id })) },
    runs: { get: (runId: string) => runs.find((run) => run.id === runId) },
  };
  const ctx = { scope, services } as unknown as HandlerContext;
  return await createHandlerTable().get('agents.contextInspect')!.handler({ id: target } as never, ctx);
}

const forbidden = { code: 'forbidden' };
const tom: ClientScope = { kind: 'owner', agentId: 'tom' };
const mara: ClientScope = { kind: 'owner', agentId: 'mara' };

test('the person and an agent in its own turn read the request', async () => {
  for (const [scope, live] of [[{ kind: 'owner', person: true }, []], [tom, [{ agentId: 'tom' }]]] as const) {
    assert.equal((await call(scope, 'tom', [...live]) as { record: { agentId: string } }).record.agentId, 'tom');
  }
});

test('a colleague acting for the same principal is denied, and so is one acting for another person', async () => {
  await assert.rejects(call(mara, 'tom', [{ agentId: 'tom' }, { agentId: 'mara' }]), forbidden);
  await assert.rejects(call(mara, 'tom', [{ agentId: 'tom' }, { agentId: 'mara', principal: 'user:7' }]), forbidden);
});

test('an agent between turns is denied its own request', async () => {
  await assert.rejects(call(tom, 'tom', []), forbidden);
  await assert.rejects(call(tom, 'tom', [{ agentId: 'mara' }]), forbidden);
});
