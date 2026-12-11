// 3.1.91 (owner 07.12.2026: "es wird mir angezeigt, als gibt es eine neue Nachricht, aber das stimmt gar nicht"): a call is
// its record – its one call row – and its lines are the call's, not the chat's. One predicate (shared/model/call.ts
// callLine, and its SQL twin CALL_LINE_SQL) keeps them out of the chat log, the chat list's preview, the unread count and
// pushes on every device; the record itself is the chat's one call item and its preview. Also the call item's two summary
// lines (call-end.ts summaryText) and the rows: a call's line is never a row of its own (message-rows.ts groupRows).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CALL_ITEM_SQL, CALL_LINE_SQL, callLine, callRecord, previewable, type CallRecord } from '../../../src/shared/model/call.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { summaryText } from '../../../src/runtime/calls/call-end.ts';
import { groupRows } from '../../../src/ui/chat/message-rows.ts';

const T0 = new Date(2026, 11, 7, 20, 55).getTime();
const record: CallRecord = { id: '1.3.812', participant: 'device:pc', name: 'PC', startedAt: T0, endedAt: T0 + 48_000, lines: [{ at: T0, from: 'device:pc', name: 'You', text: 'Hallo', messageId: 'msg_2' }] };
const base = (seq: number, over: Partial<Message>): Message => ({
  id: `msg_${seq}`, conversationId: 'cv_call', seq, authorId: 'human', authorKind: 'human', kind: 'text', body: `#${seq}`, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: T0 + seq, ...over,
}) as Message;
const item = base(1, { kind: 'status', authorId: 'system', authorKind: 'system', silent: true, body: 'Call', meta: { status: { type: 'note', text: 'Call' }, call: record } as Message['meta'] });
const said = base(2, { silent: true, meta: { call: { id: '1.3.812', participant: 'device:pc', name: 'You' } } as Message['meta'] });
const answer = base(3, { authorId: 'ag_emil', authorKind: 'agent', meta: { call: { id: '1.3.812', participant: 'agent:ag_emil', name: 'Emil', spoken: true } } as Message['meta'] });
const joined = base(4, { kind: 'status', authorId: 'system', authorKind: 'system', silent: true, body: 'Pixel joined', meta: { status: { type: 'note', text: 'Pixel joined', details: { callId: '1.3.812' } } } as Message['meta'] });
const typed = base(5, { body: 'typed after the call' });
const quiet = base(6, { silent: true, body: 'a quiet line' });

test('callLine: the call\'s lines and join notes are the call\'s; the record and every other row are the chat\'s', () => {
  assert.equal(callLine(item), false, 'the record is the chat\'s call item');
  assert.equal(callLine(said), true);
  assert.equal(callLine(answer), true, 'an agent\'s spoken answer too – it is not "new" in the chat');
  assert.equal(callLine(joined), true);
  assert.equal(callLine(typed), false);
  assert.equal(previewable(item), true, 'a call item previews although its row is quiet');
  assert.equal(previewable(answer), false);
  assert.equal(previewable(quiet), false);
  assert.equal(previewable(typed), true);
});

// Rows that only look like call rows: a text row carrying a join note's details, a status row whose call has no lines array.
const textWithCallId = base(8, { body: 'not a note', meta: { status: { type: 'note', text: 'x', details: { callId: '1.3.812' } } } as Message['meta'] });
const recordWithoutLines = base(9, { kind: 'status', authorId: 'system', authorKind: 'system', silent: true, meta: { call: { id: '1.3.812', participant: 'device:pc', name: 'PC' } } as Message['meta'] });
const ROWS = [item, said, answer, joined, typed, quiet, base(7, { meta: {} }), textWithCallId, recordWithoutLines];

test('CALL_LINE_SQL and CALL_ITEM_SQL say what callLine and previewable say, row for row (unread and preview read them)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE messages (id TEXT, kind TEXT, silent INTEGER, meta TEXT)');
  const add = db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?)');
  for (const message of ROWS) add.run(message.id, message.kind, message.silent ? 1 : 0, JSON.stringify(message.meta));
  const sql = (id: string, where: string) => (db.prepare(`SELECT (${where}) AS hit FROM messages WHERE id = ?`).get(id) as { hit: number }).hit === 1;
  for (const row of ROWS) {
    assert.equal(sql(row.id, CALL_LINE_SQL), callLine(row), `callLine of ${row.id}`);
    assert.equal(sql(row.id, `NOT ${CALL_LINE_SQL}`), !callLine(row), `no NULL slips through for ${row.id}`);
    assert.equal(sql(row.id, CALL_ITEM_SQL), callRecord(row) !== undefined, `callRecord of ${row.id}`);
    assert.equal(sql(row.id, `(silent = 0 AND NOT ${CALL_LINE_SQL}) OR ${CALL_ITEM_SQL}`), previewable(row), `previewable of ${row.id}`);
  }
  db.close();
});

test('the rows: the call is one item; its lines fold into it, join notes too; a line whose call is not loaded shows nowhere', () => {
  const rows = groupRows([item, said, answer, joined, typed]);
  assert.deepEqual(rows.map((row) => row.kind), ['call', 'message']);
  assert.deepEqual(rows[0].kind === 'call' ? rows[0].messages.map((message) => message.id) : [], ['msg_1', 'msg_2', 'msg_3', 'msg_4']);
  assert.deepEqual(groupRows([answer, typed]).map((row) => (row.kind === 'message' ? row.message.id : row.kind)), ['msg_5'], 'no stray call line in the chat');
});

test('the item\'s two lines: the end verdict\'s "Summary:" line, flat and short; none without it', () => {
  assert.equal(summaryText('Emil: yes – checks the cover\nSummary: Emil read the cover text. You want a shorter first line.'), 'Emil read the cover text. You want a shorter first line.');
  assert.equal(summaryText('**Summary:** Kurzer Anruf über das Buch.'), 'Kurzer Anruf über das Buch.');
  assert.equal(summaryText('Emil: no'), undefined);
  assert.ok(summaryText(`Summary: ${'word '.repeat(200)}`)!.length <= 600);
  const list = 'Einkaufsliste für drei: Milch, Eier, Brot, Butter, Käse, Äpfel, Bananen, Kaffee, Nudeln, Tomaten, Reis, Zucker, Mehl, Joghurt, Salz.';
  assert.equal(summaryText(`Emil: no
Summary: ${list}`), list, 'a spoken list stays whole in the call item (S8, 11.12.2026)');
});
