// The chat list's texts (B-044 visual pass): a row's preview never ends in a bare "Mira:" (row-preview.ts),
// previews and message-search hits show text as written – escapes resolved, underscores inside words
// kept (lib/format.ts plainPreview) – and the searched words are found for marking (lib/mark-ranges.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { excerpt } from '../../../src/shared/text/chat-names.ts';
import { plainPreview } from '../../../src/ui/lib/format.ts';
import { markRanges } from '../../../src/ui/lib/mark-ranges.ts';
import { rowPreview } from '../../../src/ui/chat/row-preview.ts';
import { messagesFor } from '../../../src/ui/lib/store.ts';
import { hitSnippet } from '../../../src/ui/chat/search-snippet.ts';

test('plainPreview: escapes resolved, underscores inside words kept, markup around words stripped', () => {
  assert.equal(plainPreview('Done the task. \\[18:21] Sam Keller: [task task_1m5z62] Approve'), 'Done the task. [18:21] Sam Keller: [task task_1m5z62] Approve');
  assert.equal(plainPreview('**Bold** and _italic_ and *this* – `code`'), 'Bold and italic and this – code');
  assert.equal(plainPreview('# Heading\n> quote\n* item with snake_case_name'), 'Heading quote item with snake_case_name');
  assert.equal(plainPreview('See [the plan](https://example.com) ![img](a.png)'), 'See the plan');
  assert.equal(plainPreview('a \\* b and 5 * 3'), 'a * b and 5 * 3', 'an escaped or lone asterisk is text');
  assert.equal(plainPreview('```js\nconst x = 1;\n```\nafter'), 'after');
  assert.equal(plainPreview('x'.repeat(10), 5), 'xxxx…');
});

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

test('plainPreview: inline code stays literal, a fence is skipped whole (backticks or tildes, closed by its own marker)', () => {
  assert.equal(plainPreview('Run `cat log | sort`'), 'Run cat log | sort');
  assert.equal(plainPreview('Use `a * b * c` and `_x_` or `[a](b)`'), 'Use a * b * c and _x_ or [a](b)');
  assert.equal(plainPreview('| a | b |\n| c | d |'), 'a b c d', 'a pipe outside code is still a table separator');
  assert.equal(plainPreview('~~~txt\nObsolete\n~~~\nFinal answer'), 'Final answer');
  assert.equal(plainPreview('````md\n```\ninner\n```\n````\nFinal'), 'Final', 'a longer fence closes only at its own length');
  assert.equal(plainPreview('~~~\nCrossed ```\nstill inside\n~~~\nthen'), 'then', 'the closing marker matches the opener');
  assert.equal(plainPreview('Final answer\n~~~txt\nunfinished'), 'Final answer', 'an unfinished fence runs to the end');
  assert.equal(plainPreview('a ~~old~~ b'), 'a old b', 'ordinary strike-through is still stripped');
});

test('rowPreview: the sender in groups, never a bare "Name:" for a message without text yet', () => {
  assert.equal(rowPreview(chat({ newest: { text: 'Draft is **ready**', authorId: 'ag_mira' } }), nameOf), 'Mira: Draft is ready');
  assert.equal(rowPreview(chat({ newest: { text: 'ok', authorId: 'human' } }), nameOf), 'You: ok');
  assert.equal(rowPreview(chat({ newest: { text: '', authorId: 'ag_mira' } }), nameOf), '', 'done without text: an empty line, no "Mira:"');
  assert.equal(rowPreview(chat({ draft: 'my _draft_' }), nameOf), 'Draft: my draft');
});

test('rowPreview: while agents work on a message without text, the chat header\'s live line (one source for who works)', () => {
  const live = () => 'Ava: running a command, Mira: running a command';
  const empty = chat({ newest: { text: '', authorId: 'ag_mira' } });
  assert.equal(rowPreview(empty, nameOf, live), 'Ava: running a command, Mira: running a command');
  assert.equal(rowPreview(empty, nameOf, () => ''), '', 'nobody works (the line from the running runs is empty): nothing');
  assert.equal(rowPreview(chat({ newest: { text: 'ok', authorId: 'ag_ava' } }), nameOf, live), 'Ava: ok', 'a message with text stays the preview');
});

test('markRanges: every query word (2+ characters, any case), merged and in order', () => {
  assert.deepEqual(markRanges('Launch plan for the launch', 'launch'), [[0, 6], [20, 26]]);
  assert.deepEqual(markRanges('Launch plan', 'LA pl'), [[0, 2], [7, 9]], 'a word start wins: "la" only in "Launch", not also inside "plan"');
  assert.deepEqual(markRanges('Replan', 'plan'), [[2, 6]], 'found only inside a word: marked there');
  assert.deepEqual(markRanges('abcd', 'abc bcd'), [[0, 4]], 'overlapping hits are one mark');
  assert.deepEqual(markRanges('Launch', 'l'), [], 'one letter marks nothing');
  assert.deepEqual(markRanges('', 'launch'), []);
});

test('markRanges: marks the real word when lowercasing changes length, and a combining mark continues its word', () => {
  const marked = (text: string, query: string) => markRanges(text, query).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(marked('\u0130zmir Launch!', 'launch'), ['Launch'], 'a dotted capital I before the hit');
  assert.deepEqual(marked('\u0130\u0130 Launch and \u0130 launch', 'launch'), ['Launch', 'launch'], 'repeated expansions');
  assert.deepEqual(marked('\u0130zmir Launch!', 'zmir'), ['zmir'], 'an inside-only hit after the expansion is marked at its own letters');
  assert.deepEqual(marked('\u0130zmir', 'i\u0307z'), ['\u0130z'], 'the expanded character itself is marked whole');
  assert.deepEqual(marked('Cafe\u0301plan Plan', 'plan'), ['Plan'], 'combining accent: no word start inside');
  assert.deepEqual(marked('Caf\u00e9plan Plan', 'plan'), ['Plan'], 'precomposed accent: same');
  assert.deepEqual(marked('Cafe\u0301plan', 'plan'), ['plan'], 'no word-start hit: the inside hit stays');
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

test('hitSnippet: a code-only hit shows its code, and clipping never ends in half an emoji', () => {
  const hit = (body: string, query: string): string => hitSnippet(body, query, excerpt(body, 200, query));
  assert.equal(hit('```txt\nFalcon\n```', 'falcon'), 'Falcon', 'code only: the code, without its fence lines');
  assert.equal(hit('~~~\nfalcon heavy\n~~~', 'falcon'), 'falcon heavy');
  assert.equal(hit('Falcon is next\n```\nx\n```', 'falcon'), 'Falcon is next', 'prose with a match: unchanged');
  const code = hit(`\`\`\`\n${'x '.repeat(200)}Falcon\n\`\`\``, 'falcon');
  assert.ok(code.includes('Falcon') && code.length <= 160, 'a long code hit stays bounded and starts near the word');
  const split = hitSnippet(`Launch ${'x'.repeat(151)}\u{1f4ca} today`, 'launch', '');
  assert.ok(split.isWellFormed() && split.length <= 160 && split.endsWith('…') && !split.includes('\u{1f4ca}'), 'a pair at the cut is dropped whole');
  const fits = hitSnippet(`Launch ${'x'.repeat(150)}\u{1f4ca}`, 'launch', '');
  assert.equal(fits.length, 159, 'an emoji that fits exactly stays');
  assert.ok(fits.endsWith('\u{1f4ca}') && fits.isWellFormed());
  const late = hitSnippet(`${'word '.repeat(40)}launch ${'y'.repeat(140)}\u{1f4ca}${'z'.repeat(20)}`, 'launch', '');
  assert.ok(late.startsWith('…') && late.isWellFormed() && late.length <= 160, 'the shorter window after a leading ellipsis');
  assert.ok(hitSnippet('nothing', 'zzz', `${'a'.repeat(158)}\u{1f4ca}b`).isWellFormed(), 'the runtime snippet is clipped the same way');
});
