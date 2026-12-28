// call.leave from an agent's own PC to the PC running the meeting. Two runtime fixtures,
// real call log, hub and mesh handlers; only the transport and directory are in memory.
// Owns: the handoff and self-only tool result. Never: a real device, voice or host click.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../../src/shared/ids.ts';
import { callHub } from '../../../../src/runtime/calls/live/hub-of.ts';
import { answerRoomEnd } from '../../../../src/runtime/calls/topics/end-room.ts';
import { createCalls, stopCalls } from '../../../../src/runtime/calls/wiring.ts';
import { MeshMethods } from '../../../../src/runtime/devices/mesh-methods.ts';
import { DevicesRepo, type DeviceRecord } from '../../../../src/runtime/devices/repo.ts';
import { callLeaveTools } from '../../../../src/runtime/tools/builtin/call-leave.ts';
import { localAgentTurn, type ToolContext } from '../../../../src/runtime/tools/types.ts';
import { agent } from '../../chat/harness.ts';
import { rpcFixture } from '../../rpc/s1-helpers.ts';

const room = 'ch_room', home = 'dev_home', host = 'dev_host', ava = 'ag_ava', ben = 'ag_ben';
const pc = (id: string, self: boolean): DeviceRecord => ({
  id, self, name: id, kind: 'pc', role: 'home', fingerprint: 'fp_' + id, addresses: [], caps: {}, status: 'online',
});

function pair(t: TestContext) {
  const links = new Map<string, MeshMethods>();
  const traffic: Array<{ from: string; method: string; params: unknown }> = [];
  const setup = (id: string, peer: string) => {
    const f = rpcFixture(), s = f.services;
    t.after(() => { stopCalls(s); f.cleanup(); });
    f.org.add(agent(ava, 'Ava', id === host ? { deviceId: home } : {}));
    f.org.add(agent(ben, 'Ben'));
    f.chats.create({ id: room, agentIds: [ava, ben], lead: ava, createdBy: HUMAN_ID, settings: { room: true } });
    const repo = new DevicesRepo(s.db);
    repo.upsert(pc(id, true));
    repo.upsert(pc(peer, false));
    const methods = new MeshMethods();
    links.set(id, methods);
    const devices = {
      register: methods.register.bind(methods),
      online: (to: string) => links.has(to),
      async call(to: string, method: string, params: unknown, signal: AbortSignal = new AbortController().signal) {
        const handle = links.get(to)?.resolve(method, () => 'ceo', false, () => new Error('version'));
        if (!handle) throw new Error('no handler');
        traffic.push({ from: id, method, params });
        return handle(params, id, signal);
      },
    };
    Object.assign(s, { devices });
    const { log } = createCalls(s);
    return { ...f, log, devices, hub: callHub(s)! };
  };
  const sender = setup(home, host), holder = setup(host, home);
  const callId = holder.log.start(room, { key: 'pc', name: 'Office', personId: 'user:1' });
  for (const id of [ava, ben]) holder.hub.setRole(callId, id, 'in', 'person');
  // Only the call row travels. No mirror hub and no tool relay.
  const row = holder.log.record(room, callId)!;
  sender.chats.send({ conversationId: room, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID,
    authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call' }, call: row } });
  const ctx: ToolContext = {
    ...localAgentTurn(sender.services, sender.org.get(ava)!, 'run_1'), services: sender.services,
    mode: 'general', signal: new AbortController().signal, status: () => undefined, conversationId: room,
  };
  const run = (args: Record<string, unknown>, context = ctx) => callLeaveTools[0].run(args, context);
  const role = (id: string) => holder.hub.byChat(room)?.agents.find(a => a.agentId === id)?.role;
  return { sender, holder, role, traffic, callId, ctx, run };
}

test('the linked agent can step back or leave only its own seat; receipt cannot be used after rejoining', async t => {
  const { sender, holder, role, traffic, callId, run } = pair(t);
  assert.equal(sender.hub.state(callId), undefined);
  assert.deepEqual((await run({ to: 'listening', call: callId })).structured, { ok: true, role: 'listening' });
  assert.equal(role(ava), 'listening');
  const left = await run({ to: 'out' });
  assert.deepEqual(left.structured, { ok: true, role: 'out' });
  assert.ok(left.content.some(part => part.type === 'text' && part.text.includes('only my seat')));
  assert.equal(role(ava), 'out');
  assert.equal(role(ben), 'in');
  assert.equal(holder.log.record(room, callId)?.endedAt, undefined);
  const last = traffic.filter(m => m.from === home && m.method === 'calls.agentLeave').at(-1)!;
  holder.hub.setRole(callId, ava, 'in', 'person');
  assert.equal(await sender.devices.call(host, last.method, last.params), 'denied');
  assert.equal(role(ava), 'in');
});

test('rejects a mismatched turn, a different home PC and a stale call id', async t => {
  const { holder, role, run, ctx, callId } = pair(t);
  assert.equal((await run({ to: 'out' }, { ...ctx, runId: 'wrong' })).isError, true);
  assert.equal((await run({ to: 'out', call: 'call_old' })).isError, true);
  assert.equal(role(ava), 'in');
  holder.org.add(agent(ava, 'Ava', { deviceId: 'dev_elsewhere' }));
  assert.equal((await run({ to: 'out', call: callId })).isError, true);
  assert.equal(role(ava), 'in');
  holder.org.add(agent(ava, 'Ava', { deviceId: home }));
  holder.log.end(callId);
  const next = holder.log.start(room, { key: 'pc', name: 'Office' });
  holder.hub.setRole(next, ava, 'in', 'person');
  assert.equal((await run({ to: 'out' })).isError, true);
  assert.equal(role(ava), 'in');
});

test('an explicit end for all is only a question on the current host leg', async t => {
  const { holder, callId, role, run } = pair(t);
  Object.assign(holder.services, { numbers: {
    self: () => ({ user: 1, device: 1 }), device: () => ({ user: 1 }),
    user: () => ({ ref: HUMAN_ID, role: 'ceo', status: 'active', kind: 'human' }),
  } });
  const result = await run({ to: 'request-end-for-everyone' });
  assert.equal((result.structured as { ended?: boolean })?.ended, false);
  assert.ok(answerRoomEnd(holder.services, room, callId, 'pc', { action: 'read' }).pending);
  assert.equal(role(ava), 'in');
  assert.equal(role(ben), 'in');
  assert.equal(holder.log.record(room, callId)?.endedAt, undefined);
});

test('a lost acknowledgement never reports a successful departure', async t => {
  const { sender, run, role } = pair(t);
  const send = sender.devices.call;
  sender.devices.call = async (...args) => { await send(...args); throw new Error('lost reply'); };
  assert.equal((await run({ to: 'out' })).isError, true);
  assert.equal(role(ava), 'out');
  assert.equal(role(ben), 'in');
});
