// The device request and both sides of peer negotiation, with no browser or audio hardware.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openCapture } from '../../../src/shared/voice/capture.ts';
import { PeopleAudio } from '../../../src/ui/chat/call/people-audio.ts';
import { FakePeer, SDP } from '../../helpers/fake-rtc.ts';

test('only a missing default device can return no capture, and only for calls', async () => {
  const missing = new DOMException('No input device', 'NotFoundError');
  const mediaDevices = { getUserMedia: async () => { throw missing; } };
  assert.equal(await openCapture({ mediaDevices, allowMissing: true }), null);
  await assert.rejects(openCapture({ mediaDevices }), (error) => error === missing);
  await assert.rejects(openCapture({ mediaDevices, allowMissing: true, constraints: { deviceId: { exact: 'old' } } }), (error) => error === missing);
  await assert.rejects(openCapture({ allowMissing: true }), /cannot record/);
});

test('permission gate failures never proceed to the device request, even with a NotFoundError', async () => {
  let requests = 0;
  const mediaDevices = { getUserMedia: async () => { requests++; return { getTracks: () => [] }; } };
  for (const name of ['NotAllowedError', 'NotFoundError']) {
    const denied = new DOMException('Gate failed', name);
    await assert.rejects(openCapture({ allowMissing: true, mediaDevices, arm: async () => { throw denied; } }), (error) => error === denied);
  }
  assert.equal(requests, 0);
});

test('a NotFoundError during graph setup fails capture and releases the opened device', async (t) => {
  const error = new DOMException('Audio initialization failed', 'NotFoundError');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  t.after(() => { if (before) Object.defineProperty(globalThis, 'AudioContext', before); else Reflect.deleteProperty(globalThis, 'AudioContext'); });
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: class { constructor() { throw error; } } });
  let stopped = false;
  const mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped = true; } }] }) };
  await assert.rejects(openCapture({ allowMissing: true, mediaDevices, onSamples: () => {} }), (reason) => reason === error);
  assert.equal(stopped, true);
});

async function negotiate(offerer: boolean, mic: () => Promise<MediaStream | null>) {
  const peer = new FakePeer();
  const sent: string[] = [];
  const errors: unknown[] = [];
  const audio = new PeopleAudio({
    peer: () => peer,
    mic,
    micFailed: (error) => errors.push(error),
    play: () => {},
    send: async (_, data) => { sent.push(data.op); return true; },
  });
  audio.update(offerer ? 'a' : 'c', [{ id: 'b', name: 'Peer' }]);
  if (!offerer) audio.receive('b', { op: 'offer', sdp: SDP });
  await new Promise<void>((resolve) => setImmediate(resolve));
  return { audio, peer, sent, errors };
}

for (const offerer of [true, false]) {
  const side = offerer ? 'offerer' : 'answerer';
  test(`${side}: a missing microphone allows receive-only negotiation`, async () => {
    const { audio, peer, sent, errors } = await negotiate(offerer, async () => null);
    assert.deepEqual(errors, []);
    assert.deepEqual(sent, offerer ? ['offer'] : ['hello', 'answer']);
    assert.equal(peer.tracks, 0);
    assert.equal(peer.recvOnly, offerer ? 1 : 0, 'the answer reuses the offered slot');
    audio.close();
  });

  test(`${side}: refused, busy and failed microphones report the cause and never negotiate receive-only`, async () => {
    for (const name of ['NotAllowedError', 'NotReadableError', 'AbortError', 'OverconstrainedError', 'Error']) {
      const failure = new DOMException('Capture failed', name);
      const mediaDevices = { getUserMedia: async () => { throw failure; } };
      const { audio, peer, sent, errors } = await negotiate(offerer, async () => {
        const capture = await openCapture({ allowMissing: true, mediaDevices });
        return capture ? capture.stream as MediaStream : null;
      });
      assert.deepEqual(errors, [failure]);
      assert.deepEqual(sent, offerer ? [] : ['hello']);
      assert.equal(peer.recvOnly, 0);
      assert.equal(peer.closed, true);
      assert.equal(audio.link('b'), undefined);
      audio.setMuted(false);
      audio.close();
    }
  });
}

test('a stream without a working track is a capture failure', async () => {
  for (const tracks of [[], [{ readyState: 'ended', stop() {} }]]) {
    const { errors, sent, peer } = await negotiate(true, async () => ({ getAudioTracks: () => tracks, getTracks: () => tracks }) as unknown as MediaStream);
    assert.match(String(errors[0]), /microphone did not start/);
    assert.deepEqual(sent, []);
    assert.equal(peer.closed, true);
  }
});
