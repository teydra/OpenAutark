// The Tasks page's lists (src/ui/tasks/page-model.ts): the quest column (With you – quests holding the person's open
// to-dos, with their count –, Other, AI only), a quest's colour from its id (eight hues), the quests a to-do can move
// into, the person's open to-dos in order (overdue and today first, timed by time, the rest by age, then Later), their
// "Done today", and the lists by state (rebuild tasks P5): Needs you (needsYou and the cards), Yours, Working, Waiting,
// Done today – one job in one list, a task with parts one row; ?owner= and Other narrow them; and Asked by you (09.12.2026):
// what the person gave to others, any level, until done (today's stay, their answer ready) or dropped; a setup chore.
// Owns: these assertions only. Never: the DOM, rpc or a real clock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Schedule, Task } from '../../../src/shared/model/tasks.ts';
import { waitingCards } from '../../../src/shared/model/waiting-cards.ts';
import { giverOf, requesterOf } from '../../../src/shared/model/tasks.ts';
import {
  HUES, doerOf, doneToday, finishedText, setupChore, forYou, nextNote, pageLists, ASKED_SHOWN, askedShown, questChoices, questHue, questLines, questProgress, stillShown, type ListsInput,
} from '../../../src/ui/tasks/page-model.ts';

const NOW = Date.UTC(2026, 10, 20, 8, 40);
const DAY_START = Date.UTC(2026, 10, 19, 23);
const DAY_END = DAY_START + 24 * 3_600_000;
let seq = 0;

function task(patch: Partial<Task> = {}): Task {
  seq++;
  const row = {
    id: `task_${String(seq).padStart(8, '0')}`, kind: 'todo' as const, title: `T${seq}`, notes: '', status: 'open' as const, assigneeKind: 'human' as const, createdBy: 'ag_lukas',
    priority: 0 as const, ledger: {}, sort: seq, rev: 1, createdAt: NOW - 100_000 + seq, updatedAt: NOW, ...patch,
  };
  return { ...row, requester: patch.requester ?? requesterOf(row) }; // as a stored row is read (from-row.ts)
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
  const idle = task({ title: 'Draft the newsletter', assigneeKind: 'agent', assigneeId: 'ag_mira', createdAt: NOW - 5_000 });
  const busy = task({ title: 'Fix the build', assigneeKind: 'agent', assigneeId: 'ag_ida', createdAt: NOW - 9_000 });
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
  const theirs = (title: string) => task({ title, assigneeKind: 'agent', assigneeId: 'ag_mira', status: 'done', completedAt: NOW - 1_000 });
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
  const colleague = task({ title: 'Sign the lease', assigneeId: 'per_meral' });
  const team = task({ title: 'Book the venue', assigneeKind: 'team' });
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

const asked = (patch: Partial<Task> = {}) => task({ createdBy: 'human', assigneeKind: 'agent', assigneeId: 'ag_felix', ...patch });

test('Asked by you: the person\'s task owned by an agent shows there – once, not in Working – also after an agent passed it on; an agent-made task does not', () => {
  const mine = asked({ title: 'Example task' });
  const theirs = task({ assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_example_giver' });
  const reassigned = task({ assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: 'human', assignedBy: 'ag_example_giver' });
  const own = task({ createdBy: 'human' });
  const out = lists([mine, theirs, reassigned, own]);
  assert.deepEqual(ids(out.askedByYou), [reassigned.id, mine.id], 'the reassigned task still appears');
  assert.ok(!ids(out.working).includes(mine.id) && !ids(out.waiting).includes(mine.id), 'one row per task');
  assert.ok(ids(out.working).includes(theirs.id) && !ids(out.working).includes(reassigned.id), 'an agent-made, agent-given task stays in Working');
  assert.equal(giverOf(reassigned), 'ag_example_giver', 'the agent who handed it on still hears when it ends');
  const fromLine = task({ assigneeKind: 'agent', assigneeId: 'ag_example_receiver', createdBy: 'ag_example_giver', assignedBy: 'human' });
  assert.deepEqual(ids(lists([fromLine]).askedByYou), [fromLine.id], 'a task an agent made from his chat line counts too');
  assert.equal(out.askedByYou[0].who, 'ag_max', 'the row carries its owner');
});

test('Asked by you: a to-do the person gave inside an agent\'s quest is its own row; the quest stays in Working', () => {
  const quest = task({ kind: 'quest', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: 'ag_konrad' });
  const other = task({ parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_jonas', createdBy: 'ag_konrad' });
  const mine = asked({ parentId: quest.id });
  const out = lists([quest, other, mine]);
  assert.deepEqual(ids(out.askedByYou), [mine.id]);
  assert.deepEqual(ids(out.working), [quest.id], 'the quest row, not the to-dos');
});

test('Asked by you: a quest and its to-do both given by the person – only the quest', () => {
  const quest = asked({ kind: 'quest' });
  const part = asked({ parentId: quest.id, assigneeId: 'ag_jonas' });
  const out = lists([quest, part]);
  assert.deepEqual(ids(out.askedByYou), [quest.id]);
  assert.deepEqual(out.working, [], 'and not again in Working');
});

test('Asked by you: done today stays (a done row), done yesterday and dropped are gone; a done ask is not in Done today too', () => {
  const done = asked({ status: 'done', completedAt: NOW - 3_600_000 });
  const old = asked({ status: 'done', completedAt: DAY_START - 1000 });
  const dropped = asked({ status: 'dropped', completedAt: NOW - 1000 });
  const open = asked();
  const out = lists([done, old, dropped, open]);
  assert.deepEqual(ids(out.askedByYou), [open.id, done.id], 'the open one leads, the done one stays');
  assert.equal(out.askedByYou[1].task.status, 'done');
  assert.deepEqual(ids(out.done), [], 'one row per task');
});

test('Asked by you: running first, then waiting on the person, then the newest given; done ones last; a card\'s task shows under Needs you only', () => {
  const oldest = asked({ createdAt: NOW - 50_000 });
  const newest = asked({ createdAt: NOW - 10_000 });
  const onYou = asked({ status: 'waiting', createdAt: NOW - 40_000, waitingOn: { on: 'who', who: 'human', why: 'Which logo?', since: NOW - 30_000 } });
  const running = asked({ createdAt: NOW - 60_000 });
  const done = asked({ status: 'done', completedAt: NOW - 1000, createdAt: NOW - 5_000 });
  const out = lists([oldest, newest, onYou, running, done], { running: new Set([running.id]), cards: [] });
  assert.deepEqual(ids(out.askedByYou), [running.id, onYou.id, newest.id, oldest.id, done.id]);
  assert.equal(out.askedByYou[0].running, true);
  const carded = lists([onYou, newest]);
  assert.deepEqual(ids(carded.askedByYou), [newest.id], 'a Needs you card already answers it');
  assert.equal(carded.needs.cards.length, 1);
});

test('Asked by you: the first six show, "All n" opens the rest; ?owner= narrows it like Working', () => {
  const many = Array.from({ length: 8 }, (_, index) => asked({ createdAt: NOW - 1000 * (index + 1), assigneeId: index < 2 ? 'ag_max' : 'ag_felix' }));
  const out = lists(many);
  assert.equal(out.askedByYou.length, 8);
  assert.equal(ASKED_SHOWN, 6);
  assert.deepEqual(ids(askedShown(out.askedByYou, false)), ids(out.askedByYou).slice(0, 6));
  assert.equal(askedShown(out.askedByYou, true).length, 8, 'the fold\'s count is all n');
  assert.deepEqual(ids(lists(many, { owner: 'ag_max' }).askedByYou), [many[0].id, many[1].id]);
  assert.deepEqual(lists([]).askedByYou, [], 'hidden with none');
});

const answered = (patch: Partial<NonNullable<Task['result']>> = {}) => ({ summary: 'Äpfel, Teig, Zimt', evidence: [], verification: 'claimed_by_agent' as const, ...patch });

test('a finished job the person gave reads "Answer ready" with its time, never struck-off wording; others stay "done"', () => {
  const at = NOW - 3_600_000;
  const line = (patch: Partial<Task>, running = false) => finishedText({ task: asked({ status: 'done', completedAt: at, result: answered(), ...patch }), who: 'ag_felix', running }, 'Felix', NOW, 'UTC');
  assert.equal(line({}), 'Answer ready · 07:40');
  assert.equal(line({}, true), 'Felix is writing the answer', 'its turn still runs');
  assert.equal(line({ createdBy: 'ag_lukas' }), 'done 07:40', 'not the person\'s ask');
  assert.equal(line({ result: answered({ verification: 'reported_by_human' }) }), 'done 07:40', 'the person ticked it: no answer to read');
  assert.equal(line({ result: answered({ quiet: true }) }), 'done 07:40', 'closed with a quest');
});

test('an agent\'s own setup chore waiting on no person is not in the person\'s Waiting; its owner view and a real question keep it', () => {
  const chore = (patch: Partial<Task> = {}) => task({ title: 'Give yourself a face and a voice', createdBy: 'ag_felix', assigneeKind: 'agent', assigneeId: 'ag_felix',
    origin: { source: 'system', label: 'Face and voice' }, status: 'waiting', waitingOn: { on: 'outside', why: 'an image model', since: NOW - 1000 }, ...patch });
  const hidden = chore();
  const paused = chore({ waitingOn: { on: 'paused', who: 'human', why: 'Stopped', since: NOW - 1000 } });
  const onPerson = chore({ waitingOn: { on: 'who', who: 'human', why: 'Which look?', since: NOW - 1000 } });
  const askedFor = chore({ createdBy: 'human' });
  const ownWait = chore({ origin: { source: 'chat:conv_1', label: 'Chat' } });
  const genericSystem = chore({ origin: { source: 'system', label: 'System' } });
  assert.deepEqual([hidden, paused, onPerson, askedFor, ownWait, genericSystem].map(setupChore), [true, false, false, false, false, false]);
  assert.deepEqual(ids(lists([genericSystem]).waiting), [genericSystem.id], 'ordinary system work stays visible');
  assert.deepEqual(ids(lists([hidden]).waiting), []);
  assert.deepEqual(ids(lists([hidden], { owner: 'ag_felix' }).waiting), [hidden.id], 'the agent\'s own tasks show it');
  assert.deepEqual(ids(lists([ownWait]).waiting), [ownWait.id], 'an agent\'s wait on real work stays');
  assert.deepEqual(ids(lists([chore({ status: 'open', waitingOn: undefined })]).working).length, 1, 'while it is worked on it is the team\'s work');
});
