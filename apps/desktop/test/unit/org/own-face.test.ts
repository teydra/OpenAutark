// Faces & voices (3.4.24; PR A the face, PR B the voice): every agent gets its own task "Give yourself a face and a voice" – once, quietly. One function
// (org/own-face.ts giveOwnFaceTask), two callers: a hire (Org.create via OrgDeps.hired) and the company open
// (giveTeamFaceTasks). A photo the person chose stays; Agent.look is the agent's own look line.
// Owns: these assertions only. Never: real engines, an image model or blobs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { harness } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { followPortraitSwitch, giveOwnFaceTask, giveTeamFaceTasks, PORTRAIT_DICE, faceTaskKey, faceTaskAgainKey, newPortraitKey, FACE_TASK_TITLE, FACE_ONLY_TITLE, VOICE_ONLY_TITLE, NEW_PORTRAIT_TITLE, FACE_START_MS, FACE_STAGGER_MS, FACE_WAIT_WHY } from '../../../src/runtime/org/own-face.ts';
import { startFirstAnswer } from '../../../src/runtime/onboarding/first-answer.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { generationTools } from '../../../src/runtime/tools/builtin/media-generate.ts';
import { personPhoto, avatarPatch } from '../../../src/runtime/tools/builtin/agent-avatar.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { VOICE_CATALOG, freeVoice, offeredVoices } from '../../../src/shared/model/voice-catalog.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { RESOURCES } from '../store/helpers.ts';
import { peopleRig } from '../people/rig.ts';
import { myLists } from '../../../src/shared/model/person-lists.ts';

const PHOTO = 'b'.repeat(64);

/** A company that already had its first answer (the usual one here); `fresh`: a new company that had none. */
function rig(options: { hook?: boolean; fresh?: boolean } = {}) {
  const h = harness();
  if (!options.fresh) new KvRepo(h.db).set('onboarding', 'first-answer', { at: h.clock.now() }, h.clock.now());
  const org: Org = new Org({
    db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents'),
    ...(options.hook === false ? {} : { hired: (agent: Agent) => { giveOwnFaceTask(h.services, agent); } }),
  });
  (h.services as unknown as { org: Org }).org = org;
  const manager = org.ensureSeed()!;
  /** The tasks that carry a face key (client_id), whatever their state; of one agent when given. */
  const faceTasks = (agentId?: string) => h.db.all<{ id: string; client_id: string; assignee_id: string; created_by: string }>(
    `SELECT id, client_id, assignee_id, created_by FROM tasks WHERE client_id ${agentId ? '= ?' : "LIKE 'face-voice:%'"}`, agentId ? [faceTaskKey(agentId)] : []);
  return { h, org, manager, faceTasks };
}

test('a hire gets its own face task: its own, once, and no ping to the person', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const rows = faceTasks(dev.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].assignee_id, dev.id);
  assert.equal(rows[0].created_by, dev.id, 'the agent made it for itself');
  const view = h.tasks.get(rows[0].id)!;
  assert.equal(view.title, FACE_TASK_TITLE);
  assert.match(view.notes, /^Open team\/portrait \(knowledge\.open team\/portrait\) and follow it\.\nI have no face and voice of my own yet; this task is mine, the person is not asked\.\nDice the app rolled for my portrait: [^\n]+\.$/, 'the skill holds the steps; the note holds only the way in, the reason and the dice');
  assert.deepEqual(h.notified, [], 'the person hears nothing');
  assert.equal(view.status, 'waiting', 'it starts in a short wait: the first chat is not held up behind a portrait');
  assert.equal(view.at, h.clock.now() + FACE_START_MS);
  assert.ok(!h.wakeRows().some((row) => row.task_id === rows[0].id), 'no wake now');
});

test('run twice, one task: the key is stable per agent; a finished task is answered once more only when the agent has lost its face or voice (once)', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const first = faceTasks(dev.id)[0].id;
  assert.equal(giveOwnFaceTask(h.services, org.get(dev.id)!), first, 'the same task id comes back');
  giveTeamFaceTasks(h.services);
  giveTeamFaceTasks(h.services);
  assert.equal(faceTasks(dev.id).length, 1);
  h.tasks.finish(first, { status: 'done', summary: 'done', quiet: true }, dev.id);
  // it did what the task asked: nothing is missing, so nothing new comes
  org.update(dev.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'marin' } });
  giveTeamFaceTasks(h.services);
  assert.equal(all(h, dev.id).length, 1, 'a finished task with a face and a voice is the answer: no second one');
});

/** Every face task of one agent, the first and the ones made after it. */
const all = (h: ReturnType<typeof rig>['h'], agentId: string) => h.db.all<{ id: string; client_id: string }>("SELECT id, client_id FROM tasks WHERE client_id = ? OR client_id LIKE ?", [faceTaskKey(agentId), `${faceTaskKey(agentId)}:%`]);

test('1.1.113: a picture changed back to initials stays away, also after a new name or colour; only a missing voice is asked for', () => {
  const { h, org, manager } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  org.update(dev.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'marin' } });
  h.tasks.finish(all(h, dev.id)[0].id, { status: 'done', summary: 'Portrait set', quiet: true }, dev.id);
  org.update(dev.id, { avatar: { kind: 'initials', value: 'D' } });
  org.update(dev.id, { avatar: { kind: 'initials', value: 'D', color: 3 } });
  org.update(dev.id, { name: 'Robin' });
  assert.deepEqual(org.get(dev.id)!.avatar, { kind: 'initials', value: 'R', color: 3, chosen: true });
  giveTeamFaceTasks(h.services);
  assert.equal(all(h, dev.id).length, 1, 'no second portrait task');
  org.update(dev.id, { voice: null as never });
  giveTeamFaceTasks(h.services);
  const again = h.tasks.get(all(h, dev.id).find((row) => row.client_id === faceTaskAgainKey(dev.id))!.id)!;
  assert.equal(again.title, VOICE_ONLY_TITLE);
  assert.doesNotMatch(again.notes, /face of|Dice/);
  org.update(dev.id, { avatar: { kind: 'image', value: PHOTO } });
  assert.equal(org.get(dev.id)!.avatar.chosen, undefined, 'a new picture ends it');
});

test('1.1.113: the company switch off – a hire sets only its voice, open tasks follow at once, "Make a new portrait" still works; on again brings the face back', () => {
  const { h, org, manager } = rig();
  const profile: { agentPortraits?: boolean } = {};
  Object.assign(h.services, { settings: { get: () => ({ profile }) } });
  const off = followPortraitSwitch(h.services);
  const turn = (on: boolean) => { profile.agentPortraits = on; h.bus.emit('settings.updated', {} as never); };
  const hire = (name: string) => org.create({ name, role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const one = (id: string) => h.tasks.get(all(h, id)[0].id)!;
  const both = hire('Both');
  const voiced = hire('Voiced');
  org.update(voiced.id, { voice: { name: 'marin' } });
  turn(false);
  assert.deepEqual([one(both.id).title, one(both.id).doneWhen], [VOICE_ONLY_TITLE, 'agents.list shows my voice.']);
  assert.doesNotMatch(one(both.id).notes, /Dice/);
  assert.equal(one(voiced.id).status, 'done', 'nothing is left for it to do');
  const later = hire('Later');
  assert.equal(one(later.id).title, VOICE_ONLY_TITLE);
  assert.equal(h.tasks.get(giveOwnFaceTask(h.services, org.get(later.id)!, { again: 7 })!)!.title, NEW_PORTRAIT_TITLE);
  turn(true);
  assert.equal(one(later.id).title, FACE_TASK_TITLE);
  assert.equal(all(h, voiced.id).length, 2, 'its face is wanted again');
  assert.deepEqual(h.notified, [], 'the person hears nothing');
  off();
});

test('3.4.24 fix: a task the person dropped stays dropped – no new one for an agent without a face', () => {
  const { h, org, manager } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const first = all(h, dev.id)[0].id;
  h.tasks.finish(first, { status: 'dropped', summary: 'no portraits please', quiet: true }, 'human');
  giveTeamFaceTasks(h.services);
  assert.equal(all(h, dev.id).length, 1);
});

test('agents.newPortrait: the owner\'s click makes the task for that agent; an archived agent is refused', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const made = await r.owner.call<{ taskId: string }>('agents.newPortrait', { id: 'ag_research' });
  const view = r.tasks.get(made.taskId)!;
  assert.equal(view.title, NEW_PORTRAIT_TITLE);
  assert.equal(view.assigneeId, 'ag_research');
  assert.match(view.notes, /^Open team\/portrait \(knowledge\.open team\/portrait\) and follow it\./);
  r.clock.advance(1000);
  assert.notEqual((await r.owner.call<{ taskId: string }>('agents.newPortrait', { id: 'ag_research' })).taskId, made.taskId, 'a second click, a second task');
  r.org.require('ag_research').archivedAt = r.clock.now();
  assert.match((await r.owner.request('agents.newPortrait', { id: 'ag_research' })).error?.message ?? '', /cannot make a portrait/);
});

test('the person\'s photo is kept: an agent cannot replace it', async () => {
  const { h, org, manager } = rig();
  org.update(manager.id, { avatar: { kind: 'image', value: PHOTO } });
  const ctx = { services: h.services, agent: org.get(manager.id)!, conversationId: undefined } as unknown as Parameters<typeof avatarPatch>[0];
  const out = await avatarPatch(ctx, org.get(manager.id)!, { fileId: 'c'.repeat(64) });
  assert.equal(out, 'This agent has a photo the person chose; it stays.');
});

// ----------------------------------------------------------------------------------------------- PR B: the voice, in the same task

test('the one task is "a face and a voice": a picture without a voice gets the voice only; with both, nothing', () => {
  const { h, org, manager, faceTasks } = rig({ hook: false });
  const make = (name: string) => org.create({ name, role: 'Writer', managerId: manager.id, createdBy: manager.id });
  const both = make('Both');
  const photo = make('Photo');
  const voiceOnly = make('VoiceOnly');
  const faceOnly = make('FaceOnly');
  org.update(both.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'marin' } });
  org.update(photo.id, { avatar: { kind: 'image', value: PHOTO } });
  org.update(voiceOnly.id, { avatar: { kind: 'emoji', value: '🦊' } });
  org.update(faceOnly.id, { avatar: { kind: 'initials', value: 'FO' }, voice: { name: 'Kore' } });
  giveTeamFaceTasks(h.services);
  const title = (agentId: string) => faceTasks(agentId).map((row) => h.tasks.get(row.id)!.title);
  assert.deepEqual(faceTasks(both.id), [], 'a picture and a voice: nothing to give');
  assert.deepEqual(title(photo.id), [VOICE_ONLY_TITLE], 'the person\'s photo stays; only the voice is missing');
  assert.deepEqual(title(voiceOnly.id), [FACE_TASK_TITLE]);
  assert.deepEqual(title(faceOnly.id), [FACE_ONLY_TITLE], 'a voice that is set stays');
  assert.deepEqual(title(manager.id), [FACE_TASK_TITLE]);
  assert.equal(h.tasks.get(faceTasks(photo.id)[0].id)!.notes, 'Open team/portrait (knowledge.open team/portrait) and follow it.\nI have no voice of my own yet; this task is mine, the person is not asked.');
  const before = faceTasks().length;
  giveTeamFaceTasks(h.services);
  assert.equal(faceTasks().length, before, 'run again: still one per agent');
});

// ----------------------------------------------------------------------- 10.12.2026: the first answer never waits on a face

test('in a new company there is no face task before the person\'s first answer; after it, the whole team gets theirs, staggered', () => {
  const { h, org, manager, faceTasks } = rig({ fresh: true });
  Object.assign(h.services, { settings: { get: () => ({ onboarding: { completed: true }, profile: {} }) }, prompts: { text: () => 'hello' } });
  const off = startFirstAnswer(h.services, () => giveTeamFaceTasks(h.services)); // as main.ts wires it
  giveTeamFaceTasks(h.services);
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const pass = () => h.ring();
  h.clock.advance(3 * 24 * 3600_000);
  pass();
  for (const agentId of [manager.id, dev.id]) assert.equal(faceTasks(agentId).length, 0, 'days later, no answer yet: no task at all');
  const chat = h.chats.create({ title: 'First', agentIds: [manager.id], createdBy: 'human' });
  h.chats.send({ conversationId: chat.id, body: 'What is on my list?', authorId: 'human', authorKind: 'human' });
  pass();
  assert.equal(faceTasks(manager.id).length, 0, 'asking is not enough');
  h.chats.postAgentMessage(chat.id, manager.id, 'run_1', { body: 'Here is your list.' });
  const ids = [manager.id, dev.id].map((agentId) => faceTasks(agentId)[0].id);
  const starts = ids.map((id) => h.tasks.get(id)!.at! - h.clock.now()).sort((a, b) => a - b);
  assert.deepEqual(starts, [FACE_START_MS, FACE_START_MS + FACE_STAGGER_MS], 'after the answer: the usual short wait, one after the other');
  h.clock.advance(FACE_START_MS + FACE_STAGGER_MS);
  pass();
  for (const id of ids) assert.equal(h.tasks.get(id)!.status, 'open');
  off();
});
