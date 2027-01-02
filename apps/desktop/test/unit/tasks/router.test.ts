// The task router (07.12.2026): pickOwner's context – each target's card with its "## My role", open work and chats, the
// similar open work (never the task itself), the router's own instructions – the one-line why in the task's room and
// ledger.routed, the unsure path (the router picks the hub's "none") to the personal manager with the closest target, a
// routed task given on (the misroute log), and the decision hub's explain answers (reason, second) with the larger context a
// request may ask for.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { DecisionRequest, DecisionResult, RuntimeServices } from '../../../src/runtime/contracts.ts';
import { myRole, routeContext, uniqueLabels, ROUTE_CONTEXT_CHARS } from '../../../src/runtime/router/context.ts';
import { readCompanyPicture } from '../../../src/runtime/router/picture.ts';
import { routeLine } from '../../../src/runtime/tasks/give.ts';
import { namedIn, stepsOf } from '../../../src/runtime/tasks/named.ts';
import { NONE_OPTION } from '../../../src/runtime/decision/types.ts';
import { DecisionHub } from '../../../src/runtime/decision/service.ts';
import { schemaFor, systemFor, LlmDecisionBackend } from '../../../src/runtime/decision/llm-fallback.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { agent, harness } from '../chat/harness.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { record } from '../devices/sync-net.ts';

const SYSTEM_MD = (who: string, role: string) => `# Who I am\nI am ${who}.\n\n## My role\n${role}\n\n## What I have here\n- nothing of note`;

type Answer = (request: DecisionRequest) => Partial<DecisionResult>;

/** A company like the real one, in short: a personal manager (the oldest top-level lead – owners.ts responsibleManager), a head of software with a builder, the person's twin. */
function company(answer: Answer) {
  const asked: DecisionRequest[] = [];
  const decisions = {
    available: () => true,
    decide: async (request: DecisionRequest): Promise<DecisionResult> => { asked.push(request); return { confidence: 0, by: 'test', ...answer(request) }; },
  };
  const h = harness({ decisions: decisions as never });
  const logs: Array<{ message: string; data?: Record<string, unknown> }> = [];
  (h.services as unknown as Record<string, unknown>).log = { debug() {}, info: (message: string, data?: Record<string, unknown>) => logs.push({ message, data }), warn() {}, error() {} };
  (h.services as unknown as Record<string, unknown>).prompts = { text: (name: string) => (name === 'router' ? 'I am the router of this company.' : '') };
  h.org.add(agent('ag_lukas', 'Lukas', { role: 'Personal manager · head of staff', template: 'manager', createdAt: 1, instructions: SYSTEM_MD('Lukas', 'The person\'s contact for whatever spans areas.') }));
  h.org.add(agent('ag_konrad', 'Konrad', { role: 'Head of Software & Product', template: 'head', createdAt: 2, instructions: SYSTEM_MD('Konrad', 'I own that the products ship: releases, GitHub, builds, servers.') }));
  h.org.add(agent('ag_jonas', 'Jonas', { role: 'Main builder', managerId: 'ag_konrad', instructions: SYSTEM_MD('Jonas', 'I write the app code.') }));
  h.org.add(agent('ag_leo', 'Leo', { role: 'The person\'s twin', managerId: 'ag_lukas', instructions: SYSTEM_MD('Leo', 'I hold the archive of everything the person wrote.') }));
  const label = (name: string) => (request: DecisionRequest) => request.options!.find((option) => option.startsWith(`${name} –`))!;
  const lines = (taskId: string) => h.db.all<{ meta: string }>(`SELECT meta FROM messages WHERE task_id = ? OR conversation_id = ?`, [taskId, taskId])
    .map((row) => JSON.parse(row.meta) as { status?: { type: string; text: string; details?: Record<string, unknown> } })
    .map((meta) => meta.status).filter((status) => status?.type === 'handoff');
  /** New "team" work as every entry point makes it: the row first, then the watcher's placing (row first, owner after). */
  const route = async (input: { title: string; notes?: string; spaceId?: string }, by = HUMAN_ID) => {
    const row = await h.tasks.createTo({ notes: '', ...input, createdBy: by }, 'team');
    return (await h.tasks.placed(row.id))!;
  };
  return { ...h, asked, logs, label, lines, route };
}

test('a card says its work waits while the agent\'s PC is off – no other PC goes on with it (17.12.2026)', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), reason: 'Konrad – software.' }));
  const online = new Set<string>();
  (h.services as unknown as Record<string, unknown>).devices = { online: (id: string) => online.has(id) };
  const pcs = new DevicesRepo(h.db);
  pcs.upsert(record('dev_a', { name: 'desk-1', self: true }));
  pcs.upsert(record('dev_z', { name: 'laptop-1', status: 'offline', lastSeenAt: h.clock.now() }));
  Object.assign(h.org.get('ag_jonas')!, { deviceId: 'dev_z', homes: ['dev_z'] });
  Object.assign(h.org.get('ag_leo')!, { deviceId: 'dev_z', homes: ['dev_a'] }); // 17.12.2026: also at home here – no takeover, its work waits too
  const cards = async () => { await h.route({ title: 'Fix the login page' }); return h.asked.at(-1)!.context!; };
  const jonas = /### Jonas – Main builder\nagent · specialist · reports to Konrad · 0 open · free\n/;

  online.add('dev_z');
  assert.match(await cards(), jonas, 'its PC is there: no extra text');

  online.delete('dev_z');
  const away = await cards();
  assert.match(away, /### Jonas – Main builder\nagent · specialist · reports to Konrad · 0 open · free · on laptop-1 \(offline – its work waits\)\n/);
  assert.match(away, /### Leo – The person's twin\nagent · specialist · reports to Lukas · 0 open · free · on laptop-1 \(offline – its work waits\)\n/);
  assert.equal(away.match(/its work waits/g)!.length, 2, 'the agents that run get no extra text');

  online.add('dev_z');
  assert.match(await cards(), jonas);
});

test('a sure pick: the owner gets it, the why stands in the handoff line of the task\'s room, the pick in ledger.routed', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), confidence: 0.86, reason: 'Konrad – GitHub and forks are Software & Product.', second: { choice: h.label('Jonas')(request), reason: 'Jonas – he writes the code.' } }));
  const task = await h.route({ title: 'Review all GitHub forks and the open PR' });
  assert.deepEqual([task.assigneeKind, task.assigneeId], ['agent', 'ag_konrad']);
  assert.equal(task.ledger.team, undefined, 'a placed row keeps no team label');
  assert.equal(task.ledger.routed?.to, 'ag_konrad');
  assert.equal(task.ledger.routed?.unsure, undefined);
  const [line] = h.lines(task.id);
  assert.ok(line, 'a handoff line in the task\'s room');
  assert.match(line.text, /→ Konrad · Konrad – GitHub and forks are Software & Product\.$/);
  assert.equal(line.details?.routed, undefined, 'the why is kept in ledger.routed and in the text of the line only');
});

test('unsure is the router\'s own choice: the hub\'s "none" sends it to the personal manager with what is unclear and the closest target', async () => {
  const h = company(() => ({}));
  const seen: string[][] = [];
  // The real hub: what the model is offered, and what is left of its answer when it picks none.
  (h.services as unknown as { decisions: unknown }).decisions = new DecisionHub({ backends: [{ id: 'x', available: () => true, decide: async (request) => {
    seen.push(request.options!);
    return { choice: NONE_OPTION, confidence: 0.9, by: 'x', reason: 'No clear request – only a fragment of a dictation.', second: { choice: h.label('Konrad')(request), reason: 'Konrad – voice input is the app.' } };
  } }] });
  const task = await h.route({ title: 'and hold it and then you can speak into this' });
  assert.deepEqual([task.assigneeKind, task.assigneeId], ['agent', 'ag_lukas']);
  assert.deepEqual([task.ledger.routed?.to, task.ledger.routed?.unsure], ['ag_lukas', true]);
  const [line] = h.lines(task.id);
  assert.match(line!.text, /→ Lukas · Unsure – Lukas \(personal manager\) decides: No clear request – only a fragment of a dictation\. Closest: Konrad \(voice input is the app\)\.$/);
  assert.match(task.ledger.routed!.why, /^Unsure – Lukas \(personal manager\) decides: No clear request/);
  assert.ok(!task.ledger.facts?.some((fact) => fact.startsWith('Unsure')), 'no second copy in the facts');
  assert.deepEqual(seen[0], ['Lukas – Personal manager · head of staff', 'Konrad – Head of Software & Product', 'Jonas – Main builder', 'Leo – The person\'s twin', NONE_OPTION], 'one "no target" option, the hub\'s');
  assert.ok(readFileSync(new URL('../../../resources/prompts/router.md', import.meta.url), 'utf8').includes(`I choose "${NONE_OPTION}"`), 'the prompt names that option');
});

test('4B1 + 4A7: a person\'s line that names agents goes to the first named without asking the router; the others named get a wake on it', async () => {
  const h = company((request) => ({ choice: h.label('Lukas')(request), confidence: 0.9, reason: 'Lukas – the person\'s contact.' }));
  h.org.add(agent('ag_paula', 'Paula Berg', { role: 'Assistant', managerId: 'ag_lukas', instructions: SYSTEM_MD('Paula', 'I keep the person\'s day.') }));
  const one = await h.route({ title: 'Könntest du das irgendwie halten? Paula' });
  assert.deepEqual([one.assigneeKind, one.assigneeId], ['agent', 'ag_paula']);
  assert.equal(h.asked.length, 0, 'no model is asked');
  assert.match(h.lines(one.id)[0]!.text, /→ Paula Berg · Paula Berg – named in the line\.$/);

  const two = await h.route({ title: 'Leo und Jonas: sucht die alte Spezifikation und baut sie nach' });
  assert.equal(two.assigneeId, 'ag_leo', 'the first named owns it');
  assert.match(h.lines(two.id)[0]!.text, /Leo – named in the line \(with Jonas\)\.$/);
  const told = h.wakeRows().filter((row) => row.task_id === two.id && row.agent_id === 'ag_jonas');
  assert.equal(told.length, 1, 'Jonas hears of it');
  assert.match(String(told[0]!.note), /The person named me in this task too; Leo owns it\./);

  const fromAgent = await h.route({ title: 'Paula should hold this' }, 'ag_leo');
  assert.equal(h.asked.length, 1, 'an agent\'s line still goes through the router');
  assert.equal(fromAgent.assigneeId, 'ag_lukas');
});

test('2#38 e2e: a dictated three-step line is a quest with three to-dos, each placed; prose stays one task', async () => {
  const pick = (text: string) => (/Kalender/.test(text) ? 'Leo' : /Podcast/.test(text) ? 'Lukas' : 'Konrad');
  const h = company((request) => ({ choice: h.label(pick(String(request.context)))(request), confidence: 0.9, reason: 'fits' }));
  const dictated = 'Antrag schicken, in den Kalender eintragen, Termine für Podcast schicken';
  const { task } = await quickCreate(h.services as never, { text: dictated }, HUMAN_ID);
  const kids = h.db.all<{ id: string }>('SELECT id FROM tasks WHERE parent_id = ? ORDER BY created_at, rowid', [task.id]);
  assert.equal(kids.length, 3, 'one to-do per ask');
  const placed = await Promise.all(kids.map((kid) => h.tasks.placed(kid.id)));
  assert.deepEqual(placed.map((kid) => kid!.title), ['Antrag schicken', 'in den Kalender eintragen', 'Termine für Podcast schicken']);
  assert.ok(placed.every((kid) => kid!.assigneeKind === 'agent'), 'each ask has an owner');
  assert.equal((await h.tasks.placed(task.id))!.kind, 'quest', 'the line itself holds them');
  assert.match(placed[0]!.notes, /^Ask 1 of 3 in the person's line: Antrag schicken/);
  assert.match((await h.tasks.placed(task.id))!.notes, /steps in this line are placed separately/, 'the parent owner is told not to redo the steps');

  const prose = await quickCreate(h.services as never, { text: 'Kannst du mir sagen, ob der Antrag raus ist, und wann, bitte?' }, HUMAN_ID);
  assert.equal(h.db.all('SELECT id FROM tasks WHERE parent_id = ?', [prose.task.id]).length, 0, 'a question is no list');
});

test('row first, owner after: the task stands at once as a "team" row, and the placing gives it its owner later', async () => {
  let answer!: (result: Partial<DecisionResult>) => void;
  const h = company(() => ({}));
  (h.services as unknown as { decisions: unknown }).decisions = { available: () => true, decide: (request: DecisionRequest) => new Promise<DecisionResult>((resolve) => { h.asked.push(request); answer = (result) => resolve({ confidence: 0, by: 'test', ...result }); }) };
  const row = await h.tasks.createTo({ title: 'Review all GitHub forks', notes: '', createdBy: HUMAN_ID }, 'team');
  assert.equal(row.assigneeKind, 'team', 'stored before any pick');
  assert.equal(h.tasks.get(row.id)?.assigneeKind, 'team');
  const placing = h.tasks.placed(row.id);
  while (!h.asked.length) await new Promise((resolve) => setImmediate(resolve));
  answer({ choice: h.label('Konrad')(h.asked[0]), confidence: 0.9, reason: 'Konrad – GitHub is Software & Product.' });
  assert.equal((await placing)?.assigneeId, 'ag_konrad');
  assert.equal(h.asked.length, 1, 'one placing, however many ask for it');
});

test('the same task gets the same owner through each entry point: the Tasks page, a typed line, tasks.add and a give to "team"', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), confidence: 0.9, reason: 'Konrad – GitHub is Software & Product.' }));
  for (const agentRow of h.org.agents.values()) agentRow.team = 'Core';
  const title = 'Review all GitHub forks and the open PR';
  const page = await h.route({ title }); // the Tasks page: tasks.create {to: "team"} → createTo
  const typed = await quickCreate(h.services as RuntimeServices, { text: title }, HUMAN_ID);
  const fromLine = (await h.tasks.placed(typed.task.id))!;
  const ctx = { agent: h.org.get('ag_leo')!, runId: 'run_1', mode: 'manager', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title, for: 'team', doneWhen: 'Each fork reviewed' } as never, ctx);
  const added = h.tasks.get(JSON.parse(String((out.content[0] as { text?: string }).text)).taskId)!;
  const mine = h.tasks.create({ title, assigneeKind: 'human', createdBy: HUMAN_ID });
  await h.tasks.give(mine.id, 'team', HUMAN_ID);
  const given = (await h.tasks.placed(mine.id))!;
  for (const task of [page, fromLine, added, given]) {
    assert.deepEqual([task.assigneeKind, task.assigneeId, task.ledger.routed?.why], ['agent', 'ag_konrad', 'Konrad – GitHub is Software & Product.'], task.id);
  }
  assert.equal(h.asked.length, 4, 'one router pick per task, through the one placing');
});

test('4F2 failed: a pick that times out twice is never "Unsure" nor "Not placed": asked twice, placed by the rules with the personal manager, no pick recorded', async () => {
  const h = company(() => ({ by: 'timeout', outcome: 'unsure' }));
  const task = await h.route({ title: 'Send the customer the download link' });
  assert.equal(h.asked.length, 2, 'no answer: one more try');
  assert.equal(task.assigneeKind, 'agent');
  assert.equal(task.assigneeId, 'ag_lukas');
  const line = h.lines(task.id)[0]!.text;
  assert.match(line, /→ Lukas · Placed by the rules with Lukas \(personal manager\) – the router did not answer twice \(timeout\)\.$/);
  assert.doesNotMatch(line, /Not placed/);
  assert.equal(task.ledger.routed, undefined, 'no answer is no pick: a later give is no misroute');
});
