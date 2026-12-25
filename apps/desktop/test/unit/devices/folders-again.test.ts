// Synced folders that go on after a long break, over the sync itself (devices/folders/service.ts): a device that was off for
// weeks while the change list was tidied, and databases whose rows went with migration 149. Fake mesh, real folders on disk
// (folders-rig.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql as gone } from '../../../src/runtime/db/migrations/149-folder-files-gone.ts';
import { sql as again } from '../../../src/runtime/db/migrations/153-folder-files-again.ts';
import { FILES, MEMBERS } from '../../../src/runtime/devices/folders/store.ts';
import { KEEP_GONE_MS, pruneGone } from '../../../src/runtime/devices/sync/prune.ts';
import { calm, down, mesh, pieces, places, up, type Device } from './folders-rig.ts';

/** The change list is tidied as if five weeks had passed; how many lines of the folders went. */
function tidied(device: Device): number {
  const { db, services, clock } = device.pc.h;
  const count = () => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM feed WHERE gone = 1 AND kind IN (?, ?)', [MEMBERS, FILES])!.n;
  const before = count();
  pruneGone(db, services.numbers!, clock.now() + KEEP_GONE_MS + 7 * 24 * 60 * 60_000);
  return before - count();
}

test('apart while both sides changed and deleted, and the list was tidied as after five weeks: every edit of both sides is there afterwards', async (t) => {
  const { net, all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('stays.md', 's').write('theirs.md', 'one').write('mine.md', 'one').write('both.md', 'one').write('gone.md', 'one').write('gone but changed.md', 'one');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  await a.folders.end(id, 'c'); // its lines are removals from now on
  await calm(a, b, c);
  a.write('after.md', 'a'); // the newest line always stays
  await calm(a, b, c);

  down(net);
  a.write('theirs.md', 'a, week 1').write('both.md', 'a, week 2').remove('gone.md').remove('gone but changed.md');
  b.write('mine.md', 'b, week 3').write('both.md', 'b, week 4').write('gone but changed.md', 'b, week 5').write('new.md', 'made on b');
  await calm(a, b);
  assert.ok(tidied(a) > 0, 'the removals of the member that left are gone from the list');
  tidied(b);
  up(net);
  await calm(a, b, c);

  for (const device of [a, b]) {
    assert.deepEqual(device.conflicts().sort(), ['both.md', 'gone but changed.md']);
    assert.deepEqual(['theirs.md', 'mine.md', 'new.md', 'gone.md', 'stays.md'].map((rel) => device.read(rel)), ['a, week 1', 'b, week 3', 'made on b', undefined, 's']);
    assert.deepEqual((await device.folders.list())[0].members.map((one) => one.name).sort(), ['a', 'b'], 'the one that left does not come back');
  }
  assert.deepEqual([a.read('both.md'), b.read('both.md'), b.read('gone but changed.md')], ['a, week 2', 'b, week 4', 'b, week 5']);
  assert.deepEqual([c.engines.length, c.read('gone.md'), c.read('theirs.md')], [0, 'one', 'one']);
});

test('the rows went with an update (149) while the folder stayed set up: it goes on by itself, asks only where the two differ, and loses nothing', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  a.write('same.md', 'same').write('sub/also.md', 'also').write('a.md', 'one').write('b.md', 'one');
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  for (const both of [false, true]) { // first one PC is updated, later the other one too
    for (const device of both ? [a, b] : [a]) {
      device.pc.detach();
      await device.folders['turn'];
      device.pc.h.db.exec(gone);
      device.pc.h.db.exec(again);
    }
    if (both) { a.write('a.md', 'changed on a'); b.write('only-b.md', 'new on b'); }
    net.calls.length = 0;
    for (const device of both ? [a, b] : [a]) device.pc.restart();
    up(net);
    await calm(a, b);
    for (const device of [a, b]) {
      assert.deepEqual([device.read('same.md'), device.read('sub/also.md'), device.read('b.md')], ['same', 'also', 'one']);
      assert.deepEqual((await device.folders.list()).map((folder) => folder.members.map((one) => [one.name, one.waiting, one.hold])), [[['a', 0, undefined], ['b', 0, undefined]]]);
    }
    if (!both) { assert.deepEqual([a.conflicts(), a.tree(), pieces(net).length], [[], b.tree(), 0]); continue; }
    assert.deepEqual([a.read('only-b.md'), a.read('a.md'), b.read('a.md')], ['new on b', 'changed on a', 'one']);
    assert.deepEqual([a.conflicts(), b.conflicts()], [['a.md'], ['a.md']], 'nobody can know any more which one is newer');
  }
});
