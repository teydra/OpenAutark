// Research 50 G and I: a marked region stays the same pixels through the note and its media: reference, and never
// runs past the picture's edge.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referencedPart } from '../../../src/runtime/tools/builtin/media-common.ts';
import { mediaSegmentTools } from '../../../src/runtime/tools/builtin/media-segments.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { MediaRegion } from '../../../src/shared/model/media.ts';
import { png } from './fixtures.ts';
import { mediaSetup } from './setup.ts';

async function mark(width: number, height: number, region: MediaRegion) {
  const s = mediaSetup();
  try {
    s.h.services.paths = { ...s.h.services.paths, data: s.temp.dir };
    const file = await s.put(png(width, height), 'still.png');
    s.attach(s.chat.id, file);
    const ctx: ToolContext = {
      agent: s.h.org.require('ag_ada'), runId: 'run_1', conversationId: s.chat.id, mode: 'general', services: s.h.services,
      signal: new AbortController().signal, status() {},
    };
    const out = await mediaSegmentTools[0].run({ fileId: file.id, text: 'Line', region }, ctx);
    const part = (out.structured as { parts: Array<{ ref: string; regionPx: MediaRegion; ffmpeg: string }> }).parts[0];
    return { ...part, referenced: referencedPart(part.ref, s.media.get(file.id)!)?.regionPx };
  } finally {
    s.temp.cleanup();
  }
}

test('a one-pixel strip keeps its pixels in the note and in the media: reference', async () => {
  for (const [width, height, region] of [
    [3840, 2160, { x: 10, y: 20, width: 1, height: 100 }],
    [30000, 2000, { x: 12345, y: 7, width: 1, height: 1 }],
  ] as const) {
    const part = await mark(width, height, region);
    assert.deepEqual(part.regionPx, region, part.ref);
    assert.deepEqual(part.referenced, region, part.ref);
  }
});

test('a region ending at the right and lower edge stays inside the picture', async () => {
  const part = await mark(100, 100, { x: 0.125, y: 0.125, width: 0.875, height: 0.875 });
  const inside = { x: 13, y: 13, width: 87, height: 87 };
  assert.deepEqual(part.regionPx, inside);
  assert.deepEqual(part.referenced, inside);
  assert.match(part.ffmpeg, /-vf crop=87:87:13:13$/);
});
