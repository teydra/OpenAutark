// The short progress line of a job in its chat (runtime/chat/glance.ts): the helper is asked only when somebody looks,
// something new was said and its own pause is over; it reads what the workers and their parts said, never a tool's output or
// work the chat's people may not read; a number is the worker's, this PC's count or marked as an estimate; without a helper,
// or when it fails, the line keeps the run's own step, and the log says why.
// Owns: these assertions only. Never: an engine, a timer or a real helper.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import { chatOrigin } from '../../../src/shared/model/origin.ts';
import { FAIL_MS, FIRST_MS, lookAt, type GlanceServices } from '../../../src/runtime/chat/glance.ts';
import { accepted } from '../../../src/runtime/chat/glance-answer.ts';
import { allActivity, chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { keepHeard } from '../../../src/runtime/knowledge/acl.ts';
import { personActivity } from '../../../src/runtime/people/events.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { agent, harness } from './harness.ts';

const MIN = 60_000;
type Asked = Parameters<StructuredRunner>[0];

function setup(people: string[] = []) {
  const h = harness();
  h.org.add(agent('ag_mia', 'Mia'));
  h.org.add(agent('ag_ben', 'Ben'));
  for (const id of people) h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Anna', 'active', 0, 0)`, [id]);
  const chat = h.chats.create({ agentIds: ['ag_mia'], ...(people.length ? { people } : {}), createdBy: 'human', title: 'Website' });
  const asked: Asked[] = [];
  let answer: () => unknown = () => ({ jobs: [], next: 2 });
  const s = h.services as unknown as GlanceServices & { splitHelper?: StructuredRunner | false; splits?: unknown };
  s.splitHelper = async (request) => { asked.push(request); return { text: '', structured: answer(), by: 'helper' }; };
  const running: AgentActivity[] = [];
  /** A run at work in the chat for `forMs`, as the dispatcher reports it. */
  const work = (runId: string, patch: Partial<AgentActivity> = {}, forMs = 5 * MIN) => {
    h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, task_id, trigger, status, started_at) VALUES (?, 'ag_mia', ?, ?, 'message', 'running', ?)`,
      [runId, patch.conversationId ?? chat.id, patch.taskId ?? null, h.clock.now() - forMs]);
    running.push({ agentId: 'ag_mia', runId, conversationId: chat.id, note: '', step: 'Reading form.tsx', startedAt: h.clock.now() - forMs, ...patch });
    h.bus.emit('agent.activity', { active: [...running] });
  };
  let seq = 0;
  const item = (runId: string, kind: string, name: string, data: unknown) => {
    seq++;
    h.db.run('INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [`ri_${seq}`, runId, seq, kind, name, JSON.stringify(data), h.clock.now()]);
  };
  const says = (runId: string, text: string) => item(runId, 'note', 'Update', { text, commentary: true });
  const live = chatLiveOf(h.bus)!;
  const glance = (runId: string, chatId = chat.id) => live.of(chatId).find((run) => run.runId === runId)?.glances;
  const jobs = (...list: Array<Record<string, unknown>>) => {
    answer = () => ({ jobs: list.map((entry, at) => ({ job: `J${at + 1}`, stage: null, done: null, total: null, unit: null, percent: null, ...entry })), next: 3 });
  };
  return { h, s, chat, asked, running, work, item, says, live, glance, jobs, answers: (fn: () => unknown) => { answer = fn; }, look: (chatId = chat.id) => lookAt(s, chatId) };
}

test('a look asks one small question for all jobs of the chat, and each gets its own line', async () => {
  const f = setup();
  f.work('run_a');
  f.work('run_b');
  f.says('run_a', 'The form works on a phone now, testing it.');
  f.says('run_b', '3 of 5 pages are written.');
  f.jobs({ show: 'stage', stage: 'testing the mobile form.' }, { show: 'count', done: 3, total: 5, unit: 'pages' });
  assert.equal(await f.look(), true);
  assert.equal(f.asked.length, 1);
  assert.equal(f.asked[0]!.effort, 'low');
  assert.equal(f.asked[0]!.allowPaid, false, 'never on an account billed per use');
  assert.deepEqual(f.glance('run_a'), [{ chatId: f.chat.id, stage: 'testing the mobile form' }]);
  assert.deepEqual(f.glance('run_b'), [{ chatId: f.chat.id, done: 3, total: 5, unit: 'pages' }]);
});

test('it reads the chat and what the workers said, never a tool call, its output or another run', async () => {
  const f = setup();
  f.h.chats.send({ conversationId: f.chat.id, authorId: 'human', authorKind: 'human', body: 'Please build the booking page.' });
  f.work('run_a');
  f.item('run_a', 'tool_call', 'shell.exec', { args: { command: 'type SECRET_COMMAND' } });
  f.item('run_a', 'tool_result', 'shell.exec', { ok: true, output: 'SECRET_OUTPUT' });
  f.item('run_a', 'note', 'thinking', { text: 'SECRET_THOUGHT' });
  f.says('run_a', 'The calendar is in, the form is next.');
  f.h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status) VALUES ('run_far', 'ag_ben', 'chat_far', 'message', 'running')`);
  f.says('run_far', 'SECRET_ELSEWHERE');
  await f.look();
  const { prompt, system } = f.asked[0]!;
  assert.match(prompt, /Please build the booking page/);
  assert.match(prompt, /Newest note: The calendar is in, the form is next\./);
  assert.doesNotMatch(prompt + system, /SECRET_/);
  assert.ok(prompt.length < 4000, 'a small question');
});

test('nobody looks: nothing is asked, however much is said; a young or silent run asks nothing either', async () => {
  const f = setup();
  f.work('run_a');
  for (let at = 0; at < 20; at++) f.says('run_a', `Step ${at}`);
  assert.equal(f.asked.length, 0);
  const young = setup();
  young.work('run_a', {}, FIRST_MS - 1);
  young.says('run_a', 'I look at the files.');
  assert.equal(await young.look(), false);
  const silent = setup();
  silent.work('run_a');
  assert.equal(await silent.look(), false);
  assert.equal(await silent.look('chat_nowhere'), false);
  assert.equal(young.asked.length + silent.asked.length, 0);
});

test('its own pause holds, nothing new costs no question and keeps the line, and the first look after a while catches up', async () => {
  const f = setup();
  f.work('run_a');
  f.says('run_a', 'I test the form.');
  f.jobs({ show: 'stage', stage: 'Testing the form' });
  assert.equal(await f.look(), true);
  f.says('run_a', 'The form is done, now the calendar.');
  f.h.clock.advance(MIN);
  assert.equal(await f.look(), false, 'the helper said: in 3 minutes');
  f.h.clock.advance(2 * MIN + 1);
  f.jobs({ show: 'stage', stage: 'Building the calendar' });
  assert.equal(await f.look(), true);
  assert.equal(f.glance('run_a')![0]!.stage, 'Building the calendar');
  for (let minute = 0; minute < 20; minute++) { f.h.clock.advance(MIN); assert.equal(await f.look(), false); }
  assert.equal(f.asked.length, 2, 'twenty minutes of looking without news');
  assert.equal(f.glance('run_a')![0]!.stage, 'Building the calendar', 'the line still holds');
  f.h.clock.advance(60 * MIN);
  assert.equal(f.glance('run_a'), undefined, 'nobody looked for an hour: the run\'s own step again');
  f.says('run_a', 'The calendar is in, the texts are next.');
  f.jobs({ show: 'stage', stage: 'Writing the texts' });
  assert.equal(await f.look(), true, 'the first look asks at once');
  assert.equal(f.glance('run_a')![0]!.stage, 'Writing the texts');
});

test('two windows that look at the same moment ask once', async () => {
  const f = setup();
  f.work('run_a');
  f.says('run_a', 'I test the form.');
  assert.deepEqual(await Promise.all([f.look(), f.look()]), [true, false]);
  assert.equal(f.asked.length, 1);
});

test('progress a part made reaches the line without a word to the person', async () => {
  const f = setup();
  f.work('run_a');
  for (const id of ['run_p1', 'run_p2']) f.h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status) VALUES (?, 'ag_mia', NULL, 'split', 'running')`, [id]);
  const part = (idx: number, title: string, status: string, runId?: string) => ({ id: `spl_${idx}`, idx, title, status, runs: 1, ...(runId ? { run: { id: runId } } : {}) });
  const group = (first: string) => ({ id: 'sgr_1', splits: [part(1, 'Home page', first, 'run_p1'), part(2, 'Prices page', 'running', 'run_p2'), part(3, 'Contact page', 'queued')] });
  let now = group('running');
  f.s.splits = { list: (query: { parentRunId?: string }) => (query.parentRunId === 'run_a' ? [now] : []) } as never;
  f.says('run_p2', 'The price table fits on a phone.');
  f.jobs({ show: 'count', done: 0, total: 3, unit: 'pages' });
  assert.equal(await f.look(), true, 'the worker itself said nothing');
  assert.match(f.asked[0]!.prompt, /Counted: 0 of 3 parts done[\s\S]*Part "Prices page" \(running\): The price table fits on a phone\./);
  now = group('done');
  f.h.clock.advance(4 * MIN);
  f.jobs({ show: 'count', done: 1, total: 3, unit: 'pages' });
  assert.equal(await f.look(), true, 'a part that ended is news');
  assert.deepEqual(f.glance('run_a'), [{ chatId: f.chat.id, done: 1, total: 3, unit: 'pages' }]);
});

test('a large group keeps even its last part in a compact question', async () => {
  const f = setup();
  f.work('run_a');
  const splits = Array.from({ length: 100 }, (_, idx) => ({ id: `spl_${idx}`, idx, title: `Part ${idx + 1} of the book`, status: 'running' }));
  f.s.splits = { list: () => [{ id: 'sgr_1', splits }] } as never;
  assert.equal(await f.look(), true);
  assert.match(f.asked[0]!.prompt, /Part 100/);
  assert.ok(f.asked[0]!.prompt.length < 5000);
});

test('a count shows only as a worker wrote it or this PC counted it; a percentage nobody wrote is an estimate', () => {
  const said = (...notes: string[]) => ({ notes });
  const count = (done: number, total: number, extra = {}) => ({ show: 'count', done, total, ...extra });
  assert.deepEqual(accepted(count(3, 5, { unit: 'pages' }), said('3 of 5 pages are written')), { done: 3, total: 5, unit: 'pages' });
  assert.deepEqual(accepted(count(3, 5), said('3 von 5 Seiten sind fertig')), { done: 3, total: 5 });
  assert.equal(accepted(count(4, 5), said('3 of 5 pages are written')), undefined, 'one more than anybody said');
  assert.deepEqual(accepted(count(4, 5, { stage: 'Writing the pages' }), said('3 of 5 pages')), { stage: 'Writing the pages' }, 'the words stay, the number goes');
  assert.equal(accepted(count(3, 5), said('now 4/5', 'before 3/5')), undefined, 'an older count');
  assert.deepEqual(accepted(count(2, 4), { notes: ['3 of 4 done'], counted: { done: 2, total: 4 } }), { done: 2, total: 4 }, 'what this PC counts comes first');
  assert.equal(accepted(count(3, 5), said('The date is 3/5/2026')), undefined, 'a date is no count');
  assert.equal(accepted(count(1, 1), said('1 of 1')), undefined);
  assert.equal(accepted(count(6, 5), said('6 of 5')), undefined);
  assert.deepEqual(accepted({ show: 'percent', percent: 60, stage: 'Copying the films' }, said('60 % copied')), { stage: 'Copying the films', percent: 60 });
  assert.deepEqual(accepted({ show: 'percent', percent: 60 }, said('3 of 5 pages are written')), { estimate: 60 }, 'three of five pages is not 60 %');
  assert.deepEqual(accepted({ show: 'percent', percent: 60 }, said('80 % now', '60 % before')), { estimate: 60 }, 'an older percentage');
  assert.equal(accepted({ show: 'percent', percent: 140 }, said('140 %')), undefined);
});

test('words that speak to the person, a link, a path or a broken answer never reach the line', () => {
  const stage = (words: unknown) => accepted({ show: 'stage', stage: words }, { notes: [] });
  assert.deepEqual(stage('Testing the mobile form...'), { stage: 'Testing the mobile form' });
  for (const bad of ['94% done', 'Done 4 of 5', '９４％', 'Needs your answer', 'Wartet auf dich', 'See https://example.com', 'Editing src/ui/chat/file.ts', 'Mailing anna@example.com', '<b>Hi</b>', '', null, 7]) assert.equal(stage(bad), undefined, String(bad));
  for (const bad of [undefined, null, 'text', {}, { show: 'leave', stage: 'Testing' }, { show: 'cancel', stage: 'Stopping' }]) assert.equal(accepted(bad, { notes: [] }), undefined);
});

test('no helper, one that fails or answers nonsense: the step stays, and a failing one is left alone for a while', async () => {
  const f = setup();
  f.work('run_a');
  f.says('run_a', 'I test the form.');
  f.s.splitHelper = false;
  assert.equal(await f.look(), false);
  let tries = 0;
  const logged: string[] = [];
  f.s.log = { ...f.s.log, warn: (text: string, data?: unknown) => { logged.push(`${text} ${JSON.stringify(data)}`); } };
  f.s.splitHelper = async () => { tries++; throw new Error('quota'); };
  assert.equal(await f.look(), false);
  assert.equal(await f.look(), false);
  assert.equal(tries, 1);
  assert.equal(logged.length, 1, 'a failure can be found later');
  assert.match(logged[0]!, /no progress line.*quota/);
  assert.equal(f.glance('run_a'), undefined);
  assert.equal(f.live.of(f.chat.id)[0]!.step ?? 'Reading form.tsx', 'Reading form.tsx');
  f.h.clock.advance(FAIL_MS);
  f.s.splitHelper = async () => { tries++; return { text: 'no idea', structured: { jobs: 'all fine' }, by: 'helper' }; };
  assert.equal(await f.look(), true);
  assert.equal(tries, 2);
  assert.equal(f.glance('run_a'), undefined);
});

test('a chat with a colleague gets no line made from work the colleague may not read', async () => {
  const f = setup(['per_anna0001']);
  const secret = f.h.tasks.create({ origin: chatOrigin(f.chat.id, 'Mia'), title: 'Salary review', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human' });
  const press = f.h.chats.create({ agentIds: ['ag_mia'], createdBy: 'human', title: 'Press' });
  f.work('run_task', { conversationId: secret.id, taskId: secret.id });
  f.says('run_task', 'SECRET salaries compared.');
  f.work('run_two', { conversationId: press.id, chats: [press.id] });
  f.says('run_two', 'SECRET press text.');
  f.h.bus.emit('run.item', { id: 'ri_steer', runId: 'run_two', seq: 99, kind: 'note', name: 'Steered', data: { steered: { conversationId: f.chat.id } }, createdAt: 1 });
  assert.equal(f.live.of(f.chat.id).length, 2, 'both work for this chat');
  assert.equal(await f.look(), false);
  assert.equal(f.asked.length, 0);
  f.work('run_here');
  f.says('run_here', 'I test the form.');
  f.jobs({ show: 'stage', stage: 'Testing the form' });
  assert.equal(await f.look(), true);
  assert.doesNotMatch(f.asked[0]!.prompt, /SECRET|Salary/);
  assert.deepEqual([f.glance('run_task'), f.glance('run_two'), f.glance('run_here')![0]!.stage], [undefined, undefined, 'Testing the form']);
});

test('the same work in the owner\'s own chat does get its line', async () => {
  const f = setup();
  const task = f.h.tasks.create({ origin: chatOrigin(f.chat.id, 'Mia'), title: 'Salary review', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human' });
  f.work('run_task', { conversationId: task.id, taskId: task.id });
  f.says('run_task', 'All salaries are compared.');
  f.jobs({ show: 'stage', stage: 'Comparing the salaries' });
  assert.equal(await f.look(), true);
  assert.match(f.asked[0]!.prompt, /Its name: Salary review/);
  assert.equal(f.glance('run_task')![0]!.stage, 'Comparing the salaries');
  assert.equal(f.live.of(task.id)[0]!.glances?.some((entry) => entry.chatId === task.id) ?? false, false, 'the line is the asking chat\'s alone');
});

test('a line goes to windows with its run, to no other PC, and to a colleague only for a chat of theirs', async () => {
  const f = setup();
  f.work('run_a');
  f.says('run_a', 'I test the form.');
  f.jobs({ show: 'stage', stage: 'Testing the form' });
  const heard = f.h.of('agent.activity').length;
  await f.look();
  assert.equal(f.h.of('agent.activity').length, heard + 1, 'announced once');
  assert.equal(allActivity(f.h.bus, f.running)[0]!.glances![0]!.stage, 'Testing the form');
  assert.equal(f.live.snapshot().some((run) => 'glances' in run), false);
  f.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES ('per_anna0001', 'Anna', 'active', 0, 0)`);
  const mine = f.h.chats.create({ agentIds: ['ag_mia'], people: ['per_anna0001'], createdBy: 'human', title: 'With Anna' });
  const run = { agentId: 'ag_mia', runId: 'run_a', note: '', startedAt: 1, chats: [f.chat.id, mine.id], glances: [{ chatId: f.chat.id, stage: 'SECRET' }, { chatId: mine.id, stage: 'Testing' }] };
  const seen = personActivity({ ...f.h.services, people: { repo: new PeopleRepo(f.h.db) } } as never, 'per_anna0001', [run]);
  assert.deepEqual(seen.map((entry) => [entry.chats, entry.glances]), [[[mine.id], [{ chatId: mine.id, stage: 'Testing' }]]]);
});

test('an agent that was in a private call shows a colleague that it works, never its step or a progress line', () => {
  const f = setup();
  f.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES ('per_anna0001', 'Anna', 'active', 0, 0)`);
  const mine = f.h.chats.create({ agentIds: ['ag_mia'], people: ['per_anna0001'], createdBy: 'human', title: 'With Anna' });
  const run = { agentId: 'ag_mia', runId: 'run_a', note: 'Working', step: 'Calling the doctor', startedAt: 1, chats: [mine.id], glances: [{ chatId: mine.id, stage: 'Asking the doctor' }] };
  const seen = () => personActivity({ ...f.h.services, people: { repo: new PeopleRepo(f.h.db) } } as never, 'per_anna0001', [run]);
  assert.match(JSON.stringify(seen()), /Asking the doctor/, 'without such a call the line of a shared chat is shown');
  keepHeard(f.h.db, JSON.stringify({ meeting: 'restricted', source: 'phone' }), [{ kind: 'agent', member_id: 'ag_mia' }], 1);
  assert.deepEqual(seen(), [{ agentId: 'ag_mia', runId: 'run_a', note: '', startedAt: 1, chats: [mine.id] }]);
});

test('without a worker update, only the action category and job name help the model, not the command or thought', async () => {
  const f = setup();
  f.work('run_a', { step: 'SECRET_STEP', thinking: true });
  f.item('run_a', 'tool_call', 'files.read', { args: { path: 'SECRET_FILE' } });
  f.item('run_a', 'tool_result', 'files.read', { output: 'SECRET_OUTPUT' });
  f.jobs({ show: 'stage', stage: 'Checking the form' });
  assert.equal(await f.look(), true);
  assert.match(f.asked[0]!.prompt, /Recent action: reading a file/);
  assert.doesNotMatch(f.asked[0]!.prompt, /SECRET/);
  assert.deepEqual(f.glance('run_a'), [{ chatId: f.chat.id, stage: 'Checking the form' }]);
});

function splitWork() {
  const f = setup();
  const splits = ['done', 'running', 'running', 'failed', 'stopped'].map((status, i) => ({ id: 'spl_' + i, status, title: 'SECRET_SIBLING' }));
  const group = { id: 'sgr_a', parentRunId: 'run_ended', startedAt: f.h.clock.now() - 3 * MIN, splits };
  f.s.splits = { list: ({ groupId }: { groupId?: string }) => groupId === group.id ? [group] : [] } as never;
  for (const i of [1, 2]) f.work('run_' + i, {
    split: { id: splits[i]!.id, idx: i + 1, of: splits.length, groupId: group.id, parentRunId: group.parentRunId, title: 'Mobile form' },
  }, 1000);
  return { ...f, group };
}

test('after the parent turn, one group count follows the surviving worker during the model pause', async () => {
  const f = splitWork();
  f.jobs({ show: 'count', done: 1, total: 5, unit: 'pages' }, { show: 'stage', stage: 'Testing the form' });
  assert.equal(await f.look(), true, 'the group is old enough even when its current workers just started');
  const prompt = f.asked[0]!.prompt;
  assert.equal(prompt.match(/Counted:/g)?.length, 1);
  assert.match(prompt, /Counted: 1 of 5 parts done in the whole group/);
  assert.doesNotMatch(prompt, /SECRET_SIBLING/);
  const line = { chatId: f.chat.id, scope: 'group', done: 1, total: 5, unit: 'parts' };
  assert.deepEqual(f.glance('run_1'), [line]);
  assert.deepEqual(f.glance('run_2'), [{ chatId: f.chat.id, stage: 'Testing the form' }]);
  f.live.drop('run_1');
  f.group.splits[1]!.status = 'done';
  f.h.clock.advance(15_000);
  assert.equal(await f.look(), false);
  assert.equal(f.asked.length, 1);
  assert.deepEqual(f.glance('run_2'), [{ ...line, done: 2, stage: 'Testing the form' }]);
});

test('the helper may choose words over a group count; another look respects the choice', async () => {
  const f = splitWork();
  f.jobs({ show: 'stage', stage: 'Testing the form' });
  await f.look();
  await f.look();
  assert.deepEqual(f.glance('run_1'), [{ chatId: f.chat.id, stage: 'Testing the form' }]);
  assert.equal(f.glance('run_2'), undefined);
});

test('a task tally alone is news and stays current, without requiring a second helper call', async () => {
  const f = setup();
  const root = f.h.tasks.create({ kind: 'quest', title: 'Website', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human' });
  for (const title of ['Home', 'Prices']) f.h.tasks.create({ parentId: root.id, title, assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human' });
  f.work('run_a', { taskId: root.id });
  f.jobs({ show: 'count', done: 0, total: 2, unit: 'to-dos' });
  assert.equal(await f.look(), true);
  assert.match(f.asked[0]!.prompt, /Counted: 0 of 2 to-dos done/);
  f.h.tasks.create({ parentId: root.id, title: 'Contact', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human' });
  assert.equal(await f.look(), false);
  assert.deepEqual(f.glance('run_a'), [{ chatId: f.chat.id, done: 0, total: 3, unit: 'to-dos' }]);
});

test('a late helper chooses the form but cannot put an old count on the current worker', async () => {
  const f = splitWork();
  f.answers(() => {
    f.live.drop('run_1');
    f.group.splits[1]!.status = 'done';
    return { jobs: [{ job: 'J1', show: 'count', done: 1, total: 5, stage: 'Writing text' }] };
  });
  assert.equal(await f.look(), true);
  assert.deepEqual(f.glance('run_2'), [{ chatId: f.chat.id, scope: 'group', done: 2, total: 5, unit: 'parts' }]);
});

test('if the helper fails, an app tally still works and no new request is sent in the failure pause', async () => {
  const f = splitWork();
  f.answers(() => { throw new Error('timeout'); });
  assert.equal(await f.look(), false);
  assert.deepEqual(f.glance('run_1'), [{ chatId: f.chat.id, scope: 'group', done: 1, total: 5, unit: 'parts' }]);
  assert.equal(await f.look(), false);
  assert.equal(f.asked.length, 1);
});

test('words in letters the chat does not use never reach the line or the next question; a chat in those letters keeps them', async () => {
  const f = setup();
  f.h.chats.send({ conversationId: f.chat.id, authorId: 'human', authorKind: 'human', body: 'Please build the booking page for 田中, und danach die Preise.' });
  f.work('run_a');
  f.says('run_a', 'The calendar is in, the form is next.');
  f.jobs({ show: 'steps', label: '予約ページ', stage: 'フォームを作成中', names: ['カレンダー', 'フォーム', '確認'], at: 2, percent: 40 });
  assert.equal(await f.look(), true);
  assert.doesNotMatch(JSON.stringify(f.glance('run_a') ?? []), /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u);
  f.says('run_a', 'The form is done.');
  f.h.clock.advance(4 * MIN);
  await f.look();
  assert.equal(f.asked.length, 2);
  assert.doesNotMatch(f.asked[1]!.prompt, /予約|フォーム|カレンダー/u, 'what was dropped is not its last answer');

  const stage = (words: string, chat: string) => accepted({ show: 'stage', stage: words }, { notes: [], chat })?.stage;
  assert.equal(stage('フォームを作成中', '予約ページを作ってください。'), 'フォームを作成中');
  assert.equal(stage('Тестирую форму', 'Сделай, пожалуйста, страницу.'), 'Тестирую форму');
  assert.equal(stage('测试表单', 'Сделай, пожалуйста, страницу.'), undefined);
  assert.equal(stage('Prüfe das Formular', 'Please build the page.'), 'Prüfe das Formular', 'Latin letters are everywhere');
  assert.equal(stage('测试表单', ''), '测试表单', 'a chat without a word says nothing about its letters');
});
