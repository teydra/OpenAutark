// A quest reopens as it was (runtime/tasks/quests.ts, changes.ts): the to-dos its close ended keep what they need to come
// back, however they are edited meanwhile; closing and reopening answer with the to-dos as they are then.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

const HOUR = 3600_000;

function scene() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const mine = { assigneeId: 'ag_tom', createdBy: 'ag_tom' };
  const quest = h.tasks.create({ kind: 'quest', title: 'Launch', ...mine });
  const todo = h.tasks.create({ title: 'Publish', parentId: quest.id, ...mine });
  h.tasks.pause(todo.id, HUMAN_ID);
  const close = () => h.tasks.finish(quest.id, { status: 'done', summary: 'Later' }, HUMAN_ID);
  const reopen = () => h.tasks.update(quest.id, { status: 'open' }, HUMAN_ID);
  const rename = (title: string) => h.tasks.update(todo.id, { title }, HUMAN_ID);
  const now = () => h.tasks.get(todo.id)!;
  return { ...h, mine, quest, todo, close, reopen, rename, now };
}

test('a paused to-do edited the day after its quest closed is still paused when the quest reopens', () => {
  const s = scene();
  s.close();
  s.clock.advance(25 * HOUR);
  s.rename('Publish later');
  const kept = s.now().ledger.changes!.length;
  s.reopen();
  assert.deepEqual([s.now().status, s.now().waitingOn?.on], ['waiting', 'paused']);
  assert.equal(kept, 2, 'the close and this edit, nothing older');
  s.clock.advance(25 * HOUR);
  s.rename('Publish');
  assert.equal(s.now().ledger.changes!.length, 1, 'open again, the close entry ages out like any other');
});

test('ten edits of a paused to-do in a closed quest do not push its pause out of the log', () => {
  const s = scene();
  s.close();
  for (let i = 0; i < 12; i++) { s.clock.advance(1000); s.rename(`Publish ${i}`); }
  const kept = s.now().ledger.changes!.length;
  s.reopen();
  assert.deepEqual([s.now().status, s.now().waitingOn?.on], ['waiting', 'paused']);
  assert.equal(kept, 11, 'ten edits and the close');
});

test('closing and reopening a quest answer with its to-dos as they are then', () => {
  const s = scene();
  assert.equal(s.close().steps[0]!.status, 'dropped');
  assert.equal(s.reopen().steps[0]!.status, 'waiting');
});

for (const gone of ['finished', 'removed'] as const) {
  test(`a to-do whose predecessor was ${gone} while its quest was closed reopens free, not waiting on it`, () => {
    const s = scene();
    const build = s.tasks.create({ title: 'Build', ...s.mine });
    const deploy = s.tasks.create({ title: 'Deploy', parentId: s.quest.id, dependsOn: [build.id], ...s.mine });
    s.close();
    if (gone === 'removed') s.tasks.remove(build.id, HUMAN_ID);
    else s.tasks.finish(build.id, { status: 'done', summary: 'Built' }, HUMAN_ID);
    s.reopen();
    assert.equal(s.tasks.get(deploy.id)!.status, 'open');
  });
}
