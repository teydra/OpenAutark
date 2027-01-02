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
import { personLineOf, personLinesOf, questSnapshot } from '../../../src/runtime/context/quest-text.ts';
import { agent, harness } from '../chat/harness.ts';

const HOUR = 3_600_000;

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
