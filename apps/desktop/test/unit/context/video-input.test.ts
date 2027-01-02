// Automatic previews of new videos, not of old lines, an omitted message or a disguised voice note.
// Owns: the preview's turn budget and its JPEGs. Never: needs a desktop window or sends anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { videoInputs } from '../../../src/runtime/context/video-input.ts';
import type { HostMedia } from '../../../src/runtime/host.ts';
import { sttSetup } from '../media/stt-fixture.ts';

const videos = [1, 2, 3].map((seq) => ({ fileId: String(seq).repeat(64), seq, mime: 'video/webm' }));

function fixture(keyframes: HostMedia['keyframes']) {
  const t = sttSetup({ stt: 'off' });
  Object.assign(t.services, { paths: { ...t.services.paths, temp: t.temp.dir }, host: { ...t.services.host, media: { keyframes } } });
  return t;
}

test('one bounded look per video: newest two, small pictures with times, never at the expense of photos', async () => {
  const jobs: unknown[] = [];
  const t = fixture(async (input) => {
    jobs.push(input);
    return { durationMs: 6000, width: 640, height: 360, frames: [0, 2345].map((atMs) => ({
      atMs, scene: false, width: 384, height: 216, mime: 'image/jpeg' as const, data: Uint8Array.of(255, 216, atMs ? 1 : 0),
    })) };
  });
  try {
    const out = await videoInputs(t.services, videos, 0);
    assert.deepEqual(jobs, videos.slice(1).map(({ fileId, mime }) => ({ fileId, mime, frames: 4, adaptive: true, edge: 384 })));
    assert.deepEqual(out.map(item => item.type), ['text', 'image', 'image', 'text', 'image', 'image']);
    assert.ok(out[0].type === 'text' && out[0].text.includes('#2, file ' + videos[1].fileId + ' at 0, 2.345 s'));
    assert.ok(out[2].type === 'image' && out[2].mime === 'image/jpeg');
    assert.deepEqual([...readFileSync(out[2].path)], [255, 216, 1]);
    assert.deepEqual(await videoInputs(t.services, videos, 8), []);
    assert.equal(jobs.length, 2);
    const one = await videoInputs(t.services, videos, 7);
    assert.equal(one.length, 2);
    assert.ok(one[0].type === 'text' && one[0].text.includes('#3,'));
    assert.equal(t.calls.count, 0);
  } finally { t.temp.cleanup(); }
});

test('a busy analyzer stops the preview queue, and a failed one leaves the turn intact', async () => {
  let calls = 0;
  const t = fixture(async () => { if (++calls === 1) return new Promise<never>(() => {}); throw new Error('not readable'); });
  try {
    assert.deepEqual(await videoInputs(t.services, videos, 0, 50), []);
    assert.equal(calls, 1);
    assert.deepEqual(await videoInputs(t.services, videos.slice(0, 1), 0), []);
    assert.equal(calls, 2);
  } finally { t.temp.cleanup(); }
});
