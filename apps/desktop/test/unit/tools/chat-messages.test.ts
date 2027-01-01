// B-050 K10 (tools/builtin/chat-messages.ts): with chat.edit an agent changes and (delete: true) deletes only its own
// messages (as chat lines show them: "#232", "1.1.2 #232"; an old id still works), never the person's or a colleague's, and of its status lines only its work updates – the lines
// that record a change
// (members, name, archive) stay; it archives a room of agents only, or one it started with the person, with one line
// naming it – never a chat of the person it merely leads, a default 1:1 (K1: the person still finds it), a chat with
// colleagues (in Trust AI mode one with colleagues when the person asked for it) or an app-owned chat; it sets its own reply mode in a group, each change with one line naming it (so a
// mode the person set is not changed unseen).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { findDirect, findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { setReplyMode } from '../../../src/runtime/chat/reply-modes.ts';
import { uiBlocksOf } from '../../../src/shared/blocks/parse.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';

const ANNA = 'per_anna000000';

function setup() {
  const h = harness();
  (h.services as { settings?: unknown }).settings = { get: () => ({ profile: { name: 'Sam' } }) };
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const run = async (agentId: string, name: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}) => {
    const ctx = { // the agent's own turn here, as turn-attempt.ts starts it; `extra` makes a guest of it
      ...localAgentTurn(h.services as RuntimeServices, h.org.get(agentId)!, `run_${agentId}`), mode: 'general',
      services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {}, ...extra,
    } as ToolContext;
    const out = await chatTools.find((item) => item.name === name)!.run(args as never, ctx);
    return { failed: out.isError === true, text: (out.content[0] as { text: string }).text };
  };
  return { ...h, run };
}

test('25.12.2026: chat.edit marks a line finished only while no to-do of this agent in that chat waits on the person', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  const body = 'The offer is written, 4 pages, with the price we agreed on Monday. With a yes it goes out today.\n\n```ui\n{"type":"choice","id":"go","question":"Shall I send the offer to the bank today?","options":["Yes","No"],"todo":true}\n```';
  const ask = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_ava' });
  const [todo] = h.tasks.ingestBlocks(ask, uiBlocksOf(body).map((entry) => entry.block));
  assert.ok(todo, 'the rig: the block became a to-do');
  const own = h.chats.send({ conversationId: chat.id, body: 'I write the offer', authorId: 'ag_ava' });
  const bens = h.chats.send({ conversationId: chat.id, body: 'I take the video', authorId: 'ag_ben' });
  const early = await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: own.seq, text: ':finished: The offer is written.' });
  assert.equal(early.failed, true, early.text);
  assert.ok(early.text.includes(todo.id), early.text);
  assert.equal(h.chats.message(own.id)!.body, 'I write the offer');
  const other = await h.run('ag_ben', 'chat.edit', { chat: chat.id, seq: bens.seq, text: ':finished: The video is cut.' });
  assert.equal(other.failed, false, 'another agent\'s to-do does not hold it');
  h.tasks.finish(todo.id, { status: 'done', summary: 'Yes' }, HUMAN_ID);
  const now = await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: own.seq, text: ':finished: The offer is written.' });
  assert.equal(now.failed, false, now.text);
  assert.deepEqual([h.chats.message(own.id)!.body, h.chats.message(own.id)!.meta.finished], ['✅ The offer is written.', true]);
});

test('chat.edit changes and deletes: only the agent\'s own messages, by seq or by id', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  const human = h.chats.send({ conversationId: chat.id, body: 'Plan the launch', authorId: HUMAN_ID });
  const own = h.chats.send({ conversationId: chat.id, body: 'On it, draft by 5', authorId: 'ag_ava' });
  const bens = h.chats.send({ conversationId: chat.id, body: 'I take the video', authorId: 'ag_ben' });

  const edited = await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: own.seq, text: 'On it, draft by 6' });
  assert.equal(edited.failed, false, edited.text);
  assert.equal(h.chats.message(own.id)!.body, 'On it, draft by 6');
  assert.ok(h.chats.message(own.id)!.editedAt !== undefined);
  for (const other of [human, bens]) {
    const refused = await h.run('ag_ava', 'chat.edit', { seq: `${chat.id} #${other.seq}`, text: 'changed' });
    assert.equal(refused.failed, true);
    assert.match(refused.text, /Only my own messages/);
    assert.equal(h.chats.message(other.id)!.body, other.body, 'unchanged');
  }
  assert.match((await h.run('ag_ava', 'chat.edit', { chat: chat.id, text: 'x' })).text, /Name the message/);
  assert.match((await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: 99, text: 'x' })).text, /No such message/);
  assert.match((await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: own.seq })).text, /Give text, the new text – or delete: true/);
  assert.match((await h.run('ag_ava', 'chat.edit', { chat: chat.id, seq: own.seq, text: 'x', delete: true })).text, /not both/);
  assert.equal(h.chats.message(own.id)!.body, 'On it, draft by 6', 'neither changed nor deleted');

  assert.equal((await h.run('ag_ava', 'chat.edit', { chat: chat.id, delete: true, seq: bens.seq })).failed, true, 'not a colleague\'s');
  assert.ok(h.chats.message(bens.id));
  const deleted = await h.run('ag_ava', 'chat.edit', { delete: true, seq: own.id });
  assert.equal(deleted.failed, false, deleted.text);
  assert.deepEqual(JSON.parse(deleted.text), { ok: true, deleted: `${chat.id} #${own.seq}` }, 'an old id still names it; the answer shows chat and number');
  assert.equal(h.chats.message(own.id), undefined);
  assert.ok(h.chats.message(human.id), 'the person\'s message stays');
});

test('chat.edit: a line is marked finished when its new text is, and loses the mark when it no longer says so', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const line = (more: { finished?: boolean; level?: 'quiet' } = {}) => h.chats.send({
    conversationId: chat.id, body: more.finished ? '✅ The site is online.' : 'The site is online.', authorId: 'ag_ava', authorKind: 'agent',
    silent: more.level === 'quiet', meta: { ...(more.level ? { level: more.level } : {}), ...(more.finished ? { finished: true } : {}) },
  });
  const edit = async (id: string, text: string) => ({ ...await h.run('ag_ava', 'chat.edit', { seq: id, text }), now: h.chats.message(id)! });

  const open = await edit(line({ finished: true }).id, 'The form is still broken.');
  assert.deepEqual([open.failed, open.now.body, open.now.meta.finished === true], [false, 'The form is still broken.', false], 'no green over open work');
  for (const text of [':finished: The site and the form are online.', '✅ The site and the form are online.']) {
    const kept = await edit(line({ finished: true }).id, text);
    assert.deepEqual([kept.now.body, kept.now.meta.finished], ['✅ The site and the form are online.', true], text);
  }
  const later = await edit(line().id, ':finished: The site is online.');
  assert.deepEqual([later.now.body, later.now.meta.finished], ['✅ The site is online.', true], 'an edit can set it');
  const plain = await edit(line().id, '✅ The site is online.');
  assert.equal(plain.now.meta.finished === true, false, 'a typed check mark is only a check mark');

  const quiet = line({ level: 'quiet' });
  const refused = await edit(quiet.id, ':finished: The site is online.');
  assert.equal(refused.failed, true);
  assert.match(refused.text, /a quiet message shows no mark/);
  assert.equal(refused.now.body, quiet.body, 'unchanged');
  const asked = await edit(line({ finished: true }).id, ':finished: Online.\n\n```ui\n{"type":"confirm","title":"Send it?"}\n```');
  assert.equal(asked.failed, true);
  assert.match(asked.text, /this text asks them something/);
});

test('chat.edit delete: of the agent\'s status lines only its work updates go; the lines that record a change stay', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chat.id, add: ['ag_ben'] })).failed, false);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chat.id, title: 'Launch' })).failed, false);
  // a work update an agent posted before 13.11.2026 (chat.send status: true; still in older chats)
  const update = { messageId: h.chats.status(chat.id, { type: 'note', text: 'Drafting the post', details: { by: 'agent' } }, { authorId: 'ag_ava' }).id };
  const lines = h.chats.messages(chat.id).filter((message) => message.kind === 'status' && message.id !== update.messageId);
  assert.deepEqual(lines.map((line) => [line.meta.status?.type, line.authorId]), [['member_added', 'ag_ava'], ['renamed', 'ag_ava']]);
  for (const line of lines) {
    const refused = await h.run('ag_ava', 'chat.edit', { chat: chat.id, delete: true, seq: line.seq });
    assert.equal(refused.failed, true, line.body);
    assert.match(refused.text, /records what happened in the chat: it stays/);
    assert.ok(h.chats.message(line.id), 'the record stays');
  }
  const deleted = await h.run('ag_ava', 'chat.edit', { chat: chat.id, delete: true, seq: `#${h.chats.message(update.messageId)!.seq}` });
  assert.equal(deleted.failed, false, deleted.text);
  assert.equal(h.chats.message(update.messageId), undefined, 'its own work update goes');
});

test('chat.edit refuses in a chat the agent is not a member of', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ben'], createdBy: HUMAN_ID });
  const bens = h.chats.send({ conversationId: chat.id, body: 'mine', authorId: 'ag_ben' });
  await assert.rejects(h.run('ag_ava', 'chat.edit', { seq: `${chat.id} #${bens.seq}`, text: 'x' }), /not a member/);
  await assert.rejects(h.run('ag_ava', 'chat.edit', { seq: bens.id, text: 'x' }), /not a member/, 'nor by an old id');
});

test('chat.update archive: a room of agents only, or one the agent started with the person – with one line naming it', async () => {
  const h = setup();
  const started = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], humans: true, createdBy: 'ag_ava', lead: 'ag_ava' });
  assert.match((await h.run('ag_ben', 'chat.update', { chat: started.id, archive: true })).text, /I did not start it: only they archive it/);
  assert.equal(h.chats.get(started.id)!.archivedAt, undefined);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: started.id, archive: true })).failed, false, 'its starter');
  assert.ok(h.chats.get(started.id)!.archivedAt !== undefined);
  const line = h.chats.messages(started.id).find((message) => message.meta.status?.details?.archived === true)!;
  assert.deepEqual([line.body, line.authorId], ['Archived by Ava', 'ag_ava']);
  assert.match((await h.run('ag_ava', 'chat.edit', { delete: true, seq: `${started.id}#${line.seq}` })).text, /records what happened/, 'the line stays');
  assert.match((await h.run('ag_ava', 'chat.update', { chat: started.id, archive: true })).text, /archived already/);

  const agentsOnly = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], humans: false, createdBy: 'ag_ava', lead: 'ag_ava' });
  assert.equal((await h.run('ag_ben', 'chat.update', { chat: agentsOnly.id, archive: true })).failed, false, 'a room of agents only');
});

test('chat.update archive never takes the person\'s chat its agent leads, a default 1:1, a chat with colleagues or an app chat', async () => {
  const h = setup();
  // The person's chat: its agent leads it without having started it (the reviewer's probes A and D).
  const persons = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  for (const agentId of ['ag_ava', 'ag_ben']) {
    const refused = await h.run(agentId, 'chat.update', { chat: persons.id, archive: true });
    assert.equal(refused.failed, true, agentId);
    assert.match(refused.text, /^Nothing was changed\. The person is in this chat and I did not start it/);
  }
  assert.equal(h.chats.get(persons.id)!.archivedAt, undefined);
  assert.equal(h.chats.messages(persons.id).some((message) => message.meta.status?.details?.archived === true), false, 'no line where nothing changed');
  // The person asked for it (owner 17.12.2026: the agents do what the chat's right-click menu did).
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: persons.id, archive: true, asked: true })).failed, false);
  assert.ok(h.chats.get(persons.id)!.archivedAt !== undefined);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: persons.id, archive: false, pinned: true, muted: true })).failed, false);
  const back = h.chats.get(persons.id)!;
  assert.deepEqual([back.archivedAt, back.pinned, back.settings.notifications], [undefined, true, 'off']);

  assert.match((await h.run('ag_ava', 'chat.update', { chat: persons.id, archive: false })).text, /not archived/);
  // One with the person in it that is only hidden from the list stands under Archive for them: it comes back the same way.
  const hidden = h.chats.create({ title: 'Notes', agentIds: ['ag_ava', 'ag_ben'], humans: true, createdBy: 'ag_ava', settings: { hiddenFromList: true } });
  const shown = await h.run('ag_ava', 'chat.update', { chat: hidden.id, archive: false });
  assert.deepEqual([shown.failed, /not archived/.test(shown.text), h.chats.get(hidden.id)!.settings.hiddenFromList], [false, false, undefined], shown.text);

  // K1: a default 1:1 – the person's, a colleague's one the agent opened, two agents' – stays findable.
  h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, 'Anna Berg', 'active', '{"spaces":"all"}', 0, 0)`, [ANNA]);
  const directs = [
    findOrCreateDirect(h.services, HUMAN_ID, 'ag_ava', { createdBy: HUMAN_ID }),
    findOrCreateDirect(h.services, ANNA, 'ag_ava', { createdBy: 'ag_ava' }),
    findOrCreateDirect(h.services, 'ag_ava', 'ag_ben'),
  ];
  for (const chatId of directs) {
    assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, archive: true })).text, /A default 1:1 stays: it is the one chat of its pair/);
    assert.equal(h.chats.get(chatId)!.archivedAt, undefined);
  }
  assert.equal(findDirect(h.services, HUMAN_ID, 'ag_ava'), directs[0], 'the person\'s "Message Ava" still finds it');

  // A colleague could not write in an archived chat: only the person archives it, even when the agent started it.
  const withAnna = h.chats.create({ title: 'Design questions', agentIds: ['ag_ava'], people: [ANNA], humans: false, createdBy: 'ag_ava', lead: 'ag_ava' });
  assert.match((await h.run('ag_ava', 'chat.update', { chat: withAnna.id, archive: true })).text, /Colleagues or outside members are in this chat/);
  assert.equal(h.chats.get(withAnna.id)!.archivedAt, undefined);

  const app = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, settings: { system: 'todo' } });
  assert.match((await h.run('ag_ava', 'chat.update', { chat: app.id, archive: true })).text, /belongs to the app/);
  (h.services as { security?: unknown }).security = { current: () => ({ mode: 'secure' }) };
  assert.match((await h.run('ag_ava', 'chat.update', { chat: withAnna.id, archive: true, asked: true })).text, /Colleagues or outside members are in this chat/, 'Secure mode: not even when asked');
  assert.equal(h.chats.get(withAnna.id)!.archivedAt, undefined);
});

test('chat.update archive in Trust AI mode (CEO 01.01.2027): also a chat with colleagues and the person\'s own – this company\'s own agent only, never a guest', async () => {
  const h = setup();
  (h.services as { security?: unknown }).security = { current: () => ({ mode: 'trust' }) };
  h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, 'Anna Berg', 'active', '{"spaces":"all"}', 0, 0)`, [ANNA]);
  const withAnna = h.chats.create({ title: 'Design questions', agentIds: ['ag_ava'], people: [ANNA], humans: true, createdBy: 'ag_ava', lead: 'ag_ava' });
  assert.match((await h.run('ag_ava', 'chat.update', { chat: withAnna.id, archive: true, asked: true }, { fromPc: 'Laptop' })).text, /Colleagues or outside members are in this chat.*only the person/, 'a linked PC\'s call');
  const standIn = { ...h.org.get('ag_ava')!, name: 'Ava (Other Co)' }; // tools/guest.ts: another company's agent, its id named by that company
  assert.match((await h.run('ag_ava', 'chat.update', { chat: withAnna.id, archive: true, asked: true }, { agent: standIn })).text, /only the person/, 'another company\'s agent');
  assert.equal(h.chats.get(withAnna.id)!.archivedAt, undefined);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: withAnna.id, archive: true })).failed, false);
  assert.ok(h.chats.get(withAnna.id)!.archivedAt !== undefined);
  const theirs = h.chats.create({ title: 'Plans', agentIds: ['ag_ava', 'ag_ben'], humans: true, createdBy: HUMAN_ID });
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: theirs.id, archive: true })).failed, false, 'a chat the person started, without asked');
  const line = h.chats.messages(withAnna.id).find((message) => message.meta.status?.details?.archived === true)!;
  assert.equal(line.body, 'Archived by Ava');
});

test('chat.update replyMode: the agent sets and clears its own mode in a group, each change with one line naming it', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chat.id, replyMode: 'mentions' })).failed, false);
  assert.deepEqual(h.chats.get(chat.id)!.settings.replyModes, { ag_ava: 'mentions' });
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chat.id, replyMode: 'mentions' })).text, /is "mentions" already/);
  await h.run('ag_ava', 'chat.update', { chat: chat.id, replyMode: 'auto' });
  assert.equal(h.chats.get(chat.id)!.settings.replyModes, undefined);

  // The person set Ben to mentions; Ben decides for himself and may widen it again.
  setReplyMode(h.services, chat.id, 'ag_ben', 'mentions', HUMAN_ID);
  assert.deepEqual(h.chats.get(chat.id)!.settings.replyModes, { ag_ben: 'mentions' });
  assert.equal((await h.run('ag_ben', 'chat.update', { chat: chat.id, replyMode: 'all' })).failed, false);
  assert.deepEqual(h.chats.get(chat.id)!.settings.replyModes, { ag_ben: 'all' });
  const lines = h.chats.messages(chat.id).filter((message) => message.meta.status?.details?.replyMode !== undefined);
  assert.deepEqual(lines.map((line) => [line.body, line.authorId, line.silent]), [
    ['Ava answers here only when @mentioned', 'ag_ava', true],
    ['Ava answers here when the lead or a pick decides', 'ag_ava', true],
    ['Ben answers here to every message', 'ag_ben', true],
  ]);
});
