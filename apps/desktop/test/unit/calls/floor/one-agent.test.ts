// A one-agent call is today's call (workspace dev/meetings/SIMPLICITY.md §4a): one fake-voice script – three times the
// person's final, the voice's answer started, said and done, then a stop word – runs through the real hub, the Bridge
// and the Gate twice, with calls.floor.mode 'on' and 'off'. Both runs keep the same lines, caption and stored chat rows;
// with 'on' the call has no floor, the floor gets no input and Luna is never asked.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import type { CallRecord } from '../../../../src/shared/model/call.ts';
import type { FloorSettings } from '../../../../src/shared/model/call-floor.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';

async function oneAgentCall(mode: FloorSettings['mode']) {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode } } }) } as unknown as RuntimeServices['settings'];
  let lunaAsks = 0;
  const opener = (() => ({ open: () => {}, close: () => {}, say: async () => { lunaAsks += 1; return { text: '{"pick":[],"live":true,"why":""}' }; } })) as unknown as ChatOpener;
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener });
  // the chat `work` has one agent, Ava: she rings, she is the call
  const now = s.clock.now();
  s.log.records.set('call_1', { id: 'call_1', startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: 'ag_ava', answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
  s.log.start(s.work, 'call_1');
  const entry = s.hub.entry('call_1')!;
  const floor = s.hub.floor!;
  let inputs = 0;
  const input = floor.input.bind(floor);
  floor.input = (...args) => { inputs += 1; input(...args); };
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const script = [['Wann liefern wir?', 'Am Freitag.'], ['Und der Server?', 'Der läuft.'], ['Gut, danke.', 'Gern.']];
  for (const [asked, answer] of script) {
    sink.speechStarted();
    sink.heardPartial(asked.slice(0, 5), 'person-mic');
    sink.heard(asked, 'person-mic');
    await s.flush();
    s.timers.advance(350);
    sink.answerStarted();
    sink.answerDelta?.();
    sink.said(answer, { words: answer.split(' ').length });
    sink.answerDone();
    await s.flush();
    s.timers.advance(2_000);
    await s.flush();
  }
  sink.heard('Stopp', 'person-mic');
  await s.flush();
  s.timers.advance(5_000);
  await s.flush();
  const result = {
    lines: entry.lines.map(({ who, name, text, heard }) => ({ who, name, text, heard })),
    caption: entry.state.caption,
    rows: s.chats.messages(s.work, { limit: 100 }).filter((row) => row.kind === 'text').map((row) => ({ author: row.authorId, body: row.body, silent: row.silent, call: row.meta.call })),
    floor: entry.state.floor,
    state: floor.state('call_1'),
    inputs,
    lunaAsks,
  };
  stopGate(s.services);
  return result;
}

test('a one-agent call is today\'s call: floor on and off keep the same lines, caption and chat rows; no floor, no input, no Luna', async () => {
  const off = await oneAgentCall('off');
  const on = await oneAgentCall('on');
  assert.equal(off.lines.filter((line) => line.who === 'voice').length, 3, 'the script ran: three answers');
  assert.ok(off.rows.length >= 7, 'the WebRTC voice stored its rows');
  assert.deepEqual(on.lines, off.lines);
  assert.deepEqual(on.caption, off.caption);
  assert.deepEqual(on.rows, off.rows);
  assert.equal(on.floor, undefined);
  assert.equal(on.state, undefined, 'floorOf().state(id)');
  assert.equal(on.inputs, 0);
  assert.equal(on.lunaAsks, 0);
  assert.equal(off.lunaAsks, 0);
});
