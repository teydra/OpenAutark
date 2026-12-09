// Faces & voices PR A (3.4.24): every agent gets its own task "Give yourself a face" – once, quietly. One function
// (org/own-face.ts giveOwnFaceTask), two callers: a hire (Org.create via OrgDeps.hired) and the company open
// (giveTeamFaceTasks). A photo the person chose stays; Agent.look is the agent's own look line.
// Owns: these assertions only. Never: real engines, an image model or blobs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { harness } from '../chat/harness.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { giveOwnFaceTask, giveTeamFaceTasks, faceTaskKey, newPortraitKey, FACE_TASK_TITLE, NEW_PORTRAIT_TITLE, FACE_START_MS, FACE_STAGGER_MS } from '../../../src/runtime/org/own-face.ts';
import { personPhoto, avatarPatch } from '../../../src/runtime/tools/builtin/agent-avatar.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { RESOURCES } from '../store/helpers.ts';
import { peopleRig } from '../people/rig.ts';

const PHOTO = 'b'.repeat(64);

function rig(options: { hook?: boolean } = {}) {
  const h = harness();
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
  assert.equal(view.notes, 'Open the skill agent-portrait and follow it.\nI have no face of my own yet; this task is mine, the person is not asked.', 'the skill holds the steps; the note holds only the way in and the reason');
  assert.deepEqual(h.notified, [], 'the person hears nothing');
  assert.equal(view.status, 'waiting', 'it starts in a short wait: the first chat is not held up behind a portrait');
  assert.equal(view.waitingOn?.until, h.clock.now() + FACE_START_MS);
  assert.ok(!h.wakeRows().some((row) => row.task_id === rows[0].id), 'no wake now');
});

test('run twice, one task: the key is stable per agent, and a finished task is not made again', () => {
  const { h, org, manager, faceTasks } = rig();
  const dev = org.create({ name: 'Dev', role: 'Developer', managerId: manager.id, createdBy: manager.id });
  const first = faceTasks(dev.id)[0].id;
  assert.equal(giveOwnFaceTask(h.services, org.get(dev.id)!), first, 'the same task id comes back');
  giveTeamFaceTasks(h.services);
  giveTeamFaceTasks(h.services);
  assert.equal(faceTasks(dev.id).length, 1);
  h.tasks.finish(first, { status: 'done', summary: 'done', quiet: true }, dev.id);
  giveTeamFaceTasks(h.services);
  assert.equal(faceTasks(dev.id).length, 1, 'a finished task is the answer: no second one');
});

test('the company open gives the task only to agents without a picture, and not to the person\'s photo', () => {
  const { h, org, manager, faceTasks } = rig({ hook: false });
  const make = (name: string) => org.create({ name, role: 'Writer', managerId: manager.id, createdBy: manager.id });
  const plain = make('Plain');
  const emoji = make('Emoji');
  const photo = make('Photo');
  const gone = make('Gone');
  org.update(emoji.id, { avatar: { kind: 'emoji', value: '🦊' } });
  org.update(photo.id, { avatar: { kind: 'image', value: PHOTO } });
  org.archive(gone.id);
  assert.equal(faceTasks().length, 0, 'no hook, no task');
  giveTeamFaceTasks(h.services);
  assert.deepEqual(faceTasks().map((row) => row.assignee_id).sort(), [manager.id, plain.id, emoji.id].sort());
  const starts = faceTasks().map((row) => h.tasks.get(row.id)!.waitingOn!.until!).sort((a, b) => a - b);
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
    assert.equal(view.notes, 'Open the skill agent-portrait and follow it.\nThe person asked me for a new portrait.');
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
  assert.match(view.notes, /^Open the skill agent-portrait and follow it\./);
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

test('the cut-paper style lives once, in the agent-portrait skill; a copy makes its own portrait by its own task', () => {
  const skill = readFileSync(path.join(RESOURCES, 'skills', 'agent-portrait', 'SKILL.md'), 'utf8');
  assert.match(skill, /Cut-paper editorial portrait/);
  assert.match(skill, /Picture yourself on a team good enough to take on the job nobody else wants/, 'the invitation, verbatim');
  assert.doesNotMatch(readFileSync(path.join(RESOURCES, 'skills', 'agent-duplicate', 'SKILL.md'), 'utf8'), /skill `agent-portrait`/, 'no portrait step in the copy skill');
  assert.doesNotMatch(skill, /\bnever\b/i);
});
