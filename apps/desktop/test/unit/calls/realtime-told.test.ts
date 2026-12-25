// Calls rebuilt (DESIGN 07.12.2026 §5.2, package P4-socket): what the two socket adapters (realtime/openai.ts, gemini-live.ts)
// can do besides the call of today – be told things while they run: inform (a quiet status that replaces its older self
// under a key, never answered), tell (addText with respond), redirect (new standing instructions), setQuiet (answer only when
// addressed), partial transcripts, and function tools beyond hand_over whose calls resolve through events.toolCall.
// Also: the provider model ids our code was tried with (VOICE_DEFAULTS) are what an account without a listed model gets, and
// the last way out behind a newer listed one. Against an in-memory socket (fake-socket.ts) that plays the provider.
// Owns: these assertions only. Never: a real provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_DEFAULTS } from '../../../src/shared/model/models-uses.ts';
import { GeminiLive, geminiFunction } from '../../../src/runtime/calls/realtime/gemini-live.ts';
import { OpenAiRealtime, QUIET_LINE } from '../../../src/runtime/calls/realtime/openai.ts';
import { adapterFor } from '../../../src/runtime/calls/realtime/adapters.ts';
import { modelsToTry } from '../../../src/runtime/calls/realtime/newest.ts';
import type { VoiceEngineConfig, VoiceEngineEvents, VoiceFunction } from '../../../src/runtime/calls/realtime/engine.ts';
import { fakeConnect } from './fake-socket.ts';

const TOOL: VoiceFunction = {
  name: 'pass_on',
  description: 'Pass something on.',
  parameters: { type: 'object', properties: { mode: { type: 'string', description: 'next or now.', enum: ['next', 'now'] }, note: { type: 'string', description: 'What.' } }, required: ['mode'] },
};

const config = (model: string): VoiceEngineConfig => ({ model, instructions: 'I am Ava.', history: [], tools: [TOOL] });

function recorder() {
  const seen: Array<[string, unknown]> = [];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let answer: (name: string, args: Record<string, unknown>) => Promise<string> = async () => 'done';
  const events: VoiceEngineEvents = {
    audio: () => undefined, speechStarted: () => seen.push(['speechStarted', undefined]), answerStarted: () => seen.push(['answerStarted', undefined]), answerDone: () => seen.push(['answerDone', undefined]),
    heard: (text) => seen.push(['heard', text]), heardPartial: (text) => seen.push(['partial', text]), said: (text) => seen.push(['said', text]),
    handOver: () => undefined, error: (message) => seen.push(['error', message]), closed: () => seen.push(['closed', undefined]),
    toolCall: (name, args) => { calls.push({ name, args }); return answer(name, args); },
  };
  return { events, seen, calls, texts: (kind: string) => seen.filter(([name]) => name === kind).map(([, value]) => value), answerWith: (next: typeof answer) => { answer = next; } };
}

const later = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

async function openai(model = VOICE_DEFAULTS.openai) {
  const { connect, last } = fakeConnect();
  const r = recorder();
  const opening = new OpenAiRealtime({ key: 'sk-test', connect }).open(config(model), r.events);
  last().message({ type: 'session.created' });
  last().message({ type: 'session.updated' });
  const session = await opening;
  const socket = last();
  const items = () => socket.sent.filter((event) => event.type === 'conversation.item.create').map((event) => event.item);
  return { r, session, socket, items };
}

async function gemini(model = VOICE_DEFAULTS.google) {
  const { connect, last } = fakeConnect();
  const r = recorder();
  const opening = new GeminiLive({ key: 'g-test', connect }).open(config(model), r.events);
  last().emit('open');
  last().message({ setupComplete: {} });
  const session = await opening;
  const socket = last();
  const turns = () => socket.sent.filter((event) => event.clientContent).map((event) => event.clientContent);
  return { r, session, socket, turns };
}

test('the models our code was tried with stand behind every newer one; an account that lists only older ones keeps working', () => {
  assert.deepEqual(VOICE_DEFAULTS, { openai: 'gpt-realtime-2.1', google: 'gemini-4-live' });
  const tries = (provider: 'openai' | 'google' | 'compatible', listed: string[]) => { const { connection, tested } = adapterFor({ provider })!; return modelsToTry(listed, connection, tested); };
  assert.equal(adapterFor({ provider: 'openai' })!.tested, VOICE_DEFAULTS.openai);
  assert.equal(adapterFor({ provider: 'google' })!.tested, VOICE_DEFAULTS.google);
  assert.equal(adapterFor({ provider: 'compatible' })!.tested, undefined, 'a compatible server runs its own models');
  assert.deepEqual(tries('openai', ['gpt-4o-mini', 'gpt-realtime-mini', 'gpt-realtime-2.1-mini', 'gpt-realtime-2.1', 'gpt-realtime']), ['gpt-realtime-2.1'], 'no chat model, no smaller or older one before it');
  assert.equal(tries('openai', ['gpt-realtime-mini'])[0], 'gpt-realtime-mini', 'a key that lists only the small one opens it');
  assert.deepEqual(tries('google', ['gemini-3.9-live', 'gemini-4-live-thinking', 'gemini-4-live']), ['gemini-4-live'], 'the newest generation, its plain model before its thinking one');
  assert.equal(tries('google', ['gemini-3.8-live'])[0], 'gemini-3.8-live', 'an older listed model still serves');
});

test('openai: the voice tools are offered next to hand_over, a session asks for the model it was given', async () => {
  const { socket } = await openai();
  assert.match(socket.url, /model=gpt-realtime-2\.1$/);
  const tools = socket.of('session.update')[0].session.tools as Array<{ name: string; parameters: unknown }>;
  assert.deepEqual(tools.map((tool) => tool.name), ['hand_over', 'pass_on']);
  assert.deepEqual(tools[1].parameters, TOOL.parameters);
});

test('openai: inform is a system item without an answer; the same key replaces the earlier one; the same text again sends nothing', async () => {
  const { session, socket, items } = await openai();
  const before = socket.sent.length;
  session.inform!('Status of Ben: building', 'status:ag_ben');
  assert.equal(socket.sent.length, before + 1);
  const first = items().at(-1)!;
  assert.equal(first.role, 'system');
  assert.equal(first.content[0].text, 'Status of Ben: building');
  assert.match(first.id, /^item_/);
  assert.equal(socket.of('response.create').length, 0, 'a status is never answered');
  session.inform!('Status of Ben: building', 'status:ag_ben');
  assert.equal(socket.sent.length, before + 1, 'the same status again: nothing');
  session.inform!('Status of Ben: testing', 'status:ag_ben');
  const [, deleted, second] = socket.sent.slice(before);
  assert.deepEqual([deleted.type, deleted.item_id], ['conversation.item.delete', first.id], 'the older status goes first');
  assert.equal(second.item.content[0].text, 'Status of Ben: testing');
  assert.notEqual(second.item.id, first.id);
  session.inform!('Status of Clara: idle', 'status:ag_clara');
  assert.equal(socket.of('conversation.item.delete').length, 1, 'another key deletes nothing');
  assert.equal(socket.of('response.create').length, 0);
});

test('openai: tell answers once no response is active', async () => {
  const { session, socket, r } = await openai();
  socket.message({ type: 'response.created' });
  session.addText('system', 'Say this.', { respond: true });
  assert.equal(socket.of('response.create').length, 0, 'it waits for the running answer');
  socket.message({ type: 'response.done' });
  assert.equal(socket.of('response.create').length, 1);
  assert.deepEqual(r.texts('answerDone'), [undefined]);
});

test('openai: redirect replaces the instructions; quiet turns off the automatic answer and adds its line, loud turns it back on', async () => {
  const { session, socket } = await openai();
  const before = socket.sent.length;
  session.redirect!('Stopped. Say only "Stopped."');
  const redirected = socket.sent[before].session;
  assert.equal(redirected.instructions, 'Stopped. Say only "Stopped."');
  assert.equal(redirected.audio, undefined, 'turn detection stays as it is');
  session.setQuiet!(true);
  const quiet = socket.sent.at(-1)!.session;
  assert.equal(quiet.instructions, `Stopped. Say only "Stopped."\n\n${QUIET_LINE}`);
  assert.equal(quiet.audio.input.turn_detection.create_response, false);
  assert.equal(quiet.audio.input.turn_detection.interrupt_response, true, 'the person can still cut in');
  const count = socket.sent.length;
  session.setQuiet!(true);
  assert.equal(socket.sent.length, count, 'the same state again: nothing');
  session.redirect!('I am Ava.');
  assert.equal(socket.sent.at(-1)!.session.instructions, `I am Ava.\n\n${QUIET_LINE}`, 'a quiet voice stays quiet under new rules');
  session.setQuiet!(false);
  const loud = socket.sent.at(-1)!.session;
  assert.equal(loud.instructions, 'I am Ava.');
  assert.equal(loud.audio.input.turn_detection.create_response, true);
});

test('openai: partial transcripts grow per utterance and the final one clears it', async () => {
  const { socket, r } = await openai();
  socket.message({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_1', delta: 'Hello' });
  socket.message({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_1', delta: ' wor' });
  socket.message({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_1', transcript: 'Hello world' });
  socket.message({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item_2', delta: 'Next' });
  assert.deepEqual(r.texts('partial'), ['Hello', 'Hello wor', 'Next']);
  assert.deepEqual(r.texts('heard'), ['Hello world']);
});

test('openai: a voice tool call resolves through events.toolCall and answers as the function output; a failing tool says so', async () => {
  const { socket, r } = await openai();
  socket.message({ type: 'response.created' });
  socket.message({ type: 'response.function_call_arguments.done', call_id: 'call_1', name: 'pass_on', arguments: '{"mode":"now","note":"use the server"}' });
  socket.message({ type: 'response.done' });
  await later();
  assert.deepEqual(r.calls, [{ name: 'pass_on', args: { mode: 'now', note: 'use the server' } }]);
  const output = socket.sent.find((event) => event.item?.type === 'function_call_output')!.item;
  assert.deepEqual([output.call_id, output.output], ['call_1', 'done']);
  assert.equal(socket.of('response.create').length, 1, 'the voice goes on after the tool');
  r.answerWith(async () => { throw new Error('boom'); });
  socket.message({ type: 'response.function_call_arguments.done', call_id: 'call_2', name: 'resume', arguments: 'not json' });
  await later();
  const failed = socket.sent.filter((event) => event.item?.type === 'function_call_output').at(-1)!.item;
  assert.deepEqual([failed.call_id, failed.output], ['call_2', 'The tool failed.']);
  assert.deepEqual(r.calls.at(-1), { name: 'resume', args: {} }, 'unreadable arguments are none');
});

test('gemini: the voice tools are declared next to hand_over (OpenAPI types)', async () => {
  const { socket } = await gemini();
  assert.equal(socket.sent[0].setup.model, 'models/gemini-4-live');
  const declarations = socket.sent[0].setup.tools[0].functionDeclarations as Array<{ name: string }>;
  assert.deepEqual(declarations.map((entry) => entry.name), ['hand_over', 'pass_on']);
  assert.deepEqual(geminiFunction(TOOL), declarations[1]);
  assert.deepEqual(declarations[1], {
    name: 'pass_on', description: 'Pass something on.',
    parameters: { type: 'OBJECT', properties: { mode: { type: 'STRING', description: 'next or now.', enum: ['next', 'now'] }, note: { type: 'STRING', description: 'What.' } }, required: ['mode'] },
  });
});

test('gemini: inform is a framed note without a turn end; under a key a note held during an answer is replaced', async () => {
  const { session, turns, socket } = await gemini();
  session.inform!('Ben is building', 'status:ag_ben');
  assert.deepEqual(turns(), [{ turns: [{ role: 'user', parts: [{ text: '[Status for me – not said by the person] Ben is building' }] }], turnComplete: false }]);
  session.inform!('Ben is building', 'status:ag_ben');
  assert.equal(turns().length, 1, 'the same status again: nothing');
  socket.message({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from([1, 0]).toString('base64') } }] } } });
  session.inform!('Ben is testing', 'status:ag_ben');
  session.inform!('Ben is done', 'status:ag_ben');
  session.inform!('Clara is idle', 'status:ag_clara');
  assert.equal(turns().length, 1, 'client content would cut the answer: it waits');
  socket.message({ serverContent: { turnComplete: true } });
  const sent = turns()[1].turns.map((turn: { parts: Array<{ text: string }> }) => turn.parts[0].text);
  assert.deepEqual(sent, ['[Status for me – not said by the person] Ben is done', '[Status for me – not said by the person] Clara is idle']);
  assert.equal(turns()[1].turnComplete, false);
});

test('gemini: tell answers (turn complete); redirect and quiet are notes – the setup instruction cannot change in a session', async () => {
  const { session, turns } = await gemini();
  session.addText('system', 'Say this.', { respond: true });
  assert.equal(turns().at(-1)!.turnComplete, true);
  session.redirect!('Stopped.');
  assert.match(turns().at(-1)!.turns[0].parts[0].text, /^\[New standing instructions for me from now on – they replace my earlier ones\]\nStopped\.$/);
  assert.equal(turns().at(-1)!.turnComplete, false);
  session.setQuiet!(true);
  assert.match(turns().at(-1)!.turns[0].parts[0].text, new RegExp(QUIET_LINE.slice(0, 30)));
  session.redirect!('I am Ava.');
  assert.match(turns().at(-1)!.turns[0].parts[0].text, new RegExp(`I am Ava\\.\\n\\n${QUIET_LINE.slice(0, 20)}`), 'new rules keep it quiet');
  session.setQuiet!(false);
  assert.match(turns().at(-1)!.turns[0].parts[0].text, /I speak as before/);
});

test('gemini: partial transcripts are the whole text so far; a voice tool answers with the function response', async () => {
  const { socket, r } = await gemini();
  socket.message({ serverContent: { inputTranscription: { text: 'Hello ' } } });
  socket.message({ serverContent: { inputTranscription: { text: 'world' } } });
  assert.deepEqual(r.texts('partial'), ['Hello', 'Hello world']);
  socket.message({ toolCall: { functionCalls: [{ id: 'fc_1', name: 'agent_status', args: { agent: 'Ben' } }, { id: 'fc_2', name: 'hand_over', args: { request: 'Build it' } }] } });
  await later();
  assert.deepEqual(r.calls, [{ name: 'agent_status', args: { agent: 'Ben' } }]);
  const answer = socket.of('toolResponse').at(-1)!.toolResponse.functionResponses;
  assert.deepEqual(answer, [{ id: 'fc_2', name: 'hand_over', response: { ok: true } }, { id: 'fc_1', name: 'agent_status', response: { output: 'done' } }]);
});
