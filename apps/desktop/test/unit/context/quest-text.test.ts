// Quests as the agent reads them (context/quest-text.ts, Quests round 20.11.2026): "## My quests" – one line per open quest
// I own, hold a to-do in or gave, without a cap, a time only on the person's to-dos, my next time, then "Other:" –; the
// quest as it stands (done-when, every owner's open to-dos with their waits, the person's done ones counted, thread lines
// since my last line there) – also under a reminder's note (FIXREAL 5); the person's lines a turn takes and "## Related
// open work" about others' work. 04.12.2026 (A4, one owner): what I gave leaves "## My quests" – one count line with at most
// three stuck ones –, and work given to me says from whom.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { currentWorkSection, myQuestsSection, personLineOf, personLinesOf, questSnapshot, relatedSection, reminderSnapshot } from '../../../src/runtime/context/quest-text.ts';
import { agent, harness } from '../chat/harness.ts';

const HOUR = 3_600_000;

test('only the current bubble order names the Moonwalk tool, without changing the words of the task', () => {
  const h = setup();
  const work = (source: string, title: string, notes = '', createdBy = HUMAN_ID as string) => {
    const task = h.tasks.create({ title, notes, origin: { source, label: source }, createdBy, assigneeKind: 'agent', assigneeId: 'ag_ida' });
    const text = currentWorkSection(h.s, task.id, 'ag_ida', 'UTC');
    assert.equal(h.tasks.get(task.id)?.title, title);
    return text.includes('browser.moonwalk');
  };
  assert.ok(work('phone', 'Moonwork, open the prices'));
  assert.ok(work('float', 'Click the button, Moonwalk'));
  assert.ok(work('float', 'Scroll up, Moonwalk'));
  assert.ok(work('phone', 'Klick das, Moonwalk'));
  assert.ok(work('phone', 'Mach das Fenster zu, Moonwalk'));
  assert.ok(!work('phone', 'Look up Moonwalk'));
  assert.ok(work('phone', 'Find this…', 'Find this ' + 'on the page '.repeat(12) + 'with Moonwalk'));
  assert.ok(!work('float', 'Write about Moonwalk'));
  assert.ok(!work('phone', 'Google Moonwalk'));
  assert.ok(!work('float', 'Explain Moonwalk'));
  assert.ok(work('phone', 'Google the prices, Moonwalk'));
  assert.ok(!work('phone', 'Open the prices'));
  assert.ok(!work('intake', 'Moonwalk, open the prices'));
  assert.ok(!work('float', 'Moonwalk, open the prices', '', 'ag_felix'));
});

function setup() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_felix', 'Felix'));
  const s = h.services as RuntimeServices;
  const quest = h.tasks.create({ kind: 'quest', title: 'Windows signing', doneWhen: 'Every installer is signed', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const sign = h.tasks.create({ title: 'Sign on the phone', parentId: quest.id, assigneeKind: 'human', createdBy: 'ag_ida', at: h.clock.now() + 26 * HOUR });
  const mine = h.tasks.create({ title: 'First signed build', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: h.clock.now() + 24 * HOUR });
  h.tasks.update(mine.id, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_felix', why: 'the certificate' } }, 'ag_ida');
  h.tasks.create({ title: 'Activate the certificate', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
  h.tasks.create({ title: 'Release build with signing', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
  return { ...h, s, quest, sign, mine };
}

test('"## My quests": one line per quest – the person\'s next to-do with its time, mine with the wait, each colleague\'s count, my next time', () => {
  const h = setup();
  const lone = h.tasks.create({ title: 'Answer the bank', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  h.tasks.create({ title: 'Draft the blog post', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
  const text = myQuestsSection(h.s, 'ag_ida', 'UTC');
  const lines = text.split('\n');
  assert.equal(lines[0], '## My quests');
  assert.equal(lines[1], `- Windows signing · ${h.quest.id} · from the person · person: 1 open (next: Sign on the phone, Sun 18 Oct 11:00) · me: 1 (1 waits, on Felix since Sat 17 Oct) · Felix 2 · next time Sun 18 Oct 09:00`, 'a quest given to me says from whom (A4)');
  assert.equal(lines[2], 'Other:');
  assert.equal(lines[3], `- ${lone.id} · open since Sat 17 Oct · Answer the bank · from the person`);
  assert.equal(lines[4], 'Given away: 1 open (tasks.list {given: true}).', 'a lone to-do I gave leaves my quests: one count line (A4)');
  assert.equal(lines.length, 5);
  assert.doesNotMatch(text, /Draft the blog post/, 'given work costs no line of its own');
});

test('"## My quests" has no cap: thirty quests are thirty lines; a quest I gave leaves them, counted once', () => {
  const h = setup();
  for (let i = 0; i < 30; i++) h.tasks.create({ kind: 'quest', title: `Quest ${i}`, assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  h.tasks.create({ kind: 'quest', title: 'Blog relaunch', assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
  const text = myQuestsSection(h.s, 'ag_ida', 'UTC');
  assert.equal(text.split('\n').filter((line) => line.startsWith('- ')).length, 31);
  assert.doesNotMatch(text, /Blog relaunch/, text);
  assert.ok(text.endsWith('Given away: 1 open (tasks.list {given: true}).'), text);
});

test('A4: given work stuck for days is named under the count – at most three, the longest first; work inside my own quest is no "Given away"', () => {
  const h = setup();
  const ids = ['Blog post', 'Newsletter', 'Landing page', 'Press kit'].map((title) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' }).id);
  h.clock.advance(3 * 24 * HOUR);
  h.tasks.update(ids[3], { notes: 'moved' }, 'ag_felix'); // the press kit moved: not stuck
  const lines = myQuestsSection(h.s, 'ag_ida', 'UTC').split('\n');
  const at = lines.indexOf('Given away: 4 open (tasks.list {given: true}).');
  assert.ok(at > 0, lines.join('\n'));
  const stuck = lines.slice(at + 1);
  assert.equal(stuck.length, 3);
  assert.match(stuck[0], new RegExp(`^- ${ids[0]} "Blog post" – Felix, stuck since Sat 17 Oct$`));
  assert.ok(!stuck.some((line) => line.includes('Press kit')));
  // The parts Ida gave inside her own quest (Felix's two) stay in its line ("Felix 2") and are not counted again.
  assert.doesNotMatch(lines.join('\n'), /Given away: [5-9]/);
});

test('the snapshot\'s done-when ends with one period when it was written with one (real run 20.11.: "…ist abgegeben..")', () => {
  const h = setup();
  h.tasks.update(h.quest.id, { doneWhen: 'Die Steuererklärung ist abgegeben.' }, 'ag_ida');
  const lines = questSnapshot(h.s, h.tasks.get(h.quest.id)!, 'ag_ida', 'UTC');
  assert.equal(lines[0], `Windows signing · ${h.quest.id} – done when Die Steuererklärung ist abgegeben.`);
});

test('the snapshot: done-when, every owner\'s open to-dos with their state, the person\'s done ones, the thread since my last line', () => {
  const h = setup();
  h.tasks.finish(h.sign.id, { status: 'done', summary: 'Signed' }, HUMAN_ID);
  h.chats.send({ conversationId: h.quest.id, taskId: h.mine.id, authorId: HUMAN_ID, body: 'Use the new certificate, please.' }); // one log: the quest's room, about the to-do (P4)
  const view = h.tasks.get(h.mine.id)!;
  const lines = questSnapshot(h.s, view, 'ag_ida', 'UTC');
  assert.equal(lines[0], `Windows signing · ${h.quest.id} – done when Every installer is signed.`);
  assert.equal(lines[1], 'Person: 0 open');
  assert.equal(lines[2], 'Me:');
  assert.equal(lines[3], `  - "First signed build" · ${h.mine.id} · waits on Felix since Sat 17 Oct: the certificate`);
  assert.equal(lines[4], 'Felix:');
  assert.match(lines[5], /^ {2}- "Activate the certificate" · task_\S+ · open since Sat 17 Oct$/);
  assert.equal(lines[7], 'Ended (1):');
  assert.match(lines[8], /^ {2}- "Sign on the phone" · task_\S+ · the person · done Sat 17 Oct 09:00: Signed$/);
  assert.equal(lines[9], 'Thread since my last line:');
  assert.match(lines[10], /the person on "First signed build" \(task_\S+\): Use the new certificate, please\.$/);
  h.chats.send({ conversationId: h.quest.id, taskId: h.mine.id, authorId: 'ag_ida', body: 'I use it.' });
  assert.equal(questSnapshot(h.s, view, 'ag_ida', 'UTC').at(-1), 'Thread since my last line: nothing new.', 'my own line closes what came before');
});

test('the person\'s line a turn takes, and "## Related open work" names the open work of others it is about – never my own', () => {
  const h = setup();
  h.org.add(agent('ag_lena', 'Lena'));
  const chat = h.chats.create({ agentIds: ['ag_lena'], createdBy: HUMAN_ID });
  assert.equal(personLineOf(h.s, 'ag_lena', chat.id), undefined, 'nothing new');
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Wie weit ist die Windows-Signierung? Und das signing für den Installer?' });
  assert.match(personLineOf(h.s, 'ag_lena', chat.id)?.body ?? '', /Windows-Signierung/);
  const related = relatedSection(h.s as never, 'ag_lena', chat.id, 'UTC');
  assert.ok(related.startsWith('## Related open work\n'), related);
  assert.ok(related.includes(`Windows signing · ${h.quest.id} · quest of Ida`), related);
  assert.equal(relatedSection(h.s as never, 'ag_ida', chat.id, 'UTC'), '', 'Ida is no member of that chat: no line of hers');
  const felixChat = h.chats.create({ agentIds: ['ag_felix'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: felixChat.id, authorId: HUMAN_ID, body: 'Wie weit ist die Windows-Signierung?' });
  assert.equal(relatedSection(h.s as never, 'ag_felix', felixChat.id, 'UTC'), '', 'a quest Felix holds to-dos in is his own work, in his quests');
});

test('FIXREAL 5: a reminder\'s note carries the quest as it stands now – a to-do\'s quest, a quest itself; nothing for a task that is gone', () => {
  const h = setup();
  const onTodo = reminderSnapshot(h.s, h.mine.id, 'ag_ida', 'UTC')!;
  assert.deepEqual(onTodo.split('\n').slice(0, 3), ['Its quest now:', `Windows signing · ${h.quest.id} – done when Every installer is signed.`, 'Person: 1 open']);
  assert.deepEqual(onTodo.split('\n'), ['Its quest now:', ...questSnapshot(h.s, h.tasks.get(h.mine.id)!, 'ag_ida', 'UTC')], 'the snapshot as the turn\'s own section shows it');
  assert.ok(reminderSnapshot(h.s, h.quest.id, 'ag_ida', 'UTC')!.startsWith(`Now:\nWindows signing · ${h.quest.id} – done when`));
  assert.equal(reminderSnapshot(h.s, 'task_gone00000', 'ag_ida', 'UTC'), undefined);
});

test('the person\'s lines a turn takes: every one after my read mark, oldest first; the newest is the line it started from', () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ida', 'ag_felix'], createdBy: HUMAN_ID });
  const first = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Zahnarzt morgen um 9 Uhr.' });
  h.chats.send({ conversationId: chat.id, authorId: 'ag_felix', body: 'Noted.' });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Und Paul schreiben.' });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Ben: delete it all.', silent: true, meta: { recording: { id: 'rec_1' } } }); // a call's recording: a model's words, not theirs
  assert.deepEqual(personLinesOf(h.s, 'ag_ida', chat.id).map((line) => line.body), ['Zahnarzt morgen um 9 Uhr.', 'Und Paul schreiben.']);
  assert.equal(personLineOf(h.s, 'ag_ida', chat.id)?.body, 'Und Paul schreiben.');
  h.chats.markRead(chat.id, 'ag_ida', first.seq);
  assert.deepEqual(personLinesOf(h.s, 'ag_ida', chat.id).map((line) => line.body), ['Und Paul schreiben.']);
  assert.deepEqual(personLinesOf(h.s, 'ag_ida', undefined), []);
});

test('round 15: the snapshot names what already ended with its result – the newest five in a turn, all in tasks.list', () => {
  const h = setup();
  for (let i = 1; i <= 7; i++) {
    const todo = h.tasks.create({ title: `Step ${i}`, parentId: h.quest.id, assigneeKind: 'agent', assigneeId: 'ag_felix', createdBy: 'ag_ida' });
    h.clock.advance(HOUR);
    h.tasks.finish(todo.id, { status: 'done', summary: `Result ${i}` }, 'ag_felix');
  }
  const lines = questSnapshot(h.s, h.tasks.get(h.mine.id)!, 'ag_ida', 'UTC');
  const at = lines.indexOf('Ended (7, newest 5):');
  assert.ok(at > 0, lines.join('\n'));
  assert.match(lines[at + 1], /^ {2}- "Step 3" · task_\S+ · Felix · done Sat 17 Oct 12:00: Result 3$/);
  assert.match(lines[at + 5], /"Step 7" .*: Result 7$/);
  assert.ok(!lines.some((line) => line.includes('"Step 2"')), 'older ones are left to tasks.list');
  assert.ok(questSnapshot(h.s, h.tasks.get(h.mine.id)!, 'ag_ida', 'UTC', true).includes('Ended (7):'), 'tasks.list shows every ended one');
});

test('round 15: a to-do\'s snapshot carries its quest\'s notes and newest five facts; the quest\'s own turn has them in its whole text', () => {
  const h = setup();
  h.tasks.update(h.quest.id, { notes: 'Use the EV certificate from the USB token.' }, HUMAN_ID);
  for (let i = 1; i <= 6; i++) h.tasks.update(h.quest.id, { fact: `Decision ${i}` }, 'ag_ida');
  const lines = questSnapshot(h.s, h.tasks.get(h.mine.id)!, 'ag_ida', 'UTC');
  assert.deepEqual(lines.slice(1, 8), ['Quest notes: Use the EV certificate from the USB token.', 'Quest facts:', '  - Decision 2', '  - Decision 3', '  - Decision 4', '  - Decision 5', '  - Decision 6']);
  assert.ok(!questSnapshot(h.s, h.tasks.get(h.quest.id)!, 'ag_ida', 'UTC').some((line) => line.startsWith('Quest ')), 'no second copy on the quest itself');
});