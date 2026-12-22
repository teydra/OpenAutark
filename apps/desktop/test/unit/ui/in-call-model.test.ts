// Calls rebuilt (DESIGN 07.12.2026 §2.4): the in-call screen's rules (src/ui/calls/in-call-model.ts) on the fake live
// states (src/ui/calls/fake-live.ts): who is in (lead first), who listens ("Listening: Cleo, Dan +8"), who knocks, the
// Digest line under each face, the Stop banner, the caption (partial and cut-by-barge-in lines), Luna's line for 5 s,
// the engine badge with "unofficial" and the price, the pill and the green bar.
// Owns: these assertions. Never: renders (test/ui/calls-incall-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeLive } from '../../../src/ui/calls/fake-live.ts';
import {
  andList, captionView, costLine, digestLine, engineBadge, engineDetails, gateLine, inAgents, knockingAgents, listeningLine,
  paidOffNote, pillLine, resumeWordFor, stopBanner, titleLine, whyLine,
} from '../../../src/ui/calls/in-call-model.ts';
import { fallbackLine } from '../../../src/shared/model/voice-line.ts';

const NOW = Date.UTC(2026, 11, 7, 14, 0, 0);

test('roster: the lead first, then by when they came in; listeners by name in one line; the knocking agent apart', () => {
  const state = fakeLive('normal', 'c1', NOW);
  assert.deepEqual(inAgents(state).map((agent) => agent.name), ['Ava', 'Ben']);
  const swapped = { ...state, lead: 'agent-ben' };
  assert.deepEqual(inAgents(swapped).map((agent) => agent.name), ['Ben', 'Ava'], 'the lead picks up first, whoever came first');
  assert.equal(listeningLine(state), 'Listening: Cleo, Dan +8');
  assert.deepEqual(knockingAgents(state).map((agent) => agent.name), ['Noel']);
  assert.equal(listeningLine({ agents: state.agents.filter((agent) => agent.role !== 'listening') }), undefined);
});

test('the Digest line: what it does, "working", "idle", and "on hold (was: …)" after a stop', () => {
  assert.equal(digestLine({ doing: 'running tests · 2m', working: true }), 'running tests · 2m');
  assert.equal(digestLine({ working: true }), 'working');
  assert.equal(digestLine({}), 'idle');
  assert.equal(digestLine({ held: true, doing: 'x' }, 'running tests'), 'on hold (was: running tests)');
  assert.equal(digestLine({ held: true }), 'on hold');
});

test('the Stop banner names whose work is on hold and the resume word of the language', () => {
  const stopped = fakeLive('stopped', 'c1', NOW);
  assert.equal(stopBanner(stopped, 'weiter'), 'Stopped · Ava\'s work is on hold. Explain, then say "weiter" – or tap Continue.');
  assert.equal(stopBanner(fakeLive('normal', 'c1', NOW), 'weiter'), undefined);
  const two = { ...stopped, stop: { ...stopped.stop!, agents: ['agent-ava', 'agent-ben'] } };
  assert.match(stopBanner(two, 'continue')!, /^Stopped · Ava and Ben's work is on hold\. Explain, then say "continue"/);
  assert.equal(resumeWordFor(undefined, 'de-DE'), 'weiter');
  assert.equal(resumeWordFor(undefined, 'en'), 'continue');
  assert.equal(resumeWordFor(['los'], 'en'), 'los', 'the person\'s own word first');
  assert.equal(andList(['Ava', 'Ben', 'Cleo']), 'Ava, Ben and Cleo');
});

test('the caption: the last three lines; a partial line greyed; a voice line cut by barge-in split into heard and unheard', () => {
  const lines = captionView(fakeLive('normal', 'c1', NOW).caption);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((line) => line.side), ['person', 'agent', 'person']);
  assert.equal(lines[1].heard, 'Okay, auf dem Server.');
  assert.equal(lines[1].unheard, ' Ich sag es Ben gleich.');
  assert.equal(lines[2].partial, true);
  assert.equal(lines[0].unheard, '', 'a person\'s line is all heard');
  assert.equal(captionView(fakeLive('normal', 'c1', NOW).caption, 1).length, 1);
});

test('the Gate: one quiet line while it decides, then nothing – its pick shows on the face (why), its bids in the floor queue', () => {
  const quiet = fakeLive('quiet', 'c1', NOW);
  assert.equal(gateLine(quiet), 'Checking who\'s needed…');
  assert.equal(gateLine({ ...quiet, gate: { pending: false } }), undefined);
  assert.equal(gateLine({}), undefined);
});

test('the face says why an agent came in, without naming a model: a name said asks none, and which model picks is a setting', () => {
  assert.equal(whyLine({ by: 'gate', why: 'named in the call' }), 'named in the call');
  assert.equal(whyLine({ by: 'gate', why: "it's about Instagram" }), "it's about Instagram");
  assert.equal(whyLine({ by: 'agent:agent-noel', why: 'I built that page' }), 'brought in – I built that page');
  assert.equal(whyLine({ by: 'person', why: 'you asked' }), 'added – you asked');
  assert.equal(whyLine({ by: 'start', why: 'picks up first' }), undefined);
  assert.equal(whyLine({ by: 'chat', why: 'joined the chat during the call' }), 'joined the chat during the call'); // the chat's change, not the start
  assert.equal(whyLine({ by: 'gate' }), undefined);
});

test('the engine badge and its details: "unofficial" for the plan voice, the money so far for an API key', () => {
  const plan = fakeLive('normal', 'c1', NOW).voice!;
  assert.equal(engineBadge(plan), 'ChatGPT Live');
  assert.equal(engineBadge({ ...plan, mode: 'quiet' }), 'ChatGPT Live · quiet');
  assert.equal(engineBadge(undefined), 'Voice');
  assert.equal(costLine(plan, 0), 'your plan · unofficial');
  const api = fakeLive('api', 'c1', NOW).voice!;
  assert.equal(costLine(api, 250_000, 0.05), 'API key · ~$0.05/min · 4:10 so far ≈ $0.21');
  assert.equal(costLine({ paid: 'free' }, 0), 'free');
  const rows = Object.fromEntries(engineDetails(plan, 60_000));
  assert.equal(rows.Voice, 'ChatGPT Live');
  assert.equal(rows.Model, 'gpt-live-1.2-codex');
  assert.equal(rows.Cost, 'your plan · unofficial');
  assert.equal(rows['Words spoken'], '312');
  assert.equal(rows.Mode, 'live');
});

test('title and the pill', () => {
  const state = fakeLive('normal', 'c1', NOW);
  assert.equal(titleLine('Leadership', state.startedAt, NOW), 'Leadership · 3:12');
  assert.equal(pillLine(state, NOW), '3:12 Ava');
  assert.equal(pillLine({ ...state, agents: [] }, NOW), '3:12');
});

test('no voice named by the runtime: just "Voice" (the title says Connecting…), or the voice chat this device runs', () => {
  assert.equal(engineBadge(undefined), 'Voice');
  assert.equal(engineBadge(undefined, true), 'Voice chat');
  assert.equal(engineBadge({ engine: 'gpt-live', mode: 'live' }, true), 'GPT-Live', 'a named voice wins');
});

test('one name per voice: the badge and the fallback line say it alike', () => {
  assert.equal(engineBadge({ engine: 'gpt-realtime', mode: 'live' }), 'GPT Realtime');
  assert.equal(fallbackLine('gpt-realtime'), 'GPT Realtime didn\'t connect – no voice available; connect an account to call.');
});

// 3.4.69 (c): the card's note that paid use is off carries the Allow – until paid use is on, and only for its own call
test('the paid-off note of the call shows while paid use is off, the newest one, and goes when it is on', () => {
  const note = (text: string, callId: string, allow?: string) => ({ kind: 'status' as const, meta: { status: { type: 'note' as const, text, details: { callId, ...(allow ? { allow } : {}) } } } });
  const rows = [note('Paid use is off, so no model can answer in this call.', 'c1', 'paid'), note('Ava joined the call', 'c1'), note('Other call', 'c2', 'paid'), { kind: 'text' as const, meta: {} }];
  assert.equal(paidOffNote(rows as never, 'c1', false), 'Paid use is off, so no model can answer in this call.');
  assert.equal(paidOffNote(rows as never, 'c3', false), undefined, 'another call has none');
  assert.equal(paidOffNote(rows as never, 'c1', true), undefined, 'paid use is on: no note, no button');
});