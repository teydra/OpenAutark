// Task 23.1.101 (real runs 11.12.2026): the ChatGPT-plan route (codex dialect) speaks only ChatGPT's own voices – a call
// created with an API voice ("marin") is never started: no media, and its control line answers 404. The session a codex call is
// created with names a ChatGPT voice; the public route keeps the catalog's; a first attach that answers 404 is said at once.
// Owns: these checks, on plain values, a fake socket and hand-run timers. Never: a real login, a socket or a clock.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveVoiceConfig, LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import { VOICE_CATALOG } from '../../../src/shared/model/voice-catalog.ts';
import { CODEX_LIVE_MODEL, GPT_LIVE_MODEL, LiveSideband, liveSession, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { REDIAL_WAITS_MS } from '../../../src/runtime/calls/voice/sideband-link.ts';
import { fakeConnect } from './fake-socket.ts';

/** ChatGPT's voices – the only names its plan route starts a call with (each tried 11.12.2026). */
const CHATGPT = ['arbor', 'breeze', 'cove', 'ember', 'juniper', 'maple', 'sol', 'spruce', 'vale'];

const config = (voice: string | undefined): LiveVoiceConfig => ({ instructions: 'You are Ava.', context: '', history: [], voice }) as unknown as LiveVoiceConfig;
const spoken = (dialect: 'codex' | 'public', voice: string | undefined) =>
  ((liveSession({ model: dialect === 'codex' ? CODEX_LIVE_MODEL : GPT_LIVE_MODEL, dialect }, config(voice)).audio as { output: { voice: string } }).output.voice);

test('a ChatGPT-plan call opens with a ChatGPT voice for every agent voice – the catalog\'s, none, or an unknown one', () => {
  for (const name of [...VOICE_CATALOG.map((entry) => entry.id), undefined, '', 'cove', 'nobody']) {
    assert.ok(CHATGPT.includes(spoken('codex', name)), `${name ?? '(none)'} → ${spoken('codex', name)}`);
  }
  assert.equal(spoken('codex', 'marin'), 'vale', 'a high voice stays high');
  assert.equal(spoken('codex', 'cedar'), 'spruce', 'a low voice stays low');
  assert.equal(spoken('codex', undefined), 'cove', 'no voice: Live\'s default');
});

/** Every voice OpenAI's API reference lists for POST /v1/live/sessions (read 25.12.2026). */
const PUBLIC = ('aabha alloy ash bailin ballad beacon bossa brise calandria cedar cinder compas coral delta destello echo flitz gleam halo harema hornero juni lino luciernaga ' +
  'marin meridian nader nira noeul nuri orkun pearl quartz ripple sage sandeul senda shida shimmer sillage stone tanyang tempo verse vesper willow yaz yomna').split(' ');

test('a call on an OpenAI key names only voices its API knows: any other is answered with 403 for the whole session (real runs 25.12.2026)', () => {
  for (const name of [...VOICE_CATALOG.map((entry) => entry.id), undefined, '', 'cove', 'Cove', 'nobody']) {
    assert.ok(PUBLIC.includes(spoken('public', name)), `${name ?? '(none)'} → ${spoken('public', name)}`);
  }
  assert.equal(spoken('public', 'marin'), 'marin', 'the catalog\'s voice stays');
  for (const name of [undefined, 'cove', 'nobody']) assert.equal(spoken('codex', spoken('public', name)), 'cove', 'no voice: the one that is Cove on the plan');
});

test('a call whose control line answers 404 before it ever opened is given up at once, saying the provider never started it', () => {
  const { connect, sockets, last } = fakeConnect();
  const closed: string[] = [];
  const timers: number[] = [];
  const events = { closed: (reason?: string) => closed.push(reason ?? '') } as unknown as LiveVoiceEvents;
  const route: LiveRoute = { engine: 'codex-live', dialect: 'codex', model: CODEX_LIVE_MODEL, headers: {}, secrets: [] };
  new LiveSideband({ route, callId: 'rtc_abc123', events, connect, instructions: 'You are Ava.', later: (ms) => { timers.push(ms); return { stop: () => undefined }; }, now: () => 0 });
  last().emit('error', new Error('Unexpected server response: 404'));
  last().emit('close', 1006, '');
  assert.equal(sockets.length, 1, 'no redial');
  assert.ok(!timers.includes(REDIAL_WAITS_MS[0]), 'no redial waits');
  assert.equal(closed.length, 1);
  assert.match(closed[0], /never started this call .*404/);
});
