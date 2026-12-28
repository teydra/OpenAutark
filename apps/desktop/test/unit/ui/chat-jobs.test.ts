// The jobs of one chat (src/ui/chat/jobs.ts): five jobs of one agent are five, a run and its task are one, work from
// elsewhere never counts, and only an open request for the person stands out – until it is answered.
// Owns: these assertions only. Never: a DOM, a store or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatJobs, foldJobs, foldStands, foldText, jobText, jobTitle } from '../../../src/ui/chat/jobs.ts';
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

test('a job that waits for the person\'s to-do is one row; an ask of its own is a row; an answered one is none', () => {
  const waits = task('t1', { status: 'waiting', waitingOn: { on: 'task', ids: ['which'], why: 'Which colour?', since: 1 } });
  const list = jobs([], [waits, ask('which'), ask('price')]);
  assert.deepEqual(list.map((job) => [job.key, job.state, job.ask]), [['t1', 'needs-you', 'which'], ['price', 'needs-you', 'price']]);
  assert.deepEqual(seen(jobs([], [waits, ask('which', { status: 'done' })])), [['t1', 'waiting']]);
});

test('a step held in the chat\'s own turn marks that turn, never a part beside it', () => {
  const part = run('run_part', undefined, { split: { id: 'sp_1', groupId: 'g_1', idx: 0, of: 1, parentRunId: 'run_1', title: 'Press' } as AgentActivity['split'] });
  const old = ask('allow', { origin: { source: 'security', label: 'Permission' } }); // an ask of an older app names no run
  assert.deepEqual(seen(jobs([run('run_1'), part], [old], 'allow')), [['run_1', 'needs-you'], ['run_part', 'working']]);
  assert.deepEqual(seen(jobs([run('run_1'), run('run_2')], [old], 'allow')), [['run_1', 'working'], ['run_2', 'working']], 'two turns here: no guess, its card stands in the chat');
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

test('two turns held in one chat are two needs, each with its own question', () => {
  const asks = [allow('first', { askedIn: HERE, askedRun: 'run_1' }), allow('second', { askedIn: HERE, askedRun: 'run_2' })];
  const list = jobs([run('run_1'), run('run_2'), run('run_3')], asks, 'first');
  assert.deepEqual(list.map((job) => [job.key, job.state, job.ask]), [['run_1', 'needs-you', 'first'], ['run_2', 'needs-you', 'second'], ['run_3', 'working', undefined]]);
});

test('an ask whose run is over still belongs to its task: the next run on it, or the task alone, needs the person', () => {
  const asked = allow('allow', { askedFor: 't1', askedRun: 'run_old' });
  assert.deepEqual(seen(jobs([run('run_new', 't1'), run('run_2', 't2')], [task('t1'), task('t2'), asked])), [['run_new', 'needs-you'], ['run_2', 'working']]);
  assert.deepEqual(jobs([], [task('t1'), asked]).map((job) => [job.key, job.state, job.ask]), [['t1', 'needs-you', 'allow']]);
});

test('one question is one row: the turn that is held, not also the to-do it made; two jobs that wait on one answer are not two needs', () => {
  const made = task('t1');
  assert.deepEqual(seen(jobs([run('run_1')], [made, allow('allow', { askedIn: HERE, askedFor: 't1', askedRun: 'run_1' })], 'allow')), [['run_1', 'needs-you']]);
  const waits = (id: string) => task(id, { status: 'waiting', waitingOn: { on: 'task', ids: ['which'], why: '', since: 1 } });
  assert.deepEqual(seen(jobs([], [waits('a'), waits('b'), ask('which')])), [['a', 'needs-you'], ['b', 'waiting']]);
});

test('work from elsewhere that only wrote here is a row without its title; a task\'s run for this chat has it', () => {
  const elsewhere = task('t1', { origin: from('chat_other'), title: 'Private plan' });
  assert.equal(jobTitle(jobs([run('run_1', 't1', { conversationId: 't1' })], [elsewhere])[0]!, HERE), undefined);
  assert.equal(jobTitle(jobs([run('run_1', 't1', { conversationId: HERE })], [elsewhere])[0]!, HERE), 'Private plan');
});

test('a row names its job: the task\'s title, not for a part, a turn in the chat itself or the task\'s own room', () => {
  const [job] = jobs([run('run_1', 't1')], [task('t1', { running: true })]);
  assert.equal(jobTitle(job!, HERE), 'Job t1');
  assert.equal(jobTitle(job!, 't1'), undefined);
  assert.equal(jobTitle(jobs([run('run_2')], [])[0]!, HERE), undefined);
  const part = run('run_3', 't1', { split: { id: 'sp_1', groupId: 'g_1', idx: 0, of: 1, parentRunId: 'run_1', title: 'Press' } });
  assert.equal(jobTitle(jobs([part], [task('t1')])[0]!, HERE), undefined);
});

test('a row says what it needs or waits on, and nothing when nothing is needed', () => {
  const words = (list: TaskView[], waitsForAi = false) => jobs([], list).map((job) => jobText(job, { tasks: new Map(list.map((one) => [one.id, one])), nameOf: (id) => id, now: NOW, waitsForAi }));
  assert.deepEqual(words([task('t1', { status: 'waiting', waitingOn: { on: 'task', ids: ['which'], why: '', since: 1 } }), ask('which', { title: 'Which colour?' })]), ['Needs you: Which colour?']);
  assert.deepEqual(words([ask('price', { title: 'Which price?' })]), ['Needs you']); // its title stands beside it already
  assert.deepEqual(words([task('t1')], true), ['Waiting for an AI model']);
  assert.match(words([task('t1', { at: NOW + 3 * 86_400_000 })])[0]!, /^Starts /);
  assert.ok(!/need/i.test(words([task('t1', { running: true }), task('t2')]).join(' ')));
});

test('waiting, paused and open jobs fold under one line; it stands alone only for a fresh pause', () => {
  const paused = (since: number) => task('p', { status: 'waiting', waitingOn: { on: 'paused', why: '', since } });
  const waiting = task('w', { status: 'waiting', waitingOn: { on: 'outside', why: 'Mail', since: 1 } });
  const { rows, folded } = foldJobs(jobs([run('run_1')], [waiting, paused(NOW - 1000), task('o')]));
  assert.deepEqual(seen(rows), [['run_1', 'working']]);
  assert.equal(foldText(folded), '3 more: 1 waiting, 1 paused, 1 open');
  assert.equal(foldText(folded, true), '1 waiting, 1 paused, 1 open');
  const banners = { ...folded[1], task: { ...folded[1].task!, title: 'Order the banners' } };
  assert.equal(foldText([banners]), 'Also paused: Order the banners', 'one job is told by its name');
  assert.equal(foldText([banners], true), 'Paused: Order the banners');
  assert.equal(foldText([]), '');
  const alone = (list: TaskView[]) => { const fold = foldJobs(jobs([], list)); return foldStands(fold.rows, fold.folded, NOW); };
  assert.equal(alone([paused(NOW - 1000)]), true);
  assert.equal(alone([paused(NOW - 3 * 86_400_000), waiting]), false);
  assert.equal(foldStands(rows, folded, NOW), true);
});
