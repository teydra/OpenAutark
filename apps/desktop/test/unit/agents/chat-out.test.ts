// The <chat> blocks of the one-context model (agents/chat-out.ts), the chat overview line (context/chat-overview.ts) and
// the line label (context/render.ts lineLabel): several blocks and addresses, push/quiet, files, an unterminated block,
// posting once as the closing tag arrives, a block to a chat I am no member of, an @mention of the person from a quiet
// line, and a push line that reaches every agent of a group.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox, chatBlocks, notMemberNote } from '../../../src/runtime/agents/chat-out.ts';
import { stripIdle } from '../../../src/runtime/agents/idle-mark.ts';
import { chatOverview, overviewLine } from '../../../src/runtime/context/chat-overview.ts';
import { excerpt } from '../../../src/shared/text/chat-names.ts';
import { lineLabel } from '../../../src/runtime/context/render.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

test('chatBlocks: several blocks, several addresses, push and quiet, files – the rest stays outside', () => {
  const text = 'I look at both.\n<chat to="ch_a ch_b" push>Release is out.</chat>\nmore thinking\n<chat to="ch_c" quiet files="out/a.png, out/b.pdf">\nFor the record.\n</chat>';
  const { blocks, rest, open } = chatBlocks(text);
  assert.equal(open, false);
  assert.deepEqual(blocks, [
    { to: ['ch_a', 'ch_b'], level: 'push', files: [], body: 'Release is out.' },
    { to: ['ch_c'], level: 'quiet', files: ['out/a.png', 'out/b.pdf'], body: 'For the record.' },
  ]);
  assert.equal(rest, 'I look at both.\n\nmore thinking');
  assert.deepEqual(chatBlocks('<chat to="ch_a, ch_b">Hi</chat>').blocks[0].to, ['ch_a', 'ch_b'], 'commas separate too');
  assert.equal(chatBlocks('<chat to="ch_a">Hi</chat>').blocks[0].level, 'normal');
});

// 09.12.2026 (task 24.4.47): a closing tag in code is quoted text – the block closes at the first real one.
test('chatBlocks: a </chat> inside inline code or a ``` fence does not close the block', () => {
  const inline = chatBlocks('<chat to="ch_a">Close a block with `</chat>` and go on.</chat> after', { final: true });
  assert.deepEqual(inline.blocks.map((block) => block.body), ['Close a block with `</chat>` and go on.']);
  assert.equal(inline.rest, 'after');
  const fence = chatBlocks('<chat to="ch_a">Example:\n```\n<chat to="x">hi</chat>\n```\nDone.</chat>', { final: true });
  assert.deepEqual(fence.blocks.map((block) => block.body), ['Example:\n```\n<chat to="x">hi</chat>\n```\nDone.']);
  const closing = chatBlocks('<chat to="ch_a">Look:\n```ui\n{}\n```</chat> after', { final: true });
  assert.deepEqual([closing.blocks[0]?.body, closing.rest], ['Look:\n```ui\n{}\n```', 'after'], 'a closing fence right before the real tag');
  assert.equal(chatBlocks('<chat to="ch_a">Never closed:\n```</chat>', { final: true }).blocks[0]?.body, 'Never closed:\n```', 'a fence that never closes quotes nothing');
  const stream = chatBlocks('<chat to="ch_a">Use `</chat>` to end it', {});
  assert.deepEqual([stream.blocks.length, stream.open], [0, true], 'a stream: the quoted tag leaves the block open');
  assert.equal(chatBlocks('<chat to="ch_a">An unclosed ``` fence </chat>', { final: true }).blocks[0]?.body, 'An unclosed ``` fence', 'a lone ``` is no fence');
});

test('chatBlocks: </chat > – whitespace before >, any case – closes a block', () => {
  const out = chatBlocks('<chat to="ch_a">One</chat >two<chat to="ch_b" quiet>Three</CHAT\n>', { final: true });
  assert.deepEqual(out.blocks.map((block) => [block.to, block.body]), [[['ch_a'], 'One'], [['ch_b'], 'Three']]);
  assert.equal(out.rest, 'two');
});

test('chatBlocks: an unterminated block waits mid-stream and closes at the end of the final text', () => {
  const mid = chatBlocks('Done.\n<chat to="ch_a">Half of it');
  assert.deepEqual([mid.blocks.length, mid.open], [0, true]);
  const final = chatBlocks('Done.\n<chat to="ch_a">All of it', { final: true });
  assert.deepEqual(final.blocks, [{ to: ['ch_a'], level: 'normal', files: [], body: 'All of it' }]);
  assert.equal(final.rest, 'Done.');
});

function room() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  h.org.add(agent('ag_max', 'Max'));
  const mine = h.chats.create({ title: 'Rechnungen', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Kernteam', agentIds: ['ag_tom', 'ag_lea', 'ag_max'], createdBy: HUMAN_ID });
  const foreign = h.chats.create({ title: 'Other', agentIds: ['ag_lea'], createdBy: HUMAN_ID });
  const runs: Array<{ kind: string; data?: unknown }> = [];
  h.services.runs = { item: (_runId: string, item: { kind: string; data?: unknown }) => { runs.push(item); } } as unknown as typeof h.services.runs;
  const tom = (chatId: string) => h.chats.messages(chatId, { limit: 50 }).filter((message) => message.authorId === 'ag_tom');
  return { ...h, mine, group, foreign, runs, tom };
}

test('the outbox posts a block once, as soon as its closing tag arrives, with its level; a foreign chat gets a note', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(`Thinking… <chat to="${h.mine.id} ${h.foreign.id}" push>Paid`);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'not before the closing tag');
  out.text(' the invoice.</chat> and on');
  await out.done();
  out.segment(`Thinking… <chat to="${h.mine.id} ${h.foreign.id}" push>Paid the invoice.</chat>`, true); // the same block in the final text
  await out.done();
  const posted = h.tom(h.mine.id);
  assert.deepEqual(posted.map((message) => [message.body, message.priority, message.silent, message.runId]), [['Paid the invoice.', 'important', false, 'run_1']]);
  assert.deepEqual(h.tom(h.foreign.id), []);
  assert.deepEqual(out.notes, [notMemberNote(h.foreign.id)]);
  assert.deepEqual(out.posted, [h.mine.id]);
  assert.ok(h.runs.some((item) => (item.data as { chatOut?: string }).chatOut === notMemberNote(h.foreign.id)), 'the run log names it');
});

test('the outbox: a quoted </chat> in the stream posts nothing early; the real closing tag posts the whole block (24.4.47)', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(`<chat to="${h.mine.id}">Write \`</chat>\``);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'a quoted closing tag posts nothing');
  out.text(' to close it.</chat >');
  await out.done();
  assert.deepEqual(h.tom(h.mine.id).map((message) => message.body), ['Write `</chat>` to close it.']);
});

test('a quiet line: no unread, no notification – but an @mention of the person reaches them (a reply: only push rings)', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${h.mine.id}" quiet>Noted for the record.</chat>`, true);
  await out.done();
  assert.equal(h.tom(h.mine.id)[0].silent, true);
  assert.equal(h.notified.length, 0);
  out.segment(`<chat to="${h.mine.id}" quiet>@CEO the upload needs your code.</chat>`, true);
  await out.done();
  assert.equal(h.tom(h.mine.id)[1].silent, false, 'a quiet line that names the person is a normal line');
  assert.deepEqual(h.notified.map((note) => note.kind), ['reply'], 'KI-Runde 17.11.2026: the @mention by an agent addresses the person and does not ring them');
});

test('CEO 14.12.2026: a push line in a group reaches at once only the agents it names with @', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${h.group.id}" push>Stop – the API key is revoked.</chat>`, true);
  await out.done();
  assert.equal(h.urgent.length, 0, 'named nobody: the others read it at their next turn');
  const named = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_2' });
  named.segment(`<chat to="${h.group.id}" push>@Lea stop – the API key is revoked.</chat>`, true);
  await named.done();
  assert.deepEqual(h.urgent.map((item) => item.agentId), ['ag_lea']);
});

test('"## My chats": a stable line per chat; unseen lines of others get one news mark, never in the waking chat; each line names its chat', () => {
  const h = room();
  const before = chatOverview(h.services, 'ag_tom');
  assert.ok(before.startsWith('## My chats\n') && before.includes(`\n${h.mine.id} · `), before);
  const line = before.split('\n').find((entry) => entry.startsWith(h.mine.id))!;
  assert.match(line, /Rechnungen/, line);
  assert.ok(!before.includes(h.foreign.id), 'CEO 16.12.2026: only chats Tom is in – Lea\'s chat with the person stays out');
  assert.match(line, /^ch_\w+ · 1:1 with .*person.* "Rechnungen"/, 'KI-Texte 02.12.2026: the line says what the chat is and who is in it, a person marked');
  h.chats.send({ conversationId: h.mine.id, authorId: HUMAN_ID, body: `Bitte prüfen: ${'x'.repeat(200)}` });
  const summary = h.chats.list({ forMember: 'ag_tom', includeHidden: true }).find((chat) => chat.id === h.mine.id)!;
  assert.equal(overviewLine(h.services, summary, 'ag_tom'), line, 'the line itself never changes with a post');
  const marked = chatOverview(h.services, 'ag_tom').split('\n').find((line) => line.startsWith(h.mine.id))!;
  assert.match(marked, / · 1 new · newest \S+ \w{3} \d+ \w{3} \d\d:\d\d: "Bitte prüfen: x+…"$/, marked);
  assert.equal(chatOverview(h.services, 'ag_tom', h.mine.id), before, 'the chat whose lines come in this input: no mark');
  assert.equal(excerpt('a\n b   c'), 'a b c');
  const [message] = h.chats.messages(h.mine.id, { limit: 1 });
  assert.match(lineLabel(renderContext(h.services, 'ag_tom'), message), new RegExp(`^\\[${h.mine.id} "Rechnungen" · CEO · \\d\\d:\\d\\d #${message.seq}\\]$`));
});

test('a block that only imitates a call ("[ran …]") is never posted; the run log notes it (feedback 33b2e3af, 20.11.)', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${h.mine.id}">[ran WebSearch: {"query":"best text to speech API"}]</chat>\n<chat to="${h.mine.id}">Real answer.</chat>`, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id).map((message) => message.body), ['Real answer.']);
  assert.ok(out.notes.some((line) => line.includes('only imitated a tool call')));
});

test('"[ran out of …" at the start of a block is prose and posts (review 20.11.)', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${h.mine.id}">[ran out of time on the export – it continues tomorrow]</chat>`, true);
  await out.done();
  assert.equal(h.tom(h.mine.id).length, 1);
});

// 09.12.2026 (#503, Vera's review): one code-range scanner – CommonMark fence lengths, an unclosed fence inert to the end,
// tags matched in the text as written, and the same posts however the stream splits. Every quoted case asserts at the OUTBOX:
// the stream and the final text each land nothing.
const BIG = '`'.repeat(4);
const TICKS = '`'.repeat(3);

/** Feeds `chunks` as stream deltas, then the whole text as the final one; the bodies posted after each step. `@@` stands for the chat's id. */
async function landed(template: string, split: number | 'chars' | 'whole') {
  const h = room();
  const whole = template.replaceAll('@@', h.mine.id);
  const chunks = split === 'whole' ? [whole] : split === 'chars' ? [...whole] : [whole.slice(0, split), whole.slice(split)];
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  for (const chunk of chunks) out.text(chunk);
  await out.done();
  const streamed = h.tom(h.mine.id).map((message) => message.body);
  out.segment(whole, true);
  await out.done();
  return { mine: h.mine.id, streamed, final: h.tom(h.mine.id).map((message) => message.body) };
}

test('#503 (a): a four-backtick fence holding a ``` line keeps its quoted block inert – streamed and final', async () => {
  const h = room();
  const text = `Example:\n${BIG}\n${TICKS}\n<chat to="${h.mine.id}">hi</chat>\n${BIG}\nDone.`;
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(text);
  out.segment(text, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'no message lands');
  assert.deepEqual(chatBlocks(text, { final: true }).blocks, []);
});

test('#503 (b): the same fence holding <idle/> – the mark stays, strips nothing and sets no idle', () => {
  const text = `Example:\n${BIG}\n${TICKS}\n<idle/>\n${BIG}\nDone.`;
  assert.deepEqual(stripIdle(text), { text, idle: false });
  const out = chatBlocks(text, { final: true });
  assert.equal(out.idle, false);
  assert.equal(out.rest, text);
});

test('#503 (c): an unclosed ``` fence holding a quoted block is inert to the end – nothing posts in the stream or at the turn end', async () => {
  const h = room();
  const text = `Look:\n${TICKS}\n<chat to="${h.mine.id}">hi</chat>`;
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(text);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'not in the stream');
  out.segment(text, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'not at the turn end');
  assert.deepEqual(chatBlocks(text, { final: true }).blocks, []);
  assert.equal(stripIdle(`${TICKS}\n<idle/>`).idle, false, 'the idle mark in an unclosed fence is quoted too');
});

test('#503 (d): a ~~~ fence with a ``` line inside is one fence; its quoted block does not post', async () => {
  const h = room();
  const text = `~~~\n${TICKS}\n<chat to="${h.mine.id}">hi</chat>\n~~~\nafter`;
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(text);
  out.segment(text, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), []);
  assert.equal(chatBlocks(text, { final: true }).rest, text);
});

test('#503 (e): a double-backtick span holding a backtick and a tag is quoted; the block closes at the real tag', async () => {
  const h = room();
  const quotedBlock = 'Say `` ` `` and `` <chat to="' + h.mine.id + '">x</chat> `` – done.';
  const real = '<chat to="' + h.mine.id + '">Write ``a ` </chat> b`` to end it.</chat>';
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.text(quotedBlock);
  out.segment(quotedBlock, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id), [], 'a quoted block posts nothing');
  out.text(real);
  out.segment(real, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id).map((message) => message.body), ['Write ``a ` </chat> b`` to end it.']);
});

test('#503: a closing fence right before the real tag, and a real block after a properly closed longer fence, post once', async () => {
  const h = room();
  const first = `<chat to="${h.mine.id}">Look:\n${TICKS}ui\n{}\n${TICKS}</chat> after`;
  const second = `${BIG}\n${TICKS}\n${BIG}\n<chat to="${h.mine.id}">real</chat>`;
  const tilde = `<chat to="${h.mine.id}">T:\n~~~\ncode\n~~~</chat>`;
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  for (const text of [first, second, tilde]) { out.text(text); out.segment(text, true); }
  await out.done();
  assert.deepEqual(h.tom(h.mine.id).map((message) => message.body), [`Look:\n${TICKS}ui\n{}\n${TICKS}`, 'real', 'T:\n~~~\ncode\n~~~']);
});

test('#503: spaces after a closing fence close it; text after it, a shorter fence or the other character do not', () => {
  const closes = (text: string) => chatBlocks(`${text}\n<chat to="x">hi</chat>`, { final: true }).blocks.length;
  assert.equal(closes(`${TICKS}\ncode\n${TICKS}   `), 1, 'spaces only');
  assert.equal(closes(`${TICKS}\ncode\n${TICKS} text`), 0, 'a line with words is content');
  assert.equal(closes(`${BIG}\ncode\n${TICKS}`), 0, 'a shorter fence is content');
  assert.equal(closes(`${TICKS}\ncode\n~~~`), 0, 'the other character is content');
  assert.equal(closes(`${TICKS}\ncode\n${BIG}`), 1, 'a longer fence closes');
  assert.equal(closes(`   ${TICKS}js\ncode\n   ${TICKS}`), 1, 'up to three spaces of indent');
  assert.equal(closes(`${TICKS}a\`b\ncode`), 1, 'a backtick in a backtick fence\'s info string: no fence');
});

test('#503: tags are matched as written – </chat + a code span + > is no closing tag', () => {
  const text = '<chat to="x">Typo: </chat`a`> still open. Real end.</chat>';
  assert.deepEqual(chatBlocks(text, { final: true }).blocks.map((block) => block.body), ['Typo: </chat`a`> still open. Real end.']);
  const idle = stripIdle('<idle`a`/> stays');
  assert.deepEqual(idle, { text: '<idle`a`/> stays', idle: false });
});

// Vera 17:18: one reply posts the same wherever the stream splits – also right after the real closing tag and inside it.
test('#503: every split of a reply posts what the whole reply posts, in the stream and after the final text', async () => {
  const to = (body: string) => `<chat to="@@">${body}</chat>`;
  const id = '@@';
  const replies: Array<{ text: string; posts: string[] }> = [
    { text: `${to('one')} ${TICKS}\n${to('two')}\n${TICKS}`, posts: ['one', 'two'] },
    { text: `Hm.\n${to('x')}\n${TICKS}\n${to('quoted')}\n${TICKS}\n${to('y')}`, posts: ['x', 'y'] },
    { text: `<chat to="${id}">Look:\n${TICKS}ui\n{}\n${TICKS}</chat> \`\n${to('z')}`, posts: [`Look:\n${TICKS}ui\n{}\n${TICKS}`, 'z'] },
    { text: `<chat to="${id}">p</chat\n>q<chat to="${id}">use \`</chat>\` here</chat >`, posts: ['p', 'use `</chat>` here'] },
  ];
  for (const { text, posts } of replies) {
    const whole = await landed(text, 'whole');
    assert.deepEqual(whole.final, posts, `the whole reply posts ${posts.join(' + ')}`);
    const length = text.replaceAll('@@', room().mine.id).length;
    for (const split of [...Array(length - 1).keys()].map((index) => index + 1 as number | 'chars')) {
      const got = await landed(text, split);
      assert.deepEqual(got.final, whole.final, `after the final text, split at ${String(split)} of ${JSON.stringify(text)}`);
      assert.deepEqual(got.streamed, whole.streamed, `in the stream, split at ${String(split)} of ${JSON.stringify(text)}`);
    }
    const chars = await landed(text, 'chars');
    assert.deepEqual([chars.streamed, chars.final], [whole.streamed, whole.final], 'one character at a time');
  }
});


test('#503: multiline inline code waits for its delimiter and preserves quoted markers', async () => {
  const example = 'Example: `` first line\n<chat to="@@">example</chat>\n<idle/>\nlast line `` end.';
  for (const split of ['whole', 'chars', example.indexOf('\nlast line')] as const) {
    const { streamed, final } = await landed(example, split);
    assert.deepEqual([streamed, final], [[], []]);
  }
  assert.deepEqual(stripIdle(example), { text: example, idle: false });
  assert.equal(chatBlocks(example, { final: true }).idle, false);
  assert.equal(stripIdle('Unpaired ` text\n\n<idle/>').idle, true, 'a blank line ends the paragraph');
});

test('#503: fenced code in a blockquote does not post; leaving the quote ends its fence', async () => {
  const code = '> > ~~~~\n> > ~~~\n> > <chat to="@@">example</chat>\n> > <idle/>\n> > ~~~~';
  assert.deepEqual(stripIdle(code), { text: code, idle: false });
  assert.equal(chatBlocks(code, { final: true }).idle, false);
  const closed = await landed(code, 'chars');
  assert.deepEqual([closed.streamed, closed.final], [[], []]);
  const next = await landed(code.replace(/\n> > ~~~~$/, '') + '\n<chat to="@@">Outside the quote.</chat>', 'chars');
  assert.deepEqual([next.streamed, next.final], [['Outside the quote.'], ['Outside the quote.']]);
});

test('#503: a fence at the start of the rendered chat body protects its contents', async () => {
  const body = '~~~text\nExample <chat to="@@">not a second post</chat> and <idle/>.\n~~~';
  const expected = (id: string) => [body.replaceAll('@@', id)];
  for (const leading of ['', ' \t  ', '\n\n    ']) {
    const text = '<chat to="@@">' + leading + body + '</chat>';
    for (const split of ['whole', 'chars', text.indexOf('\n~~~')] as const) {
      const { mine, streamed, final } = await landed(text, split);
      assert.deepEqual([streamed, final], [expected(mine), expected(mine)]);
    }
    assert.equal(chatBlocks(text, { final: true }).idle, false);
  }
});

// 10.12.2026 (#503, Vera's round 3): code is what marked renders as code, so quotes, lists, headings and escapes count as
// they show. Each case lands the same whole and one character at a time. `real` posts at the latest with the final text.
const chat = (body: string) => `<chat to="@@">${body}</chat>`;
const q = chat('quoted');
const real = chat('real');
const CASES: Array<[name: string, text: string, posts: string[]]> = [
  ['an escaped backtick opens no span: the span after it quotes (F1)', `Escape: \\\` and \` ${q} \` end.`, []],
  ['an escaped backtick pairs with no later one (F1)', `Escape \\\` here.\n${real} and \`x\`.`, ['real']],
  ['a fence in a list item (F2)', `- ${TICKS}\n  ${q}\n  ${TICKS}\nafter`, []],
  ['a fence in a numbered item (F2)', `1. ${TICKS}\n   ${q}\n   ${TICKS}`, []],
  ['a ~~~ fence in a star item (F2)', `* ~~~\n  ${q}\n  ~~~`, []],
  ['a fence in a list in a quote (F2)', `> - ${TICKS}\n>   ${q}\n>   ${TICKS}`, []],
  ['a fence indented four in a nested item, a blank line in it (F2)', `Steps:\n- a\n  - b:\n    ${TICKS}\n    x\n\n    ${q}\n    ${TICKS}`, []],
  ['after a fence in a list item a block is real (F2)', `- ${TICKS}\n  x\n  ${TICKS}\n${real}`, ['real']],
  ['the same example in a list item and at the top level, a real block between', `- ${TICKS}\n  ${q}\n  ${TICKS}\n\n${real}\n\n${TICKS}\n${q}\n${TICKS}`, ['real']],
  ['a stray backtick stays in its list item (F3)', `- a \` b\n- ${real} \`c\``, ['real']],
  ['… in its heading (F3)', `# Use \` here\n${real} and \`x\``, ['real']],
  ['… above a quote (F3)', `a \` b\n> ${real} \`c\``, ['real']],
  ['… above a thematic break (F3)', `a \` b\n***\n${real} \`c\``, ['real']],
  ['a span runs on into the lines of its list item', `- a \`b\n  ${q} c\``, []],
  ['an indented code block', `Example:\n\n    ${q}\n\nend`, []],
  ['an HTML line hides no fence under it', `<br>\n${TICKS}\n${q}\n${TICKS}`, []],
  ['line breaks with carriage returns', `- ${TICKS}\r\n  ${q}\r\n  ${TICKS}\r\n\r\n${real}`, ['real']],
  ['a closing fence before the real tag, in a list item', `<chat to="@@">- ${TICKS}\n  x\n  ${TICKS}</chat>`, [`- ${TICKS}\n  x\n  ${TICKS}`]],
  ['a body that begins with a fence in a list item', `<chat to="@@">- ${TICKS}\n  </chat>\n  ${TICKS}\ndone</chat>`, [`- ${TICKS}\n  </chat>\n  ${TICKS}\ndone`]],
  ['a run right before the real tag opens no fence', `<chat to="@@">end:\n${TICKS}</chat>`, [`end:\n${TICKS}`]],
  // "#" alone is a heading, "#1" goes on with the paragraph above: no split may post before that is known.
  ['an unfinished line may still continue the paragraph', `a \` ${q}\n#1 \``, []],
];

test('#503: what Markdown shows as code posts nothing, a block outside it is not lost', async () => {
  for (const [name, text, posts] of CASES) {
    for (const split of ['whole', 'chars'] as const) {
      const { streamed, final } = await landed(text, split);
      assert.deepEqual(final, posts, `${name} (${split})`);
      assert.ok(streamed.every((body) => posts.includes(body)), `${name}: nothing else posts in the stream (${split})`);
    }
  }
});

test('#503: a stray backtick in an earlier block holds no real block back in the stream (F3)', async () => {
  for (const text of [`- a \` b\n- ${real} \`c\``, `# Use \` here\n${real} and \`x\``, `a \` b\n> ${real} \`c\``]) {
    assert.deepEqual((await landed(text, 'chars')).streamed, ['real'], text);
  }
});

test('#503: the idle mark is read as Markdown shows it – escapes, headings, lists, indented code', () => {
  const marks: Array<[text: string, idle: boolean]> = [
    [`- ${TICKS}\n  <idle/>\n  ${TICKS}`, false],
    [`Steps:\n- a\n  - b:\n    ${TICKS}\n    x\n\n    <idle/>\n    ${TICKS}`, false],
    [`- ${TICKS}\n  x\n  ${TICKS}\nDone. <idle/>`, true],
    ['\\` <idle/> `x`', true],
    ['\\` ` <idle/> `', false],
    ['# a ` b\n<idle/> `c`', true],
    ['Text\n\n    <idle/>', true], // a lone indented mark is still the mark (idle/mark.test.ts)
    ['Text\n\n    Write this:\n    <idle/>', false],
  ];
  for (const [text, idle] of marks) {
    assert.equal(chatBlocks(text, { final: true }).idle, idle, text);
    assert.equal(stripIdle(text).idle, idle, text);
  }
});

// F4: a quoted closing tag in an open block had every later delta read the whole reply again – 2.4 s of CPU at 40 KB.
test('#503: a long reply with a quoted closing tag streams in 4-character deltas without reading it all each time (F4)', async () => {
  const h = room();
  const line = 'Write `x` to end a block, use `code` and **bold** words in a normal sentence here.\n';
  const body = `Use \`</chat>\` once.\n${line.repeat(500)}`;
  const text = `<chat to="${h.mine.id}">${body}</chat>`;
  assert.ok(text.length > 40_000);
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  const before = process.cpuUsage();
  for (let at = 0; at < text.length; at += 4) out.text(text.slice(at, at + 4));
  const { user, system } = process.cpuUsage(before);
  await out.done();
  assert.equal(h.tom(h.mine.id).length, 1, 'the block posts');
  assert.ok(user + system < 500_000, `${(user + system) / 1000} ms of CPU`);
});
