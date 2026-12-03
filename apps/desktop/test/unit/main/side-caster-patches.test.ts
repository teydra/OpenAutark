// 0.3.29 (task_ks3th4t1): the patch logic of the caster (src/main/side-driver/caster.ts + frame-diff.ts) on a fake DevTools
// debugger, a manual clock and a fake codec that gives made-up pixels for a picture's text: without a codec every picture goes
// whole and unnumbered; with one each picture passed on is numbered and, when one small rectangle changed since the picture
// before, carries it (base = that picture's number) next to the whole picture. Sequences (numbers run on, an identical picture
// keeps the chain, a picture dropped in the 100 ms slot never takes a number), loss (an unreadable picture, a codec that throws,
// a cast that ends and starts again), dimension changes, the fallback to the whole picture (too large, too long, a codec that
// cannot cut) and the rest after pictures too different to patch (a video) – and what none of it may do: take the whole
// picture away, which always travels with the news.
// Owns: these assertions only. Never: Electron, a real JPEG, real timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAST_FRAME_GAP_MS, PATCH_REST_MS, SideCaster, WHOLES_BEFORE_REST } from '../../../src/main/side-driver/caster.ts';
import { SideTab } from '../../../src/main/side-driver/tab.ts';
import type { DecodedFrame, FrameCodec } from '../../../src/main/side-driver/frame-diff.ts';
import type { SideCastUpdate } from '../../../src/shared/model/side-view.ts';
import { FakeContents } from './side-driver-fakes.ts';

const TAB = 'web-1234';
const W = 160, H = 160;

function manual() {
  const clock = { now: 50_000 };
  let seq = 0;
  const pending = new Map<number, { fn: () => void; at: number }>();
  return {
    clock,
    set: (fn: () => void, ms: number) => { const id = ++seq; pending.set(id, { fn, at: clock.now + ms }); return id; },
    clear: (id: unknown) => { pending.delete(id as number); },
    advance(ms: number) {
      const end = clock.now + ms;
      for (;;) {
        const next = [...pending].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        clock.now = next[1].at;
        pending.delete(next[0]);
        next[1].fn();
      }
      clock.now = end;
    },
  };
}

type Dots = Array<[number, number]>;

/** A made-up picture of `w` x `h` whose pixels are 0 but for the listed (x, y) – and a cut-out JPEG that names its rectangle. */
function picture(dots: Dots = [], w = W, h = H, cut: DecodedFrame['jpeg'] = (rect) => `cut(${rect.x},${rect.y},${rect.width},${rect.height})`): DecodedFrame {
  const pixels = new Uint8Array(w * h * 4);
  for (const [x, y] of dots) pixels[(y * w + x) * 4] = 255;
  return { width: w, height: h, pixels, jpeg: cut };
}
/** Two dots in far corners: against any picture without them (or with other ones) the change is the whole picture. */
const spread = (n: number): Dots => [[n, n], [W - 1 - n, H - 1 - n]];

function rig() {
  const timers = manual();
  const contents = new FakeContents(timers.clock);
  const tab = new SideTab(TAB, contents, { now: () => timers.clock.now, person: () => {} });
  const updates: SideCastUpdate[] = [];
  const pictures = new Map<string, DecodedFrame | undefined | 'throws'>();
  const decoded: string[] = [];
  /** A screencast frame's text: the name, padded to the length of a real picture (a patch must be clearly shorter than the whole). */
  const padded = (name: string) => name.padEnd(400, 'A');
  const plain = (data: string) => data.replace(/A{300,}$/, '');
  const codec: FrameCodec = {
    decode(data) {
      decoded.push(plain(data));
      const made = pictures.get(data);
      if (made === 'throws') throw new Error('decoder gone');
      return made;
    },
  };
  const make = (frames?: FrameCodec) => new SideCaster({
    tab: (id) => (id === TAB ? tab : undefined), keep: () => {}, release: () => {}, send: (update) => { updates.push(update); },
    now: () => timers.clock.now, setTimer: timers.set, clearTimer: timers.clear, ...(frames ? { frames } : {}),
  });
  let session = 0;
  const emit = (name: string, made?: DecodedFrame | undefined | 'throws') => {
    pictures.set(padded(name), made);
    contents.debugger.emit('Page.screencastFrame', { sessionId: ++session, data: padded(name), metadata: { deviceWidth: 1280, deviceHeight: 800, offsetTop: 0, pageScaleFactor: 1 } });
  };
  /** The page gives a picture; the clock moves on by the slot first so it goes straight on. */
  const shoot = (name: string, made?: DecodedFrame | undefined | 'throws', gap = CAST_FRAME_GAP_MS) => { timers.advance(gap); emit(name, made); };
  const frames = () => updates.map((update) => update.frame).filter(<T>(frame: T | undefined): frame is T => frame !== undefined).map((frame) => ({ ...frame, data: plain(frame.data) }));
  const last = () => frames().at(-1)!;
  return { timers, contents, updates, decoded, make, codec, shoot, emit, frames, last, padded };
}

test('without a codec every picture goes whole and unnumbered – a runtime then takes no patch from it', async () => {
  const r = rig();
  await r.make().cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', picture([[3, 3]]));
  assert.equal(r.frames().length, 2);
  for (const frame of r.frames()) assert.equal('seq' in frame || 'patch' in frame, false);
  assert.equal(r.decoded.length, 0);
});

test('with a codec: the first picture is numbered 1 and has no patch; the whole picture always travels with the news', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  assert.deepEqual(r.last(), { data: 'P1', seq: 1, meta: { deviceWidth: 1280, deviceHeight: 800, offsetTop: 0, pageScaleFactor: 1, zoom: 1 } });
});

test('sequence: each next picture is numbered on and its patch names the picture before; the patch is the changed rectangle on the 16 px grid', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', picture([[20, 40]]));
  r.shoot('P3', picture([[20, 40], [100, 120]]));
  const [one, two, three] = r.frames();
  assert.deepEqual([one!.seq, two!.seq, three!.seq], [1, 2, 3]);
  assert.equal(one!.patch, undefined);
  assert.deepEqual(two!.patch, { base: 1, x: 16, y: 32, width: 16, height: 16, data: 'cut(16,32,16,16)' });
  assert.deepEqual(three!.patch, { base: 2, x: 96, y: 112, width: 16, height: 16, data: 'cut(96,112,16,16)' }, 'against the picture before, not against the first');
  assert.deepEqual([one!.data, two!.data, three!.data], ['P1', 'P2', 'P3'], 'the whole pictures are all there');
});

test('a picture identical to the one before has no patch, takes a number, and the next patch names that number', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture([[5, 5]]));
  r.shoot('P2', picture([[5, 5]]));
  r.shoot('P3', picture([[5, 5], [70, 70]]));
  const [, two, three] = r.frames();
  assert.deepEqual([two!.seq, two!.patch], [2, undefined]);
  assert.deepEqual([three!.seq, three!.patch?.base], [3, 2], 'the chain goes on through the identical picture');
});

test('loss: a picture the 100 ms slot did not let through never takes a number – the next one patches against the last one passed on', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.timers.advance(CAST_FRAME_GAP_MS);
  r.emit('P2', picture([[10, 10]]));
  r.timers.advance(10);
  r.emit('P3', picture([[10, 10], [50, 50]])); // within the slot: waits …
  r.emit('P4', picture([[10, 10], [50, 50], [90, 90]])); // … and the newest takes its place
  r.timers.advance(CAST_FRAME_GAP_MS);
  assert.deepEqual(r.frames().map((frame) => frame.data), ['P1', 'P2', 'P4'], 'P3 was dropped by the slot');
  assert.deepEqual(r.frames().map((frame) => frame.seq), [1, 2, 3], 'no number is lost with it');
  assert.equal(r.decoded.includes('P3'), false, 'a picture that is not passed on is not even decoded');
  // against P2 the changes of P3 and P4 are one rectangle: the dots (50,50) and (90,90)
  assert.deepEqual(r.frames()[2]!.patch, { base: 2, x: 48, y: 48, width: 48, height: 48, data: 'cut(48,48,48,48)' });
});

test('a picture the codec cannot read has no patch and breaks the chain: the next one has none either, the one after patches again', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', undefined);
  r.shoot('P3', picture([[1, 1]]));
  r.shoot('P4', picture([[1, 1], [80, 80]]));
  const f = r.frames();
  assert.deepEqual(f.map((frame) => frame.seq), [1, 2, 3, 4], 'all are numbered and sent whole');
  assert.deepEqual(f.map((frame) => frame.patch?.base), [undefined, undefined, undefined, 3]);
  assert.deepEqual(f.map((frame) => frame.data), ['P1', 'P2', 'P3', 'P4']);
});

test('a codec that throws costs the patch only – the whole picture still goes, and the cast carries on', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', 'throws');
  r.shoot('P3', picture([[1, 1]]));
  r.shoot('P4', picture([[1, 1], [80, 80]]));
  assert.deepEqual(r.frames().map((frame) => frame.data), ['P1', 'P2', 'P3', 'P4'], 'the picture of a throwing decode is not lost');
  assert.equal(r.frames()[1]!.patch, undefined);
  assert.equal(r.frames()[2]!.patch, undefined, 'its successor has nothing to compare with');
  assert.equal(r.frames()[3]!.patch?.base, 3);
});

test('a cutter that throws (the rectangle\'s jpeg) sends the whole picture alone, and that picture is the base of the next one', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  const cutter = () => { throw new Error('encoder gone'); };
  r.shoot('P1', picture());
  r.shoot('P2', picture([[1, 1]], W, H, cutter));
  r.shoot('P3', picture([[1, 1], [90, 90]]));
  assert.equal(r.frames()[1]!.patch, undefined);
  assert.equal(r.frames()[1]!.data, 'P2');
  assert.equal(r.frames()[2]!.patch?.base, 2);
});

test('dimension change: a picture of another size has no patch, and the one after it patches against the new size', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', picture([], 128, 160));
  r.shoot('P3', picture([[20, 20]], 128, 160));
  r.shoot('P4', picture([[20, 20]], 160, 128));
  assert.deepEqual(r.frames().map((frame) => frame.patch?.base), [undefined, undefined, 2, undefined]);
  assert.deepEqual(r.frames()[2]!.patch, { base: 2, x: 16, y: 16, width: 16, height: 16, data: 'cut(16,16,16,16)' });
  assert.deepEqual(r.frames().map((frame) => frame.seq), [1, 2, 3, 4]);
});

test('fallback: a change over half the picture, or a patch that is not clearly shorter, is not sent as a patch – the whole picture is', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  const wide: Dots = [];
  for (let y = 0; y < 100; y += 10) wide.push([0, y], [159, y]); // all of the width, 96 rows once aligned: over half
  r.shoot('P1', picture());
  r.shoot('P2', picture(wide));
  r.shoot('P3', picture([...wide, [60, 100]])); // a small change after a big one
  r.shoot('P4', picture([...wide, [60, 100], [60, 60]], W, H, () => 'x'.repeat(5000)));
  const f = r.frames();
  assert.equal(f[1]!.patch, undefined, 'over half of the area');
  assert.equal(f[1]!.data, 'P2');
  assert.equal(f[2]!.patch?.base, 2, 'a small change after a big one patches against the big one');
  assert.equal(f[3]!.patch, undefined, 'a patch of 5000 characters for a picture of 400');
  assert.equal(f[3]!.data, 'P4');
});

test('rest: WHOLES_BEFORE_REST pictures in a row too different to patch stop the comparing for PATCH_REST_MS, then it starts anew', async () => {
  assert.equal(WHOLES_BEFORE_REST, 3);
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('V1', picture());
  r.shoot('V2', picture(spread(0))); // too different: 1
  r.shoot('V3', picture(spread(1))); // 2
  r.shoot('V4', picture(spread(2))); // 3 → rest
  assert.equal(r.decoded.length, 4, 'four pictures read so far');
  const restStart = r.timers.clock.now;
  r.shoot('V5', picture(spread(3)));
  r.shoot('V6', picture(spread(4)));
  assert.equal(r.decoded.length, 4, 'nothing was read during the rest – a video costs main\'s thread nothing');
  assert.deepEqual(r.frames().slice(-2).map((frame) => [frame.seq, frame.patch]), [[5, undefined], [6, undefined]], 'still numbered, whole, no patch');
  r.timers.advance(PATCH_REST_MS - (r.timers.clock.now - restStart) + 1);
  r.shoot('V7', picture([[2, 2]]), 0);
  assert.equal(r.decoded.length, 5, 'the comparing is back');
  assert.equal(r.last().patch, undefined, 'the picture before it was not kept, so this one has nothing to compare with');
  r.shoot('V8', picture([[2, 2], [100, 100]]));
  assert.equal(r.last().patch?.base, 7, 'and the next one is patched again');
});

test('rest: a patch in between resets the count – two too different pictures, a patch, two too different pictures never rest', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('S0', picture());
  r.shoot('S1', picture(spread(0))); // 1
  r.shoot('S2', picture(spread(1))); // 2
  r.shoot('S3', picture([...spread(1), [80, 80]])); // a small change: a patch → 0
  assert.equal(r.last().patch?.base, 3);
  r.shoot('S4', picture(spread(2))); // 1
  r.shoot('S5', picture(spread(3))); // 2
  assert.equal(r.decoded.length, 6, 'every picture was read: no rest began');
  assert.equal(r.last().patch, undefined);
});

test('rest: an identical picture also resets the count (nothing changed is no video)', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('S0', picture());
  r.shoot('S1', picture(spread(0))); // 1
  r.shoot('S2', picture(spread(1))); // 2
  r.shoot('S3', picture(spread(1))); // identical → 0
  r.shoot('S4', picture(spread(2))); // 1
  r.shoot('S5', picture(spread(3))); // 2
  assert.equal(r.decoded.length, 6);
});

test('rest: after a rest the count begins from zero – three more too different pictures are read before the next rest', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('A0', picture());
  for (let i = 0; i < 3; i++) r.shoot(`A${i + 1}`, picture(spread(i))); // 3 too different → rest
  assert.equal(r.decoded.length, 4);
  r.timers.advance(PATCH_REST_MS + 1);
  r.shoot('B0', picture(), 0);
  for (let i = 0; i < 3; i++) r.shoot(`B${i + 1}`, picture(spread(i)));
  assert.equal(r.decoded.length, 8, 'B0 … B3 were read: the count was not left over from before');
  r.shoot('B4', picture(spread(5)));
  assert.equal(r.decoded.length, 8, 'and now it rests again');
});

test('a cast that ends and starts again numbers from 1 and has nothing to patch against', async () => {
  const r = rig();
  const caster = r.make(r.codec);
  await caster.cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.shoot('P2', picture([[1, 1]]));
  await caster.cast({ tab: TAB, on: false });
  assert.equal(caster.watched(TAB), false);
  await caster.cast({ tab: TAB, on: true });
  r.shoot('Q1', picture([[1, 1], [90, 90]]));
  r.shoot('Q2', picture([[1, 1], [90, 90], [30, 30]]));
  const f = r.frames();
  assert.deepEqual(f.map((frame) => frame.seq), [1, 2, 1, 2], 'the numbering began again');
  assert.equal(f[2]!.patch, undefined, 'a patch against a picture of the cast before would be wrong');
  assert.equal(f[3]!.patch?.base, 1);
});

test('a frame without text data takes no number and does not disturb the chain', async () => {
  const r = rig();
  await r.make(r.codec).cast({ tab: TAB, on: true });
  r.shoot('P1', picture());
  r.timers.advance(CAST_FRAME_GAP_MS);
  r.contents.debugger.emit('Page.screencastFrame', { sessionId: 99, data: 12345, metadata: {} });
  r.contents.debugger.emit('Page.screencastFrame', { sessionId: 100, metadata: {} });
  r.shoot('P2', picture([[1, 1]]));
  assert.deepEqual(r.frames().map((frame) => frame.seq), [1, 2]);
  assert.equal(r.frames()[1]!.patch?.base, 1);
});
