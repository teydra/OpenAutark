// Pause / Resume of an agent (0.3.24): agents.update takes patch.status – 'paused' and 'idle' only, the runtime's own
// 'working', 'waiting' and 'error' stay refused –; a paused agent's wakes wait and Resume starts them without a restart; a
// Resume while a turn still runs keeps the agent 'working'.
// Owns: these assertions only. Never: the UI's DOM or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerOrg, updateAgent } from '../../../src/runtime/rpc/handlers/org.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { agent } from '../chat/harness.ts';
import { flush, openWakes, setup } from '../dispatcher/fakes.ts';
import { coreFixture, fakeWatch } from '../agent-core/fixture.ts';

const OWNER: ClientScope = { kind: 'owner' };
const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';

test('agents.update: the status can be set to paused and back to idle – nothing else from outside', async () => {
  const f = coreFixture({ watch: fakeWatch().watch });
  try {
    const tom = f.org.create({ name: 'Tom', instructions: 'A.', createdBy: 'human' });
    const services = { org: f.org, db: f.db, clock: f.time } as unknown as RuntimeServices;
    const table = new HandlerTable();
    registerOrg(table);
    const call = async (patch: Record<string, unknown>) => table.get('agents.update')!.handler({ id: tom.id, patch } as never,
      { scope: OWNER, services, extras: {}, topics: new Set(), signal: new AbortController().signal } as unknown as HandlerContext) as Agent;

    assert.equal((await call({ status: 'paused' })).status, 'paused');
    assert.equal(f.org.require(tom.id).status, 'paused');
    assert.equal((await call({ status: 'idle' })).status, 'idle');
    for (const status of ['working', 'waiting', 'error', 'sleeping', 7, null]) {
      await assert.rejects(call({ status }), refused, `${String(status)} is refused`);
      assert.equal(f.org.require(tom.id).status, 'idle', `${String(status)} changed nothing`);
    }
  } finally { f.cleanup(); }
});

test('a pause during a turn drops the step note, so none stands after the turn; a Resume drops one stored with the pause', async () => {
  const f = coreFixture({ watch: fakeWatch().watch });
  try {
    const tom = f.org.create({ name: 'Tom', instructions: 'A.', createdBy: 'human' });
    const ctx = { services: { org: f.org, db: f.db, clock: f.time } } as unknown as HandlerContext;
    f.org.setStatus(tom.id, 'working', 'Running Start-Sleep -Seconds 60');

    const paused = updateAgent({ id: tom.id, patch: { status: 'paused' } }, ctx, 'human');
    assert.equal(paused.statusNote, undefined);
    assert.equal(f.org.require(tom.id).statusNote, undefined);

    f.org.setStatus(tom.id, 'paused', 'Running an older step'); // as a pause of 0.3.25 left it
    assert.equal(updateAgent({ id: tom.id, patch: { status: 'idle' } }, ctx, 'human').statusNote, undefined);

    f.org.setStatus(tom.id, 'waiting', 'waiting for upload');
    assert.equal(updateAgent({ id: tom.id, patch: { role: 'Writer' } }, ctx, 'human').statusNote, 'waiting for upload', 'another edit keeps the note');
  } finally { f.cleanup(); }
});

test('Resume: the wakes a paused agent kept start by themselves; a Resume during a turn keeps the agent working', async () => {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  // The fake org's update: what the real service does for a status patch (saves it, announces the agent).
  Object.assign(h.org, {
    update(id: string, patch: Partial<Agent>) { const saved = Object.assign(h.org.require(id), patch); h.bus.emit('agent.upserted', saved); return saved; },
  });
  const ctx = { services: h.services } as unknown as HandlerContext;
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();

  assert.equal(updateAgent({ id: 'ag_tom', patch: { status: 'paused' } }, ctx, 'human').status, 'paused');
  h.chats.send({ conversationId: chat.id, body: 'while you are paused', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 0, 'no turn while paused');
  assert.equal(openWakes(h.db).length, 1, 'the wake waits');

  assert.equal(updateAgent({ id: 'ag_tom', patch: { status: 'idle' } }, ctx, 'human').status, 'idle');
  await flush();
  assert.equal(h.executor.calls.length, 1, 'Resume started the waiting work');
  assert.equal(h.executor.last().request.agentId, 'ag_tom');

  // Resume while the turn runs (paused and resumed again within it): the status stays 'working', the turn is not touched.
  assert.equal(updateAgent({ id: 'ag_tom', patch: { status: 'paused' } }, ctx, 'human').status, 'paused');
  assert.equal(updateAgent({ id: 'ag_tom', patch: { status: 'idle' } }, ctx, 'human').status, 'working');
  assert.equal(h.executor.last().request.signal.aborted, false);
  h.executor.last().finish();
  await flush();
  assert.equal(h.executor.calls.length, 1);
  await h.dispatcher.stop();
});
