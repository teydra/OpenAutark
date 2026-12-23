// The Bridge (runtime/calls/live/bridge.ts, DESIGN calls §5.3): what of a call reaches the agents and when – the person's
// words 700 ms after their utterance ends and the voice's words when its answer ends go into a running in-call turn at its
// next model step (relay); an idle agent is woken only by a hand-over, its name (the Gate) or a resume; a listening agent
// gets nothing live; the "## Live call" section shows the same lines for the same turn; the end block starts at each
// agent's cursor; and over random interleavings every line reaches every in-call agent exactly once (property test).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { UTTERANCE_QUIET_MS } from '../../../src/runtime/calls/live/bridge.ts';
import { takeRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { Dispatcher, RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { VOICE, fakeSession, liveSetup } from './live-fixture.ts';

test("a running in-call turn gets the person's words 700 ms after they stop and the voice's words when it ends – at its next step", async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const ava = await s.turn(s.work);
  const benChat = s.chats.create({ agentIds: ['ag_ben'], createdBy: 'human' }).id;
  const ben = await s.turn(benChat);
  assert.equal(s.dispatcher.activity().length, 2);

  const end = s.clock.now();
  sink.heard('Nimm den Server statt dem Laptop', 'person-mic');
  s.timers.advance(UTTERANCE_QUIET_MS - 1);
  await s.flush();
  assert.equal(s.executor.steered.length, 0, 'not while they may go on');
  const wall = performance.now();
  s.timers.advance(1);
  await s.flush();
  const relayWall = performance.now() - wall;
  assert.equal(s.executor.steered.length, 1);
  const first = s.executor.steered[0];
  assert.equal(first.runId, ava.request.runId);
  assert.equal(first.at - end, UTTERANCE_QUIET_MS, 'relayed 700 ms after the utterance ended');
  assert.match(first.text, /Nimm den Server statt dem Laptop/);
  console.log(`[timing] utterance end → relay into the running turn: ${first.at - end} ms (quiet rule), code path ${relayWall.toFixed(2)} ms wall`);

  sink.said('Okay, auf dem Server. Ich sag es Ava.', { words: 8, heardChars: 20 });
  await s.flush();
  assert.equal(s.executor.steered.length, 2, "the voice's answer goes at once");
  assert.match(s.executor.steered[1].text, /My voice \(8 words/);
  assert.doesNotMatch(s.executor.steered[1].text, /Nimm den Server/, 'no line twice');
  assert.ok(!s.executor.steered.some((item) => item.runId === ben.request.runId), 'Ben listens: nothing live');
  assert.equal(s.hub.entry('call_1')!.state.voice?.wordsSpoken, 8);
});

test('an idle in-call agent is not woken per utterance – only by a hand-over, its name or a resume', async () => {
  const s = liveSetup();
  const entry = s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Hallo zusammen', 'person-mic');
  sink.said('Hallo! Ava hier.', { words: 3 });
  s.timers.advance(5_000);
  await s.flush();
  assert.equal(s.executor.calls.length, 0, 'no wake per utterance');

  sink.delegated('Bau das Release auf dem Server', 'next');
  await s.flush();
  const turn = s.executor.last();
  assert.equal(turn.request.agentId, 'ag_ava');
  const note = turn.request.notes.map((item) => item.text).join('\n');
  assert.match(note, /Bau das Release auf dem Server/);
  assert.match(note, /Hallo zusammen/, 'the lines since its cursor come with it');
  turn.finish();
  await s.flush();

  sink.heard('Ben, was meinst du?', 'person-mic');
  await s.bridge.addressed('call_1', ['ag_ben']);
  await s.flush();
  assert.ok(!s.executor.calls.some((call) => call.request.agentId === 'ag_ben'), 'listening: the name alone does not wake (the Gate brings it in first)');
  s.hub.setRole('call_1', 'ag_ben', 'in', 'gate', 'named');
  await s.bridge.addressed('call_1', ['ag_ben']);
  await s.flush();
  const benTurn = s.executor.calls.find((call) => call.request.agentId === 'ag_ben');
  assert.ok(benTurn, 'in and named: woken');
  assert.match(benTurn.request.notes.map((item) => item.text).join('\n'), /Ben, was meinst du\?/);
  assert.equal(entry.state.agents.find((agent) => agent.agentId === 'ag_ben')?.role, 'in');
});

test("a hand-over in a call held in the room of the agent's task that waits on the person wakes it for that task (P2 left open)", async () => {
  const s = liveSetup();
  const task = s.tasks.create({ conversationId: s.call, title: 'Book the venue', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  s.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Which date?' } }, 'ag_ava');
  await s.flush();
  for (const call of s.executor.calls) call.finish(); // the task's first turn (it asked "Which date?") is over: Ava is idle
  await s.flush();
  assert.equal(s.dispatcher.activity().length, 0);
  const before = s.executor.calls.length;
  const now = s.clock.now();
  s.log.records.set('call_t', { id: 'call_t', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
  s.log.start(task.id, 'call_t');
  const sink = s.hub.attachVoice('call_t', fakeSession(), VOICE);
  sink.heard('Friday works', 'person-mic');
  sink.delegated('Book the venue for Friday', 'next');
  await s.flush();
  const woken = s.executor.calls.slice(before).filter((call) => call.request.agentId === 'ag_ava');
  assert.equal(woken.length, 1, 'one wake – the hand-over, not a second chat turn beside it');
  assert.equal(woken[0].request.taskId, task.id, 'the wake carries the waiting task, as a typed line in its room would');
  assert.match(woken[0].request.notes.map((item) => item.text).join('\n'), /Friday works/);

  // In the group chat no task lives (delivery-route.ts): a hand-over there carries none.
  s.startCall('call_g');
  const group = s.hub.attachVoice('call_g', fakeSession(), VOICE);
  woken[0].finish();
  await s.flush();
  group.delegated('Check the build', 'next');
  await s.flush();
  assert.equal(s.executor.last().request.taskId, undefined);
});

test('the "## Live call" section: who is in, the new lines; the same lines for the same turn; listening agents too', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Wie weit ist der Build?', 'person-mic');
  const ava = await s.turn(s.work);
  const first = s.bridge.section('ag_ava');
  assert.match(first, /^## Live call \(in "Release" · 0:00 · GPT Realtime · API key\)/);
  assert.match(first, /Wie weit ist der Build\?/);
  assert.match(first, /at most two short sentences, without my name in front/, 'audit 20.12.2026: short, no "Hanna hier"');
  assert.match(first, /I promise nothing I have not done\. A line that is only noise, a filler like "Mhm" or a broken fragment gets no answer/);
  assert.equal(s.bridge.section('ag_ava'), first, 'built again for the same turn: the same text');
  ava.request.signal; // the same run
  sink.said('Er läuft noch.', { words: 3 });
  await s.flush();
  s.step(ava.request.runId);
  ava.finish();
  await s.flush();
  await s.turn(s.work, 'next');
  const second = s.bridge.section('ag_ava');
  assert.doesNotMatch(second, /Wie weit ist der Build\?/, 'a new turn: only what it has not read');
  const ben = s.bridge.section('ag_ben');
  assert.match(ben, /listening in the background/i);
  assert.match(ben, /Wie weit ist der Build\?/);
  assert.equal(s.bridge.section('ag_nobody'), '');
});

/** A fake dispatcher the property test drives: one main-lane run of Ava or none, relays that land or not. */
function drivenDispatcher(services: RuntimeServices) {
  const got: Array<{ via: string; text: string }> = [];
  const state = { running: undefined as string | undefined, lands: true, runs: 0 };
  const dispatcher = {
    activity: (): AgentActivity[] => (state.running ? [{ agentId: 'ag_ava', runId: state.running, startedAt: 0, conversationId: 'ch_task' } as AgentActivity] : []),
    relay: async (_agentId: string, _chat: string, text: string) => { if (!state.running || !state.lands) return false; got.push({ via: 'relay', text }); return true; },
    urgent: async () => {},
  } as unknown as Dispatcher;
  services.dispatcher = dispatcher;
  const wake = services.wakes.wake.bind(services.wakes);
  services.wakes.wake = ((input: Parameters<typeof wake>[0]) => { if (input.agentId === 'ag_ava') got.push({ via: 'wake', text: input.note ?? '' }); return wake(input); }) as typeof wake;
  return { got, state };
}

/** A small seeded random (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('property: over random interleavings of lines, steps, relays that land or not and turn starts, every line reaches the in-call agent exactly once', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = liveSetup();
    const entry = s.startCall();
    const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
    const { got, state } = drivenDispatcher(s.services);
    const rnd = random(seed);
    const lines: string[] = [];
    for (let step = 0; step < 60; step++) {
      const pick = rnd();
      if (pick < 0.25) { const id = `P${lines.length}x`; lines.push(id); sink.heard(`Line ${id} from the person`, 'person-mic'); }
      else if (pick < 0.4) { const id = `V${lines.length}x`; lines.push(id); sink.said(`Answer ${id} of the voice`, { words: 4 }); }
      else if (pick < 0.55) s.timers.advance(Math.floor(rnd() * 1_500));
      else if (pick < 0.65) {
        // A turn starts: its prompt is built one to three times in a row (turn-prepare.ts) – the same section each time.
        state.running = `run_${++state.runs}`;
        const text = s.bridge.section('ag_ava');
        for (let again = Math.floor(rnd() * 3); again > 0; again--) assert.equal(s.bridge.section('ag_ava'), text, `seed ${seed}: the same turn's section again`);
        got.push({ via: 'section', text });
        s.step(state.running); // the model read it
      }
      else if (pick < 0.72) state.running = undefined;
      else if (pick < 0.82) state.lands = !state.lands;
      else if (pick < 0.88) await s.bridge.voiceRead('call_1', 'ag_ava', 'a hand-over', rnd() < 0.5 ? 'now' : 'next');
      else if (pick < 0.92) await s.bridge.addressed('call_1', ['ag_ava']);
      await s.flush(2);
    }
    s.timers.advance(2_000);
    await s.flush();
    s.log.end(s.call, 'call_1');
    for (const text of takeRepairNotes(s.services, 'ag_ava', MAIN_THREAD)) got.push({ via: 'end', text });
    for (const id of lines) {
      const seen = got.filter((item) => item.via !== 'same-turn' && item.text.includes(id)).length;
      assert.equal(seen, 1, `seed ${seed}: ${id} reached Ava ${seen} times (${got.filter((item) => item.text.includes(id)).map((item) => item.via).join(', ')})`);
    }
    assert.equal(entry.lines.length, lines.length);
  }
});

test('the end block each agent keeps for its next turn starts at its cursor', async () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  await s.turn(s.work);
  sink.heard('Erst das', 'person-mic');
  s.timers.advance(UTTERANCE_QUIET_MS);
  await s.flush();
  sink.heard('Dann noch das', 'person-mic');
  s.log.end(s.call, 'call_1');
  const ava = takeRepairNotes(s.services, 'ag_ava', MAIN_THREAD).join('\n');
  assert.ok(/Dann noch das/.test(ava) && !/Erst das/.test(ava), 'only what Ava had not read');
  const ben = takeRepairNotes(s.services, 'ag_ben', MAIN_THREAD).join('\n');
  assert.ok(/Erst das/.test(ben) && /Dann noch das/.test(ben), 'Ben listened: every line');
});

test('P4-1: a caller\'s words never carry the agent\'s task that waits on the person, nor read as the person\'s', async () => {
  const s = liveSetup();
  const task = s.tasks.create({ conversationId: s.call, title: 'Book the venue', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
  s.tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: 'Which date?' } }, 'ag_ava');
  await s.flush();
  for (const call of s.executor.calls) call.finish();
  await s.flush();
  const before = s.executor.calls.length;
  const now = s.clock.now();
  s.log.records.set('call_c', { id: 'call_c', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
  s.log.start(task.id, 'call_c');
  const sink = s.hub.attachVoice('call_c', fakeSession(), VOICE);
  sink.heard('Friday works, book it', 'caller:Line 1');
  sink.delegated('The caller (Line 1) asked: book Friday', 'next');
  await s.flush();
  const woken = s.executor.calls.slice(before).filter((call) => call.request.agentId === 'ag_ava');
  assert.equal(woken.length, 1);
  assert.equal(woken[0].request.taskId, undefined, 'the task keeps waiting for the person');
  assert.match(woken[0].request.notes.map((item) => item.text).join('\n'), /The caller said: "Friday works, book it"/);
});

test('P4-6: the agent sees which door the person\'s words came through, and when someone else is on the line', () => {
  const s = liveSetup();
  s.startCall();
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Start the build', 'person');
  const own = s.bridge.section('ag_ava');
  assert.match(own, / \(through the Audio Port\): "Start the build"/);
  assert.doesNotMatch(own, /is on the line and hears my voice/);
  const row = s.chats.messages(s.call, { limit: 20 }).find((message) => message.body === 'Start the build');
  assert.equal((row?.meta.call as { name?: string } | undefined)?.name, 'Audio Port', 'the chat row says so too');
  sink.heard('Hello?', 'caller:Line 1');
  sink.said('Hello, Ava here.', { words: 3 });
  const outside = s.bridge.section('ag_ben');
  assert.match(outside, /is on the line and hears my voice: what I post here or give call\.say, they hear\./);
  assert.match(outside, /3 words – spoken in full/, 'nobody measured what they heard');
  sink.said('Friday at nine.', { words: 3, heardChars: 0 });
  assert.match(s.bridge.section('ag_ben'), /3 words – the other side heard nothing of it\): "Friday at nine\."/);
});
