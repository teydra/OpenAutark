// Calls rebuilt (DESIGN 07.12.2026 §5.2, package P4-socket): the one voice speaks for several agents. Who it speaks as in a chat
// with more than one agent (the caller, else the pair's agent of a 1:1, else the chat's lead, else the first agent), that only
// a chat without any agent refuses, who the voice names beside it (otherAgents) and the paragraph of its instructions that
// tells it to name the speaker – and that a chat with one agent gets exactly the text it got before.
// Owns: these assertions only. Never: a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { otherAgents, realtimeAgent, realtimeInstructions } from '../../../src/runtime/calls/realtime/setup.ts';
import { agent, harness } from '../chat/harness.ts';

function team() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava', { role: 'Assistant. ' }));
  h.org.add(agent('ag_ben', 'Ben', { role: 'Lead' }));
  h.org.add(agent('ag_cleo', 'Cleo'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Gerd' } }) } });
  const group = h.chats.create({ agentIds: ['ag_ava', 'ag_ben', 'ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_ben' });
  const solo = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const empty = h.chats.create({ agentIds: [], createdBy: HUMAN_ID });
  const direct = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, settings: { direct: true, directPair: ['ag_ava', HUMAN_ID] } });
  return { ...h, group, solo, empty, direct };
}

test('realtimeAgent: the caller, else the pair\'s agent, else the lead; only a chat without an agent refuses', () => {
  const h = team();
  assert.equal(realtimeAgent(h.services, h.group.id), 'ag_ben', 'a group: its lead');
  assert.equal(realtimeAgent(h.services, h.group.id, 'ag_cleo'), 'ag_cleo', 'the one who rang');
  assert.equal(realtimeAgent(h.services, h.group.id, 'ag_gone'), 'ag_ben', 'a caller who is not in the chat is ignored');
  assert.equal(realtimeAgent(h.services, h.direct.id), 'ag_ava', 'a 1:1: the agent of its pair');
  assert.equal(realtimeAgent(h.services, h.solo.id), 'ag_ava');
  assert.throws(() => realtimeAgent(h.services, h.empty.id), (error: Error & { code?: string }) => error.code === 'unavailable' && /this chat has none/.test(error.message));
});

test('select the voice from one membership snapshot, not another read of the chat', (t) => {
  const h = team();
  const members = t.mock.method(h.services.chats, 'members');
  assert.equal(realtimeAgent(h.services, h.group.id), 'ag_ben');
  assert.equal(members.mock.callCount(), 1);
});

test('otherAgents names the rest of the chat with their roles; the instructions tell the one voice to name who speaks', () => {
  const h = team();
  const others = otherAgents(h.services, h.group.id, 'ag_ben');
  assert.deepEqual(others, [{ name: 'Ava', role: 'Assistant.' }, { name: 'Cleo' }]);
  const text = realtimeInstructions(h.services, 'ag_ben', h.group.id, others);
  assert.match(text, /I am Ben, speaking live/);
  assert.match(text, /This call has more agents: Ava \(Assistant\); Cleo\. One voice speaks for all of us\./);
  assert.match(text, /"Ava here: …"/);
  assert.deepEqual(otherAgents(h.services, h.solo.id, 'ag_ava'), []);
});

test('with one agent the instructions are what they were: no team paragraph', () => {
  const h = team();
  assert.equal(realtimeInstructions(h.services, 'ag_ava', h.solo.id), realtimeInstructions(h.services, 'ag_ava', h.solo.id, otherAgents(h.services, h.solo.id, 'ag_ava')));
  assert.doesNotMatch(realtimeInstructions(h.services, 'ag_ava', h.solo.id), /more agents/);
});

test('audit 20.12.2026: the voice answers in at most two sentences, promises nothing and leaves noise and fillers unanswered', () => {
  const h = team();
  const text = realtimeInstructions(h.services, 'ag_ava', h.solo.id);
  assert.match(text, /at most two short (spoken )?sentences/);
  assert.match(text, /I promise no(thing I have not done| result or time)/);
  assert.match(text, /Noise, silence, a filler like "Mhm", a broken fragment, [^.:]* get no answer/);
});
