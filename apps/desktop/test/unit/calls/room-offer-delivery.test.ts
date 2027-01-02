// Owns: private app-note delivery and its share of a synthetic meeting's offer limit.
// Never: a real dispatcher turn, model, microphone or network.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { closeAppNotes, openAppNotes, withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { flushRoomSpeech, roomSpeech } from '../../../src/runtime/calls/topics/offers.ts';
import { hasAgentOffer, replyRoomAgent } from '../../../src/runtime/calls/topics/room.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

async function meeting(t: TestContext, count = 3) {
  const table = s1Table();
  calls(table);
  const f = rpcFixture({ table });
  const { db, services: s, clock, dispatcher } = f;
  let runId = '';
  t.after(() => { closeAppNotes(runId); stopCalls(s); f.cleanup(); });
  const devices = new DevicesRepo(db);
  devices.upsert({ id: 'dev_host', name: 'Desk', kind: 'pc', role: 'home', fingerprint: 'fp_desk',
    addresses: [], caps: {}, status: 'online', self: true });
  const ids = Array.from({ length: count }, (_, n) => 'ag_helper_' + n);
  for (const id of ['ag_member', ...ids]) {
    const row = f.org.add(agent(id, id, { deviceId: 'dev_host', role: 'Engineer' }));
    new AgentRepo(db).save(row);
  }
  Object.assign(s, {
    numbers: createNumbers({ db, clock, ownerName: () => 'Ada' }),
    devices: { self: () => devices.self(), list: () => devices.list(), online: () => true },
    secrets: { redact: (text: string) => text },
  });
  createCalls(s);
  const client = new TestClient(f.server, OWNER);
  const { id: conversationId } = f.chats.create({
    id: 'ch_default_company_room', settings: { room: true }, createdBy: 'human', agentIds: ['ag_member'],
  });
  const { callId } = await client.call<{ callId: string }>('calls.start', { conversationId });
  const speech = { conversationId, callId, personId: ownerPersonId(s), text: 'Which engineer can advise on the new flood gates?' };
  async function discuss(...selected: string[]) {
    const rounds: string[][] = [];
    roomSpeech(s, speech, async (_s, _text, candidates) => {
      rounds.push(candidates.map(c => c.id));
      return { ids: selected };
    });
    await flushRoomSpeech(s, callId);
    assert.equal(rounds.length, 1, 'one match per speech window');
    const [offered] = rounds;
    assert.ok(offered, 'matching should still run');
    for (const id of selected) assert.ok(offered.includes(id), 'eligible: ' + id);
    return offered;
  }
  function working(agentId: string) {
    if (runId && dispatcher.active[0]?.agentId !== agentId) closeAppNotes(runId);
    runId = 'synthetic-turn-' + agentId;
    openAppNotes(runId);
    dispatcher.active = [{ agentId, runId, startedAt: clock.now(), note: '' }];
    s.bus.emit('agent.activity', { active: dispatcher.active });
  }
  /** As the dispatcher does: the turn takes the agent's due wakes, then shows as running. */
  function starts(agentId: string) {
    const notes = s.wakes.claim(agentId).map(w => w.note ?? '');
    working(agentId);
    return notes;
  }
  function rests() {
    closeAppNotes(runId);
    dispatcher.active = [];
    s.bus.emit('agent.activity', { active: [] });
  }
  const waits = (agentId: string) => s.wakes.hasKey!(agentId, 'room-offer');
  async function toggle() {
    for (const roomMatching of [false, true]) {
      await client.call('chats.update', { id: conversationId, settings: { roomMatching } });
    }
  }
  const logs: string[] = [];
  const read = () => withAppNotes(runId, { content: [] }, line => logs.push(line)).content;
  return { s, ids, clock, callId, conversationId, working, starts, rests, waits, discuss, toggle, logs, read, speech };
}

test('only a taken note counts, never logs meeting IDs, never repeats after pause or decline', async t => {
  const h = await meeting(t);
  const { s, conversationId, callId, ids: [first, second] } = h;
  h.working(first);
  await h.discuss(first, second);
  assert.equal(hasAgentOffer(s, conversationId, callId, first), false, 'nothing to answer before delivery');
  h.working(first);
  const notes = h.read();
  assert.equal(notes.length, 1);
  assert.ok(JSON.stringify(notes).includes(callId) && JSON.stringify(notes).includes(conversationId));
  assert.equal(h.logs.length, 1);
  for (const id of [callId, conversationId]) assert.ok(!h.logs[0].includes(id));
  assert.equal(replyRoomAgent(s, conversationId, callId, first, 'decline'), 'approved');
  h.working(second);
  assert.equal(h.read().length, 1);
  assert.equal(hasAgentOffer(s, conversationId, callId, second), true);
  await h.toggle();
  h.clock.advance(360_000);
  const choices = await h.discuss();
  assert.ok(!choices.includes(first) && !choices.includes(second));
});

test('refused queue and paused unread note back off, then allow a new match', async t => {
  const h = await meeting(t);
  const [first, second] = h.ids;
  const missing = t.mock.method(callHub(h.s)!, 'byChat', () => undefined);
  await h.discuss(first);
  assert.ok(missing.mock.callCount() > 0);
  missing.mock.restore();
  h.clock.advance(61_000);
  h.working(second);
  assert.ok(!(await h.discuss(second)).includes(first));
  await h.toggle();
  assert.deepEqual(h.read(), []);
  h.clock.advance(360_000);
  await h.discuss(first, second);
  assert.equal(h.read().length, 1);
});

test('a topic during a match or its rate limit reaches the next window, not a second model or a stale turn', async t => {
  const { s, callId, clock, speech } = await meeting(t);
  const sent: string[] = [];
  const match = async (_s: typeof s, words: string) => { sent.push(words); return { ids: [] }; };
  const emit = (text: string, signal?: AbortSignal) => roomSpeech(s, { ...speech, text, signal }, match);
  emit('Planning the next bridge replacement.');
  const first = flushRoomSpeech(s, callId);
  emit('The old gate needs a new water sensor.');
  await first;
  const stop = new AbortController();
  emit('No longer for sharing.', stop.signal);
  stop.abort();
  clock.advance(30_000);
  emit('The flood alarm has lost power.');
  await flushRoomSpeech(s, callId);
  assert.equal(sent.length, 1);
  clock.advance(30_000);
  await flushRoomSpeech(s, callId);
  assert.deepEqual(sent, ['Planning the next bridge replacement.',
    'The old gate needs a new water sensor.\nThe flood alarm has lost power.']);
  emit('Another topic before the PC goes to sleep.');
  clock.advance(120_000);
  await flushRoomSpeech(s, callId);
  assert.equal(sent.length, 2);
});

test('an idle agent that fits is woken with the offer once, and can answer it; the others sleep on', async t => {
  const h = await meeting(t);
  const { s, conversationId, callId, ids: [first, second, third] } = h;
  await h.discuss(first);
  assert.deepEqual([first, second, third, 'ag_member'].map(h.waits), [true, false, false, false]);
  assert.equal(hasAgentOffer(s, conversationId, callId, first), false, 'nothing to answer before its turn');
  h.clock.advance(80_000);
  const notes = h.starts(first);
  assert.equal(notes.length, 1);
  assert.ok(notes[0].includes(callId) && notes[0].includes(conversationId) && notes[0].includes('call.room_reply'));
  assert.deepEqual(h.read(), [], 'not a second time in the same turn');
  h.clock.advance(100_000);
  assert.equal(hasAgentOffer(s, conversationId, callId, first), true, 'the time to answer counts from its turn');
  assert.equal(replyRoomAgent(s, conversationId, callId, first, 'request'), 'approved');
  h.rests();
  assert.equal(h.waits(first), false);
  assert.ok(!(await h.discuss()).includes(first), 'once per meeting');
});

test('an agent whose turn ends unread is woken; an offer that no longer holds wakes nobody', async t => {
  const h = await meeting(t);
  const [first, second] = h.ids;
  h.working(first);
  await h.discuss(first);
  assert.equal(h.waits(first), false, 'it works: the note waits in its turn');
  h.rests();
  assert.equal(h.waits(first), true);
  await h.toggle();
  assert.equal(h.waits(first), false, 'matching went off');
  h.clock.advance(61_000);
  await h.discuss(second);
  assert.equal(h.waits(second), true);
  stopCalls(h.s);
  assert.equal(h.waits(second), false, 'the meeting ended');
});

test('an agent that lives on another PC takes no place among the candidates', async t => {
  const h = await meeting(t);
  const { s, ids: [first, second] } = h;
  new DevicesRepo(s.db).upsert({ id: 'dev_away', name: 'Away', kind: 'pc', role: 'node', fingerprint: 'fp_away',
    addresses: [], caps: {}, status: 'online', link: { kind: 'ceo' } } as never);
  s.org.get(first)!.deviceId = 'dev_away';
  const choices = await h.discuss();
  assert.ok(choices.includes(second) && !choices.includes(first));
});

test('24 agents whose turn never starts cannot exhaust an all-day meeting', async t => {
  const h = await meeting(t, 25);
  for (let i = 0; i < 24; i += 2) {
    await h.discuss(h.ids[i], h.ids[i + 1]);
    h.clock.advance(95_000);
  }
  h.working(h.ids[24]);
  const choices = await h.discuss(h.ids[24]);
  assert.ok(choices.includes(h.ids[0]));
  assert.ok(!choices.includes(h.ids[23]));
  assert.equal(h.read().length, 1);
});

test('one bounded match includes a person from the first window and rotates through all eligible agents', async t => {
  const h = await meeting(t, 130);
  const { db } = h.s;
  db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at)
          VALUES ('per_ben000001', 'Ben', 'Engineer', 'active', '{"spaces":"all","role":"ceo"}', 0, 0)`);
  const ben = 'user:' + giveUser(db, 'per_ben000001', 'human', h.clock.now());
  const considered = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const choices = await h.discuss();
    assert.equal(choices.length, 64);
    assert.equal(new Set(choices).size, 64);
    assert.ok(choices.includes(ben));
    for (const id of choices) considered.add(id);
    h.clock.advance(61_000);
  }
  for (const id of h.ids) assert.ok(considered.has(id), 'never considered: ' + id);
});

test('words that do not stand when they are due invite nobody, nor do those taken back during the match', async t => {
  const h = await meeting(t);
  const { s, callId, clock, speech, ids: [first] } = h;
  let stands = false, during = true, rounds = 0;
  const emit = () => roomSpeech(s, { ...speech, still: () => stands }, async () => { rounds++; stands = during; return { ids: [first] }; });
  h.working(first);
  emit();
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 0, 'no model reads them');
  stands = true;
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 0, 'and they are not kept for later');
  stands = false;
  emit();
  stands = true; // the page had not answered yet when the first words came; it has when they are due
  during = false;
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 1);
  assert.deepEqual(h.read(), []);
  clock.advance(60_000);
  stands = during = true;
  emit();
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 2);
  assert.equal(h.read().length, 1, 'and the same words, still standing, do');
});

test('right before a match each page is asked anew: a gone one\'s words reach no model and cost no minute', async t => {
  const h = await meeting(t);
  const { s, callId, clock, speech, ids: [first] } = h;
  const sent: string[] = [];
  const emit = (text: string, again: () => Promise<boolean>) =>
    roomSpeech(s, { ...speech, text, still: () => true, again }, async (_s, words) => { sent.push(words); return { ids: [first] }; });
  h.working(first);
  emit('The old gate needs a new water sensor.', async () => false);
  await flushRoomSpeech(s, callId);
  assert.deepEqual(sent, []);
  const there = Promise.withResolvers<boolean>();
  emit('The flood alarm has lost its power.', async () => false);
  emit('Who can check the bridge for the flood?', () => there.promise);
  const flushed = flushRoomSpeech(s, callId);
  emit('Another topic while the pages are asked.', async () => true);
  await flushRoomSpeech(s, callId);
  assert.deepEqual(sent, [], 'not before the page has answered');
  there.resolve(true);
  await flushed;
  assert.deepEqual(sent, ['Who can check the bridge for the flood?'], 'the first question used up no minute');
  assert.equal(h.read().length, 1);
  clock.advance(60_000);
  await flushRoomSpeech(s, callId);
  assert.deepEqual(sent.slice(1), ['Another topic while the pages are asked.']);
});

test('the room is looked at after the pages have answered, and words stay allowed only while they stand', async t => {
  const { s, callId, clock, speech, toggle } = await meeting(t);
  let rounds = 0, stands = true;
  const seen: boolean[] = [];
  const emit = (again?: () => Promise<boolean>) => roomSpeech(s, { ...speech, still: () => stands, again }, async (_s, _text, _who, _signal, allowed) => {
    rounds++;
    seen.push(allowed!());
    stands = false;
    seen.push(allowed!());
    return { ids: [] };
  });
  emit(async () => { stands = false; return true; });
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 0, 'taken back while the page was asked');
  stands = true;
  emit(async () => { await toggle(); return true; });
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 0, 'the meeting switched it off meanwhile');
  clock.advance(360_000);
  emit();
  await flushRoomSpeech(s, callId);
  assert.equal(rounds, 1);
  assert.deepEqual(seen, [true, false]);
});

test('an invitation says what the talk is about; without a topic it still goes out', async t => {
  for (const [topic, expected] of [['New water sensor', '“New water sensor” fits your work. Would you like to join?'],
    [undefined, 'The discussion matches your area of work. Would you like to join?']] as const) {
    const h = await meeting(t);
    const { s, callId, speech, ids: [first] } = h;
    h.working(first);
    roomSpeech(s, speech, async () => ({ ids: [first], topic }));
    await flushRoomSpeech(s, callId);
    const note = JSON.stringify(h.read());
    assert.ok(note.includes(expected), note);
    assert.ok(!note.includes(speech.text), 'never the words themselves');
  }
});

const WISH = 'Can somebody from design join us?';

test('who asks for somebody need not wait for the minute, nor for a long sentence; other talk does', async t => {
  const h = await meeting(t);
  const { s, callId, clock, speech } = h;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent: string[] = [];
  const emit = (text: string) => roomSpeech(s, { ...speech, text }, async (_s, words) => { sent.push(words); return { ids: [] }; });
  async function pass(ms: number) {
    clock.advance(ms);
    t.mock.timers.tick(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  emit(WISH);
  await pass(1_400);
  assert.deepEqual(sent, [], 'the sentence may go on');
  await pass(100);
  assert.deepEqual(sent, [WISH]);
  await pass(20_000);
  emit('The flood alarm has lost its power.');
  await pass(12_000);
  assert.equal(sent.length, 1, 'no wish: the minute counts');
  emit('Who can?');
  await pass(1_500);
  assert.deepEqual(sent.slice(1), ['The flood alarm has lost its power.\nWho can?']);
});

test('looks for a wish stay few: 10 s apart, five in five minutes, and then the minute again', async t => {
  const h = await meeting(t);
  const { s, callId, clock, speech } = h;
  let looks = 0;
  const wish = async () => {
    roomSpeech(s, { ...speech, text: WISH }, async () => { looks++; return { ids: [] }; });
    await flushRoomSpeech(s, callId);
  };
  await wish();
  assert.equal(looks, 1, 'the regular one');
  clock.advance(9_000);
  await wish();
  assert.equal(looks, 1, 'too soon');
  clock.advance(1_000);
  await wish();
  assert.equal(looks, 2);
  for (let i = 0; i < 29; i++) { clock.advance(10_000); await wish(); }
  assert.ok(looks <= 1 + 5 + 5, 'in five minutes at most one a minute and five beside them: ' + looks);
});

test('somebody who had an offer gets another only when the room asks for them, and not while they decide on that', async t => {
  const h = await meeting(t);
  const { s, callId, conversationId, clock, speech, ids: [first] } = h;
  const say = async (text: string, asked?: true) => {
    clock.advance(61_000);
    roomSpeech(s, { ...speech, text }, async () => ({ ids: [first], topic: 'Poster for the fair', asked }));
    await flushRoomSpeech(s, callId);
    return JSON.stringify(h.read());
  };
  h.working(first);
  assert.match(await say(speech.text), /fits your work/);
  assert.equal(replyRoomAgent(s, conversationId, callId, first, 'decline'), 'approved');
  assert.equal(await say(speech.text), '[]', 'the topic alone brings no second one');
  assert.equal(await say(WISH), '[]', 'nor does a sign that the model does not confirm');
  const note = await say(WISH, true);
  assert.match(note, /Somebody in the meeting asks for you: “Poster for the fair”/);
  assert.ok(!note.includes(WISH), 'never the words themselves');
  assert.equal(hasAgentOffer(s, conversationId, callId, first), true);
  assert.equal(await say(WISH, true), '[]', 'it is deciding on this very wish');
});

test('whoever is named is on the list, however many others there are', async t => {
  const h = await meeting(t, 200);
  const { s, callId, clock, speech, ids } = h;
  s.org.get(ids[170])!.name = 'Jonas';
  for (let i = 0; i < 3; i++) {
    let list: string[] = [];
    roomSpeech(s, { ...speech, text: 'Jonas, are you there?' }, async (_s, _words, who) => { list = who.map(({ id }) => id); return { ids: [] }; });
    await flushRoomSpeech(s, callId);
    assert.equal(list[0], ids[170]);
    assert.equal(new Set(list).size, 64);
    clock.advance(61_000);
  }
});

test('a wish takes along what was said just before, never longer than 72 s and never what was taken back', async t => {
  const h = await meeting(t);
  const { s, callId, clock, speech } = h;
  const sent: Array<[string, string | undefined]> = [];
  const say = async (text: string, signal?: AbortSignal) => {
    roomSpeech(s, { ...speech, text, signal }, async (_s, words, _who, _signal, _allowed, earlier) => { sent.push([words, earlier]); return { ids: [] }; });
    await flushRoomSpeech(s, callId);
  };
  const stop = new AbortController();
  await say('The poster for the fair is not finished.');
  clock.advance(20_000);
  await say(WISH);
  assert.deepEqual(sent.at(-1), [WISH, 'The poster for the fair is not finished.']);
  clock.advance(61_000);
  await say('The flood alarm has lost its power.', stop.signal);
  assert.equal(sent.at(-1)![1], '', 'ordinary talk is matched by itself');
  clock.advance(11_000);
  stop.abort();
  await say(WISH);
  assert.deepEqual(sent.at(-1), [WISH, ''], 'the poster is too long ago, the alarm was taken back');
});
