// The <chat> blocks of the one-context model (agents/chat-out.ts), the chat overview line (context/chat-overview.ts) and
// the line label (context/render.ts lineLabel): several blocks and addresses, push/quiet, files, an unterminated block,
// posting once as the closing tag arrives, a block to a chat I am no member of, an @mention of the person from a quiet
// line, and a push line that reaches every agent of a group.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox, chatBlocks, notMemberNote } from '../../../src/runtime/agents/chat-out.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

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

test('a block that only imitates a call ("[ran …]") is never posted; the run log notes it (feedback 33b2e3af, 20.11.)', async () => {
  const h = room();
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  out.segment(`<chat to="${h.mine.id}">[ran WebSearch: {"query":"best text to speech API"}]</chat>\n<chat to="${h.mine.id}">Real answer.</chat>`, true);
  await out.done();
  assert.deepEqual(h.tom(h.mine.id).map((message) => message.body), ['Real answer.']);
  assert.ok(out.notes.some((line) => line.includes('only imitated a tool call')));
});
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
