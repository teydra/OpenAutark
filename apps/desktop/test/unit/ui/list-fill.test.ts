// The message list fetches older lines no scroll can reach (src/ui/chat/list-fill.ts, task 21.1.67): after a long call its
// newest rows fold into the call's one item, so the list cannot scroll and onScroll never widened it.
// Owns: these assertions only. Never: renders (the window tests do).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { groupRows } from '../../../src/ui/chat/message-rows.ts';
import { fillsOlder } from '../../../src/ui/chat/list-fill.ts';

const text = (seq: number): Message => ({
  id: `msg_${seq}`, conversationId: 'cv_fill', seq, authorId: 'human', authorKind: 'human', kind: 'text', body: `#${seq}`, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: seq,
}) as Message;
const said = (seq: number): Message => ({ ...text(seq), meta: { call: { id: 'call_long', participant: 'device:pc', name: 'laptop' } } }) as Message;
const callRow = (seq: number, lines: number[]): Message => {
  const call: CallRecord = { id: 'call_long', participant: 'device:pc', name: 'laptop', startedAt: seq, lines: lines.map((line) => ({ at: line, from: 'device:pc', name: 'Gerd', text: `#${line}`, messageId: `msg_${line}` })) };
  return { ...text(seq), authorId: 'system', authorKind: 'system', kind: 'status', silent: true, meta: { status: { type: 'note', text: 'Call from laptop' }, call } } as Message;
};

test('after a long call the newest window holds no row a scroll could start from', () => {
  const lines = Array.from({ length: 120 }, (_, i) => i + 3);
  const chat = [text(1), callRow(2, lines), ...lines.map(said)];
  const window = chat.slice(-80); // MessageList's first window: only call lines, their call's item older than it
  assert.equal(groupRows(window).length, 0, 'the 80 newest lines show nowhere');
  assert.equal(groupRows(chat.slice(-121)).length, 1, 'once the call\'s row is in the window, they are its one item');
});

test('the list widens by itself when older lines exist and no scroll reaches them', () => {
  const base = { older: true, busy: false, overflows: false, stuckAtTop: false };
  assert.equal(fillsOlder(base), true, 'rows shorter than the box');
  assert.equal(fillsOlder({ ...base, overflows: true }), false, 'the person can scroll: onScroll widens');
  assert.equal(fillsOlder({ ...base, overflows: true, stuckAtTop: true }), true, 'at the top, a widening added no height');
  assert.equal(fillsOlder({ ...base, older: false }), false, 'nothing older');
  assert.equal(fillsOlder({ ...base, busy: true }), false, 'a page is loading');
});

test('MessageList asks list-fill for every chat, not only a task\'s room', () => {
  const view = readFileSync(new URL('../../../src/ui/chat/MessageList.tsx', import.meta.url), 'utf8'); // a .tsx file does not load here
  assert.match(view, /fillsOlder\(view\)/);
  assert.doesNotMatch(view, /if \(!room \|\|/, 'the room-only self-fill is gone');
});
