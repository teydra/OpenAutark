// A person in a meeting sees one question, replies on either of their devices and keeps the meeting.
// Owns: the visit and its checks against changing permissions. Never: real users, devices or voice.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import type { RoomAnswer } from '../../../src/shared/model/room-topics.ts';
import { askQuestion, replyQuestion, roomQuestion, type QuestionDoor } from '../../../src/runtime/calls/topics/question.ts';
import { callDevices } from '../../../src/shared/model/call.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { CallLive } from '../../../src/runtime/calls/live/hub.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { agent, FakeTimers, harness, tick } from '../chat/harness.ts';
import { FakeHub } from './live/fake-hub.ts';

function fixture(t: TestContext, initial: RoomAnswer = 'approved') {
  const h = harness();
  t.after(() => h.db.close());
  const s = h.services;
  const timers = new FakeTimers();
  const hub = new FakeHub();
  useCallHub(s, hub);
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  const ben = h.org.add(agent('ag_ben', 'Ben'));
  const guest = { room: 'room', callId: 'live', personId: 'user:9', agentId: ava.id, runId: 'run', question: 'How many places?' };
  const { room, callId, personId } = guest;
  const call = hub.open({ conversationId: room, callId, lead: ben.id, agents: [{ id: ben.id, name: ben.name }] });
  const control = new AbortController();
  const state = { visible: true, allowed: true, requests: 0, waits: 0, waiting: undefined as AbortSignal | undefined };
  let decide!: (answer: RoomAnswer) => void;
  const decision = new Promise<RoomAnswer>((yes) => { decide = yes; });
  const door: QuestionDoor = {
    confirmedPresence: async (runtime, who, signal, id) => {
      assert.equal(id, callId);
      assert.equal(signal.aborted, false);
      return door.roomPresence(runtime, who);
    },
    roomPresence: (runtime, who) => {
      assert.equal(runtime, s);
      assert.ok([ava.id, ben.id].includes(who));
      return state.visible ? [{ conversationId: room, callId, people: [{ id: personId, kind: 'person' }, { id: ben.id, kind: 'agent' }] }] : [];
    },
    requestRoom: () => { state.requests++; return initial; },
    waitForRoom: (_s, _room, _callId, _agent, signal) => { state.waits++; state.waiting = signal; return decision; },
    roomApproved: () => state.allowed,
  };
  const ask = (change: Partial<typeof guest> = {}) => askQuestion(s, { ...guest, ...change }, control.signal, door, timers);
  const view = () => roomQuestion(s, room, callId, personId);
  const answer = (id: string, text?: string) => replyQuestion(s, room, callId, personId, id, text);
  const left = () => {
    state.visible = false;
    s.bus.emit('message.updated', { conversationId: room, kind: 'status', meta: { call: { id: callId, lines: [] } } } as unknown as Message);
  };
  return { s, hub, call, door, state, timers, control, ask, view, answer, decide, left, ben, ava };
}

test('one question card, only this person, call, room and question; first device wins and the meeting goes on', async (t) => {
  const f = fixture(t);
  const result = f.ask();
  await tick();
  const card = f.view()!;
  assert.deepEqual(card, { id: card.id, name: 'Ava', text: 'How many places?' });
  for (const [room, callId, person] of [['room', 'live', 'user:8'], ['secret', 'live', 'user:9'], ['room', 'old', 'user:9']]) {
    assert.equal(roomQuestion(f.s, room, callId, person), undefined);
    assert.equal(replyQuestion(f.s, room, callId, person, card.id, 'No'), false);
  }
  assert.equal(f.answer('other', 'Two'), false);
  assert.equal(f.answer(card.id, ' '), false);
  assert.equal(f.answer(card.id, 'X'.repeat(2001)), false);
  assert.equal(f.answer(card.id, ' Three '), true);
  assert.equal(f.answer(card.id, 'Four'), false);
  assert.equal(f.view(), undefined);
  assert.deepEqual(await result, { state: 'answered', text: 'Three' });
  assert.equal(f.timers.only(), undefined);
  assert.equal(f.hub.byChat('room'), f.call);
  assert.deepEqual([f.hub.roles, f.hub.sessions], [[], []]);
  assert.deepEqual(await f.ask({ runId: 'new-turn', question: 'Just checking' }), { state: 'alreadyAsked' });
  assert.equal(f.state.requests, 1);
});

test('wrong, invisible, stale, agent or remote destination: no card, no knock, same response', async (t) => {
  const f = fixture(t);
  for (const change of [{ room: 'other' }, { callId: 'old' }, { personId: 'user:8' }, { personId: f.ben.id }]) {
    assert.deepEqual(await f.ask(change), { state: 'unavailable' });
  }
  f.hub.calls.clear();
  assert.deepEqual(await f.ask(), { state: 'unavailable' });
  assert.equal(f.state.requests, 0);
});

test('admission waited for once; no question before approval, no concurrent nudge, Busy holds for everyone', async (t) => {
  const f = fixture(t, 'pending');
  const result = f.ask();
  assert.equal(f.view(), undefined);
  assert.deepEqual(await f.ask({ agentId: f.ben.id }), { state: 'busy' });
  f.decide('approved');
  await tick();
  assert.ok(f.answer(f.view()!.id));
  assert.deepEqual(await result, { state: 'busy' });
  assert.deepEqual(await f.ask({ agentId: f.ben.id }), { state: 'busy' });
  assert.equal(f.state.requests, 1);
  assert.equal(f.state.waits, 1);
});

test('a stale remote leg never causes a knock; a stopped check cannot ask later', async (t) => {
  const f = fixture(t);
  f.door.confirmedPresence = async () => [];
  assert.deepEqual(await f.ask(), { state: 'unavailable' });
  let finish!: () => void;
  f.door.confirmedPresence = (s, id) => new Promise((resolve) => { finish = () => resolve(f.door.roomPresence(s, id)); });
  const result = f.ask();
  assert.equal(f.timers.only()?.ms, 90_000);
  f.control.abort();
  assert.deepEqual(await result, { state: 'stopped' });
  finish();
  await tick();
  assert.equal(f.state.requests, 0);
  assert.equal(f.view(), undefined);
  assert.equal(f.timers.only(), undefined);
});

test('a remote departure during admission and a lost link during the visit are final', async (t) => {
  const f = fixture(t, 'pending');
  const first = f.ask();
  await tick();
  const confirm = f.door.confirmedPresence;
  f.door.confirmedPresence = async () => [];
  f.decide('approved');
  assert.deepEqual(await first, { state: 'unavailable' });
  assert.equal(f.view(), undefined);
  f.door.confirmedPresence = confirm;
  const second = f.ask({ agentId: f.ben.id });
  await tick();
  const card = f.view()!;
  assert.ok(card);
  f.state.visible = false;
  f.s.bus.emit('device.upserted', { status: 'offline' } as Device);
  f.state.visible = true;
  assert.equal(f.answer(card.id, 'Late'), false);
  assert.deepEqual(await second, { state: 'unavailable' });
});

test('denial is final, even on a new turn', async (t) => {
  const f = fixture(t, 'denied');
  assert.deepEqual(await f.ask(), { state: 'denied' });
  assert.equal(f.view(), undefined);
  assert.deepEqual(await f.ask({ runId: 'again' }), { state: 'alreadyAsked' });
  assert.equal(f.state.requests, 1);
});

for (const why of ['permission', 'left', 'denied', 'stop', 'timeout'] as const) {
  test(`pending entry: ${why} wins even if a late approval arrives`, async (t) => {
    const f = fixture(t, 'pending');
    const result = f.ask();
    await tick();
    if (why === 'permission') f.state.allowed = false;
    if (why === 'left') f.left();
    if (why === 'stop') f.control.abort();
    if (why === 'timeout') f.timers.fire();
    f.decide(why === 'denied' ? 'denied' : 'approved');
    const state = why === 'stop' ? 'stopped' : why === 'timeout' || why === 'denied' ? why : 'unavailable';
    assert.deepEqual(await result, { state });
    assert.equal(f.state.waiting?.aborted, true);
    assert.equal(f.timers.only(), undefined);
    assert.equal(f.view(), undefined);
  });
}

for (const why of ['permission', 'left', 'removed', 'rejoin', 'room deleted', 'end', 'timeout', 'run', 'stop'] as const) {
  test(`during question: ${why} removes the card and refuses a late reply`, async (t) => {
    const f = fixture(t);
    const result = f.ask();
    await tick();
    const id = f.view()!.id;
    if (why === 'permission') f.state.allowed = false; // no event: reply itself must recheck
    if (why === 'left') { f.left(); f.state.visible = true; }
    if (why === 'removed') f.hub.setRole('live', f.ava.id, 'out', 'person');
    if (why === 'rejoin') {
      setRemovedHere(f.s.db, { key: 'key_pc', at: 1, by: 'key_other' }, 1);
      clearRemovedHere(f.s.db);
    }
    if (why === 'room deleted') f.s.bus.emit('conversation.removed', { id: 'room' });
    if (why === 'end') f.hub.calls.clear();
    if (why === 'timeout') f.timers.fire();
    if (why === 'run') f.s.bus.emit('run.upserted', { id: 'run', status: 'failed' } as Run);
    if (why === 'stop') f.control.abort();
    assert.equal(f.answer(id, 'Too late'), false);
    assert.equal(f.view(), undefined);
    const state = why === 'stop' || why === 'run' ? 'stopped' : why === 'timeout' ? why : 'unavailable';
    assert.deepEqual(await result, { state });
    assert.equal(f.timers.only(), undefined);
  });
}

test('real call log and live hub: no durable membership or chat copy, existing agent seats survive, hang-up ends any wait', async (t) => {
  const h = harness();
  const s = h.services;
  const ava = h.org.add(agent('ag_ava', 'Ava'));
  const ben = h.org.add(agent('ag_ben', 'Ben'));
  Object.assign(s, { secrets: { redact: (text: string) => text }, settings: { get: () => ({ profile: { name: 'Jo' } }) } });
  const { id: room } = h.chats.create({ agentIds: [ben.id], createdBy: 'human', settings: { room: true } });
  const log = new CallLog(() => s);
  const timers = new FakeTimers();
  const hub = new CallLive({ services: () => s, log, timers: h.timers });
  useCallHub(s, hub);
  t.after(() => { hub.stop(); h.db.close(); });
  const personId = 'user:9';
  const callId = log.start(room, { key: 'pc', name: 'Office', personId });
  const door: QuestionDoor = {
    confirmedPresence: async () => door.roomPresence(s, ava.id),
    requestRoom: () => 'approved', roomApproved: () => true,
    waitForRoom: () => assert.fail('already approved'),
    roomPresence: () => [{
      conversationId: room, callId,
      people: callDevices(log.record(room, callId)!).map((d) => ({ kind: 'person', id: d.personId! })),
    }],
  };
  const ask = (agentId: string) => askQuestion(s, { room, callId, personId, agentId, runId: 'run', question: 'Where?' }, new AbortController().signal, door, timers);
  const view = () => roomQuestion(s, room, callId, personId);
  const before = hub.byChat(room)!;
  const messages = h.chats.messages(room, { limit: 10 });
  const first = ask(ava.id);
  await tick();
  assert.ok(replyQuestion(s, room, callId, personId, view()!.id, 'Upstairs'));
  assert.deepEqual(await first, { state: 'answered', text: 'Upstairs' });
  assert.equal(view(), undefined);
  assert.equal(log.record(room, callId)?.endedAt, undefined);
  assert.equal(hub.byChat(room), before);
  assert.equal(h.chats.members(room).some((m) => m.memberId === ava.id), false);
  assert.deepEqual(h.chats.messages(room, { limit: 10 }), messages);
  const second = ask(ben.id);
  await tick();
  assert.equal(view()?.name, ben.name);
  assert.equal(hub.byChat(room), before);
  log.end(callId, 'pc');
  assert.deepEqual(await second, { state: 'unavailable' });
  assert.equal(view(), undefined);
  assert.equal(timers.only(), undefined);
});
