// The file visit belongs to a rest, not to the scheduler. Only the two words of the stop carry it.
// Owns: what is left on disk as the lane stops. Never: chooses when the files may move.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { WorkStateFile } from '../../../src/runtime/wakes/work-state.ts';
import type { WorkState } from '../../../src/shared/model/launch.ts';
import { FakeTimers } from '../chat/harness.ts';
import { setup } from '../dispatcher/fakes.ts';
import { tempDir } from '../store/helpers.ts';

test('the last file time replaces the first even with no change in agent work', async (t) => {
  const { services, db, clock } = setup();
  const dir = tempDir();
  t.after(() => dir.cleanup());
  bindWorkStop(services, new WorkStop({ services: () => services }));
  const here = { id: 'dev_here', name: 'here', kind: 'pc', role: 'home', fingerprint: 'fp_here', publicKey: 'key_here',
    addresses: [], caps: {}, status: 'online', self: true };
  new DevicesRepo(db).upsert(here as Parameters<DevicesRepo['upsert']>[0]);
  const early = clock.now() + 60_000, late = early + 60_000, due = late + 60_000;
  for (const [first, last, removed] of [[early, late, false], [undefined, early, false], [late, undefined, false], [early, late, true]] as const) {
    const work = new WorkStateFile(services, dir.dir, { timers: new FakeTimers() });
    const read = async (): Promise<WorkState> => JSON.parse(await readFile(work.file, 'utf8'));
    work.report(due);
    await work.flush();
    assert.equal((await read()).filesAt, undefined, 'a normal start forgets the previous stop');
    await work.stop(first);
    assert.equal((await read()).filesAt, first);
    assert.equal((await read()).next, due);
    if (removed) setRemovedHere(db, { key: 'key_here', at: 1, by: 'key_other' }, clock.now());
    await work.last(due, last);
    const word = await read();
    assert.equal(word.filesAt, removed ? undefined : last);
    assert.equal(word.next, removed ? null : due);
    assert.equal(word.open, false);
  }
});
