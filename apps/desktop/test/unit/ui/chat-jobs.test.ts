// The jobs of one chat (src/ui/chat/jobs.ts): five jobs of one agent are five, a run and its task are one, work from
// elsewhere never counts, and only an open request for the person stands out – until it is answered.
// Owns: these assertions only. Never: a DOM, a store or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatJobs } from '../../../src/ui/chat/jobs.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';

const NOW = 1_790_000_000_000;
const HERE = 'chat_here';
const from = (chat: string) => ({ source: `chat:${chat}` }) as TaskView['origin'];
let age = 0;
const task = (id: string, patch: Partial<TaskView> = {}): TaskView => ({
  id, kind: 'todo', title: `Job ${id}`, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'ag_mia',
  priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: ++age, updatedAt: age, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false,
  origin: from(HERE), ...patch,
});
const ask = (id: string, patch: Partial<TaskView> = {}) => task(id, { assigneeKind: 'human', assigneeId: undefined, ...patch });
const run = (runId: string, taskId?: string, patch: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_mia', runId, note: '', startedAt: 1, chats: [HERE], ...(taskId ? { taskId } : {}), ...patch });
const jobs = (runs: AgentActivity[], tasks: TaskView[], held?: string) => chatJobs({ chatId: HERE, runs, tasks: new Map(tasks.map((one) => [one.id, one])), now: NOW, ...(held ? { held } : {}) });
const seen = (list: ReturnType<typeof jobs>) => list.map((job) => [job.key, job.state]);

test('five jobs of one agent are five, each with its own run and task', () => {
  const ids = ['t1', 't2', 't3', 't4', 't5'];
  const list = jobs(ids.map((id) => run(`run_${id}`, id)), ids.map((id) => task(id, { running: true })));
  assert.deepEqual(list.map((job) => [job.run?.runId, job.task?.id]), ids.map((id) => [`run_${id}`, id]));
  assert.ok(list.every((job) => job.state === 'working'));
});

test('work from another chat, quests, finished work and the person\'s own reminders are no jobs of this chat', () => {
  assert.deepEqual(jobs([], [
    task('other', { origin: from('chat_other') }), task('none', { origin: undefined }), task('quest', { kind: 'quest' }),
    task('done', { status: 'done' }), task('dropped', { status: 'dropped' }), ask('mine', { createdBy: 'human' }), ask('later', { at: NOW + 5 * 86_400_000 }),
    ask('elsewhere', { origin: from('chat_other') }),
  ]), []);
});

test('a held step of a job is that job, in front, and leads to its ask; answered, the job just works', () => {
  const work = [task('t1', { running: true }), task('t2', { running: true })];
  const runs = [run('run_1', 't1'), run('run_2', 't2')];
  const asked = ask('allow', { ledger: { askedFor: 't2' } as TaskView['ledger'] });
  const list = jobs(runs, [...work, asked]);
  assert.deepEqual(seen(list), [['run_2', 'needs-you'], ['run_1', 'working']]);
  assert.equal(list[0]!.ask, 'allow');
  assert.deepEqual(seen(jobs(runs, [...work, { ...asked, status: 'done' }])), [['run_1', 'working'], ['run_2', 'working']]);
});

const allow = (id: string, ledger: TaskView['ledger']) => ask(id, { origin: { source: 'security', label: 'Permission' }, ledger });
const partOf = (runId: string, taskId?: string) => run(runId, taskId, { split: { id: `sp_${runId}`, groupId: 'g_1', idx: 0, of: 2, parentRunId: 'run_1', title: 'Press' } });

test('an ask marks the run it names: a held part alone, never its agent\'s own turn or the part beside it', () => {
  const work = task('t1', { running: true });
  const runs = [run('run_1', 't1'), partOf('run_a', 't1'), partOf('run_b', 't1')];
  const list = jobs(runs, [work, allow('allow', { askedFor: 't1', askedRun: 'run_b' })]);
  assert.deepEqual(seen(list), [['run_b', 'needs-you'], ['run_1', 'working'], ['run_a', 'working']]);
  assert.equal(list[0]!.ask, 'allow');
  const own = jobs(runs, [work, allow('allow', { askedFor: 't1', askedRun: 'run_1' })]);
  assert.deepEqual(seen(own), [['run_1', 'needs-you'], ['run_a', 'working'], ['run_b', 'working']]);
});

test('one question is one row: the turn that is held, not also the to-do it made; two jobs that wait on one answer are not two needs', () => {
  const made = task('t1');
  assert.deepEqual(seen(jobs([run('run_1')], [made, allow('allow', { askedIn: HERE, askedFor: 't1', askedRun: 'run_1' })], 'allow')), [['run_1', 'needs-you']]);
  const waits = (id: string) => task(id, { status: 'waiting', waitingOn: { on: 'task', ids: ['which'], why: '', since: 1 } });
  assert.deepEqual(seen(jobs([], [waits('a'), waits('b'), ask('which')])), [['a', 'needs-you'], ['b', 'waiting']]);
});
