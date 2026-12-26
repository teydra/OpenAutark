// Piece B. The lines of a held chat with nothing played: the app's own split service on the real dispatcher, turns, wakes and
// tasks (stay-mail-rig.ts `real`). What stay-mail.test.ts proves way by way, here as one course from the split to the end.
// Owns: these assertions only. Never: an engine, a network or the windows (they need the app).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { stayOf } from '../../../src/runtime/splits/stays.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import type { Effort } from '../../../src/shared/model/providers.ts';
import type { Brain } from '../integration/world.ts';
import { beats, held, mail, TITLE, TOM, type MailWorld } from './stay-mail-rig.ts';

const done: Brain = async () => ({ text: 'Done.' });

function world(t: TestContext, last?: MailWorld): MailWorld {
  const w = mail(done, { real: true, ...(last ? { last } : {}) });
  t.after(() => { w.crash(); if (!last) w.db.close(); });
  return w;
}

const lanes = (w: MailWorld, words: string) => w.got(words).map(({ lane, how }) => `${lane} ${how}`);
const readMark = (w: MailWorld, chat: string) => w.chats.members(chat).find((one) => one.memberId === TOM)!.readSeq;

/** The person asks here, the main part splits a part that stays with this chat, and the first turns of both are over. */
async function begun(w: MailWorld, chat: string, taskId?: string, { model, ...asked }: { model?: string; effort?: Effort; temperature?: number } = {}): Promise<string> {
  let part = '';
  w.state.brain = async (turn) => {
    if (turn.reason === 'split' || part) return { text: 'Done.' };
    const { splits } = turn.services;
    const group = splits!.create(
      { agentId: TOM, runId: turn.runId, conversationId: chat, ...(taskId ? { taskId } : {}), thread: MAIN_THREAD, modeKey: 'general', cwd: 'workspace' },
      { goal: 'Reports for ten days', parts: [{ title: TITLE, brief: 'Write the report each day and answer here.', ...asked }] });
    part = group.splits[0]!.id;
    if (model) w.db.run('UPDATE splits SET model = ? WHERE id = ?', [model, part]); // finding a model by its name: validate-model.test.ts
    splits!.stayWith!(part, { conversationId: chat, ...(taskId ? { taskId } : {}), read: readMark(w, chat) });
    return { text: 'A part of me stays here.' };
  };
  w.says(chat, 'Ten days of reports, please.');
  await w.settle();
  assert.ok(part, 'the main part split');
  assert.equal(stayOf(w.db, part)?.rests, true, 'its first turn is over and it stays');
  w.state.brain = done;
  w.turns.length = 0;
  return part;
}

test('the real split service: from the split to the end of the stay every line has one answer, the part\'s while it stays', async (t) => {
  const w = world(t);
  const chat = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  const other = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Garden' }).id;
  const part = await begun(w, chat);

  const line = w.says(chat, 'How is the report?');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.turns.length, 1);
  assert.equal(stayOf(w.db, part)?.seen, line.seq);
  assert.ok(readMark(w, chat) >= line.seq);

  const work = held();
  w.state.brain = work.brain;
  w.says(other, 'Something long, please.');
  await work.on('main');
  w.says(chat, 'Add the weekend.');
  await work.on('part');
  w.says(chat, 'And Monday.');
  await beats();
  assert.deepEqual(lanes(w, 'Add the weekend.'), ['part input'], 'while the main part works elsewhere');
  assert.deepEqual(lanes(w, 'And Monday.'), ['part steer']);
  await work.letGo('part');
  await work.letGo('main');
  await w.settle();
  assert.equal(w.answers('main'), 1);
  assert.equal(w.answers('part'), 2);
  assert.equal(stayOf(w.db, part)?.rests, true);

  w.state.brain = done;
  w.turns.length = 0;
  w.services.splits!.stayWith!(part);
  await w.settle();
  assert.equal(stayOf(w.db, part), undefined);
  assert.equal(w.answers('part'), 1, 'one last turn');
  assert.deepEqual(w.turns.filter((turn) => turn.reason !== 'split' && /How is the report|Add the weekend|And Monday/.test(turn.input)), [], 'what it answered does not come back');
  w.says(chat, 'Who is there?');
  await w.settle();
  assert.deepEqual(lanes(w, 'Who is there?'), ['main input']);
});

test('the real split service: the app dies while the part works on a line; after the start the part has it again, and nobody else', async (t) => {
  const first = world(t);
  const chat = first.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  const part = await begun(first, chat);
  first.state.brain = async () => ({ hang: true });
  const line = first.says(chat, 'How is the report?');
  await beats();
  assert.deepEqual(lanes(first, 'How is the report?'), ['part input']);
  first.crash();
  const w = world(t, first);
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('main'), 0);
  assert.equal(stayOf(w.db, part)?.seen, line.seq);
  assert.equal(stayOf(w.db, part)?.rests, true);
});

test('the real split service: in a paused task the part is silent; with the work it answers there', async (t) => {
  const w = world(t);
  const task = w.tasks.create({ title: 'Ten days of reports', assigneeKind: 'agent', assigneeId: TOM, createdBy: 'human' });
  await w.settle();
  const chat = threadOf(w.services, task.id, TOM).id;
  const part = await begun(w, chat, task.id);
  w.tasks.pause(task.id, 'human');
  await w.settle(40);
  assert.equal(w.turns.length, 0);
  assert.ok(stayOf(w.db, part), 'a pause does not end the stay');
  w.tasks.resume(task.id, 'human');
  w.says(chat, 'How is the report?');
  await w.settle();
  assert.deepEqual(lanes(w, 'How is the report?'), ['part input']);
  assert.equal(w.answers('part'), 1);
});

test('the real split service: a part on a model of its own says so in its chat only when that model changes', async (t) => {
  const w = world(t);
  const own = w.services.router.route.bind(w.services.router);
  let part = 'fake:small';
  w.services.router.route = async (request) => {
    const route = await own(request);
    return request.model ? { ...route, modelId: part, effort: request.effort ?? 'low', effortBy: 'request', by: 'pin', reason: 'asked for · effort asked for' } : route;
  };
  const chat = w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  const switches = () => w.chats.messages(chat, { limit: 200 }).filter((line) => line.meta.status?.type === 'model_switched').map((line) => line.body);

  w.says(chat, 'Good morning.');
  await w.settle();
  await begun(w, chat, undefined, { model: 'fake:small', effort: 'low', temperature: 0.4 });
  assert.deepEqual(switches(), [], 'it began on the model it was given: nothing switched');
  for (const line of ['How is the report?', 'And the weekend?']) {
    w.says(chat, line);
    await w.settle();
    assert.deepEqual(lanes(w, line), ['part input']);
  }
  assert.deepEqual(w.runs.listBySplit!([w.services.splits!.list({ agentId: TOM })[0]!.splits[0]!.id]).map((run) => run.model), ['fake:small', 'fake:small', 'fake:small']);
  assert.deepEqual(switches(), [], 'nor before its answers');

  part = 'fake:other';
  w.says(chat, 'And Monday?');
  await w.settle();
  w.says(chat, 'And Tuesday?');
  await w.settle();
  assert.equal(switches().length, 1, `another model than its last turn, said once: ${switches().join(' | ')}`);
  assert.match(switches()[0]!, /other/);
});
