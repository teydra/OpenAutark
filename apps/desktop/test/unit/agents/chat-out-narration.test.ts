// Lost <chat> blocks in mid-turn text (30.11.2026, measured on that day's engine transcripts): Sonnet 5.5 and Opus 5.5
// can return the words before a tool call as a thinking block holding only the API's summary, which the Claude CLI lists in
// the assistant frame's `narration_block_indexes`. No 'text' event carries them, so the block in them never reached the
// outbox and nobody was told. The chain under test: CLI frames → parser → turn attempt → outbox → turn end.
// Owns: these assertions only, with synthetic frames. Never: real engines – whether a model then writes the block again is
// not shown here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatOutbox, UNSEEN_NOTE } from '../../../src/runtime/agents/chat-out.ts';
import { takeAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { ClaudeStreamParser } from '../../../src/runtime/engines/claude/stream.ts';
import type { EngineEvent } from '../../../src/runtime/engines/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

/** One assistant frame as the CLI sends it: one content block each. */
const frame = (id: string, block: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ type: 'assistant', parent_tool_use_id: null, message: { id, content: [block] }, ...extra });
const summary = (id: string, text: string) => frame(id, { type: 'thinking', thinking: text, signature: `sig_${id}` }, { narration_block_indexes: [0] });
const tool = (id: string) => frame(id, { type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: {} });

test('Claude stream: a listed thinking block is one narration event, also when the frame repeats; reasoning and subagents are none', () => {
  const events: EngineEvent[] = [];
  const parser = new ClaudeStreamParser((event) => events.push(event), () => 0);
  parser.push(frame('msg_1', { type: 'thinking', thinking: 'I weigh the options.', signature: 'sig_r' }));
  parser.push(summary('msg_1', 'Telling Konrad the state.'));
  parser.push(summary('msg_1', 'Telling Konrad the state.'));
  parser.push({ ...summary('msg_sub', 'A subagent says something.'), parent_tool_use_id: 'toolu_task' });
  parser.push(tool('msg_1'));
  assert.equal(events.filter((event) => event.type === 'narration').length, 1);
  assert.equal(events.filter((event) => event.type === 'text' || event.type === 'commentary').length, 0, 'the summary is no text of mine');
  assert.equal(parser.answer(), '');
});

/** One turn on a scripted Claude engine: the frames go through the real parser, attempt, outbox and turn end. `called`: the
 *  turn calls an Autark tool after its frames, so it gets the app notes waiting for it (app-notes.ts) – `told` has them. */
async function turn(frames: (otherChat: string) => unknown[], called = false) {
  const h = setup();
  Object.assign(h.services.runs, { updateItem: () => {} });
  const other = h.chats.create({ title: 'Konrad', agentIds: [h.tom.id], createdBy: HUMAN_ID });
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Wie weit bist du?' });
  const told: string[] = [];
  const request = h.request();
  h.state.script = async (input) => {
    const parser = new ClaudeStreamParser(input.onEvent, () => 0);
    for (const line of frames(other.id)) parser.push(line);
    await new Promise((resolve) => setTimeout(resolve, 0)); // the outbox hands its note over
    if (called) told.push(...takeAppNotes(request.runId));
    return { text: parser.answer(), stop: 'done' };
  };
  const plan = (await planTurn(h.services, request))!;
  const routed = { ...h.routed(), lastSeq: asked.seq };
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: request.runId });
  const attempt = await runAttempt(h.services, plan, routed, request, out);
  await out.done();
  finishTurn(h.services, plan, routed, request, attempt, out);
  const mine = (chatId: string) => h.chats.messages(chatId, { limit: 20 }).filter((m) => m.authorId === h.tom.id).map((m) => m.body);
  const repair = h.db.all<{ value: string }>(`SELECT value FROM kv WHERE ns = 'repair_notes'`).map((row) => row.value).join('\n');
  const journal = h.items.map((item) => (item.data as { chatOut?: string } | undefined)?.chatOut).filter(Boolean);
  return { chat: h.chat.id, other: other.id, out, told, mine, repair, journal };
}

const said = UNSEEN_NOTE.slice(0, 60);

test('a block that came back only as a summary: never posted from it, the running turn is told, the rewrite arrives once', async () => {
  const t = await turn((other) => [
    summary('msg_1', `<chat to="${other}">Kurzfassung, nicht mein Wortlaut.</chat>`), tool('msg_1'),
    frame('msg_2', { type: 'text', text: `<chat to="${other}">Stand: der Test läuft.</chat>` }),
    { type: 'result', subtype: 'success', result: '' },
  ], true);
  assert.deepEqual(t.mine(t.other), ['Stand: der Test läuft.']);
  assert.deepEqual(t.told, [`[chat delivery] ${UNSEEN_NOTE}`], 'an app note with the next tool result, no person\'s line');
  assert.deepEqual(t.journal, [UNSEEN_NOTE], 'the run log shows it');
  assert.ok(!t.repair.includes(said), 'told once: the next turn is not asked to write it a second time');
});

test('several summaries in one attempt: the running turn is told once, the run log keeps each', async () => {
  const t = await turn(() => [
    summary('msg_1', 'First.'), tool('msg_1'), summary('msg_2', 'Second.'), tool('msg_2'), summary('msg_3', 'Third.'), tool('msg_3'),
    frame('msg_4', { type: 'text', text: 'Fertig.' }), { type: 'result', subtype: 'success', result: '' },
  ], true);
  assert.equal(t.told.length, 1, t.told.join('\n'));
  assert.equal(t.journal.length, 3);
  assert.ok(!t.repair.includes(said));
});

test('a summary alone addresses no chat, and the text after it stays in the run log', async () => {
  const t = await turn(() => [
    summary('msg_1', 'Looking at the numbers first.'), tool('msg_1'),
    frame('msg_2', { type: 'text', text: 'Fast fertig, der Test läuft noch.' }),
    { type: 'result', subtype: 'success', result: '' },
  ], true);
  assert.deepEqual(t.mine(t.chat), []);
  assert.deepEqual(t.mine(t.other), []);
});

test('no Autark tool call after it: the turn never got the note – the next turn reads it, once for several summaries', async () => {
  const t = await turn(() => [
    summary('msg_1', 'First.'), tool('msg_1'), summary('msg_2', 'Second.'), tool('msg_2'),
    frame('msg_3', { type: 'text', text: 'Fertig.' }), { type: 'result', subtype: 'success', result: '' },
  ]);
  assert.deepEqual(t.told, []);
  assert.equal(t.repair.split(said).length - 1, 1, t.repair);
  assert.equal(t.journal.length, 2, 'each one stands in the run log');
});
