// 7.1.30: a live voice ends in the middle of a call and the chat's voice conversation goes on with it (src/ui/chat/call/call-start.ts
// goOn). It takes a moment – the microphone opens again, the PC is asked for the call – and in that moment no voice runs here. The
// call must not get lost in it: the phone's app hears of one call all the while, End, a hidden page or a dictation leaves it on the
// PC, a conversation that does not start leaves it and says so, the page shows End, and a person who is muted stays muted.
// The conversation here is the real one (composer/pwa-conversation.ts), the live voice the real leg over a scripted PC and peer.
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { effect, signal } from '@preact/signals';
import { TAKEN_OVER, type RealtimePull } from '../../../src/shared/model/call.ts';
import { VOICE_ENDED, VOICE_LEFT } from '../../../src/shared/model/call-voice-keys.ts';
import { reportToApp, voiceSignals } from '../../../src/ui/boot/voice-live.ts';
import { startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import { notStarted } from '../../../src/ui/chat/call/lost-pc.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { callMuted, setCallMuted } from '../../../src/ui/chat/call/mute.ts';
import { LATE_ROW_MS, legConnecting, realtimeChat, realtimePhase, startLive, startRealtime, stopRealtime, talking, type RealtimeDeps } from '../../../src/ui/chat/call/realtime-call.ts';
import * as turns from '../../../src/ui/chat/call/start-turn.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { ConversationCancelled, PageConversation, type PageConversationDeps } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { showVoiceState } from '../../../src/ui/chat/composer/voice-state.ts';
import { startVoice } from '../../../src/ui/chat/composer/voice.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { voiceSessions } from '../../../src/ui/lib/shell-state.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const CHAT = 'ch_goeson0001';
const NEXT = 'ch_goeson0002';
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

const pages: PageConversation[] = [];
afterEach(async () => {
  stopRealtime();
  for (const page of pages.splice(0)) page.stopAll();
  voiceSessions.value = [];
  setCallMuted(false);
  rpc.status.value = 'connecting';
  await flush();
});

/** A phone in a call with its live voice, and its PC. `holds`: what the PC answers only once the test lets it (`answers`). */
function phone(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  rpc.status.value = 'open';
  let inCall: string | undefined; // this device's call on the PC
  const left: string[] = [];
  const said: string[] = []; // what the person reads
  const held = new Map<string, PromiseWithResolvers<void>>();
  const refused = new Set<string>();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const hidden = new Set<() => void>();
  const mics: Array<PromiseWithResolvers<void>> = []; // the conversation's microphone, each time it opens
  const call = staying((async (method: string, params: { callId?: string; dropped?: true } = {}) => {
    const wait = held.get(method);
    if (wait) await wait.promise;
    if (refused.has(method)) throw new RpcError({ code: 'internal', message: 'The voice did not answer.' });
    if (method === 'calls.start') return { callId: inCall ??= 'call_1', holder: 'device:dev_phone', voice: { engine: 'codex-live', transport: 'webrtc' } };
    if (method === 'calls.live') return { calls: inCall ? [{ callId: inCall, conversationId: CHAT, state: 'running', holder: 'device:dev_phone' }] : [] };
    if (method === 'chats.get') return { id: CHAT, title: 'Chat' };
    if (method === 'calls.end') {
      if (!inCall || params.callId !== inCall) throw new RpcError({ code: 'forbidden', message: 'This device is not in the call.' });
      left.push(`${inCall}${params.dropped ? ', nobody hung up' : ', hung up'}`);
      inCall = undefined;
      return { ok: true };
    }
    return { sdp: 'v=0', line: '' };
  }) as unknown as typeof rpc.call);
  const track = { kind: 'audio', enabled: true, stop: () => undefined };
  const peer = {
    localDescription: null as { sdp: string } | null, iceGatheringState: 'complete', connectionState: 'new',
    addTrack: () => ({ track, replaceTrack: async () => undefined }), getSenders: () => [],
    createDataChannel: () => ({ readyState: 'open', send: () => undefined, close: () => undefined }),
    createOffer: async () => ({ type: 'offer', sdp: 'v=0' }),
    async setLocalDescription() { this.localDescription = { sdp: 'v=0' }; },
    setRemoteDescription: async () => undefined, getStats: async () => [], close: () => undefined,
  };
  const media = {
    call, peer: () => peer as unknown as LegPeer,
    on: (event: string, listener: (data: unknown) => void) => {
      const all = listeners.get(event) ?? new Set();
      listeners.set(event, all.add(listener));
      return () => all.delete(listener);
    },
    mic: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) as unknown as MediaStream,
    audio: () => ({ srcObject: null, volume: 1, muted: false, autoplay: false, play: async () => undefined, pause: () => undefined }) as unknown as LegAudio,
    meter: () => () => 0, calls: () => [], watchCalls: () => () => undefined, now: () => 1, every: () => () => undefined, wait: async () => undefined,
  } as unknown as MediaLegDeps;
  const page = new PageConversation({
    rpc: { call, on: () => () => undefined, onOpen: () => () => undefined },
    holdTopic: () => () => undefined,
    capture: {
      openMicrophone: async () => {
        const mic = Promise.withResolvers<void>();
        mics.push(mic);
        await mic.promise;
        return { stream: {} as MediaStream, close: () => undefined };
      },
      upload: async () => ({ id: 'f'.repeat(64) }), now: () => 1,
    },
    speech: { speak: () => undefined, cancel: () => undefined },
    wakeLock: async () => ({ release: () => undefined }),
    onHide: (listener: () => void) => { hidden.add(listener); return () => hidden.delete(listener); },
    microphoneProblem: () => undefined,
    publish: showVoiceState,
    after: () => () => undefined,
    newId: () => 'id_1',
  } as unknown as PageConversationDeps);
  pages.push(page);
  const deps: TalkDeps = {
    call,
    prepare: () => null,
    discard: () => undefined,
    engine: async () => ({ engine: 'codex-live' }),
    live: (chat, onEnd, output, callId, there) => startLive(chat, onEnd, output, callId, media, there),
    realtime: async () => { throw new Error('no realtime model'); },
    realtimeOn: () => false,
    // what composer/voice.ts startVoice does with it; its own part, Mute, is asserted on the real one below
    voice: (chat, callId, goesOn = false) => page.start(chat, callId).then(() => true, (error: unknown) => {
      if (!(error instanceof ConversationCancelled)) { const why = notStarted(error, goesOn); said.push(`${why.title}: ${(why.error as Error).message}`); }
      return false;
    }),
    microphone: async () => ({ close: () => undefined }),
    miss: () => undefined,
    error: (error, title) => { said.push(`${title}: ${(error as Error).message}`); },
    move: async () => true,
    pause: async () => undefined,
  };
  return {
    deps, page, left, said, mics,
    inCall: () => inCall,
    /** The PC answers `method` only once `release` runs. */
    hold: (method: string) => { const gate = Promise.withResolvers<void>(); held.set(method, gate); return () => { held.delete(method); gate.resolve(); }; },
    refuse: (method: string) => { refused.add(method); },
    /** The runtime's voice ended while the call goes on. */
    voiceEnds: (reason = 'The live voice ended.') => { for (const listener of [...(listeners.get('calls.voiceControl') ?? [])]) listener({ callId: inCall, event: { type: VOICE_ENDED, reason } }); },
    hide: () => { for (const listener of [...hidden]) listener(); },
    /** The person's End on the page (CallHeader.tsx hangUp). */
    end: () => { stopRealtime(CHAT); page.stop(CHAT); },
    /** Every wait of a start that is over ends: nothing more may be sent after it. */
    later: async () => { t.mock.timers.tick(LATE_ROW_MS); await flush(); t.mock.timers.tick(LATE_ROW_MS); await flush(); },
  };
}

/** In a call with its live voice up. */
async function inLiveCall(t: TestContext) {
  const p = phone(t);
  await startCall(CHAT, undefined, p.deps);
  await flush();
  assert.equal(realtimeChat.peek(), CHAT);
  realtimePhase.value = 'listening';
  return p;
}

/** The same phone where the chat talks with the older realtime voice (startRealtime). `microphone`: when that voice's opens. */
function older(p: ReturnType<typeof phone>, microphone: Promise<void> = Promise.resolve()) {
  let answer: ((pull: RealtimePull) => void) | undefined;
  const audio = {
    call: async (method: string) => {
      if (method === 'calls.realtimePull') return new Promise<RealtimePull>((resolve) => { answer = resolve; });
      if (method === 'calls.realtimeOpen') await p.deps.call('calls.start', { conversationId: CHAT });
      return { sessionId: 'rts_1' };
    },
    openMicrophone: async () => { await microphone; return { stream: {}, close: () => undefined }; },
    newOutput: () => ({ currentTime: 0, close: async () => undefined }),
  } as unknown as RealtimeDeps;
  const deps: TalkDeps = { ...p.deps, engine: async () => null, realtimeOn: () => true, realtime: (chat, onEnd, output, callId, there) => startRealtime(chat, onEnd, audio, output, callId, there) };
  return { deps, ends: (reason: string) => { answer?.({ events: [], next: 0, closed: reason } as unknown as RealtimePull); } };
}

/** Every value Mute has from now on. */
function mutes(t: TestContext): () => boolean[] {
  const seen = new Set<boolean>();
  t.after(effect(() => { seen.add(callMuted.value); }));
  return () => [...seen];
}

/** What the phone's app hears of the page's voice, wired like boot/desktop.ts. */
function app(t: TestContext) {
  const goesOn = (turns as { goesOnIn?: typeof turns.startingChat }).goesOnIn;
  const voice = voiceSignals({ dictation: signal(false), chats: voiceSessions, realtime: realtimeChat, phase: realtimePhase, starting: turns.startingChat, ...(goesOn ? { goesOn } : {}), title: () => 'Call' });
  const heard: string[] = [];
  const stop = reportToApp(voice.kind, {
    send: ({ on, connected, starting, held }) => { heard.push([on ? 'on' : 'off', connected && 'connected', starting && 'starting', held && 'live voice'].filter(Boolean).join(', ')); return true; },
    onPort: () => () => undefined,
  }, voice.connected, voice.held, voice.starting);
  const calls: string[] = [];
  const stopCalls = effect(() => { calls.push(voice.call.value); });
  t.after(() => { stop(); stopCalls(); });
  return { heard, calls };
}

for (const reason of ['The live voice ended.', VOICE_LEFT]) {
  test(`gap 1: the phone hears of one call, connected all the while, when its live voice ends (${reason}) and the conversation goes on with it`, async (t) => {
    const p = await inLiveCall(t);
    const { heard, calls } = app(t);
    p.voiceEnds(reason);
    await flush();
    assert.equal(p.mics.length, 1, 'the conversation opens its microphone');
    p.mics[0]!.resolve();
    await flush();
    assert.deepEqual(voiceSessions.peek().map((chat) => chat.conversationId), [CHAT]);
    assert.deepEqual([...new Set(heard)], ['on, connected'], 'only the live voice is gone, never the call: the app would forget the earpiece and end a call that came in by a ring');
    assert.equal(new Set(calls).size, 1, 'the bubble keeps its call');
    assert.deepEqual([p.left, p.inCall()], [[], 'call_1']);
  });
}

for (const at of ['microphone', 'chats.get', 'calls.start']) {
  for (const [how, act, out] of [
    ['End', (p: ReturnType<typeof phone>) => p.end(), 'call_1, hung up'],
    ['a dictation', (p: ReturnType<typeof phone>) => p.page.stopAll(), 'call_1, nobody hung up'],
    ['a hidden page', (p: ReturnType<typeof phone>) => p.hide(), 'call_1, nobody hung up'],
  ] as const) {
    if (at === 'microphone' && how === 'a hidden page') continue; // the page listens for it once the microphone is open
    test(`gap 2: ${how} while the conversation that goes on with the call waits for ${at}: this device leaves the call, once`, async (t) => {
      const p = await inLiveCall(t);
      const answer = at === 'microphone' ? () => p.mics[0]!.resolve() : p.hold(at);
      p.voiceEnds();
      await flush();
      if (at !== 'microphone') { p.mics[0]!.resolve(); await flush(); }
      act(p);
      await flush();
      answer();
      await flush();
      await p.later();
      assert.deepEqual([p.left, p.inCall(), voiceSessions.peek().length, talking(CHAT)], [[out], undefined, 0, false]);
      assert.deepEqual(p.said, ['Live voice ended: The live voice ended.'], 'their own act: nothing more to say');
    });
  }
}

for (const [what, fails] of [
  ['its microphone does not open', (p: ReturnType<typeof phone>) => p.mics[0]!.reject(new Error('The microphone is busy.'))],
] as const) {
  test(`gap 3: the conversation does not start, ${what}: this device leaves the call, nobody hung up, and the person reads that it ended`, async (t) => {
    const p = await inLiveCall(t);
    setCallMuted(true);
    p.voiceEnds();
    await flush();
    fails(p);
    await flush();
    await p.later();
    assert.deepEqual([p.left, p.inCall(), talking(CHAT)], [['call_1, nobody hung up'], undefined, false]);
    assert.deepEqual(p.said, ['Live voice ended: The live voice ended.', 'Call ended: The microphone is busy.']);
    assert.equal(callMuted.peek(), false, 'no call here: Mute must not keep a recording silent');
  });
}

test('gap 4: between the two voices the page shows this device in the call, and End tells the app which call was hung up', async (t) => {
  const events: string[] = [];
  adoptPort({ postMessage: (data: string) => { const message = JSON.parse(data); if (message.t === 'call.hungUp') events.push(message.chat); }, close: () => undefined } as unknown as MessagePort);
  t.after(resetNativePort);
  const p = await inLiveCall(t);
  const shown: boolean[] = [];
  t.after(effect(() => { shown.push(talking(CHAT)); }));
  p.voiceEnds();
  await flush();
  assert.deepEqual([...new Set(shown)], [true], 'End, never Call or Join');
  assert.equal(talking(NEXT), false);
  p.end();
  p.mics[0]!.resolve();
  await flush();
  assert.deepEqual([events, talking(CHAT)], [[CHAT], false]);
});

test('gap 5: a person who is muted stays muted while the conversation goes on with the call, at every moment', async (t) => {
  const p = await inLiveCall(t);
  setCallMuted(true);
  const muted = mutes(t);
  p.voiceEnds();
  await flush();
  p.mics[0]!.resolve();
  await flush();
  assert.deepEqual([voiceSessions.peek().length, muted()], [1, [true]]);
});

test('gap 5: the same after the older realtime voice, which ended or did not connect', async (t) => {
  const p = phone(t);
  const first = older(p);
  await startCall(CHAT, undefined, first.deps);
  await flush();
  assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [CHAT, false]);
  setCallMuted(true);
  const muted = mutes(t);
  first.ends('The realtime voice ended.');
  await flush();
  p.mics[0]!.resolve();
  await flush();
  assert.deepEqual([voiceSessions.peek().length, muted(), p.left], [1, [true], []]);
  p.end();
  await flush();
  assert.equal(callMuted.peek(), false);

  const microphone = Promise.withResolvers<void>();
  const second = startCall(CHAT, undefined, older(p, microphone.promise).deps);
  await flush();
  assert.equal(realtimeChat.peek(), CHAT, 'connecting');
  setCallMuted(true);
  const mutedNow = mutes(t);
  microphone.reject(new Error('The microphone is busy.'));
  await flush();
  p.mics[1]!.resolve();
  await second;
  assert.deepEqual([voiceSessions.peek().length, mutedNow()], [1, [true]]);
});

test('gap 5: the page\'s own voice start leaves Mute as it is: it may take over from another voice', async () => {
  for (const goesOn of [true, false]) {
    setCallMuted(true);
    assert.equal(await startVoice(CHAT, undefined, goesOn), false, 'no microphone in this process: it does not start');
    assert.equal(callMuted.peek(), true);
  }
});

test('gap 5: Mute pressed while the live voice connects holds when that voice does not connect and the conversation takes the call', async (t) => {
  const p = phone(t);
  const answer = p.hold('calls.voiceOffer');
  p.refuse('calls.voiceOffer');
  const started = startCall(CHAT, undefined, p.deps);
  await flush();
  assert.equal(realtimeChat.peek(), CHAT, 'connecting');
  setCallMuted(true);
  const muted = mutes(t);
  const shown: boolean[] = [];
  t.after(effect(() => { shown.push(talking(CHAT)); }));
  answer();
  await flush();
  assert.equal(p.mics.length, 1, 'the conversation takes the call');
  assert.deepEqual([realtimeChat.peek(), legConnecting(CHAT), talking(NEXT)], [null, true, false], '7.1.38: still Connecting, but the live leg is gone');
  p.mics[0]!.resolve();
  await started;
  assert.deepEqual([...new Set(shown)], [true], '7.1.38: End throughout, no Join between voices');
  assert.equal(legConnecting(CHAT), false);
  assert.deepEqual([voiceSessions.peek().length, muted(), p.left], [1, [true], []]);
});

test('7.1.38: the older realtime voice does not connect: the page shows Connecting, never Join, until the conversation has the call', async (t) => {
  const p = phone(t);
  const microphone = Promise.withResolvers<void>();
  const started = startCall(CHAT, undefined, older(p, microphone.promise).deps);
  await flush();
  assert.equal(realtimeChat.peek(), CHAT, 'connecting');
  const shown: boolean[] = [];
  t.after(effect(() => { shown.push(talking(CHAT)); }));
  microphone.reject(new Error('The microphone is busy.'));
  await flush();
  assert.equal(p.mics.length, 1, 'the conversation takes the call');
  assert.deepEqual([realtimeChat.peek(), legConnecting(CHAT), talking(NEXT)], [null, true, false]);
  p.mics[0]!.resolve();
  await started;
  assert.deepEqual([[...new Set(shown)], legConnecting(CHAT), voiceSessions.peek().length, p.left], [[true], false, 1, []]);
});

test('a start that ends without any voice leaves nothing muted; the Mute of another start on its way stays', async (t) => {
  const p = phone(t);
  p.refuse('calls.voiceOffer');
  const answer = p.hold('calls.voiceOffer');
  const started = startCall(CHAT, undefined, p.deps);
  await flush();
  setCallMuted(true);
  answer();
  await flush();
  p.mics[0]!.reject(new Error('The microphone is busy.'));
  await started;
  assert.deepEqual([voiceSessions.peek().length, realtimeChat.peek(), callMuted.peek()], [0, null, false]);

  assert.equal(talking(CHAT), false, '7.1.38: neither voice started');
  const failed = p.page.start(CHAT).catch(() => undefined);
  await flush();
  const answered = Promise.withResolvers<void>();
  const next = turns.inTurn(NEXT, () => answered.promise);
  setCallMuted(true);
  p.mics[1]!.resolve();
  await failed;
  p.page.stop(CHAT);
  assert.deepEqual([voiceSessions.peek().length, callMuted.peek()], [0, true]);
  answered.resolve();
  await next;
});

test('gap 5: Mute pressed before the PC answered the start holds once the live voice talks', async (t) => {
  const p = phone(t);
  const answer = p.hold('calls.start');
  const started = startCall(CHAT, undefined, p.deps);
  await flush();
  setCallMuted(true);
  answer();
  await started;
  assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [CHAT, true]);
});

test('a live call that takes the place of a muted one starts unmuted, and the one before stays muted until it is over', async (t) => {
  const p = await inLiveCall(t);
  setCallMuted(true);
  const engine = Promise.withResolvers<void>();
  const answer = p.hold('calls.start');
  const started = startCall(NEXT, undefined, { ...p.deps, engine: async () => { await engine.promise; return { engine: 'codex-live' }; } });
  await flush();
  assert.deepEqual([p.inCall(), callMuted.peek()], ['call_1', true]);
  engine.resolve();
  await flush();
  assert.deepEqual([p.left, callMuted.peek()], [['call_1, hung up'], false]);
  answer();
  await started;
  assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [NEXT, false]);

  setCallMuted(true);
  await startCall(CHAT, undefined, older(p).deps);
  assert.deepEqual([realtimeChat.peek(), callMuted.peek()], [CHAT, false], 'the older realtime voice does the same');
});

test('a live call in the place of another leaves a muted conversation in a third chat muted', async (t) => {
  const p = phone(t);
  const third = p.page.start('ch_third');
  await flush();
  p.mics[0]!.resolve();
  await third;
  await startCall(CHAT, undefined, p.deps);
  setCallMuted(true);
  const muted = mutes(t);
  await startCall(NEXT, undefined, p.deps);
  await startCall(CHAT, undefined, older(p).deps);
  assert.deepEqual([voiceSessions.peek().length, realtimeChat.peek(), muted()], [1, CHAT, [true]]);
});

test('gap 5: a live voice that is over leaves a muted conversation in another chat muted, hung up or taken over', async (t) => {
  const p = phone(t);
  const third = p.page.start('ch_third');
  await flush();
  p.mics[0]!.resolve();
  await third;
  await startCall(CHAT, undefined, p.deps);
  setCallMuted(true);
  const muted = mutes(t);
  p.end();
  await flush();
  assert.deepEqual([realtimeChat.peek(), voiceSessions.peek().length, muted()], [null, 1, [true]], 'End');
  const next = older(p);
  await startCall(CHAT, undefined, next.deps);
  await flush();
  assert.equal(realtimeChat.peek(), CHAT);
  next.ends(TAKEN_OVER);
  await flush();
  assert.deepEqual([realtimeChat.peek(), voiceSessions.peek().length, muted()], [null, 1, [true]], 'another device has the call now');
  p.page.stop('ch_third');
  assert.equal(callMuted.peek(), false, 'the last voice here is over');
});

/** A start in another chat that ends before any voice of it talks. */
const elsewhere: ReadonlyArray<readonly [string, (p: ReturnType<typeof phone>) => Promise<void>]> = [
  ['found no voice', (p) => startCall(NEXT, undefined, { ...p.deps, engine: async () => null, voice: async () => false })],
  ['was hung up while its live voice connected', async (p) => {
    const answer = p.hold('calls.voiceOffer');
    const started = startCall(NEXT, undefined, p.deps);
    await flush();
    assert.equal(realtimeChat.peek(), NEXT, 'connecting');
    stopRealtime(NEXT);
    answer();
    await started;
  }],
];
for (const [how, start] of elsewhere) {
  test(`gap 5: a muted person stays muted while the conversation still opens its microphone, when a start in another chat ${how}`, async (t) => {
    const p = await inLiveCall(t);
    setCallMuted(true);
    const muted = mutes(t);
    p.voiceEnds();
    await flush();
    await start(p);
    await flush();
    p.mics[0]!.resolve();
    await flush();
    assert.deepEqual([voiceSessions.peek().map((chat) => chat.conversationId), muted()], [[CHAT], [true]]);
  });
}

test('gap 5: the same for the conversation of a start whose live voice did not connect; when it does not open either, nothing stays muted', async (t) => {
  const p = phone(t);
  p.refuse('calls.voiceOffer');
  for (const opens of [true, false]) {
    const answer = p.hold('calls.voiceOffer');
    const started = startCall(CHAT, undefined, p.deps);
    await flush();
    setCallMuted(true);
    answer();
    await flush();
    await elsewhere[0]![1](p);
    assert.equal(callMuted.peek(), true, 'its microphone still opens');
    if (opens) p.mics.at(-1)!.resolve(); else p.mics.at(-1)!.reject(new Error('The microphone is busy.'));
    await started;
    assert.deepEqual([voiceSessions.peek().length, callMuted.peek()], opens ? [1, true] : [0, false]);
    p.end();
    await flush();
  }
});

test('gap 3: a call started in another chat meanwhile is no hang-up: when the conversation does not start, a call of two goes on for the other one', async (t) => {
  const p = await inLiveCall(t);
  p.voiceEnds();
  await flush();
  await elsewhere[0]![1](p);
  p.mics[0]!.reject(new Error('The microphone is busy.'));
  await flush();
  await p.later();
  assert.deepEqual([p.left, p.inCall()], [['call_1, nobody hung up'], undefined]);
});

test('a new call starts unmuted, however the last one ended', async (t) => {
  const p = phone(t);
  setCallMuted(true);
  const started = startCall(CHAT, undefined, { ...p.deps, engine: async () => null });
  await flush();
  assert.equal(callMuted.peek(), false);
  p.mics[0]!.resolve();
  await started;
  assert.deepEqual([voiceSessions.peek().length, callMuted.peek()], [1, false]);
});

test('Mute ends with the last voice here, so a recording hears this device again; beside a live voice it stays', async (t) => {
  const p = phone(t);
  const talk = () => { const on = p.page.start(CHAT); return flush().then(() => { p.mics.at(-1)!.resolve(); return on; }); };
  await talk();
  setCallMuted(true);
  p.page.stop(CHAT);
  assert.deepEqual([voiceSessions.peek().length, callMuted.peek()], [0, false]);
  await talk();
  setCallMuted(true);
  realtimeChat.value = NEXT;
  p.page.stop(CHAT);
  assert.deepEqual([voiceSessions.peek().length, callMuted.peek()], [0, true], 'the live voice of the other chat is still muted');
  realtimeChat.value = null;
});

test('another chat\'s start on its way is not overtaken: it still counts, and the call goes on in the conversation beside it', async (t) => {
  const p = await inLiveCall(t);
  const answered = Promise.withResolvers<void>();
  let counts: boolean | undefined;
  const next = turns.inTurn(NEXT, async (still) => { await answered.promise; counts = still(); });
  p.voiceEnds();
  await flush();
  assert.equal(turns.startingChat.peek(), NEXT);
  p.mics[0]!.resolve();
  await flush();
  answered.resolve();
  await next;
  assert.deepEqual([counts, voiceSessions.peek().map((chat) => chat.conversationId), p.left], [true, [CHAT], []]);
});
