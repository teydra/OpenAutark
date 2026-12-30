// What a count of the output says when it comes late or in another order (playback.ts, 10.1.56). A phone under load answers
// getStats slowly, just while Android moves the sound; a wrong "heard again" lets the runtime repeat lost words into silence.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LegAudio, LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import { LOOK_MS, PlaybackWatch, SOON_MS } from '../../../src/ui/chat/call/playback.ts';

const settle = () => new Promise((done) => setImmediate(done));

function rig() {
  let now = 10_000;
  let on = true;
  const told: string[] = [];
  const audio = { paused: false, srcObject: {} } as unknown as LegAudio & { paused: boolean };
  /** Its samples are what the output had taken when the count was asked for; it comes when the test says so. */
  const line = () => {
    const waiting: Array<() => void> = [];
    const pc = { samples: 0, slow: false, waiting, getStats: () => new Promise((done) => {
      const count = [{ type: 'inbound-rtp', kind: 'audio', totalSamplesReceived: pc.samples }];
      if (pc.slow) waiting.push(() => done(count)); else done(count);
    }) };
    return pc;
  };
  const watch = new PlaybackWatch({
    now: () => now, plays: () => on, repair: () => { audio.paused = false; },
    changed: (still) => { told.push(still ? 'silent' : 'heard'); },
  });
  return {
    told, audio, line, cut: (off: boolean) => { on = !off; },
    async tick(pc: ReturnType<typeof line>, ms: number) { now += ms; watch.tick(pc as unknown as LegPeer, audio); await settle(); },
  };
}

/** A voice that played, then broke and was restarted, but whose output takes nothing any more. */
async function brokeAndStays() {
  const r = rig();
  const pc = r.line();
  await r.tick(pc, 0);
  pc.samples = 100;
  await r.tick(pc, LOOK_MS);
  pc.slow = true;
  return { ...r, pc };
}

test('a count asked for before the player broke, that comes after the restart, does not say heard', async () => {
  const { pc, tick, audio, told } = await brokeAndStays();
  pc.samples = 120;
  await tick(pc, LOOK_MS);
  audio.paused = true;
  await tick(pc, 50);
  pc.waiting.shift()!();
  await settle();
  pc.waiting.shift()!();
  await settle();
  pc.slow = false;
  await tick(pc, SOON_MS);
  assert.deepEqual(told, ['silent']);
  pc.samples = 130;
  await tick(pc, SOON_MS);
  assert.deepEqual(told, ['silent', 'heard']);
});

test('the first count after a restart is only compared with, also when the second one comes before it', async () => {
  const { pc, tick, audio, told } = await brokeAndStays();
  pc.samples = 120;
  audio.paused = true;
  await tick(pc, 50);
  await tick(pc, SOON_MS);
  const [first, second] = pc.waiting;
  second();
  await settle();
  first();
  await settle();
  assert.deepEqual(told, ['silent']);
});

test('what the output took before a cut, a pause or on the old connection does not say heard', async () => {
  for (const how of ['cut', 'pause', 'new connection']) {
    const { pc, tick, audio, told, cut, line } = await brokeAndStays();
    pc.slow = false;
    audio.paused = true;
    await tick(pc, 50); // restarted, compared with 100
    pc.samples = 140;
    let now = pc;
    if (how === 'cut') cut(true);
    if (how === 'pause') audio.paused = true;
    if (how === 'new connection') now = line();
    await tick(now, 50);
    cut(false);
    audio.paused = false;
    for (let i = 0; i < 4; i++) await tick(now, SOON_MS);
    assert.deepEqual(told, ['silent'], how);
    now.samples += 10;
    await tick(now, SOON_MS);
    assert.deepEqual(told, ['silent', 'heard'], how);
  }
});
