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
