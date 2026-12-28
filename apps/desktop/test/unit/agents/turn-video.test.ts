// A newly attached video in the actual engine input: small photos only for a turn allowed to see them.
// Owns: the handoff from delta to engine. Never: needs a window, calls a model or writes outside a test folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTurn, planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { tempDir } from '../store/helpers.ts';
import { setup } from './fixture.ts';

test('a chat video preview reaches the chosen vision model but never a hidden or text-only turn', async () => {
  const temp = tempDir('wf-turn-video-');
  try {
    const h = setup({ images: true });
    const plan = (await planTurn(h.services, h.request()))!;
    const fileId = 'a'.repeat(64);
    const videos = [{ fileId, mime: 'video/webm', seq: 7 }];
    const caps = { vision: true };
    const data = Uint8Array.of(255, 216, 1);
    let runs = 0;
    const keyframes = async () => {
      runs++;
      return { durationMs: 2000, width: 640, height: 360, frames: [{ atMs: 1000, scene: false, data, mime: 'image/jpeg', width: 384, height: 216 }] };
    };
    Object.assign(h.services, { paths: { ...h.services.paths, temp: temp.dir }, host: { media: { keyframes } },
      catalog: { get: () => ({ model: h.routed().model, caps }) } });
    Object.assign(h.context, { delta: () => ({ text: 'Watch this video', images: [], videos, lastSeq: 7 }) });
    const turn = async (hidden = false) => (await buildTurn(h.services, { ...plan, imagesHidden: hidden }, h.request(), h.route, [])).input;
    const input = await turn();
    assert.deepEqual(input.map(item => item.type), ['text', 'text', 'image']);
    assert.match(JSON.stringify(input[1]), /Video preview #7/);
    const image = input[2];
    assert.ok(image.type === 'image');
    assert.deepEqual(readFileSync(image.path), Buffer.from(data));
    assert.deepEqual((await turn(true)).map(item => item.type), ['text']);
    caps.vision = false;
    assert.deepEqual((await turn()).map(item => item.type), ['text']);
    assert.equal(runs, 1);
  } finally { temp.cleanup(); }
});
