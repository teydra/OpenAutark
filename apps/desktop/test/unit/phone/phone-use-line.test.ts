// Gap b8 G1 (owner, Leadership chat #35: "Wenn wirklich jemand das Handy nutzt, dann bitte hier sagen, damit Konrad das weiß"):
// a run's first visible step on a phone puts one quiet status line into the chat the run works in – who uses which phone –
// once per run and phone; reads (no bubble) say nothing. The bubble stays as it is.
// Owns: these assertions only. Never: a real phone or engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../context/fixture.ts';
import { BubbleInputs, lineDeps, phoneUseLine } from '../../../src/runtime/phone/bubble-input.ts';
import { phoneStep } from '../../../src/runtime/phone/step.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

test('phoneUseLine names the agent and the phone, and stands without either', () => {
  assert.equal(phoneUseLine('Konrad', 'Galaxy S23'), '📱 Konrad is using the phone Galaxy S23 now.');
  assert.equal(phoneUseLine(undefined, undefined), '📱 An AI is using the phone now.');
});

test('the first hold of a run on a phone announces once in its room; a second phone announces again', () => {
  const said: Array<[string, string, string | undefined]> = [];
  const inputs = new BubbleInputs({ ready: () => true, tell: async () => 'all', post: () => {}, announce: (room, deviceId, who) => { said.push([room, deviceId, who.by]); } });
  inputs.hold('run_a', 'dev_1', { agent: 'agt_k', by: 'Konrad', room: 'cnv_group' });
  inputs.hold('run_a', 'dev_1', { agent: 'agt_k', by: 'Konrad', room: 'cnv_group' });
  inputs.hold('run_a', 'dev_2', { agent: 'agt_k', by: 'Konrad', room: 'cnv_group' });
  assert.deepEqual(said, [['cnv_group', 'dev_1', 'Konrad'], ['cnv_group', 'dev_2', 'Konrad']]);
  inputs.finished('run_a');
  inputs.hold('run_b', 'dev_1', { agent: 'agt_k', by: 'Konrad' }); // no room known: nothing to say where
  assert.equal(said.length, 2);
});

test('lineDeps.announce posts a silent system status line that wakes nobody', () => {
  const f = fixture();
  const sent: Array<Record<string, unknown>> = [];
  const services = { ...f.services, devices: { list: () => [{ id: 'dev_1', name: 'Galaxy S23' }] }, org: { get: () => ({ name: 'Konrad' }) }, chats: { ...f.services.chats, send: (input: Record<string, unknown>) => { sent.push(input); return input; } } } as never;
  lineDeps(() => services).announce!('cnv_group', 'dev_1', { agent: 'agt_k' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].conversationId, 'cnv_group');
  assert.equal(sent[0].body, '📱 Konrad is using the phone Galaxy S23 now.');
  assert.deepEqual([sent[0].kind, sent[0].silent, sent[0].deliver, sent[0].authorKind], ['status', true, false, 'system']);
});

test('phoneStep: the room is the chat the turn works in, a part’s parent chat, else the 1:1', () => {
  const f = fixture();
  const base = { agent: f.vid, runId: 'run_a', services: f.services, signal: new AbortController().signal } as unknown as ToolContext;
  assert.equal(phoneStep({ ...base, conversationId: 'cnv_group' } as ToolContext).room, 'cnv_group');
  assert.equal(phoneStep({ ...base, split: { title: 'Fix', parentConversationId: 'cnv_parent' } } as unknown as ToolContext).room, 'cnv_parent');
  const plain = phoneStep(base);
  assert.equal(plain.room, plain.chat);
});
