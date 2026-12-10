// 21.1.69 – a phone linked to another PC than the one that rang: only the ringing PC can hold the call live, so the page has
// the app move it there before it answers (src/ui/calls/accepted-call.ts atRingingPc, chat/call/call-start.ts answerRing).
// Owns: these assertions. Never: audio, a runtime, or the app's own move (Android relay/LinkDownTest).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { atRingingPc } from '../../../src/ui/calls/accepted-call.ts';
import { answerRing, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { adoptPort, onNative, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

/** The phone app over its port: its 'status' (callPc: it can move the page), and its answer to 'call.pc' when `move` is given. */
async function app(done: string[], options: { callPc?: boolean; move?: 'answers' | 'silent' } = {}): Promise<void> {
  const channel = new MessageChannel();
  open.push(channel.port2);
  channel.port2.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as { t: string; pc?: string };
    if (msg.t !== 'call.pc') return;
    done.push(`move to ${msg.pc}`);
    if (options.move !== 'silent') setTimeout(() => { done.push('moved'); channel.port2.postMessage(JSON.stringify({ t: 'call.pc', pc: msg.pc })); }, 20);
  };
  adoptPort(channel.port1);
  const heard = new Promise<void>((resolve) => { const off = onNative('status', () => { queueMicrotask(() => off()); resolve(); }); });
  channel.port2.postMessage(JSON.stringify({ t: 'status', connected: true, ...(options.callPc ? { callPc: true } : {}) }));
  await heard;
}

function deps(done: string[]): TalkDeps {
  return {
    call: (async (method: string) => { done.push(method); return {}; }) as TalkDeps['call'],
    prepare: () => { done.push('output'); return null; },
    discard: () => undefined,
    engine: async () => ({ engine: 'codex-live' }),
    live: async (_conversationId, _onEnd, _output, callId) => { done.push(`live ${callId}`); },
    realtime: async () => undefined,
    realtimeOn: () => true,
    voice: async () => true,
    miss: () => undefined,
    error: () => undefined,
  };
}

const calls = [{ callId: 'call_far', pc: 'dev_server' }, { callId: 'call_here' }];

test('answering a ring from another PC: the audio output in the tap, then the page moves there, only then the call starts', async () => {
  const done: string[] = [];
  await app(done, { callPc: true });
  await answerRing('ch_a', 'call_far', calls, deps(done));
  assert.deepEqual(done, ['output', 'move to dev_server', 'moved', 'live call_far']);
});

test('a ring of the PC the page is on: nothing asked of the app', async () => {
  const done: string[] = [];
  await app(done, { callPc: true });
  await answerRing('ch_a', 'call_here', calls, deps(done));
  assert.deepEqual(done, ['output', 'live call_here']);
});

test('an app that cannot move the page (older, iPhone) and a browser: answered at once, where the page is', async () => {
  const done: string[] = [];
  await app(done);
  await answerRing('ch_a', 'call_far', calls, deps(done));
  resetNativePort();
  await answerRing('ch_a', 'call_far', calls, deps(done));
  assert.deepEqual(done, ['output', 'live call_far', 'output', 'live call_far']);
});

test('an app that never answers does not hold the call back for ever', async () => {
  const done: string[] = [];
  await app(done, { callPc: true, move: 'silent' });
  await atRingingPc('dev_server', 30);
  assert.deepEqual(done, ['move to dev_server']);
});
