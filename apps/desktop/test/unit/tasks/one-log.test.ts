// One log per task (rebuild tasks P4, 30.11.2026; src/runtime/tasks/thread.ts roomOf, taskInRoom): a part has no room of its
// own – its event lines, its owner's <chat to="<part id>"> lines and the asks in them stand in its top task's room, each
// line carrying the part's id and naming the part; the part's owner joins that room, the top task's owner leads it; a line
// there wakes each agent on its own task in it; an ask in a part's line is a part of the task and its answer wakes the
// asker on its own part; a part's thread from before stays readable as its earlier lines – no line is moved.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { roomOf, taskInRoom, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { questSnapshot } from '../../../src/runtime/context/quest-text.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { agent, harness, tick } from '../chat/harness.ts';

function setup() {
  const h = harness();
  for (const [id, name] of [['ag_max', 'Max'], ['ag_ida', 'Ida'], ['ag_leo', 'Leo']]) h.org.add(agent(id, name));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const s = h.services as RuntimeServices;
  const job = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  const sign = h.tasks.create({ title: 'Sign the build', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_max', parentId: job.id });
  const members = (id: string) => h.chats.members(id).filter((member) => !member.leftAt).map((member) => member.memberId).sort();
  const lines = (id: string) => h.chats.messages(id, { limit: 200 });
  const clear = () => { h.db.run('DELETE FROM wakes'); h.notified.length = 0; };
  const say = async (agentId: string, text: string) => {
    const out = new ChatOutbox(s, { agentId, runId: `run_${agentId}` });
    out.segment(text, true);
    await out.done();
    return out;
  };
  return { ...h, s, job, sign, members, lines, clear, say };
}

test('a part\'s room is its top task\'s: its events stand there naming the part, its owner joins, the task\'s owner leads, no room of its own', async () => {
  const h = setup();
  assert.equal(roomOf(h.sign), h.job.id);
  assert.equal(roomOf(h.job), h.job.id);
  assert.equal(threadOf(h.s, h.sign.id).id, h.job.id, 'opening the part opens its task\'s room');
  assert.deepEqual(h.members(h.job.id), ['ag_ida', 'ag_max', HUMAN_ID]);
  assert.equal(h.chats.lead(h.job.id), 'ag_max', 'the task\'s owner leads – never a part\'s');
  const part = h.lines(h.job.id).find((line) => line.taskId === h.sign.id);
  assert.equal(part?.body, 'Part: Sign the build · Ida', 'the new part is one quiet line there');
  assert.equal(part?.silent, true);
  await h.tasks.give(h.sign.id, 'ag_leo', 'ag_ida');
  h.tasks.update(h.sign.id, { notes: 'Use the EV certificate.' }, 'ag_leo');
  const given = h.lines(h.job.id).filter((line) => line.taskId === h.sign.id).map((line) => line.body);
  assert.ok(given.includes('Sign the build · Ida → Leo'), 'a part\'s give line names the part');
  assert.ok(given.some((line) => /^Sign the build · Notes updated/.test(line)), 'so does its change line');
  assert.equal(h.chats.lead(h.job.id), 'ag_max', 'a give of a part leaves the lead alone');
  assert.ok(h.members(h.job.id).includes('ag_leo'), 'the new owner of the part is in the room');
  h.tasks.finish(h.sign.id, { status: 'done', summary: 'Signed.' }, 'ag_leo');
  assert.ok(h.lines(h.job.id).some((line) => line.taskId === h.sign.id && line.body === 'Sign the build · Done · Signed.'), 'a line that names the part keeps its words');
  assert.equal(h.chats.get(h.sign.id), undefined, 'the part has no room of its own');
});

test('<chat to="<part id>"> lands in the task\'s room and carries the part; a person\'s line there wakes the task\'s owner, a reply to the part\'s owner wakes it on its part', async () => {
  const h = setup();
  const out = await h.say('ag_ida', `<chat to="${h.sign.id}">The build server needs the certificate first.</chat>`);
  assert.deepEqual(out.notes, []);
  assert.deepEqual(out.posted, [h.job.id]);
  const said = h.lines(h.job.id).find((line) => line.kind === 'text')!;
  assert.equal(said.taskId, h.sign.id);
  assert.equal(said.authorId, 'ag_ida');
  assert.equal(h.chats.get(h.sign.id), undefined);
  h.clear();
  h.chats.send({ conversationId: h.job.id, authorId: HUMAN_ID, body: 'Where do we stand?' });
  await tick();
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.task_id]), [['ag_max', h.job.id]], 'an unaddressed line: the task\'s owner, on the task');
  h.clear();
  h.chats.send({ conversationId: h.job.id, authorId: HUMAN_ID, body: 'Take the EV one.', replyTo: said.id });
  await tick();
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.task_id]), [['ag_ida', h.sign.id]], 'the part\'s owner, on her part – never on Max\'s task');
  h.clear();
  h.chats.send({ conversationId: h.job.id, authorId: HUMAN_ID, body: '@Ida is it signed?' });
  await tick();
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.task_id]), [['ag_ida', h.sign.id]]);
  assert.equal(taskInRoom(h.s, h.job.id, 'ag_max'), h.job.id);
  assert.equal(taskInRoom(h.s, h.job.id, 'ag_leo'), h.job.id, 'an agent with nothing of its own there: the room\'s task');
  assert.equal(taskInRoom(h.s, 'task_zz9zz9zz', 'ag_ida'), undefined);
});

test('an ask in a part\'s line is a part of the task, in its room; the answer stands there and wakes the asker on its own part', async () => {
  const h = setup();
  const block = JSON.stringify({ type: 'choice', important: true, question: 'Which certificate?', options: ['OV', 'EV'], why: 'The Windows build is signed with it tonight.' });
  await h.say('ag_ida', `<chat to="${h.sign.id}">One question:\n\`\`\`ui\n${block}\n\`\`\`</chat>`);
  const ask = h.tasks.list({ assigneeKind: 'human', includeSteps: true }).find((task) => task.title === 'Which certificate?');
  assert.ok(ask, 'the ask became the person\'s to-do');
  assert.equal(ask.parentId, h.job.id, 'a part of the task');
  assert.equal(ask.conversationId, h.job.id, 'pointing to its line in the task\'s room');
  assert.ok(!h.lines(h.job.id).some((line) => line.taskId === ask.id && /^Part:/.test(line.body)), 'its line stands there already: no second line');
  h.clear();
  h.tasks.answer({ taskId: ask.id, answer: { choice: 'EV' }, by: HUMAN_ID });
  const answer = h.lines(h.job.id).find((line) => line.kind === 'answer');
  assert.equal(answer?.body, 'EV', 'the person\'s line in the room');
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_ida').map((row) => [row.reason, row.conversation_id, row.task_id]), [['message', h.job.id, h.sign.id]], 'Ida hears it on her part');
});

test('tasks.add {ask} from a part\'s turn: its answer wakes the asker on its own part, not on the task\'s owner\'s work', async () => {
  const h = setup();
  const ctx: ToolContext = {
    agent: h.org.get('ag_ida')!, runId: 'run_ida', mode: 'general', taskId: h.sign.id, conversationId: h.job.id,
    services: h.s, signal: new AbortController().signal, status: () => {},
  };
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title: 'Which build server?', for: 'person', notes: 'I deploy the signed build there tonight; the old server is gone.', ask: { type: 'form', fields: [{ name: 'host', label: 'Server' }] } } as never, ctx);
  const added = JSON.parse(String((out.content[0] as { text?: string }).text)) as { taskId: string };
  const question = h.tasks.get(added.taskId)!;
  assert.equal(question.parentId, h.job.id);
  const room = threadOf(h.s, question.id, HUMAN_ID).id;
  assert.equal(room, question.id);
  assert.ok(h.lines(room).some(line => line.id === question.messageId));
  h.chats.send({ conversationId: h.job.id, authorId: 'ag_max', body: 'Unrelated update' });
  assert.ok(!h.lines(room).some(line => line.body === 'Unrelated update'));
  h.chats.send({ conversationId: room, authorId: HUMAN_ID, body: 'Which region?' });
  assert.ok(h.lines(room).some(line => line.body === 'Which region?'));
  assert.ok(!h.lines(h.job.id).some(line => line.body === 'Which region?'));
  h.clear();
  h.tasks.answer({ taskId: added.taskId, answer: { values: { host: 'build-02' } }, by: HUMAN_ID });
  assert.ok(h.lines(room).some(line => line.meta.answer?.taskId === question.id));
  assert.deepEqual(h.wakeRows().filter((row) => row.agent_id === 'ag_ida').map((row) => [row.reason, row.task_id]), [['message', h.sign.id]], 'A3 rule 1: the answer is the person\'s line in the room');
});

test('a part\'s thread from before one log stays as its earlier lines: nothing is moved, new lines go to the task\'s room, the agents read both', async () => {
  const h = setup();
  // a thread an older build made for the part: the conversation with the part's id, with a line of Ida's
  h.chats.create({ id: h.sign.id, title: '', agentIds: ['ag_ida', 'ag_max'], createdBy: 'ag_max', settings: { history: 'full' } });
  const old = h.chats.send({ conversationId: h.sign.id, authorId: 'ag_ida', body: 'Started on the signing script.' });
  await h.say('ag_ida', `<chat to="${h.sign.id}">Script is done.</chat>`);
  assert.deepEqual(h.lines(h.sign.id).map((line) => [line.id, line.seq, line.body]), [[old.id, old.seq, 'Started on the signing script.']], 'the old line stays where it was, with its seq; nothing new comes there');
  assert.ok(h.lines(h.job.id).some((line) => line.body === 'Script is done.' && line.taskId === h.sign.id), 'the new line is in the task\'s room');
  const seen = questSnapshot(h.s, h.tasks.get(h.job.id)!, 'ag_max', 'UTC').join('\n');
  assert.match(seen, new RegExp(`Ida on "Sign the build" \\(${h.sign.id}\\): Script is done\\.`), 'the room\'s line names its part');
  assert.match(seen, /Started on the signing script\./, 'the earlier line is read too');
  const listed = await taskTools.find((tool) => tool.name === 'tasks.list')!.run({ id: h.sign.id } as never, {
    agent: h.org.get('ag_max')!, runId: 'run_max', mode: 'general', services: h.s, signal: new AbortController().signal, status: () => {},
  } as ToolContext);
  const text = String((listed.content[0] as { text?: string }).text);
  assert.match(text, new RegExp(`Thread of its quest ${h.job.id} \\(a line to ${h.sign.id} lands there\\):`));
  assert.match(text, /Earlier lines \(its own thread before one log\):[\s\S]*Started on the signing script\./);
});
