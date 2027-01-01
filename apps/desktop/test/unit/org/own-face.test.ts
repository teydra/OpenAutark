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

test('the wait before its start ends by itself: the task is open and its agent is woken once', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const id = faceTasks(dev.id)[0].id;
  const pass = () => h.ring();
  const wakes = () => h.wakeRows().filter((row) => row.task_id === id).length;
  pass();
  assert.equal(h.tasks.get(id)!.status, 'waiting', 'not before its time');
  h.clock.advance(FACE_START_MS);
  pass();
  assert.equal(h.tasks.get(id)!.status, 'open');
  assert.equal(h.tasks.get(id)!.waitingOn, undefined);
  assert.equal(wakes(), 1);
  pass();
  assert.equal(wakes(), 1, 'once');
});

test('a face task an older build left waiting without a time opens after the next company open; a wait the agent set stays', () => {
  const { h, org, manager, faceTasks } = rig();
  const make = (name: string) => org.create({ name, role: 'Writer', managerId: manager.id, createdBy: manager.id });
  const stuck = make('Stuck');
  const noModel = make('NoModel');
  const stuckId = faceTasks(stuck.id)[0].id;
  const ownId = faceTasks(noModel.id)[0].id;
  h.clock.advance(FACE_START_MS + FACE_STAGGER_MS);
  h.ring(); // both started
  // as an older build stored it: waiting, no time of its own
  h.db.run('UPDATE tasks SET status = ?, waiting_on = ?, "at" = NULL WHERE id = ?', ['waiting', JSON.stringify({ on: 'outside', why: FACE_WAIT_WHY, since: h.clock.now() }), stuckId]);
  h.tasks.update(ownId, { status: 'waiting', waitingOn: { on: 'outside', why: 'an image model' } }, noModel.id);
  h.clock.advance(60 * 60_000);
  giveTeamFaceTasks(h.services);
  h.clock.advance(60 * 60_000);
  h.ring();
  assert.equal(h.tasks.get(stuckId)!.status, 'open');
  assert.equal(h.tasks.get(ownId)!.status, 'waiting', 'what the agent waits on stays its own call');
});

test('waiting for an image model it does not stand in the person\'s to-dos – it read as their job', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const id = faceTasks(dev.id)[0].id;
  h.tasks.update(id, { status: 'waiting', waitingOn: { on: 'outside', why: 'an image model (Settings › Models: OpenAI/Gemini key or Codex)' } }, dev.id);
  const task = h.tasks.get(id)!;
  assert.equal(task.status, 'waiting');
  const now = h.clock.now();
  const lists = myLists([task], [], now, now - 3_600_000, now + 3_600_000);
  assert.deepEqual([lists.todo, lists.later, lists.done], [[], [], []]);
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

test('3.4.24 fix: an agent whose finished task is behind it but who has lost its face and voice gets one new task – once, none after a no', () => {
  const { h, org, manager } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const first = all(h, dev.id)[0].id;
  org.update(dev.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'marin' }, look: 'Tall, grey crew cut.' });
  h.tasks.finish(first, { status: 'done', summary: 'Portrait set', quiet: true }, dev.id);
  giveTeamFaceTasks(h.services);
  assert.equal(all(h, dev.id).length, 1, 'face and voice are there: no task');
  // a stale row from another PC wiped them (the sync writes the row, no edit of the agent)
  h.db.run("UPDATE agents SET avatar = ?, voice = NULL WHERE id = ?", [JSON.stringify({ kind: 'initials', value: 'D' }), dev.id]);
  giveTeamFaceTasks(h.services);
  const rows = all(h, dev.id);
  assert.equal(rows.length, 2, 'one new task');
  const again = h.tasks.get(rows.find((row) => row.id !== first)!.id)!;
  assert.equal(again.title, FACE_TASK_TITLE);
  assert.equal(again.assigneeId, dev.id);
  assert.deepEqual(h.notified, [], 'the person hears nothing');
  giveTeamFaceTasks(h.services);
  giveTeamFaceTasks(h.services);
  assert.equal(all(h, dev.id).length, 2, 'still that one task');
  // the new task ends without a face (no image tool, a refused image): it is not made again, not tomorrow and not ever
  h.tasks.finish(again.id, { status: 'done', summary: 'could not', quiet: true }, dev.id);
  for (let day = 0; day < 3; day++) { h.clock.advance(24 * 60 * 60_000); giveTeamFaceTasks(h.services); }
  assert.equal(all(h, dev.id).length, 2, 'one more task, once: the fixed key is known');
  assert.equal(all(h, dev.id).find((row) => row.id === again.id)!.client_id, faceTaskAgainKey(dev.id));
});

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

test('the company open gives the task only to agents without a picture or a voice, and not to the person\'s photo with a voice', () => {
  const { h, org, manager, faceTasks } = rig({ hook: false });
  const make = (name: string) => org.create({ name, role: 'Writer', managerId: manager.id, createdBy: manager.id });
  const plain = make('Plain');
  const emoji = make('Emoji');
  const photo = make('Photo');
  const gone = make('Gone');
  org.update(emoji.id, { avatar: { kind: 'emoji', value: '🦊' } });
  org.update(photo.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'marin' } });
  org.archive(gone.id);
  assert.equal(faceTasks().length, 0, 'no hook, no task');
  giveTeamFaceTasks(h.services);
  assert.deepEqual(faceTasks().map((row) => row.assignee_id).sort(), [manager.id, plain.id, emoji.id].sort());
  const starts = faceTasks().map((row) => h.tasks.get(row.id)!.at!).sort((a, b) => a - b);
  assert.deepEqual(starts.map((at) => at - h.clock.now()), [0, 1, 2].map((i) => FACE_START_MS + i * FACE_STAGGER_MS), 'one after the other');
  assert.equal(personPhoto(h.db, org.get(photo.id)!), true, 'no run made it: it is the person\'s');
});

test('"Make a new portrait" twice: two tasks (fresh keys), each starting now, each note short – the steps stay in the skill', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  org.update(dev.id, { avatar: { kind: 'emoji', value: '🦊' } });
  const first = giveOwnFaceTask(h.services, org.get(dev.id)!, { again: h.clock.now() })!;
  h.clock.advance(1000);
  const second = giveOwnFaceTask(h.services, org.get(dev.id)!, { again: h.clock.now() })!;
  assert.ok(first && second && first !== second, 'a new key for every ask');
  assert.equal(giveOwnFaceTask(h.services, org.get(dev.id)!, { again: h.clock.now() }), second, 'the same moment is the same ask');
  const asked = [first, second].map((id) => h.tasks.get(id)!);
  for (const view of asked) {
    assert.equal(view.title, NEW_PORTRAIT_TITLE);
    assert.equal(view.assigneeId, dev.id);
    assert.match(view.notes, /^Open team\/portrait \(knowledge\.open team\/portrait\) and follow it\.\nThe person asked me for a new portrait\.\nDice the app rolled for my portrait: [^\n]+\.$/);
    assert.equal(view.waitingOn, undefined, 'no wait: it starts now');
  }
  assert.equal(new Set(h.db.all<{ client_id: string }>("SELECT client_id FROM tasks WHERE client_id LIKE 'new-portrait:%'").map((row) => row.client_id)).size, 2);
  assert.match(newPortraitKey(dev.id, 5), /^new-portrait:.+:5$/);
  assert.equal(faceTasks(dev.id).length, 1, 'the agent\'s own first-face task is a third, separate one – it has no portrait yet');
  assert.doesNotMatch(asked[0].notes + h.tasks.get(faceTasks(dev.id)[0].id)!.notes, /seed|look line|agents\.update|photo/i, 'no retold steps');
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

test('Agent.look round-trips: agents.update sets it, agents.list shows it, a new Org reads it back, "" clears it', async () => {
  const { h, org, manager } = rig();
  const MODE = { key: 'manager', name: 'Manager', tools: ['*'] } as unknown as ModeInfo;
  Object.assign(h.services, { modes: { get: () => MODE }, permissions: { check: async () => ({ effect: 'allow' }) }, runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined }, secrets: { redact: (text: string) => text } });
  const registry = new Registry({ services: () => h.services });
  for (const tool of agentTools) registry.register(tool);
  let n = 0;
  const call = async (name: string, args: unknown) => {
    const out = await registry.call(name, args, { agent: org.get(manager.id)!, runId: 'run_now', mode: 'manager', signal: new AbortController().signal, status: () => {} }, `call_${++n}`);
    return { failed: Boolean(out.isError), text: out.content.map((part) => ('text' in part ? part.text : '')).join('\n') };
  };
  const LOOK = 'Late-forties man, white forelock on a black crop, striped boatneck.';
  const set = await call('agents.update', { look: LOOK });
  assert.equal(set.failed, false, set.text);
  assert.equal(org.get(manager.id)!.look, LOOK);
  const listed = JSON.parse((await call('agents.list', {})).text) as Array<{ id: string; look?: string }>;
  assert.equal(listed.find((entry) => entry.id === manager.id)?.look, LOOK);
  const again = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  assert.equal(again.get(manager.id)!.look, LOOK, 'stored in the agents row');
  assert.equal((await call('agents.update', { look: 'x'.repeat(241) })).failed, true, 'longer than 240 is refused');
  assert.equal((await call('agents.update', { look: '' })).failed, false);
  assert.equal(org.get(manager.id)!.look, undefined);
});

test('the cut-paper style lives once, on the skill page team/portrait; a copy makes its own portrait by its own task', () => {
  const skill = readFileSync(path.join(RESOURCES, 'skills', 'team', 'portrait.md'), 'utf8');
  assert.match(skill, /Cut-paper editorial portrait/);
  assert.match(skill, /Picture yourself on a team good enough to take on the job nobody else wants/, 'the invitation, verbatim');
  assert.doesNotMatch(readFileSync(path.join(RESOURCES, 'skills', 'team', 'duplicate.md'), 'utf8'), /team\/portrait|skill `agent-portrait`/, 'no portrait step in the copy skill');
  assert.doesNotMatch(skill, /\bnever\b/i);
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

test('a hire gets face and voice in ONE task, once; an agent that picked its voice is not given the task again', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  assert.equal(faceTasks(dev.id).length, 1);
  const view = h.tasks.get(faceTasks(dev.id)[0].id)!;
  assert.equal(view.title, FACE_TASK_TITLE);
  assert.match(view.doneWhen ?? '', /my voice/);
  org.update(dev.id, { avatar: { kind: 'image', value: PHOTO }, voice: { name: 'cedar' } });
  giveTeamFaceTasks(h.services);
  assert.equal(faceTasks(dev.id).length, 1, 'no second task');
});

test('the skill leaves the voice to the app (agents.update voice "auto") – the list lives only in the catalog', () => {
  const skill = readFileSync(path.join(RESOURCES, 'skills', 'team', 'portrait.md'), 'utf8');
  assert.match(skill, /`agents\.update` with `voice: \{ name: "auto" \}`/);
  assert.doesNotMatch(skill, /wf call/);
  assert.doesNotMatch(skill, /\bnever\b/i);
  for (const entry of VOICE_CATALOG) assert.doesNotMatch(skill, new RegExp(`\\b${entry.id}\\b`, 'i'), entry.id);
});

// ----------------------------------------------------------------------- 10.12.2026: the first answer never waits on a face

test('no step of the face and voice path needs a shell or a permission', async () => {
  const skill = readFileSync(path.join(RESOURCES, 'skills', 'team', 'portrait.md'), 'utf8');
  assert.doesNotMatch(skill, /shuf|Get-Random|shell roll|wf call|shell\.exec/i);
  // the dice the app rolls fit the lists the skill holds
  for (const [list, sparks] of Object.entries(PORTRAIT_DICE)) {
    const line = skill.split('\n').find((entry) => entry.trim().startsWith(`**${list}** (${sparks}):`));
    assert.ok(line, `${list} (${sparks})`);
    assert.deepEqual([...line.matchAll(/(?:: | · )(\d+) /g)].map((match) => Number(match[1])), Array.from({ length: sparks }, (_, i) => i + 1), list);
  }
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const dice = /Dice the app rolled for my portrait: (.+)\./.exec(h.tasks.get(faceTasks(dev.id)[0].id)!.notes)![1].split(', ').map((one) => one.split(' '));
  assert.deepEqual(dice.map(([list]) => list), Object.keys(PORTRAIT_DICE));
  for (const [list, number] of dice) assert.ok(Number(number) >= 1 && Number(number) <= PORTRAIT_DICE[list as keyof typeof PORTRAIT_DICE], `${list} ${number}`);
  // its tools ask the gate for nothing
  const ctx = { services: h.services, agent: org.get(dev.id)!, conversationId: undefined } as never;
  const calls: Array<[string, Record<string, unknown>]> = [['agents.list', {}], ['agents.update', { look: 'x', avatar: { fileId: 'c'.repeat(64) } }], ['agents.update', { voice: { name: 'auto' } }], ['media.image', { prompt: 'a face' }]];
  for (const [name, args] of calls) {
    const tool = [...agentTools, ...generationTools].find((entry) => entry.name === name)!;
    assert.deepEqual(needsOf(tool, args, tool.describe!(args as never, ctx), { agentId: dev.id }), [], name);
  }
  // voice "auto": a real voice of the company's calls that no teammate has
  org.update(manager.id, { voice: { name: 'cedar' } });
  Object.assign(h.services, { accounts: { list: () => [] }, modes: { get: () => ({ key: 'manager', name: 'Manager', tools: ['*'] }) }, permissions: { check: async () => ({ effect: 'allow' }) }, runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined }, secrets: { redact: (text: string) => text } });
  const registry = new Registry({ services: () => h.services });
  for (const tool of agentTools) registry.register(tool);
  const out = await registry.call('agents.update', { voice: { name: 'auto' } }, { agent: org.get(dev.id)!, runId: 'run_now', mode: 'manager', signal: new AbortController().signal, status: () => {} }, 'call_1');
  assert.ok(!out.isError, JSON.stringify(out.content));
  const picked = VOICE_CATALOG.find((entry) => entry.id === org.get(dev.id)!.voice!.name);
  assert.equal(picked?.provider, 'openai');
  assert.equal(picked?.tone, 'high', 'the tone the team has less of');
});

test('a free voice is one nobody has; with all taken, one the fewest have', () => {
  const offered = offeredVoices([]);
  const all = offered.map((entry) => entry.id);
  const last = all[all.length - 1];
  assert.equal(freeVoice(offered, all.slice(0, -1))!.id, last);
  assert.equal(freeVoice(offered, [...all, ...all.slice(0, -1)])!.id, last);
  assert.notEqual(freeVoice(offered, [], () => 0)!.id, freeVoice(offered, [], () => 0.99)!.id, 'by chance: companies do not all sound the same');
});

test('a name that clearly reads as a man\'s or a woman\'s keeps its tone, even when the team has less of the other', () => {
  const offered = offeredVoices([]);
  const highs = offered.filter((entry) => entry.tone === 'high').map((entry) => entry.id);
  for (const r of [0, 0.5, 0.99]) {
    assert.equal(freeVoice(offered, highs, () => r, 'high')!.tone, 'high', 'a woman\'s name: a high voice although all high ones are taken');
    assert.equal(freeVoice(offered, [], () => r, 'low')!.tone, 'low');
  }
  assert.equal(freeVoice(offered, highs, () => 0)!.tone, 'low', 'no tone given: the one the team has less of');
});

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
