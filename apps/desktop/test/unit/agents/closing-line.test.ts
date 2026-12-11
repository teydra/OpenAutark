// 09.12.2026 (task 3.4.46, the owner: agents wrote about him in his own 1:1): the input's last line names who gets the closing words
// (agents/closing-line.ts, the chat turn-finish.ts personChat posts them to) – at the turn's start and when a person's line is folded
// into the running turn. Before the fix the model was never told: it guessed, wrote a report to its lead, and the net posted it to him.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closingLine, closingText } from '../../../src/runtime/agents/closing-line.ts';
import { buildTurn, planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { personChat } from '../../../src/runtime/agents/turn-finish.ts';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { setup } from './fixture.ts';

const LINE_MAX = 300; // the whole line with a chat id and a short title; the old "the result, a question …" line was about 270

const input = async (h: ReturnType<typeof setup>, request = h.request()) => {
  const plan = (await planTurn(h.services, request))!;
  const turn = await buildTurn(h.services, plan, request, h.route, []);
  const text = turn.input.map((part) => (part.type === 'text' ? part.text : '')).join('');
  return { plan, request, last: text.split('\n\n').at(-1)! };
};

test('a person\'s line in a 1:1 woke the turn: the input\'s last line names that person, the chat and what a line there does', async () => {
  const h = setup();
  Object.assign(h.services.settings, { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, routing: { allowPaidFallback: true } }) });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Wie steht es?' });
  const { last } = await input(h);
  assert.match(last, new RegExp(`^→ My closing words go to Alex in ${h.chat.id}[ :"]`));
  assert.ok(last.endsWith(`: my answer to their line, to them as "you" and nothing more – what they already heard from me stays out; no team news, no notes on my own work. A line I post to ${h.chat.id} in this turn after theirs, not quiet, replaces them.`), last);
});

// 11.12.2026 (3.4.46 proof, turn 9): "the result, a question … or a step …" made a thanks into a status report (Haiku 5.5 replay: old line
// 0/8 short, this line 8/8). The line answers their line and nothing more, still to them as "you", and is no longer than the old one.
test('the line asks for the answer to their line and nothing more – no list of what a reply must hold, still as "you", no longer than before', async () => {
  const h = setup();
  Object.assign(h.services.settings, { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, routing: { allowPaidFallback: true } }) });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Danke, passt.' });
  const { last } = await input(h);
  assert.match(last, /: my answer to their line, to them as "you" and nothing more – what they already heard from me stays out;/);
  assert.doesNotMatch(last, /the result, a question only they can answer/);
  assert.ok(last.length <= LINE_MAX, `${last.length} > ${LINE_MAX}`);
});

// Felix's review of #661: with no new line from the person (the turn answers the agent's own request) "their line" points at nothing.
test('no line from the person (the turn answers the agent\'s own request): the line says "what they asked", never "their line"', async () => {
  const h = setup();
  Object.assign(h.services.settings, { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, routing: { allowPaidFallback: true } }) });
  const text = closingText(h.services, h.tom.id, h.chat.id);
  assert.match(text, /^→ My closing words go to Alex in /);
  assert.match(text, /: my answer to what they asked, to them as "you" and nothing more – /);
  assert.doesNotMatch(text, /their line/);
  assert.ok(text.length <= LINE_MAX, `${text.length} > ${LINE_MAX}`);
});

test('only an agent\'s line woke the turn: no such line (the closing words reach nobody)', async () => {
  const h = setup();
  h.org.add({ ...h.tom, id: 'ag_ben', name: 'Ben' });
  const room = h.chats.create({ agentIds: [h.tom.id, 'ag_ben'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: room.id, authorId: 'ag_ben', authorKind: 'agent', body: '@Tom can you look at this?' });
  const { last } = await input(h, h.request({ conversationId: room.id }));
  assert.doesNotMatch(last, /My closing words go to/);
});

test('a call turn while its call runs: no such line (its closing words are spoken)', async () => {
  const h = setup();
  h.chats.send({
    conversationId: h.chat.id, body: 'Call call_1', kind: 'status', silent: true, authorId: 'system', authorKind: 'system',
    meta: { status: { type: 'note', text: 'Call call_1' }, call: { id: 'call_1', participant: 'device:pc', name: 'PC', startedAt: 1, lines: [] } },
  });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Hallo?' });
  const request = h.request();
  const plan = (await planTurn(h.services, request))!;
  assert.match(closingLine(h.services, plan, request, 99) ?? '', /^→ My closing words go to/, 'without the call the person\'s line has a target');
  assert.equal(closingLine(h.services, { ...plan, callId: 'call_1' }, request, 99), undefined);
});

test('the line\'s chat is the chat turn-finish posts the closing words to (one helper)', async () => {
  const h = setup();
  const other = h.chats.create({ agentIds: [h.tom.id], createdBy: HUMAN_ID, title: 'Other' });
  h.chats.send({ conversationId: other.id, authorId: HUMAN_ID, body: 'Und hier?' });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Wie steht es?' });
  const { plan, request, last } = await input(h);
  const target = personChat(h.services, plan, request, Math.max(plan.memberCursor, 99));
  assert.ok(target);
  assert.ok(last.includes(` in ${target} `) || last.includes(` in ${target}:`), last);
});

test('a person\'s line folded into the running turn: the steered text carries the line naming that person and that chat', async () => {
  const h = setup();
  const texts: string[] = [];
  const engine = { id: 'claude', steer: async (_runId: string, text: string) => { texts.push(text); return true; } } as unknown as Engine;
  const control = { engine, lastSeq: 0, steeredSeq: 0 };
  const own = { agentId: h.tom.id, runId: 'run_1', control, conversationId: h.chat.id };
  h.org.add({ ...h.tom, id: 'ag_ben', name: 'Ben' });
  const room = h.chats.create({ agentIds: [h.tom.id, 'ag_ben'], createdBy: HUMAN_ID, title: 'Room' });
  h.chats.send({ conversationId: room.id, authorId: 'ag_ben', authorKind: 'agent', body: '@Tom FYI from a colleague' });
  assert.equal(await steerTurn(h.services, own, room.id, () => true), 'all');
  assert.doesNotMatch(texts[0]!, /My closing words go to/, 'an agent\'s line changes nothing');
  h.chats.send({ conversationId: room.id, authorId: HUMAN_ID, body: '@Tom Und?' });
  assert.equal(await steerTurn(h.services, own, room.id, () => true), 'all');
  assert.ok(texts[1]!.split('\n\n').at(-1)!.startsWith(`→ My closing words go to CEO in ${room.id} "Room"`), texts[1]);

  const work = h.chats.create({ title: 'Work', agentIds: [h.tom.id], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: work.id, authorId: HUMAN_ID, body: 'Kurz noch etwas' });
  assert.equal(await steerOther(h.services, { ...own, conversationId: h.chat.id }, work.id, () => true), 'all');
  assert.ok(texts[2]!.split('\n\n').at(-1)!.startsWith(`→ My closing words go to CEO in ${work.id} "Work"`), texts[2]);
});
