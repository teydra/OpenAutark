// The idle mark `<idle/>` (round 04.12.2026, DESIGN B1) where it is read – agents/chat-out.ts chatBlocks and stripIdle – and
// where it becomes the turn's outcome – agents/turn-finish.ts finishTurn: alone on a line (also `<idle>`, `<idle />`,
// `<idle></idle>`, with spaces) or beside words (08.12.2026), as a block's last line, never quoted (``` fence, inline
// code), never in `rest`, a posted body, the
// journaled answer or a spoken one; `idle` only for a whole text; a text of only the mark leaves the person's line
// unanswered; an effectful call marks the turn as worked; a call turn says so.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox, chatBlocks } from '../../../src/runtime/agents/chat-out.ts';
import { stripIdle } from '../../../src/runtime/agents/idle-mark.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

test('the mark alone on a line – every accepted form, with spaces – leaves rest; idle only for a whole text', () => {
  for (const mark of ['<idle/>', '<idle>', '<idle />', '<idle></idle>', '   <idle/>  ', '\t<IDLE />']) {
    const final = chatBlocks(`All four invoices are filed.\n\n${mark}`, { final: true });
    assert.equal(final.rest, 'All four invoices are filed.', JSON.stringify(mark));
    assert.equal(final.idle, true, JSON.stringify(mark));
    const stream = chatBlocks(`All four invoices are filed.\n${mark}`);
    assert.equal(stream.rest, 'All four invoices are filed.', 'a stream buffer drops it too');
    assert.equal(stream.idle, false, 'only a whole text says idle');
  }
  assert.equal(chatBlocks('Done.\r\n<idle/>\r\n', { final: true }).idle, true, 'Windows line ends');
  assert.equal(chatBlocks('<idle/>', { final: true }).rest, '', 'a text of only the mark has no rest');
});

test('not the mark: quoted in inline code or a ``` fence, or no mark at all', () => {
  for (const text of ['I end with `<idle/>` when nothing is left.', '`ok<idle/>`', 'Write ``a ` <idle />`` so.']) {
    const code = chatBlocks(text, { final: true });
    assert.deepEqual([code.rest, code.idle], [text, false], text);
  }
  const inBody = chatBlocks('<chat to="ch_a">The mark is `<idle/>`.</chat>', { final: true });
  assert.deepEqual([inBody.blocks[0].body, inBody.idle], ['The mark is `<idle/>`.', false]);
  const quoted = 'I end with the mark like this:\n```\n<idle/>\n```';
  assert.deepEqual([chatBlocks(quoted, { final: true }).rest, chatBlocks(quoted, { final: true }).idle], [quoted, false]);
  const after = chatBlocks('Example:\n```text\n<idle/>\n```\nNow for real.\n<idle/>', { final: true });
  assert.equal(after.idle, true, 'a mark after the fence closed counts');
  assert.ok(after.rest.includes('```text\n<idle/>\n```') && !after.rest.endsWith('<idle/>'), after.rest);
  assert.deepEqual(stripIdle('Nothing to see.'), { text: 'Nothing to see.', idle: false });
  assert.equal(chatBlocks('Nothing marked.', { final: true }).idle, false);
});

test('never in a posted body: the outbox posts the block without the mark, once, from the stream and the final text', async () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const out = new ChatOutbox(h.services, { agentId: 'ag_tom', runId: 'run_1' });
  const text = `<chat to="${chat.id}">Paid the invoice.\n<idle/>\n</chat>`;
  out.text(text);
  await out.done();
  out.segment(text, true);
  await out.done();
  const mine = h.chats.messages(chat.id, { limit: 20 }).filter((message) => message.authorId === 'ag_tom').map((message) => message.body);
  assert.deepEqual(mine, ['Paid the invoice.']);
});

test('chat.send strips the idle mark from its text and posts the rest; a text of only the mark sends nothing', async () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const send = (text: string) => chatTools.find((item) => item.name === 'chat.send')!.run({ to: chat.id, text } as never, {
    agent: h.org.get('ag_ava')!, runId: 'run_ava', mode: 'general', conversationId: chat.id,
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  } as ToolContext);
  assert.notEqual((await send('Filed.<idle/>')).isError, true);
  assert.notEqual((await send('Two.\n\n<idle />\nI write `<idle/>` as a quote.')).isError, true);
  assert.equal((await send('<idle/>')).isError, true, 'nothing left to send');
  assert.deepEqual(h.chats.messages(chat.id, { limit: 10 }).map((message) => message.body), ['Filed.', 'Two.\n\nI write `<idle/>` as a quote.']);
});
