// 0.3.29 (task_ks3th4t1): the composer that puts the changed rectangles of a remote side tab's picture onto the picture a view
// already has (src/ui/workspace/frame-patch.ts) on a fake canvas that writes down what was drawn: a whole frame passes
// through and is held; a chain of patches that follows the held picture is drawn in order onto one canvas and comes out as a
// whole frame without `patches`; any break – a first patch that does not start at the held stamp, a gap inside the chain, a
// chain that does not end at the frame's stamp, a tab that was never held, a canvas that cannot be made or that fails – answers
// null and forgets the tab, so the feed asks for a whole picture; a new whole picture (another size) replaces the held one and
// its canvas; only the last CANVASES tabs keep a canvas, older ones are rebuilt from their JPEG; a closed tab is forgotten.
// Owns: these assertions only. Never: a DOM, a real canvas or an image.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CANVASES, COMPOSED_QUALITY, createFrameComposer, browserCanvas, type PatchCanvas } from '../../../src/ui/workspace/frame-patch.ts';
import type { SideFrame, SideFramePatch } from '../../../src/shared/model/side-view.ts';

/** One drawing of a canvas, as text: `base:<picture>`, `patch:<data>@x,y`. */
interface FakeCanvas extends PatchCanvas { id: number; ops: string[]; fail?: 'base' | 'patch' | 'jpeg' }

function rig() {
  const canvases: FakeCanvas[] = [];
  let available = true;
  let failNext: FakeCanvas['fail'];
  const composer = createFrameComposer(() => {
    if (!available) return undefined;
    const canvas: FakeCanvas = {
      id: canvases.length + 1, ops: [], fail: failNext,
      async base(data) { if (canvas.fail === 'base') throw new Error('image'); canvas.ops.push(`base:${data}`); },
      async patch(data, x, y) { if (canvas.fail === 'patch') throw new Error('image'); canvas.ops.push(`patch:${data}@${x},${y}`); },
      jpeg() { if (canvas.fail === 'jpeg') throw new Error('encode'); return `composed(${canvas.ops.join(' ')})`; },
    };
    failNext = undefined;
    canvases.push(canvas);
    return canvas;
  });
  return { composer, canvases, noCanvas: () => { available = false; }, failNext: (fail: FakeCanvas['fail']) => { failNext = fail; } };
}

const whole = (tab: string, at: number, data = `pic${at}`, width = 412, height = 780): SideFrame => ({ tab, data, width, height, at });
const step = (from: number, at: number, x = 16, y = 32): SideFramePatch => ({ from, at, x, y, width: 16, height: 16, data: `r${at}` });
const patched = (tab: string, at: number, ...steps: SideFramePatch[]): SideFrame => ({ tab, data: '', width: 412, height: 780, at, patches: steps });

test('a whole frame passes through as it is and is held for the patches after it', async () => {
  const r = rig();
  const first = whole('a', 1);
  assert.equal(await r.composer.compose('a', first), first, 'the very frame, not a copy');
  assert.equal(r.canvases.length, 0, 'a whole picture needs no canvas');
  const second = whole('a', 2, 'pic2');
  assert.equal(await r.composer.compose('a', second), second);
  assert.equal((await r.composer.compose('a', { ...whole('a', 3), patches: [] }))?.data, 'pic3', 'an empty list of patches is a whole frame');
});

test('a patch that follows the held picture is drawn on a canvas that starts from it; the result is a whole frame without patches', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1, 'base-jpeg'));
  const out = await r.composer.compose('a', patched('a', 2, step(1, 2, 48, 64)));
  assert.deepEqual(out, { tab: 'a', data: 'composed(base:base-jpeg patch:r2@48,64)', width: 412, height: 780, at: 2 });
  assert.equal('patches' in out!, false, 'patches are gone from what the view gets');
  assert.equal(COMPOSED_QUALITY, 0.92);
});

test('a chain of several rectangles is drawn in order; the next patch goes on the same canvas without loading the picture again', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1, 'base-jpeg'));
  const out = await r.composer.compose('a', patched('a', 4, step(1, 2, 0, 0), step(2, 3, 16, 0), step(3, 4, 32, 0)));
  assert.equal(out?.data, 'composed(base:base-jpeg patch:r2@0,0 patch:r3@16,0 patch:r4@32,0)');
  const next = await r.composer.compose('a', patched('a', 5, step(4, 5, 8, 8)));
  assert.equal(next?.at, 5);
  assert.equal(r.canvases.length, 1, 'the canvas is kept');
  assert.deepEqual(r.canvases[0]!.ops, ['base:base-jpeg', 'patch:r2@0,0', 'patch:r3@16,0', 'patch:r4@32,0', 'patch:r5@8,8'], 'the picture loaded once, the pixels kept between patches');
});

test('the frame\'s size and stamp stay the frame\'s own (a chain does not change them)', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 7));
  const out = await r.composer.compose('a', { ...patched('a', 8, step(7, 8)), width: 500, height: 300 });
  assert.deepEqual([out?.width, out?.height, out?.at, out?.tab], [500, 300, 8, 'a']);
});

test('a patch whose first step does not start at the held picture answers null, forgets the tab, and a whole frame starts again', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1));
  assert.equal(await r.composer.compose('a', patched('a', 6, step(5, 6))), null, 'the view lost a picture on the way');
  assert.equal(await r.composer.compose('a', patched('a', 2, step(1, 2))), null, 'even a patch that would have fitted before: the tab is forgotten');
  assert.equal(r.canvases.length, 0, 'no canvas was made for a patch that did not follow');
  assert.equal((await r.composer.compose('a', whole('a', 9)))?.at, 9);
  assert.equal((await r.composer.compose('a', patched('a', 10, step(9, 10))))?.at, 10, 'it composes again after the whole frame');
});

test('a patch for a tab never held answers null (a window that has not seen a whole picture of it)', async () => {
  const r = rig();
  assert.equal(await r.composer.compose('never', patched('never', 2, step(1, 2))), null);
  assert.equal(r.canvases.length, 0);
});

test('a gap inside the chain, a chain that ends before the frame, or one that ends after it answers null and forgets the tab', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1));
  assert.equal(await r.composer.compose('a', patched('a', 4, step(1, 2), step(3, 4))), null, 'step 2 → 3 is missing');
  await r.composer.compose('a', whole('a', 10));
  assert.equal(await r.composer.compose('a', patched('a', 12, step(10, 11))), null, 'the chain ends at 11, the frame says 12');
  await r.composer.compose('a', whole('a', 20));
  assert.equal(await r.composer.compose('a', patched('a', 21, step(20, 22))), null, 'the chain goes past the frame');
  assert.equal(await r.composer.compose('a', patched('a', 21, step(20, 21))), null, 'and the tab is forgotten after every break');
});

test('a patch that was half drawn does not leave a half picture behind: after the break the next patch is refused until a whole frame', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1));
  assert.equal(await r.composer.compose('a', patched('a', 4, step(1, 2), step(3, 4))), null);
  assert.equal(r.canvases[0]!.ops.length, 2, 'the first step was drawn on the canvas before the gap showed');
  assert.equal(await r.composer.compose('a', patched('a', 3, step(2, 3))), null, 'that canvas is not used again');
  await r.composer.compose('a', whole('a', 5, 'fresh'));
  const out = await r.composer.compose('a', patched('a', 6, step(5, 6)));
  assert.equal(out?.data, 'composed(base:fresh patch:r6@16,32)', 'a new canvas from the whole picture, nothing of the old drawing');
  assert.equal(r.canvases.length, 2);
});

test('a canvas that cannot be made (no document) or that fails to load, draw or encode answers null instead of throwing', async () => {
  const none = rig();
  await none.composer.compose('a', whole('a', 1));
  none.noCanvas();
  assert.equal(await none.composer.compose('a', patched('a', 2, step(1, 2))), null, 'no canvas');
  for (const fail of ['base', 'patch', 'jpeg'] as const) {
    const r = rig();
    await r.composer.compose('a', whole('a', 1));
    r.failNext(fail);
    assert.equal(await r.composer.compose('a', patched('a', 2, step(1, 2))), null, fail);
    assert.equal(await r.composer.compose('a', patched('a', 3, step(2, 3))), null, `${fail}: the tab is forgotten`);
    await r.composer.compose('a', whole('a', 4));
    assert.equal((await r.composer.compose('a', patched('a', 5, step(4, 5))))?.at, 5, `${fail}: and works again after a whole picture`);
  }
});

test('a new whole picture (another size) replaces the held one and the canvas of the old one', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1, 'small', 412, 780));
  await r.composer.compose('a', patched('a', 2, step(1, 2)));
  await r.composer.compose('a', whole('a', 3, 'big', 1280, 800));
  const out = await r.composer.compose('a', patched('a', 4, step(3, 4)));
  assert.equal(out?.data, 'composed(base:big patch:r4@16,32)', 'the canvas starts from the new picture, not the old one with the rectangle on it');
  assert.equal(r.canvases.length, 2);
  assert.equal(await r.composer.compose('a', patched('a', 3, step(2, 3))), null, 'a patch that continues the old picture finds the new one held');
});

test('tabs are held apart: a patch of one never lands on the picture of another', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1, 'A'));
  await r.composer.compose('b', whole('b', 1, 'B'));
  const b = await r.composer.compose('b', patched('b', 2, step(1, 2)));
  const a = await r.composer.compose('a', patched('a', 2, step(1, 2)));
  assert.equal(b?.data, 'composed(base:B patch:r2@16,32)');
  assert.equal(a?.data, 'composed(base:A patch:r2@16,32)');
  assert.equal(await r.composer.compose('b', patched('b', 3, step(1, 3))), null, 'b is at 2 now: a patch that starts at its old stamp 1 is stale');
  assert.equal((await r.composer.compose('a', patched('a', 3, step(2, 3))))?.data, 'composed(base:A patch:r2@16,32 patch:r3@16,32)', 'a is untouched by what happened to b');
});

test('only the last CANVASES tabs keep a canvas; an older tab\'s next patch is rebuilt from its JPEG, with the pixels it had', async () => {
  assert.equal(CANVASES, 2);
  const r = rig();
  for (const key of ['a', 'b', 'c']) await r.composer.compose(key, whole(key, 1, key.toUpperCase()));
  for (const key of ['a', 'b', 'c']) await r.composer.compose(key, patched(key, 2, step(1, 2)));
  assert.equal(r.canvases.length, 3, 'three tabs, three canvases made');
  // c and b are the last two pulled: they keep theirs. a's canvas was let go when c came.
  const b = await r.composer.compose('b', patched('b', 3, step(2, 3)));
  const c = await r.composer.compose('c', patched('c', 3, step(2, 3)));
  assert.equal(r.canvases.length, 3, 'b and c still have theirs');
  assert.equal(b?.data, 'composed(base:B patch:r2@16,32 patch:r3@16,32)');
  assert.equal(c?.data, 'composed(base:C patch:r2@16,32 patch:r3@16,32)');
  const a = await r.composer.compose('a', patched('a', 3, step(2, 3)));
  assert.equal(r.canvases.length, 4, 'a gets a new canvas');
  assert.equal(a?.data, 'composed(base:composed(base:A patch:r2@16,32) patch:r3@16,32)', 'built from the picture handed on last, then the new rectangle');
});

test('drop forgets a closed tab: its next patch is refused, and a drop of a tab never held is no problem', async () => {
  const r = rig();
  await r.composer.compose('a', whole('a', 1));
  r.composer.drop('a');
  r.composer.drop('never-held');
  assert.equal(await r.composer.compose('a', patched('a', 2, step(1, 2))), null);
});

test('browserCanvas: without a document (this is node) there is no canvas, so the feed asks for whole pictures', () => {
  assert.equal(browserCanvas(), undefined);
  const r = createFrameComposer();
  return r.compose('a', whole('a', 1)).then(async (frame) => {
    assert.equal(frame?.at, 1);
    assert.equal(await r.compose('a', patched('a', 2, step(1, 2))), null);
  });
});
