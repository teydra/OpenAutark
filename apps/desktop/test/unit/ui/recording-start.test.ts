// 7.1.36: the recording window leaves while opening its microphone or waiting for the PC to put up the sign.
// Owns: these races in recorder.ts with a stand-in call and microphone. Never: real devices, links or sound.

import { effect, signal } from '@preact/signals';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { transformSync } from '../../../scripts/esbuild-api.mjs';

const flush = () => new Promise<void>((done) => setImmediate(done));

function windowInCall(waitForMic = false) {
  const here = signal(true);
  const calls = signal([{ callId: 'one', state: 'running' }]);
  const stopped: string[] = [];
  let release!: () => void;
  let answer!: (result: { id: string; numbered: boolean }) => void;
  let asks = 0, closed = 0, starts = 0;
  const call = async (method: string, params: { id: string }) => {
    if (method === 'calls.recordStop') { stopped.push(params.id); return {}; }
    assert.equal(method, 'calls.recordStart');
    if (++asks === 1) return new Promise((resolve) => { answer = resolve; });
    return { id: 'next', numbered: true };
  };
  class Context {
    createDynamicsCompressor() { return { connect() {} }; }
    createGain() { return { connect() {}, disconnect() {} }; }
    createMediaStreamDestination() { return { stream: {} }; }
    async resume() {}
    async close() {}
  }
  class Recorder {
    state = 'inactive';
    onstop?: () => void;
    start() { this.state = 'recording'; starts++; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  }
  const modules: Record<string, unknown> = {
    '@preact/signals': { signal, effect },
    '../chat/call/CallHeader.tsx': { inCallHere: () => here.value },
    '../chat/call/call-notices.ts': { liveCalls: calls },
    '../chat/call/call-sound.ts': { callSounds: signal(new Map()) },
    '../chat/call/voice-out.ts': { voiceOut: signal(null) },
    '../chat/call/mute.ts': { callMuted: signal(false) },
    '../lib/rpc.ts': { rpc: { call } },
    './guest-host.ts': {},
    './own-microphone.ts': { openOwnMicrophone: async () => {
      if (waitForMic) await new Promise<void>((resolve) => { release = resolve; });
      return { close() { closed++; } };
    } },
  };
  const path = resolve(import.meta.dirname, '../../../src/ui/meeting/recorder.ts');
  const req = createRequire(path);
  const out = { exports: {} };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
  Function('module', 'exports', 'require', 'AudioContext', 'MediaRecorder', code)(out, out.exports, (id: string) => modules[id] ?? req(id), Context, Recorder);
  const page = out.exports as typeof import('../../../src/ui/meeting/recorder.ts');
  return {
    ...page, here, calls, stopped, counts: () => ({ asks, closed, starts }),
    releaseMic: () => release(), lateSign: () => answer({ id: 'old', numbered: true }),
  };
}

test('hang up while the sign never answers: release the microphone, allow another recording and ignore a late answer', async () => {
  const w = windowInCall();
  const first = w.startRecording('chat', 'one', '');
  await flush();
  assert.equal(w.startingIn.peek(), 'one');
  assert.deepEqual(w.counts(), { asks: 1, closed: 0, starts: 0 });
  w.here.value = false;
  assert.equal(w.counts().closed, 1, 'closed at the tap');
  await first;
  assert.equal(w.startingIn.peek(), null);
  w.here.value = true;
  await w.startRecording('chat', 'one', '');
  w.lateSign();
  await flush();
  assert.deepEqual(w.stopped, ['old']);
  assert.equal(w.ownRecording.peek()?.id, 'next');
  w.calls.value = [];
  await flush();
  assert.deepEqual(w.counts(), { asks: 2, closed: 2, starts: 1 });
  assert.deepEqual(w.stopped, ['old', 'next']);
  assert.equal(w.ownRecording.peek(), null);
});

test('call disappears while the microphone opens: no sign, no capture, late microphone released', async () => {
  const w = windowInCall(true);
  const first = w.startRecording('chat', 'one', '');
  w.calls.value = [];
  await first;
  assert.equal(w.startingIn.peek(), null);
  w.releaseMic();
  await flush();
  assert.deepEqual(w.counts(), { asks: 0, closed: 1, starts: 0 });
});
