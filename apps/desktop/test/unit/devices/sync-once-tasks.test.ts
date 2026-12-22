// The app's own once-only tasks after a move (22.12.2026, the phone as a PC: an agent that moved to another linked PC got its
// face task a second time there). The task travels, its key (tasks.client_id) stays on the PC that made it – so the PC the
// agent moved to has to know the task by what does travel: who it is for and why it exists (its origin). A PC that made the
// second one before it knew that closes it at its next start (tasks/once.ts).
// Owns: these assertions only, on the rig's devices. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { FACE_TASK_TITLE, faceTaskKey, giveOwnFaceTask, giveTeamFaceTasks } from '../../../src/runtime/org/own-face.ts';
import { givePictureTask, PICTURE_TASK_KEY } from '../../../src/runtime/org/picture-task.ts';
import { endSecondOnes } from '../../../src/runtime/tasks/once.ts';
import { FEED_ORIGIN } from '../../../src/runtime/texts/tasks.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { ORIGINS, type Origin } from '../../../src/shared/model/origin.ts';
import { isFinished } from '../../../src/shared/model/tasks.ts';
import { RESOURCES } from '../store/helpers.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

const MARA = 'ag_mara';

/** A PC with the real org, whose company had its first answer; Mara, its Manager, runs on `home`. */
function pcOf(net: Net, id: string, home: string) {
  const pc = makePc(net, id);
  pc.h.services.org = new Org({ db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  (pc.h.services as unknown as { settings: unknown }).settings = { get: () => ({ profile: { name: 'Alex', company: 'Acme GmbH' } }) };
  new KvRepo(pc.h.db).set('onboarding', 'first-answer', { at: pc.h.clock.now() }, pc.h.clock.now());
  new AgentRepo(pc.h.db).save(agent(MARA, 'Mara', { template: 'manager', ...(home === id ? {} : { deviceId: home }) }));
  /** Mara's row here names the PC she runs on (both PCs hold it after a move; none = this one). */
  const runsOn = (on: string) => new AgentRepo(pc.h.db).save(agent(MARA, 'Mara', { template: 'manager', ...(on === id ? {} : { deviceId: on }) }));
  const faces = () => pc.h.db.all<{ id: string; client_id: string | null; status: string }>('SELECT id, client_id, status FROM tasks WHERE source_label = ? ORDER BY created_at, id', [ORIGINS.faceAndVoice.label]);
  return Object.assign(pc, { runsOn, faces, open: () => giveTeamFaceTasks(pc.h.services) });
}

/** Two linked PCs; Mara, who lives on A, has her face task, and B has its copy. */
async function twoPcs() {
  const net = new Net();
  const a = pcOf(net, 'dev_a', 'dev_a');
  const b = pcOf(net, 'dev_b', 'dev_a');
  link(a, b);
  await settle();
  assert.equal(a.open(), 1);
  await settle();
  const [task] = a.faces();
  assert.deepEqual(b.faces().map((row) => [row.id, row.client_id]), [[task.id, null]], 'B has the task, without its key');
  assert.equal(b.open(), 0, 'she lives on A: B makes none');
  const move = () => { a.runsOn('dev_b'); b.runsOn('dev_b'); };
  /** A task ends on `pc` – she finished it, or the person dropped it –, a minute later (the newer state of a row is the one that counts on both), and both know it. */
  const ends = async (pc: typeof a, id: string, status: 'done' | 'dropped') => {
    for (const each of [a, b]) each.h.clock.advance(60_000);
    pc.h.tasks.finish(id, { status, summary: 'Ended.' }, status === 'dropped' ? HUMAN_ID : MARA);
    await settle();
    for (const each of [a, b]) assert.equal(each.h.tasks.get(id)?.status, status, `${each.id} knows how it ended`);
  };
  /** What the PC she moved to did before the fix: it makes the task once more, under the key it does not know. */
  const makes = async (origin: Origin, title: string, createdBy: string, clientId: string) => {
    for (const each of [a, b]) each.h.clock.advance(60_000);
    const { id } = b.h.tasks.create({ title, assigneeKind: 'agent', assigneeId: MARA, createdBy, origin, at: b.h.clock.now() + 300_000 }, { clientId });
    await settle();
    return id;
  };
  const second = () => makes(ORIGINS.faceAndVoice, FACE_TASK_TITLE, MARA, faceTaskKey(MARA));
  /** B starts: what main.ts does with these tasks. How many it closed. */
  const starts = async () => {
    for (const each of [a, b]) each.h.clock.advance(60_000);
    const ended = endSecondOnes(b.h.services);
    b.open();
    await settle();
    return ended;
  };
  /** The unfinished tasks of one origin, the same on both PCs. */
  const left = (origin: Origin = ORIGINS.faceAndVoice) => {
    const [onA, onB] = [a, b].map((pc) => pc.h.tasks.list({ includeSteps: true }).filter((one) => one.origin?.label === origin.label && !isFinished(one.status)).map((one) => one.id).sort());
    assert.deepEqual(onA, onB, 'both PCs say the same');
    return onB;
  };
  return { a, b, task, move, ends, makes, second, starts, left };
}

test('an agent that moved to another PC keeps its one face task: the PC it moved to makes no second one, however often it starts', async () => {
  const { a, b, task, move } = await twoPcs();
  move();
  b.open();
  b.open();
  await settle();
  assert.deepEqual(b.faces().map((row) => row.id), [task.id], 'one on B');
  assert.deepEqual(a.faces().map((row) => row.id), [task.id], 'one on A');
  assert.equal(giveOwnFaceTask(b.h.services, b.h.services.org.require(MARA)), task.id, 'B answers with the one it has');
});

test('a face task the person dropped stays dropped after a move', async () => {
  const { a, b, task, move, ends } = await twoPcs();
  await ends(a, task.id, 'dropped');
  move();
  b.open();
  assert.deepEqual(b.faces().map((row) => [row.id, row.status]), [[task.id, 'dropped']]);
});

test('done, and the face lost after the move: one more task, once – wherever the agent lives next', async () => {
  const { a, b, task, move, ends } = await twoPcs();
  await ends(a, task.id, 'done');
  move();
  b.open();
  b.open();
  await settle();
  const again = b.faces().filter((row) => row.id !== task.id);
  assert.equal(again.length, 1, 'one more, once');
  await ends(b, again[0].id, 'done');
  a.runsOn('dev_a');
  b.runsOn('dev_a');
  a.open();
  assert.equal(a.faces().length, 2, 'back on A: no third');
});

test('the task for the photo and the logo comes once per company, also after the Manager moved', async () => {
  const { a, b, move } = await twoPcs();
  const id = givePictureTask(a.h.services);
  assert.ok(id);
  await settle();
  move();
  assert.equal(givePictureTask(b.h.services), id, 'B answers with the one that came along');
  assert.equal(b.h.db.all('SELECT id FROM tasks WHERE source_label = ?', [ORIGINS.pictures.label]).length, 1);
});
test('a PC that holds a second open face task from before ends with one: the first', async () => {
  const { a, b, task, move, second, starts, left } = await twoPcs();
  move();
  const twice = await second();
  assert.deepEqual(left(), [task.id, twice].sort(), 'two open ones, on both PCs');
  assert.equal(endSecondOnes(a.h.services), 0, 'she lives on B: A closes none');
  assert.equal(await starts(), 1);
  assert.deepEqual(left(), [task.id]);
  assert.equal(await starts(), 0, 'the next start has nothing to do');
  assert.equal(b.faces().length, 2, 'and makes nothing new');
});

test('a face task the person closed does not come back: its second one goes too', async () => {
  const { a, b, task, move, ends, second, starts, left } = await twoPcs();
  await ends(a, task.id, 'dropped');
  move();
  await second();
  assert.equal(await starts(), 1);
  assert.deepEqual(left(), []);
  assert.equal(await starts(), 0);
  assert.deepEqual(left(), []);
  assert.equal(b.faces().length, 2);
});

test('the first one done: a second one goes when she has her face and voice, and is the one more when she lost them', async () => {
  const { a, b, task, move, ends, second, starts, left } = await twoPcs();
  await ends(a, task.id, 'done');
  move();
  const twice = await second();
  assert.equal(await starts(), 0, 'no face, no voice: it is wanted');
  assert.deepEqual(left(), [twice]);
  new AgentRepo(b.h.db).save(agent(MARA, 'Mara', { template: 'manager', avatar: { kind: 'image', value: 'file_face' }, voice: { name: 'Kore' } } as never));
  assert.equal(await starts(), 1);
  assert.deepEqual(left(), []);
});

test('a second one that was closed does not count: the first done and the face lost since, she gets her one more', async () => {
  const { b, task, move, ends, second, starts, left } = await twoPcs();
  move();
  await second();
  assert.equal(await starts(), 1);
  await ends(b, task.id, 'done');
  await starts();
  assert.equal(left().length, 1, 'one more');
  await ends(b, left()[0], 'done');
  await starts();
  assert.deepEqual(left(), [], 'once');
});

test('the photo and logo task and the tasks from Autark: the second ones go, another task from Autark stays', async () => {
  const { a, move, makes, starts, left } = await twoPcs();
  const picture = givePictureTask(a.h.services)!;
  const feed = (title: string) => a.h.tasks.create({ title, assigneeKind: 'agent', assigneeId: MARA, createdBy: SYSTEM_ID, origin: FEED_ORIGIN }, { clientId: `feed:${title}` }).id;
  const [star, other] = [feed('Give a star'), feed('Look at the new page')];
  await settle();
  move();
  await makes(ORIGINS.pictures, 'Find a photo of Alex', SYSTEM_ID, PICTURE_TASK_KEY);
  await makes(FEED_ORIGIN, 'Give a star', SYSTEM_ID, 'feed:Give a star');
  assert.equal(left(ORIGINS.pictures).length + left(FEED_ORIGIN).length, 5);
  assert.equal(await starts(), 2);
  assert.deepEqual(left(ORIGINS.pictures), [picture]);
  assert.deepEqual(left(FEED_ORIGIN), [star, other].sort());
});
