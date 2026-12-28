// media-piece.ts: how the complete video is cut into pieces (27.12.2026) – every piece within what one answer carries, the
// pieces together the whole asked span without a hole, and words that never call a part the whole.
// Owns: these tests. Never: asks a host.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYFRAME_LIMITS } from '../../../src/shared/api/host-bridge.ts';
import { NESTED_IMAGES } from '../../../src/runtime/engines/code-mode.ts';
import { jobsOf, PIECE_FRAMES, PIECE_MS, pieceOf, pieceView, type PieceArgs, type VideoRoute } from '../../../src/runtime/tools/builtin/media-piece.ts';

/** All pieces of `lengthMs`, each begun where the one before says. */
function pieces(lengthMs: number, args: PieceArgs, route: VideoRoute) {
  const all = [];
  for (let start = 0; start !== undefined;) {
    const piece = pieceOf({ startMs: Math.round(start * 1000), endMs: lengthMs }, args, route);
    all.push(piece);
    assert.ok(all.length < 2_000, 'it ends');
    const next = pieceView('f', args, piece, lengthMs).next as { start: number } | undefined;
    if (!next) break;
    start = next.start;
  }
  return all;
}

test('the pieces join without a hole and stay within what one answer carries', () => {
  assert.ok(NESTED_IMAGES >= PIECE_FRAMES, 'a script\'s call carries all pictures of a piece');
  const rates: PieceArgs[] = [{}, { fps: 0.1 }, { fps: 1 }, { fps: 7 }, { fps: 29.97 }, { fps: 30 }, { frames: 1 }, { frames: 12 }];
  for (const route of ['hears', 'sees', 'clip'] as const) for (const args of rates) for (const length of [100, 1_001, 820, 1_209, 1_613, 11_999, 60_000, 60_050, 60_100, 150_000]) {
    const all = pieces(length, args, route);
    const name = JSON.stringify({ route, args, length });
    assert.equal(all[0].startMs, 0, name);
    assert.equal(all.at(-1)!.endMs, length, name);
    all.forEach((piece, index) => {
      if (index) assert.equal(piece.startMs, all[index - 1].endMs, name);
      assert.ok(piece.endMs - piece.startMs <= PIECE_MS && piece.endMs > piece.startMs, name);
      assert.ok(piece.frames >= 1 && piece.frames <= (route === 'hears' ? PIECE_FRAMES : KEYFRAME_LIMITS.frames), name);
      const jobs = jobsOf(piece);
      assert.equal(jobs[0].startMs, piece.startMs, name);
      assert.equal(jobs.at(-1)!.endMs, piece.endMs, name);
      jobs.forEach((job, at) => { if (at) assert.equal(job.startMs, jobs[at - 1].endMs, name); assert.ok(job.endMs - job.startMs >= 100 && job.frames <= KEYFRAME_LIMITS.frames, name); });
      assert.equal(jobs.reduce((sum, job) => sum + job.frames, 0), piece.frames, name);
    });
  }
});

test('one picture per second is the default, never less than asked; a short video still gets twelve', () => {
  assert.deepEqual(pieceOf({ startMs: 0, endMs: 150_000 }, {}, 'hears'), { startMs: 0, endMs: 60_000, frames: 60 });
  assert.deepEqual(pieceOf({ startMs: 0, endMs: 3_000 }, {}, 'hears'), { startMs: 0, endMs: 3_000, frames: 12 });
  assert.deepEqual(pieceOf({ startMs: 0, endMs: 150_000 }, { fps: 10 }, 'hears'), { startMs: 0, endMs: 6_000, frames: 60 });
  assert.deepEqual(pieceOf({ startMs: 0, endMs: 150_000 }, {}, 'sees'), { startMs: 0, endMs: 12_000, frames: 12 });
  assert.equal(pieceOf({ startMs: 0, endMs: 150_000 }, {}, 'clip').endMs, 30_000);
});

test('each piece says where it stands: more to come, the end of the video, the end of what was asked, an unknown length', () => {
  const minute = { startMs: 0, endMs: 60_000 };
  assert.deepEqual(pieceView('f', { fps: 1, edge: 256 }, minute, 150_000), {
    piece: '0:00.0–1:00.0 of the complete video (2:30.0 long). Pieces like this still to come: 2: media.view with next gives the following one.',
    next: { file: 'f', video: true, start: 60, fps: 1, edge: 256 },
  });
  assert.deepEqual(pieceView('f', {}, minute, 60_050).next, { file: 'f', video: true, start: 59.95 }, 'length first discovered in the host');
  assert.deepEqual(pieceView('f', { end: 60 }, minute, 60_050), { piece: '0:00.0–1:00.0 of the complete video (1:00.1 long): all of the part asked for; the video goes on after it.' });
  assert.deepEqual(pieceView('f', { end: 60 }, minute, 150_000), { piece: '0:00.0–1:00.0 of the complete video (2:30.0 long): all of the part asked for; the video goes on after it.' });
  assert.deepEqual(pieceView('f', { end: 90 }, minute, 150_000).next, { file: 'f', video: true, start: 60, end: 90 });
  assert.deepEqual(pieceView('f', {}, minute, undefined), {
    piece: '0:00.0–1:00.0 of the complete video. Its length is not known; if it goes on: media.view with next gives the following one.',
    next: { file: 'f', video: true, start: 60 },
  });
});
