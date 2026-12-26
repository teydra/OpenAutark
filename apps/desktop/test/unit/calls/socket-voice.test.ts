// The call's one voice on a socket realtime model (src/runtime/calls/voice/socket-voice.ts), both engines, against an
// in-memory provider socket (fake-socket.ts): the engine id and transport, the voice tools offered only when the config says
// so, the events the hub reads (what the person said – whole and partial –, what the voice said with its words, a hand-over as
// a delegation, a voice tool through toolCall, the answer audio to onAudio), what the rest of the system can do to the one voice
// (inform, tell, redirect, quiet, interrupt, mic audio, close) and the refusals (an account of another provider, a
// cancelled start).
// Owns: these assertions only. Never: a real provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AudioSource, LiveVoiceConfig, LiveVoiceEvents, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { VOICE_TOOLS, createSocketVoice } from '../../../src/runtime/calls/voice/socket-voice.ts';
import { fakeConnect, pcm } from './fake-socket.ts';

const account = (provider: string): Account => ({ id: `acc_${provider}`, provider, label: `${provider} key`, auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: false, createdAt: 0 }) as unknown as Account;

const config = (engine: 'gpt-realtime' | 'gemini-live', extra: Partial<LiveVoiceConfig> = {}): LiveVoiceConfig => ({
  engine, model: engine === 'gpt-realtime' ? 'gpt-realtime-2.1' : 'gemini-4-live', instructions: 'I am Ava. I speak for Ava and Ben.', context: 'Ava: building the site.', history: [{ role: 'user', text: 'Earlier' }], tools: true, ...extra,
});

function sink() {
  const seen: Array<[string, ...unknown[]]> = [];
  const tools: Array<{ name: string; args: Record<string, unknown> }> = [];
  const events: LiveVoiceEvents = {
    heardPartial: (text, source) => seen.push(['heardPartial', text, source]), heard: (text, source) => seen.push(['heard', text, source]),
    said: (text, heard) => seen.push(['said', text, heard]), speechStarted: () => seen.push(['speechStarted']), answerStarted: () => seen.push(['answerStarted']),
    answerDone: () => seen.push(['answerDone']), delegated: (request, mode) => seen.push(['delegated', request, mode]),
    toolCall: async (name, args) => { tools.push({ name, args }); return `result of ${name}`; },
    usage: () => seen.push(['usage']), error: (message) => seen.push(['error', message]), closed: (reason) => seen.push(['closed', reason]),
  };
  return { events, seen, tools, of: (kind: string) => seen.filter(([name]) => name === kind).map(([, ...rest]) => rest) };
}

const later = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

async function openOpenAi(extra: Partial<LiveVoiceConfig> = {}) {
  const wire = fakeConnect();
  const audio: Uint8Array[] = [];
  const s = sink();
  const engine = createSocketVoice({ engine: 'gpt-realtime', account: account('openai'), key: 'sk-test', connect: wire.connect, onAudio: (chunk) => audio.push(chunk) });
  const opening = engine.open(config('gpt-realtime', extra), s.events, {});
  wire.last().message({ type: 'session.created' });
  wire.last().message({ type: 'session.updated' });
  const { session } = await opening;
  return { engine, session, socket: wire.last(), audio, s, wire };
}

async function openGemini(extra: Partial<LiveVoiceConfig> = {}) {
  const wire = fakeConnect();
  const s = sink();
  const engine = createSocketVoice({ engine: 'gemini-live', account: account('google'), key: 'g-test', connect: wire.connect });
  const opening = engine.open(config('gemini-live', extra), s.events, {});
  wire.last().emit('open');
  wire.last().message({ setupComplete: {} });
  const { session } = await opening;
  return { engine, session, socket: wire.last(), s, wire };
}

test('the engine: its id, a socket transport, the key only in the header, instructions with the context pack', async () => {
  const { engine, session, socket } = await openOpenAi();
  assert.equal(engine.id, 'gpt-realtime');
  assert.equal(session.transport, 'socket');
  assert.equal(socket.headers.Authorization, 'Bearer sk-test');
  assert.match(socket.url, /model=gpt-realtime-2\.1$/);
  const update = socket.of('session.update')[0].session;
  assert.equal(update.instructions, 'I am Ava. I speak for Ava and Ben.\n\nAva: building the site.');
  assert.equal(update.audio.output.voice, 'marin', 'a voice the provider knows');
  assert.deepEqual(update.tools.map((tool: { name: string }) => tool.name), ['hand_over', ...VOICE_TOOLS.map((tool) => tool.name)]);
  assert.deepEqual(VOICE_TOOLS.map((tool) => tool.name), ['pass_on', 'agent_status', 'bring_in']);
  assert.equal(socket.of('conversation.item.create')[0].item.content[0].text, 'Earlier', 'the history seeds the session');
  assert.equal((await openGemini()).engine.id, 'gemini-live');
});

test('OpenAI speed is applied and clamped; unset keeps provider default', async () => {
  const normal = await openOpenAi({ speed: 1.2 });
  assert.equal(normal.socket.of('session.update')[0].session.audio.output.speed, 1.2);
  const high = await openOpenAi({ speed: 4 });
  assert.equal(high.socket.of('session.update')[0].session.audio.output.speed, 1.5);
  const unset = await openOpenAi();
  assert.equal(unset.socket.of('session.update')[0].session.audio.output.speed, undefined);
});

test('the voice tools are offered only when the config asks for them; hand_over always is', async () => {
  const none = await openOpenAi({ tools: false });
  assert.deepEqual(none.socket.of('session.update')[0].session.tools.map((tool: { name: string }) => tool.name), ['hand_over']);
  const gemini = await openGemini({ tools: false });
  assert.deepEqual(gemini.socket.sent[0].setup.tools[0].functionDeclarations.map((entry: { name: string }) => entry.name), ['hand_over']);
  const withTools = await openGemini();
  assert.deepEqual(withTools.socket.sent[0].setup.tools[0].functionDeclarations.map((entry: { name: string }) => entry.name), ['hand_over', 'pass_on', 'agent_status', 'bring_in']);
});

test('events: heard and partial are the person\'s mic; said carries its words; audio goes to onAudio; turn events pass', async () => {
  const { socket, audio, s } = await openOpenAi();
  socket.message({ type: 'input_audio_buffer.speech_started' });
  socket.message({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'Hello' });
  socket.message({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'Hello there' });
  socket.message({ type: 'response.created' });
  socket.message({ type: 'response.output_audio.delta', item_id: 'a1', delta: Buffer.from(pcm(4)).toString('base64') });
  socket.message({ type: 'response.output_audio_transcript.done', transcript: 'Hi, it is Ava here.' });
  socket.message({ type: 'response.done' });
  const mic: AudioSource = 'person-mic';
  assert.deepEqual(s.of('heardPartial'), [['Hello', mic]]);
  assert.deepEqual(s.of('heard'), [['Hello there', mic]]);
  assert.deepEqual(s.of('said'), [['Hi, it is Ava here.', { words: 5 }]]);
  assert.deepEqual(s.seen.map(([name]) => name).filter((name) => name !== 'heardPartial'), ['speechStarted', 'heard', 'answerStarted', 'said', 'answerDone']);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].byteLength, 8);
});

test('hand_over is a delegation now and the model hears that it went through; a tool call goes to the hub and its text is the result', async () => {
  const { socket, s } = await openOpenAi();
  socket.message({ type: 'response.created' });
  socket.message({ type: 'response.function_call_arguments.done', call_id: 'c1', name: 'hand_over', arguments: '{"request":"Build the site"}' });
  assert.deepEqual(s.of('delegated'), [['Build the site', 'now']]);
  assert.equal(socket.sent.find((event) => event.item?.call_id === 'c1')!.item.output, '{"ok":true}');
  socket.message({ type: 'response.function_call_arguments.done', call_id: 'c2', name: 'pass_on', arguments: '{"mode":"next","note":"use the server"}' });
  socket.message({ type: 'response.function_call_arguments.done', call_id: 'c3', name: 'launch_rocket', arguments: '{}' });
  await later();
  assert.deepEqual(s.tools, [{ name: 'pass_on', args: { mode: 'next', note: 'use the server' } }], 'a name that is no voice tool never reaches the hub');
  assert.equal(socket.sent.find((event) => event.item?.call_id === 'c2')!.item.output, 'result of pass_on');
  assert.equal(socket.sent.find((event) => event.item?.call_id === 'c3')!.item.output, 'There is no such tool.');
});

test('gemini: the same events and tools through the same seam', async () => {
  const { socket, s } = await openGemini();
  socket.message({ serverContent: { inputTranscription: { text: 'Hallo ' } } });
  socket.message({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.from([1, 0]).toString('base64') } }] } } });
  socket.message({ serverContent: { outputTranscription: { text: 'Guten Tag.' } } });
  socket.message({ serverContent: { turnComplete: true } });
  assert.deepEqual(s.of('heardPartial'), [['Hallo', 'person-mic']]);
  assert.deepEqual(s.of('heard'), [['Hallo', 'person-mic']]);
  assert.deepEqual(s.of('said'), [['Guten Tag.', { words: 2 }]]);
  socket.message({ toolCall: { functionCalls: [{ id: 'f1', name: 'bring_in', args: { agent: 'Ben', why: 'He knows the build' } }, { id: 'f2', name: 'hand_over', args: { request: 'Check it' } }] } });
  await later();
  assert.deepEqual(s.tools, [{ name: 'bring_in', args: { agent: 'Ben', why: 'He knows the build' } }]);
  assert.deepEqual(s.of('delegated'), [['Check it', 'now']]);
});

test('what the system does to the one voice: inform, tell, redirect, quiet, interrupt, mic audio, close (openai)', async () => {
  const { session, socket, s } = await openOpenAi();
  session.inform('Status of Ben: building', 'status:ag_ben');
  const item = socket.sent.at(-1)!.item;
  assert.deepEqual([item.role, item.content[0].text], ['system', 'Status of Ben: building']);
  assert.equal(socket.of('response.create').length, 0);
  session.tell('The build is done.');
  const told = socket.sent.at(-2)!.item;
  assert.equal(told.role, 'user', 'quoted chat data never has system authority');
  assert.match(told.content[0].text, /I say it now, in my own words/);
  assert.match(told.content[0].text, /"The build is done\."/);
  assert.equal(socket.sent.at(-1)!.type, 'response.create');
  session.tell('   ');
  session.redirect('Stopped.');
  assert.equal(socket.sent.at(-1)!.session.instructions, 'Stopped.');
  session.setQuiet(true);
  assert.equal(socket.sent.at(-1)!.session.audio.input.turn_detection.create_response, false);
  session.sendAudio!(pcm(10));
  assert.equal(socket.sent.at(-1)!.type, 'input_audio_buffer.append');
  socket.message({ type: 'response.created' });
  session.interrupt();
  assert.equal(socket.sent.at(-1)!.type, 'response.cancel');
  session.close();
  assert.equal(socket.closedWith, 1000);
  assert.deepEqual(s.of('closed'), [[undefined]]);
});

test('what the system does to the one voice (gemini): notes with their frames, tell answers', async () => {
  const { session, socket } = await openGemini();
  const turns = () => socket.sent.filter((event) => event.clientContent).map((event) => event.clientContent);
  session.inform('Ben is building', 'status:ag_ben');
  assert.equal(turns().at(-1).turnComplete, false);
  session.tell('The build is done.');
  assert.equal(turns().at(-1).turnComplete, true);
  assert.match(turns().at(-1).turns[0].parts[0].text, /"The build is done\."/);
  session.redirect('Stopped.');
  assert.match(turns().at(-1).turns[0].parts[0].text, /Stopped\.$/);
  session.sendAudio!(pcm(30));
  assert.ok(socket.of('realtimeInput').length > 0, 'mic audio goes on');
});

test('a quote in an agent\'s line cannot end the quoted line, and a long one is cut', async () => {
  const { session, socket } = await openOpenAi();
  session.tell(`He said "stop" ${'x'.repeat(5000)}`);
  const text: string = socket.sent.at(-2)!.item.content[0].text;
  assert.ok(text.includes("He said 'stop'"), 'the quotes inside become single ones');
  assert.ok(text.includes('… more in the chat'), 'a long post is not read whole');
  assert.ok(text.length <= 900, '600 characters of the post and the frame');
});

test('refusals: an account of another provider, a cancelled start', async () => {
  const wire = fakeConnect();
  const s = sink();
  await assert.rejects(createSocketVoice({ engine: 'gemini-live', account: account('openai'), key: 'k', connect: wire.connect }).open(config('gemini-live'), s.events, {}), /cannot serve gemini-live/);
  await assert.rejects(createSocketVoice({ engine: 'gpt-realtime', account: account('anthropic'), key: 'k', connect: wire.connect }).open(config('gpt-realtime'), s.events, {}), /cannot serve gpt-realtime/);
  assert.equal(wire.sockets.length, 0, 'no socket for a refused account');
  const stop = new AbortController();
  const engine = createSocketVoice({ engine: 'gpt-realtime', account: account('compatible'), key: 'k', connect: wire.connect });
  const opening = engine.open(config('gpt-realtime'), s.events, {}, stop.signal);
  stop.abort();
  await assert.rejects(opening, /cancelled/);
  assert.equal(wire.last().closedWith !== undefined, true, 'the half-open socket is closed');
  stop.signal.aborted && await assert.rejects(engine.open(config('gpt-realtime'), s.events, {}, stop.signal), /cancelled/);
});

test('the session is a LiveVoiceSession of the seam: every part of it exists', async () => {
  const { session } = await openOpenAi();
  const seam: LiveVoiceSession = session;
  for (const part of ['sendAudio', 'interrupt', 'inform', 'tell', 'redirect', 'setQuiet', 'close'] as const) assert.equal(typeof seam[part], 'function', part);
});
