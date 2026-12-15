// The live hub (runtime/calls/live/hub.ts, DESIGN calls §5.1), the calls.* RPC (rpc/handlers/calls-live.ts) and the tool
// call.say (tools/builtin/call-say.ts): default roles, calls.state at most every 250 ms with immediate emits on a role or
// stop change, the event's topic; the Stop button and Continue over RPC; say / know / correct with and without a voice session.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { topicOf } from '../../../src/shared/api/events.ts';
import type { CallLiveState, CallSayResult } from '../../../src/shared/model/call-live.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { STATE_EVERY_MS } from '../../../src/runtime/calls/live/hub.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as callsLive } from '../../../src/runtime/rpc/handlers/calls-live.ts';
import { register as chats } from '../../../src/runtime/rpc/handlers/chats.ts';
import { callSay } from '../../../src/runtime/tools/builtin/call-say.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { ClockTimers, FakeCallLog, VOICE, fakeSession, flush, liveSetup } from './live-fixture.ts';

const states = (s: ReturnType<typeof liveSetup>) => s.events.filter((event) => event.event === 'calls.state').map((event) => event.data as CallLiveState);

test('default roles: the ringing agent is in, the chat\'s other agents listen; agents it brought are in too', () => {
  const s = liveSetup();
  const one = s.startCall('call_1', 'ag_ben');
  assert.deepEqual(one.state.agents.map((item) => [item.name, item.role]), [['Ava', 'listening'], ['Ben', 'in']]);
  assert.equal(one.state.lead, 'ag_ben');
  assert.equal(one.state.scope, 'chat');
  s.log.end(s.call, 'call_1');
  s.log.records.set('call_2', { id: 'call_2', startedAt: 0, participant: 'device:pc', name: 'Laptop', agents: ['ag_ben'], ring: { by: 'ag_ava', answeredAt: 0, until: 45_000 } } as unknown as CallRecord);
  s.log.start(s.call, 'call_2');
  assert.deepEqual(s.hub.entry('call_2')!.state.agents.map((item) => item.role), ['in', 'in']);
  assert.equal(s.hub.byChat(s.call)?.callId, 'call_2');
  assert.equal(s.hub.entry('call_1'), undefined, 'an ended call is gone');
});

test('calls.state: at once on open, a role or a stop change; lines coalesce to one emit per 250 ms; its topic is the chat', () => {
  const s = liveSetup();
  const entry = s.startCall();
  assert.equal(states(s).length, 1, 'at once on open');
  for (let i = 0; i < 5; i++) { s.hub.addLine(entry, { at: s.clock.now(), who: 'person', name: 'Lena', text: `line ${i}` }); s.timers.advance(40); }
  assert.equal(states(s).length, 1, 'five lines in 200 ms: not yet');
  s.timers.advance(STATE_EVERY_MS);
  assert.equal(states(s).length, 2, 'one emit for all five');
  assert.equal(states(s)[1].caption.length, 5);
  s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  assert.equal(states(s).length, 3, 'a role change at once');
  assert.equal(states(s)[2].agents.find((item) => item.agentId === 'ag_ben')?.role, 'in');
  assert.equal(topicOf('calls.state', entry.state), `chat:${s.call}`);
  for (let i = 0; i < 10; i++) s.hub.addLine(entry, { at: s.clock.now(), who: 'person', name: 'Lena', text: `more ${i}` });
  assert.equal(entry.state.caption.length, 6, 'the caption keeps its last six lines');
});

test('RPC: calls.state shows a call\'s live state, calls.resume goes on; an unknown call is not_found', async (t) => {
  const f = rpcFixture({ table: (() => { const table = new HandlerTable(); chats(table); callsLive(table); return table; })() });
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: 'human' }).id;
  const log = new FakeCallLog();
  const live = createLive(f.services, log, new ClockTimers(f.clock), () => false);
  setLive(f.services, live);
  t.after(() => live.stop());
  log.records.set('call_r', { id: 'call_r', startedAt: 0, participant: 'device:pc', name: 'Laptop', ring: { by: 'ag_ava', answeredAt: 0, until: 45_000 } } as unknown as CallRecord);
  log.start(chat, 'call_r');
  f.dispatcher.active = [{ agentId: 'ag_ava', runId: 'run_1', conversationId: 'task_1', taskId: 'task_1', note: '', startedAt: 0 }];
  const owner = new TestClient(f.server, OWNER);

  assert.deepEqual(await live.stops.stop(live.hub.entry('call_r')!, 'button', { id: 'human' }), ['ag_ava']); // a stop is said by voice; the same path
  assert.deepEqual(f.dispatcher.interrupts, [{ agentId: 'ag_ava', conversationId: 'task_1' }], "stopped in the chat its turn runs in (the task's)");
  assert.equal((await owner.call<CallLiveState>('calls.state', { callId: 'call_r' })).stop?.by, 'button');
  f.dispatcher.active = [];
  assert.deepEqual(await owner.call('calls.resume', { callId: 'call_r', note: 'Use the server' }), { resumed: ['ag_ava'] });
  const wake = f.wakeRows().find((row) => row.agent_id === 'ag_ava' && row.reason === 'manual');
  assert.ok(wake, 'woken on its task');
  assert.equal((await owner.call<CallLiveState>('calls.state', { callId: 'call_r' })).stop, undefined);
  assert.equal((await owner.request('calls.state', { callId: 'call_nope' })).error?.code, 'not_found');
  assert.equal((await owner.request('calls.resume', {})).error?.code, 'bad_request');
});

function ctxOf(s: ReturnType<typeof liveSetup>, agentId: string): ToolContext {
  return { services: s.services, agent: s.org.require(agentId) } as unknown as ToolContext;
}
async function say(s: ReturnType<typeof liveSetup>, args: Record<string, unknown>, agentId = 'ag_ava') {
  const out = await callSay.run(args as never, ctxOf(s, agentId));
  const text = out.content.map((part) => ('text' in part ? part.text : '')).join('');
  return { out, text };
}

test('call.say with a voice session: say → tell, know → a quiet fact, correct → "Correction: …"; each a line of the call', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const session = fakeSession();
  s.hub.attachVoice('call_1', session, VOICE);
  const result = JSON.parse((await say(s, { text: 'The build is green.' })).text) as CallSayResult;
  assert.deepEqual(result, { queued: true, voiceMode: 'live' });
  await say(s, { text: 'The server is called build-01.', how: 'know' });
  await say(s, { text: 'It was the server, not the laptop.', how: 'correct' });
  assert.deepEqual(session.said.filter((line) => !line.startsWith('inform[status')), ['tell: The build is green.', 'inform: The server is called build-01.', 'tell: Correction: It was the server, not the laptop.']);
  assert.deepEqual(entry.lines.map((line) => [line.who, line.text]), [
    ['agent', 'The build is green.'], ['agent', '(for my voice to know) The server is called build-01.'], ['agent', 'Correction: It was the server, not the laptop.'],
  ]);
});

test('call.say on today\'s voice paths: my post in the call\'s chat (know: a silent one); not in a call: a failure', async () => {
  const s = liveSetup();
  s.startCall();
  await say(s, { text: 'The build is green.' });
  await say(s, { text: 'Only for you to know.', how: 'know' });
  const posts = s.chats.messages(s.call, { limit: 20 }).filter((message) => message.authorId === 'ag_ava');
  assert.deepEqual(posts.map((message) => [message.body, Boolean(message.silent)]), [['The build is green.', false], ['Only for you to know.', true]]);
  const out = await say(s, { text: 'hello' }, 'ag_ben');
  assert.ok(!out.out.isError, 'Ben listens: he is in the call too and may give the voice something');
  s.org.add(agent('ag_cid', 'Cid'));
  const none = await say(s, { text: 'hello' }, 'ag_cid');
  assert.equal(none.out.isError, true);
  assert.match(none.text, /no live call/);
  assert.equal((await say(s, { text: '  ' })).out.isError, true);
});

test('call.say into a named call follows who may join it: not a member of its chat, or a private 1:1 – refused, nothing is said', async () => {
  const s = liveSetup();
  s.org.add(agent('ag_cid', 'Cid'));
  const session = fakeSession();
  s.startCall();
  s.hub.attachVoice('call_1', session, VOICE);
  const group = await say(s, { text: 'Let me in.', callId: 'call_1' }, 'ag_cid');
  assert.equal(group.out.isError, true);
  assert.match(group.text, /I cannot speak into this call: not in this chat/);
  const direct = findOrCreateDirect(s.services, 'human', 'ag_ava');
  s.log.records.set('call_d', { id: 'call_d', startedAt: s.clock.now(), participant: 'device:pc', name: 'Laptop', pc: 'pc' } as unknown as CallRecord);
  s.log.start(direct, 'call_d');
  const own = fakeSession();
  s.hub.attachVoice('call_d', own, VOICE);
  const private1 = await say(s, { text: 'Psst.', callId: 'call_d' }, 'ag_ben');
  assert.match(private1.text, /private 1:1/);
  assert.deepEqual([...session.said, ...own.said].filter((line) => line.startsWith('tell')), []);
  assert.ok(!(await say(s, { text: 'Hi.', callId: 'call_d' }, 'ag_ava')).out.isError, 'its own agent may');
  assert.ok(!(await say(s, { text: 'Hi all.', callId: 'call_1' }, 'ag_ben')).out.isError, 'a colleague of the chat may');
});

test('the call\'s lines show what is said, without Markdown; a quiet post is read in the chat and is no line of the call (08.12.2026)', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const post = (body: string, silent: boolean) => s.chats.send({ conversationId: s.call, authorId: 'ag_ava', authorKind: 'agent', body, silent, meta: { call: { id: 'call_1', participant: 'agent:ag_ava', name: 'Ava' } } });
  post('**Suppe für 3**\n\n- [ ] 600 g Kartoffeln\n- [ ] 1 Zwiebel', false);
  post('**Zum Lesen**\n\n- [ ] 1 Karotte', true);
  await flush();
  assert.deepEqual(entry.state.caption.map((line) => line.text), ['Suppe für 3. 600 g Kartoffeln. 1 Zwiebel']);
});
