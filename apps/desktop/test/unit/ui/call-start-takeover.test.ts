// 7.1.13: the voice a start began with does not connect, the page's voice conversation takes the call over (call-start.ts free,
// besideHolder), and there the link to the PC stays away: that start is given up too, and nobody talks in the call the PC opened
// or took for it. This device leaves it once the link is back, and says that nobody hung up (`dropped`), so a call of two people
// goes on for the other one. Here the conversation that takes over is the real one (composer/pwa-conversation.ts).
// Owns: these assertions only. Never: audio, a microphone or a runtime.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import { joinCall, startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { LiveFailed, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { START_ASK_MS } from '../../../src/ui/chat/call/start-turn.ts';
import { PageConversation, type PageConversationDeps } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { LOST_TEXT, NOT_SENT_PHONE, RpcError } from '../../../src/ui/lib/rpc-error.ts';

const CHAT = 'ch_takeover01';
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

afterEach(async () => { stopRealtime(); rpc.status.value = 'connecting'; await flush(); });

/** A phone and its PC. The link goes away under the first `breaks`, which the PC still got; `beside`: this call runs with another person's device in it. */
function phone(breaks: string, options: { live?: boolean; beside?: string; noMic?: boolean } = {}) {
  rpc.status.value = 'open';
  let broken = false;
  let inCall: string | undefined; // this device's call on the PC
  const opened: string[] = [];
  const left: Array<{ callId: string; dropped?: true }> = []; // the leaves the PC took
  const said: string[] = []; // what the person reads
  let mics = 0;
  const open = () => { if (!inCall) { inCall = options.beside; if (!inCall) opened.push(inCall = `call_${opened.length + 1}`); } return inCall; };
  const pc = (method: string, params: { callId?: string; dropped?: true }): unknown => {
    if (method === 'calls.start') return { callId: open(), holder: options.beside ? 'device:dev_ben' : 'device:dev_phone', ...(options.beside ? { joined: true } : {}) };
    if (method === 'calls.realtimeOpen') { open(); return { sessionId: 's_1' }; }
    if (method === 'calls.live') return { calls: [inCall ?? options.beside].filter(Boolean).map((callId) => ({ callId, conversationId: CHAT, state: 'running' })) };
    if (method === 'chats.get') return { id: CHAT, title: 'Chat' };
    if (method === 'calls.end') {
      if (!inCall || params.callId !== inCall) throw new RpcError({ code: 'forbidden', message: 'This device is not in the call.' });
      left.push({ callId: inCall, ...(params.dropped ? { dropped: true } : {}) });
      inCall = undefined;
    }
    return { ok: true };
  };
  const call = staying((async (method: string, params: { callId?: string } = {}) => {
    if (rpc.status.peek() !== 'open') throw new RpcError({ code: 'unavailable', message: NOT_SENT_PHONE });
    if (method !== breaks || broken) return pc(method, params);
    broken = true;
    pc(method, params);
    rpc.status.value = 'closed';
    throw new RpcError({ code: 'unavailable', message: LOST_TEXT });
  }) as unknown as typeof rpc.call);
  const page = new PageConversation({
    rpc: { call, on: () => () => undefined, onOpen: () => () => undefined },
    holdTopic: () => () => undefined,
    capture: {
      openMicrophone: async () => { mics++; if (options.noMic) throw new Error('No microphone here.'); return { stream: {} as MediaStream, close: () => undefined }; },
      upload: async () => ({ id: 'f'.repeat(64) }), now: () => 1,
    },
    speech: { speak: () => undefined, cancel: () => undefined },
    wakeLock: async () => ({ release: () => undefined }),
    onHide: () => () => undefined,
    microphoneProblem: () => undefined,
    publish: () => undefined,
    after: () => () => undefined,
    newId: () => 'id_1',
  } as unknown as PageConversationDeps);
  const deps: TalkDeps = {
    call,
    prepare: () => null,
    discard: () => undefined,
    engine: async () => (options.live ? { engine: 'codex-live' } : null),
    // the PC opened the call, then the media leg's own question is what the link goes away under
    live: async (conversationId) => {
      const { callId } = await call('calls.start', { conversationId });
      await call('calls.voiceOffer', { callId, sdp: 'v=0' }).catch((error: Error) => { throw new LiveFailed(error.message, callId); });
    },
    realtime: async (conversationId) => { await call('calls.realtimeOpen', { conversationId }); },
    realtimeOn: () => true,
    voice: (conversationId, callId) => page.start(conversationId, callId).then(() => true, (error: Error) => { said.push(error.message); return false; }),
    microphone: async () => { if (options.noMic) throw new Error('No microphone here.'); return { close: () => undefined }; },
    miss: () => undefined,
    error: () => undefined,
    move: async () => true,
    pause: async () => undefined,
  };
  return { deps, page, opened, left, said, mics: () => mics, inCall: () => inCall };
}

for (const [name, breaks, options, start, longest, callId] of [
  ['a new call whose live voice did not connect', 'calls.voiceOffer', { live: true }, (deps: TalkDeps) => startCall(CHAT, undefined, deps), START_ASK_MS, 'call_1'],
  ['a new call whose realtime voice the PC opened, the answer lost', 'calls.realtimeOpen', {}, (deps: TalkDeps) => startCall(CHAT, undefined, deps), START_ASK_MS, 'call_1'],
  ['a Join beside another person\'s device', 'chats.get', { beside: 'call_ben' }, (deps: TalkDeps) => joinCall(CHAT, 'call_ben', deps), DROP_GRACE_MS, 'call_ben'],
] as const) {
  test(`the link stays away under the voice that takes over ${name}: the person reads it, and this device leaves the call once the link is back`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const p = phone(breaks, options);
    let done = false;
    void start(p.deps).catch(() => undefined).then(() => { done = true; });
    await flush();
    assert.deepEqual([done, p.inCall()], [false, callId], 'the PC has this device in the call, the start waits for the link');
    t.mock.timers.tick(longest);
    await flush();
    assert.deepEqual([done, p.page.active, p.left], [true, false, []]);
    assert.equal(p.said.length, 1);
    assert.match(p.said[0]!, /the call did not start here/);
    rpc.status.value = 'open';
    await flush();
    assert.deepEqual(p.left, [{ callId, dropped: true }], 'left once, and nobody hung up');
    assert.equal(p.inCall(), undefined);
  });
}

test('a link that is back in time: the voice conversation has the call the live voice opened, and nothing is left', async () => {
  const p = phone('calls.voiceOffer', { live: true });
  const start = startCall(CHAT, undefined, p.deps);
  await flush();
  rpc.status.value = 'open';
  await start;
  await flush();
  assert.deepEqual([p.page.active, p.opened, p.left, p.said, p.mics()], [true, ['call_1'], [], [], 1]);
  p.page.stop(CHAT);
  await flush();
  assert.deepEqual(p.left, [{ callId: 'call_1' }], 'the person\'s own hang-up is one');
});

test('7.1.16: a Join whose microphone fails asks the PC for nothing, and the person reads why', async () => {
  const p = phone('', { beside: 'call_ben', noMic: true });
  await assert.rejects(joinCall(CHAT, 'call_ben', p.deps), /No microphone here/);
  await flush();
  assert.deepEqual([p.inCall(), p.left, p.said, p.mics()], [undefined, [], [], 0]);
});

test('a Join whose microphone fails only for the voice itself: this device leaves as one that dropped out, the other person talks on', async () => {
  const p = phone('', { beside: 'call_ben', noMic: true });
  await joinCall(CHAT, 'call_ben', { ...p.deps, microphone: async () => ({ close: () => undefined }) });
  await flush();
  assert.deepEqual([p.said, p.left], [['No microphone here.'], [{ callId: 'call_ben', dropped: true }]]);
});
