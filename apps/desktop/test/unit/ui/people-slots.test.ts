// Track swaps, caps and media state on the two video slots of one connection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PeerSlots, type SenderLike, type SenderParameters } from '../../../src/ui/chat/call/people-media.ts';

const track = (id: string) => ({ id, readyState: 'live' }) as MediaStreamTrack;
function peer(replaceTrack: SenderLike['replaceTrack']) {
  const slots = new PeerSlots({
    addTransceiver: () => undefined,
    getTransceivers: () => [{}, {}, { replaceTrack }].map((sender) => ({ mid: null, direction: 'sendrecv', sender })),
  });
  slots.take();
  const show = (next: MediaStreamTrack | null) => slots.send({ voice: null, video: next && { kind: 'screen', track: next } });
  return { slots, show };
}

test('one refused screen switch: the new picture reaches the sender without another show', async () => {
  const sent: string[] = [];
  const { show } = peer(async (next) => {
    sent.push(next!.id);
    if (sent.length === 2) throw new Error('one refusal');
  });
  const area = track('area'), image = track('poster');
  await show(area);
  Object.assign(area, { readyState: 'ended' });
  await show(image);
  assert.deepEqual(sent, ['area', 'poster', 'poster']);
  await show(image);
  assert.equal(sent.length, 3, 'a successful retry counts');
});

for (const why of ['stopped', 'changed', 'ended', 'closed', 'persistent']) {
  test('a refused picture: ' + why, async () => {
    const sent: string[] = [];
    const image = track('poster');
    const { slots, show } = peer(async (next) => {
      sent.push(next?.id ?? 'off');
      if (next !== image) return;
      if (why === 'stopped') void show(null);
      if (why === 'changed') void show(track('film'));
      if (why === 'ended') Object.assign(image, { readyState: 'ended' });
      if (why === 'closed') slots.close();
      throw new Error('refused');
    });
    await show(track('area'));
    await show(image);
    await slots.tune(); // behind any queued change
    const last = why === 'stopped' ? ['off'] : why === 'changed' ? ['film'] : why === 'persistent' ? ['poster'] : [];
    assert.deepEqual(sent, ['area', 'poster', ...last]);
  });
}

test('both selects the screen first and a separate camera; unseen slots stay hidden', () => {
  const { slots } = peer(async () => {});
  const camera = { id: 'camera' } as MediaStream, screen = { id: 'screen' } as MediaStream;
  slots.got('camera', camera);
  slots.got('screen', screen);
  const primary = { kind: 'screen', stream: screen }, portrait = { kind: 'camera', stream: camera };
  slots.select('both', false);
  assert.deepEqual(slots.media(), { voiced: false, video: primary, extraCamera: portrait });
  slots.select('screen', false);
  assert.deepEqual(slots.media(), { voiced: false, video: primary });
  slots.select('camera', false);
  assert.deepEqual(slots.media(), { voiced: false, video: portrait });
  slots.select('off', false);
  assert.deepEqual(slots.media(), { voiced: false });
});

function sender() {
  const sent: (string | null)[] = [];
  return {
    sent, parameters: {} as SenderParameters,
    async replaceTrack(next: MediaStreamTrack | null) { sent.push(next?.id ?? null); },
    getParameters: () => ({ encodings: [{}] }),
    async setParameters(value: SenderParameters) { this.parameters = value; },
  };
}

function twoPictures() {
  const camera = sender(), screen = sender();
  const slots = new PeerSlots({
    addTransceiver: () => undefined,
    getTransceivers: () => [{}, camera, screen].map((sender) => ({ mid: null, direction: 'sendrecv', sender })),
  });
  slots.take();
  const video = { kind: 'screen' as const, track: track('slides'), size: { width: 2560, height: 1440 } };
  const extraCamera = { kind: 'camera' as const, track: track('face'), size: { width: 1280, height: 720 } };
  return { slots, camera, screen, both: { voice: null, video, extraCamera } };
}

test('adding a screen shrinks even a large camera; stopping either leaves the other attached', async (t) => {
  const { slots, camera, screen, both } = twoPictures();
  t.after(() => slots.close());
  slots.enlarge(true);
  const solo = { voice: null, video: both.extraCamera };
  await slots.send(solo);
  const large = [{ maxBitrate: 1_700_000, maxFramerate: 30, scaleResolutionDownBy: 1 }];
  assert.deepEqual(camera.parameters.encodings, large);
  await slots.send(both);
  assert.deepEqual(camera.parameters.encodings, [{ maxBitrate: 250_000, maxFramerate: 10, scaleResolutionDownBy: 4 }]);
  assert.deepEqual(screen.parameters.encodings, [{ maxBitrate: 1_500_000, maxFramerate: 8, scaleResolutionDownBy: 2 }]);
  await slots.send(solo);
  assert.deepEqual(camera.parameters.encodings, large);
  assert.deepEqual(camera.sent, ['face']);
  assert.deepEqual(screen.sent, ['slides', null]);
  await slots.send(both);
  await slots.send({ voice: null, video: both.video });
  assert.deepEqual(camera.sent, ['face', null]);
  assert.deepEqual(screen.sent, ['slides', null, 'slides']);
  await slots.send(both);
  await slots.send({ voice: null, video: null });
  assert.deepEqual(camera.sent, ['face', null, 'face', null]);
  assert.deepEqual(screen.sent, ['slides', null, 'slides', null]);
});

test('a refused camera swap cannot skip the screen stop or count as a successful swap', async (t) => {
  const { slots, camera, screen, both } = twoPictures();
  t.after(() => slots.close());
  await slots.send(both);
  const solo = { voice: null, video: { ...both.extraCamera, track: track('other') } };
  const replace = camera.replaceTrack;
  camera.replaceTrack = async () => { throw new Error('refused'); };
  await slots.send(solo);
  assert.deepEqual(screen.sent, ['slides', null]);
  camera.replaceTrack = replace;
  await slots.send(solo);
  assert.deepEqual(camera.sent, ['face', 'other']);
});

test('a refused screen cap does not leave the companion camera large', async (t) => {
  const { slots, camera, screen, both } = twoPictures();
  t.after(() => slots.close());
  slots.enlarge(true);
  await slots.send({ voice: null, video: both.extraCamera });
  screen.setParameters = async () => { throw new Error('refused'); };
  await slots.send(both);
  assert.equal(camera.parameters.encodings?.[0]?.['maxBitrate'], 250_000);
});
