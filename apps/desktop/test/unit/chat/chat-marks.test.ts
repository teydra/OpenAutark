// The marks an agent gives its line (shared/text/chat-marks.ts): the finished word and its stored sign, when a chat's unread
// lines say "finished", the silent message an agent chose, the first sentence and emoji-only texts – and their SQL twins.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { Message, MessageMeta } from '../../../src/shared/model/chat.ts';
import {
  asks, emojiCount, finishedBody, FINISHED_SQL, finishedWords, firstSentence, isFinished, isNote, NOTE_SQL, onlyFinished, sentenceEnd, takeFinished,
} from '../../../src/shared/text/chat-marks.ts';

type Line = Pick<Message, 'kind' | 'meta' | 'seq' | 'authorId' | 'body' | 'silent' | 'authorKind' | 'priority' | 'state'>;
const line = (seq: number, authorId: string, meta: MessageMeta = {}, more: Partial<Line> = {}): Line =>
  ({ seq, authorId, meta, kind: 'text', authorKind: 'agent', body: 'Hello.', silent: false, priority: 'normal', state: 'final', ...more });
const done = (seq: number, authorId: string, body = '✅ Done.') => line(seq, authorId, { finished: true }, { body });
const ASK = '```ui\n{"type":"confirm","title":"Send it?"}\n```';
const TABLE = '```ui\n{"type":"table","columns":["a"],"rows":[["1"]]}\n```';

test('the finished word counts only at the start of a text', () => {
  assert.deepEqual(takeFinished(':finished: The site is online.'), { finished: true, text: 'The site is online.' });
  assert.deepEqual(takeFinished('  :Finished:'), { finished: true, text: '' });
  assert.deepEqual(takeFinished('**:finished:** The site is online.'), { finished: true, text: 'The site is online.' }, 'the word alone in bold');
  assert.deepEqual(takeFinished('**:finished: The site is online.** It has two pages.'), { finished: true, text: '**The site is online.** It has two pages.' }, 'the bold stays with the words');
  assert.deepEqual(takeFinished('I write :finished: when it is done.'), { finished: false, text: 'I write :finished: when it is done.' });
});

test('the stored text begins with the sign, and the chat reads the words behind it', () => {
  assert.equal(finishedBody(''), '✅');
  assert.equal(finishedBody('The site is online.'), '✅ The site is online.');
  assert.equal(finishedBody('- one\n- two'), '✅\n\n- one\n- two', 'a list keeps its own line');
  assert.equal(finishedBody('**Online:** the site'), '✅ **Online:** the site');
  for (const words of ['', 'The site is online.', '- one\n- two']) assert.equal(finishedWords(finishedBody(words)), words);
});

test('a question block asks, a table does not', () => {
  assert.equal(asks(ASK), true);
  assert.equal(asks(`The numbers:\n\n${TABLE}`), false);
  assert.equal(asks('Shall I send it?'), false, 'only a block becomes a to-do');
});

test('unread lines say finished only when nothing in them is left for the person', () => {
  assert.equal(onlyFinished([]), false);
  assert.equal(onlyFinished([line(1, 'a')]), false);
  assert.equal(onlyFinished([done(1, 'a')]), true);
  assert.equal(onlyFinished([line(1, 'a'), done(2, 'a')]), true, 'the mark covers what the same agent wrote before');
  assert.equal(onlyFinished([done(1, 'a'), line(2, 'a')]), false, 'a normal message after it brings the number back');
  assert.equal(onlyFinished([line(1, 'b'), done(2, 'a')]), false, 'one agent\'s mark never hides another agent\'s line');
  assert.equal(onlyFinished([line(1, 'a', {}, { body: ASK }), done(2, 'a')]), false, 'an ask block stays visible');
  assert.equal(onlyFinished([line(1, 'a', { level: 'push' }, { priority: 'important' }), done(2, 'a')]), false, 'an important line stays visible');
  assert.equal(onlyFinished([line(1, 'a', { finished: true, level: 'push' }, { priority: 'important', body: '✅ Done.' })]), true, 'a finished line sent with push is no open important one');
  assert.equal(onlyFinished([line(1, 'a', {}, { state: 'failed' }), done(2, 'a')]), false, 'a turn that failed stays visible');
  const taskDone = line(3, 'a', { status: { type: 'task_done', text: 'Done: site' } }, { kind: 'status', silent: true });
  assert.equal(onlyFinished([done(2, 'a'), taskDone]), true, 'the line of the finished task does not take the mark away');
  assert.equal(onlyFinished([taskDone]), false, 'and does not make it');
});

test('only a silent message an agent chose is a note', () => {
  assert.equal(isNote(line(1, 'a', { level: 'quiet' }, { silent: true })), true);
  assert.equal(isNote(line(1, 'a', { level: 'normal' }, { silent: true })), false, 'a task room\'s line is silent by default');
  assert.equal(isNote(line(1, 'a', { level: 'quiet' })), false, 'a quiet line naming a person became a normal one');
  assert.equal(isNote(line(1, 'human', {}, { silent: true, authorKind: 'human' })), false);
  assert.equal(isNote(line(1, 'system', { status: { type: 'note', text: 'x' } }, { silent: true, kind: 'status', authorKind: 'system' as Message['authorKind'] })), false);
});

test('the SQL twins say the same as the functions', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE messages (seq INTEGER, kind TEXT, author_kind TEXT, silent INTEGER, meta TEXT)');
  const lines: Line[] = [];
  for (const kind of ['text', 'status'] as const) for (const authorKind of ['agent', 'human'] as const) for (const silent of [true, false])
    for (const meta of [{}, { level: 'quiet' }, { level: 'normal' }, { finished: true, level: 'push' }, { finished: false }] as MessageMeta[]) lines.push(line(lines.length, 'a', meta, { kind, authorKind, silent }));
  for (const one of lines) db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?)').run(one.seq, one.kind, one.authorKind, one.silent ? 1 : 0, JSON.stringify(one.meta));
  const seqs = (where: string) => (db.prepare(`SELECT seq FROM messages WHERE ${where} ORDER BY seq`).all() as Array<{ seq: number }>).map((row) => row.seq);
  assert.deepEqual(seqs(NOTE_SQL), lines.filter(isNote).map((one) => one.seq));
  assert.deepEqual(seqs(FINISHED_SQL), lines.filter(isFinished).map((one) => one.seq));
  db.close();
});

test('the first sentence ends where a reader ends it', () => {
  assert.equal(firstSentence('The tests are green on both phones. Next I merge.'), 'The tests are green on both phones.');
  assert.equal(firstSentence('Das geht am 25. Dezember um z. B. 20 Uhr online. Danach melde ich mich.'), 'Das geht am 25. Dezember um z. B. 20 Uhr online.');
  assert.equal(firstSentence('Der Anschluss kostet ca. 2 Mio. Euro zzgl. Steuer. Mehr folgt.'), 'Der Anschluss kostet ca. 2 Mio. Euro zzgl. Steuer.');
  assert.equal(firstSentence('Version 0.3.76 is in the beta, e.g. on your PC. More later.'), 'Version 0.3.76 is in the beta, e.g. on your PC.');
  assert.equal(firstSentence('I merged PR 7. Next I deploy.'), 'I merged PR 7.');
  assert.equal(firstSentence('Done! npm passed.'), 'Done!');
  assert.equal(firstSentence('1. Review the build. 2. Ship.'), '1. Review the build.');
  const short = 'Okay. The second build runs on the cloud PC now. It takes a while.';
  assert.equal(firstSentence(short), 'Okay.', 'the chat list stops even after a short sentence');
  assert.equal(short.slice(0, sentenceEnd(short)), 'Okay. The second build runs on the cloud PC now.', 'the fold keeps the next sentence clear too');
  assert.equal(firstSentence('Is the new build on the phone already? Yes, since noon.'), 'Is the new build on the phone already?');
  assert.equal(firstSentence('I looked, and the answer is no. Next I ask the bank.'), 'I looked, and the answer is no.');
  assert.equal(firstSentence('The parcel for order no. 5 is on its way. It comes on Monday.'), 'The parcel for order no. 5 is on its way.');
  assert.equal(firstSentence('The parcel for order no. A-17 is on its way. It comes on Monday.'), 'The parcel for order no. A-17 is on its way.');
  assert.equal(firstSentence('I looked, and the answer is no.\n5 files are left.'), 'I looked, and the answer is no.');
  assert.equal(firstSentence('One line without an end'), 'One line without an end');
});

test('one to three emojis alone are counted, every other text is not', () => {
  assert.equal(emojiCount('👍'), 1);
  assert.equal(emojiCount('👨‍👩‍👧 ❤️ 🇦🇹'), 3);
  assert.equal(emojiCount('1️⃣'), 1);
  for (const text of ['👍👍👍👍', '👍 ok', '12', '', '...', 'a']) assert.equal(emojiCount(text), 0, text);
});
