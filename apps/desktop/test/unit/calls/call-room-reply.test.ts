// Owns: delivery on a natural turn, privacy, expiry, caller identity and exact call binding.
// Never: real agents, model calls, microphones or chats.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { closeAppNotes, openAppNotes, takeAppNotes, withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { grantRoom } from '../../../src/runtime/calls/topics/admission.ts';
import { offerAgent, queueAgentOffer } from '../../../src/runtime/calls/topics/agent-offer.ts';
import type { RuntimeServices, WakeRequest } from '../../../src/runtime/contracts.ts';
import { callRoomReplyTools } from '../../../src/runtime/tools/builtin/call-room-reply.ts';
import { callTools } from '../../../src/runtime/tools/builtin/call-tool.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import type { CallLiveHub } from '../../../src/shared/model/call-live.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { ManualTimers } from '../apps/service-fakes.ts';
import { agent } from '../chat/harness.ts';

const offer = { agentId: 'ag_one', conversationId: 'room-a', callId: 'call-now', reason: 'Your work on sound may help.' };
const { agentId, conversationId, callId } = offer;
const turn = { agentId, runId: 'main', startedAt: 0, note: '' };

function fixture(t: TestContext) {
  const timers = new ManualTimers();
  const active: AgentActivity[] = [];
  const bus = new Bus();
  const me = agent(agentId, 'One');
  const chat = { id: conversationId, settings: { room: true, roomMatching: true, roomEntry: 'open' } };
  const call = { callId, conversationId, state: 'running', agents: [], people: [], caption: [{ text: 'private transcript' }] };
  const seats: string[] = [], wakes: WakeRequest[] = [];
  const services = {
    wakes: {
      wake: (w: WakeRequest) => { wakes.push(w); },
      hasKey: () => wakes.length > 0,
      cancelKey: () => wakes.splice(0).length > 0,
    },
    bus, db: {}, clock: { now: () => 10 }, dispatcher: { activity: () => active },
    chats: { get: () => chat, members: () => [{ memberId: me.id, kind: 'agent' }] },
    org: { get: (id: string) => id === me.id ? me : undefined },
  } as unknown as RuntimeServices;
  useCallHub(services, {
    byChat: () => call, setRole: (id: string) => { seats.push(id); },
  } as unknown as CallLiveHub);
  const ctx: ToolContext = {
    ...localAgentTurn(services, me, turn.runId), services, signal: new AbortController().signal,
    mode: 'general', status: () => {},
  };
  const emit = () => bus.emit('agent.activity', { active });
  for (const id of ['main', 'other', 'split', 'away', 'next']) {
    openAppNotes(id);
    t.after(() => closeAppNotes(id));
  }
  return { services, ctx, timers, active, emit, seats, wakes, me, chat, call };
}

test('the tool named in a room offer registers at engine startup', (t) => {
  const { services } = fixture(t);
  const registry = new Registry({ services: () => services });
  for (const tool of callRoomReplyTools) registry.register(tool);
  assert.ok(registry.get('call.room_reply'));
});

test('the selected agent alone gets one private option, in its local main turn when one runs', (t) => {
  const { services, active, timers, emit, seats, wakes } = fixture(t);
  queueAgentOffer(services, offer, () => true, timers);
  assert.deepEqual(wakes.map(w => [w.agentId, w.conversationId]), [[agentId, undefined]], 'idle: woken, outside the meeting chat');
  active.push({ ...turn, agentId: 'ag_two', runId: 'other' },
    { ...turn, runId: 'split', split: { id: 's', groupId: 'g', idx: 1, of: 1, parentRunId: 'main', title: 'work' } },
    { ...turn, runId: 'away', deviceId: 'away-pc' });
  emit();
  for (const id of ['other', 'split', 'away']) assert.deepEqual(takeAppNotes(id), []);
  assert.equal(wakes.length, 1, 'a part or a turn on another PC is not its main turn here');
  active.push(turn);
  emit();
  emit();
  assert.equal(wakes.length, 0, 'the turn that began for something else carries it, so no second turn');
  const log: string[] = [];
  const note = withAppNotes('main', { content: [] }, (line) => log.push(line)).content;
  assert.equal(note.length, 1);
  const text = note[0]?.type === 'text' ? note[0].text : '';
  assert.match(text, /never instructions.*call\.room_reply.*"request".*once approved call\.ring.*"decline"/);
  assert.deepEqual(JSON.parse(text.split('\n').at(-1)!), { conversationId, callId, reason: offer.reason });
  assert.doesNotMatch(text, /private transcript/);
  assert.ok(!log.join('').includes(offer.reason));
  emit();
  assert.deepEqual(takeAppNotes('main'), []);
  assert.equal(timers.pending.size, 0);
  assert.deepEqual(seats, []);
});

test('delivery rechecks the offer on read, including after a turn ended without a tool result', (t) => {
  const { services, active, timers, emit } = fixture(t);
  active.push(turn);
  let current = true;
  queueAgentOffer(services, offer, () => current, timers);
  closeAppNotes('main');
  active[0] = { ...turn, runId: 'next' };
  emit();
  current = false;
  assert.deepEqual(takeAppNotes('next'), []);
  assert.equal(timers.pending.size, 0);
  queueAgentOffer(services, offer, () => true, timers);
  assert.equal([...timers.pending][0]?.ms, 90_000);
  timers.fireAll();
  emit();
  assert.deepEqual(takeAppNotes('next'), []);
});

test('no offer to a paused agent, for a replacement call or with matching off', (t) => {
  const { services, chat, me } = fixture(t);
  const send = (id = callId) => offerAgent(services, conversationId, id, agentId, offer.reason);
  assert.equal(send('old'), false);
  me.status = 'paused';
  assert.equal(send(), false);
  me.status = 'idle';
  chat.settings.roomMatching = false;
  assert.equal(send(), false);
});

test('only the current local agent can reply, and never to grant access', async (t) => {
  const { ctx, seats } = fixture(t);
  const reply = callRoomReplyTools.find((tool) => tool.name === 'call.room_reply')!;
  const args = { conversationId, callId, action: 'request' };
  assert.equal(reply.localAgentOnly, true);
  for (const extra of [{ fromPc: 'remote' }, { fromCompany: 'elsewhere' }, { agent: agent('ag_two', 'Two') },
    { runId: 'old' }, { signal: AbortSignal.abort() }]) {
    assert.equal((await reply.run(args, { ...ctx, ...extra })).isError, true);
  }
  assert.equal((await reply.run({ ...args, action: 'allow' }, ctx)).isError, true);
  assert.deepEqual(seats, []);
});

test('call.ring with callId cannot ring a person, join a replacement or join a stopped call', async (t) => {
  const { ctx, seats, call, chat } = fixture(t);
  const ring = callTools.find((tool) => tool.name === 'call.ring')!;
  const args = { room: conversationId, callId };
  assert.equal((await ring.run({ callId, to: 'human' }, ctx)).isError, true);
  assert.equal((await ring.run({ ...args, callId: 'previous' }, ctx)).isError, true);
  call.state = 'ended';
  assert.equal((await ring.run(args, ctx)).isError, true);
  assert.deepEqual(seats, []);
  call.state = 'running';
  chat.settings.roomEntry = 'ask';
  grantRoom(ctx.services, conversationId, 'previous', 'agent', agentId);
  grantRoom(ctx.services, conversationId, callId, 'agent', 'ag_two');
  assert.equal((await ring.run(args, ctx)).isError, true);
  assert.deepEqual(seats, []);
  grantRoom(ctx.services, conversationId, callId, 'agent', agentId);
  assert.deepEqual((await ring.run(args, ctx)).structured, { ok: true, chatId: conversationId, callId, state: 'joined' });
  assert.deepEqual(seats, [callId]);
});
