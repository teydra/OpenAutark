// CEO 20.12.2026 ("doppelte Systeme, doppelten Code, bringt doch nix"): what an agent reads names a chat message only by its
// chat and number ("1.1.2 #57", context/message-ref.ts) – the wake's chat lines, the compact list and its receipt, the fresh
// start with its markers and the person's open lines, context.restore, and on Beta (the chat as a tool call) chat.send's answer
// and the "Read by" section – and that same name works in each of these calls.
// The store's id (msg_…) never shows. Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';
import { buildDelta } from '../../../src/runtime/context/delta.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RunJournal } from '../../../src/runtime/contracts/safety.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { noteChatRun } from '../../../src/runtime/agents/chat-tool.ts';
import { messageRef } from '../../../src/runtime/context/message-ref.ts';
import { readReceiptsSection } from '../../../src/runtime/context/read-receipts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { agent, harness } from '../chat/harness.ts';

const STORE_ID = /msg_[0-9a-z]{10,}/;
const HANDOVER = `Goal: the report. Next: the numbers. ${'Done: the draft and the charts; open: the figures for December. '.repeat(4)}`;

test('the wake, the compact list, the fresh start and restore name a message by chat and number, never by its id', async () => {
  const h = harness({ runs: { list: () => [], items: () => [] } as unknown as RunJournal });
  (h.services as { settings?: unknown }).settings = { get: () => ({ profile: { name: 'Sam', timezone: 'UTC' } }) };
  const kon = h.org.add(agent('ag_kon', 'Konrad'));
  const services = h.services as RuntimeServices;
  const chat = h.chats.create({ agentIds: [kon.id], createdBy: HUMAN_ID });
  const asked = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Bitte den Bericht fertig machen.' });
  const own = h.chats.send({ conversationId: chat.id, authorId: kon.id, body: 'Mache ich, heute Abend.' });
  h.clock.advance(60_000);
  const more = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Und die Zahlen dazu.' });
  h.chats.markRead(chat.id, kon.id, more.seq);
  assert.match(asked.id, STORE_ID, 'the store keeps its own ids, so the checks below can catch one');
  const ref = (message: { seq: number }) => `${chat.id} #${message.seq}`;
  const run = async (name: string, args: Record<string, unknown>) => {
    const tool = compactTools.find((candidate) => candidate.name === name)!;
    const ctx = { services, agent: kon, conversationId: chat.id } as unknown as ToolContext;
    return ((await tool.run(args as never, ctx)).content[0] as { text: string }).text;
  };
  const fresh = () => freshText(freshStart(services, { agentId: kon.id, thread: MAIN_THREAD }));

  const wake = buildDelta(services, new AttachmentTexts(() => services), { agent: kon, conversationId: chat.id, sinceSeq: 0 }).text;
  assert.ok(wake.includes(`#${asked.seq}]`) && wake.includes('Bitte den Bericht'), wake);

  const list = await run('compact', {});
  assert.ok(list.includes(`\n${ref(own)} · `), list);

  // The name the agent read is the name it gives back; one it cannot have read comes back as it wrote it.
  assert.match(await run('compact', { hide: [ref(own), `${chat.id} #99`] }), new RegExp(`of mine: ${chat.id} #99\\.$`));
  const folded = fresh();
  assert.ok(folded.includes(`[taken out – restore: ${ref(own)}]`) && !folded.includes('Mache ich'), folded);
  assert.match(await run('context.restore', { id: ref(own) }), /Mache ich, heute Abend\./);
  assert.match(await run('context.restore', { id: `#${own.seq}` }), /Mache ich, heute Abend\./, '#n alone: in the chat it speaks in');
  assert.match(await run('context.restore', { id: own.id }), /Mache ich, heute Abend\./, 'an old id still reads it');

  // After a handover the person's open lines stand under their labels.
  applyFold(h.db, kon.id, MAIN_THREAD, { handover: HANDOVER }, contextItems(services, kon.id, MAIN_THREAD), h.clock.now());
  const handed = fresh();
  assert.ok(handed.includes('Und die Zahlen dazu.'), handed);

  for (const [what, text] of [['wake', wake], ['compact list', list], ['fresh start', folded], ['after the handover', handed]] as const) {
    assert.doesNotMatch(text, STORE_ID, what);
  }
});

test('Beta, the chat as a tool call: what chat.send answers and the "Read by" section name a line by chat and number, never by its id', async () => {
  const h = harness();
  (h.services as { settings?: unknown }).settings = { get: () => ({ profile: { name: 'Sam', timezone: 'UTC' }, preferences: { betaVersions: true } }) };
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const kon = h.org.add(agent('ag_kon', 'Konrad'));
  const services = h.services as RuntimeServices;
  const chat = h.chats.create({ agentIds: [kon.id], createdBy: HUMAN_ID });
  const send = async (args: Record<string, unknown>) => {
    const ctx = { agent: kon, runId: 'run_kon', mode: 'general', services, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
    const out = await chatTools.find((tool) => tool.name === 'chat.send')!.run(args as never, ctx);
    return `${(out.content[0] as { text: string }).text}\n${JSON.stringify(out.structured ?? {})}`;
  };
  const release = noteChatRun('run_kon');
  try {
    const step = await send({ to: chat.id, text: 'Der Entwurf liegt in Dokumente.' });
    const last = await send({ to: chat.id, text: 'Fertig.', done: true });
    const lines = h.chats.messages(chat.id);
    assert.match(lines.at(-1)!.id, STORE_ID, 'the store keeps its own ids, so the checks below can catch one');
    h.chats.markRead(chat.id, HUMAN_ID, lines.at(-1)!.seq);
    const section = readReceiptsSection(services, kon.id);
    const read = section ? section.text : '';
    assert.ok(read.includes(`- ${messageRef(lines.at(-1)!)} read `), read);
    for (const [what, text] of [['a send', step], ['a send with done', last], ['Read by', read]] as const) {
      assert.doesNotMatch(text, STORE_ID, what);
    }
  } finally {
    release();
  }
});
