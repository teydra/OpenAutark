// Doppelnachrichten and "[ran …]" posts (BEFUND-RUNTIME-JAN §2/§3, 17.11.2026): the safety net of finishTurn posted the
// final text into the person's chat although the same run had already answered there by `wf send` (35 times 13.–17.11.),
// and posted a final text that only imitated a call (Clara 17.11. 18:58, ch_4d6w7ctj #97). Before the fix each case below
// posted twice / posted the placeholder.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { answeredAlready, MIMICKED_NOTE, WRITTEN_CALL_LINE } from '../../../src/runtime/agents/net-repeat.ts';
import { writtenCall } from '../../../src/runtime/engines/rebuild-text.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { postLine } from '../../../src/runtime/agents/chat-line.ts';
import type { ManualClock } from '../fakes.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

async function turn() {
  const h = setup();
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Wie steht es mit den Bots?' });
  const request = h.request({ control: { lastSeq: 0, steeredSeq: 0 } });
  const plan = (await planTurn(h.services, request))!;
  h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at) VALUES (?, ?, ?, 'message', 'running', ?)`, [request.runId, h.tom.id, h.chat.id, h.clock.now()]);
  let seq = 0;
  const wfSend = (chatId: string, body: string, silent = false) => h.chats.send({ conversationId: chatId, authorId: h.tom.id, authorKind: 'agent', runId: request.runId, body, silent });
  const toolCalls = (count: number) => {
    for (let i = 0; i < count; i++) {
      (h.clock as ManualClock).advance(1_000);
      h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, 'tool_call', 'Bash', '{}', ?)`, [`ri_${++seq}`, request.runId, seq, h.clock.now()]);
    }
  };
  const finish = (text: string) => finishTurn(h.services, plan, h.routed(), request, h.attempt({ text, stop: 'done' }));
  const mine = (chatId: string) => h.chats.messages(chatId, { limit: 50 }).filter((message) => message.authorId === h.tom.id).map((message) => message.body);
  return { h, request, wfSend, toolCalls, finish, mine };
}

test('§2 (Lukas 17.11 17:36 #145/#146): wf send answered, then the final text says the same – posted once', async () => {
  const { h, wfSend, toolCalls, finish, mine } = await turn();
  wfSend(h.chat.id, 'Gute Idee. Noah fängt heute damit an, für alle Bots gleich: Wörter ziehen, Suche sofort starten.');
  toolCalls(1); // tasks.update
  (h.clock as ManualClock).advance(10_000);
  finish('Noah fängt heute noch an, deine Idee einzubauen, für alle Bots gleich: aus der Frage die Wörter ziehen und die Suche sofort starten.');
  assert.equal(mine(h.chat.id).length, 1);
});

test('§2: a different wording right after the send (no work between) stays in the run log too', async () => {
  const { h, wfSend, finish, mine } = await turn();
  wfSend(h.chat.id, 'Ja, Liquid d1 ist genau so ein Entscheidungsmodell.');
  (h.clock as ManualClock).advance(6_000);
  finish('Kurz gesagt: das schnelle Modell passt, Details siehe oben.');
  assert.deepEqual(mine(h.chat.id), ['Ja, Liquid d1 ist genau so ein Entscheidungsmodell.']);
});

// 09.12.2026 (task 3.4.46, two agents on one day): chat.send, then 3–7 tool calls, then a report as closing words – the report also
// reached the owner. One rule now: a line the run posted into the chat replaces the closing words, however much work follows.
test('3.4.46: chat.send, then 7 tool calls, then closing words – nothing more is posted (stays in the run log)', async () => {
  const { h, wfSend, toolCalls, finish, mine } = await turn();
  wfSend(h.chat.id, 'Passwort ist eingetragen, Stripe lädt gerade die Anmeldung.');
  toolCalls(7);
  (h.clock as ManualClock).advance(300_000);
  finish('Bei Stripe ist noch nichts eingetragen: der Server ist überlastet, ich mache weiter, sobald Speicher frei ist.');
  assert.deepEqual(mine(h.chat.id), ['Passwort ist eingetragen, Stripe lädt gerade die Anmeldung.']);
});

test('3.4.46 kept: a quiet post is no answer – the closing words still post', async () => {
  const { h, wfSend, finish, mine } = await turn();
  wfSend(h.chat.id, 'Ich suche gerade.', true);
  finish('Gefunden: Stripe ist eingetragen.');
  assert.deepEqual(mine(h.chat.id), ['Ich suche gerade.', 'Gefunden: Stripe ist eingetragen.']);
});

test('3.4.46 kept: a person\'s line folded in after my post re-opens the answer – the closing words post', async () => {
  const { h, wfSend, finish, mine } = await turn();
  wfSend(h.chat.id, 'Stripe ist eingetragen.');
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Und der Discord-Server?' });
  finish('Der Discord-Server bleibt beim Firmenkonto.');
  assert.deepEqual(mine(h.chat.id), ['Stripe ist eingetragen.', 'Der Discord-Server bleibt beim Firmenkonto.']);
});

test('3.4.46 kept: a chat.send that was held posted nothing – the closing words post', async () => {
  const { h, finish, mine } = await turn(); // a held send leaves no message (chat-send.ts held: true)
  finish('Stripe ist eingetragen.');
  assert.deepEqual(mine(h.chat.id), ['Stripe ist eingetragen.']);
});

// 09.12.2026 (Felix, #502): a task's room stores a normal line silent (chat-line.ts); it is still an answer – only a line asked quiet is not.
test('3.4.46: in a task\'s room a normal line (stored silent) is the answer – the closing words stay in the run log', async () => {
  const { h, request, finish, mine } = await turn();
  const line = (level: 'normal' | 'quiet', body: string) => postLine(h.services, { agentId: h.tom.id, runId: request.runId, to: 'task_1', target: { conversationId: h.chat.id, taskRoom: true }, level, body, files: [], send: 'send_1' });
  const { message } = await line('normal', 'Stripe ist eingetragen.');
  assert.equal(message.silent, true);
  finish('Ich habe Stripe eingetragen und die Aufgabe abgeschlossen.');
  assert.deepEqual(mine(h.chat.id), ['Stripe ist eingetragen.']);
});

test('3.4.46 kept: in a task\'s room a line asked quiet is no answer – the closing words post', async () => {
  const { h, request, finish, mine } = await turn();
  await postLine(h.services, { agentId: h.tom.id, runId: request.runId, to: 'task_1', target: { conversationId: h.chat.id, taskRoom: true }, level: 'quiet', body: 'Ich suche gerade.', files: [], send: 'send_2' });
  finish('Gefunden: Stripe ist eingetragen.');
  assert.deepEqual(mine(h.chat.id), ['Ich suche gerade.', 'Gefunden: Stripe ist eingetragen.']);
});

test('§2 kept: a send only into another chat leaves the person\'s chat its answer', async () => {
  const { h, wfSend, finish, mine } = await turn();
  const other = h.chats.create({ agentIds: [h.tom.id], createdBy: HUMAN_ID });
  wfSend(other.id, 'Noah, bitte übernimm die Suche.');
  finish('Die Suche übernimmt Noah, Ergebnis bis Freitag.');
  assert.deepEqual(mine(h.chat.id), ['Die Suche übernimmt Noah, Ergebnis bis Freitag.']);
});

test('§3 (Clara 17.11 18:58): a final text that only imitates a call is never posted; the person gets the failed line, the next turn reads why', async () => {
  const { h, finish, mine } = await turn();
  finish('[ran WebSearch: best text to speech API price quality comparison November 2026]');
  assert.deepEqual(mine(h.chat.id), ['']);
  assert.equal(h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id && message.state === 'failed').length, 1);
  const notes = h.db.all<{ value: string }>(`SELECT value FROM kv WHERE ns = 'repair_notes'`).map((row) => row.value).join('\n');
  assert.ok(notes.includes(MIMICKED_NOTE.slice(0, 40)), notes);
});

// 09.12.2026 (task 3.4.32, Sara on 0.3.42, llama3.2:3b): the model wrote "<files.delete> …" as its answer; it stood in the chat as
// a normal message. Before the fix the first two cases posted the raw text as the agent's answer.
test('3.4.32: a final text written as a tool call posts one plain failed line, not the text; the run notes the tool', async () => {
  const { h, finish, mine } = await turn();
  finish('<files.delete>{"path":"/x"}</files.delete>');
  assert.deepEqual(mine(h.chat.id), ['']);
  const line = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id);
  assert.equal(line.length, 1);
  assert.equal(line[0]!.state, 'failed');
  assert.equal(line[0]!.meta.error, WRITTEN_CALL_LINE);
  assert.ok(h.items.some((item) => item.kind === 'note' && (item.data as { writtenCall?: string }).writtenCall === 'files.delete'));
});

test('3.4.32: the JSON shape of a call (also in a fence) is the same; a tool name the registry does not have is not', async () => {
  const json = await turn();
  json.finish('```json\n{"name": "shell.exec", "parameters": {"command": "ls ~"}}\n```');
  assert.equal(json.h.chats.messages(json.h.chat.id, { limit: 50 }).filter((message) => message.authorId === json.h.tom.id && message.state === 'failed').length, 1);
  const other = await turn();
  other.finish('<made.up>{"path":"/x"}</made.up>');
  assert.deepEqual(other.mine(other.h.chat.id), ['<made.up>{"path":"/x"}</made.up>']);
});

// 10.12.2026 (3.4.32, Sara on 0.3.44, llama3.2:3b under load): the answer was a broken chat block with child tags and no to=,
// posted as it was.
test('3.4.32: a final text that starts with a broken chat block posts the failed line, not the markup; prose that shows it later is posted', async () => {
  const { h, finish, mine } = await turn();
  finish('<chat> <id>1.1.2</id> <type>message</type> <text>Hello.</text> </chat>');
  assert.deepEqual(mine(h.chat.id), ['']);
  const line = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id);
  assert.equal(line.length, 1);
  assert.equal(line[0]!.state, 'failed');
  assert.equal(line[0]!.meta.error, WRITTEN_CALL_LINE);
  const prose = await turn();
  prose.finish('Gespeichert. Der Tag <chat> allein reicht nicht.');
  assert.deepEqual(prose.mine(prose.h.chat.id), ['Gespeichert. Der Tag <chat> allein reicht nicht.'], 'a text that names the tag later is an answer');
});

test('3.4.32 (Felix): the Qwen/Hermes wrapper, our own trace shape and the Llama array are calls too; the run keeps the text', async () => {
  const shapes = [
    '<tool_call>\n{"name": "files.delete", "arguments": {"path": "/x"}}\n</tool_call>',
    `<tool_call name="files.delete" args='{"path":"/x"}'>`,
    '[{"name": "shell.exec", "parameters": {"command": "ls ~"}}]',
  ];
  for (const shape of shapes) {
    const { h, finish } = await turn();
    finish(shape);
    const mine = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id);
    assert.equal(mine.length, 1, shape);
    assert.equal(mine[0]!.state, 'failed', shape);
    assert.ok(h.items.some((item) => item.kind === 'note' && (item.data as { text?: string }).text === shape), shape);
  }
  const other = await turn();
  other.finish('<tool_call>{"name": "made.up", "arguments": {}}</tool_call>');
  assert.equal(other.mine(other.h.chat.id).length, 1);
  assert.notEqual(other.h.chats.messages(other.h.chat.id, { limit: 50 }).find((message) => message.authorId === other.h.tom.id)!.state, 'failed');
});

// 11.12.2026 (task 23.1.107, Sara on 0.3.52, llama3.2:3b): the whole answer was a Python dict, posted as the Manager's message.
test('23.1.107: a written call in any quoting is a call (Python dict, double quotes, array, fence); prose that names a tool is not', () => {
  const isTool = (name: string) => name === 'chat.read' || name === 'shell.exec';
  const calls = [
    `{'name': 'chat.read', 'parameters': {'afterseq': null, 'beforeseq': null, 'from': 'Fri 11 Dec 2026, 08:49 (Europe/Vienna)', 'limit': 12, 'seq': '{}'}`,
    `{'name': 'chat.read', 'arguments': {'seq': None, 'ok': True}}`,
    `{"name": "chat.read", "parameters": {"seq": null}}`,
    `[{'name': 'shell.exec', 'input': {'command': 'ls'}}]`,
    "```python\n{'name': 'shell.exec', 'parameters': {'command': 'ls'}}\n```",
    // valid JSON in any key order is read as on main (Felix's review of #626)
    `{"arguments": {"command": "ls"}, "name": "shell.exec"}`,
    `<tool_call>{"arguments": {"command": "ls"}, "name": "shell.exec"}</tool_call>`,
    `{"type": "function", "name": "chat.read", "parameters": {"limit": 5}}`,
    `{"id": "call_1", "name": "chat.read", "arguments": {}}`,
  ];
  for (const call of calls) assert.ok(writtenCall(call, isTool), call);
  assert.equal(writtenCall(calls[0]!, isTool), 'chat.read');
  const answers = [
    `Ich habe {'name': 'chat.read', 'parameters': {}} nicht benutzt.`,
    `{'name': 'made.up', 'parameters': {}}`,
    `{'name': 'chat.read'}`,
    `{"name": "Anna", "arguments": "none"} ist ein Beispiel für eine Antwort.`,
    // an answer that shows the call format and goes on is an answer, not a call (Felix's false positives)
    '```json\n{"name": "chat.read", "arguments": {"limit": 5}}\n```\nThat is how a call looks. The answer it gives:\n```json\n{"messages": []}\n```',
    `{"name": "web.fetch", "arguments": {"url": "x"}}\nI did not run this; it needs the token {secret}`,
    '```\n[{"name": "chat.read", "input": {}}, ...]\n```\nMore examples follow in the docs at {link}',
    `{'name': 'chat.read', 'parameters': {}} is the format. Use it like {'name': 'chat.read', 'parameters': {'seq': 1}} here.`,
  ];
  for (const answer of answers) assert.equal(writtenCall(answer, isTool), undefined, answer);
});

test('3.4.32 kept: a normal answer that names a tool in a sentence still posts', async () => {
  const { h, finish, mine } = await turn();
  finish('Ich habe files.delete nicht benutzt – <files.delete> wäre nur der Name des Werkzeugs, es wurde nichts gelöscht.');
  assert.equal(mine(h.chat.id).length, 1);
  assert.ok(h.chats.messages(h.chat.id, { limit: 50 }).every((message) => message.state !== 'failed'));
});

test('net-repeat: answeredAlready is true only once the run posted into that chat', async () => {
  const { h, request, wfSend } = await turn();
  const ask = () => answeredAlready(h.services, { runId: request.runId, agentId: h.tom.id, chatId: h.chat.id });
  assert.equal(ask(), false, 'nothing posted yet');
  wfSend(h.chat.id, 'Erster Stand.');
  (h.clock as ManualClock).advance(3_600_000);
  assert.equal(ask(), true, 'whatever follows: the closing words stay in the run log');
});
