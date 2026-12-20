// Gap b6 G1 (audit 20.12.2026): an AI interpreter in a meeting. A chat's setting `interpret` names the languages; the live
// voice of that chat – in Autark and in its Meet, Teams or Zoom seat – then says every line again in the other one. The
// setting's check, the paragraph it adds and that a chat without it keeps its instructions as they were.
// Owns: these assertions only. Never: a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { INTERPRET_MAX, interpretOf, interpreterLine } from '../../../src/runtime/calls/live/interpreter.ts';
import { realtimeInstructions } from '../../../src/runtime/calls/realtime/setup.ts';
import { agent, harness } from '../chat/harness.ts';

test('interpretOf takes language names on one line and refuses anything else', () => {
  assert.equal(interpretOf('  German and English '), 'German and English');
  assert.equal(interpretOf('Deutsch ↔ Türkisch'), 'Deutsch ↔ Türkisch');
  assert.equal(interpretOf(''), undefined);
  assert.equal(interpretOf('German\n\nand  English'), 'German and English', 'one line: breaks become spaces');
  assert.equal(interpretOf('German: say "yes"'), undefined);
  assert.equal(interpretOf('a'.repeat(INTERPRET_MAX + 1)), undefined);
  assert.equal(interpretOf(42), undefined);
});

test('interpreterLine: nothing without the setting, the whole task with it', () => {
  assert.equal(interpreterLine(undefined), '');
  const line = interpreterLine('German and English');
  assert.match(line, /interpreter of this call between German and English/);
  assert.match(line, /Names, numbers and dates stay exactly as said/);
  assert.match(line, /speaks to me by my name/);
});

test('the voice of a chat with the setting interprets; one without keeps its text', () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Gerd' } }) } });
  const plain = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const meeting = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, settings: { interpret: 'German and English' } });
  assert.doesNotMatch(realtimeInstructions(h.services, 'ag_ava', plain.id), /Interpreter mode/);
  const text = realtimeInstructions(h.services, 'ag_ava', meeting.id);
  assert.match(text, /Interpreter mode/);
  assert.match(text, /between German and English/);
  assert.ok(text.indexOf('Interpreter mode') > text.indexOf('at most two short'), 'it comes last and overrides the short answers');
});
