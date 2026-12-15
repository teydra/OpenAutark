// B-081: chat.call (src/runtime/tools/builtin/call-tool.ts) with the real chat service and the rings (calls/ring.ts):
// Direct calls ring; group conversations are rooms that join without ringing. Existing calls are returned, not rung twice.
// Owns: these assertions only. Never: a real push service.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { callLogOf, createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { ALREADY_NOTE, CALL_NOTE, RINGING_NOTE, callTools, ringingNote } from '../../../src/runtime/tools/builtin/call-tool.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeVoice } from '../calls/voice-fake.ts';
import { FakeHub } from '../calls/live/fake-hub.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';

const timers = { set: () => 0, clear: () => undefined };
const tool = callTools.find((one) => one.name === 'chat.call')!;

function setup() {
  const h = harness();
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  h.org.add(agent('ag_lena', 'Lena'));
  Object.assign(h.services, { secrets: { redact: (text: string) => text }, settings: { get: () => ({ profile: { name: 'Gerd' } }) } });
  const services = h.services as RuntimeServices;
  createCalls(services, { voice: fakeVoice(() => '').opener, timers });
  const withPerson = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const agentsOnly = h.chats.create({ agentIds: ['ag_ava', 'ag_lena'], humans: false, createdBy: 'ag_ava' });
  const ctx = (conversationId?: string): ToolContext => ({ agent: ava, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, ...(conversationId ? { conversationId } : {}) });
  const call = async (args: Record<string, unknown>, conversationId?: string) => {
    const out = await tool.run(args, ctx(conversationId));
    return { error: out.isError ? (out.content[0] as { text: string }).text : undefined, result: out.structured as Record<string, any> | undefined };
  };
  const ringRow = (conversationId: string) => h.chats.messages(conversationId, { limit: 20 }).map((m) => callRecord(m)).find(Boolean);
  return { ...h, services, withPerson, agentsOnly, call, ringRow, stop: () => stopCalls(services) };
}

test('a direct call rings once, then reports its existing ringing or running state', async (t) => {
  const h = setup();
  t.after(h.stop);
  const { result } = await h.call({ to: 'human', why: 'Logo decision', say: 'A quick logo question.' });
  assert.equal(result?.ok, true);
  assert.equal(result?.state, 'ringing');
  assert.deepEqual(result?.ringing, [{ device: 'pc', name: 'This PC', alert: 'sound' }]);
  assert.equal(result?.untilIso, new Date(h.clock.now() + 45_000).toISOString());
  assert.equal(result?.note, ringingNote([{ device: 'pc', name: 'This PC', alert: 'sound' }]));
  const record = h.ringRow(result?.chatId)!;
  assert.equal(record.id, result?.callId);
  assert.deepEqual([record.ring?.by, record.ring?.why, record.ring?.say, record.agents], ['ag_ava', 'Logo decision', 'A quick logo question.', ['ag_ava']]);
  const again = await h.call({ to: 'human', why: 'Something else' });
  assert.deepEqual(again.result, { ok: true, callId: record.id, state: 'already', ringing: [], skipped: [], note: RINGING_NOTE, chatId: result?.chatId });
  callLogOf(h.services)!.attach(result?.chatId, record.id, { key: 'pc', name: 'Office PC', personId: 'user:1' });
  const running = await h.call({ to: 'human', why: 'Something else' });
  assert.deepEqual(running.result, { ok: true, callId: record.id, state: 'already', ringing: [], skipped: [], note: ALREADY_NOTE, chatId: result?.chatId });
});

test('a group context can neither choose the recipient nor receive the call record', async (t) => {
  const h = setup();
  t.after(h.stop);
  for (const chat of [h.withPerson, h.agentsOnly]) {
    assert.match((await h.call({ why: 'Budget' }, chat.id)).error ?? '', /Name one user/);
    assert.equal(h.ringRow(chat.id), undefined);
  }
  const direct = await h.call({ to: 'human', why: 'Budget' }, h.agentsOnly.id);
  assert.deepEqual(h.chats.members(direct.result?.chatId).map((m) => m.memberId).sort(), [HUMAN_ID, 'ag_ava'].sort());
  assert.equal(h.ringRow(direct.result?.chatId)?.ring?.why, 'Budget');
  const none = await h.call({ to: 'human', why: '  ' });
  assert.match(none.error ?? '', /why says what the call is about/);
});

test('the texts are mine: first person, an option, one hint line', () => {
  assert.match(tool.description, /1:1/);
  assert.match(tool.description, /without ringing/);
  for (const text of [tool.description, CALL_NOTE, RINGING_NOTE, ALREADY_NOTE]) assert.doesNotMatch(text, /\b(must|allowed|only if|ask first|never)\b/i);
  assert.match(CALL_NOTE, /my live voice/);
  assert.doesNotMatch(RINGING_NOTE, /read aloud/, 'lines written while it rings are read in the chat, not aloud');
});

test('direct target rings the pair; a group room without a call does not ring', async (t) => {
  const h = setup(); t.after(h.stop);
  const empty = await h.call({ room: h.withPerson.id });
  assert.match(String(empty.result?.note), /Nobody is in/);
  assert.equal(h.ringRow(h.withPerson.id), undefined);
  const called = await h.call({ to: 'human', why: 'Talk' }, h.withPerson.id);
  assert.equal(called.result?.state, 'ringing');
  assert.notEqual(called.result?.chatId, h.withPerson.id);
  assert.match((await h.call({ to: 'Ben' })).error ?? '', /call.invite/);
});

test('joining a running room sets the agent role without ringing; outsiders cannot join', async (t) => {
  const h = setup(); t.after(h.stop);
  const roles: unknown[][] = [];
  const { useCallHub } = await import('../../../src/runtime/calls/live/hub-of.ts');
  useCallHub(h.services, {
    byChat: (id: string) => id === h.withPerson.id ? { callId: 'running', conversationId: id } : undefined,
    setRole: (...args: unknown[]) => { roles.push(args); },
  } as any);
  const joined = await h.call({ room: h.withPerson.id });
  assert.equal(joined.result?.state, 'joined');
  assert.deepEqual(roles[0]?.slice(0, 4), ['running', 'ag_ava', 'in', 'agent:ag_ava']);
  assert.equal(h.ringRow(h.withPerson.id), undefined);
  const privateRoom = h.chats.create({ agentIds: ['ag_ben'], humans: false, createdBy: 'ag_ben' });
  assert.match((await h.call({ room: privateRoom.id })).error ?? '', /not a member/);
  assert.equal(roles.length, 1);
});

test('chat.call: the agent chooses volume and vibrate per call; they reach the ring row, and a missing choice leaves today\'s ring', async (t) => {
  const props = (tool.inputSchema as { properties: Record<string, any> }).properties;
  assert.deepEqual(props.alert.enum, ['sound', 'display']);
  assert.deepEqual([props.volume.type, props.volume.minimum, props.volume.maximum], ['integer', 0, 100]);
  assert.equal(props.vibrate.type, 'boolean');
  const h = setup();
  t.after(h.stop);
  const soft = await h.call({ to: 'human', why: 'Friendly ping', volume: 35, vibrate: false });
  assert.equal(soft.result?.state, 'ringing');
  const row = h.ringRow(soft.result?.chatId)!;
  assert.deepEqual([row.ring?.volume, row.ring?.vibrate, row.ring?.alert], [35, false, 'sound'], 'the choice is in the ring row (the notify, the PC window and other PCs read it from there)');
  assert.equal(soft.result?.note, ringingNote([{ device: 'pc', name: 'This PC', alert: 'sound' }], { volume: 35, vibrate: false }));
  assert.match(String(soft.result?.note), /This PC \(sound, volume 35, no vibration\)/);
});

test('chat.call: a volume outside 0–100 is cut to it, a display call keeps its alert, and no choice adds no field', async (t) => {
  const loud = setup();
  t.after(loud.stop);
  const a = await loud.call({ to: 'human', why: 'Loud', volume: 250.4 });
  assert.equal(loud.ringRow(a.result?.chatId)?.ring?.volume, 100);
  const quiet = setup();
  t.after(quiet.stop);
  const b = await quiet.call({ to: 'human', why: 'Quiet', alert: 'display', volume: 80 });
  assert.deepEqual(b.result?.ringing, [{ device: 'pc', name: 'This PC', alert: 'display' }]);
  assert.match(String(b.result?.note), /This PC \(display only\)/, 'a display call says nothing of volume');
  const plain = setup();
  t.after(plain.stop);
  const c = await plain.call({ to: 'human', why: 'Plain' });
  const ring = plain.ringRow(c.result?.chatId)?.ring;
  assert.ok(ring && !('volume' in ring) && !('vibrate' in ring), 'absent = today\'s ring');
  assert.equal(c.result?.note, ringingNote([{ device: 'pc', name: 'This PC', alert: 'sound' }]));
});

test('chat.call: the reason stays private even during a group call', async (t) => {
  const h = setup();
  t.after(h.stop);
  const hub = new FakeHub(() => h.clock.now());
  hub.open({ callId: 'call_busy', conversationId: h.withPerson.id, lead: 'ag_ben', agents: [{ id: 'ag_ben', name: 'Ben' }] });
  hub.personCallId = 'call_busy';
  useCallHub(h.services, hub);
  const { result } = await h.call({ to: 'human', why: 'Quick question' });
  assert.equal(result?.state, 'ringing');
  assert.equal(h.ringRow(h.withPerson.id), undefined);
  assert.equal(h.ringRow(result?.chatId)?.ring?.why, 'Quick question');
  assert.match(CALL_NOTE, /"Not answered"/);
  assert.match(CALL_NOTE, /"Declined"/);
  assert.match(CALL_NOTE, /45 s/, 'one ring time, RING_MS');
});

test('select a second user by number or name; only their devices ring and the 1:1 is reused', async (t) => {
  const h = setup();
  t.after(h.stop);
  const ref = 'per_anna000000';
  h.db.run("INSERT INTO people (id, name, scopes, status, created_at, updated_at) VALUES (?, 'Anna', ?, 'active', 0, 0)", [ref, JSON.stringify({ spaces: 'all' })]);
  const anna = { n: 4, ref, kind: 'human', status: 'active' };
  Object.assign(h.services, {
    numbers: { user: (n: number) => n === 4 ? anna : undefined, userOf: (id: string) => id === ref ? anna : undefined },
    devices: { list: () => [
      { id: 'my_pc', user: 1, n: 1, name: 'Owner', kind: 'pc', self: true },
      { id: 'seat', personId: ref, user: 4, n: 2, name: 'Laptop', kind: 'pc' },
      { id: 'mobile', user: 4, n: 3, name: 'Phone', kind: 'phone' },
      { id: 'old', user: 4, n: 5, name: 'Old', kind: 'phone', status: 'revoked' },
    ] },
  });
  const denied = await h.call({ to: 'Anna', why: 'Review', devices: [1] });
  assert.equal(denied.result?.state, 'refused', denied.error);
  const { result, error } = await h.call({ to: 4, why: 'Review', devices: 'all' }, h.withPerson.id);
  assert.equal(result?.state, 'ringing', error);
  assert.equal(result?.chatId, denied.result?.chatId);
  assert.deepEqual(h.chats.members(result?.chatId).map((m) => m.memberId).sort(), ['ag_ava', ref]);
  assert.deepEqual(h.ringRow(result?.chatId)?.ring?.devices, ['seat', 'mobile']);
  assert.equal(h.ringRow(h.withPerson.id), undefined);
  const owner = await h.call({ to: 'human', why: 'Other', devices: [1, 3] });
  assert.deepEqual(h.ringRow(owner.result?.chatId)?.ring?.devices, ['my_pc']);
});

test('a legacy direct marker on a group is not enough to receive a private call', async (t) => {
  const h = setup(); t.after(h.stop);
  h.db.run('UPDATE conversations SET settings = ? WHERE id = ?', [JSON.stringify({ direct: true, directPair: ['ag_ava', HUMAN_ID] }), h.withPerson.id]);
  const { result } = await h.call({ to: 'human', why: 'Private' }, h.withPerson.id);
  assert.equal(result?.state, 'ringing');
  assert.notEqual(result?.chatId, h.withPerson.id);
  assert.equal(h.ringRow(h.withPerson.id), undefined);
});
