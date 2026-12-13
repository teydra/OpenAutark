// 21.1.69 – a phone linked to another PC than the one that rang (or whose link flaps as the person accepts): only the ringing PC
// can hold the call live, so the start that answers the ring asks it (calls.start / calls.realtimeOpen `there` – the real start,
// never a first ask beside it: the opening line belongs to the start that takes the ring); another PC refuses, naming the one
// that rang, the app moves the page there (src/ui/calls/accepted-call.ts atRingingPc) and the start is asked again
// (chat/call/call-start.ts answerRing).
// Owns: these assertions. Never: audio, a runtime (test/unit/calls/call-log.test.ts has its refusal) or the app's own move (Android relay/LinkDownTest, LinksTest).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { atRingingPc } from '../../../src/ui/calls/accepted-call.ts';
import { answerRing, RING_TRIES, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { LOST_TEXT, RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { adoptPort, onNative, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

/** The phone app over its port: its 'status' (callPc: it can move the page), and its answer to 'call.pc' when `move` is given. */
async function app(done: string[], options: { callPc?: boolean; move?: 'on' | 'gave up' | 'silent' } = {}): Promise<void> {
  const channel = new MessageChannel();
  open.push(channel.port2);
  channel.port2.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as { t: string; pc?: string; callId?: string };
    if (msg.t !== 'call.pc') return;
    done.push(`app: move to ${msg.pc} for ${msg.callId}`);
    if (options.move !== 'silent') setTimeout(() => channel.port2.postMessage(JSON.stringify({ t: 'call.pc', pc: msg.pc, on: options.move !== 'gave up' })), 10);
  };
  adoptPort(channel.port1);
  const heard = new Promise<void>((resolve) => { const off = onNative('status', () => { queueMicrotask(() => off()); resolve(); }); });
  channel.port2.postMessage(JSON.stringify({ t: 'status', connected: true, ...(options.callPc ? { callPc: true } : {}) }));
  await heard;
}

const refused = (rang: string) => new RpcError({ code: 'conflict', message: 'This call rings on another PC.', details: { callId: 'call_far', rang } });

/**
 * `starts`: what each start answers – an error is thrown, a missing one succeeds. The live and realtime starts ask the runtime
 * the way startLive (calls.start) and startRealtime (calls.realtimeOpen) do, `there` included.
 */
function deps(done: string[], starts: Array<Error | undefined> = [], engine: 'live' | 'realtime' | 'free' = 'live'): TalkDeps {
  const call = (async (method: string, params: Record<string, unknown>) => {
    done.push(`${method}${params['there'] ? ' there' : ''}`);
    const fail = starts.shift();
    if (fail) throw fail;
    return {};
  }) as TalkDeps['call'];
  return {
    call,
    prepare: () => { done.push('output'); return null; },
    discard: () => { done.push('discard'); },
    engine: async () => engine === 'live' ? { engine: 'codex-live' } : null,
    live: async (conversationId, _onEnd, _output, callId, there) => { await call('calls.start', { conversationId, callId, ...(there ? { there } : {}) }); done.push(`live ${callId}`); },
    realtime: async (conversationId, _onEnd, _output, callId, there) => { await call('calls.realtimeOpen', { conversationId, callId, ...(there ? { there } : {}) }); done.push(`realtime ${callId}`); },
    realtimeOn: () => engine !== 'free',
    voice: async (_conversationId, callId) => { done.push(`voice ${callId}`); return true; },
    miss: () => undefined,
    error: () => undefined,
    move: (pc, callId) => atRingingPc(pc, callId, 200),
    pause: async () => { done.push('pause'); },
  };
}

test('the page is on another PC: it is refused there, the app moves it to the PC that rang, and the answer is asked again', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'on' });
  await answerRing('ch_a', 'call_far', deps(done, [refused('dev_server')]));
  assert.deepEqual(done, ['output', 'calls.start there', 'app: move to dev_server for call_far', 'pause', 'calls.start there', 'live call_far']);
});

test('the link flaps at the accept: the connection breaks under the ask – asked again until it is answered, no move needed', async () => {
  const done: string[] = [];
  await app(done, { callPc: true });
  await answerRing('ch_a', 'call_far', deps(done, [new Error(LOST_TEXT), refused('dev_server'), new Error(LOST_TEXT)]));
  assert.deepEqual(done, ['output', 'calls.start there', 'pause', 'calls.start there', 'app: move to dev_server for call_far', 'pause', 'calls.start there', 'pause', 'calls.start there', 'live call_far']);
});

test('the ring of the PC the page is on: asked once, nothing moved', async () => {
  const done: string[] = [];
  await app(done, { callPc: true });
  await answerRing('ch_a', 'call_here', deps(done));
  assert.deepEqual(done, ['output', 'calls.start there', 'live call_here']);
});

test('the app cannot bring the page there (no channel to that PC): after the tries the call is answered where the page is, as before', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'gave up' });
  await answerRing('ch_a', 'call_far', deps(done, Array.from({ length: RING_TRIES }, () => refused('dev_server'))));
  assert.equal(done.filter((line) => line === 'calls.start there').length, RING_TRIES);
  assert.equal(done.filter((line) => line.startsWith('app: move')).length, RING_TRIES - 1);
  assert.deepEqual(done.slice(-2), ['calls.start', 'live call_far'], 'the last start is not asked `there`: it answers here');
});

test('any other refusal (the call ended) is not asked again: the start fails as it always did and the voice conversation tries', async () => {
  const done: string[] = [];
  await app(done, { callPc: true });
  const ended = new RpcError({ code: 'conflict', message: 'The call already ended.', details: { callId: 'call_far' } });
  await answerRing('ch_a', 'call_far', deps(done, [ended]));
  assert.deepEqual(done, ['output', 'calls.start there', 'discard', 'voice call_far']);
});

test('an app that cannot move the page (older, iPhone) and a browser: answered at once, where the page is – no ask `there`', async () => {
  const done: string[] = [];
  await app(done);
  await answerRing('ch_a', 'call_far', deps(done));
  resetNativePort();
  await answerRing('ch_a', 'call_far', deps(done));
  assert.deepEqual(done, ['output', 'calls.start', 'live call_far', 'output', 'calls.start', 'live call_far']);
});

// Vera's MUST on e01d72a10: a first ask `there` answered the ring before the realtime start, so that start never saw the ring
// answered and the AI that rang no longer opened with its line. The realtime start is the one that asks – and the one that answers.
test('realtime voice: calls.realtimeOpen asks `there` and is asked again after the move – no calls.start beside it that would answer the ring first', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'on' });
  await answerRing('ch_a', 'call_far', deps(done, [refused('dev_server')], 'realtime'));
  assert.deepEqual(done, ['output', 'calls.realtimeOpen there', 'app: move to dev_server for call_far', 'pause', 'calls.realtimeOpen there', 'realtime call_far']);
});

test('the chat\'s voice conversation (no live or realtime voice): the ring is asked on the PC that rang, then the conversation takes it', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'on' });
  await answerRing('ch_a', 'call_far', deps(done, [refused('dev_server')], 'free'));
  assert.deepEqual(done, ['output', 'discard', 'calls.start there', 'app: move to dev_server for call_far', 'pause', 'calls.start there', 'voice call_far']);
});

test('realtime voice fails after the tries are used up: the voice conversation takes the call without asking the PC that rang again', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'gave up' });
  const rang = () => Array.from({ length: RING_TRIES }, () => refused('dev_server'));
  await answerRing('ch_a', 'call_far', deps(done, [...rang(), new Error('no realtime model'), ...rang()], 'realtime'));
  assert.equal(done.filter((line) => line.endsWith(' there')).length, RING_TRIES);
  assert.equal(done.filter((line) => line.startsWith('app: move')).length, RING_TRIES - 1);
  assert.deepEqual(done.slice(-3), ['calls.realtimeOpen', 'discard', 'voice call_far']);
});

test('realtime voice fails after two tries: the voice conversation\'s ask has only the one that is left (the failed start counts too)', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'gave up' });
  const starts = [refused('dev_server'), refused('dev_server'), new Error('no realtime model'), refused('dev_server'), refused('dev_server'), refused('dev_server')];
  await answerRing('ch_a', 'call_far', deps(done, starts, 'realtime'));
  assert.equal(done.filter((line) => line.endsWith(' there')).length, RING_TRIES);
  assert.equal(done.at(-1), 'voice call_far');
});

test('atRingingPc: true when the app says the page rides that PC, false when it gave up or says nothing', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'on' });
  assert.equal(await atRingingPc('dev_server', 'call_far', 200), true);
  resetNativePort();
  await app(done, { callPc: true, move: 'gave up' });
  assert.equal(await atRingingPc('dev_server', 'call_far', 200), false);
  resetNativePort();
  await app(done, { callPc: true, move: 'silent' });
  assert.equal(await atRingingPc('dev_server', 'call_far', 30), false);
  resetNativePort();
  assert.equal(await atRingingPc('dev_server', 'call_far', 30), false, 'no app: nothing to wait for');
});
