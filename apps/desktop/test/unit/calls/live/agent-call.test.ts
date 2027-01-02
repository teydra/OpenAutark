// A person calls an agent in the middle of its work (3.1.157): runtime/calls/live/agent-call.ts tells the running turn,
// runtime/agents/call-mark.ts reads `<accept/>` or `<reject>…</reject>` in its next words. Accept keeps its seat, reject
// gives it back with the sentence; an agent without a turn picks up at once; a turn that ends without an answer stays in.
// Owns: these assertions only. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heardAnswer } from '../../../../src/runtime/agents/call-mark.ts';
import { callAgent, callAgents } from '../../../../src/runtime/calls/live/agent-call.ts';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import { liveSetup } from '../live-fixture.ts';

type Setup = ReturnType<typeof liveSetup>;

const seat = (s: Setup, agentId = 'ag_ava') => s.hub.entry('call_1')!.state.agents.find((agent) => agent.agentId === agentId)!;
const bodies = (s: Setup, chat: string) => s.chats.messages(chat).map((message) => message.body);

/** Ava works in another chat, and a call runs in which she has a seat. */
async function atWork(s: Setup) {
  const run = await s.turn(s.work);
  const entry = s.startCall();
  s.hub.setRole('call_1', 'ag_ava', 'in', 'person');
  return { entry, runId: run.request.runId, run };
}

test('an agent at work reads the call once in the turn it runs, and is being asked until it answers', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  const before = s.executor.calls.length;
  assert.equal(await callAgent(s.services, 'call_1', 'ag_ava'), true);
  const told = s.executor.steered.filter((one) => one.agentId === 'ag_ava' && one.text.includes('<accept/>'));
  assert.equal(told.length, 1);
  assert.equal(told[0].runId, runId);
  assert.match(told[0].text, /Call from /);
  assert.match(told[0].text, /<reject>/);
  assert.equal(seat(s).asked, true);
  assert.equal(seat(s).role, 'in', 'in from the first moment: nobody waits in silence');
  assert.ok(s.cut.includes(runId), 'a tool that only waits ends, so the answer comes at once');
  await s.flush();
  assert.equal(s.executor.calls.length, before, 'no turn of its own for a call');
});

test('accept: it stays in, its words lose the tag', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  assert.equal(heardAnswer(s.services, runId, '<accept/>\nI go on with the build.'), 'I go on with the build.');
  assert.deepEqual([seat(s).role, seat(s).asked], ['in', undefined]);
});

test('reject: it is out at once, with its sentence on its seat', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  assert.equal(heardAnswer(s.services, runId, '<reject>I am in the middle of a release.</reject>'), '');
  assert.equal(seat(s).role, 'out');
  assert.equal(seat(s).asked, undefined);
  assert.match(JSON.stringify(seat(s)), /in the middle of a release/);
});

test('reject in a call of just the two: the sentence also stands in the chat, once', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  heardAnswer(s.services, runId, '<reject>I call back at ten.</reject>');
  await s.flush();
  assert.equal(bodies(s, s.call).filter((body) => body === 'I call back at ten.').length, 1);
});

test('a second answer after the first does nothing more: hung up stays hung up', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  heardAnswer(s.services, runId, '<reject>Not now.</reject>');
  heardAnswer(s.services, runId, '<accept/>');
  assert.equal(seat(s).role, 'out');
});

test('a free agent is not asked: it picks up at once', async () => {
  const s = liveSetup();
  s.startCall();
  s.hub.setRole('call_1', 'ag_ben', 'in', 'person');
  assert.equal(await callAgent(s.services, 'call_1', 'ag_ben'), false);
  assert.deepEqual([seat(s, 'ag_ben').role, seat(s, 'ag_ben').asked], ['in', undefined]);
  assert.equal(s.executor.steered.length, 0);
});

test('only agents that are in are told when the call starts', async () => {
  const s = liveSetup();
  await atWork(s);
  s.hub.setRole('call_1', 'ag_ava', 'listening', 'person');
  callAgents(s.services, 'call_1');
  await s.flush();
  assert.equal(s.executor.steered.length, 0);
});

test('its turn ends without an answer: it stays in, nobody is asked any more', async () => {
  const s = liveSetup();
  const { run } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  run.finish();
  await s.flush();
  assert.deepEqual([seat(s).role, seat(s).asked], ['in', undefined]);
});

test('an engine that takes no words in the middle of a turn, and no open note queue: the agent stays in, unasked', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  s.executor.steers = false;
  assert.equal(await callAgent(s.services, 'call_1', 'ag_ava'), false);
  assert.deepEqual([seat(s).role, seat(s).asked], ['in', undefined]);
  assert.equal(heardAnswer(s.services, runId, '<accept/>'), '<accept/>', 'nobody asked this run: its words stay as they are');
});

test('the call ended before the answer: nothing breaks, and the words still lose the tag', async () => {
  const s = liveSetup();
  const { runId } = await atWork(s);
  await callAgent(s.services, 'call_1', 'ag_ava');
  s.log.end(s.call, 'call_1');
  await s.flush();
  const before = bodies(s, s.call).length;
  assert.equal(heardAnswer(s.services, runId, '<reject>Too late.</reject>'), '');
  assert.equal(bodies(s, s.call).length, before);
});

test('in a meeting room the text says so', async () => {
  const s = liveSetup();
  await s.turn(s.work);
  const room = s.chats.create({ title: 'Room', agentIds: ['ag_ava'], createdBy: HUMAN_ID, settings: { room: true } }).id;
  s.log.start(room, 'call_2');
  s.hub.setRole('call_2', 'ag_ava', 'in', 'person');
  assert.equal(await callAgent(s.services, 'call_2', 'ag_ava'), true);
  assert.match(s.executor.steered.at(-1)!.text, /into a meeting/);
});
