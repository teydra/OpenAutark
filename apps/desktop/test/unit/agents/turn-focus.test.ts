// B-080: what a turn is asked (TurnPlan.focus, for recall and a failed turn's report) is – the person's newest line (their card of my task reads as the task), else the task – never colleagues'
// reports, paths and addresses in the chat.
// Owns: these assertions only. Never: real engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './fixture.ts';
import { agent } from '../chat/harness.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';

function rig() {
  const h = setup();
  h.org.add(agent('ag_lena', 'Lena'));
  h.chats.setMembers(h.chat.id, { add: ['ag_lena'] }, 'human');
  Object.assign(h.services, { modes: { get: () => GENERAL_MODE } });
  h.chats.send({ conversationId: h.chat.id, authorId: 'ag_lena', body: 'Originalvideo ist fertig, Mails an podcast@example.com gehen raus, der LinkedIn-Post steht.' });
  const focus = async (patch: Parameters<typeof h.request>[0] = {}) => (await planTurn(h.services, h.request(patch)))!.focus;
  return { ...h, focus };
}

test('a colleague\'s report alone: no focus', async () => {
  assert.equal(await rig().focus(), undefined);
});

test('more lines than the window: the newest is the focus and its image asks for vision, until it is read', async () => {
  const h = rig();
  const image = [{ fileId: 'file_1', mime: 'image/png', name: 'test.png', path: 'image.png', size: 1 }];
  const say = (body: string, attachments?: typeof image) => h.chats.send({ conversationId: h.chat.id, authorId: 'human', body, attachments });
  for (let line = 1; line <= 70; line++) say(`news ${line}`);
  const seen = say('news 71', image);
  const plan = async () => { const { focus, needsVision } = (await planTurn(h.services, h.request({ reason: 'message' })))!; return { focus, needsVision }; };
  assert.deepEqual(await plan(), { focus: 'news 71', needsVision: true });
  h.chats.markRead(h.chat.id, h.tom.id, seen.seq);
  say('news 72');
  assert.deepEqual(await plan(), { focus: 'news 72', needsVision: false });
});

test('2.1.34: an image in a person\'s line before the window asks for vision too – the turn gets that line', async () => {
  const h = rig();
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Look at this', attachments: [{ fileId: 'file_1', mime: 'image/png', name: 'test.png', size: 1 }] });
  for (let line = 1; line <= 65; line++) h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: `news ${line}` });
  assert.equal((await planTurn(h.services, h.request({ reason: 'message' })))!.needsVision, true);
});

test('my task is the focus; the person\'s newest line wins over it', async () => {
  const h = rig();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Postfach-Abgleich der Antworten', notes: 'Wer hat schon auf die Mail geantwortet?', assigneeId: h.tom.id, createdBy: 'human' });
  assert.equal(await h.focus({ taskId: task.id, reason: 'task', notes: [{ text: 'Video-Schnitt läuft nebenher', at: 0 }] }),
    'Postfach-Abgleich der Antworten\nWer hat schon auf die Mail geantwortet?', 'the task, not the wake note or the colleague');
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Schneide das Video' });
  assert.equal(await h.focus({ taskId: task.id, reason: 'message' }), 'Schneide das Video');
});
