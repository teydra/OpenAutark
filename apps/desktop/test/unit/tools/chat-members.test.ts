// chat.update's membership, name and lead changes (C2, tools/builtin/chat-update.ts) against the real chat service: the
// lead removes an agent with a quiet line and the removed agent is no longer woken there; a member
// who is neither lead, creator nor the agent's manager is refused, a manager of the agent may; an
// agent with open work in the chat goes too, keeps the work and comes back only by its own turn or line; the person can be
// taken out of an agent's room by its lead or creator, never out of a chat they started or one the
// runtime opened for them (createdBy SYSTEM_ID, e.g. 'From <PC>'); external members go only by the lead; the person is never added to a room (B-078 D7: the refusal
// names the 1:1 and chat.open, nobody is told); rename only by the lead or creator and
// never over a name the person gave (in Trust AI mode when they asked for it); lead only by the current lead, with one line; in Trust AI mode any agent in the chat takes another out and hands the lead on; app-owned
// chats refuse every change; chat.open hides a hidden room from its first event on.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { chatSection } from '../../../src/shared/text/chat-sections.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { personNamed } from '../../../src/runtime/tools/builtin/chat-update.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import { roomFor, threadEvent, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { agent, harness } from '../chat/harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_boss', 'Boss'));
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben', { managerId: 'ag_boss' }));
  h.org.add(agent('ag_cal', 'Cal'));
  const run = async (agentId: string, name: string, args: Record<string, unknown>, extra: Partial<ToolContext> = {}) => {
    const tool = chatTools.find((item) => item.name === name)!;
    const ctx = { // the agent's own turn here, as turn-attempt.ts starts it; `extra` makes a guest of it
      ...localAgentTurn(h.services as RuntimeServices, h.org.get(agentId)!, `run_${agentId}`), mode: 'general',
      services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {}, ...extra,
    } as ToolContext;
    const out = await tool.run(args as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { failed: out.isError === true, text, data: out.isError ? undefined : safeJson(text) };
  };
  /** A room Ava starts (she is its creator and lead). */
  const room = async (args: Record<string, unknown> = {}) => (await run('ag_ava', 'chat.open', { title: 'Research', with: ['ag_ben', 'ag_cal', 'ag_boss'], ...args })).data.chatId as string;
  const active = (chatId: string) => h.chats.members(chatId).map((member) => member.memberId);
  const lines = (chatId: string, type: string) => h.chats.messages(chatId).filter((message) => message.meta.status?.type === type);
  return { ...h, run, room, active, lines };
}

function safeJson(text: string) {
  try { return JSON.parse(text); } catch { return undefined; }
}

test('the lead removes an agent with a line; an outsider is refused, the agent\'s manager may remove it', async () => {
  const h = setup();
  const chatId = await h.room();
  const refused = await h.run('ag_cal', 'chat.update', { chat: chatId, remove: ['ag_ben'] });
  assert.equal(refused.failed, true);
  assert.match(refused.text, /^Nothing was changed\. Only this chat's lead or creator, or a manager of Ben/);
  assert.ok(h.active(chatId).includes('ag_ben'), 'nothing changed');

  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, remove: ['ag_cal'] })).failed, false);
  const [line] = h.lines(chatId, 'member_removed');
  assert.equal(line.body, 'Removed Cal');
  assert.equal(line.authorId, 'ag_ava', 'the line names who did it');

  assert.equal((await h.run('ag_boss', 'chat.update', { chat: chatId, remove: ['ag_ben'] })).failed, false, 'a manager in the chain');
  assert.deepEqual(h.active(chatId).sort(), ['ag_ava', 'ag_boss']);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, remove: ['ag_cal'] })).failed, true, 'no longer a member');

  // A removed agent is not woken by the room any more.
  h.chats.send({ conversationId: chatId, body: '@Cal @Ben the venue list is ready', authorId: 'ag_ava' });
  assert.equal(h.wakeRows().some((wake) => wake.agent_id === 'ag_cal' || wake.agent_id === 'ag_ben'), false);
});


test('the person leaves an agent\'s room only by its lead or creator, never a chat they or the runtime started', async () => {
  const h = setup();
  const chatId = await h.room({ with: ['ag_ben', 'ag_cal', 'ag_boss', HUMAN_ID] });
  assert.match((await h.run('ag_boss', 'chat.update', { chat: chatId, remove: [HUMAN_ID] })).text, /Only this chat's lead or creator can take the person out/);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, remove: [HUMAN_ID] })).failed, false);
  assert.equal(chatSection(h.chats.summary(chatId)), 'team', 'the room moved to Team activity');

  const own = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID });
  const lead = h.chats.lead(own.id)!;
  const kept = await h.run(lead, 'chat.update', { chat: own.id, remove: [HUMAN_ID, 'ag_ben'] });
  assert.match(kept.text, /The person stays in this chat: only a chat an agent started can lose them/);
  assert.deepEqual(h.active(own.id).sort(), [HUMAN_ID, 'ag_ava', 'ag_ben'].sort(), 'all or nothing');

  // A chat the runtime opened for the person (they are a plain 'member', an agent leads it).
  const inbox = h.chats.create({ title: 'From Office PC', agentIds: ['ag_ava'], humans: true, createdBy: SYSTEM_ID, lead: 'ag_ava' });
  assert.equal(h.chats.members(inbox.id).find((member) => member.memberId === HUMAN_ID)?.role, 'member');
  assert.equal(h.chats.lead(inbox.id), 'ag_ava');
  const stays = await h.run('ag_ava', 'chat.update', { chat: inbox.id, remove: [HUMAN_ID] });
  assert.equal(stays.failed, true);
  assert.match(stays.text, /The person stays in this chat/);
  assert.ok(h.active(inbox.id).includes(HUMAN_ID));
});

test('external members only by the lead; set_lead only by the current lead, with one line', async () => {
  const h = setup();
  const chatId = await h.room();
  const ext = 'ext:tg:1:Ann (Telegram)';
  h.chats.setMembers(chatId, { add: [ext] }, HUMAN_ID);

  assert.match((await h.run('ag_ben', 'chat.update', { chat: chatId, lead: 'ag_ben' })).text, /Only this chat's current lead/);
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, lead: 'ag_zed' })).text, /not an agent in this chat/);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, lead: 'ag_ben' })).failed, false);
  assert.equal(h.chats.lead(chatId), 'ag_ben');
  assert.deepEqual(h.lines(chatId, 'lead_changed').map((message) => message.body), ['Ben leads this chat now']);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, lead: 'ag_cal' })).failed, true, 'Ava no longer leads');

  // Ava is still the creator, but external members go only by the lead.
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, remove: [ext] })).text, /Only this chat's lead removes external members/);
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, remove: ['ag_cal'] })).failed, false, 'agents still by the creator');
  assert.equal((await h.run('ag_ben', 'chat.update', { chat: chatId, remove: [ext] })).failed, false);
  assert.equal(h.active(chatId).includes(ext), false);
});

test('one call hands the lead on and then takes the old lead out (lead runs before remove)', async () => {
  const h = setup();
  const chatId = await h.room();
  const done = await h.run('ag_ava', 'chat.update', { chat: chatId, lead: 'ag_ben', remove: ['ag_ava'] });
  assert.equal(done.failed, false, done.text);
  assert.equal(h.chats.lead(chatId), 'ag_ben');
  assert.equal(h.active(chatId).includes('ag_ava'), false);
});

test('B-078 D7: the person is never added to a room – the refusal names my 1:1 with them and chat.open; nothing changes, nobody is told', async () => {
  const h = setup();
  const chatId = await h.room({ hidden: true });
  const first = h.of('conversation.upserted').find((chat) => chat.id === chatId)!;
  assert.equal(first.settings.hiddenFromList, true, 'hidden from its first event on');

  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, add: ['ag_nobody'] })).text, /Nobody is called "ag_nobody"\. Who I can name: /, 'B-080: the names that exist');
  const refused = await h.run('ag_ava', 'chat.update', { chat: chatId, add: [HUMAN_ID] });
  assert.equal(refused.failed, true);
  assert.match(refused.text, /^Nothing was changed\. The person is not added to rooms: what they should know I tell them in my 1:1 with them/);
  assert.match(refused.text, /chat\.open/);
  const summary = h.chats.summary(chatId);
  assert.ok(!summary.members.some((member) => member.memberId === HUMAN_ID && !member.leftAt));
  assert.equal(summary.settings.hiddenFromList, true, 'the internal room stays internal');
  assert.equal(chatSection(summary), 'team');
  assert.deepEqual(h.lines(chatId, 'member_added'), []);
  assert.equal(h.notified.filter((item) => item.conversationId === chatId).length, 0, 'an internal room never pings the person');
});

test('rename: the lead or creator only, never over a name the person gave', async () => {
  const h = setup();
  const chatId = await h.room();
  assert.match((await h.run('ag_ben', 'chat.update', { chat: chatId, title: 'Mine' })).text, /Only this chat's lead or creator can rename it/);
  const renamed = await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Venue research' });
  assert.deepEqual(renamed.data, { ok: true, chatId, title: 'Venue research' });
  assert.equal(h.chats.get(chatId)?.settings.namedBy, 'ag_ava');
  assert.deepEqual(h.lines(chatId, 'renamed').map((message) => [message.body, message.authorId]), [['Renamed to Venue research', 'ag_ava']]);

  h.chats.update(chatId, { title: 'Offsite venues' }, HUMAN_ID);
  assert.equal(h.chats.get(chatId)?.settings.namedBy, HUMAN_ID);
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Again' })).text, /The person named this chat/);
  assert.equal(h.chats.get(chatId)?.title, 'Offsite venues');

  const named = h.chats.create({ title: 'Q4 plan', agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: named.id, title: 'Plan' })).failed, true, 'a title the person gave at creation');
  const unnamed = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: unnamed.id, title: 'Tax return' })).failed, false, 'a generated title may be renamed');

  assert.equal(personNamed({ titleNamed: true, createdBy: 'ag_ava', settings: {} }), false);
  assert.equal(personNamed({ titleNamed: true, createdBy: HUMAN_ID, settings: { namedBy: 'ag_ava' } }), false, 'the latest rename decides');
  (h.services as { security?: unknown }).security = { current: () => ({ mode: 'secure' }) };
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Again', asked: true })).text, /The person named this chat/, 'Secure mode: not even when asked');
  assert.equal(h.chats.get(chatId)?.title, 'Offsite venues');
});

test('rename in Trust AI mode (CEO 01.01.2027): any chat it is in, also one the person named – this company\'s own agent only, never a guest', async () => {
  const h = setup();
  (h.services as { security?: unknown }).security = { current: () => ({ mode: 'trust' }) };
  const chatId = await h.room();
  h.chats.update(chatId, { title: 'Offsite venues' }, HUMAN_ID);
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Again', asked: true }, { fromPc: 'Laptop' })).text, /The person named this chat; only they rename it/, 'a linked PC\'s call');
  const standIn = { ...h.org.get('ag_ava')!, name: 'Ava (Other Co)' }; // tools/guest.ts: another company's agent, its id named by that company
  assert.match((await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Again', asked: true }, { agent: standIn })).text, /only they rename it/, 'another company\'s agent');
  assert.equal(h.chats.get(chatId)?.title, 'Offsite venues');
  assert.equal((await h.run('ag_ava', 'chat.update', { chat: chatId, title: 'Venues 2027' })).failed, false);
  assert.equal(h.chats.get(chatId)?.title, 'Venues 2027');
  assert.equal((await h.run('ag_ben', 'chat.update', { chat: chatId, title: 'Venues', asked: true })).failed, false, 'neither lead nor creator; an asked from before is no error');
  assert.equal(h.chats.get(chatId)?.title, 'Venues');
});

test('Trust AI mode (CEO 01.01.2027): any agent in the chat takes another one out and hands the lead on – never from outside it, never a guest', async () => {
  const h = setup();
  const mode = (now: 'trust' | 'secure') => { (h.services as { security?: unknown }).security = { current: () => ({ mode: now }) }; };
  h.org.add(agent('ag_dan', 'Dan'));
  const chatId = await h.room({ with: ['ag_ben', 'ag_cal'] }); // Ava leads and started it; Cal is neither, and nobody's manager
  const cal = (args: Record<string, unknown>, extra: Partial<ToolContext> = {}) => h.run('ag_cal', 'chat.update', { chat: chatId, ...args }, extra);

  mode('secure');
  assert.match((await cal({ remove: ['ag_ben'] })).text, /Only this chat's lead or creator, or a manager of Ben/);
  assert.match((await cal({ lead: 'ag_ben' })).text, /Only this chat's current lead/);

  mode('trust');
  const standIn = { ...h.org.get('ag_cal')!, name: 'Cal (Other Co)' };
  for (const extra of [{ fromPc: 'Laptop' }, { agent: standIn }] as Array<Partial<ToolContext>>) {
    assert.match((await cal({ remove: ['ag_ben'] }, extra)).text, /Only this chat's lead or creator/);
    assert.match((await cal({ lead: 'ag_ben' }, extra)).text, /Only this chat's current lead/);
  }
  for (const args of [{ remove: ['ag_ben'] }, { lead: 'ag_ben' }, { lead: 'ag_dan' }]) {
    const outside = await h.run('ag_dan', 'chat.update', { chat: chatId, ...args }).then((out) => out.failed, () => true);
    assert.equal(outside, true, `Dan is not in this chat: ${JSON.stringify(args)}`);
  }
  assert.equal(h.chats.lead(chatId), 'ag_ava');
  assert.deepEqual(h.active(chatId).sort(), ['ag_ava', 'ag_ben', 'ag_cal'], 'nothing changed so far');

  assert.match((await cal({ lead: 'ag_ava' })).text, /^Ava leads this chat already/);
  assert.equal((await cal({ lead: 'ag_ben' })).failed, false);
  assert.equal(h.chats.lead(chatId), 'ag_ben');
  assert.equal((await cal({ remove: ['ag_ava'] })).failed, false, 'also the one who started it');
  assert.deepEqual(h.active(chatId).sort(), ['ag_ben', 'ag_cal']);
  assert.deepEqual([...h.lines(chatId, 'lead_changed'), ...h.lines(chatId, 'member_removed')].map((line) => [line.body, line.authorId]),
    [['Ben leads this chat now', 'ag_cal'], ['Removed Ava', 'ag_cal']], 'each with a line that names who did it');
  assert.equal((await cal({ lead: 'ag_cal' })).failed, false, 'also to itself');
  assert.equal(h.chats.lead(chatId), 'ag_cal');
});

test('open work keeps nobody in a chat (CEO 02.01.2027): the agent goes, its task stays its own, and only its own work brings it back', async () => {
  const h = setup();
  const s = h.services as RuntimeServices;
  const task = h.tasks.create({ title: 'Book the venue', assigneeKind: 'agent', assigneeId: 'ag_ben', createdBy: 'ag_ava' });
  const room = threadOf(s, task.id).id;
  const out = async () => assert.equal((await h.run('ag_ben', 'chat.update', { chat: room, lead: 'ag_ava' })).failed
    || (await h.run('ag_ava', 'chat.update', { chat: room, remove: ['ag_ben'] })).failed, false);

  await out();
  assert.deepEqual(h.active(room), ['ag_ava']);
  const now = h.tasks.get(task.id)!;
  assert.deepEqual([now.assigneeId, now.status], ['ag_ben', task.status], 'the task is still Ben\'s and as open as before');

  threadOf(s, task.id, HUMAN_ID); // the person opens it
  threadEvent(s, task.id, 'Due tomorrow');
  assert.ok(!h.active(room).includes('ag_ben'), 'nobody else brings Ben back');
  assert.equal(h.chats.lead(room), 'ag_ava');

  assert.equal(roomFor(s, task, 'ag_ben'), room, 'his next turn on the task');
  assert.ok(h.active(room).includes('ag_ben'));
  assert.equal(h.chats.lead(room), 'ag_ben');

  await out();
  const line = new ChatOutbox(s, { agentId: 'ag_ben', runId: 'run_ben' });
  line.segment(`<chat to="${room}">The venue is booked.</chat>`, true);
  await line.done();
  assert.deepEqual(line.notes, []);
  assert.equal(h.chats.messages(room).at(-1)?.body, 'The venue is booked.', 'or a line of his there');
});

test('app-owned chats keep their members, name and lead', async () => {
  const h = setup();
  // The old To-do chat as a pre-B-054 profile keeps it (an inert 'todo' system row; nothing creates one any more).
  const todo = h.chats.create({ title: 'To-do', agentIds: [], humans: true, createdBy: HUMAN_ID }).id;
  h.chats.update(todo, { settings: { hiddenFromList: true, system: 'todo' } }, HUMAN_ID);
  h.chats.setMembers(todo, { add: ['ag_ava'] }, HUMAN_ID);
  for (const args of [{ add: ['ag_ben'] }, { remove: [HUMAN_ID] }, { title: 'Mine' }, { lead: 'ag_ava' }, { archive: true }, { replyMode: 'all' }]) {
    const out = await h.run('ag_ava', 'chat.update', { chat: todo, ...args });
    assert.match(out.text, /belongs to the app/, JSON.stringify(args));
  }
  assert.deepEqual(h.active(todo).sort(), [HUMAN_ID, 'ag_ava'].sort());
});
