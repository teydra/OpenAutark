// The local holder's real meeting, call rows, admission and in-memory RPC. Only the matching
// decision and the devices/people are synthetic. No network, engines or audio.
// Owns: end-to-end assertions at the room doors. Never: the transport between two runtimes.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { callDevices } from '../../../src/shared/model/call.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import type { RoomAction, RoomAnswer, RoomTopic } from '../../../src/shared/model/room-topics.ts';
import { callRecordOf, ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { flushRoomSpeech, requestRoom, roomApproved, roomSpeech, waitForRoom } from '../../../src/runtime/calls/topics/room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { callAskTools } from '../../../src/runtime/tools/builtin/call-ask.ts';
import { callPresenceTools } from '../../../src/runtime/tools/builtin/call-presence.ts';
import { localAgentTurn } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table, settle } from '../rpc/s1-helpers.ts';

const BEN = 'per_ben000001';
const CLEO = 'ag_cleo';
const DAX = 'ag_dax';
const WORDS = 'We need to choose which flood gates to raise before the tide comes in tonight.';

async function meeting(t: TestContext, settings: ConversationSettings, options: { companyRoom?: true; inviteBen?: true } = {}) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  const { db, services: s, clock } = f;
  t.after(() => { f.cleanup(); stopCalls(s); });
  const devices = new DevicesRepo(db);
  devices.upsert({ id: 'dev_host', name: 'Desk', kind: 'pc', role: 'home', fingerprint: 'fp_desk', addresses: [], caps: {}, status: 'online', self: true });
  const host = devices.self()!.user!;
  function colleague(id: string, name: string) {
    db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at)
            VALUES (?, ?, 'Flood control engineer', 'active', '{"spaces":"all","role":"ceo"}', 0, 0)`, [id, name]);
    const user = giveUser(db, id, 'human', clock.now());
    const deviceId = 'dev_' + name.toLowerCase();
    devices.upsert({ id: deviceId, name, kind: 'phone', role: 'client', fingerprint: 'fp_' + name, addresses: [], caps: {}, status: 'online', self: false, user });
    return { user, client: new TestClient(f.server, { kind: 'device', deviceId, secure: true }) };
  }
  const ben = colleague(BEN, 'Ben'), eve = colleague('per_eve000001', 'Eve');
  for (const [id, name] of [[CLEO, 'Cleo'], [DAX, 'Dax']] as const) {
    const row = f.org.add(agent(id, name, { deviceId: 'dev_host', role: 'Tidal engineer' }));
    new AgentRepo(db).save(row);
  }
  Object.assign(s, {
    numbers: createNumbers({ db, clock, ownerName: () => 'Ada' }),
    devices: { self: () => devices.self(), list: () => devices.list(), online: () => true },
    secrets: { redact: (text: string) => text },
  });
  const ada = { user: host, client: new TestClient(f.server, OWNER) };
  // All paired devices of one PC share its person. Play different numbered owners in
  // sequence, keeping the SAME holder, store and call. No identity in client parameters.
  type Viewer = typeof ada;
  function as(viewer: Viewer) {
    db.run('UPDATE devices SET user_n = ? WHERE self = 1', [viewer.user]);
    assert.equal(ownerPersonId(s), 'user:' + viewer.user);
    return viewer.client;
  }
  createCalls(s);
  const { id: conversationId } = f.chats.create({
    ...(options.companyRoom ? { id: 'ch_default_company_room' } : {}),
    settings, createdBy: 'human', agentIds: [CLEO], ...(options.inviteBen ? { people: [BEN] } : {}),
  });
  const { callId } = await as(ada).call<{ callId: string }>('calls.start', { conversationId });
  const target = { conversationId, callId };
  const topics = async (viewer: Viewer) => as(viewer).call<RoomTopic[]>('calls.roomTopics', {});
  async function view(viewer: Viewer) {
    const found = (await topics(viewer)).find((topic) => topic.callId === callId);
    assert.ok(found, 'running room visible to user ' + viewer.user);
    return found;
  }
  const reply = (viewer: Viewer, action: RoomAction, requestId?: string, text?: string) =>
    as(viewer).call<{ state: RoomAnswer }>('calls.roomReply', {
      ...target, action, ...(requestId ? { requestId } : {}), ...(text ? { text } : {}),
    });
  const start = (viewer: Viewer, named = true) => as(viewer).call<{ callId: string }>('calls.start', named ? target : { conversationId });
  const inCall = () => callDevices(callRecordOf(s, conversationId, callId)!).map((d) => d.personId);
  const members = () => f.chats.members(conversationId).filter((m) => m.leftAt === undefined).map((m) => m.memberId).sort();
  const speech = { ...target, personId: 'user:' + host, text: WORDS };
  return { f, s, ada, ben, eve, as, topics, view, reply, start, inCall, members, target, speech };
}

test('a Company Room offer is private, not membership or a call; declining it still permits a later direct join', async (t) => {
  const h = await meeting(t, { room: true }, { companyRoom: true });
  const { ada, ben, eve, s, speech, target } = h;
  const before = h.members(), choices: string[][] = [];
  roomSpeech(s, speech, async (_s, _text, candidates) => {
    choices.push(candidates.map((c) => c.id));
    return ['user:' + ben.user];
  });
  await flushRoomSpeech(s, target.callId);
  assert.equal(choices.length, 1);
  assert.ok(choices[0].includes('user:' + ben.user));
  assert.ok(!choices[0].includes(speech.personId));
  const offer = await h.view(ben);
  assert.equal(offer.entry, 'open');
  assert.ok(offer.offer);
  assert.equal((await h.view(eve)).offer, undefined);
  assert.equal((await h.view(ada)).offer, undefined);
  assert.deepEqual(h.members(), before);
  assert.deepEqual(h.inCall(), [speech.personId]);
  assert.ok(!JSON.stringify(h.f.chats.messages(target.conversationId)).includes(WORDS));

  await h.reply(ben, 'decline');
  for (const roomMatching of [false, true]) {
    await h.as(ada).call('chats.update', { id: target.conversationId, settings: { roomMatching } });
  }
  h.f.clock.advance(61_000);
  roomSpeech(s, speech, async (_s, _text, candidates) => {
    choices.push(candidates.map(c => c.id));
    return ['user:' + ben.user]; // stale or invalid answer
  });
  await flushRoomSpeech(s, target.callId);
  assert.equal(choices.length, 2);
  assert.ok(!choices[1].includes('user:' + ben.user), 'do not ask the same recipient twice');
  assert.equal((await h.view(ben)).offer, undefined);
  assert.deepEqual(h.inCall(), [speech.personId]);
  assert.equal((await h.start(ben)).callId, target.callId);
  assert.deepEqual(h.inCall(), [speech.personId, 'user:' + ben.user]);
});

test('ask: a human request is explicit; only a participant can approve, and approval is not joining', async (t) => {
  const h = await meeting(t, { room: true, roomEntry: 'ask', roomMatching: true });
  const { ada, ben, eve, s, target, speech } = h;
  roomSpeech(s, speech, async () => ['user:' + ben.user]);
  await flushRoomSpeech(s, target.callId);
  const offered = await h.view(ben);
  assert.equal(offered.entry, 'ask');
  assert.ok(offered.offer, 'even a direct suggestion is not admission');
  await assert.rejects(h.start(ben), { code: 'forbidden' });
  await assert.rejects(h.start(ben, false), { code: 'forbidden' }, 'omitting the call id cannot bypass admission');
  assert.deepEqual((await h.view(ada)).requests, [], 'no automatic request on joining');
  assert.equal((await h.reply(ben, 'request')).state, 'pending');
  assert.equal((await h.reply(ben, 'request')).state, 'pending');
  const { requests } = await h.view(ada);
  assert.equal(requests.length, 1);
  const [{ requestId, kind }] = requests;
  assert.equal(kind, 'person');
  assert.deepEqual((await h.view(ben)).requests, []);
  assert.deepEqual((await h.view(eve)).requests, []);
  for (const viewer of [ben, eve]) {
    await assert.rejects(h.reply(viewer, 'allow', requestId), { code: 'forbidden' });
    assert.equal((await h.view(ben)).state, 'pending');
  }
  await assert.rejects(h.start(ben));
  await h.reply(ada, 'allow', requestId);
  assert.deepEqual((await h.view(ada)).requests, []);
  assert.equal((await h.view(ben)).state, 'approved');
  assert.deepEqual(h.inCall(), [speech.personId]);
  await assert.rejects(h.start(eve));
  assert.equal((await h.start(ben)).callId, target.callId);
  assert.equal((await h.view(ben)).state, 'inside');
  assert.deepEqual(h.inCall(), [speech.personId, 'user:' + ben.user]);
});

test('private meeting: no matching, only invitees can ask, and denial survives another join attempt', async (t) => {
  const h = await meeting(t, { meeting: 'restricted' }, { inviteBen: true });
  const { ada, ben, eve, s, target, speech } = h;
  const before = h.members();
  let matched = false;
  roomSpeech(s, speech, async () => { matched = true; return [DAX]; });
  await flushRoomSpeech(s, target.callId);
  assert.equal(matched, false);
  assert.equal((await h.view(ben)).entry, 'ask');
  await assert.rejects(h.as(ada).call('chats.update', { id: target.conversationId, settings: { roomMatching: true } }));
  assert.deepEqual(await h.topics(eve), []);
  await assert.rejects(h.reply(eve, 'request'));
  await assert.rejects(h.start(eve));
  assert.equal(requestRoom(s, target.conversationId, target.callId, DAX), 'denied');
  assert.deepEqual((await h.view(ada)).requests, []);
  assert.equal((await h.reply(ben, 'request')).state, 'pending');
  const [{ requestId }] = (await h.view(ada)).requests;
  await h.reply(ada, 'deny', requestId);
  assert.equal((await h.view(ben)).state, 'denied');
  await assert.rejects(h.start(ben));
  assert.deepEqual(h.inCall(), [speech.personId]);
  assert.deepEqual(h.members(), before);
  for (const scope of [{ kind: 'owner' }, { kind: 'owner', agentId: DAX }] as const) {
    const other = new TestClient(h.f.server, scope);
    await assert.rejects(other.call('calls.roomTopics', {}));
    await assert.rejects(other.call('calls.roomReply', { ...target, action: 'request' }));
  }
});

test('approval belongs to one running meeting, not the next call or an automatic agent seat', async (t) => {
  const h = await meeting(t, { meeting: 'restricted' });
  const { ada, s, target: { callId, conversationId } } = h;
  const hub = callHub(s)!;
  const seated = (id: string) => hub.state(id)!.agents.some((a) => a.agentId === CLEO && (a.role === 'in' || a.role === 'listening'));
  assert.equal(seated(callId), false);
  hub.setRole(callId, CLEO, 'listening', 'gate');
  assert.equal(seated(callId), false);
  assert.equal(requestRoom(s, conversationId, callId, CLEO), 'pending');
  const [{ requestId, kind }] = (await h.view(ada)).requests;
  assert.equal(kind, 'agent');
  await h.reply(ada, 'allow', requestId);
  assert.ok(roomApproved(s, conversationId, callId, CLEO));
  assert.equal(seated(callId), false);
  hub.setRole(callId, CLEO, 'in', 'agent:ag_cleo');
  assert.equal(seated(callId), true);
  await h.as(ada).call('calls.end', { callId });
  const next = await h.start(ada, false);
  assert.notEqual(next.callId, callId);
  assert.equal(roomApproved(s, conversationId, next.callId, CLEO), false);
  assert.equal(seated(next.callId), false);
});

test('an ordinary room processes only speech from an attendee while matching is enabled', async (t) => {
  const h = await meeting(t, { room: true });
  const { ada, eve, s, speech, target } = h;
  const seen: string[] = [];
  const match = async (_s: typeof s, text: string) => { seen.push(text); return []; };
  roomSpeech(s, speech, match);
  await flushRoomSpeech(s, target.callId);
  assert.equal(seen.length, 0);
  const set = (roomMatching: boolean) => h.as(ada).call('chats.update', { id: target.conversationId, settings: { roomMatching } });
  await set(true);
  roomSpeech(s, { ...speech, personId: 'user:' + eve.user }, match);
  await flushRoomSpeech(s, target.callId);
  assert.equal(seen.length, 0);
  roomSpeech(s, speech, match);
  await flushRoomSpeech(s, target.callId);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes(WORDS));
  await set(false);
  h.f.clock.advance(120_000);
  roomSpeech(s, { ...speech, text: 'Which of the three flood gates is not operating correctly?' }, match);
  await flushRoomSpeech(s, target.callId);
  assert.equal(seen.length, 1);
});

for (const action of ['answer', 'busy'] as const) {
  test('private question: ' + action + ' from the target only, no listener, no extra member', async (t) => {
    const h = await meeting(t, { room: true, roomMatching: false });
    const { ada, ben, s, target: { callId, conversationId } } = h;
    await h.start(ben);
    const before = h.members(), seats = h.inCall();
    const question = 'Which of the east gates should stay raised?';
    const answer = 'Keep the third one up.';
    const stop = new AbortController();
    h.as(ada); // the call holder asks on behalf of the local agent
    const ask = callAskTools.find((tool) => tool.name === 'call.ask')!;
    const visit = ask.run({ room: conversationId, callId, personId: h.speech.personId, question }, {
      ...localAgentTurn(s, h.f.org.require(DAX), 'run_ask'), mode: 'general',
      services: s, status() {}, signal: stop.signal,
    });
    void visit.catch(() => {}); // keep rejection observed while the human replies
    try {
      await settle();
      const card = (await h.view(ada)).question;
      assert.equal(card?.text, question);
      assert.ok(card);
      assert.equal((await h.view(ben)).question, undefined);
      await assert.rejects(h.reply(ben, action, card.id, action === 'answer' ? answer : undefined));
      assert.equal((await h.view(ada)).question?.id, card.id);
      assert.deepEqual(h.members(), before);
      assert.ok(!callHub(s)!.state(callId)!.agents.some((a) => a.agentId === DAX && (a.role === 'in' || a.role === 'listening')));
      await h.reply(ada, action, card.id, action === 'answer' ? answer : undefined);
      const result = await visit;
      assert.deepEqual(result.structured, action === 'answer' ? { state: 'answered', text: answer } : { state: 'busy' });
      assert.equal((await h.view(ada)).question, undefined);
      assert.deepEqual(h.members(), before);
      assert.deepEqual(h.inCall(), seats);
      const history = JSON.stringify(h.f.chats.messages(conversationId));
      assert.ok(!history.includes(question) && !history.includes(answer));
    } finally {
      stop.abort();
      await visit.catch(() => {});
    }
  });
}

for (const outcome of ['stop', 'shared', 'deny', 'allow'] as const) {
  test('restricted meeting: presence → one private question → ' + outcome, async (t) => {
    const h = await meeting(t, { meeting: 'restricted' });
    const { ada, s, target: { callId, conversationId } } = h;
    const before = h.members(), seats = h.inCall();
    const stop = new AbortController(), other = new AbortController();
    t.after(() => { stop.abort(); other.abort(); });
    const context = (id: string, run: string) => ({
      ...localAgentTurn(s, h.f.org.require(id), run), mode: 'general' as const,
      services: s, status() {}, signal: stop.signal,
    });
    const ctx = context(CLEO, 'run_first');
    const [presence] = callPresenceTools, [ask] = callAskTools;
    const visible = (await presence.run({}, ctx)).structured as {
      rooms: { callId: string; conversationId: string; people: { id: string; kind: string }[] }[];
    };
    assert.equal(visible.rooms.length, 1);
    const [room] = visible.rooms;
    assert.equal(room.callId, callId);
    assert.equal(room.conversationId, conversationId);
    const target = room.people.find(p => p.kind === 'person');
    assert.equal(target?.id, h.speech.personId);
    const input = { room: room.conversationId, callId: room.callId, personId: target!.id, question: 'Close gate 2?' };
    // Knowing the IDs does not entitle an uninvited agent to knock.
    const outsider = context(DAX, 'run_outside');
    assert.equal((await ask.run(input, { ...outsider, fromCompany: 'Other company' })).isError, true);
    assert.deepEqual((await presence.run({}, outsider)).structured, { rooms: [] });
    assert.deepEqual((await ask.run(input, outsider)).structured, { state: 'unavailable' });
    assert.deepEqual((await h.view(ada)).requests, []);

    const visit = ask.run(input, ctx);
    await settle();
    const waiting = await h.view(ada);
    assert.equal(waiting.question, undefined);
    assert.equal(waiting.requests.length, 1);
    const [{ requestId, kind }] = waiting.requests;
    assert.equal(kind, 'agent');
    if (outcome === 'stop' || outcome === 'shared') {
      const joining = outcome === 'shared' ? waitForRoom(s, conversationId, callId, CLEO, other.signal) : undefined;
      stop.abort();
      assert.deepEqual((await visit).structured, { state: 'stopped' });
      if (joining) {
        assert.deepEqual((await h.view(ada)).requests, waiting.requests);
        await h.reply(ada, 'allow', requestId);
        assert.equal(await joining, 'approved');
      } else {
        await assert.rejects(h.reply(ada, 'allow', requestId));
        assert.equal(roomApproved(s, conversationId, callId, CLEO), false);
      }
    } else {
      await h.reply(ada, outcome, requestId);
      if (outcome === 'allow') {
        await settle();
        const card = (await h.view(ada)).question;
        assert.ok(card);
        assert.equal(card.text, input.question);
        await h.reply(ada, 'answer', card.id, 'Yes.');
        assert.deepEqual((await visit).structured, { state: 'answered', text: 'Yes.' });
      } else assert.deepEqual((await visit).structured, { state: 'denied' });
      assert.deepEqual((await ask.run(input, context(CLEO, 'run_new'))).structured, { state: 'alreadyAsked' });
    }
    const after = await h.view(ada);
    assert.deepEqual(after.requests, []);
    assert.equal(after.question, undefined);
    assert.deepEqual(h.members(), before);
    assert.deepEqual(h.inCall(), seats);
    assert.equal(callHub(s)!.state(callId)!.state, 'running');
  });
}
