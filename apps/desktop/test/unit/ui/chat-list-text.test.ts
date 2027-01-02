// The chat list's texts (B-044 visual pass): a row's preview never ends in a bare "Mira:" (row-preview.ts),
// previews and message-search hits show text as written – escapes resolved, underscores inside words
// kept (lib/format.ts plainPreview) – and the searched words are found for marking (lib/mark-ranges.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { markRanges } from '../../../src/ui/lib/mark-ranges.ts';
import { rowPreview } from '../../../src/ui/chat/row-preview.ts';
import { messagesFor } from '../../../src/ui/lib/store.ts';
import { hitSnippet } from '../../../src/ui/chat/search-snippet.ts';

const NAMES: Record<string, string> = { ag_mira: 'Mira', ag_ava: 'Ava' };
const nameOf = (id: string) => NAMES[id];

/**
 * The chat's row as the list shows it: the preview is read from the chat's own line list
 * (store.ts newestLine), so `last` – the newest line – is put there instead of into the summary (`text` '' is a streaming line).
 */
function chat(over: Partial<Omit<ConversationSummary, 'last'>> & { newest?: { text: string; authorId: string } } = {}): ConversationSummary {
  const { newest: last, ...rest } = over;
  messagesFor('c1').value = last ? [{
    id: 'm1', conversationId: 'c1', seq: 1, authorId: last.authorId, authorKind: last.authorId === 'human' ? 'human' : 'agent', kind: 'text', body: last.text,
    attachments: [], mentions: [], priority: 'normal', state: last.text ? 'final' : 'streaming', silent: false, meta: {}, createdAt: 1,
  }] : [];
  const members = ['human', 'ag_mira', 'ag_ava'].map((memberId) => ({ memberId, kind: memberId === 'human' ? 'human' : 'agent' }));
  return { id: 'c1', title: 'Launch', members, ...rest } as unknown as ConversationSummary;
}

test('rowPreview: the sender in groups, never a bare "Name:" for a message without text yet', () => {
  assert.equal(rowPreview(chat({ newest: { text: 'Draft is **ready**', authorId: 'ag_mira' } }), nameOf), 'Mira: Draft is ready');
  assert.equal(rowPreview(chat({ newest: { text: 'ok', authorId: 'human' } }), nameOf), 'You: ok');
  assert.equal(rowPreview(chat({ newest: { text: '', authorId: 'ag_mira' } }), nameOf), '', 'done without text: an empty line, no "Mira:"');
  assert.equal(rowPreview(chat({ draft: 'my _draft_' }), nameOf), 'Draft: my draft');
});

test('hitSnippet: a long message shows its first match near the start of the hit, never only its opening', () => {
  const body = 'Done the task. [20:07] Sam Keller: [task task_1m5zc5amjjs0kb0df] Approve the date \\· Ava: we can launch on Monday';
  const text = hitSnippet(body, 'launch', 'fallback');
  assert.match(text, /^…\S/, 'cut at a word boundary, marked as cut');
  assert.ok(text.indexOf('launch') <= 26, text);
  assert.deepEqual(markRanges(text, 'launch').length, 1);
  assert.equal(hitSnippet('launch it', 'launch', 'fallback'), 'launch it', 'an early match: the text from its start');
  assert.equal(hitSnippet('Ünïcode', 'unicode', '…Ünïcode…'), '…Ünïcode…', 'no visible match: the runtime snippet');
  assert.ok(hitSnippet(`${'word '.repeat(80)}launch`, 'launch', '').length <= 160);
});
