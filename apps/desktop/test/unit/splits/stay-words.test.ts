// Piece C: how a part comes to stay with a task or chat, and what the agent's other turns can still say there: agents.split_tell
// `stay` from the part itself and from its origin, `stay: ""`, a place that is taken or not mine, and chat.send and the voice
// message, which the main part holds back where a part of it stays.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteSeen } from '../../../src/runtime/agents/pre-send.ts';
import { stayWorld } from './stay-world.ts';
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
