// B-050 K10 (tools/builtin/chat.ts, chat-rooms.ts, chat-members.ts, chat-lines.ts): agents act in chats like a human
// member – chat.open with one name finds or makes the default 1:1 with an agent, the person or a colleague (per_…), or a
// new chat of the two about a title; its list and chat.update's add take every kind of member (the older
// agentIds and includeHuman are gone); chat.send takes a level (urgent / silent stay); chat.read, also with a
// query, shows the context's own lines (context/render.ts) with the #seq, persons by name; chat.list shows the
// title the agent sees and marks the default 1:1.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { runToday } from './today.ts';
import { renderContext } from '../../../src/runtime/context/delta.ts';
import { renderMessages } from '../../../src/runtime/context/render.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';

const ANNA = 'per_anna000000';
const GONE = 'per_gone000000';

function setup() {
  const h = harness();
  const people: Record<string, { name: string; title: string }> = { [ANNA]: { name: 'Anna Berg', title: 'Designer' } };
  // Anna may work with every agent (her spaces: all) – who may sit with whom is chat-joins.test.ts.
  h.db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at) VALUES (?, 'Anna Berg', 'Designer', 'active', '{"spaces":"all"}', 0, 0)`, [ANNA]);
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Gone', 'revoked', 0, 0)`, [GONE]);
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Sam', timezone: 'UTC' } }) },
    people: { nameOf: (id: string) => (id === HUMAN_ID ? 'Sam' : people[id]?.name), get: (id: string) => people[id], known: (id: string) => people[id] },
  });
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const ctx = (agentId = 'ag_ava', conversationId?: string) => ({
    ...localAgentTurn(h.services, h.org.require(agentId), `run_${agentId}`), conversationId, mode: 'general',
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  }) as ToolContext;
  const run = async (name: string, args: Record<string, unknown>, context = ctx()) => {
    const out = await runToday(chatTools, name, args, context); // an old name as the registry reads it
    const text = (out.content[0] as { text: string }).text;
    let data: Record<string, unknown> | undefined;
    try { data = JSON.parse(text); } catch { data = undefined; }
    return { failed: out.isError === true, text, data };
  };
  const active = (chatId: string) => h.chats.members(chatId).filter((m) => !m.leftAt).map((m) => m.memberId).sort();
  return { ...h, ctx, run, active };
}

test('chat.open with one name: one default 1:1 per pair for an agent, the person or a colleague; a title makes a new chat of the two', async () => {
  const h = setup();
  const withBen = await h.run('chat.open', { with: 'ag_ben' });
  assert.equal(withBen.failed, false, withBen.text);
  const benChat = withBen.data!.chatId as string;
  assert.equal(h.chats.get(benChat)!.settings.direct, true);
  assert.deepEqual(h.active(benChat), ['ag_ava', 'ag_ben']);
  assert.equal(withBen.data!.title, 'Ben', 'named after the other member');
  assert.equal((await h.run('chat.open', { with: 'ag_ben' })).data!.chatId, benChat, 'found again');
  assert.equal((await h.run('chat.open', { with: 'ag_ava' }, h.ctx('ag_ben'))).data!.chatId, benChat, 'the same chat from the other side');

  const withHuman = await h.run('chat.open', { with: HUMAN_ID });
  assert.deepEqual(h.active(withHuman.data!.chatId as string), ['ag_ava', HUMAN_ID].sort());
  assert.equal(withHuman.data!.title, 'Sam');
  const withAnna = await h.run('chat.open', { with: ANNA });
  assert.deepEqual(h.active(withAnna.data!.chatId as string), ['ag_ava', ANNA].sort());
  assert.equal(withAnna.data!.title, 'Anna Berg');

  const topic = await h.run('chat.open', { with: ANNA, title: 'Launch video' });
  const topicChat = h.chats.get(topic.data!.chatId as string)!;
  assert.notEqual(topicChat.id, withAnna.data!.chatId);
  assert.deepEqual([topicChat.title, topicChat.titleNamed, topicChat.settings.direct], ['Launch video', true, undefined]);
  assert.deepEqual(h.active(topicChat.id), ['ag_ava', ANNA].sort());
  assert.equal(topic.data!.title, 'Anna Berg · Launch video');

  for (const [other, why] of [['ag_ava', /someone else/], ['ag_nobody', /Nobody is called "ag_nobody"\. Who I can name: /], [GONE, /not a person of the organisation/]] as const) {
    const refused = await h.run('chat.open', { with: other });
    assert.equal(refused.failed, true, other);
    assert.match(refused.text, why);
  }
});

test('chat.open with a list and chat.update add take agents, the person and colleagues alike; the older names are gone', async () => {
  const h = setup();
  const created = await h.run('chat.open', { title: 'Launch', with: ['ag_ben', HUMAN_ID, ANNA] });
  assert.equal(created.failed, false, created.text);
  const chatId = created.data!.chatId as string;
  assert.deepEqual(h.active(chatId), ['ag_ava', 'ag_ben', ANNA, HUMAN_ID].sort());
  assert.equal(h.chats.lead(chatId), 'ag_ava');
  assert.equal(h.chats.members(chatId).find((m) => m.memberId === ANNA)!.kind, 'human');

  assert.equal((await h.run('chat.create', { agentIds: ['ag_ben'], includeHuman: true })).failed, true, 'validation names members');
  assert.match((await h.run('chat.open', { with: [GONE] })).text, /not a person of the organisation/);
  assert.equal((await h.run('chat.open', { with: ['ag_ava'] })).failed, true, 'no member besides oneself');

  const room = (await h.run('chat.open', { title: 'Q4', with: ['ag_ben'] })).data!.chatId as string;
  const added = await h.run('chat.update', { chat: room, add: [ANNA] }, h.ctx('ag_ava', room));
  assert.equal(added.failed, false, added.text);
  assert.ok(h.active(room).includes(ANNA));
  assert.match((await h.run('chat.update', { chat: room, add: [GONE] })).text, /not a person of the organisation/);
  assert.ok(!h.active(room).includes(GONE), 'nothing changed');
  assert.equal((await h.run('chat.update', { chat: room, add: ['ag_ben', ANNA] })).failed, false, 'agents and colleagues together');
  // B-078 D7: the person is reached in my 1:1 with them or a group with them – never added to a room
  assert.match((await h.run('chat.update', { chat: room, add: [HUMAN_ID] })).text, /The person is not added to rooms/);
  assert.ok(!h.active(room).includes(HUMAN_ID));
});

test('the company\'s CEO on a linked PC (`owner`) is read by their name, never as the person the agent works for', () => {
  const h = setup();
  Object.assign(h.services, { people: { nameOf: () => 'Olga Owner', get: () => undefined, known: (id: string) => (id === 'owner' ? { name: 'Olga Owner', title: 'CEO' } : undefined) } });
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, body: 'Ship it', authorId: HUMAN_ID });
  const [message] = h.chats.messages(chat.id);
  const rctx = renderContext(h.services as RuntimeServices, 'ag_ava');
  const line = renderMessages(rctx, [{ ...message!, authorId: 'owner', authorKind: 'human' }], { images: false }).lines.join('\n');
  assert.match(line, / · Olga Owner \(colleague, CEO\) · [^\]]*\] Ship it/);
});

test('chat.read (with a query too) shows the context\'s lines (their label names chat, author and #seq), people by name; seq brings one message in full', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], people: [ANNA], createdBy: HUMAN_ID });
  const post = (authorId: string, body: string, extra: Record<string, unknown> = {}) => h.chats.send({ conversationId: chat.id, body, authorId, ...extra });
  post(HUMAN_ID, 'Can you draft the launch post?', { priority: 'important' });
  post(ANNA, 'I have the photos ready', { authorKind: 'human' });
  post(HUMAN_ID, 'just a note for later', { silent: true });
  const long = post('ag_ava', `Draft: ${'word '.repeat(1500)}end of draft`);
  const ctx = h.ctx('ag_ava', chat.id);

  const read = await h.run('chat.read', {}, ctx);
  const messages = h.chats.messages(chat.id);
  const rctx = renderContext(h.services as RuntimeServices, 'ag_ava');
  const expected = messages.map((message) => renderMessages(rctx, [message], { images: false }).lines.join('\n'));
  assert.equal(read.text, expected.join('\n'), 'the lines of the context');
  assert.match(read.text, /^\[[^\]]+ · Sam \(CEO\) · \d\d:\d\d #1\] \(important\) Can you draft the launch post\?$/m, 'chat, author, time, #seq and level');
  assert.match(read.text, / · Anna Berg \(colleague, Designer\) · [^\]]*\] I have the photos ready/);
  assert.ok(!read.text.includes(ANNA), 'a person by name, never by id');

  const full = await h.run('chat.read', { seq: long.seq }, ctx);
  assert.match(full.text, new RegExp(`^\\[[^\\]]*#${long.seq}\\] `));
  assert.ok(full.text.includes(long.body) && !full.text.includes('[truncated'), 'the line with its whole body, once');
  assert.match((await h.run('chat.read', { seq: 99 }, ctx)).text, /No message #99/);

  const search = await h.run('chat.read', { query: 'photos' }, ctx);
  assert.match(search.text, new RegExp(`^\\[${chat.id} [^\\]]* · Anna Berg \\(colleague, Designer\\) · \\d\\d:\\d\\d #2\\] .*photos`));
});

test('chat.list: the title the agent sees, the default 1:1 marked, members by name', async () => {
  const h = setup();
  const direct = (await h.run('chat.open', { with: HUMAN_ID })).data!.chatId as string;
  const group = (await h.run('chat.open', { title: 'Launch', with: ['ag_ben', ANNA] })).data!.chatId as string;
  // From a turn in the colleagues' room: the owner's 1:1 is the organisation's, so both are within reach (F-52).
  const list = (await h.run('chat.list', {}, h.ctx('ag_ava', group))).data as unknown as Array<Record<string, unknown>>;
  const row = (id: string) => list.find((item) => item.id === id)!;
  assert.deepEqual([row(direct).title, row(direct).direct], ['Sam', true]);
  assert.deepEqual([row(group).title, row(group).direct], ['Launch', undefined]);
  assert.ok((row(group).members as string[]).includes(`Anna Berg (${ANNA})`));
});

test('round 39 C, D, E: chat.read from a date is the person\'s day, keeps to beforeSeq and does not reset the page', async () => {
  const h = setup();
  h.services.settings = { get: () => ({ profile: { name: 'Sam', timezone: 'Europe/Vienna' } }) } as never;
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  h.clock.set(Date.parse('2026-10-27T00:30:00+01:00'));
  for (const body of ['one', 'two', 'three']) h.chats.send({ conversationId: chat.id, body, authorId: HUMAN_ID, authorKind: 'human', kind: 'text' });
  const read = async (args: Record<string, unknown>) => (await h.run('chat.read', args, h.ctx('ag_ava', chat.id))).text;
  const seqs = async (args: Record<string, unknown>) => [...(await read(args)).matchAll(/#(\d+)\]/g)].map((match) => Number(match[1]));

  // C: a date or time without a zone is the person's wall time; with one it is that instant.
  assert.deepEqual(await seqs({ from: '2026-10-27' }), [1, 2, 3]);
  assert.deepEqual(await seqs({ from: '2026-10-27T00:30' }), [1, 2, 3]);
  assert.match(await read({ from: '2026-10-27T00:31' }), /^No messages from/);
  assert.deepEqual(await seqs({ from: '2026-10-26T23:30:00Z' }), [1, 2, 3]);
  for (const from of ['2026-02-30', '2026-13-01', '27 Oct', 'soon']) assert.match(await read({ from }), /is no date I can read/, from);
  // D: beforeSeq bounds a forward page too.
  assert.deepEqual(await seqs({ afterSeq: 0, beforeSeq: 3 }), [1, 2]);
  assert.deepEqual(await seqs({ from: '2026-10-27', beforeSeq: 3 }), [1, 2]);
  // E: the date repeated on the next page does not start over.
  assert.deepEqual(await seqs({ from: '2026-10-27', afterSeq: 2 }), [3]);
  // D: both limits take from the same end – a forward page cut for space keeps the oldest.
  for (let i = 0; i < 2; i++) h.chats.send({ conversationId: chat.id, body: 'x'.repeat(6500), authorId: HUMAN_ID, authorKind: 'human', kind: 'text' });
  assert.deepEqual(await seqs({ afterSeq: 3, beforeSeq: 6 }), [4]);
});

test('chat.list search finds a chat by the name its title shows: the owner by the profile name, "You" still', async () => {
  const h = setup();
  const room = (await h.run('chat.open', { with: HUMAN_ID, title: 'Orchard' })).data!.chatId as string;
  const found = async (search: string) => ((await h.run('chat.list', { search })).data as unknown as Array<{ id: string; title: string }>).find((item) => item.id === room)?.title;
  for (const search of ['Sam', 'Sam Orchard', 'You', 'Orchard']) assert.equal(await found(search), 'Sam · Orchard', search);
});

test('chat.read with a query names the files of a hit: the matching name first, a long list counted, a line of files only keeps its label', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const file = (name: string, n: number) => ({ name, fileId: `file_${n}`, mime: 'application/pdf', size: 10 });
  const post = (body: string, attachments: ReturnType<typeof file>[]) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, attachments });
  post('see attached', [file('Tariff.pdf', 1)]);
  post('', [...Array.from({ length: 7 }, (_, i) => file(`scan${i}.pdf`, i + 10)), file('Invoice.pdf', 2)]);
  const search = async (query: string) => (await h.run('chat.read', { query }, h.ctx('ag_ava', chat.id))).text;
  assert.match(await search('Tariff'), /#1\] see attached\n\[files: Tariff\.pdf \(file_1\)\]$/);
  const many = await search('Invoice');
  assert.match(many, /^\[[^\]]* · Sam[^\]]*#2\] \(file\)\n\[files: Invoice\.pdf \(file_2\), scan0\.pdf \(file_10\), .*\] \+3 more$/);
  assert.ok(!many.includes('scan6'), many);
});
