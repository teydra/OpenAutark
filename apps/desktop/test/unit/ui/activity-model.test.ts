// The Activity page's model (src/ui/team/activity-model.ts): pages merge into one log, a live run replaces or joins it,
// the page lists newest first, and the context copies as one readable text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextText, fromPage, newestFirst, withRun } from '../../../src/ui/team/activity-model.ts';
import type { Run, RunItem } from '../../../src/shared/model/runs.ts';

const run = (id: string, startedAt: number, status = 'done') => ({ id, agentId: 'ag_1', status, startedAt }) as unknown as Run;
const item = (runId: string, id: string) => ({ id, runId }) as unknown as RunItem;

test('an older page goes in front; runs stay oldest first, items group per run', () => {
  const newer = fromPage({ runs: [run('b', 200), run('c', 300)], items: [item('b', 'i1'), item('c', 'i2'), item('b', 'i3')], before: 200 } as never);
  const log = fromPage({ runs: [run('a', 100)], items: [item('a', 'i0')], before: undefined } as never, newer);
  assert.deepEqual(log.runs.map((entry) => entry.id), ['a', 'b', 'c']);
  assert.deepEqual(log.items.get('b')?.map((entry) => entry.id), ['i1', 'i3']);
  assert.equal(log.before, undefined, 'the oldest page: nothing earlier');
});

test('a run event replaces a known run, adds a newer one and ignores one older than the loaded pages', () => {
  const log = fromPage({ runs: [run('b', 200, 'running')], items: [] } as never);
  assert.equal(withRun(log, run('b', 200, 'done')).runs[0].status, 'done');
  assert.deepEqual(withRun(log, run('c', 300)).runs.map((entry) => entry.id), ['b', 'c']);
  assert.equal(withRun(log, run('a', 100)), log, 'it belongs to a page not read yet');
});

test('the page lists the newest first and leaves the log as it is', () => {
  const runs = [run('a', 1), run('b', 2)];
  assert.deepEqual(newestFirst(runs).map((entry) => entry.id), ['b', 'a']);
  assert.deepEqual(runs.map((entry) => entry.id), ['a', 'b']);
});

test('the context copies as every part, each under a line with its title and file, its text untouched', () => {
  const text = contextText([
    { title: 'Sent on the last turn', file: '/x/last-prompt.md', text: '{"a":1}\n' },
    { title: 'Engine session', file: '/x/s.jsonl', text: 'line', cut: true },
  ]);
  assert.equal(text, '===== Sent on the last turn · /x/last-prompt.md =====\n{"a":1}\n\n\n===== Engine session · /x/s.jsonl · end of the file only =====\nline');
  assert.equal(contextText([]), '');
});
