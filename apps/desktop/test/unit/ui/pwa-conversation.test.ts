// The page's voice conversation (ui/chat/composer/pwa-conversation.ts – one loop on the desktop window and the
// phone): the microphone opens first (inside the tap), the level detector cuts an utterance → it is uploaded →
// voice.transcribe (the device language) → messages.send marked spoken live → the reply is read aloud → listening
// again; nothing is taken while the reply is spoken and right after it (echo guard); the screen is kept on and
// everything is released when the page is hidden; a later chat joins the open microphone; stopping or tapping
// again while it starts leaves no hidden session. Replies are read with the reading voice and the profile
// language; "Start conversation" is offered where this connection may transcribe and send and the page can record.
// Owns: these assertions only. Never: a real microphone, recorder, speech engine or runtime.

import { test, type TestContext } from 'node:test';
import { endSharing, keepSharing, shareHere, speechTicket } from '../../../src/ui/chat/call/room-speech.ts';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { VoiceSessionEntry, VoiceSessionView } from '../../../src/shared/voice/conversation.ts';
import { CALL_LOST, REPEAT_HINT, spokenMeta } from '../../../src/shared/voice/conversation.ts';
import { connectionFailure, LOST_TEXT } from '../../../src/ui/lib/rpc-error.ts';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { leaveLost } from '../../../src/ui/chat/call/realtime-call.ts';
import { START_ASK_MS } from '../../../src/ui/chat/call/start-turn.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { ECHO_TAIL_MS } from '../../../src/ui/chat/composer/conversation-audio.ts';
import { browserSpeech } from '../../../src/ui/chat/composer/device-speech.ts';
import { PageConversation } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import type { PageConversationDeps } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { conversationAvailable } from '../../../src/ui/chat/composer/voice.ts';
import { loadSession, resetSessionLink, session } from '../../../src/ui/lib/session.ts';
import { chatTarget } from '../../../src/ui/lib/chat-target.ts';
import { conversations } from '../../../src/ui/lib/store.ts';

const tick = async (rounds = 6) => { for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
// B-082: a voice (125 Hz and its harmonics: exactly 4 periods per 32 ms block at 16 kHz, so blocks join seamlessly)
const loud = Float32Array.from({ length: 512 }, (_, i) => { let v = 0; for (let h = 1; h <= 12; h++) v += Math.sin((2 * Math.PI * 125 * h * i) / 16_000) / h; return 0.15 * v; });
const silent = new Float32Array(512);
/** The calls this page left, each with whether nobody hung up. */
const ends = (f: ReturnType<typeof setup>) => f.calls.filter((call) => call.method === 'calls.end').map(({ params }) => [params.callId, params.dropped]);
const uploads = (log: string[]) => log.filter((entry) => entry.startsWith('upload Utterance.wav ')).length;

function setup(options: { guestReading?: PageConversationDeps['guestReading']; bound?: boolean; serverRef?: string; unheard?: boolean; microphone?: string; uploadFails?: boolean; holdMic?: boolean; holdChat?: boolean; holdStart?: boolean; lineCall?: boolean | Promise<void>; shown?: PageConversationDeps['shown']; noChat?: boolean; language?: string; sendError?: string; timers?: boolean; lost?: string[]; named?: boolean; live?: string[]; words?: string[]; holder?: boolean } = {}) {
  const targets: Array<Parameters<PageConversationDeps['capture']['upload']>[2]> = [];
  const log: string[] = [];
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const observers: Array<(message: Message) => void> = [];
  const lists: Array<(message: Message) => void> = []; // who hears calls.live
  const opened: Array<() => void> = [];
  const views: Array<VoiceSessionView | null> = [];
  const chats: VoiceSessionEntry[][] = [];
  const errors: Array<string | undefined> = [];
  const speaking: Array<{ text: string; done: (interrupted?: boolean) => void; starting?: () => void }> = [];
  const hide: Array<() => void> = [];
  let feed: ((samples: Float32Array, rate: number) => void) | null = null;
  const heldMics: Array<() => void> = [];
  const heldChats: Array<() => void> = [];
  const heldStarts: Array<() => void> = [];
  let clock = 1000;
  let seq = 0;
  /** The link breaks under the next call that `lost` names: it rejects as lib/rpc.ts rejects it. */
  const breaks = (method: string) => {
    const at = options.lost?.indexOf(method) ?? -1;
    if (at < 0) return;
    options.lost!.splice(at, 1);
    if (options.bound) resetSessionLink();
    rpc.status.value = 'closed';
    throw new Error(LOST_TEXT);
  };
  let ids = 0;
  const deps: PageConversationDeps = {
    target: options.bound ? chatTarget : undefined,
    shown: options.shown,
    rpc: {
      call: (async (method: string, params?: Record<string, unknown>) => {
        calls.push({ method, params: params ?? {} });
        log.push(method);
        breaks(method);
        if (method === 'chats.get' && options.holdChat) await new Promise<void>((resolve) => { heldChats.push(resolve); });
        if (method === 'chats.get') { if (options.noChat) throw new Error('Chat not found.'); return { id: params?.id, chatRef: options.serverRef ?? 'original', title: `Chat ${String(params?.id)}` }; }
        if (method === 'voice.transcribe' && options.unheard) throw new Error('Try audio.');
        if (method === 'voice.transcribe') return { by: 'plan', text: options.words?.shift() ?? (options.named ? `take ${String(params?.fileId)}` : 'Call Teydra tomorrow') };
        if (method === 'calls.start' && (options.holdStart || options.lost?.includes('late answer'))) {
          await new Promise<void>((resolve) => { heldStarts.push(resolve); });
          breaks('late answer');
        }
        if (method === 'calls.start') return { callId: `call_${String(params?.conversationId)}`, ...(options.holder ? { holder: 'device:here' } : {}) };
        if (method === 'messages.send' && options.lineCall) await options.lineCall;
        if (method === 'messages.send' && options.sendError) throw new Error(options.sendError);
        if (method === 'messages.send') return { id: `msg_${++seq}`, seq, conversationId: params?.conversationId, meta: options.lineCall ? { call: { id: `call_${String(params?.conversationId)}` } } : {} };
        if (method === 'calls.live') return { calls: (options.live ?? []).map((id) => ({ callId: `call_${id}`, conversationId: id, state: 'running' })) };
        return { ok: true };
      }) as PageConversationDeps['rpc']['call'],
      on: ((event: string, listener: (message: Message) => void) => { (event === 'calls.live' ? lists : observers).push(listener); return () => {}; }) as PageConversationDeps['rpc']['on'],
      onOpen: (listener) => { opened.push(listener); return () => {}; },
    },
    holdTopic: (topic) => { log.push(`hold ${topic}`); return () => log.push(`release ${topic}`); },
    capture: {
      openMicrophone: async (onSamples) => {
        log.push('microphone');
        if (options.holdMic) await new Promise<void>((resolve) => { heldMics.push(resolve); });
        feed = onSamples;
        return { stream: {} as MediaStream, close: () => log.push('microphone closed') };
      },
      upload: async (blob, name, target) => {
        targets.push(target);
        target?.beforeCall?.();
        log.push(`upload ${name} ${blob.size}`);
        breaks('upload');
        if (options.uploadFails) throw new Error('Upload failed: the connection dropped.');
        return { id: options.named ? String(blob.size) : 'f'.repeat(64) }; // named: every take can be told from the others
      },
      now: () => clock,
    },
    guestReading: options.guestReading,
    speech: { speak: (text, done, starting) => { speaking.push({ text, done, starting }); }, cancel: () => log.push('speech cancelled') },
    wakeLock: async () => { log.push('wake lock'); return { release: () => log.push('wake lock released') }; },
    onHide: (listener) => { hide.push(listener); return () => log.push('hide listener removed'); },
    microphoneProblem: () => options.microphone,
    language: () => options.language,
    publish: (view, error, list) => { views.push(view ? { ...view } : null); chats.push(list); if (!view) errors.push(error); },
    after: (ms, fn) => { if (!options.timers) return () => {}; const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
    newId: () => `id_${++ids}`,
  };
  const conversation = new PageConversation(deps);
  /** B-082: the microphone as it runs – 32 ms blocks at 16 kHz from the last time up to `at`. */
  const samples = (block: Float32Array, at: number) => { for (let t = clock + 32; t <= at; t += 32) { clock = t; feed?.(block, 16_000); } clock = at; };
  const reply = (conversationId: string, body: string) => {
    const message = { id: `reply_${++seq}`, conversationId, seq: seq + 100, authorId: 'ag_tom', authorKind: 'agent', kind: 'text', body, state: 'final', silent: false, meta: {} } as unknown as Message;
    for (const observe of observers) observe(message);
  };
  /** A line somebody else says in the call; this device reads none of them, unless `more` makes it one of its own call. */
  const line = (conversationId: string, by: 'agent' | 'guest', body: string, more: Partial<Message> = {}) => {
    const who = by === 'agent' ? { authorId: 'ag_tom', authorKind: 'agent', meta: {} } : { authorId: 'per_guest', authorKind: 'human', meta: { call: { id: `call_${conversationId}` } } };
    const message = { id: `line_${++seq}`, conversationId, seq: seq + 100, kind: 'text', body, state: 'final', silent: false, ...who, ...more } as unknown as Message;
    for (const observe of observers) observe(message);
  };
  const sends = () => calls.filter((call) => call.method === 'messages.send').map((call) => call.params);
  const release = (held: Array<() => void>) => () => { for (const resolve of held.splice(0)) resolve(); };
  const reconnect = () => { for (const listener of opened) listener(); };
  const list = (...callIds: string[]) => { for (const listener of lists) listener({ calls: callIds.map((callId) => ({ callId })) } as unknown as Message); };
  return { conversation, targets, reconnect, list, log, calls, sends, views, chats, errors, speaking, hide, samples, reply, line, releaseMic: release(heldMics), releaseChat: release(heldChats), releaseStart: release(heldStarts), now: () => clock };
}

// A socket may open on a PC with different chat numbers before session.info or any list update.
const row = (chatRef: string, id = 'ch_1') => ({ id, chatRef } as ConversationSummary);
const confirm = () => loadSession(async () => ({ kind: 'owner', allowedMethods: [], chatRefs: true } as unknown as SessionInfo));
async function live(t: TestContext): Promise<void> {
  const before = { chats: conversations.peek(), status: rpc.status.peek(), info: session.peek() };
  t.after(() => {
    resetSessionLink();
    conversations.value = before.chats;
    rpc.status.value = before.status;
    session.value = before.info;
  });
  conversations.value = [row('original')];
  rpc.status.value = 'open';
  await confirm();
}

test('device playback starts the guest line once, and only its own end or interruption finishes it', async (t) => {
  await live(t);
  const events: unknown[] = [];
  const f = setup({ bound: true, guestReading: (line) => { events.push(line); return (cut) => events.push(cut); } });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_1');
  const meta = { call: { id: 'call_ch_1', participant: 'agent:ag_tom', name: 'Private' } };
  const reply = (id: string) => f.line('ch_1', 'agent', '**Yes**.', { id, meta });
  reply('one');
  reply('two');
  assert.deepEqual(events, [], 'still in the device queue');
  f.speaking[0].starting!();
  f.speaking[0].starting!();
  const first = { conversationId: 'ch_1', callId: 'call_ch_1', row: 'one', text: 'Yes.' };
  assert.deepEqual(events, [first]);
  f.speaking[0].done();
  f.speaking[1].starting!();
  f.speaking[0].done(true);
  f.speaking[0].starting!();
  assert.deepEqual(events, [first, false, { ...first, row: 'two' }]);
  f.speaking[1].done(true);
  reply('three');
  f.speaking[2].starting!();
  f.conversation.stopAll();
  f.speaking[2].done();
  assert.deepEqual(events.slice(3), [true, { ...first, row: 'three' }, true]);
});

test('a chat number reused while native speech waits is not authority to address guests', async (t) => {
  await live(t);
  const f = setup({ bound: true, guestReading: () => assert.fail('wrong audience') });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_1');
  f.line('ch_1', 'agent', 'Hello', { meta: { call: { id: 'call_ch_1', participant: 'agent:ag_tom', name: 'Tom' } } });
  conversations.value = [row('other')];
  f.speaking[0].starting!();
  f.speaking[0].done();
});

test('live voice captures before opening the microphone and verifies the PC even without a list update', async (t) => {
  await live(t);
  const f = setup({ bound: true, holdMic: true });
  const start = f.conversation.start('ch_1');
  conversations.value = [row('other'), row('original', 'ch_2')];
  f.releaseMic();
  await assert.rejects(start, /reconnect/);
  assert.deepEqual(f.calls, []);
  assert.equal(f.conversation.active, false);
  conversations.value = [row('original')];
  const stale = setup({ bound: true, serverRef: 'other' });
  await assert.rejects(stale.conversation.start('ch_1'), /reconnect/);
  assert.deepEqual(stale.calls.map((call) => call.method), ['chats.get']);
});

test('retry waits for the handshake and keeps the original chat and client id, also for the audio fallback', async (t) => {
  await live(t);
  for (const unheard of [false, true]) {
    const f = setup({ bound: true, unheard, lost: ['messages.send'] });
    t.after(() => f.conversation.stopAll());
    await f.conversation.start('ch_1');
    assert.equal(f.conversation.chats()[0].chatRef, 'original');
    assert.equal(f.calls.find((c) => c.method === 'calls.start')?.params.chatRef, 'original');
    assert.equal(f.conversation.add('ch_1', 'A pin', 'other'), false);
    f.conversation.stop('ch_1', 'other');
    assert.equal(f.conversation.active, true);
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    assert.deepEqual(f.targets.map((target) => [target?.conversationId, target?.chatRef]), [['ch_1', 'original']]);
    rpc.status.value = 'open';
    await tick();
    assert.equal(f.sends().length, 1, 'socket open is not a handshake');
    await confirm();
    await tick();
    assert.deepEqual(f.sends().map((p) => [p.conversationId, p.chatRef, !!p.attachments]), Array(2).fill(['ch_1', 'original', unheard]));
    assert.equal(new Set(f.sends().map((p) => p.clientId)).size, 1);
    f.conversation.stopAll();
  }
});

test('a different chat at the old number blocks upload, call and message retries', async (t) => {
  await live(t);
  for (const lost of ['calls.start', 'upload', 'messages.send']) {
    conversations.value = [row('original')];
    const f = setup({ bound: true, lost: [lost] });
    t.after(() => f.conversation.stopAll());
    const opened = f.conversation.start('ch_1');
    const done = lost === 'calls.start' ? assert.rejects(opened, /reconnect/) : opened;
    if (lost !== 'calls.start') {
      await opened;
      f.samples(loud, 1100);
      f.samples(silent, 2400);
    }
    await tick();
    assert.equal(rpc.status.peek(), 'closed');
    conversations.value = [row('other'), row('original', 'ch_2')];
    rpc.status.value = 'open';
    await confirm();
    await done;
    await tick();
    assert.equal(f.log.filter((line) => line.startsWith(lost)).length, 1, lost);
    assert.equal(f.sends().length, lost === 'messages.send' ? 1 : 0);
    assert.equal(f.conversation.active, false);
    const upload = f.targets[0];
    if (upload) assert.throws(() => upload.beforeCall(), /reconnect/);
  }
});

test('a different author on the new link cannot retry a pin in the same chat', async (t) => {
  await live(t);
  const f = setup({ bound: true, lost: ['messages.send'] });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_1');
  assert.equal(f.conversation.add('ch_1', 'A pin', 'original'), true);
  await tick();
  assert.equal(rpc.status.peek(), 'closed');
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'person', person: { id: 'guest' }, allowedMethods: [], chatRefs: true } as unknown as SessionInfo));
  await tick();
  assert.equal(f.sends().length, 1);
  assert.equal(f.conversation.active, false);
});

test('a late hang-up without a call id checks the number on the answering PC', async (t) => {
  await live(t);
  const left: unknown[] = [];
  let serverRef = 'other';
  const ask = (async (method: string, params?: { callId?: string }) => {
    if (method === 'calls.live') return { calls: [{ conversationId: 'ch_1', callId: 'call_here', state: 'running' }] };
    if (method === 'chats.get') return row(serverRef);
    if (method === 'calls.end') left.push(params?.callId);
  }) as unknown as typeof rpc.call;
  await leaveLost(ask, 'ch_1', undefined, true, 'original');
  assert.deepEqual(left, [], 'a cached summary is not enough');
  serverRef = 'original';
  await leaveLost(ask, 'ch_1', undefined, true, 'original');
  assert.deepEqual(left, ['call_here']);
});

test('one utterance: microphone first, then record → upload → voice.transcribe (the device language) → messages.send marked spoken live', async () => {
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
  const { stay } = (f.sends()[0] as { speech: { stay?: string } }).speech;
  assert.ok(stay, 'it says the stay in the call (ui/chat/call/stay.ts)');
  assert.deepEqual(f.sends(), [{ conversationId: 'ch_1', body: 'Call Teydra tomorrow', clientId: 'id_3', speech: { ...spokenMeta(true), call: 'call_ch_1', stay } }], 'a line of the call of the chat');
  assert.equal(f.chats.at(-1)?.[0]?.status, 'responding');

  f.samples(loud, 3000);
  f.samples(silent, 4500);
  await tick();
  assert.equal(f.calls.filter((call) => call.method === 'messages.send').length, 2, 'speech while the reply is awaited goes out at once');
  f.conversation.stop();
  assert.equal(f.calls.filter((call) => call.method === 'messages.stop').length, 0, 'ending never stops agent work (21.10. 17:09)');
  assert.deepEqual(f.calls.filter((call) => call.method === 'calls.end').map((call) => call.params), [{ callId: 'call_ch_1', stay }], 'ending ends the call');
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

test('7.1.6: the PC is gone while nobody speaks: after the grace the conversation ends, the microphone closes and it says why; a short break changes nothing', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const f = setup();
  await f.conversation.start('ch_1');
  await f.conversation.start('ch_2');
  rpc.status.value = 'closed';
  t.mock.timers.tick(DROP_GRACE_MS - 1);
  rpc.status.value = 'open';
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(f.conversation.active, true, 'back in time');
  rpc.status.value = 'closed';
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(f.conversation.active, false, 'every chat that talked');
  assert.ok(f.log.includes('microphone closed'));
  assert.equal(f.errors.at(-1), CALL_LOST);
});

test('7.1.6: the PC died and the page is on another PC, whose list loses the call later: the conversation ends, the microphone closes and it says why', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = setup({ timers: true });
  await f.conversation.start('ch_1');
  f.list('call_ch_1');
  f.list();
  t.mock.timers.tick(DROP_GRACE_MS - 1);
  assert.equal(f.conversation.active, true);
  t.mock.timers.tick(1);
  await tick();
  assert.equal(f.conversation.active, false);
  assert.ok(f.log.includes('microphone closed'));
  assert.equal(f.errors.at(-1), CALL_LOST);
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

test('7.1.6: a line said into a short break goes out once the link is back, in the same call: its take, what was said, the line itself', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  for (const lost of ['upload', 'voice.transcribe', 'messages.send']) {
    rpc.status.value = 'open';
    const f = setup({ lost: [lost] });
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    const tries = () => f.log.filter((entry) => entry.startsWith(lost)).length;
    assert.equal(f.conversation.active, true, `${lost}: a short break ends no call`);
    assert.equal(tries(), 1, `${lost}: nothing goes out while the link is down`);
    rpc.status.value = 'open';
    await tick();
    assert.equal(f.conversation.active, true, lost);
    assert.equal(tries(), 2, `${lost}: once more`);
    assert.equal(f.sends().at(-1)?.body, 'Call Teydra tomorrow', lost);
    assert.equal(new Set(f.sends().map((line) => line.clientId)).size, 1, 'one line for the PC, however often it hears it');
    assert.equal(f.sends().some((line) => line.attachments !== undefined), false, 'as words, not as a recording');
    f.conversation.stopAll();
  }
});

test('7.1.6: a call that ended during the break says nothing late, also beside another chat that still talks', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  for (const lost of ['upload', 'messages.send']) {
    rpc.status.value = 'open';
    const f = setup({ lost: [lost] });
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    if (lost === 'messages.send') await f.conversation.start('ch_2'); // the microphone stays open
    f.conversation.stop('ch_1');
    const before = f.log.filter((entry) => entry.startsWith(lost)).length;
    rpc.status.value = 'open';
    await tick();
    assert.equal(f.log.filter((entry) => entry.startsWith(lost)).length, before, lost);
    f.conversation.stopAll();
  }
});

test('7.1.6: words said into a break stay with the chat they were said to, whatever is tapped meanwhile: another chat never gets them', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  for (const { tapped, heardBy } of [
    { tapped: 'ch_1 is hung up', heardBy: [] },
    { tapped: 'ch_1 is hung up and called again', heardBy: [] },
    { tapped: 'ch_2 listens now', heardBy: ['ch_1'] },
  ]) {
    rpc.status.value = 'open';
    const f = setup({ lost: ['upload'] });
    await f.conversation.start('ch_2');
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    if (tapped.startsWith('ch_1')) f.conversation.stop('ch_1'); else await f.conversation.start('ch_2');
    if (tapped.endsWith('again')) await f.conversation.start('ch_1');
    rpc.status.value = 'open';
    await tick();
    assert.deepEqual(f.sends().map((line) => line.conversationId), heardBy, tapped);
    if (tapped.endsWith('again')) await f.conversation.start('ch_2');
    const next = f.now();
    f.samples(loud, next + 100);
    f.samples(silent, next + 1500);
    await tick();
    assert.deepEqual(f.sends().map((line) => line.conversationId), [...heardBy, 'ch_2'], `${tapped}: the other chat talks on`);
    f.conversation.stopAll();
  }
});

test('7.1.6: a line that never went out asks to say it again – not once its call was hung up: the other chat asks for nothing', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  for (const hungUp of [false, true]) {
    rpc.status.value = 'open';
    const f = setup({ lost: ['voice.transcribe', 'voice.transcribe', 'voice.transcribe', 'messages.send', 'messages.send', 'messages.send'] });
    await f.conversation.start('ch_2');
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    for (let back = 0; back < 2; back++) { rpc.status.value = 'open'; await tick(); }
    assert.equal(f.sends().length, 1, 'not heard here: it goes as its recording, and the link breaks under that too');
    if (hungUp) f.conversation.stop('ch_1');
    for (let back = 0; back < 3; back++) { rpc.status.value = 'open'; await tick(); }
    assert.deepEqual([f.views.at(-1)?.conversationId, f.views.at(-1)?.hint], hungUp ? ['ch_2', undefined] : ['ch_1', REPEAT_HINT]);
    if (hungUp) { // a pin brings the next view, and with it a hint that was only noted
      const before = f.views.length;
      assert.equal(f.conversation.add('ch_2', 'A pin'), true);
      await tick();
      assert.ok(f.views.length > before);
      assert.deepEqual(f.views.slice(before).map((view) => view?.hint).filter(Boolean), []);
    }
    f.conversation.stopAll();
  }
});

test('7.1.6: two takes said into one break keep their order and arrive once; a line whose link breaks every time goes out three times at most', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  rpc.status.value = 'open';
  const two = setup({ lost: ['upload', 'upload'], named: true });
  await two.conversation.start('ch_1');
  two.samples(loud, 1500);
  two.samples(silent, 2900);
  two.samples(loud, 3700);
  two.samples(silent, 5200);
  await tick();
  const takes = two.log.filter((entry) => entry.startsWith('upload ')).map((entry) => entry.split(' ').at(-1));
  assert.equal(new Set(takes).size, 2, 'two takes, each tried once');
  rpc.status.value = 'open';
  await tick(20);
  assert.deepEqual(two.sends().map((line) => line.body), takes.map((take) => `take ${take}`));
  two.conversation.stopAll();

  const broken = setup({ lost: ['messages.send', 'messages.send', 'messages.send'] });
  await broken.conversation.start('ch_1');
  broken.samples(loud, 1100);
  broken.samples(silent, 2400);
  await tick();
  for (let back = 0; back < 4; back++) { rpc.status.value = 'open'; await tick(); }
  assert.equal(broken.sends().length, 3);
  assert.equal(new Set(broken.sends().map((line) => line.clientId)).size, 1, 'one line for the PC');
  broken.conversation.stopAll();
});

test('7.1.6: a line said into a link that stays away does not hold the call: after the grace it ends, and the line goes nowhere when the PC is back', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const lost of ['upload', 'voice.transcribe', 'messages.send']) {
    rpc.status.value = 'open';
    const f = setup({ lost: [lost] });
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    await tick();
    assert.equal(rpc.status.value, 'closed', `${lost}: it broke under the line`);
    t.mock.timers.tick(DROP_GRACE_MS);
    assert.equal(f.conversation.active, false, lost);
    assert.ok(f.log.includes('microphone closed'), lost);
    assert.equal(f.errors.at(-1), CALL_LOST, lost);
    rpc.status.value = 'open';
    await tick();
    assert.equal(f.log.filter((entry) => entry.startsWith(lost)).length, 1, `${lost}: nothing late`);
  }
});

test('a line the connection loses again and again ends the call in its own words, not in the connection error no toast shows', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  rpc.status.value = 'open';
  const f = setup({ sendError: LOST_TEXT });
  await f.conversation.start('ch_1');
  f.samples(loud, 1100);
  f.samples(silent, 2400);
  await tick();
  assert.equal(f.sends().length, 3, 'twice more, then no longer');
  assert.equal(f.conversation.active, false);
  assert.equal(f.errors.at(-1), CALL_LOST);
});

test('7.1.13: the link goes away while a conversation starts: it starts once the link is back, with one microphone, one session and its call', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  for (const lost of ['chats.get', 'calls.start']) {
    rpc.status.value = 'open';
    const f = setup({ lost: [lost] });
    const started = f.conversation.start('ch_1').then(() => 'started', (error: unknown) => error);
    await tick();
    assert.equal(rpc.status.value, 'closed', `${lost}: it broke under the start`);
    assert.equal(f.log.filter((entry) => entry === lost).length, 1, `${lost}: nothing goes out while the link is down`);
    rpc.status.value = 'open';
    await tick();
    assert.equal(await started, 'started', lost);
    assert.equal(f.log.filter((entry) => entry === lost).length, 2, `${lost}: once more`);
    assert.equal(f.log.filter((entry) => entry === 'microphone').length, 1, lost);
    assert.deepEqual(f.conversation.chats().map((entry) => entry.conversationId), ['ch_1'], lost);
    f.conversation.stop('ch_1');
    await tick();
    assert.deepEqual(ends(f), [['call_ch_1', undefined]], `${lost}: hanging up ends its call`);
  }
});

test('7.1.19: only End hangs a call up: a voice that a dictation or a hidden page ended leaves it as one nobody hung up, also while the PC still opens it', async () => {
  const ways = [
    ['End', (f: ReturnType<typeof setup>) => f.conversation.stop('ch_1'), undefined],
    ['a dictation takes the microphone', (f: ReturnType<typeof setup>) => f.conversation.stopAll(), true],
    ['the page hides', (f: ReturnType<typeof setup>) => f.hide[0]!(), true],
  ] as const;
  for (const [what, end, dropped] of ways) for (const holdStart of [false, true]) {
    const f = setup({ holdStart });
    const started = f.conversation.start('ch_1').then(() => 'talks', (error: Error) => error.name);
    await tick();
    assert.equal(f.calls.filter((call) => call.method === 'calls.start').length, 1, what);
    end(f);
    f.releaseStart();
    assert.equal(await started, holdStart ? 'ConversationCancelled' : 'talks', what);
    await tick();
    assert.deepEqual([ends(f), f.conversation.active], [[['call_ch_1', dropped]], false], `${what}, the call ${holdStart ? 'on its way' : 'open'}`);
  }
});

test('7.1.13: a link that stays away under a start ends it in words the person sees; the call the PC opened for it is left', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const lost of ['chats.get', 'calls.start']) {
    rpc.status.value = 'open';
    const f = setup({ lost: [lost], live: lost === 'calls.start' ? ['ch_1'] : [] });
    let failed: unknown = null;
    void f.conversation.start('ch_1').catch((error: unknown) => { failed = error; });
    await tick();
    t.mock.timers.tick(START_ASK_MS);
    await tick();
    assert.equal(f.conversation.active, false, lost);
    assert.ok(f.log.includes('microphone closed'), lost);
    const said = [f.errors.at(-1), failed instanceof Error && failed.name !== 'ConversationCancelled' ? failed.message : undefined].filter(Boolean);
    assert.equal(said.length, 1, `${lost}: one sentence: ${said.join(' | ')}`);
    assert.equal(connectionFailure(new Error(said[0])), null, `${lost}: one the toasts show`);
    rpc.status.value = 'open';
    await tick();
    assert.equal(f.log.filter((entry) => entry === lost).length, 1, `${lost}: nothing starts late`);
    assert.deepEqual(f.calls.filter((call) => call.method === 'calls.end').map((call) => call.params.callId), lost === 'calls.start' ? ['call_ch_1'] : [], lost);
  }
});

test('7.1.13: hung up while the link is away under its start: no session when it is back, and its call is left', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  rpc.status.value = 'open';
  const f = setup({ lost: ['calls.start'], live: ['ch_1'] });
  const started = assert.rejects(f.conversation.start('ch_1'), { name: 'ConversationCancelled' });
  await tick();
  f.conversation.stop('ch_1');
  rpc.status.value = 'open';
  await started;
  await tick();
  assert.equal(f.conversation.active, false);
  assert.equal(f.log.filter((entry) => entry === 'calls.start').length, 1);
  assert.deepEqual(ends(f), [['call_ch_1', undefined]], '7.1.19: as a hang-up');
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

test('hanging up one chat leaves the start of another alone: while the microphone opens, and while its chat is looked up', async () => {
  const f = setup({ holdMic: true });
  const a = assert.rejects(f.conversation.start('ch_a'), { name: 'ConversationCancelled' });
  const b = f.conversation.start('ch_b');
  f.conversation.stop('ch_a');
  f.releaseMic();
  await a;
  await b;
  assert.deepEqual(f.conversation.chats().map((entry) => entry.conversationId), ['ch_b']);
  assert.ok(!f.log.includes('microphone closed'));

  const held = setup({ holdChat: true });
  const talking = held.conversation.start('ch_a');
  await tick();
  held.releaseChat();
  await talking;
  const next = held.conversation.start('ch_b');
  await tick();
  held.conversation.stop('ch_a'); // the last chat that talks, but ch_b is about to
  held.releaseChat();
  await next;
  assert.deepEqual(held.conversation.chats().map((entry) => entry.conversationId), ['ch_b']);
  assert.ok(!held.log.includes('microphone closed'), 'the microphone stays open for it');
  held.conversation.stop('ch_b');
  assert.ok(held.log.includes('microphone closed'));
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

test('replies are read with the reading voice and the device language, one line at a time on the device', () => {
  const spoken: Array<{ text: string; lang: string; voice: unknown; onend?: () => void; onerror?: (event: { error: string }) => void }> = [];
  let cancels = 0;
  const anna = { name: 'Anna', lang: 'de-DE' };
  Object.assign(globalThis, {
    speechSynthesis: { speak: (utterance: (typeof spoken)[number]) => spoken.push(utterance), cancel: () => { cancels += 1; }, getVoices: () => [{ name: 'Tom', lang: 'en-US' }, anna] },
    SpeechSynthesisUtterance: class { text: string; lang = ''; voice: unknown = null; constructor(text: string) { this.text = text; } },
  });
  try {
    let done = 0;
    browserSpeech(() => ({ voice: 'Anna', language: 'de' })).speak('Ask Teydra about it.', () => { done += 1; });
    assert.equal(spoken[0].text, 'Ask Teydra about it.');
    assert.equal(spoken[0].voice, anna);
    assert.equal(spoken[0].lang, 'de-DE');
    // Another reader of this page (another chat) waits for its turn: nothing is cut.
    browserSpeech(() => ({ voice: 'Missing', language: 'en-GB' })).speak('Hello', () => { done += 1; });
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

test('7.1.9: a take that cannot be uploaded ends only the conversation it was said to; one already hung up takes no other along', async () => {
  for (const hungUp of [false, true]) {
    const f = setup({ uploadFails: true });
    await f.conversation.start('ch_2');
    await f.conversation.start('ch_1');
    f.samples(loud, 1100);
    f.samples(silent, 2400);
    if (hungUp) f.conversation.stop('ch_1');
    await tick();
    assert.deepEqual(f.conversation.chats().map((chat) => chat.conversationId), ['ch_2'], hungUp ? 'hung up before' : 'said to ch_1');
    assert.ok(!f.log.includes('microphone closed'));
    f.conversation.stopAll();
  }
});

for (const [lost, callId, live] of [['chats.get', undefined, true], ['chats.get', 'call_ch_1', true], ['calls.start', 'call_ch_1', true], ['chats.get', undefined, false]] as const) {
  test(`7.1.13: a start ${callId ? 'that takes a call' : 'without a call id'} is given up, the link lost under ${lost}: ${live ? 'the call that runs is left once, as one nobody hung up' : 'no call runs, none is left'}`, async (t) => {
    t.after(() => { rpc.status.value = 'connecting'; });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    rpc.status.value = 'open';
    const f = setup({ lost: [lost], live: live ? ['ch_1'] : [] });
    const started = assert.rejects(f.conversation.start('ch_1', callId), /did not start here/);
    await tick();
    t.mock.timers.tick(START_ASK_MS);
    await started;
    assert.equal(f.calls.some((call) => call.method === 'calls.end'), false, 'not before the link is back');
    rpc.status.value = 'open';
    await tick(12);
    const ends = f.calls.filter((call) => call.method === 'calls.end').map(({ params }) => [params.callId, params.dropped]);
    assert.deepEqual(ends, live ? [['call_ch_1', true]] : []);
  });
}

test('7.1.13: the PC stays away while one chat talks and another starts: the one says that its call ended, the other that it did not start', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  rpc.status.value = 'open';
  const lost: string[] = [];
  const f = setup({ lost });
  await f.conversation.start('ch_1');
  lost.push('chats.get');
  const started = assert.rejects(f.conversation.start('ch_2'), /did not start here/);
  await tick();
  t.mock.timers.tick(DROP_GRACE_MS);
  await started;
  assert.equal(f.errors.at(-1), CALL_LOST);
  assert.equal(f.conversation.active, false);
});

test('7.1.13: hung up while the voice that takes a call over waits for the link: that call is left, and no error is shown', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  rpc.status.value = 'open';
  const f = setup({ lost: ['chats.get'], live: ['ch_1'] });
  const started = assert.rejects(f.conversation.start('ch_1', 'call_ch_1'), { name: 'ConversationCancelled' });
  await tick();
  f.conversation.stop('ch_1');
  rpc.status.value = 'open';
  await started;
  await tick(12);
  assert.deepEqual(ends(f), [['call_ch_1', undefined]], '7.1.19: as a hang-up');
});

/** The link breaks under every ask of a start without a call id: the chat talks on without its call. */
async function withoutCall(lineCall: boolean | Promise<void> = false, shown?: PageConversationDeps['shown']) {
  rpc.status.value = 'open';
  const lost = ['calls.start', 'calls.start', 'calls.start'];
  const f = setup({ lost, live: ['ch_1'], lineCall, shown });
  const started = f.conversation.start('ch_1');
  for (let again = 0; again < 2; again++) { await tick(); rpc.status.value = 'open'; }
  await started;
  assert.deepEqual([lost, rpc.status.peek()], [[], 'closed']);
  assert.deepEqual(f.conversation.chats().map((chat) => chat.status), ['listening']);
  return { ...f, lost };
}

test('7.1.19: a chat that talks although its start was given up knows its call once the link is back: End before the first word reaches the PC', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  const f = await withoutCall();
  rpc.status.value = 'open';
  await tick(12);
  assert.deepEqual(ends(f), [], 'it talks on');
  assert.deepEqual(f.calls.filter((call) => call.method === 'calls.start').map(({ params }) => params.handoff), [undefined, undefined, undefined, false], 'asked late, it takes the sound from no other device of the person');
  f.conversation.stop('ch_1');
  await tick();
  assert.deepEqual(ends(f), [['call_ch_1', undefined]]);
});

test('one tap without a call id is one stay, even after all three answers were lost', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  const f = await withoutCall();
  rpc.status.value = 'open';
  await tick(12);
  const stays = () => f.calls.filter(({ method }) => method === 'calls.start' || method === 'calls.end').map(({ params }) => params.stay);
  const [first] = stays();
  assert.ok(first);
  f.conversation.stop('ch_1');
  await tick();
  assert.deepEqual(stays(), Array(5).fill(first), 'three tries, the quiet retry and End');
  await f.conversation.start('ch_1');
  const next = stays().at(-1);
  assert.ok(next && next !== first, 'a real press after End is a new stay');
  f.conversation.stop('ch_1');
  await tick();
  assert.equal(stays().at(-1), next);
});

test('a pin answered before the quiet retry and a second break: End names the stay the PC has', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  const f = await withoutCall(true);
  f.lost.push('late answer');
  rpc.status.value = 'open';
  await tick();
  assert.equal(f.calls.at(-1)?.params.handoff, false);
  assert.equal(f.conversation.add('ch_1', 'A pin'), true);
  await tick();
  f.releaseStart();
  await tick();
  assert.equal(rpc.status.peek(), 'closed');
  rpc.status.value = 'open';
  await tick();
  const starts = f.calls.filter(({ method }) => method === 'calls.start');
  assert.equal(starts.length, 5);
  f.conversation.stop('ch_1');
  await tick();
  const last = starts.at(-1)!.params.stay;
  assert.ok(last);
  assert.equal(f.calls.find(({ method }) => method === 'calls.end')?.params.stay, last);
  assert.equal((f.sends()[0].speech as { stay: string }).stay, last);
  assert.equal(starts[0].params.stay, last);
});

test('a pin cut before the call id keeps its stay through a break, even if the quiet retry answers first', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  let release!: () => void;
  const f = await withoutCall(true, async () => {
    await new Promise<void>((resolve) => { release = resolve; });
    return [];
  });
  assert.equal(f.conversation.add('ch_1', 'A pin'), true);
  rpc.status.value = 'open';
  await tick();
  assert.equal(f.calls.at(-1)?.params.handoff, false);
  assert.equal(f.sends().length, 0, 'waiting for the picture while the quiet retry answers');
  f.lost.push('messages.send');
  release();
  await tick();
  assert.equal(rpc.status.peek(), 'closed');
  assert.equal((f.sends()[0].speech as { call?: string }).call, undefined);
  rpc.status.value = 'open';
  await tick(12);
  const first = f.calls.find(({ method }) => method === 'calls.start')?.params.stay;
  assert.ok(first);
  assert.deepEqual(f.sends().map(({ speech }) => (speech as { stay: string }).stay), [first, first]);
  f.conversation.stop('ch_1');
  await tick();
  assert.equal(f.calls.find(({ method }) => method === 'calls.end')?.params.stay, first);
});

test('a late pin names the call after every retry failed and the person left: a new Join starts a different stay', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  let release!: () => void;
  const f = await withoutCall(new Promise<void>((resolve) => { release = resolve; }));
  f.lost.push('calls.start', 'calls.start', 'calls.start');
  for (let again = 0; again < 4; again++) { rpc.status.value = 'open'; await tick(); }
  assert.equal(f.calls.filter(({ method }) => method === 'calls.start').length, 6);
  assert.equal(f.conversation.add('ch_1', 'A pin'), true);
  await tick();
  const first = (f.sends()[0].speech as { stay: string }).stay;
  assert.ok(first);
  f.conversation.stop('ch_1');
  release();
  await tick();
  await f.conversation.start('ch_1', 'call_ch_1');
  const joined = f.calls.filter(({ method }) => method === 'calls.start').at(-1)?.params.stay;
  assert.ok(joined && joined !== first, 'the lost start was only retryable by the original tap');
  f.conversation.stop('ch_1');
  await tick();
});

test('7.1.19: such a chat, hung up before the link is back: its call is left then, as a hang-up, and not asked for again', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  const f = await withoutCall();
  const asked = () => f.calls.filter((call) => call.method === 'calls.start').length;
  const before = asked();
  f.conversation.stop('ch_1');
  rpc.status.value = 'open';
  await tick(12);
  assert.deepEqual(ends(f), [['call_ch_1', undefined]]);
  assert.equal(asked(), before);
});

test('7.1.19: such a chat that the PC stayed away from: its call is left as one nobody hung up', async (t) => {
  t.after(() => { rpc.status.value = 'connecting'; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await withoutCall();
  t.mock.timers.tick(DROP_GRACE_MS);
  assert.equal(f.conversation.active, false);
  rpc.status.value = 'open';
  await tick(12);
  assert.deepEqual(ends(f), [['call_ch_1', true]]);
});

test('topic sharing uses one dictation, never a take already started before the tap', async (t) => {
  for (const before of [true, false]) {
    const f = setup();
    t.after(() => f.conversation.stopAll());
    await f.conversation.start('ch_1');
    await tick();
    const on = () => shareHere({ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' });
    let off = before ? on() : undefined;
    f.samples(loud, 1100);
    off ??= on();
    t.after(off);
    f.samples(loud, 1500);
    f.samples(silent, 2700);
    await tick();
    off();
    const transcribe = f.calls.filter((c) => c.method === 'voice.transcribe');
    assert.equal(transcribe.length, 1);
    assert.equal(transcribe[0]!.params.roomTicket, before ? 'my_private_ticket' : undefined);
    const finals = f.calls.filter((c) => c.method === 'calls.roomSpeech').map((c) => c.params);
    assert.deepEqual(finals, before ? [{ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket', action: 'final', fileId: 'f'.repeat(64) }] : []);
    f.conversation.stopAll();
  }
});

test('a take that holds a piece of what others just said stays a line of the call and never reaches invitations', async (t) => {
  const answer = 'Please invite the new engineering manager.';
  const own = 'No, I want to talk about next week first.';
  for (const [by, take, shared] of [
    ['agent', `${answer} ${own}`, false],
    ['agent', `${own} ${answer}`, false],
    ['guest', `${answer} ${own}`, false],
    ['agent', `Invite the new engineering manager? ${own}`, false],
    ['agent', own, true],
    ['agent', `Invite the new engineering lead? ${own}`, true], // four words in a row are also what people say themselves
  ] as const) {
    const f = setup({ words: [take] });
    t.after(() => f.conversation.stopAll());
    await f.conversation.start('ch_1');
    await tick();
    t.after(shareHere({ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' }));
    f.line('ch_1', by, answer);
    f.samples(loud, 1500);
    f.samples(silent, 2700);
    await tick();
    assert.deepEqual(f.sends().map((line) => line.body), [take], 'the call keeps the line');
    assert.equal(f.calls.filter((c) => c.method === 'calls.roomSpeech').length, shared ? 1 : 0, `${by}: ${take}`);
    f.conversation.stopAll();
  }
});

test('what anyone said in any call this page hears of stays out of invitations, however much was said since; the person\'s own words do not', async (t) => {
  const answer = 'Please invite the new engineering manager.';
  const own = 'No, I want to talk about next week first.';
  type Page = ReturnType<typeof setup>;
  const call = (id: string, spoken?: boolean) => ({ meta: { call: { id, ...(spoken ? { spoken } : {}) } } }) as unknown as Partial<Message>;
  const cases: Array<[string, (f: Page) => void, boolean]> = [
    ['five guests\' lines later', (f) => { f.line('ch_1', 'agent', answer); for (let i = 0; i < 5; i++) f.line('ch_1', 'guest', `Point ${i} of mine.`); }, false],
    ['39 lines later', (f) => { f.line('ch_1', 'agent', answer); for (let i = 0; i < 39; i++) f.line('ch_1', 'guest', `Point ${i} of mine.`); }, false],
    ['in the other call of this page', (f) => f.line('ch_2', 'agent', answer), false],
    ['by a guest of the other call', (f) => f.line('ch_2', 'guest', answer), false],
    ['in a call that is not open here', (f) => f.line('ch_3', 'agent', answer, call('call_ch_3')), false],
    ['by the voice of a call that is not open here', (f) => f.line('ch_3', 'agent', answer, { silent: true, ...call('call_ch_3', true) }), false],
    ['a silent line nobody heard', (f) => f.line('ch_3', 'agent', answer, { silent: true, ...call('call_ch_3') }), true],
    ['a status line', (f) => f.line('ch_3', 'agent', answer, { kind: 'status', ...call('call_ch_3') }), true],
    ['a chat without a call', (f) => f.line('ch_3', 'agent', answer), true],
    ['the person\'s own line in another call', (f) => f.line('ch_3', 'guest', answer, { authorId: HUMAN_ID, ...call('call_ch_3') }), true],
  ];
  for (const [where, before, shared] of cases) {
    const take = `${answer} ${own}`;
    const f = setup({ words: [take] });
    t.after(() => f.conversation.stopAll());
    await f.conversation.start('ch_2');
    await f.conversation.start('ch_1');
    await tick();
    t.after(shareHere({ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' }));
    before(f);
    f.samples(loud, 1500);
    f.samples(silent, 2700);
    await tick();
    assert.deepEqual(f.sends().map((line) => [line.conversationId, line.body]), [['ch_1', take]], `${where}: the call keeps the line`);
    assert.equal(f.calls.filter((c) => c.method === 'calls.roomSpeech').length, shared ? 1 : 0, where);
    f.conversation.stopAll();
  }
});

test('a reading heard back with the chat\'s title in front stays out of invitations too', async (t) => {
  const own = 'No, I want to talk about next week first.';
  for (const [take, shared] of [[`Chat ch 2, yes, that works. ${own}`, false], [`Yes, that works. ${own}`, true]] as const) {
    const f = setup({ words: [take] });
    t.after(() => f.conversation.stopAll());
    await f.conversation.start('ch_2');
    await f.conversation.start('ch_1');
    await tick();
    t.after(shareHere({ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' }));
    f.line('ch_2', 'agent', 'Yes, that works.', { meta: { call: { id: 'call_ch_2' } } } as unknown as Partial<Message>);
    assert.deepEqual(f.speaking.map(({ text }) => text), ['Chat ch 2: Yes, that works.']);
    f.speaking[0]!.done();
    const said = f.now() + ECHO_TAIL_MS + 100;
    f.samples(silent, said);
    f.samples(loud, said + 500);
    f.samples(silent, said + 1700);
    await tick();
    assert.deepEqual(f.sends().map((line) => line.body), [take]);
    assert.equal(f.calls.filter((c) => c.method === 'calls.roomSpeech').length, shared ? 1 : 0, take);
    f.conversation.stopAll();
  }
});

test('what is read here pushes nobody\'s words out of that memory: the answer and 39 readings later', async (t) => {
  const take = 'Please invite the new engineering manager. No, I want to talk about next week first.';
  const f = setup({ words: [take] });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_2');
  await f.conversation.start('ch_1');
  await tick();
  t.after(shareHere({ conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' }));
  const read = (body: string) => f.line('ch_2', 'agent', body, { meta: { call: { id: 'call_ch_2' } } } as unknown as Partial<Message>);
  read('Please invite the new engineering manager.');
  for (let i = 0; i < 39; i++) read(`Point ${i}.`);
  for (let i = 0; i < 40; i++) f.speaking[i]!.done();
  assert.equal(f.speaking.length, 40);
  const said = f.now() + ECHO_TAIL_MS + 100;
  f.samples(silent, said);
  f.samples(loud, said + 500);
  f.samples(silent, said + 1700);
  await tick();
  assert.deepEqual(f.sends().map((line) => line.body), [take], 'the call keeps the line');
  assert.equal(f.calls.filter((c) => c.method === 'calls.roomSpeech').length, 0);
});

test('a stop must be acknowledged, or the exact link granting consent is dropped', async () => {
  let drops = 0;
  const drop = () => { drops++; };
  await endSharing(async () => ({ active: false }), drop);
  assert.equal(drops, 0);
  await endSharing(async () => { throw new Error('too many requests'); }, drop);
  assert.equal(drops, 1);
  await endSharing(async () => ({ active: true }), drop);
  assert.equal(drops, 2);
  await endSharing(() => new Promise(() => {}), drop, 5);
  assert.equal(drops, 3);
});

test('while the person shares, the PC hears so every second, and at once for a sentence it holds – until either side ends it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const share = { conversationId: 'ch_1', callId: 'call_ch_1', ticket: 'my_private_ticket' };
  type Reply = { active: boolean; mark?: number; stamp?: number };
  const told: unknown[] = [];
  const replies: Array<Reply | Error | Promise<Reply>> = [];
  let over = 0;
  const keep = (stamp?: number) => keepSharing(share, stamp, async (now) => {
    told.push(now);
    const reply = await (replies.shift() ?? { active: true });
    if (reply instanceof Error) throw reply;
    return reply;
  }, () => { over++; });
  const beat = async () => { t.mock.timers.tick(1_000); await tick(); return told.splice(0); };
  const ticket = () => speechTicket(() => share);
  keep();
  t.mock.timers.tick(999);
  assert.deepEqual(told, []);
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(told.splice(0), [{}]);
  replies.push({ active: true, mark: 3 }, { active: true, mark: 4 }, { active: true, mark: 4 });
  assert.deepEqual(await beat(), [{}, { mark: 3 }, { mark: 4 }], 'a mark it has just named waits for the next beat');
  replies.push(new Error('too many requests'));
  assert.deepEqual(await beat(), [{}]);
  assert.deepEqual([ticket(), over], ['my_private_ticket', 0], 'one lost word ends nothing');
  replies.push({ active: false });
  assert.deepEqual(await beat(), [{}]);
  assert.deepEqual([ticket(), over], [undefined, 1]);
  assert.deepEqual(await beat(), []);

  keep(7);
  replies.push({ active: true, stamp: 8, mark: 3 }, { active: true, stamp: 9 }, new Error('lost on the way'), { active: true }, { active: false });
  assert.deepEqual(await beat(), [{ stamp: 7 }, { mark: 3, stamp: 8 }], 'first the one that came with the permission');
  assert.deepEqual([await beat(), await beat(), await beat()], [[{ stamp: 9 }], [{ stamp: 9 }], [{ stamp: 9 }]], 'always the newest it has read');
  assert.equal(over, 2);

  const stop = keep();
  const late = Promise.withResolvers<Reply>();
  replies.push(late.promise);
  assert.deepEqual(await beat(), [{}]);
  assert.equal(ticket(), 'my_private_ticket');
  stop();
  late.resolve({ active: true, mark: 5 });
  await tick();
  assert.deepEqual(await beat(), [], 'a stop in the meantime: the sentence it was told of goes nowhere');
  assert.deepEqual([ticket(), over], [undefined, 2]);
});

// ---- a live voice takes the call over (3.1.146)
test('3.1.146: handing the call over closes the microphone and leaves no call', async (t) => {
  const f = setup({ holder: true });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_1');
  await tick();
  assert.equal(f.conversation.canHandOver('ch_2', false), false, 'no conversation there');
  assert.equal(f.conversation.handOver('ch_1', true), 'call_ch_1');
  await tick();
  assert.deepEqual(ends(f), []);
  assert.ok(f.log.includes('microphone closed'));
  assert.equal(f.chats.at(-1)?.length, 0);
  assert.equal(f.conversation.handOver('ch_1', true), undefined, 'once');
});

test('3.1.146: no hand-over in the middle of a line, and none while another chat talks over the same microphone', async (t) => {
  const f = setup({ holder: true });
  t.after(() => f.conversation.stopAll());
  await f.conversation.start('ch_1');
  await tick();
  f.samples(silent, f.now() + 1_000);
  assert.equal(f.conversation.canHandOver('ch_1', true), true);
  f.samples(loud, f.now() + 1_000);
  assert.equal(f.conversation.canHandOver('ch_1', false), false, 'the person speaks');
  f.samples(silent, f.now() + 3_000);
  assert.equal(f.conversation.canHandOver('ch_1', false), false, 'the line is on its way');
  await tick(20);
  assert.equal(f.sends().length, 1);
  assert.equal(f.conversation.canHandOver('ch_1', true), false, 'its reply is waited for');
  assert.equal(f.conversation.canHandOver('ch_1', false), true, 'but not for ever');
  f.reply('ch_1', 'Yes.');
  await tick();
  assert.equal(f.conversation.canHandOver('ch_1', false), false, 'the reply is read');
  f.speaking[0].done();
  await tick();
  assert.equal(f.conversation.canHandOver('ch_1', true), true);
  await f.conversation.start('ch_2');
  assert.equal(f.conversation.canHandOver('ch_1', false), false);
});
