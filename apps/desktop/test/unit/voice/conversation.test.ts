// The voice conversation loop (shared/voice/conversation.ts): an utterance is transcribed and sent in the
// listening chat (marked live), the agent's reply is read aloud and the microphone listens again; nothing
// heard asks to say it again; speech while a reply is awaited goes out at once; parallel chats (simplest
// form): the chat started or focused last hears, replies are read one at a time with another chat's title in
// front; talking over the reading stops it; a take said while a line is heard or a reply is read waits and goes out in
// its order once the loop is free; B-082: every line is heard live (`live: true`), a line that cannot be heard
// goes as its recording and the call goes on. Each talking chat is a
// call (calls.start/end, its id on every line; a page without calls talks too); the wait for a reply goes on while an
// agent of the chat works and opens again when one starts later. B-081: a start with a callId takes that call and reads
// every new agent line (the opening first); another holder in the call row ends the chat quietly; the speaker's name
// goes in front when the speaker changes. Owner 19.11.2026: a device joined beside the holder reads nothing until it hears a
// line; the device that heard the person's newest line of the call reads the reply, another one goes quiet; a quiet device
// drops a take that repeats what others just said (the other device's voice); a joined device ends quietly when the call ends.
// Owns: these assertions only. Never: a microphone, a speech output or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALL_LOST, MAX_VOICE_SESSIONS, REPEAT_HINT, SESSIONS_FULL, VoiceSessions, echoOf, speakable } from '../../../src/shared/voice/conversation.ts';
import type { ConversationRpc, GuestLine, VoiceSessionEntry, VoiceSessionView } from '../../../src/shared/voice/conversation.ts';
import { VoiceTargetChanged } from '../../../src/shared/voice/conversation-parts.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

const tick = async () => { for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

function setup(heard: string[] = [], options: { gate?: Promise<unknown>; noCalls?: boolean; meeting?: boolean; joined?: boolean; runtimeCall?: string; chat?: { chatRef: string; settings?: { roomPublished?: string } }; live?: string[] | 'unknown'; shown?: (conversationId: string) => Promise<Array<{ fileId: string; name: string; mime: string; size: number }>> } = {}) {
  const listeners = new Map<string, Array<(message: Message) => void>>();
  const sent: Array<{ conversationId: string; body: string; live?: boolean; cut?: boolean; call?: string; attachments?: string[] }> = [];
  const addressed: Array<Record<string, unknown>> = [];
  const transcribed: Array<Record<string, unknown>> = [];
  const ended: string[] = [];
  const starts: Array<Record<string, unknown>> = [];
  const working = new Set<string>();
  const timers: Array<() => void> = [];
  const spoken: string[] = [];
  const guests: Array<() => GuestLine | undefined> = [];
  const readOut: Array<Record<string, unknown>> = [];
  const states: Array<{ mic: VoiceSessionView | null; error?: string; chats: VoiceSessionEntry[] }> = [];
  let seq = 10;
  let silenced = 0;
  let id = 0;
  let transcribeError: Error | undefined;
  let sendError: Error | undefined;
  let sending: (() => void) | undefined;
  const rpc: ConversationRpc = {
    call: (async (method: string, params: Record<string, unknown>) => {
      if (method === 'chats.get') return { id: params.id, settings: options.meeting ? { meeting: 'restricted' } : {}, title: params.id === 'ch_b' ? 'Research' : 'Main', ...options.chat };
      if (method === 'agents.activity') return [...working].map((chat, index) => ({ agentId: 'ag_tom', runId: `run_${index}`, note: '', startedAt: 0, chats: [chat] }));
      if (method === 'voice.transcribe') { transcribed.push(params); await options.gate; if (transcribeError) throw transcribeError; return { text: heard.shift() ?? '' }; }
      if (method === 'calls.start') {
        starts.push(params);
        if (options.noCalls) throw new Error('forbidden');
        return { callId: (params.callId as string | undefined) ?? `call_${params.conversationId as string}`, ...(options.joined ? { holder: '/device:dev_phone', joined: true } : { holder: '/device:pc' }) };
      }
      if (method === 'calls.end') { ended.push(params.callId as string); return { ok: true }; }
      if (method === 'calls.voiceEvents') { readOut.push(params); return { ok: true }; }
      if (method === 'calls.live') {
        if (options.live === 'unknown') throw new Error('The connection dropped.');
        return { calls: (options.live ?? []).map((callId) => ({ callId })) };
      }
      if (method === 'messages.send') {
        addressed.push({ chatRef: params.chatRef, roomPublished: params.roomPublished });
        if (sendError) throw sendError;
        const speech = params.speech as { live?: boolean; cut?: boolean; call?: string } | undefined;
        const files = (params.attachments as Array<{ fileId: string }> | undefined)?.map((attachment) => attachment.fileId);
        sent.push({ conversationId: params.conversationId as string, body: params.body as string, live: speech?.live, ...(speech?.cut ? { cut: speech.cut } : {}), ...(speech?.call ? { call: speech.call } : {}), ...(files ? { attachments: files } : {}) });
        sending?.();
        const call = speech?.call ?? options.runtimeCall; // runtimeCall: the runtime opens the device's call for a line that names none
        return { seq: ++seq, meta: call ? { call: { id: call } } : {} };
      }
      throw new Error(`unexpected ${method}`);
    }) as ConversationRpc['call'],
    on: ((event: string, listener: (message: Message) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return () => undefined;
    }) as ConversationRpc['on'],
    subscribe: async () => () => undefined,
  };
  const voice = new VoiceSessions({
    rpc,
    publish: (mic, error, chats) => states.push({ mic, error, chats }),
    speak: (_micId, text, guest) => { spoken.push(text); guests.push(guest!); },
    silence: () => { silenced += 1; },
    newId: () => `id${++id}`,
    after: (_ms, fn) => { timers.push(fn); return () => { const at = timers.indexOf(fn); if (at >= 0) timers.splice(at, 1); }; },
    language: () => 'de',
    nameOf: (agentId) => ({ ag_ava: 'Ava', ag_ben: 'Ben' } as Record<string, string>)[agentId],
    ...(options.shown ? { shown: options.shown } : {}),
    voicedElsewhere: () => elsewhere.on,
  });
  const elsewhere = { on: false };
  const emit = (event: 'message.created' | 'message.updated', message: Message) => { for (const listener of listeners.get(event) ?? []) listener(message); };
  /** The PC's list of running calls changed. */
  const list = (...callIds: string[]) => { options.live = callIds; for (const listener of listeners.get('calls.live') ?? []) listener({ calls: callIds.map((callId) => ({ callId })) } as unknown as Message); };
  const reply = (conversationId: string, body: string, state: Message['state'] = 'final', authorId?: string) => {
    emit('message.created', { id: `m${++seq}`, conversationId, seq, authorKind: 'agent', authorId, kind: 'text', state, body, meta: {} } as unknown as Message);
  };
  /** The person's line of the call said on another device. */
  const said = (conversationId: string, callId: string, body: string, authorId = 'human') => {
    emit('message.created', { id: `m${++seq}`, conversationId, seq, authorKind: 'human', authorId, kind: 'text', state: 'final', body, meta: { call: { id: callId, participant: 'device:dev_other', name: 'Other' } } } as unknown as Message);
  };
  /** The runtime heard the recording `fileId` of this device's line itself: its words, or none for good (runtime/media/dictation.ts). */
  const recording = (conversationId: string, fileId: string, body?: string) => {
    emit('message.updated', { id: `line_${fileId}`, conversationId, seq, authorKind: 'human', authorId: 'human', kind: 'text', state: 'final', body: body ?? '', meta: { call: { id: `call_${conversationId}` }, dictation: { fileId, ...(body === undefined ? { failed: true } : {}) } } } as unknown as Message);
  };
  return {
    voice, sent, addressed, spoken, guests, readOut, states, reply, emit, list, timers, options, said, ended, starts, working, transcribed, elsewhere, recording,
    /** Something that happens while a line is being sent, before the PC's answer to it. */
    whileSending: (fn: (() => void) | undefined) => { sending = fn; },
    /** The reply timers run out now. */
    elapse: async () => { for (const fn of timers.splice(0)) fn(); await tick(); },
    mic: () => voice.view(),
    silenced: () => silenced,
    failTranscription: (error: Error | undefined) => { transcribeError = error; },
    failSend: (error: Error | undefined) => { sendError = error; },
  };
}

const agentCall = { id: 'call_a', participant: 'agent:ag_ava', name: 'Private name' };
const agentLine = { id: 'answer', conversationId: 'ch_a', seq: 90, authorId: 'ag_ava', authorKind: 'agent',
  kind: 'text', state: 'final', silent: false, body: 'See [this](https://private.example).\n~~~ui\nprivate block\n~~~',
  meta: { call: agentCall } } as Message;

test('only an explicitly addressed final fallback gets guest words, never the local title, speaker or attachments', async () => {
  const t = setup([], { chat: { chatRef: 'ref' } });
  const mic = await t.voice.start('ch_a', 'call_a', 'ref');
  await t.voice.start('ch_b');
  t.reply('ch_a', 'Local only.', 'final', 'ag_ben');
  assert.equal(t.guests[0](), undefined);
  t.emit('message.created', { ...agentLine, state: 'streaming' });
  assert.equal(t.voice.sessions()[1].queued, undefined);
  t.emit('message.updated', { ...agentLine, attachments: [{ fileId: 'f', name: 'Private.pdf', mime: 'application/pdf', size: 12 }] });
  t.emit('message.updated', agentLine);
  t.voice.spokenDone(mic.id);
  assert.equal(t.spoken[1], 'Main, Ava: See this.');
  assert.deepEqual(t.guests[1](), { conversationId: 'ch_a', chatRef: 'ref', roomPublished: undefined, callId: 'call_a', agentId: 'ag_ava', row: 'answer', text: 'See this.' });
  t.voice.bargeIn(mic.id);
  assert.equal(t.guests[1](), undefined);
  assert.equal(t.spoken.length, 2);
});

test('other calls, silent, non-agent, non-final, live and sensitive lines never cross to guests', async () => {
  const t = setup([], { chat: { chatRef: 'ref' } });
  const mic = await t.voice.start('ch_a', 'call_a', 'ref');
  const cases: Partial<Message>[] = [
    { meta: {} }, { conversationId: 'ch_elsewhere' }, { state: 'failed' }, { state: 'streaming' },
    { kind: 'status' }, { kind: 'task' }, { silent: true }, { authorKind: 'system' }, { authorKind: 'human' },
    { meta: { call: agentCall, chatRef: 'another' } }, { meta: { call: agentCall, level: 'quiet' } },
    { meta: { call: agentCall, secrets: ['secret-reference'] } }, { body: 'secret://sec_hidden' },
    { body: 'password: pretend' }, { body: 'me@example.com' },
    ...[{ id: 'different' }, { participant: 'agent:ag_ava2' }, { participant: 'device:ag_ava' },
      { voice: 'realtime' as const }, { spoken: true as const }, { relay: true as const }].map((fields) => ({ meta: { call: { ...agentCall, ...fields } } })),
  ];
  for (const [i, change] of cases.entries()) {
    t.emit('message.created', { ...agentLine, id: 'no' + i, ...change });
    assert.equal(t.guests.at(-1)?.(), undefined, JSON.stringify(change));
    t.voice.spokenDone(mic.id);
  }
  t.voice.stop();
});

test('a quiet update withdraws a queued line and a Live update cuts the active one', async () => {
  const t = setup([], { chat: { chatRef: 'ref' } });
  await t.voice.start('ch_a', 'call_a', 'ref');
  t.emit('message.created', agentLine);
  t.emit('message.created', { ...agentLine, id: 'later' });
  assert.ok(t.guests[0]());
  t.emit('message.updated', { ...agentLine, id: 'later', silent: true });
  t.emit('message.updated', { ...agentLine, meta: { call: { ...agentCall, spoken: true } } });
  assert.equal(t.silenced(), 1);
  assert.equal(t.guests[0](), undefined);
  assert.equal(t.spoken.length, 1);
});

test('a queued reading cannot acquire a call retroactively or survive a new call or Live takeover', async () => {
  for (const change of ['gain', 'replace', 'live']) {
    const t = setup([], { chat: { chatRef: 'ref' } });
    const mic = await t.voice.start('ch_a', change === 'gain' ? 'old' : 'call_a', 'ref');
    t.reply('ch_a', 'Local.');
    t.emit('message.created', agentLine);
    if (change === 'live') t.elsewhere.on = true;
    else t.voice.called(t.voice.sessions()[0].id, { callId: change === 'gain' ? 'call_a' : 'new', holder: '/device:pc' });
    t.voice.spokenDone(mic.id);
    assert.equal(t.guests[1](), undefined);
  }
});

test('utterance → transcription → a live message; the reply is read and the microphone listens again', async () => {
  const t = setup(['Wie wird das Wetter?']);
  const view = await t.voice.start('ch_a');
  assert.equal(view.status, 'listening');
  await t.voice.utterance(view.id, 'f1');
  assert.deepEqual(t.sent, [{ conversationId: 'ch_a', body: 'Wie wird das Wetter?', live: true, call: 'call_ch_a' }], 'the line of the chat\'s call');
  assert.equal(t.voice.sessions()[0].status, 'responding');
  assert.equal(t.mic()?.status, 'listening', 'the person may talk while the reply is awaited');
  t.reply('ch_a', 'Sonnig mit **20 Grad**.', 'streaming');
  assert.deepEqual(t.spoken, []);
  t.reply('ch_a', 'Sonnig mit **20 Grad**.');
  assert.deepEqual(t.spoken, [speakable('Sonnig mit **20 Grad**.')]);
  assert.equal(t.mic()?.status, 'speaking');
  t.voice.spokenDone(view.id);
  assert.equal(t.mic()?.status, 'listening');
});

// KI-Runde FIXES-3 E3 (18.11.2026): the main work's call answer as it came in the real run (Codex, line 08) – a bold
// heading, a paragraph, a link to a file. What is read is its words, and a line that ends without a stop still ends there.
test('a main work\'s answer with Markdown is read as speech: no markup, the link\'s words, a pause after a line without a stop', async () => {
  const t = setup(['Schick mir die Website-Texte.']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'Hier ist die fertige Startseitenfassung:\n\n**Gestaltung, Druck und Webauftritt**\n\nWir unterstützen dich bei Gestaltung, Druck und deinem Webauftritt. Kontaktiere uns – wir freuen uns auf dein Projekt.\n\n[Textdatei öffnen](C:/Users/x/work/calls/website/startseite-neu.txt)');
  assert.deepEqual(t.spoken, ['Hier ist die fertige Startseitenfassung: Gestaltung, Druck und Webauftritt. Wir unterstützen dich bei Gestaltung, Druck und deinem Webauftritt. Kontaktiere uns – wir freuen uns auf dein Projekt. Textdatei öffnen']);
  assert.equal(speakable('- Website: 2.000 €\n- Logo: 1.500 €'), 'Website: 2.000 €. Logo: 1.500 €', 'each list line is its own piece');
  assert.equal(speakable('**Fertig**, der `Bericht`. Und snake_case?'), 'Fertig, der Bericht. Und snake case?', 'no gap before a comma or a stop');
  assert.equal(speakable('- [ ] 1 Zwiebel\n- [x] 1 Karotte'), '1 Zwiebel. 1 Karotte', 'a task list\'s boxes are not read');
});

// Round 73 (G+H): the voice skips a fence as the chat reads it, and a comparison inside a line is still spoken.
test('speech skips ~~~ and longer fences like ```, and keeps a > that is not a quote marker', () => {
  assert.equal(speakable('Before.\n~~~js\nconsole.log(42)\n~~~\nAfter.'), 'Before. After.', 'a tilde fence is code');
  assert.equal(speakable('Before.\n~~~js\nconsole.log(42)'), 'Before.', 'a fence still streaming is not read');
  assert.equal(speakable('Before.\n````md\n```js\nx()\n```\n````\nAfter.'), 'Before. After.', 'a shorter fence inside a longer one does not end it');
  assert.equal(speakable('Before.\n~~~\n```\nx()\n~~~\nAfter.'), 'Before. After.', 'the other mark inside does not end it');
  assert.equal(speakable('Choose a file > 5 MB.'), 'Choose a file > 5 MB.');
  assert.equal(speakable('> Quoted line\n> - and a list'), 'Quoted line. and a list', 'a quote marker still goes');
});

// KI-Runde 17.11.2026, fix after the review: a take that arrived while the reply was read was dropped without a trace.
test('no words heard asks to say it again; an utterance while a reply is read waits and goes out when the reading ends', async () => {
  const t = setup(['', 'hello', 'said over the reply']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  assert.equal(t.mic()?.hint, REPEAT_HINT);
  assert.equal(t.sent.length, 0);
  await t.voice.utterance(view.id, 'f2');
  t.reply('ch_a', 'Hi.');
  assert.deepEqual(t.spoken, ['Hi.']);
  await t.voice.utterance(view.id, 'f3'); // said while the reply is read: kept, not heard yet
  assert.deepEqual(t.sent.map((line) => line.body), ['hello']);
  t.voice.spokenDone(view.id);
  await tick();
  assert.deepEqual(t.transcribed.map((params) => params.fileId), ['f1', 'f2', 'f3']);
  assert.deepEqual(t.sent.map((line) => line.body), ['hello', 'said over the reply']);
});

test('speech while a reply is awaited goes out at once; that reply is then not read', async () => {
  const t = setup(['first', 'second']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  await t.voice.utterance(view.id, 'f2');
  await tick();
  assert.deepEqual(t.sent.map((line) => line.body), ['first', 'second']);
});

test('parallel chats: the newest listens, another chat reply is read with its title, focus moves by start', async () => {
  const t = setup(['to research', 'to main']);
  await t.voice.start('ch_a');
  const view = await t.voice.start('ch_b');
  assert.equal(t.mic()?.conversationId, 'ch_b');
  assert.deepEqual(t.voice.sessions().map((chat) => [chat.conversationId, chat.listening]), [['ch_b', true], ['ch_a', false]]);
  await t.voice.utterance(view.id, 'f1');
  assert.equal(t.sent[0].conversationId, 'ch_b');
  await t.voice.start('ch_a'); // focus
  assert.equal(t.mic()?.conversationId, 'ch_a');
  await t.voice.utterance(view.id, 'f2');
  assert.equal(t.sent[1].conversationId, 'ch_a');
  t.reply('ch_b', 'Found three papers.');
  t.reply('ch_a', 'Done.');
  assert.deepEqual(t.spoken, ['Research: Found three papers.']);
  t.voice.spokenDone(view.id);
  assert.deepEqual(t.spoken, ['Research: Found three papers.', 'Done.']);
  await t.voice.start('ch_c');
  await assert.rejects(t.voice.start('ch_d'), new RegExp(SESSIONS_FULL.slice(0, 20)));
  assert.equal(t.voice.sessions().length, MAX_VOICE_SESSIONS);
});

test('talking over the reading stops it and drops what waits; ending the reading chat silences it', async () => {
  const t = setup(['a']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'One.');
  assert.equal(t.voice.bargeIn(view.id), true);
  assert.equal(t.silenced(), 1);
  assert.equal(t.mic()?.status, 'listening');
  assert.equal(t.voice.bargeIn(view.id), false, 'nothing is read');
  t.voice.stop('ch_a');
  assert.equal(t.mic(), null);
  assert.equal(t.voice.active, false);
  assert.deepEqual(t.ended, ['call_ch_a'], 'ending the chat ends its call');
});

test('talking over the reading marks the next line `cut`, only that one; a follow-up without it carries no mark', async () => {
  const t = setup(['a', 'b', 'c']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'One.');
  t.voice.bargeIn(view.id);
  await t.voice.utterance(view.id, 'f2');
  await tick();
  t.reply('ch_a', 'Two.');
  t.voice.spokenDone(view.id);
  await t.voice.utterance(view.id, 'f3');
  await tick();
  assert.deepEqual(t.sent.map((line) => [line.body, line.cut]), [['a', undefined], ['b', true], ['c', undefined]]);
});

test('a failed meeting join never starts a voice conversation outside the meeting', async () => {
  const t = setup([], { noCalls: true, meeting: true });
  await assert.rejects(t.voice.start('ch_a'), /forbidden/);
  assert.equal(t.voice.active, false);
  assert.deepEqual(t.sent, []);
});

test('a page that cannot start calls talks without one', async () => {
  const t = setup(['hallo'], { noCalls: true });
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  assert.deepEqual(t.sent, [{ conversationId: 'ch_a', body: 'hallo', live: true }]);
  t.voice.stop('ch_a');
  assert.deepEqual(t.ended, []);
});

test('a call the runtime opened for a line (calls.start failed) is the one the end reaches', async () => {
  const t = setup(['hallo', 'noch was'], { noCalls: true, runtimeCall: 'call_runtime' });
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'Hallo!');
  t.voice.spokenDone(view.id);
  await t.voice.utterance(view.id, 'f2');
  assert.deepEqual(t.sent.map((line) => line.call), [undefined, 'call_runtime'], 'the next line names it');
  t.voice.stop('ch_a');
  assert.deepEqual(t.ended, ['call_runtime']);
});

test('the wait for a reply goes on while an agent of the chat works, ends when none does, and opens again when one starts', async () => {
  const t = setup(['Mach den Export']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.working.add('ch_a'); // a running run works for the chat (agents.activity), e.g. on the agent's home PC
  await t.elapse();
  assert.equal(t.voice.sessions()[0].status, 'responding', 'still waiting after the reply time');
  t.working.delete('ch_a');
  await t.elapse();
  assert.equal(t.voice.sessions()[0].status, 'listening', 'nobody works on it: the wait ends');
  t.reply('ch_a', '', 'streaming'); // an agent starts its answer later
  assert.equal(t.voice.sessions()[0].status, 'responding');
  t.reply('ch_a', 'Export ist fertig.');
  assert.deepEqual(t.spoken, ['Export ist fertig.']);
  assert.notEqual(t.voice.sessions()[0].status, 'responding');
});

test('B-082: lines are heard live; a line that cannot be heard goes as its recording and the call goes on', async () => {
  const t = setup(['Und dann?']);
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('Speech to text is not set up yet.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  assert.deepEqual(t.transcribed, [{ fileId: 'f1', live: true, language: 'de' }]);
  assert.equal(t.voice.active, true, 'the conversation goes on');
  assert.deepEqual(t.sent, [{ conversationId: 'ch_a', body: '', live: true, call: 'call_ch_a', attachments: ['f1'] }], 'the line as its recording, a line of the call');
  assert.equal(t.voice.sessions()[0].status, 'responding', 'the reply to it is awaited');
  assert.equal(t.states.at(-1)?.chats?.[0].unheard, undefined, 'the runtime still listens to the recording');
  t.recording('ch_a', 'f1');
  assert.equal(t.states.at(-1)?.chats?.[0].unheard, true, 'no words for good: the call screen can say so');
  assert.deepEqual([t.ended, t.states.at(-1)?.error], [[], undefined]);
  t.reply('ch_a', 'Verstanden.');
  assert.deepEqual(t.spoken, ['Verstanden.']);
  t.voice.spokenDone(view.id);
  t.failTranscription(undefined);
  await t.voice.utterance(view.id, 'f2');
  assert.deepEqual(t.sent.at(-1), { conversationId: 'ch_a', body: 'Und dann?', live: true, call: 'call_ch_a' }, 'the next line is heard again');
});

test('a phone alone with nothing that turns speech into text: the call keeps saying so until words are understood again', async () => {
  const t = setup(['Und dann?']);
  const view = await t.voice.start('ch_a');
  assert.equal(t.voice.sessions()[0].unheard, undefined);
  t.failTranscription(new Error('No way to transcribe.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  await t.elapse();
  assert.deepEqual([t.voice.sessions()[0].status, t.voice.sessions()[0].unheard], ['listening', true], 'no reply came: it still says why');
  t.failTranscription(undefined);
  await t.voice.utterance(view.id, 'f2');
  assert.equal(t.voice.sessions()[0].unheard, undefined, 'understood again');
});

test('an agent that answers the recording has understood it: the note goes', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('No way to transcribe.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  t.recording('ch_a', 'f1');
  assert.equal(t.voice.sessions()[0].unheard, true);
  t.reply('ch_a', 'Verstanden.');
  assert.equal(t.voice.sessions()[0].unheard, undefined);
  t.recording('ch_a', 'f1');
  await t.elapse();
  assert.equal(t.voice.sessions()[0].unheard, undefined, 'answered is answered');
});

// A second reading of the first version (25.12.2026): one failed voice.transcribe is not the end, the runtime hears the
// recording itself – the screen must not say "can't be understood" over words that stand in the chat a moment later.
test('a recording the runtime then understands: the call never says that the words were not understood', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('The time ran out.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  t.recording('ch_a', 'f1', 'Und dann?');
  await t.elapse();
  assert.deepEqual(t.states.filter((state) => state.chats.some((chat) => chat.unheard)), []);
});

test('the runtime can say that a recording has no words before it answers that the line was sent', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('Speech to text is not set up yet.'));
  t.whileSending(() => t.recording('ch_a', 'f1'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  assert.equal(t.voice.sessions()[0].unheard, true, 'at once, without waiting');
});

// A login that ran out, ChatGPT not reachable: the runtime counts both as passing and tries for half an hour before it says "failed".
test('a recording that stays without words is told after a few seconds; words that come later take it back', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('ChatGPT cannot be reached.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  assert.equal(t.voice.sessions()[0].unheard, undefined, 'not yet');
  await t.elapse();
  assert.equal(t.voice.sessions()[0].unheard, true);
  assert.equal(t.states.at(-1)?.chats[0].unheard, true, 'the screen was told');
  t.recording('ch_a', 'f0');
  t.recording('ch_a', 'f0', 'An older one.');
  assert.equal(t.voice.sessions()[0].unheard, true, 'another recording says nothing about this one');
  t.recording('ch_a', 'f1', 'Und dann?');
  assert.equal(t.states.at(-1)?.chats[0].unheard, undefined);
});

test('another recording of the chat that has no words (said on another device, or earlier) leaves this call alone', async () => {
  const t = setup(['Hallo.']);
  const view = await t.voice.start('ch_a');
  t.recording('ch_a', 'f_other');
  await t.voice.utterance(view.id, 'f1');
  t.recording('ch_a', 'f_other');
  await t.elapse();
  assert.equal(t.voice.sessions()[0].unheard, undefined);
});

test('B-082: a line neither heard nor sent asks to say it again; the conversation goes on and listens', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a');
  t.failTranscription(new Error('The plan is used up.'));
  t.failSend(new Error('The connection dropped.'));
  await t.voice.utterance(view.id, 'f1');
  await tick();
  assert.deepEqual([t.voice.active, t.sent, t.ended], [true, [], []]);
  assert.deepEqual([t.mic()?.status, t.mic()?.hint], ['listening', REPEAT_HINT]);
  assert.equal(t.voice.sessions()[0].status, 'listening', 'no reply is awaited for a line that never went out');
});

test('B-081: a start with a callId takes that call; the opening line and every new agent line are read, the name when the speaker changes', async () => {
  const t = setup();
  const view = await t.voice.start('ch_a', 'call_ring');
  assert.deepEqual(t.starts, [{ conversationId: 'ch_a', callId: 'call_ring' }]);
  t.reply('ch_a', 'Gerd, kurz zum Logo.', 'final', 'ag_ava'); // the opening line, before the person said anything
  assert.deepEqual(t.spoken, ['Gerd, kurz zum Logo.']);
  t.voice.spokenDone(view.id);
  t.reply('ch_a', 'Und das Budget reicht.', 'final', 'ag_ben');
  t.voice.spokenDone(view.id);
  t.reply('ch_a', 'Danke, Ben.', 'final', 'ag_ava');
  assert.deepEqual(t.spoken, ['Gerd, kurz zum Logo.', 'Ben: Und das Budget reicht.', 'Ava: Danke, Ben.']);
});

test('B-081: another device took the call (its row shows another holder) – the chat ends quietly, without calls.end', async () => {
  const t = setup();
  await t.voice.start('ch_a', 'call_ring');
  const row = (participant: string) => ({ id: 'm_row', conversationId: 'ch_a', seq: 1, authorKind: 'system', kind: 'status', state: 'final', body: '', meta: { call: { id: 'call_ring', participant, name: 'x', startedAt: 1, lines: [] } } }) as unknown as Message;
  t.emit('message.updated', row('device:pc')); // its own row: nothing happens
  assert.equal(t.voice.active, true);
  t.emit('message.updated', row('device:dev_phone'));
  assert.equal(t.voice.active, false);
  assert.deepEqual(t.ended, [], 'the call goes on on the phone');
  assert.equal(t.states.at(-1)?.error, undefined, 'no error');
  const fails = setup(undefined, { noCalls: true });
  await assert.rejects(fails.voice.start('ch_a', 'call_gone'), /forbidden/, 'a call that cannot be taken does not start a conversation without it');
});

test('B-081: a pin goes into a talking chat as a line of its call and its reply is read; a chat that does not talk takes none', async () => {
  const t = setup(['und das hier']);
  assert.equal(t.voice.add('ch_a', 'Pinned on localhost (tab web-1):'), false, 'nothing talks yet');
  const view = await t.voice.start('ch_a');
  assert.equal(t.voice.add('ch_b', 'Pinned on localhost (tab web-1):'), false, 'another chat does not talk');
  assert.equal(t.voice.add('ch_a', '  '), false);
  assert.equal(t.voice.add('ch_a', 'Pinned on localhost (tab web-1):\nbutton · button.buy'), true);
  assert.deepEqual(t.sent, [{ conversationId: 'ch_a', body: 'Pinned on localhost (tab web-1):\nbutton · button.buy', live: true, call: 'call_ch_a' }]);
  await t.voice.utterance(view.id, 'f1'); // said while the pin's reply is awaited: out at once, as speech is
  await tick();
  assert.deepEqual(t.sent.map((line) => line.body), ['Pinned on localhost (tab web-1):\nbutton · button.buy', 'und das hier']);
  t.reply('ch_a', 'Zwei Pixel kleiner?');
  assert.deepEqual(t.spoken, ['Zwei Pixel kleiner?']);
});

// KI-Runde 17.11.2026: words said while the last line was still heard were thrown away.
test('an utterance said while the last one is heard is kept and goes out as the next line', async () => {
  const t = setup(['Erstens', 'Zweitens']);
  const view = await t.voice.start('ch_a');
  const first = t.voice.utterance(view.id, 'file_1');
  const second = t.voice.utterance(view.id, 'file_2'); // the first is still being heard
  await Promise.all([first, second]);
  await tick();
  assert.deepEqual(t.transcribed.map((params) => params.fileId), ['file_1', 'file_2']);
  assert.deepEqual(t.sent.map((line) => line.body), ['Erstens', 'Zweitens']);
});

// KI-Runde 17.11.2026, fix after the review: the capture hands takes over strictly one after another, so a take that
// arrived while the reply of the one before was read was lost exactly when the call voice answered quickly.
test('three takes in the capture\'s order: the first reply is read while the second is heard, and the third still goes out', async () => {
  const sent: string[] = [];
  const spoken: string[] = [];
  const waits = new Map<string, (text: string) => void>();
  const listeners: Array<(message: Message) => void> = [];
  let seq = 10;
  const rpc = {
    call: async (method: string, params: Record<string, unknown>) => {
      if (method === 'chats.get') return { id: 'ch_a', title: 'Main', working: [] };
      if (method === 'calls.start') return { callId: 'call_a', holder: '/device:pc' };
      if (method === 'voice.transcribe') return await new Promise((resolve) => waits.set(params.fileId as string, (text) => resolve({ text })));
      if (method === 'messages.send') { sent.push(params.body as string); return { seq: ++seq, meta: { call: { id: 'call_a' } } }; }
      return { ok: true };
    },
    on: (event: string, listener: (message: Message) => void) => { if (event === 'message.created') listeners.push(listener); return () => undefined; },
    subscribe: async () => () => undefined,
  } as unknown as ConversationRpc;
  const voice = new VoiceSessions({ rpc, publish: () => undefined, speak: (_micId, text) => spoken.push(text), silence: () => undefined, newId: () => `id${++seq}`, after: () => () => undefined, language: () => 'de' });
  const view = await voice.start('ch_a');
  const chain = (async () => { await voice.utterance(view.id, 'A'); await voice.utterance(view.id, 'B'); await voice.utterance(view.id, 'C'); })();
  await tick();
  waits.get('A')!('erster Teil');
  await tick(); // A's line went out; B is being heard now
  for (const listener of listeners) listener({ id: 'm_a', conversationId: 'ch_a', seq: ++seq, authorKind: 'agent', authorId: 'ag_ava', kind: 'text', state: 'final', body: 'Antwort auf A.', meta: {} } as unknown as Message);
  assert.deepEqual(spoken, ['Antwort auf A.'], 'the reply is read while B is still heard');
  waits.get('B')!('zweiter Teil');
  await chain;
  await tick();
  assert.equal(waits.has('C'), false, 'C waits for the reading to end instead of being thrown away');
  voice.spokenDone(view.id);
  await tick();
  waits.get('C')!('dritter Teil');
  await tick();
  assert.deepEqual(sent, ['erster Teil', 'zweiter Teil', 'dritter Teil']);
});

test('a take held while a held take is heard stays when a reply starts reading meanwhile, and is heard after it (review r2-1 blocker)', async () => {
  const sent: string[] = [];
  const spoken: string[] = [];
  const waits = new Map<string, (text: string) => void>();
  const listeners: Array<(message: Message) => void> = [];
  let seq = 10;
  const rpc = {
    call: async (method: string, params: Record<string, unknown>) => {
      if (method === 'chats.get') return { id: 'ch_a', title: 'Main', working: [] };
      if (method === 'calls.start') return { callId: 'call_a', holder: '/device:pc' };
      if (method === 'voice.transcribe') return await new Promise((resolve) => waits.set(params.fileId as string, (text) => resolve({ text })));
      if (method === 'messages.send') { sent.push(params.body as string); return { seq: ++seq, meta: { call: { id: 'call_a' } } }; }
      return { ok: true };
    },
    on: (event: string, listener: (message: Message) => void) => { if (event === 'message.created') listeners.push(listener); return () => undefined; },
    subscribe: async () => () => undefined,
  } as unknown as ConversationRpc;
  const voice = new VoiceSessions({ rpc, publish: () => undefined, speak: (_micId, text) => spoken.push(text), silence: () => undefined, newId: () => `id${++seq}`, after: () => () => undefined, language: () => 'de' });
  const reply = (body: string) => { for (const listener of listeners) listener({ id: `m${++seq}`, conversationId: 'ch_a', seq, authorKind: 'agent', authorId: 'ag_ava', kind: 'text', state: 'final', body, meta: {} } as unknown as Message); };
  const view = await voice.start('ch_a');
  const a = voice.utterance(view.id, 'A');
  await tick();
  waits.get('A')!('eins');
  await a;
  await tick();
  reply('Antwort eins.');
  await voice.utterance(view.id, 'B'); // held: a reply is read
  voice.spokenDone(view.id); // the reading ends: B is heard
  await tick();
  await voice.utterance(view.id, 'C'); // held: B is being heard
  reply('Antwort zwei.'); // a reply starts reading while B is heard
  waits.get('B')!('zwei');
  await tick();
  assert.equal(waits.has('C'), false, 'C waits while the reply is read');
  voice.spokenDone(view.id);
  await tick();
  assert.ok(waits.has('C'), 'C is heard once the reading ended');
  waits.get('C')!('drei');
  await tick();
  assert.deepEqual(sent, ['eins', 'zwei', 'drei']);
  assert.deepEqual(spoken, ['Antwort eins.', 'Antwort zwei.']);
});

test('the program\'s line in my call (no model can answer) is read; a system line of another call or of a page without a call is not', async () => {
  const t = setup(['Hallo?']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'file_1');
  await tick();
  const system = (seq: number, call?: string) => ({ id: `s${seq}`, conversationId: 'ch_a', seq, authorKind: 'system', authorId: 'system', kind: 'text', state: 'final', body: 'Gerade kann kein Modell antworten.', silent: false, meta: call ? { call: { id: call, participant: 'system', name: 'Autark' } } : {} }) as unknown as Message;
  t.emit('message.created', system(90, 'call_other'));
  assert.deepEqual(t.spoken, []);
  t.emit('message.created', system(91, 'call_ch_a'));
  assert.deepEqual(t.spoken, ['Gerade kann kein Modell antworten.']);

  const noCall = setup(['Hallo?'], { noCalls: true }); // a person's page talks without a call row
  const other = await noCall.voice.start('ch_a');
  await noCall.voice.utterance(other.id, 'file_1');
  await tick();
  noCall.emit('message.created', system(92));
  assert.deepEqual(noCall.spoken, [], 'a system line without a call is not the program speaking in my call');
});

// Owner 19.11.2026: what this device shows on the call (camera, screen, a cut-out) goes with the line; a picture that cannot be
// made stays behind and the line still goes.
test('a picture shown on the call goes with the spoken line; a failing one stays behind', async () => {
  let fail = false;
  const t = setup(['Was ist das hier?', 'Und das?'], { shown: async (conversationId) => {
    if (fail) throw new Error('no frame');
    return conversationId === 'ch_a' ? [{ fileId: 'f_screen', name: 'Screen.jpg', mime: 'image/jpeg', size: 10 }] : [];
  } });
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  assert.deepEqual(t.sent[0], { conversationId: 'ch_a', body: 'Was ist das hier?', live: true, call: 'call_ch_a', attachments: ['f_screen'] });
  fail = true;
  await t.voice.utterance(view.id, 'f2');
  await tick();
  assert.equal(t.sent[1]?.body, 'Und das?');
  assert.equal(t.sent[1]?.attachments, undefined);
});

// ------------------------------------------------------------------ owner 19.11.2026: several devices in one call

test('owner 19.11.2026: a device joined beside the holder reads nothing until it hears a line; then the device that heard the newest line reads', async () => {
  const t = setup(['Und wie sieht es aus?'], { joined: true });
  const view = await t.voice.start('ch_a');
  assert.deepEqual(t.starts, [{ conversationId: 'ch_a' }], 'it finds the call it joined');
  t.reply('ch_a', 'Antwort an das Handy.');
  assert.deepEqual(t.spoken, [], 'the holder heard the last line: it reads');
  await t.voice.utterance(view.id, 'f1');
  assert.deepEqual(t.sent.map((line) => [line.body, line.call]), [['Und wie sieht es aus?', 'call_ch_a']], 'its microphone feeds the call');
  t.reply('ch_a', 'Antwort an den PC.');
  assert.deepEqual(t.spoken, ['Antwort an den PC.']);
  t.voice.spokenDone(view.id);
  t.said('ch_a', 'call_ch_a', 'Am Handy gefragt');
  t.reply('ch_a', 'Antwort ans Handy.');
  assert.deepEqual(t.spoken, ['Antwort an den PC.'], 'quiet: the other device heard the newest line and reads');
  assert.equal(t.voice.sessions()[0].status, 'listening');
});

test('owner 19.11.2026: a line heard on another device stops this one\'s reading; a take that repeats what others just said goes nowhere, a new sentence makes it the reader again', async () => {
  const t = setup(['Erste Frage', 'Antwort ans Handy', 'Ganz neue Frage zum Logo']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'Eine lange Antwort.');
  assert.equal(t.mic()?.status, 'speaking');
  t.said('ch_a', 'call_ch_a', 'Am Handy gefragt');
  assert.equal(t.silenced(), 1, 'its reading stops at once');
  assert.equal(t.mic()?.status, 'listening');
  t.reply('ch_a', 'Antwort ans Handy.');
  assert.deepEqual(t.spoken, ['Eine lange Antwort.']);
  await t.voice.utterance(view.id, 'f2'); // its microphone hears the other device reading
  assert.equal(t.sent.length, 1, 'the echo goes nowhere');
  assert.equal(t.mic()?.hint, undefined, 'and asks nothing');
  t.said('ch_a', 'call_other', 'Eine andere Leitung'); // a line of another call changes nothing
  await t.voice.utterance(view.id, 'f3');
  assert.deepEqual(t.sent.map((line) => line.body), ['Erste Frage', 'Ganz neue Frage zum Logo']);
  t.reply('ch_a', 'Das Logo ist fertig.');
  assert.deepEqual(t.spoken, ['Eine lange Antwort.', 'Das Logo ist fertig.'], 'it heard the newest line: it reads again');
});

test('audit 20.12.2026: this device\'s own reading heard back after the echo tail goes nowhere; a short answer to it still goes', async () => {
  const t = setup(['Wie weit reicht das Budget?', 'das Budget reicht bis März', 'Ja', 'Und was kostet das Logo?']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'Das Budget reicht bis März. Soll ich es dir schicken?');
  assert.equal(t.mic()?.status, 'speaking');
  t.voice.spokenDone(view.id);
  await t.voice.utterance(view.id, 'f2'); // its own speaker, caught by the microphone after the tail
  await t.voice.utterance(view.id, 'f3');
  await t.voice.utterance(view.id, 'f4');
  assert.deepEqual(t.sent.map((line) => line.body), ['Wie weit reicht das Budget?', 'Ja', 'Und was kostet das Logo?']);
});

test('owner 21.11.2026: another person\'s line in the call leaves my reading – every person hears the replies', async () => {
  const t = setup(['Meine Frage']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  t.reply('ch_a', 'Eine lange Antwort.');
  t.said('ch_a', 'call_ch_a', 'Momo fragt auch', 'per_momo00001');
  assert.equal(t.silenced(), 0, 'my reading goes on');
  t.reply('ch_a', 'Antwort an Momo.');
  t.voice.spokenDone(view.id);
  assert.deepEqual(t.spoken, ['Eine lange Antwort.', 'Antwort an Momo.']);
});

test('owner 19.11.2026: a joined device ends quietly when the call ends, not when another device takes it over; the holder stays while devices join', async () => {
  const row = (call: Record<string, unknown>) => ({ id: 'm_row', conversationId: 'ch_a', seq: 1, authorKind: 'system', kind: 'status', state: 'final', body: '', meta: { call: { id: 'call_ch_a', name: 'x', startedAt: 1, lines: [], ...call } } }) as unknown as Message;
  const joined = setup([], { joined: true });
  await joined.voice.start('ch_a');
  joined.emit('message.updated', row({ participant: 'device:dev_laptop', joined: [{ participant: 'device:dev_phone', name: 'Pixel' }] }));
  assert.equal(joined.voice.active, true, 'another device took the call over: this one is still in');
  joined.emit('message.updated', row({ participant: 'device:dev_laptop', endedAt: 2 }));
  assert.equal(joined.voice.active, false, 'the call is over');
  assert.deepEqual(joined.ended, [], 'nothing left to end');
  const holder = setup();
  await holder.voice.start('ch_a');
  holder.emit('message.updated', row({ participant: 'device:pc', joined: [{ participant: 'device:dev_phone', name: 'Pixel' }] }));
  assert.equal(holder.voice.active, true);
});

test('8.1.22: the person took the call on another device and the row keeps this one as a quiet leg – its talk ends without calls.end; back beside a new holder after a lost connection it talks on', async () => {
  const row = (leg: Record<string, unknown>) => ({ id: 'm_row', conversationId: 'ch_a', seq: 1, authorKind: 'system', kind: 'status', state: 'final', body: '', meta: { call: { id: 'call_ch_a', participant: 'device:dev_phone', name: 'Pixel', startedAt: 1, lines: [], joined: [{ participant: 'device:pc', name: 'laptop', ...leg }] } } }) as unknown as Message;
  const taken = setup();
  await taken.voice.start('ch_a');
  taken.emit('message.updated', row({ quiet: true }));
  assert.deepEqual([taken.voice.active, taken.states.at(-1)?.error, taken.ended], [false, undefined, []]);
  const back = setup();
  await back.voice.start('ch_a');
  back.emit('message.updated', row({}));
  assert.equal(back.voice.active, true);
});

// S9 finding 1.12.2026: the server had ended the call with the dropped connection, the phone still showed it with its timer.
test('a call the PC ended without this device ends the chat and says to call again: told by its row, or asked once the connection is back', async () => {
  const row = (call: Record<string, unknown>) => ({ id: 'm_row', conversationId: 'ch_a', seq: 1, authorKind: 'system', kind: 'status', state: 'final', body: '', meta: { call: { id: 'call_ch_a', participant: 'device:pc', name: 'x', startedAt: 1, lines: [], ...call } } }) as unknown as Message;
  const told = setup();
  await told.voice.start('ch_a');
  told.emit('message.updated', row({ endedAt: 2 }));
  assert.deepEqual([told.voice.active, told.states.at(-1)?.error, told.ended], [false, CALL_LOST, []]);
  const hungUp = setup();
  await hungUp.voice.start('ch_a');
  hungUp.emit('message.updated', row({ endedAt: 2, hungUp: 'ag_ava' }));
  assert.deepEqual([hungUp.voice.active, hungUp.states.at(-1)?.error, hungUp.ended], [false, undefined, []], '2.1.211: its agent hung up – no lost connection');

  // the row's update went by while the connection was away: calls.live no longer lists the call
  const gone = setup();
  await gone.voice.start('ch_a');
  await gone.voice.resync();
  assert.deepEqual([gone.voice.active, gone.states.at(-1)?.error, gone.ended], [false, CALL_LOST, ['call_ch_a']], 'the device leaves it, should the PC still count it in');

  const running = setup([], { live: ['call_ch_a'] });
  await running.voice.start('ch_a');
  await running.voice.resync();
  assert.equal(running.voice.active, true, 'it still runs: the call goes on');

  const unknown = setup([], { live: 'unknown' });
  await unknown.voice.start('ch_a');
  await unknown.voice.resync();
  assert.equal(unknown.voice.active, true, 'no answer: nothing ends on a guess');
});

test('7.1.6: the PC of the call died and this page is on another PC: the call leaves that PC\'s list later and ends after the grace; a call that is back in the list goes on', async () => {
  const t = setup([], { live: ['call_ch_a'] });
  await t.voice.start('ch_a');
  t.list('call_ch_a', 'call_other');
  await t.voice.resync(); // the page's reconnect: this PC still takes the other one for running
  assert.equal(t.voice.active, true);
  t.list('call_other');
  assert.equal(t.voice.active, true, 'two PCs may lose each other for a moment');
  t.list('call_ch_a');
  assert.equal(t.timers.length, 0, 'it is back: nothing waits any more');
  t.list();
  t.list('call_other');
  assert.equal(t.timers.length, 1, 'one wait, counted from when it went');
  await t.elapse();
  assert.deepEqual([t.voice.active, t.states.at(-1)?.error, t.ended, t.timers.length], [false, CALL_LOST, ['call_ch_a'], 0]);
});

test('7.1.6: a missing call is asked for again when no answer came, and a call that never was in the list is left alone', async () => {
  const t = setup();
  t.list('call_ch_a'); // the list may tell of the call before calls.start is answered
  await t.voice.start('ch_a');
  t.list();
  const calls = t.options.live;
  t.options.live = 'unknown';
  await t.elapse();
  assert.deepEqual([t.voice.active, t.timers.length], [true, 1], 'nothing ends on a guess');
  t.options.live = calls;
  await t.elapse();
  assert.deepEqual([t.voice.active, t.states.at(-1)?.error], [false, CALL_LOST]);

  const never = setup();
  await never.voice.start('ch_a');
  never.list('call_other');
  never.list();
  assert.deepEqual([never.voice.active, never.timers.length], [true, 0]);
});

test('7.1.6: a call only the answer after a reconnect named is watched too; the person who hangs up meanwhile ends the wait', async () => {
  const t = setup([], { live: ['call_ch_a'] });
  await t.voice.start('ch_a');
  await t.voice.resync();
  t.list();
  assert.equal(t.timers.length, 1);
  t.voice.stop();
  assert.deepEqual([t.timers.length, t.ended], [0, ['call_ch_a']]);
});

test('a line on its way keeps the chat: the PC answers it with the device\'s new call', async () => {
  let release: () => void = () => undefined;
  const t = setup(['Bist du noch da?'], { shown: () => new Promise((resolve) => { release = () => resolve([]); }) });
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  await tick();
  await t.voice.resync();
  t.emit('message.updated', { id: 'm_row', conversationId: 'ch_a', seq: 1, authorKind: 'system', kind: 'status', state: 'final', body: '', meta: { call: { id: 'call_ch_a', participant: 'device:pc', name: 'x', startedAt: 1, endedAt: 2, lines: [] } } } as unknown as Message);
  assert.equal(t.voice.active, true);
  release();
  await tick();
  assert.equal(t.sent.length, 1);
});

test('owner 19.11.2026 echoOf: a take is an echo when most of its word pairs were just said by others; a new sentence with common words is not', () => {
  assert.equal(echoOf('Das Budget reicht bis März', ['Das Budget reicht bis März, sagt Ben.']), true);
  assert.equal(echoOf('das budget reicht bis', ['Das Budget reicht bis März.']), true, 'a piece of it, as the microphone caught it');
  assert.equal(echoOf('Und was ist mit dem Logo für die Website?', ['Das Budget reicht bis März und die Website ist fertig.']), false);
  assert.equal(echoOf('Ja', ['Ja, genau.']), true, 'one or two words: by word');
  assert.equal(echoOf('Nein', ['Ja, genau.']), false);
  assert.equal(echoOf('', ['Ja']), false);
  assert.equal(echoOf('Das Budget reicht', []), false);
});

test('owner 19.11.2026 (review): a line whose chat ended while its picture was taken does not go out – it would bring the device back into the call', async () => {
  let release: () => void = () => undefined;
  const t = setup(['Noch ein Satz'], { shown: () => new Promise((resolve) => { release = () => resolve([]); }) });
  const view = await t.voice.start('ch_a');
  const said = t.voice.utterance(view.id, 'f1');
  await tick();
  t.voice.stop('ch_a');
  release();
  await said;
  await tick();
  assert.deepEqual(t.sent, []);
  assert.deepEqual(t.ended, ['call_ch_a']);
});

test('Meetings v2: while the call\'s live voice is heard from another person\'s PC, agent lines are not read here and a take that repeats them goes nowhere', async () => {
  const t = setup(['Hallo?', 'Der Termin ist am Freitag um drei']);
  const view = await t.voice.start('ch_a');
  t.elsewhere.on = true;
  await t.voice.utterance(view.id, 'file_1');
  await tick();
  t.emit('message.created', { id: 'live_1', conversationId: 'ch_a', seq: 90, authorKind: 'agent', authorId: 'ag_ava', kind: 'text', state: 'final', silent: true, body: 'Der Termin ist am Freitag um drei.', meta: { call: { id: 'call_a', participant: 'agent:ag_ava', name: 'Ava', spoken: true, voice: 'realtime' } } } as unknown as Message);
  t.reply('ch_a', 'Ich habe es notiert.');
  await tick();
  assert.deepEqual(t.spoken, [], 'heard over the call already');
  const before = t.sent.length;
  await t.voice.utterance(view.id, 'file_2');
  await tick();
  assert.equal(t.sent.length, before, 'the voice from the other PC is not taken for the person');
  t.elsewhere.on = false;
  t.reply('ch_a', 'Jetzt lese ich wieder.');
  assert.deepEqual(t.spoken, ['Jetzt lese ich wieder.']);
});

// 3.4.68 (Sara, 0.3.53: the model answered HTTP 500, the chat showed the failure with Retry, and the call ended by itself
// ~4 s later): a failed answer is a line in the chat, not the end of the call – the person speaks again, the call stays.
test('a failed answer does not end the call: it stays open and the next line goes out in it', async () => {
  const t = setup(['Hallo', 'Noch einmal bitte']);
  const view = await t.voice.start('ch_a');
  await t.voice.utterance(view.id, 'f1');
  assert.equal(t.voice.sessions()[0].status, 'responding');
  t.reply('ch_a', '', 'failed');
  await tick();
  assert.deepEqual(t.ended, [], 'calls.end is not sent');
  assert.equal(t.voice.active, true, 'the conversation goes on');
  assert.equal(t.voice.sessions()[0].status, 'listening', 'nothing is awaited any more: the person may speak');
  assert.equal(t.states.at(-1)?.error, undefined, 'the chat shows the failure, the call card does not end with a reason');
  await t.voice.utterance(view.id, 'f2');
  assert.deepEqual(t.sent.map((line) => [line.body, line.call]), [['Hallo', 'call_ch_a'], ['Noch einmal bitte', 'call_ch_a']], 'the next line is a line of the same call');
  t.voice.stop('ch_a');
  assert.deepEqual(t.ended, ['call_ch_a'], 'only the person ends it');
});

// R73-1: a take belongs to the call that listened when it was said – focus moves, calls end, the words stay in their chat.
test('R73-1: a take goes to the chat it was said in – not to the focused one, and never to another when its call ended', async () => {
  const gate = Promise.withResolvers<void>();
  const queued = setup(['one', 'two'], { gate: gate.promise });
  await queued.voice.start('ch_a');
  const direct = await queued.voice.start('ch_b');
  const first = queued.voice.utterance(direct.id, 'f1');
  await queued.voice.utterance(direct.id, 'f2'); // waits behind the first
  await queued.voice.start('ch_a'); // focus moves, ch_b stays open
  gate.resolve();
  await first;
  await tick();
  assert.deepEqual(queued.sent.map((line) => `${line.conversationId}:${line.body}`), ['ch_b:one', 'ch_b:two'], 'both lines stay in the chat they were said in, in order');
  queued.voice.stopAll();

  for (const failing of [false, true]) {
    const open = Promise.withResolvers<void>();
    const t = setup(['one'], { gate: open.promise });
    await t.voice.start('ch_a');
    const view = await t.voice.start('ch_b');
    if (failing) t.failTranscription(new Error('offline'));
    const take = t.voice.utterance(view.id, 'f1');
    t.voice.stop('ch_b'); // the call it was said in ends; ch_a goes on
    await t.voice.start('ch_b'); // the same chat again is a new call – the old take is not its own
    open.resolve();
    await take;
    await tick();
    assert.deepEqual(t.sent, [], failing ? 'its recording goes nowhere' : 'its words go nowhere');
    assert.equal(t.voice.active, true, 'the other calls go on');
    t.voice.stopAll();
  }
});

test('7.1.8: the PC lost the call of a chat whose line is still being heard while another chat listens: the line goes out first', async () => {
  let release = () => undefined as void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const t = setup(['Für A.'], { gate, live: ['call_ch_b'] }); // the PC no longer has ch_a's call
  await t.voice.start('ch_b');
  const view = await t.voice.start('ch_a');
  const line = t.voice.utterance(view.id, 'f1');
  await tick();
  await t.voice.start('ch_b'); // tapped: ch_b listens now
  await t.voice.resync();
  assert.deepEqual(t.voice.sessions().map((chat) => chat.conversationId), ['ch_b', 'ch_a'], 'ch_a stays while its words are heard');
  release();
  await line;
  await tick();
  assert.deepEqual(t.sent.map((one) => [one.conversationId, one.body]), [['ch_a', 'Für A.']]);
  t.voice.stopAll();
});

test('7.1.8: a chat is hung up while its reply is read: the line said meanwhile to the other chat goes out at once, before the next one', async () => {
  const t = setup(['Erste Zeile.', 'Zweite Zeile.']);
  await t.voice.start('ch_b');
  const view = await t.voice.start('ch_a');
  t.voice.add('ch_b', 'A pin');
  await tick();
  t.reply('ch_b', 'An answer.');
  assert.equal(t.mic()?.status, 'speaking');
  await t.voice.utterance(view.id, 'f1'); // waits: a reply is read
  const toA = () => t.sent.filter((one) => one.conversationId === 'ch_a').map((one) => one.body);
  assert.deepEqual(toA(), []);
  t.voice.stop('ch_b');
  await tick();
  assert.deepEqual(toA(), ['Erste Zeile.'], 'nothing is read any more');
  await t.voice.utterance(view.id, 'f2');
  await tick();
  assert.deepEqual(toA(), ['Erste Zeile.', 'Zweite Zeile.']);
  t.voice.stopAll();
});

test('7.1.8: a chat that ends by its own line leaves the waiting lines of the other chat in their order, heard one at a time', async () => {
  const gates: Array<() => void> = [];
  const t = setup(['x'.repeat(32_001), 'Erste Zeile.', 'Zweite Zeile.']); // the first is too long to send: its chat ends
  const hold = () => { t.options.gate = new Promise<void>((resolve) => { gates.push(resolve); }); };
  hold();
  await t.voice.start('ch_b');
  const view = await t.voice.start('ch_a');
  const line = t.voice.utterance(view.id, 'f1');
  await tick();
  await t.voice.start('ch_b');
  await t.voice.utterance(view.id, 'f2');
  await t.voice.utterance(view.id, 'f3');
  hold();
  gates[0]!();
  await tick();
  assert.deepEqual(t.voice.sessions().map((chat) => chat.conversationId), ['ch_b']);
  assert.deepEqual(t.transcribed.map((params) => params.fileId), ['f1', 'f2'], 'the third waits for the second');
  gates[1]!();
  await line;
  await tick();
  assert.deepEqual(t.sent.map((one) => [one.conversationId, one.body]), [['ch_b', 'Erste Zeile.'], ['ch_b', 'Zweite Zeile.']]);
  t.voice.stopAll();
});

test('7.1.9: nothing was understood in one chat\'s words while another listens: the other is not asked to say it again', async () => {
  for (const lost of ['no words', 'not sent']) {
    const gate = Promise.withResolvers<void>();
    const t = setup([''], { gate: gate.promise });
    if (lost === 'not sent') { t.failTranscription(new Error('offline')); t.failSend(new Error('offline')); }
    await t.voice.start('ch_b');
    const view = await t.voice.start('ch_a');
    const line = t.voice.utterance(view.id, 'f1');
    await tick();
    await t.voice.start('ch_b'); // tapped: ch_b listens now
    gate.resolve();
    await line;
    await tick();
    assert.equal(t.mic()?.conversationId, 'ch_b');
    assert.equal(t.mic()?.hint, undefined, lost);
    t.voice.stopAll();
  }
});

// 2.1.333: a chat opened to the whole company carries a marker, and the PC takes no line without it. The voice names the one of the
// tap with every line, so words meant for a small chat never reach the company because it was opened meanwhile.
test('the audience at the tap goes with the call and with each line and each recording; a retry keeps it', async () => {
  const chat = { chatRef: 'ref_1', settings: { roomPublished: 'pub_1' } as { roomPublished?: string } };
  const t = setup(['Good morning', 'And again'], { chat });
  const view = await t.voice.start('ch_a', undefined, 'ref_1', 'pub_1');
  assert.deepEqual(t.starts, [{ conversationId: 'ch_a', chatRef: 'ref_1', roomPublished: 'pub_1' }]);
  await t.voice.utterance(view.id, 'f1');
  t.failTranscription(new Error('no speech model'));
  await t.voice.utterance(view.id, 'f2');
  t.failTranscription(undefined);
  chat.settings.roomPublished = 'pub_2'; // opened anew meanwhile: the PC refuses the older marker, the voice does not take over the new one
  await t.voice.utterance(view.id, 'f3');
  assert.equal(t.sent[1]!.attachments?.[0], 'f2', 'the second went as its recording');
  assert.deepEqual(t.addressed, [1, 2, 3].map(() => ({ chatRef: 'ref_1', roomPublished: 'pub_1' })));
});

test('a voice does not start, or go on in a chat already talking, for another audience than the one at the tap', async () => {
  const chat = { chatRef: 'ref_1', settings: { roomPublished: 'pub_1' } as { roomPublished?: string } };
  const t = setup([], { chat });
  await assert.rejects(t.voice.start('ch_a', undefined, 'ref_1'), /audience changed/, 'tapped before it was opened');
  await assert.rejects(t.voice.start('ch_a', undefined, 'ref_1', 'pub_0'), VoiceTargetChanged);
  assert.deepEqual(t.starts, []);
  assert.equal(t.voice.sessions().length, 0);
  const view = await t.voice.start('ch_a', undefined, 'ref_1', 'pub_1');
  assert.equal((await t.voice.start('ch_a', undefined, 'ref_1', 'pub_1')).id, view.id, 'the same chat goes on');
  await assert.rejects(t.voice.start('ch_a', undefined, 'ref_1', 'pub_2'), /audience changed/);
  await assert.rejects(t.voice.start('ch_a', undefined, 'ref_1'), VoiceTargetChanged);
  assert.equal(t.starts.length, 1);
  assert.equal(t.voice.sessions().length, 1);
  assert.deepEqual(t.addressed, []);
});
