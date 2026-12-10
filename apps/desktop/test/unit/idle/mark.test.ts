// The idle mark `<idle/>` (round 04.12.2026, DESIGN B1) where it is read – agents/chat-out.ts chatBlocks and stripIdle – and
// where it becomes the turn's outcome – agents/turn-finish.ts finishTurn: alone on a line (also `<idle>`, `<idle />`,
// `<idle></idle>`, with spaces) or beside words (08.12.2026), as a block's last line, never quoted (``` fence, inline
// code), never in `rest`, a posted body, the
// journaled answer or a spoken one; `idle` only for a whole text; a text of only the mark leaves the person's line
// unanswered; an effectful call marks the turn as worked; a call turn says so.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox, chatBlocks, stripIdle } from '../../../src/runtime/agents/chat-out.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';
import { setup } from '../agents/fixture.ts';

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

// 08.12.2026 (Sara, 3.4.6): a short reply came as "ok<idle/>" and stood so in the chat.
test('the mark on the same line as words leaves them and counts', () => {
  for (const [text, rest] of [
    ['ok<idle/>', 'ok'], ['Done. <idle />', 'Done.'], ['ok <IDLE/>', 'ok'], ['ok<idle></idle>  ', 'ok'], ['ok<idle>', 'ok'],
    ['<idle/> Done.', 'Done.'], ['Sent.<idle/>\r\nBye.', 'Sent.\nBye.'], ['One.\nTwo.<idle/>\nThree.', 'One.\nTwo.\nThree.'],
    ['I end with `<idle/>`.<idle/>', 'I end with `<idle/>`.'], ['A stray ` here <idle/>', 'A stray ` here'],
    ['```not a fence``` ok <idle/>', '```not a fence``` ok'],
  ]) {
    const final = chatBlocks(text, { final: true });
    assert.deepEqual([final.rest, final.idle], [rest, true], JSON.stringify(text));
  }
  const body = chatBlocks('<chat to="ch_a">ok<idle/></chat>', { final: true });
  assert.deepEqual([body.blocks[0].body, body.idle], ['ok', true], 'in a block body too');
  const tail = chatBlocks('Sent it.\n<chat to="ch_a">Here.</chat><idle/>', { final: true });
  assert.deepEqual([tail.blocks[0].body, tail.rest, tail.idle], ['Here.', 'Sent it.', true], 'right after a closing tag');
  const beside = chatBlocks('Noted. <chat to="ch_a">Here.</chat> <idle/>', { final: true });
  assert.deepEqual([beside.rest, beside.idle], ['Noted.', true], 'on the line of a block and words');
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

test('the mark as a block\'s last line leaves the body and counts; a block of only the mark has an empty body', () => {
  const own = chatBlocks('<chat to="ch_a">The report is in the folder.\n<idle/>\n</chat>', { final: true });
  assert.deepEqual(own.blocks.map((block) => block.body), ['The report is in the folder.']);
  assert.equal(own.idle, true);
  const sameLine = chatBlocks('<chat to="ch_a">Sent.\n<idle/></chat>', { final: true });
  assert.deepEqual([sameLine.blocks[0].body, sameLine.idle], ['Sent.', true], 'the closing tag right after it');
  assert.equal(chatBlocks('<chat to="ch_a"><idle/></chat>', { final: true }).blocks[0].body, '');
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

/** A person's line, then a turn of Tom's that ends with `text` (finishTurn through the turn fixture). */
async function finished(text: string, patch: { tools?: Array<{ name: string; category?: 'read' | 'think' | 'write_local'; native: boolean; ok?: boolean }>; callId?: string } = {}) {
  const h = setup();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Are the invoices filed?' });
  const request = h.request({ control: { lastSeq: 0, steeredSeq: 0 } });
  const plan = (await planTurn(h.services, request))!;
  h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at) VALUES (?, ?, ?, 'message', 'running', ?)`, [request.runId, h.tom.id, h.chat.id, h.clock.now()]);
  const outcome = finishTurn(h.services, { ...plan, ...(patch.callId ? { callId: patch.callId } : {}) }, h.routed(), request, h.attempt({ text, stop: 'done' }, patch.tools ? { tools: patch.tools, toolCalls: patch.tools.length } : {}));
  const mine = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id).map((message) => message.body);
  const journaled = h.items.filter((item) => (item.data as { answer?: boolean } | undefined)?.answer).map((item) => String((item.data as { text?: string }).text));
  return { h, outcome, mine, journaled };
}

test('finishTurn: the mark is on the outcome, the person reads the text without it, the journal keeps no mark', async () => {
  const { outcome, mine, journaled } = await finished('Yes – all four are filed.\n\n<idle/>');
  assert.equal(outcome.idle, true);
  assert.deepEqual(mine, ['Yes – all four are filed.']);
  assert.deepEqual(journaled, ['Yes – all four are filed.'], 'the journaled Answer (a part\'s result reads it) has no mark');
  assert.equal(outcome.unanswered, undefined, 'answered');
  assert.equal(outcome.worked, undefined, 'no call ran');
  const plain = await finished('Yes – all four are filed.');
  assert.equal(plain.outcome.idle, undefined, 'no mark, no idle');
});

test('finishTurn: "ok<idle/>" reaches the person as "ok" and ends the turn idle', async () => {
  const { outcome, mine, journaled } = await finished('ok<idle/>');
  assert.equal(outcome.idle, true);
  assert.deepEqual(mine, ['ok']);
  assert.deepEqual(journaled, ['ok']);
});

test('finishTurn: a text of only the mark sends nothing – the person\'s line stays unanswered (an open loop)', async () => {
  const { h, outcome, mine } = await finished('<idle/>');
  assert.deepEqual(mine, []);
  assert.equal(outcome.idle, true);
  assert.equal(outcome.unanswered, h.chat.id);
});

test('finishTurn: an effectful call is worked, a look is not; a call turn says so', async () => {
  const wrote = await finished('Filed.', { tools: [{ name: 'tasks.update', category: 'think', native: false, ok: true }] });
  assert.equal(wrote.outcome.worked, true);
  const looked = await finished('Filed.', { tools: [{ name: 'Read', native: true, ok: true }] });
  assert.equal(looked.outcome.worked, undefined);
  const failed = await finished('Filed.', { tools: [{ name: 'Bash', native: true, ok: false }] });
  assert.equal(failed.outcome.worked, undefined, 'a failed call did nothing');
  const call = await finished('Filed.', { callId: 'call_1' });
  assert.equal(call.outcome.call, true);
});

// 09.12.2026 (task 24.4.47): chat.send's text is read by the same stripIdle – the mark never reaches a chat.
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
