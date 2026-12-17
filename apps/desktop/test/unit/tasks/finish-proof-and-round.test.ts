// Finishing: a passed check earns "verified" only with a nonblank reference; "done" on a repeating task keeps the round's
// summary and check outcome in the thread without ending the series.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { StatusLine } from '../../../src/shared/model/chat.ts';
import { agent, center } from '../task-center/fixture.ts';

function setup() {
  const h = center({});
  h.org.add(agent('ag_lea', 'Lea', { role: 'Assistant', createdAt: 1 }));
  const lines: StatusLine[] = [];
  const line = h.tasks.line.bind(h.tasks);
  h.tasks.line = (task, item, by) => { lines.push(item); line(task, item, by); };
  const make = (extra: Record<string, unknown> = {}) => h.tasks.create({ title: 'Run the suite', assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: HUMAN_ID, ...extra });
  return { h, lines, make };
}

const check = (ref: string | undefined, passed = true) => ({ kind: 'check' as const, label: 'tests', passed, ...(ref === undefined ? {} : { ref }) });

test('a passed check with a blank reference stays unverified; a real reference verifies', () => {
  const { h, make } = setup();
  for (const ref of ['   ', '', '\t\n', undefined]) {
    const done = h.tasks.finish(make().id, { status: 'done', summary: 'Suite complete', evidence: [check(ref)] }, 'ag_lea');
    assert.equal(done.result?.verification, 'claimed_by_agent', `ref ${JSON.stringify(ref)}`);
  }
  const real = h.tasks.finish(make().id, { status: 'done', summary: 'Suite complete', evidence: [check('ok.log')] }, 'ag_lea');
  assert.equal(real.result?.verification, 'verified');
});

test('"done" on a repeating task leaves one round line with the summary, the check and its reference – the series stays open', () => {
  const { h, lines, make } = setup();
  const at = h.clock.now() + 86_400_000;
  const task = make({ at, repeat: 'daily' });
  const row = h.tasks.finish(task.id, { status: 'done', summary: 'Suite failed on login', evidence: [check('failed-test.log', false)] }, 'ag_lea');
  assert.equal(row.status, 'open');
  assert.equal(row.result, undefined);
  const round = lines.filter((item) => item.text.startsWith('Round done:'));
  assert.equal(round.length, 1);
  assert.equal(round[0]!.type, 'note');
  assert.match(round[0]!.text, /Suite failed on login/);
  assert.match(round[0]!.text, /tests: failed \(failed-test\.log\)/);
  assert.equal(round[0]!.details?.taskId, task.id);
});
