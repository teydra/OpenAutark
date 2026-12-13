// The page's voice conversation (ui/chat/composer/pwa-conversation.ts – one loop on the desktop window and the
// phone): the microphone opens first (inside the tap), the level detector cuts an utterance → it is uploaded →
// voice.transcribe (profile language) → messages.send marked spoken live → the reply is read aloud → listening
// again; nothing is taken while the reply is spoken and right after it (echo guard); the screen is kept on and
// everything is released when the page is hidden; a later chat joins the open microphone; stopping or tapping
// again while it starts leaves no hidden session. Replies are read with the reading voice and the profile
// language; "Start conversation" is offered where this connection may transcribe and send and the page can record.
// Owns: these assertions only. Never: a real microphone, recorder, speech engine or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { VoiceSessionEntry, VoiceSessionView } from '../../../src/shared/voice/conversation.ts';
import { CALL_LOST, spokenMeta } from '../../../src/shared/voice/conversation.ts';
import { LOST_TEXT } from '../../../src/ui/lib/rpc-error.ts';
import { ECHO_TAIL_MS } from '../../../src/ui/chat/composer/conversation-audio.ts';
import { browserSpeech } from '../../../src/ui/chat/composer/device-speech.ts';
import { PageConversation } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import type { PageConversationDeps } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { conversationAvailable } from '../../../src/ui/chat/composer/voice.ts';
import { joinCall } from '../../../src/ui/chat/call/call-start.ts';
import { callMuted, LISTEN_ONLY_LINE, setCallMuted, setListenOnly } from '../../../src/ui/chat/call/mute.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { realtimeChat } from '../../../src/ui/lib/shell-state.ts';
import { session } from '../../../src/ui/lib/session.ts';

const tick = async (rounds = 6) => { for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
// B-082: a voice (125 Hz and its harmonics: exactly 4 periods per 32 ms block at 16 kHz, so blocks join seamlessly)
const loud = Float32Array.from({ length: 512 }, (_, i) => { let v = 0; for (let h = 1; h <= 12; h++) v += Math.sin((2 * Math.PI * 125 * h * i) / 16_000) / h; return 0.15 * v; });
const silent = new Float32Array(512);
const uploads = (log: string[]) => log.filter((entry) => entry.startsWith('upload Utterance.wav ')).length;

function setup(options: { microphone?: string; uploadFails?: boolean; holdMic?: boolean; holdChat?: boolean; noChat?: boolean; language?: string; sendError?: string; micError?: string; missing?: boolean; joinError?: string; listenOnly?: (on: boolean) => void } = {}) {
  const log: string[] = [];
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const observers: Array<(message: Message) => void> = [];
  const opened: Array<() => void> = [];
  const views: Array<VoiceSessionView | null> = [];
  const chats: VoiceSessionEntry[][] = [];
  const errors: Array<string | undefined> = [];
  const speaking: Array<{ text: string; done: () => void }> = [];
  const hide: Array<() => void> = [];
  let feed: ((samples: Float32Array, rate: number) => void) | null = null;
  const heldMics: Array<() => void> = [];
  const live: Array<{ callId: string; conversationId: string; state: 'running'; holder: string }> = [];
  const heldChats: Array<() => void> = [];
  let clock = 1000;
  let seq = 0;
  let ids = 0;
  const deps: PageConversationDeps = {
    rpc: {
      call: (async (method: string, params?: Record<string, unknown>) => {
        calls.push({ method, params: params ?? {} });
        log.push(method);
        if (method === 'chats.get' && options.holdChat) await new Promise<void>((resolve) => { heldChats.push(resolve); });
        if (method === 'chats.get') { if (options.noChat) throw new Error('Chat not found.'); return { id: params?.id, title: `Chat ${String(params?.id)}` }; }
        if (method === 'voice.transcribe') return { text: 'Call Teydra tomorrow' };
        if (method === 'calls.start' && options.joinError) throw new Error(options.joinError);
        if (method === 'calls.start') return { callId: params?.callId ?? `call_${String(params?.conversationId)}`, holder: '/device:pc' };
        if (method === 'messages.send' && options.sendError) throw new Error(options.sendError);
        if (method === 'messages.send') return { id: `msg_${++seq}`, seq, conversationId: params?.conversationId, meta: {} };
        if (method === 'calls.live') return { calls: live };
        return { ok: true };
      }) as PageConversationDeps['rpc']['call'],
      on: ((_event: string, listener: (message: Message) => void) => { observers.push(listener); return () => {}; }) as PageConversationDeps['rpc']['on'],
      onOpen: (listener) => { opened.push(listener); return () => {}; },
    },
    holdTopic: (topic) => { log.push(`hold ${topic}`); return () => log.push(`release ${topic}`); },
    capture: {
      openMicrophone: async (onSamples) => {
        log.push('microphone');
        if (options.micError) throw new DOMException('Capture failed', options.micError);
        if (options.holdMic) await new Promise<void>((resolve) => { heldMics.push(resolve); });
        if (options.missing) return null;
        feed = onSamples;
        return { stream: {} as MediaStream, close: () => log.push('microphone closed') };
      },
      upload: async (blob, name) => {
        log.push(`upload ${name} ${blob.size}`);
        if (options.uploadFails) throw new Error('Upload failed: the connection dropped.');
        return { id: 'f'.repeat(64) };
      },
      now: () => clock,
    },
    speech: { speak: (text, done) => { speaking.push({ text, done }); }, cancel: () => log.push('speech cancelled'), warm: () => log.push('voice warmed') },
    wakeLock: async () => { log.push('wake lock'); return { release: () => log.push('wake lock released') }; },
    onHide: (listener) => { hide.push(listener); return () => log.push('hide listener removed'); },
    microphoneProblem: () => options.microphone,
    listenOnly: (on) => { log.push(`listen only ${on}`); options.listenOnly?.(on); },
    language: () => options.language,
    publish: (view, error, list) => { views.push(view ? { ...view } : null); chats.push(list); if (!view) errors.push(error); },
    after: () => () => {},
    newId: () => `id_${++ids}`,
  };
  const conversation = new PageConversation(deps);
  /** B-082: the microphone as it runs – 32 ms blocks at 16 kHz from the last time up to `at`. */
  const samples = (block: Float32Array, at: number) => { for (let t = clock + 32; t <= at; t += 32) { clock = t; feed?.(block, 16_000); } clock = at; };
  const reply = (conversationId: string, body: string) => {
    const message = { id: `reply_${++seq}`, conversationId, seq: seq + 100, authorId: 'ag_tom', authorKind: 'agent', kind: 'text', body, state: 'final', silent: false, meta: {} } as unknown as Message;
    for (const observe of observers) observe(message);
  };
  const sends = () => calls.filter((call) => call.method === 'messages.send').map((call) => call.params);
  const release = (held: Array<() => void>) => () => { for (const resolve of held.splice(0)) resolve(); };
  const reconnect = () => { for (const listener of opened) listener(); };
  return { conversation, rpc: deps.rpc, live, reconnect, log, calls, sends, views, chats, errors, speaking, hide, samples, reply, releaseMic: release(heldMics), releaseChat: release(heldChats), now: () => clock };
}

test('Join cannot reclaim the sound from a phone that took over while capture was pending', async () => {
  for (const missing of [true, false]) {
    const f = setup({ holdMic: true, missing });
    const call = { conversationId: 'ch_room', callId: 'call_running', holder: '/device:pc', state: 'running' as const };
    f.live.push(call);
    const unexpected = () => assert.fail('No engine switch on a device-speech join');
    const joining = joinCall(call.conversationId, call.callId, {
      call: f.rpc.call, prepare: () => null, discard: () => {},
      engine: unexpected, live: unexpected, realtime: unexpected, realtimeOn: unexpected,
      miss: unexpected, error: unexpected, move: unexpected, pause: unexpected,
      voice: async (chat, answerId, started) => {
        await assert.rejects(f.conversation.start(chat, answerId, started), { name: 'ConversationCancelled' });
        return false;
      },
    });
    await tick();
    assert.deepEqual(f.log, ['calls.start', 'microphone']);
    call.holder = '/device:phone';
    f.releaseMic();
    await joining;
    assert.deepEqual(f.calls.map(({ method }) => method), ['calls.start', 'chats.get', 'calls.live']);
    assert.equal(f.conversation.active, false);
    assert.ok(!f.log.includes('listen only true'));
    assert.ok(!f.views.some((view) => view?.status === 'listening'));
    assert.ok(f.log.includes('release chat:ch_room'));
    if (!missing) assert.ok(f.log.includes('microphone closed'));
  }
});

test('one utterance: microphone first, then record → upload → voice.transcribe (profile language) → messages.send marked spoken live', async () => {
  const f = setup({ language: 'de-DE' });
  const view = await f.conversation.start('ch_1');
  await tick();
  assert.deepEqual(view, { id: 'id_2', conversationId: 'ch_1', status: 'listening' });
  assert.deepEqual(f.log.slice(0, 4), ['microphone', 'wake lock', 'chats.get', 'hold chat:ch_1'], 'the microphone opens inside the tap, before any round trip');
  assert.equal(f.conversation.active, true);

  f.samples(loud, 1100);
  f.samples(loud, 1500);
  assert.equal(uploads(f.log), 0, 'a take runs');
  f.samples(silent, 2700); // more than 1.1 s of silence ends the utterance
  await tick();
  assert.equal(uploads(f.log), 1, 'the take as a WAV');
  assert.deepEqual(f.calls.find((call) => call.method === 'voice.transcribe')?.params, { fileId: 'f'.repeat(64), live: true, language: 'de-DE' }, 'heard live, with the hint the composer\'s dictation gives too');
  assert.deepEqual(f.sends(), [{ conversationId: 'ch_1', body: 'Call Teydra tomorrow', clientId: 'id_3', speech: { ...spokenMeta(true), call: 'call_ch_1' } }], 'a line of the call of the chat');
  assert.equal(f.chats.at(-1)?.[0]?.status, 'responding');

  f.samples(loud, 3000);
  f.samples(silent, 4500);
  await tick();
  assert.equal(f.calls.filter((call) => call.method === 'messages.send').length, 2, 'speech while the reply is awaited goes out at once');
  f.conversation.stop();
  assert.equal(f.calls.filter((call) => call.method === 'messages.stop').length, 0, 'ending never stops agent work (21.10. 17:09)');
  assert.deepEqual(f.calls.filter((call) => call.method === 'calls.end').map((call) => call.params), [{ callId: 'call_ch_1' }], 'ending ends the call');
});

test('the reply is read aloud; its sound and tail are not taken for the person (echo guard), then listening again', async () => {
  const f = setup();
  await f.conversation.start('ch_1');
  f.samples(loud, 1100);
  f.samples(silent, 2400);
  await tick();
  f.reply('ch_1', 'Sure, **tomorrow** at ten.');
  assert.deepEqual(f.speaking.map((entry) => entry.text), ['Sure, tomorrow at ten.']);
  assert.equal(f.views.at(-1)?.status, 'speaking');

  f.samples(loud, 3000);
  f.samples(loud, 3400);

  f.speaking[0].done();
  assert.equal(f.views.at(-1)?.status, 'listening');
  const doneAt = f.now();
  f.samples(loud, doneAt + ECHO_TAIL_MS - 100);
  f.samples(silent, doneAt + ECHO_TAIL_MS);
  f.samples(silent, doneAt + 2000);
  await tick();
  assert.equal(uploads(f.log), 1, 'neither the reply nor its tail is taken for the person');
  f.samples(loud, doneAt + 2600);
  f.samples(silent, doneAt + 3800);
  await tick();
  assert.equal(uploads(f.log), 2, 'after the tail the person is heard again');
  f.conversation.stop();
});

test('a second chat joins the open microphone and listens; ending one leaves the other talking', async () => {
  const f = setup();
  await f.conversation.start('ch_1');
  await f.conversation.start('ch_2');
  assert.equal(f.log.filter((entry) => entry === 'microphone').length, 1, 'one microphone for both');
  assert.deepEqual(f.chats.at(-1)?.map((chat) => [chat.conversationId, chat.listening]), [['ch_2', true], ['ch_1', false]]);
  await f.conversation.start('ch_1'); // focusing a talking chat
  assert.deepEqual(f.chats.at(-1)?.map((chat) => chat.conversationId), ['ch_1', 'ch_2']);
  f.conversation.stop('ch_1');
  assert.equal(f.conversation.active, true);
  assert.equal(f.views.at(-1)?.conversationId, 'ch_2');
  assert.ok(!f.log.includes('microphone closed'));
  f.conversation.stop('ch_2');
  assert.equal(f.conversation.active, false);
  assert.ok(f.log.includes('microphone closed'));
});

test('hiding the page ends the conversation and releases microphone, wake lock, topic and speech', async () => {
  const f = setup();
  await f.conversation.start('ch_1');
  await tick();
  assert.equal(f.hide.length, 1);
  f.hide[0]();
  assert.equal(f.conversation.active, false);
  assert.deepEqual(f.views.at(-1), null);
  assert.equal(f.errors.at(-1), undefined, 'a quiet end, no error');
  for (const entry of ['microphone closed', 'release chat:ch_1', 'wake lock released', 'hide listener removed', 'speech cancelled']) {
    assert.ok(f.log.includes(entry), `${entry}`);
  }
  f.samples(loud, 5000);
  f.samples(silent, 6500);
  await tick();
  assert.equal(uploads(f.log), 0, 'a closed capture records nothing');
});

test('it never starts what cannot work: no microphone API, a chat that does not exist', async () => {
  const http = setup({ microphone: 'Open the HTTPS address to talk: browsers allow the microphone only there.' });
  await assert.rejects(http.conversation.start('ch_1'), /Open the HTTPS address to talk/);
  assert.deepEqual(http.log, [], 'no microphone, no round trip');
  assert.equal(http.conversation.active, false);

  const gone = setup({ noChat: true });
  await assert.rejects(gone.conversation.start('ch_gone'), { message: 'Chat not found.' }, 'a real failure is reported, not taken for a cancel');
  assert.ok(gone.log.includes('microphone closed'), 'the microphone opened in the tap is closed again');
  assert.equal(gone.conversation.active, false);
});

test('a failed upload ends the conversation with its error; stopping while the microphone opens starts nothing', async () => {
  const failing = setup({ uploadFails: true });
  await failing.conversation.start('ch_1');
  failing.samples(loud, 1100);
  failing.samples(silent, 2400);
  await tick();
  assert.equal(failing.conversation.active, false);
  assert.equal(failing.errors.at(-1), 'Upload failed: the connection dropped.');
  assert.equal(failing.calls.filter((call) => call.method === 'voice.transcribe').length, 0);

  const early = setup({ holdMic: true });
  const started = early.conversation.start('ch_1');
  early.conversation.stop();
  early.releaseMic();
  await assert.rejects(started, { name: 'ConversationCancelled' }, 'ended by the person: no error to show');
  assert.ok(early.log.includes('microphone closed'));
  assert.equal(early.calls.length, 0, 'no chat was asked for');
});

// S9 finding 1.12.2026: the call ended at the PC with the dropped connection, the phone kept showing it.
test('the connection comes back and the call no longer runs: the conversation ends, releases the microphone and says to call again', async () => {
  const f = setup();
  await f.conversation.start('ch_1');
  await tick();
  f.reconnect();
  await tick();
  assert.equal(f.conversation.active, false);
  assert.equal(f.errors.at(-1), CALL_LOST);
  assert.ok(f.log.includes('microphone closed'));
});

test('a line that breaks with the connection ends the call in its own words, not in the connection error no toast shows', async () => {
  const f = setup({ sendError: LOST_TEXT });
  await f.conversation.start('ch_1');
  f.samples(loud, 1100);
  f.samples(silent, 2400);
  await tick();
  assert.equal(f.conversation.active, false);
  assert.equal(f.errors.at(-1), CALL_LOST);
});

test('ending while the chat is looked up starts nothing: no session, held topic or listening view is left behind', async () => {
  const f = setup({ holdChat: true });
  const started = f.conversation.start('ch_1');
  await tick();
  assert.deepEqual(f.log, ['microphone', 'wake lock', 'chats.get']);
  f.conversation.stop();
  f.releaseChat();
  await assert.rejects(started, { name: 'ConversationCancelled' });
  assert.equal(f.conversation.active, false);
  assert.ok(f.log.includes('microphone closed'));
  assert.equal(f.log.filter((entry) => entry.startsWith('hold ')).length, f.log.filter((entry) => entry.startsWith('release ')).length, 'no chat topic stays held');
  assert.ok(!f.views.some((entry) => entry?.status === 'listening'), 'nothing shows as listening');
});

test('a second tap while the microphone opens joins the first: one microphone, one session', async () => {
  const f = setup({ holdMic: true, holdChat: true });
  const first = f.conversation.start('ch_1');
  const second = f.conversation.start('ch_1');
  f.releaseMic();
  await tick();
  f.releaseChat();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.id, b.id);
  assert.equal(f.conversation.active, true);
  assert.equal(f.log.filter((entry) => entry === 'microphone').length, 1);
  assert.equal(f.log.filter((entry) => entry === 'hold chat:ch_1').length, 1, 'one session holds the topic');
  f.samples(loud, 1100);
  f.samples(silent, 2400);
  await tick();
  assert.equal(uploads(f.log), 1, 'the microphone hears the person');
  f.conversation.stop();
  assert.ok(f.log.includes('release chat:ch_1'));
});

test('replies are read with the reading voice and the profile language, one line at a time on the device', () => {
  const spoken: Array<{ text: string; lang: string; voice: unknown; onend?: () => void; onerror?: (event: { error: string }) => void }> = [];
  let cancels = 0;
  const anna = { name: 'Anna', lang: 'de-DE' };
  Object.assign(globalThis, {
    speechSynthesis: { speak: (utterance: (typeof spoken)[number]) => spoken.push(utterance), cancel: () => { cancels += 1; }, getVoices: () => [{ name: 'Tom', lang: 'en-US' }, anna] },
    SpeechSynthesisUtterance: class { text: string; lang = ''; voice: unknown = null; constructor(text: string) { this.text = text; } },
  });
  try {
    let done = 0;
    browserSpeech(() => ({ voice: { ttsVoice: 'Anna' }, language: 'de' })).speak('Ask Teydra about it.', () => { done += 1; });
    assert.equal(spoken[0].text, 'Ask Teydra about it.');
    assert.equal(spoken[0].voice, anna);
    assert.equal(spoken[0].lang, 'de-DE');
    // Another reader of this page (another chat) waits for its turn: nothing is cut.
    browserSpeech(() => ({ voice: { ttsVoice: 'Missing' }, language: 'en-GB' })).speak('Hello', () => { done += 1; });
    assert.equal(spoken.length, 1, 'one line at a time on this device');
    spoken[0].onerror?.({ error: 'interrupted' }); // cut by the system, not by its reader
    assert.equal(done, 1, 'a line cut by someone else counts as finished: its reader goes on');
    spoken[0].onend?.();
    assert.equal(done, 1, 'its late end finishes nothing else');
    assert.equal(spoken[1].voice, null, 'a voice this device lacks: the default voice');
    assert.equal(spoken[1].lang, 'en-GB');
    spoken[1].onerror?.({ error: 'synthesis-failed' });
    assert.equal(done, 2, 'a failed reading never leaves the conversation speaking');
    assert.equal(cancels, 0, 'no reader cancels another one');
  } finally {
    delete (globalThis as Record<string, unknown>).speechSynthesis;
    delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
  }
});

test('"Start conversation": only with the methods this connection may call and a page that can record', () => {
  const allowed = ['chats.get', 'voice.transcribe', 'messages.send', 'files.upload'] as SessionInfo['allowedMethods'];
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  session.value = { kind: 'device', capabilities: ['todo', 'chat'], secure: true, allowedMethods: allowed };
  try {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    assert.equal(conversationAvailable(), false, 'no microphone API on this page');
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => undefined } }, configurable: true });
    Object.assign(globalThis, { AudioContext: class {} });
    assert.equal(conversationAvailable(), true, 'the call cell offers it');
    session.value = { kind: 'device', capabilities: ['todo'], secure: true, allowedMethods: ['files.upload'] as SessionInfo['allowedMethods'] };
    assert.equal(conversationAvailable(), false, 'a link that may not transcribe or send');
  } finally {
    session.value = null;
    delete (globalThis as Record<string, unknown>).AudioContext;
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
  }
});

// Free voice (08.12.2026): the voice's model loads when the call starts, not with the first sentence of the first answer.
test('starting a conversation warms the voice once; a second chat on the open microphone does not', async () => {
  const t = setup();
  await t.conversation.start('ch_a');
  await t.conversation.start('ch_b');
  assert.equal(t.log.filter((entry) => entry === 'voice warmed').length, 1);
});

test('3.4.59: a computer with no microphone still joins the call, listening only', async () => {
  const f = setup({ missing: true });
  await f.conversation.start('ch_room', 'call_running');
  await tick();
  assert.equal(f.conversation.active, true);
  assert.deepEqual(f.calls.find((call) => call.method === 'calls.start')?.params, { conversationId: 'ch_room', callId: 'call_running' }, 'it is in the call');
  assert.ok(f.log.includes('listen only true'), 'and says it only listens');
  f.reply('ch_room', 'Good morning.');
  assert.deepEqual(f.speaking.map((entry) => entry.text), ['Good morning.'], 'it hears the call');
  f.conversation.stop();
  assert.equal(f.conversation.active, false);
  assert.ok(f.log.includes('listen only false'));
});

for (const chat of ['ch_room', 'ch_direct']) {
  test(`${chat}: permission, busy devices and capture setup failures do not join`, async () => {
    for (const name of ['NotAllowedError', 'NotReadableError', 'AbortError', 'NotFoundError', 'Error']) {
      const f = setup({ micError: name });
      await assert.rejects(f.conversation.start(chat, 'call_running'), { name, message: 'Capture failed' });
      assert.equal(f.conversation.active, false);
      assert.ok(!f.log.includes('listen only true'));
      assert.ok(!f.log.includes('calls.start'));
    }
  });

  test(`${chat}: failed join, listen-only retry, and a later working microphone share no stale mute`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const options = { missing: true, holdChat: true, joinError: 'Call ended', listenOnly: setListenOnly };
    const f = setup(options);
    t.after(() => { f.conversation.stopAll(); t.mock.timers.runAll(); });
    const joining = f.conversation.start(chat, 'call_gone');
    await tick();
    assert.equal(f.views.at(-1)?.status, 'starting');
    setCallMuted(true);
    options.holdChat = false;
    f.releaseChat();
    await assert.rejects(joining, /Call ended/);
    assert.equal(f.conversation.active, false);
    assert.equal(callMuted.value, false);
    assert.ok(!toasts.value.some((toast) => toast.title === LISTEN_ONLY_LINE));

    options.joinError = '';
    await f.conversation.start(chat, 'call_running');
    assert.equal(f.conversation.microphone, null);
    assert.equal(callMuted.value, true);
    setCallMuted(false);
    assert.equal(callMuted.value, true);
    f.conversation.stop();
    assert.equal(callMuted.value, false);

    options.missing = false;
    await f.conversation.start(chat, 'call_next');
    assert.ok(f.conversation.microphone);
    assert.equal(callMuted.value, false);
    setCallMuted(true);
    setCallMuted(false);
    f.samples(loud, 1600);
    f.samples(silent, 3000);
    await tick();
    assert.equal(uploads(f.log), 1);
  });

  test(`${chat}: a refused start without an ID never announces listen-only or keeps the chat open`, async () => {
    const f = setup({ missing: true, joinError: 'Call refused' });
    await assert.rejects(f.conversation.start(chat), /Call refused/);
    assert.equal(f.conversation.active, false);
    assert.deepEqual(f.conversation.chats(), []);
    assert.ok(!f.log.includes('listen only true'));
    assert.ok(!f.views.some((view) => view?.status === 'listening'));
    assert.ok(f.log.includes(`release chat:${chat}`));
    assert.ok(f.log.includes('wake lock released'));
    assert.ok(!f.log.includes('calls.end'));
  });
}

test('a failed second join leaves the active call muted until its own teardown', async (t) => {
  const options = { joinError: '', listenOnly: setListenOnly };
  const f = setup(options);
  t.after(() => { f.conversation.stopAll(); setCallMuted(false); });
  await f.conversation.start('ch_direct', 'call_running');
  setCallMuted(true);
  options.joinError = 'Call ended';
  await assert.rejects(f.conversation.start('ch_room', 'call_gone'), /Call ended/);
  assert.deepEqual(f.conversation.chats().map((entry) => entry.conversationId), ['ch_direct']);
  assert.equal(callMuted.peek(), true);
  assert.ok(!f.log.includes('microphone closed'));
  f.conversation.stop();
  assert.equal(callMuted.peek(), false);
});

test('a failed page join preserves mute on a running realtime call', async (t) => {
  const f = setup({ missing: true, joinError: 'Call refused', listenOnly: setListenOnly });
  t.after(() => { realtimeChat.value = null; f.conversation.stopAll(); setCallMuted(false); });
  realtimeChat.value = 'ch_direct';
  setCallMuted(true);
  await assert.rejects(f.conversation.start('ch_room'), /Call refused/);
  assert.equal(callMuted.peek(), true);
});
