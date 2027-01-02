import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkRoom } from '../../../src/runtime/files/room.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const MB = 1024 * 1024;
const GB = 1024 * MB;
/** A disk with this much free; `asked` counts the looks at it. */
function disk(free: number | undefined) {
  const seen = { asked: 0 };
  return { seen, free: async () => { seen.asked += 1; return free; } };
}
const says = (message: string) => (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && error.message === message;

test('no size is too large by itself: what counts is the room on the disk, and 300 MB of it stay free', async () => {
  await checkRoom('/data', { name: 'film.mp4', size: 40 * GB }, 40 * GB, disk(41 * GB).free);
  await assert.rejects(checkRoom('/data', { name: 'film.mp4', size: 40 * GB }, 40 * GB, disk(40 * GB).free),
    says('The PC has room for 39.7 GB, and film.mp4 has 40.0 GB.'));
  await checkRoom('/data', { name: 'film.mp4', size: GB }, GB, disk(GB + 300 * MB).free);
  await assert.rejects(checkRoom('/data', { name: 'film.mp4', size: GB }, GB, disk(GB + 300 * MB - 1).free), WorkforceError);
});

test('a small file never looks at the disk, also on a full one; a disk that says nothing refuses nothing', async () => {
  const full = disk(0);
  await checkRoom('/data', { name: 'note.pdf', size: 25 * MB }, 25 * MB, full.free);
  await checkRoom('/data', { name: 'note.pdf', here: 21 * MB }, 4 * MB, full.free);
  assert.equal(full.seen.asked, 0);
  await assert.rejects(checkRoom('/data', { name: 'note.pdf', here: 21 * MB }, 4 * MB + 1, full.free), says('The PC has no more room for note.pdf.'));
  assert.equal(full.seen.asked, 1);
  await checkRoom('/data', { name: 'film.mp4', size: 40 * GB }, 40 * GB, disk(undefined).free);
});

test('a file that arrives in chunks: what lies here already has its room, only the rest is asked of the disk', async () => {
  const film = { name: 'film.mp4', size: 3 * GB, here: 2 * GB };
  await checkRoom('/data', film, 4 * MB, disk(GB + 300 * MB).free);
  // 1 GB is still to come, 0.5 GB is free for it: 2.5 GB of this file could be here.
  await assert.rejects(checkRoom('/data', film, 4 * MB, disk(GB / 2 + 300 * MB).free), says('The PC has room for 2.5 GB, and film.mp4 has 3.0 GB.'));
  // Without its size (an app from before) every chunk asks for itself.
  await checkRoom('/data', { name: 'film.mp4', here: 2 * GB }, 4 * MB, disk(304 * MB).free);
  await assert.rejects(checkRoom('/data', { name: 'film.mp4', here: 2 * GB }, 4 * MB, disk(303 * MB).free), says('The PC has no more room for film.mp4.'));
});
