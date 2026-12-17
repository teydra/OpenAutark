// Closing a quest ends its to-dos one by one (runtime/tasks/quests.ts): a sibling that waits on an ended one is not
// "ready" – the close records its wait and a reopen brings it back (depends.ts). A reopened quest claims no old result.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../tools/helpers.ts';
import { renderTask } from '../../../src/runtime/context/task-text.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const mine = { assigneeId: 'ag_tom', createdBy: 'ag_tom' };

function scene(buildFirst: boolean) {
  const h = setup();
  const t = h.tasks;
  const quest = t.create({ kind: 'quest', title: 'Quest', ...mine });
  const add = (title: string) => t.create({ title, parentId: quest.id, ...mine });
  const first = add(buildFirst ? 'Build' : 'Deploy'); // the children in either order; the wait is set once both stand
  const second = add(buildFirst ? 'Deploy' : 'Build');
  const [build, deploy] = buildFirst ? [first, second] : [second, first];
  t.update(deploy.id, { dependsOn: [build.id] }, 'ag_tom');
  assert.deepEqual(t.repo.children(quest.id).map((task) => task.title), buildFirst ? ['Build', 'Deploy'] : ['Deploy', 'Build']);
  const outside = t.create({ title: 'Announce', dependsOn: [build.id], ...mine });
  const close = () => t.finish(quest.id, { status: 'done', summary: 'Wrong quest' }, HUMAN_ID);
  const reopen = () => t.update(quest.id, { status: 'open' }, HUMAN_ID);
  // the wakes that call `title` ready, in either wording: one task ("my task X waited on") or several ("ahead of them: …")
  const readyNotes = (title: string) => h.wakeRows().map((row) => String(row.note ?? '')).filter((note) => note.includes(`my task "${title}" waited on`) || (note.split('ahead of them: ')[1] ?? '').includes(`"${title}"`));
  return { h, t, quest, build, deploy, outside, close, reopen, readyNotes };
}

for (const buildFirst of [true, false]) {
  const order = buildFirst ? 'Build, Deploy' : 'Deploy, Build';

  test(`closing a quest (${order}) wakes nobody for a to-do it ends, and a reopen restores its wait`, () => {
    const s = scene(buildFirst);
    s.h.db.run('DELETE FROM wakes');
    s.close();
    assert.deepEqual(s.readyNotes('Deploy'), [], 'no false "ready" wake');
    assert.equal(s.readyNotes('Announce').length, 1, 'a task outside the quest is released');
    assert.equal(s.t.get(s.outside.id)!.status, 'open');

    s.reopen();
    assert.equal(s.t.get(s.build.id)!.status, 'open');
    const deploy = s.t.get(s.deploy.id)!;
    assert.deepEqual([deploy.status, deploy.waitingOn?.on, deploy.waitingOn?.ids], ['waiting', 'task', [s.build.id]]);

    s.h.db.run('DELETE FROM wakes');
    s.t.finish(s.build.id, { status: 'done', summary: 'Built' }, HUMAN_ID);
    assert.equal(s.t.get(s.deploy.id)!.status, 'open');
    assert.equal(s.readyNotes('Deploy').length, 1, 'ready exactly once, when Build really ends');
  });
}

test('a reopened quest no longer claims the result it was closed with', () => {
  const s = scene(true);
  s.close();
  s.reopen();
  assert.equal(s.t.get(s.quest.id)!.result, undefined);
  assert.doesNotMatch(renderTask(s.h.services, s.t.get(s.quest.id)!, 'UTC', 'Task'), /Result:|Wrong quest/);
});
