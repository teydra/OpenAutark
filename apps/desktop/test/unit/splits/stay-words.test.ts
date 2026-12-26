// Piece C: how a part comes to stay with a task or chat, and what the agent's other turns can still say there: agents.split_tell
// `stay` from the part itself and from its origin, `stay: ""`, a place that is taken or not mine, and chat.send and the voice
// message, which the main part holds back where a part of it stays.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceMessage } from '../../../src/runtime/tools/builtin/voice-message.ts';
import { noteSeen } from '../../../src/runtime/agents/pre-send.ts';
import { AVA, stayWorld } from './stay-world.ts';
import { wordsRig } from './stay-words-rig.ts';

const one = [{ title: 'Backups', brief: 'Look after the backups.' }];
const two = [...one, { title: 'Release', brief: 'Check the release.' }];

test('a part stays with a task it names: that task\'s room, and the answer says what follows for it', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const id = w.row(w.split(one)).id;
  const out = await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  assert.equal(out.failed, false, out.text);
  const stay = w.stay(id)!;
  assert.deepEqual([stay.conversationId, stay.taskId, stay.agentId], [w.task, w.task, 'ag_ava']);
  assert.equal(out.data.stays, `I stay with “Backups” (${w.task}) from now on: new lines there come to me, and my answer goes out with chat.send. When a turn is over I rest until something new comes.`);
  assert.deepEqual(r.told, [], 'its origin reads it in its own prompt and is not woken for it');
  assert.deepEqual(w.wakeNotes('split'), []);
});

test('a to-do of a quest means the quest\'s room and this to-do, and a chat id means that chat, without a task', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const todo = w.s.tasks.create({ title: 'Daily check', parentId: w.task, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' }).id;
  const groupId = w.split(two);
  const [a, b] = [w.row(groupId, 1).id, w.row(groupId, 2).id];
  assert.equal((await r.tell({ to: 'origin', stay: todo }, { split: r.turnOf(a) })).failed, false);
  assert.deepEqual([w.stay(a)!.conversationId, w.stay(a)!.taskId], [w.task, todo]);
  assert.equal((await r.tell({ to: 'origin', stay: w.home }, { split: r.turnOf(b) })).failed, false);
  assert.deepEqual([w.stay(b)!.conversationId, w.stay(b)!.taskId], [w.home, undefined]);
});

test('its origin places a part by its number, also one that has not started: it costs that part no turn', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split([one[0]!, { ...two[1]!, after: [1] }]);
  const later = w.row(groupId, 2);
  assert.equal(later.status, 'pending');
  const out = await r.tell({ to: 2, group: groupId, stay: w.task });
  assert.equal(out.failed, false, out.text);
  assert.deepEqual(out.data.told, [{ idx: 2, stays: `“Backups” (${w.task})` }]);
  assert.equal(w.stay(later.id)!.conversationId, w.task);
  assert.equal(w.starts(later.id), 0);
  assert.deepEqual(r.told, []);
});

test('a running part that its origin places, or lets go, hears of it at its next step', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  const placed = await r.tell({ to: 1, group: groupId, stay: w.task, text: 'The person writes there daily.' });
  assert.equal(placed.failed, false, placed.text);
  assert.equal(r.told.length, 1);
  assert.match(r.told[0]!.text, /I stay with “Backups” \(.+\) from now on: new lines there come to me/);
  assert.match(r.told[0]!.text, /The person writes there daily\./);
  const freed = await r.tell({ to: 1, group: groupId, stay: '' });
  assert.deepEqual([freed.data.told[0].stays, w.stay(id)], ['nowhere now', undefined]);
  assert.match(r.told[1]!.text, /I stay nowhere now: new lines there go to my origin\./);
  assert.equal(w.row(groupId).status, 'running', 'it lives on without its place');
});

test('a part lets go of its place itself and works on', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  const out = await r.tell({ to: 'origin', stay: '' }, { split: r.turnOf(id) });
  assert.equal(out.failed, false, out.text);
  assert.deepEqual([w.stay(id), w.row(groupId).status], [undefined, 'running']);
  assert.equal(out.data.stays, 'I stay nowhere now: new lines there go to my origin.');
});

test('a place another part holds is answered with who stays there and what to do', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(two);
  const [a, b] = [w.row(groupId, 1).id, w.row(groupId, 2).id];
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(a) });
  const out = await r.tell({ to: 'origin', stay: w.task, text: 'I stay in Backups now.' }, { split: r.turnOf(b) });
  assert.equal(out.failed, true);
  assert.equal(out.text, `My part #1 “Backups” (group ${groupId}) stays there already. What it should know I tell it: agents.split_tell {to: 1, group: "${groupId}", text}. Its place gets free with stay: "" from its origin or itself.`);
  assert.deepEqual([w.stay(a)?.conversationId, w.stay(b)], [w.task, undefined]);
  assert.deepEqual(w.wakeNotes('split'), [], 'a note that says so stays unsaid as well');
  const fromMain = await r.tell({ to: 2, group: groupId, stay: w.task });
  assert.equal(fromMain.failed, true);
  assert.match(fromMain.text, /^My part #1 “Backups”/);
});

test('a place that is not mine, and calls that contradict themselves, are refused with what works', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(two);
  const [a, b] = [w.row(groupId, 1).id, w.row(groupId, 2).id];
  const foreign = w.s.chats.create({ agentIds: ['ag_ben'], createdBy: 'human', title: 'Ben' }).id;
  const say = async (args: Record<string, unknown>, split?: string) => { const out = await r.tell(args, split ? { split: r.turnOf(split) } : undefined); assert.equal(out.failed, true, out.text); return out.text; };
  assert.equal(await say({ to: 'origin', stay: foreign }, a), `I am no member of a chat ${foreign} (chat.list shows mine).`);
  assert.equal(await say({ to: 2, stay: w.task }, a), 'Only its origin places a part. I stay myself with to: "origin".');
  assert.equal(await say({ to: 'all', group: groupId, stay: w.task }), 'One part stays in a place: to is its number.');
  assert.equal(await say({ to: 1, group: groupId, stay: w.task, end: 'quiet' }), 'end calls the part back, stay keeps it: one of them.');
  assert.equal(await say({ to: 1, group: groupId, stay: w.task, stop: true }), 'stop ends the part, stay keeps it: one of them.');
  assert.equal(await say({ to: 'origin', stay: w.task, end: 'wake', text: 'Done.' }, a), 'end ends me, and a part that stays lives on: one of them.');
  assert.deepEqual([w.stay(a), w.stay(b)], [undefined, undefined]);
});

test('a staying part outlives the chat it was split in: its note to its origin wakes no turn in the deleted chat', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  w.s.chats.remove(w.home);
  const out = await r.tell({ to: 'origin', text: 'Which nights count?' }, { split: r.turnOf(id) });
  assert.equal(out.failed, false, out.text);
  const noted = w.wakeNotes('child').filter((wake) => wake.note?.includes('Which nights count?'));
  assert.deepEqual(noted.map((wake) => wake.conversation_id), [null], 'the origin still hears it, in no chat');
});

test('while its origin\'s task is paused, a staying part hears that its note wakes nobody', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const id = w.row(w.split(one, { taskId: w.task })).id;
  await r.tell({ to: 'origin', stay: w.home }, { split: r.turnOf(id) });
  const noted = () => w.wakeNotes('child').filter((wake) => wake.note?.includes('Who asks for 17 times 3?')).length;
  w.s.tasks.pause(w.task, 'human');
  const paused = await r.tell({ to: 'origin', text: 'Who asks for 17 times 3?' }, { split: r.turnOf(id) });
  assert.match(paused.text, /this wakes nobody: what someone waits for I answer myself/);
  assert.equal(noted(), 0, 'a wake on a paused task would be dropped unread');

  // A running main turn was to read it and ended without: it wakes the origin then, without the paused task.
  const { activity, tell } = w.s.dispatcher;
  let left: (() => void) | undefined;
  Object.assign(w.s.dispatcher, {
    activity: () => [{ agentId: AVA, runId: 'run_origin', note: '', startedAt: 0 }],
    tell: async (_agentId: string, _runId: string, _note: string, onLost?: () => void) => { left = onLost; return 'refused'; },
  });
  const offered = await r.tell({ to: 'origin', text: 'Which roses count?' }, { split: r.turnOf(id) });
  assert.match(offered.text, /my origin reads it at its next step/);
  Object.assign(w.s.dispatcher, { activity, tell });
  left?.();
  assert.deepEqual(w.wakeNotes('child').filter((wake) => wake.note?.includes('Which roses count?')).map((wake) => wake.task_id), [null]);

  w.s.tasks.resume(w.task, 'human');
  const open = await r.tell({ to: 'origin', text: 'Who asks for 17 times 3?' }, { split: r.turnOf(id) });
  assert.match(open.text, /it wakes my origin/);
  assert.equal(noted(), 1);
});

test('a resting part is called back like one at work', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  w.lanes.end(id, 'done', { answer: 'I set them up.' });
  assert.equal(w.row(groupId).status, 'queued');
  const out = await r.tell({ to: 1, group: groupId, end: 'quiet' });
  assert.equal(out.failed, false, out.text);
  assert.equal(out.data.told[0].error, undefined, out.text);
});

test('chat.send of the main part into the task its part stays in is held and says who stays there; force goes through', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  const held = await r.send({ to: w.task, text: 'I look into it.' });
  assert.equal(held.failed, false, held.text);
  assert.deepEqual(held.data, {
    ok: false, held: true, heldIn: [{ chatId: w.task, staysThere: `my part #1 “Backups” (group ${groupId})` }],
    next: 'That part answers there. What it should know I tell it (agents.split_tell {to, group, text}); with force: true my line goes out all the same.',
  });
  assert.deepEqual(r.lines(w.task), []);
  const forced = await r.send({ to: w.task, text: 'The new disk is in.', force: true });
  assert.equal(forced.data.ok, true, forced.text);
  assert.deepEqual(r.lines(w.task), ['The new disk is in.']);
});

test('the part that stays is never held by its own place, and other chats take the main part\'s line as ever', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const id = w.row(w.split(one)).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  const own = await r.send({ to: w.task, text: 'The backup ran at 3.' }, { split: r.turnOf(id) });
  assert.equal(own.data.ok, true, own.text);
  const other = await r.send({ to: w.home, text: 'All set.' });
  assert.equal(other.data.ok, true, other.text);
});

test('one line to several chats: the held one is named, the others get it', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const id = w.row(w.split(one)).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  const out = await r.send({ to: [w.task, w.home], text: 'The office is closed tomorrow.' });
  assert.deepEqual([out.data.heldIn.map((entry: { chatId: string }) => entry.chatId), out.data.sent.map((entry: { chatId: string }) => entry.chatId)], [[w.task], [w.home]]);
});

test('in a chat with a person the staying part is measured by what it read there itself, not by the main part\'s mark', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const id = w.row(w.split(one)).id;
  const first = w.says('How are the backups?', w.home);
  w.splits.stayWith(id, { conversationId: w.home, read: first.seq });
  w.says('And the disk?', w.home);
  w.s.chats.markRead?.(w.home, 'ag_ava', 99);
  const split = r.turnOf(id);
  const held = await r.send({ to: w.home, text: 'They ran.' }, { split });
  assert.equal(held.data.held, true, held.text);
  assert.match(held.data.heldIn[0].newLines, /And the disk\?/);
  assert.doesNotMatch(held.data.heldIn[0].newLines, /How are the backups\?/);
  assert.equal(held.data.next, 'Read them; send again with force: true if your line still adds something.');
  const done = noteSeen('run_part', (chat) => (chat === w.home ? 99 : undefined));
  try { assert.equal((await r.send({ to: w.home, text: 'They ran, and the disk is fine.' }, { split })).data.ok, true); } finally { done(); }
});

test('a voice message of the main part is held there as a written line is', async () => {
  const w = stayWorld();
  const r = wordsRig(w);
  const groupId = w.split(one);
  const id = w.row(groupId).id;
  await r.tell({ to: 'origin', stay: w.task }, { split: r.turnOf(id) });
  const held = voiceMessage({ text: 'I look into it.', to: w.task }, r.ctxOf({ conversationId: w.home }));
  assert.ok(held && 'content' in held);
  const data = JSON.parse((held.content[0] as { text: string }).text);
  assert.deepEqual([data.ok, data.held, data.heldIn[0].staysThere], [false, true, `my part #1 “Backups” (group ${groupId})`]);
  assert.ok('post' in voiceMessage({ text: 'I look into it.', to: w.task, force: true }, r.ctxOf({ conversationId: w.home }))!);
  assert.ok('post' in voiceMessage({ text: 'It ran.', to: w.task }, r.ctxOf({ split: r.turnOf(id) }))!);
});
