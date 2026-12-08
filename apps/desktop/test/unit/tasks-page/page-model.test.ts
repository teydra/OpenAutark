// The Tasks page's lists (src/ui/tasks/page-model.ts): the quest column (With you – quests holding the person's open
// to-dos, with their count –, Other, AI only), a quest's colour from its id (eight hues), the quests a to-do can move
// into, the person's open to-dos in order (overdue and today first, timed by time, the rest by age, then Later), their
// "Done today", and the lists by state (rebuild tasks P5): Needs you (needsYou and the cards), Yours, Working, Waiting,
// Done today – one job in one list, a task with parts one row; ?owner= and Other narrow them.
// Owns: these assertions only. Never: the DOM, rpc or a real clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Schedule, Task } from '../../../src/shared/model/tasks.ts';
import { waitingCards } from '../../../src/shared/model/waiting-cards.ts';
import {
  HUES, doerOf, doneToday, forYou, nextNote, pageLists, questChoices, questHue, questLines, questProgress, stillShown, type ListsInput,
} from '../../../src/ui/tasks/page-model.ts';

const NOW = Date.UTC(2026, 10, 20, 8, 40);
const DAY_START = Date.UTC(2026, 10, 19, 23);
const DAY_END = DAY_START + 24 * 3_600_000;
let seq = 0;

function task(patch: Partial<Task> = {}): Task {
  seq++;
  return {
    id: `task_${String(seq).padStart(8, '0')}`, kind: 'todo', title: `T${seq}`, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'ag_lukas',
    priority: 0, ledger: {}, sort: seq, rev: 1, createdAt: NOW - 100_000 + seq, updatedAt: NOW, ...patch,
  };
}

const indexOf = (...list: Task[]) => new Map(list.map((entry) => [entry.id, entry]));

function reminder(patch: Partial<Schedule>): Schedule {
  return { id: `sch_${++seq}`, ownerId: 'ag_lukas', kind: 'reminder', title: 'Look again', spec: {}, payload: { note: 'Certum-Status ansehen' }, runs: 0, active: true, createdAt: 1, ...patch };
}

test('a quest\'s colour comes from its id: the same everywhere, one of the eight hues', () => {
  assert.equal(HUES, 8, 'the mockup\'s eight quest colours (tokens.css --wf-c1 … --wf-c8)');
  const hue = questHue('task_sign0001');
  assert.equal(questHue('task_sign0001'), hue);
  assert.ok(hue >= 1 && hue <= HUES);
  const hues = new Set(Array.from({ length: 80 }, (_, index) => questHue(`task_q${index}`)));
  assert.equal(hues.size, 8, 'ids spread over all eight');
});

test('the quest column: with the person\'s open to-dos first (their count), Other, then AI only (the agents\' count)', () => {
  const sign = task({ kind: 'quest', title: 'Windows-Signierung', assigneeKind: 'agent', assigneeId: 'ag_lukas', createdAt: 10 });
  const hn = task({ kind: 'quest', title: 'Show HN', assigneeKind: 'agent', assigneeId: 'ag_mira', createdAt: 20 });
  const closed = task({ kind: 'quest', status: 'done' });
  const mine = task({ parentId: hn.id });
  const theirs = task({ parentId: sign.id, assigneeKind: 'agent', assigneeId: 'ag_felix' });
  const doneMine = task({ parentId: sign.id, status: 'done' });
  const colleague = task({ parentId: sign.id, assigneeId: 'per_meral' });
  const lone = task();
  const loneDone = task({ status: 'done' });
  const lists = questLines(indexOf(sign, hn, closed, mine, theirs, doneMine, colleague, lone, loneDone));
  assert.deepEqual(lists.withYou.map((line) => [line.quest.title, line.mine]), [['Show HN', 1]]);
  assert.deepEqual(lists.aiOnly.map((line) => [line.quest.title, line.open]), [['Windows-Signierung', 2]], 'a colleague\'s to-do is not the person\'s');
  assert.equal(lists.other, 1, 'the person\'s open to-do without a quest');
  assert.equal(lists.withYou[0].hue, questHue(hn.id));
  assert.deepEqual(questChoices(indexOf(sign, hn, closed, mine, theirs)).map((quest) => quest.title), ['Show HN', 'Windows-Signierung'], 'Move to quest ›: open quests, the person\'s first');
});

test('For you: overdue and today first by time, then the rest by age, then Later; Other only; finished and others\' left out', () => {
  const overdue = task({ at: NOW - 3_600_000 });
  const today = task({ at: NOW + 3_600_000 });
  const noTime = task();
  const tomorrow = task({ at: DAY_END + 9 * 3_600_000 });
  const inQuest = task({ parentId: 'task_quest0001' });
  const agent = task({ assigneeKind: 'agent', assigneeId: 'ag_lukas' });
  const done = task({ status: 'done' });
  const lists = forYou([tomorrow, noTime, inQuest, today, overdue, agent, done], NOW, DAY_END);
  assert.deepEqual(lists.now.map((entry) => entry.id), [overdue.id, today.id, noTime.id, inQuest.id]);
  assert.deepEqual(lists.later.map((entry) => entry.id), [tomorrow.id]);
  assert.deepEqual(forYou([noTime, inQuest], NOW, DAY_END, true).now.map((entry) => entry.id), [noTime.id], 'Other: no quest');
  const ownQuest = task({ kind: 'quest', createdBy: 'human' });
  assert.deepEqual(forYou([ownQuest, noTime], NOW, DAY_END).now.map((entry) => entry.id), [noTime.id], "a quest of the person's is no to-do of theirs");
});

test('Done today: the person\'s own to-dos finished since the day began, in the order they were done', () => {
  const second = task({ status: 'done', completedAt: NOW - 1000 });
  const first = task({ status: 'done', completedAt: DAY_START + 1000 });
  const yesterday = task({ status: 'done', completedAt: DAY_START - 1000 });
  const dropped = task({ status: 'dropped', completedAt: NOW });
  const agents = task({ status: 'done', completedAt: NOW, assigneeKind: 'agent', assigneeId: 'ag_x' });
  assert.deepEqual(doneToday([second, first, yesterday, dropped, agents], DAY_START).map((entry) => entry.id), [first.id, second.id]);
});

/** The lists of `list` (every task in the index; the person's open ones are their to-do list) on NOW. */
function lists(list: Task[], extra: Partial<ListsInput> = {}) {
  const index = indexOf(...list);
  const todos = list.filter((entry) => entry.assigneeKind === 'human' && !entry.assigneeId && entry.kind !== 'quest' && (entry.status === 'open' || entry.status === 'waiting'));
  const finished = list.filter((entry) => entry.status === 'done' || entry.status === 'dropped');
  return pageLists({ index, todos, finished, cards: waitingCards([...index.values()], NOW), running: new Set(), schedules: [], now: NOW, dayStart: DAY_START, dayEnd: DAY_END, ...extra });
}
const ids = (rows: ReadonlyArray<{ task: Task }>) => rows.map((row) => row.task.id);

test('the lists by state (plan §2.5): Needs you by needsYou, Yours today then Later, Working running first, Waiting the longest first, Done today in order', () => {
  const ask = task({ title: 'Approve the offer', createdBy: 'ag_lukas' });
  const overdue = task({ title: 'Call the tax office', createdBy: 'human', at: NOW - 3_600_000 });
  const own = task({ title: 'Water the plants', createdBy: 'human' });
  const later = task({ title: 'Book the dentist', createdBy: 'human', at: DAY_END + 9 * 3_600_000 });
  const idle = task({ title: 'Draft the newsletter', assigneeKind: 'agent', assigneeId: 'ag_mira', createdBy: 'human', createdAt: NOW - 5_000 });
  const busy = task({ title: 'Fix the build', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'human', createdAt: NOW - 9_000 });
  const outside = task({ title: 'Await Certum', assigneeKind: 'agent', assigneeId: 'ag_felix', status: 'waiting', waitingOn: { on: 'outside', why: 'Certum checks the papers', since: NOW - 60_000 } });
  const paused = task({ title: 'Sort the inbox', assigneeKind: 'agent', assigneeId: 'ag_ben', status: 'waiting', waitingOn: { on: 'paused', who: 'human', why: '', since: NOW - 120_000 } });
  const doneMine = task({ title: 'Pay the rent', createdBy: 'human', status: 'done', completedAt: NOW - 2_000 });
  const doneTheirs = task({ title: 'Send the invoices', assigneeKind: 'agent', assigneeId: 'ag_mira', status: 'done', completedAt: NOW - 1_000 });
  const doneYesterday = task({ title: 'Old', assigneeKind: 'agent', assigneeId: 'ag_mira', status: 'done', completedAt: DAY_START - 1_000 });
  const shown = lists([ask, overdue, own, later, idle, busy, outside, paused, doneMine, doneTheirs, doneYesterday], { running: new Set([busy.id]) });
  assert.deepEqual(shown.needs.tasks.map((entry) => entry.title), ['Call the tax office', 'Approve the offer'], 'an ask and what is overdue need the person; their own line waits for its time');
  assert.equal(shown.needs.count, 2);
  assert.deepEqual(shown.yours.now.map((entry) => entry.title), ['Water the plants']);
  assert.deepEqual(shown.yours.later.map((entry) => entry.title), ['Book the dentist']);
  assert.deepEqual(ids(shown.working), [busy.id, idle.id], 'running first, then the newest');
  assert.equal(shown.working[0].running, true);
  assert.deepEqual(ids(shown.waiting), [paused.id, outside.id], 'Paused is a kind of wait; the longest first');
  assert.deepEqual(shown.done.map((entry) => [entry.task.title, Boolean(entry.row)]), [['Pay the rent', false], ['Send the invoices', true]], 'the person\'s own and everyone else\'s, in the order done');
});

test('closed "Done today" still shows others\' work whose answer is being written or waits unread, and the open one – no ticked to-do of the person\'s', () => {
  const theirs = (title: string) => task({ title, assigneeKind: 'agent', assigneeId: 'ag_mira', createdBy: 'human', status: 'done', completedAt: NOW - 1_000 });
  const [writing, unread, read, open] = [theirs('Writing'), theirs('Unread'), theirs('Read'), theirs('Open')];
  const own = task({ title: 'Mine', createdBy: 'human', status: 'done', completedAt: NOW - 500 });
  const shown = lists([writing, unread, read, open, own], { running: new Set([writing.id]) });
  const news = (id: string) => id === unread.id || id === own.id;
  assert.deepEqual(stillShown(shown.done, news, open.id).map((entry) => entry.task.title).sort(), ['Open', 'Unread', 'Writing']);
  assert.deepEqual(stillShown(shown.done, () => false, own.id).map((entry) => entry.task.title), ['Writing'], 'all read: only the one still at work');
});

test('one job in one list: a task with parts is one row; a part of the person that needs them, or a card, stands for its task', () => {
  const sign = task({ kind: 'quest', title: 'Windows-Signierung', assigneeKind: 'agent', assigneeId: 'ag_max', createdAt: 5 });
  const pick = task({ parentId: sign.id, title: 'Pick the certificate', createdBy: 'ag_max' });
  const build = task({ parentId: sign.id, title: 'Sign the build', assigneeKind: 'agent', assigneeId: 'ag_ida' });
  const shop = task({ kind: 'quest', title: 'Order screws', assigneeKind: 'agent', assigneeId: 'ag_mia' });
  const compare = task({ parentId: shop.id, title: 'Compare prices', assigneeKind: 'agent', assigneeId: 'ag_mia' });
  const order = task({ parentId: shop.id, title: 'Order them', createdBy: 'ag_mia', at: DAY_END + 3_600_000 });
  const note = reminder({ taskId: compare.id, nextAt: NOW + 3_600_000 });
  const shown = lists([sign, pick, build, shop, compare, order], { running: new Set([compare.id]), schedules: [note] });
  assert.deepEqual(shown.needs.tasks.map((entry) => entry.title), ['Pick the certificate']);
  assert.deepEqual(ids(shown.working), [shop.id], 'the task whose part needs the person is under Needs you only; parts are no rows of their own');
  assert.equal(shown.working[0].runPart?.id, compare.id, 'a part\'s turn makes its task run');
  assert.equal(shown.working[0].note?.id, note.id, 'a note about one of its parts');
  assert.deepEqual(shown.working[0].parts.map((part) => part.id), [compare.id, order.id]);
  const waits = task({ title: 'Publish the post', assigneeKind: 'agent', assigneeId: 'ag_lena', status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'Lena: May I publish it?', since: NOW - 1 } });
  const asked = lists([waits]);
  assert.equal(asked.needs.cards.length, 1, 'a wait on the person is a card under Needs you');
  assert.equal(asked.needs.count, 1);
  assert.deepEqual(ids(asked.waiting), [], 'and not under Waiting too');
});

test('the person\'s own task with parts: a row while others work on its parts, by their state; else only the quest column', () => {
  const tax = task({ kind: 'quest', title: 'Tax return', createdBy: 'human' });
  const mine = task({ parentId: tax.id, title: 'Collect receipts', createdBy: 'human' });
  assert.deepEqual([...ids(lists([tax, mine]).working), ...ids(lists([tax, mine]).waiting)], [], 'only the person\'s parts: no row');
  const theirs = task({ parentId: tax.id, title: 'Fill in the form', assigneeKind: 'agent', assigneeId: 'ag_paula', status: 'waiting', waitingOn: { on: 'outside', why: 'ELSTER', since: NOW - 1 } });
  const shown = lists([tax, mine, theirs]);
  assert.deepEqual(ids(shown.waiting), [tax.id], 'all of the others\' parts wait');
  assert.equal(shown.waiting[0].who, 'human');
  assert.deepEqual(shown.yours.now.map((entry) => entry.id), [mine.id]);
});

test('?owner= narrows the others\' work to that one (a part of theirs counts); Other narrows the person\'s lists', () => {
  const colleague = task({ title: 'Sign the lease', assigneeId: 'per_meral', createdBy: 'human' });
  const team = task({ title: 'Book the venue', assigneeKind: 'team', createdBy: 'human' });
  const quest = task({ kind: 'quest', title: 'Launch', assigneeKind: 'agent', assigneeId: 'ag_max' });
  const part = task({ parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_felix' });
  const inQuest = task({ parentId: 'task_elsewhere', createdBy: 'human' });
  const lone = task({ createdBy: 'human' });
  assert.deepEqual([doerOf(colleague), doerOf(team), doerOf(lone), doerOf(part)], ['per_meral', 'team', 'human', 'ag_felix']);
  assert.deepEqual(ids(lists([colleague, team, quest, part]).working).sort(), [colleague.id, team.id, quest.id].sort(), 'work given to a colleague or the team shows (R2.9)');
  assert.deepEqual(ids(lists([colleague, team, quest, part], { owner: 'team' }).working), [team.id]);
  assert.deepEqual(ids(lists([colleague, team, quest, part], { owner: 'ag_felix' }).working), [quest.id]);
  assert.deepEqual(lists([inQuest, lone], { otherOnly: true }).yours.now.map((entry) => entry.id), [lone.id]);
});

test('notes and progress: a task\'s next note about it or its parts; progress counts dropped ones out', () => {
  const soon = reminder({ nextAt: NOW + 60_000 });
  assert.equal(nextNote([soon], new Set(['task_x'])), undefined, 'not about the task');
  assert.deepEqual(questProgress([task({ status: 'done' }), task(), task({ status: 'dropped' })]), { done: 1, total: 2 });
});
