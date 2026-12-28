// A camera must really go to 720p and back to 360p, even if its sender refuses the change once.
// Owns: the sender's caps after a refused change of size. Never: real media or a network.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PeopleAudio } from '../../../src/ui/chat/call/people-audio.ts';
import { LARGE } from '../../../src/ui/chat/call/people-channel.ts';
import { LOOK_MS } from '../../../src/ui/chat/call/people-large.ts';
import { FakePeer } from '../../helpers/fake-rtc.ts';

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A call of two whose camera goes out as `line` allows; the sender refuses the next change of size. */
async function sending(t: TestContext, line = 3_000_000, startOff = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const peer = new FakePeer();
  peer.line = line;
  const audio = new PeopleAudio({
    peer: () => peer, large: true, mic: async () => { throw Error('no mic'); },
    play: () => {}, send: async () => true,
  });
  t.after(() => audio.close());
  audio.update('a', [{ id: 'b', name: 'Sam' }]);
  await settle();
  const channel = peer.channel!;
  channel.readyState = 'open';
  channel.onopen?.();
  channel.onmessage?.({ data: LARGE });
  audio.setAlone(true);
  if (!startOff) audio.setVideo({ kind: 'camera', track: {} as MediaStreamTrack, size: { width: 1280, height: 720 } });
  await settle();
  const slot = peer.slots[2];
  const rate = () => slot.parameters.encodings?.[0]?.maxBitrate;
  assert.equal(rate(), startOff ? undefined : line === 3_000_000 ? 1_700_000 : 600_000);
  const tick = async () => { t.mock.timers.tick(LOOK_MS); await settle(); };
  await tick(); // a line that carries 720p has held
  const set = slot.sender.setParameters;
  let attempts = 0;
  slot.sender.setParameters = async (value) => {
    if (++attempts === 1) throw Error('busy');
    await set(value);
  };
  return { audio, peer, channel, tick, rate, attempts: () => attempts };
}

for (const why of ['a third device', 'a thin line', 'a closed media channel']) {
  test('a refused camera downgrade is tried again without a track change: ' + why, async (t) => {
    const s = await sending(t);
    if (why === 'a third device') s.audio.setAlone(false);
    else if (why === 'a closed media channel') s.channel.close();
    else {
      s.peer.line = 900_000;
      for (let i = 0; i < 3; i++) await s.tick();
    }
    await settle();
    assert.equal(s.attempts(), 1);
    assert.equal(s.rate(), 1_700_000);
    await s.tick();
    assert.equal(s.rate(), 600_000);
    await s.tick();
    assert.equal(s.attempts(), 2, 'success ends the retries');
  });
}

test('a refused camera enlargement is tried again while the line still carries it', async (t) => {
  const s = await sending(t, 1_000_000);
  s.peer.line = 3_000_000;
  await s.tick();
  assert.deepEqual([s.attempts(), s.rate()], [1, 600_000]);
  await s.tick();
  assert.equal(s.rate(), 1_700_000);
  await s.tick();
  assert.equal(s.attempts(), 2, 'success ends the retries');
});

for (const startOff of [true, false]) {
  test('a thin line retries the small cap of ' + (startOff ? 'the first camera' : 'a camera of another size'), async (t) => {
    const s = await sending(t, 900_000, startOff);
    s.audio.setVideo({ kind: 'camera', track: {} as MediaStreamTrack, size: { width: 1920, height: 1080 } });
    await settle();
    const scale = () => s.peer.slots[2].parameters.encodings?.[0]?.scaleResolutionDownBy;
    assert.deepEqual([s.attempts(), scale()], [1, startOff ? undefined : 2]);
    await s.tick();
    assert.deepEqual([s.rate(), scale()], [600_000, 3]);
    await s.tick();
    assert.equal(s.attempts(), 2, 'success ends the retries');
  });
}

test('a refused enlargement is given up when the estimate disappears', async (t) => {
  const s = await sending(t, 1_000_000);
  s.peer.line = 3_000_000;
  await s.tick();
  delete s.peer.line;
  await s.tick(); // the queued retry can run before the next estimate
  assert.equal(s.rate(), 600_000);
  const attempts = s.attempts();
  await s.tick();
  assert.equal(s.attempts(), attempts);
});

test('a refused enlargement is given up when a third device joins', async (t) => {
  const s = await sending(t, 1_000_000);
  s.peer.line = 3_000_000;
  await s.tick();
  s.audio.setAlone(false);
  await settle();
  const attempts = s.attempts();
  await s.tick();
  assert.deepEqual([s.attempts(), s.rate()], [attempts, 600_000]);
});

test('a refused downgrade never retries on a dropped peer', async (t) => {
  const s = await sending(t);
  s.audio.setAlone(false);
  await settle();
  s.audio.close();
  await s.tick();
  assert.equal(s.attempts(), 1);
});
