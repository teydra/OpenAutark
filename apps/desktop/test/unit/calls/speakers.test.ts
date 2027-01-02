// Owner 20.12.2026: speaker names in call transcripts from the live voice model. The label's form and pure steps
// (shared/voice/speaker.ts), the stored lines' labels and renames (runtime/calls/live/speakers.ts), the participants the
// voice is told, the rename tool only for the person's own sources (socket-voice.ts engineConfig), the speaker ask of the
// OpenAI adapter beside its answer (realtime/openai.ts) and the label as agents read a call line (context/render.ts).
// Owns: these assertions only. Never: a real provider.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSpeakerName, isPlaceholder, nextPlaceholder, parseSpeakerAnswer, renamedLines, resolvedSpeaker, speakerAt, speakerTag } from '../../../src/shared/voice/speaker.ts';
import { callNames, callParticipants, followParticipants, labelHeard, participantsText, renameSpeaker, resetSpeakers, speakersNote, speakersOf } from '../../../src/runtime/calls/live/speakers.ts';
import { engineConfig, RENAME_SPEAKER_TOOL } from '../../../src/runtime/calls/voice/socket-voice.ts';
import { OpenAiRealtime, SPEAKER_EVENT, speakerAsk } from '../../../src/runtime/calls/realtime/openai.ts';
import type { VoiceEngineEvents } from '../../../src/runtime/calls/realtime/engine.ts';
import type { LiveVoiceConfig } from '../../../src/shared/model/call-live.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { agentBody } from '../../../src/runtime/context/render.ts';
import { voiceTool, type VoiceToolParts } from '../../../src/runtime/calls/live/voice-tools.ts';
import type { LiveEntry } from '../../../src/runtime/calls/live/hub.ts';
import { fakeConnect } from './fake-socket.ts';

const CONV = 'ch_1';
const CALL = 'call_1';

/** A chat of call lines: messages() newest last, setCallSpeaker writes meta.call.speaker as the service does. */
function fakeChats(lines: Array<{ id: string; body: string; speaker?: string; agent?: boolean; call?: string }>) {
  const rows: Message[] = lines.map((line, i) => ({
    id: line.id, conversationId: CONV, seq: i + 1, authorId: line.agent ? 'agent_a' : 'human', authorKind: line.agent ? 'agent' : 'human', kind: 'text',
    body: line.body, createdAt: 1_000 + i, attachments: [],
    meta: { call: { id: line.call ?? CALL, participant: line.agent ? 'agent:agent_a' : 'device:pc', name: line.agent ? 'Ava' : 'PC', ...(line.speaker ? { speaker: line.speaker } : {}) } },
  }) as unknown as Message);
  const writes: Array<[string, string]> = [];
  const chats = {
    messages: (_conversationId: string, options?: { limit?: number }) => rows.slice(-(options?.limit ?? 50)),
    setCallSpeaker: (id: string, speaker: string) => {
      const row = rows.find((one) => one.id === id)!;
      writes.push([id, speaker]);
      row.meta = { ...row.meta, call: { ...(row.meta.call as object), speaker } } as Message['meta'];
      return row;
    },
  };
  const speakerOf = (id: string) => (rows.find((one) => one.id === id)!.meta.call as { speaker?: string }).speaker;
  return { s: { chats } as never, rows, writes, speakerOf };
}

beforeEach(() => resetSpeakers());

test('speaker label: the tag before the words, a clean name, placeholders and the next one', () => {
  assert.equal(speakerTag('Anna'), '⟦@Anna⟧ ');
  assert.equal(cleanSpeakerName('  Klaus <script>  Müller!  '), 'Klaus script Müller');
  assert.equal(cleanSpeakerName('x'.repeat(60)).length, 40);
  assert.ok(isPlaceholder('Speaker 2') && isPlaceholder(' speaker 12 '));
  assert.ok(!isPlaceholder('Speaker') && !isPlaceholder('Klaus') && !isPlaceholder('Speaker 2b'));
  assert.equal(nextPlaceholder(['Speaker 1', 'Anna', 'Speaker 3']), 'Speaker 4');
  assert.equal(nextPlaceholder([]), 'Speaker 1');
});

test('speaker answer: JSON with a rename, a plain line, nothing for unknown', () => {
  assert.deepEqual(parseSpeakerAnswer('{"speaker":"Klaus","was":"Speaker 2"}'), { speaker: 'Klaus', was: 'Speaker 2' });
  assert.deepEqual(parseSpeakerAnswer('Sure: {"speaker": "Speaker 1"}'), { speaker: 'Speaker 1' });
  assert.deepEqual(parseSpeakerAnswer('{"speaker":"Klaus","was":"Anna"}'), { speaker: 'Klaus' }, 'only a placeholder is renamed');
  assert.deepEqual(parseSpeakerAnswer('Speaker: Anna'), { speaker: 'Anna' });
  assert.equal(parseSpeakerAnswer('{"speaker":"unknown"}'), undefined);
  assert.equal(parseSpeakerAnswer('I am not sure who said that, it could be anyone'), undefined);
  assert.equal(parseSpeakerAnswer(''), undefined);
});

test('placeholder → name over stored lines: only that placeholder, case-insensitive; a chain resolves', () => {
  const lines = [{ id: 'a', speaker: 'Speaker 1' }, { id: 'b', speaker: 'Speaker 2' }, { id: 'c', speaker: 'speaker 2' }, { id: 'd' }];
  assert.deepEqual(renamedLines(lines, 'Speaker 2', 'Klaus'), [{ id: 'b', speaker: 'Klaus' }, { id: 'c', speaker: 'Klaus' }]);
  assert.deepEqual(renamedLines(lines, 'Speaker 2', 'speaker 2'), [], 'no change is no rename');
  assert.equal(resolvedSpeaker('Speaker 2', new Map([['speaker 2', 'Klaus'], ['klaus', 'Klaus Berg']])), 'Klaus Berg');
  assert.equal(resolvedSpeaker('Anna', new Map()), 'Anna');
  assert.equal(speakerAt([{ at: 1_000, speaker: 'Anna' }, { at: 9_000, speaker: 'Klaus' }], 7_000), 'Klaus');
  assert.equal(speakerAt([{ at: 1_000, speaker: 'Anna' }], 40_000), undefined, 'too far from any label');
});

test('labelHeard: the newest call line with the heard words gets the label; agent lines and other calls stay', () => {
  const chat = fakeChats([
    { id: 'm1', body: 'Guten Morgen zusammen' },
    { id: 'm2', body: 'Guten Morgen zusammen', call: 'call_other' },
    { id: 'm3', body: 'Guten Morgen', agent: true },
    { id: 'm4', body: 'Guten  Morgen zusammen, legen wir los' },
  ]);
  const first = labelHeard(chat.s, CONV, CALL, 'guten morgen zusammen', 'Speaker 1');
  assert.deepEqual(first, { line: 'm4', added: true });
  assert.equal(chat.speakerOf('m4'), 'Speaker 1');
  assert.equal(chat.speakerOf('m1'), undefined);
  assert.equal(chat.speakerOf('m2'), undefined, 'another call');
  assert.equal(chat.speakerOf('m3'), undefined, 'an agent line');
  assert.deepEqual(labelHeard(chat.s, CONV, CALL, 'Guten Morgen zusammen', 'Speaker 1'), { line: 'm4', added: false }, 'a known label is not new');
  assert.deepEqual(labelHeard(chat.s, CONV, CALL, 'nie gesagt', 'Anna'), { added: false }, 'no line, no label');
  assert.deepEqual(speakersOf(CALL), ['Speaker 1']);
});

test('rename: every line of the placeholder takes the name, later labels too, and the voice hears the new list', () => {
  const chat = fakeChats([
    { id: 'm1', body: 'Hallo', speaker: 'Speaker 1' },
    { id: 'm2', body: 'Wer ist noch da?', speaker: 'Speaker 2' },
    { id: 'm3', body: 'Ich, Klaus.', speaker: 'Speaker 2' },
    { id: 'm4', body: 'Schön', speaker: 'Speaker 2', call: 'call_other' },
    { id: 'm5', body: 'Noch eine Frage' },
  ]);
  labelHeard(chat.s, CONV, CALL, 'Hallo', 'Speaker 1');
  labelHeard(chat.s, CONV, CALL, 'Ich, Klaus.', 'Speaker 2');
  assert.equal(renameSpeaker(chat.s, CONV, CALL, 'Speaker 2', 'Klaus'), 2);
  assert.equal(chat.speakerOf('m2'), 'Klaus');
  assert.equal(chat.speakerOf('m3'), 'Klaus');
  assert.equal(chat.speakerOf('m1'), 'Speaker 1');
  assert.equal(chat.speakerOf('m4'), 'Speaker 2', 'another call keeps its labels');
  labelHeard(chat.s, CONV, CALL, 'Noch eine Frage', 'Speaker 2'); // a label that comes in after the rename
  assert.equal(chat.speakerOf('m5'), 'Klaus');
  assert.deepEqual(speakersOf(CALL), ['Speaker 1', 'Klaus']);
  assert.match(speakersNote(speakersOf(CALL)), /Speaker 1, Klaus\..*rename_speaker with that placeholder/);
  assert.equal(speakersNote([]), '');
  assert.doesNotMatch(speakersNote(['Anna']), /rename_speaker/, 'no placeholder left, no rename to ask for');
  assert.equal(renameSpeaker(chat.s, CONV, CALL, 'Speaker 9', 'Speaker 9'), 0);
});

test('labelHeard with `was`: the placeholder is renamed first, then the line gets the name', () => {
  const chat = fakeChats([{ id: 'm1', body: 'Hallo', speaker: 'Speaker 1' }, { id: 'm2', body: 'Ich bin Anna' }]);
  const result = labelHeard(chat.s, CONV, CALL, 'Ich bin Anna', 'Anna', 'Speaker 1');
  assert.deepEqual(result, { line: 'm2', added: true });
  assert.equal(chat.speakerOf('m1'), 'Anna');
  assert.equal(chat.speakerOf('m2'), 'Anna');
});

test('participants: the people and agents in the call, deduped, else the person; nothing without names', () => {
  const text = callParticipants({
    people: [{ name: 'Valentin', state: 'in' }, { name: 'Anna Berg', state: 'in' }, { name: 'Gone', state: 'left' }, { name: 'Anna Berg', state: 'in' }],
    agents: [{ name: 'Ava', role: 'in' }, { name: 'Max', role: 'ringing' }],
  } as never, 'Valentin');
  assert.match(text, /^## Who is in this call\nPeople: Valentin, Anna Berg\.\nAgents: Ava\.\n/);
  assert.doesNotMatch(text, /Gone|Max/);
  assert.match(text, /"Speaker 1", "Speaker 2"/);
  assert.match(callParticipants({ people: [], agents: [] } as never, 'Valentin'), /People: Valentin\./, 'the person whose call it is');
  assert.equal(participantsText([' ', ''], []), '');
});

test('participants: who shows a video and which agent sees it; the voice hands every look, and its end, to the agent', () => {
  const people = [{ name: 'Valentin', state: 'in' }, { name: 'Mia', state: 'in' }];
  const shares = [
    { device: 'pc', name: 'Valentin\'s PC', kind: 'screen', seenBy: ['Ava'] },
    { device: 'dev_mia/device:pc', name: 'Mia', kind: 'camera', person: 'Mia' },
    { device: 'guest:7', name: 'Kim (guest)', kind: 'camera', person: 'Kim (guest)' },
  ];
  const text = callParticipants({ people, agents: [{ name: 'Ava', role: 'in' }], shares } as never, 'Valentin');
  assert.match(text, /\nShow a video: Valentin \(screen, seen by Ava\), Mia \(camera\), Kim \(guest\) \(camera\)\. My voice sees none of it/);
  assert.match(text, /"Stop looking" is not the "Stop" that ends my talking/, 'or the voice says "Stopped." and the agent sees on (22.12.2026)');
  assert.doesNotMatch(callParticipants({ people, agents: [], shares: [] } as never, 'Valentin'), /Show a video/);
  for (const sight of [undefined, 'sent', 'seen'] as const) { // "Do you see my screen now?" – "Sure.", before anyone had looked (02.01.2027, real call)
    const brief = participantsText(['Valentin'], ['Ava'], ['Valentin (screen)'], sight);
    assert.match(brief, /"Let me look\."/);
    assert.doesNotMatch(brief, /"Sure\."/, 'no yes before the look');
  }
  const names = callNames({ people, agents: [{ name: 'Ava', role: 'in' }], shares } as never, 'Valentin');
  assert.match(names, /Agents: Ava\./);
  assert.doesNotMatch(names, /Show a video|I hand over/, 'the model that tells the voices apart gets the names only');
});

test('followParticipants: a video that starts, ends or is seen reaches the voices too', () => {
  let listener: ((state: never) => void) | undefined;
  const told: string[] = [];
  const entry = { voices: new Map([['shared', { inform: (text: string) => told.push(text) }]]) } as unknown as LiveEntry;
  followParticipants({ onChange: (fn) => { listener = fn as never; return () => undefined; }, entry: () => entry, person: () => 'Valentin' });
  const state = (...shares: object[]) => ({ callId: CALL, people: [{ name: 'Mia', state: 'in' }], agents: [], shares }) as never;
  const mia = { device: 'dev_mia/device:pc', name: 'Mia', kind: 'camera', person: 'Mia' };
  listener!(state());
  listener!(state(mia));
  listener!(state(mia));
  listener!(state({ ...mia, seenBy: ['Ava'] }));
  listener!(state());
  assert.deepEqual(told.map((text) => /Show a video: (.*?)\. My/.exec(text)?.[1]), ['Mia (camera)', 'Mia (camera, seen by Ava)', undefined]);
});
test('followParticipants: a changed list of people reaches every voice of the call as one inform, not the first list or a same one', () => {
  let listener: ((state: never) => void) | undefined;
  const told: Array<[string, string, string | undefined]> = [];
  const voice = (name: string) => ({ inform: (text: string, key?: string) => told.push([name, text, key]) });
  const entry = { voices: new Map([['shared', voice('shared')], ['agent_b', voice('agent_b')]]) } as unknown as LiveEntry;
  const off = followParticipants({ onChange: (fn) => { listener = fn as never; return () => { listener = undefined; }; }, entry: () => entry, person: () => 'Valentin' });
  const state = (...names: string[]) => ({ callId: CALL, people: names.map((name) => ({ name, state: 'in' })), agents: [{ name: 'Ava', role: 'in' }] }) as never;
  listener!(state('Valentin'));
  assert.equal(told.length, 0, 'the voice\u2019s brief at its start holds the first list');
  listener!(state('Valentin'));
  assert.equal(told.length, 0, 'the same people: nothing sent');
  listener!(state('Valentin', 'Anna'));
  assert.deepEqual(told.map(([name, , key]) => [name, key]), [['shared', 'participants'], ['agent_b', 'participants']]);
  assert.match(told[0]![1], /^## Who is in this call\nPeople: Valentin, Anna\.\nAgents: Ava\./);
  off();
  assert.equal(listener, undefined, 'off unsubscribes');
});

test('engineConfig: the rename tool and the participants only with speakers, the tool only for the person’s own sound', () => {
  const config = { engine: 'gpt-realtime', model: 'gpt-realtime', instructions: 'Be Ava.', context: '', history: [], tools: true, speakers: true, participants: '## Who is in this call\nPeople: Anna.' } as LiveVoiceConfig;
  const mine = engineConfig(config, 'marin');
  assert.ok(mine.tools?.some((tool) => tool.name === RENAME_SPEAKER_TOOL.name));
  assert.equal(mine.speakers, true);
  assert.equal(mine.participants, config.participants);
  assert.ok(engineConfig(config, 'marin', 'person').tools?.some((tool) => tool.name === 'rename_speaker'));
  assert.ok(!engineConfig(config, 'marin', 'app:zoom').tools?.some((tool) => tool.name === 'rename_speaker'), 'someone else on the line: labels only');
  const off = engineConfig({ ...config, speakers: false }, 'marin');
  assert.ok(!off.tools?.some((tool) => tool.name === 'rename_speaker'));
  assert.equal(off.speakers, undefined);
  assert.equal(off.participants, undefined);
});

test('speakerAsk: the heard words, the labels so far, the participants and the one answer shape', () => {
  const ask = speakerAsk('Ich bin Klaus', ['Speaker 1', 'Anna'], '## Who is in this call\nPeople: Anna, Klaus.');
  assert.match(ask, /"Ich bin Klaus"/);
  assert.match(ask, /Labels so far: Speaker 1, Anna\./);
  assert.match(ask, /People: Anna, Klaus\./);
  assert.match(ask, /\{"speaker":"Name","was":"Speaker N"\}/);
  assert.match(speakerAsk('Hallo', []), /No labels so far/);
});

/** The OpenAI adapter on a fake socket, with every event logged. */
async function openSpeaking(participants?: string) {
  const fake = fakeConnect();
  const log: Array<[string, unknown[]]> = [];
  const events = new Proxy({}, {
    get: (_target, name) => name === 'toolCall' ? async () => 'ok' : (...args: unknown[]) => { log.push([String(name), args]); },
  }) as VoiceEngineEvents;
  const opening = new OpenAiRealtime({ key: 'k', connect: fake.connect }).open({ model: 'gpt-realtime', instructions: 'Be Ava.', history: [], speakers: true, ...(participants ? { participants } : {}) }, events);
  fake.last().message({ type: 'session.created' });
  fake.last().message({ type: 'session.updated' });
  const session = await opening;
  const socket = fake.last();
  const asks = () => socket.sent.filter((event) => event.type === 'response.create' && String(event.event_id ?? '').startsWith(SPEAKER_EVENT));
  const heard = (item: string, transcript: string) => socket.message({ type: 'conversation.item.input_audio_transcription.completed', item_id: item, transcript });
  const answer = (id: string, ask: string, text: string, status = 'completed') => {
    socket.message({ type: 'response.created', response: { id, metadata: { purpose: 'speaker', ask } } });
    socket.message({ type: 'response.done', response: { id, status, metadata: { purpose: 'speaker', ask }, output: [{ type: 'message', content: [{ type: 'output_text', text }] }] } });
  };
  return { socket, session, log, asks, heard, answer, names: () => log.map(([name]) => name) };
}

test('openai: each heard turn asks out of band who spoke; the answer is a label, never the voice’s answer', async () => {
  const live = await openSpeaking('## Who is in this call\nPeople: Anna, Klaus.');
  live.heard('item_1', 'Guten Morgen');
  const [first] = live.asks();
  assert.ok(first, 'a speaker ask went out');
  assert.equal(first.response.conversation, 'none');
  assert.deepEqual(first.response.output_modalities, ['text']);
  assert.deepEqual(first.response.tools, []);
  assert.deepEqual(first.response.input, [{ type: 'item_reference', id: 'item_1' }]);
  assert.match(first.response.instructions, /People: Anna, Klaus\./);
  live.answer('resp_s1', first.response.metadata.ask, '{"speaker":"Speaker 1"}');
  assert.deepEqual(live.log.find(([name]) => name === 'speaker'), ['speaker', ['Speaker 1', 'Guten Morgen', undefined]]);
  assert.ok(!live.names().includes('answerStarted') && !live.names().includes('answerDone'), 'the ask is no answer of the voice');

  // the second ask hears the first turn with its label; a rename comes with `was`
  live.heard('item_2', 'Ich bin Klaus');
  const second = live.asks()[1]!;
  assert.deepEqual(second.response.input, [
    { type: 'item_reference', id: 'item_1' },
    { type: 'message', role: 'system', content: [{ type: 'input_text', text: '(That turn was Speaker 1.)' }] },
    { type: 'item_reference', id: 'item_2' },
  ]);
  live.answer('resp_s2', second.response.metadata.ask, '{"speaker":"Klaus","was":"Speaker 1"}');
  assert.deepEqual(live.log.filter(([name]) => name === 'speaker').at(-1), ['speaker', ['Klaus', 'Ich bin Klaus', 'Speaker 1']]);
  live.heard('item_3', 'Weiter');
  assert.equal(live.asks()[2]!.response.input[1].content[0].text, '(That turn was Klaus.)', 'the renamed turn carries the name');

  // the voice's own answer still runs as before
  live.socket.message({ type: 'response.created', response: { id: 'resp_a' } });
  live.socket.message({ type: 'response.done', response: { id: 'resp_a', status: 'completed' } });
  assert.ok(live.names().includes('answerStarted') && live.names().includes('answerDone'));
  live.session.close();
});

test('openai: a refused ask is no call error; three failures stop the asks; without speakers nothing is asked', async () => {
  const live = await openSpeaking();
  for (let i = 1; i <= 3; i++) {
    live.heard(`item_${i}`, `Satz ${i}`);
    live.socket.message({ type: 'error', error: { code: 'invalid_request_error', event_id: live.asks().at(-1)!.event_id } });
  }
  assert.ok(!live.names().includes('error'), 'a label less, the call goes on');
  live.heard('item_4', 'Satz 4');
  assert.equal(live.asks().length, 3, 'no fourth ask');
  live.session.close();

  const fake = fakeConnect();
  const opening = new OpenAiRealtime({ key: 'k', connect: fake.connect }).open({ model: 'gpt-realtime', instructions: 'x', history: [] }, new Proxy({}, { get: () => () => undefined }) as VoiceEngineEvents);
  fake.last().message({ type: 'session.created' });
  fake.last().message({ type: 'session.updated' });
  const plain = await opening;
  fake.last().message({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'item_1', transcript: 'Hallo' });
  assert.equal(fake.last().sent.filter((event) => String(event.event_id ?? '').startsWith(SPEAKER_EVENT)).length, 0);
  plain.close();
});

test('openai: rename_speaker from the voice relabels the turns the next ask shows', async () => {
  const live = await openSpeaking();
  live.heard('item_1', 'Hallo');
  live.answer('resp_s1', live.asks()[0]!.response.metadata.ask, '{"speaker":"Speaker 2"}');
  live.socket.message({ type: 'response.function_call_arguments.done', response_id: 'resp_a', call_id: 'c1', name: 'rename_speaker', arguments: JSON.stringify({ placeholder: 'Speaker 2', name: 'Anna' }) });
  live.heard('item_2', 'Weiter');
  assert.equal(live.asks()[1]!.response.input[1].content[0].text, '(That turn was Anna.)');
  live.session.close();
});

test('rename_speaker as a voice tool: every line renamed, every voice of the call told the new list; a bad call renames nothing', async () => {
  const chat = fakeChats([{ id: 'm1', body: 'Wer spricht?', speaker: 'Speaker 2' }, { id: 'm2', body: 'Klaus hier', speaker: 'Speaker 2' }]);
  labelHeard(chat.s, CONV, CALL, 'Klaus hier', 'Speaker 2');
  const told: Array<[string, string | undefined]> = [];
  const entry = { state: { conversationId: CONV, callId: CALL }, voices: new Map([['leg', { inform: (text: string, key?: string) => told.push([text, key]) }]]) } as unknown as LiveEntry;
  const parts = { hub: { services: () => chat.s } } as unknown as VoiceToolParts;
  assert.equal(await voiceTool(parts, entry, 'rename_speaker', { placeholder: 'Speaker 2', name: 'Klaus' }), 'Renamed Speaker 2 to Klaus on 2 lines. I go on without mentioning it.');
  assert.equal(chat.speakerOf('m1'), 'Klaus');
  assert.deepEqual(told, [['Voices heard in this call so far: Klaus.', 'speakers']]);
  assert.match(await voiceTool(parts, entry, 'rename_speaker', { placeholder: 'Anna', name: 'Klaus' }), /^Nothing renamed/);
  assert.match(await voiceTool(parts, entry, 'rename_speaker', { placeholder: 'Speaker 3', name: 'Speaker 4' }), /^Nothing renamed/);
  assert.equal(told.length, 1);
});

test('an agent reads a call line with its speaker before the words; a line without one stays', () => {
  const line = (meta: Record<string, unknown>) => ({ id: 'm', conversationId: CONV, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body: 'Passt so.', createdAt: 1, attachments: [], meta }) as unknown as Message;
  assert.equal(agentBody(line({ call: { id: CALL, participant: 'device:pc', name: 'PC', speaker: 'Anna' } })), '⟦@Anna⟧ Passt so.');
  assert.equal(agentBody(line({ call: { id: CALL, participant: 'device:pc', name: 'PC' } })), 'Passt so.');
  assert.equal(agentBody(line({})), 'Passt so.');
});
