// A transiently refused change of an agent's picture must not need another call.show to reach a peer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PeerSlots, type SenderLike } from '../../../src/ui/chat/call/people-media.ts';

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
