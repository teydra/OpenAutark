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

test('myRole keeps the "## My role" part of a SYSTEM.md as one short paragraph, and nothing without one', () => {
  assert.equal(myRole(SYSTEM_MD('Konrad', 'I own releases.\n\n- and GitHub')), 'I own releases. - and GitHub');
  assert.equal(myRole('# Who I am\nNo role part.'), '');
  assert.ok(myRole(`## My role\n${'x'.repeat(2000)}`).length <= 450);
});

test('labels stay unique: a repeated name gets its id\'s tail', () => {
  const out = uniqueLabels([{ id: 'ag_one1', label: 'Mia – Dev' }, { id: 'ag_two2', label: 'Mia – Dev' }, { id: 'ag_x', label: 'Ida' }]);
  assert.equal(new Set(out.map((target) => target.label)).size, 3);
  assert.equal(out[2].label, 'Ida');
});

test('the router sees each target\'s card – role, "## My role", open work, chats, who leads and who is the personal manager – and its own instructions', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), confidence: 0.9, reason: 'Konrad – GitHub and forks are Software & Product.' }));
  h.tasks.create({ title: 'Release 0.3.36 bauen', assigneeKind: 'agent', assigneeId: 'ag_konrad', createdBy: HUMAN_ID });
  h.chats.create({ title: 'Ops alerts – Software', agentIds: ['ag_konrad'], createdBy: HUMAN_ID });
  await h.route({ title: 'Review all GitHub forks and the open PR' });
  assert.equal(h.asked.length, 1);
  const request = h.asked[0];
  assert.equal(request.purpose, 'route');
  assert.equal(request.explain, true);
  assert.equal(request.instructions, 'I am the router of this company.');
  assert.equal(request.contextChars, ROUTE_CONTEXT_CHARS);
  assert.deepEqual(request.options, ['Lukas – Personal manager · head of staff', 'Konrad – Head of Software & Product', 'Jonas – Main builder', 'Leo – The person\'s twin']);
  const context = request.context!;
  assert.match(context, /## The work\nFrom: the person – the owner of this company\n/);
  assert.match(context, /Title: Review all GitHub forks and the open PR/);
  assert.match(context, /### Konrad – Head of Software & Product\nagent · lead of an area · reports to the person · 1 open · free\nRole: I own that the products ship: releases, GitHub, builds, servers\.\nOpen work: Release 0\.3\.36 bauen\nChats: Ops alerts – Software/);
  assert.match(context, /### Lukas – Personal manager · head of staff\nagent · personal manager – gets what spans areas or is unclear/);
  assert.match(context, /### Jonas – Main builder\nagent · specialist · reports to Konrad/);
  assert.match(context, /### Leo – The person's twin\nagent · specialist · reports to Lukas · 0 open · free\nRole: I hold the archive/);
});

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

test('the pick gets the task\'s own files by their ids, so a way that can see them reads them', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), confidence: 0.9, reason: 'Konrad – a software screenshot.' }));
  const fileId = 'a'.repeat(64);
  const row = await h.tasks.createTo({ title: 'Fix what this shows', notes: '', createdBy: HUMAN_ID, files: [{ fileId, name: 'shot.png', mime: 'image/png', size: 10 }] }, 'team');
  await h.tasks.placed(row.id);
  assert.deepEqual(h.asked[0].files, [fileId]);
  await h.route({ title: 'No files here' });
  assert.equal(h.asked[1].files, undefined);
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

test('7-11.2: a person\'s dictated steps without a verb of asking are work – a "no clear request" goes to the closest target, not Unsure', async () => {
  const noRequest = (request: DecisionRequest) => ({ none: true as const, confidence: 0.6, reason: 'No clear request – only a list of phrases.', second: { choice: request.options!.find((option) => option.startsWith('Konrad –'))!, reason: 'Konrad – the application form is his.' } });
  const h = company(noRequest);
  const dictated = 'Antrag schicken, unten Zusatz dazuschreiben, in den Kalender eintragen, Termine für Podcast/Livestream schicken';
  const task = await h.route({ title: dictated });
  assert.deepEqual([task.assigneeKind, task.assigneeId, task.ledger.routed?.unsure], ['agent', 'ag_konrad', undefined]);
  assert.match(h.lines(task.id)[0]!.text, /→ Konrad · Konrad – the application form is his\.$/);
  assert.match(h.asked[0].question, /Steps without a verb of asking .* are a request: each step is work for the target\./, 'the router is told so');

  const fragment = await h.route({ title: 'and hold it and then you can speak into this' });
  assert.deepEqual([fragment.assigneeId, fragment.ledger.routed?.unsure], ['ag_lukas', true], 'a fragment without steps stays unsure');
  const fromAgent = await h.route({ title: dictated }, 'ag_leo');
  assert.equal(fromAgent.ledger.routed?.unsure, true, 'only a person\'s own line');
  assert.deepEqual(stepsOf(dictated), ['Antrag schicken', 'unten Zusatz dazuschreiben', 'in den Kalender eintragen', 'Termine für Podcast/Livestream schicken']);
  assert.deepEqual(stepsOf('- Mail an Lisa\n- Rechnung prüfen\nok'), ['Mail an Lisa', 'Rechnung prüfen']);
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

test('namedIn: whole capitalised names or first names, in the order the line names them', async () => {
  const names: Record<string, string> = { a: 'Paula Berg', b: 'Leo', c: 'Al' };
  const targets = Object.keys(names).map((id) => ({ kind: 'agent' as const, id, label: names[id]!, description: '' }));
  const of = (text: string) => namedIn(text, targets, (id) => names[id]);
  assert.deepEqual(of('Leo, Paula, bitte den Kalender'), ['b', 'a']);
  assert.deepEqual(of('Leo, then Paula'), ['b'], 'a mention mid-sentence is not an address');
  assert.deepEqual(of('Ich habe mit Paula gesprochen'), [], 'a mention is not an address');
  assert.deepEqual(of('Bitte @Paula und @Leo schauen'), ['a', 'b'], '@Name addresses');
  assert.deepEqual(of('Könntest du das halten? Paula'), ['a'], 'a sign-off addresses');
  assert.deepEqual(of('Hey Leo mach das'), ['b'], 'a greeting then the name addresses');
  assert.deepEqual(of('Termin\nPaula Berg: Kalender'), ['a'], 'a later line start addresses');
  assert.deepEqual(of('Paulas Kalender'), [], 'not a longer word');
  assert.deepEqual(of('paula, leo'), [], 'not lower case');
  assert.deepEqual(of('Al fragt\nPaula Berg, bitte'), ['a'], 'a name under three letters is never matched');
  assert.deepEqual(of('Leopard und Leon'), []);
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

test('asksOf: bullets or three short dictated steps are asks; prose, a question or two parts are none', async () => {
  const { asksOf } = await import('../../../src/runtime/tasks/asks.ts');
  assert.deepEqual(asksOf('- Mail an Lisa\n- Rechnung prüfen\nok'), ['Mail an Lisa', 'Rechnung prüfen']);
  assert.deepEqual(asksOf('Antrag schicken, Zusatz dazuschreiben und dann in den Kalender eintragen'), []);
  assert.deepEqual(asksOf('Antrag schicken, Zusatz dazuschreiben, und in den Kalender eintragen.'), ['Antrag schicken', 'Zusatz dazuschreiben', 'in den Kalender eintragen']);
  assert.deepEqual(asksOf('Mail an Lisa, Rechnung prüfen'), [], 'two parts may be one sentence');
  assert.deepEqual(asksOf('Ich habe das gesehen. Danach bitte die Mail, die Rechnung, den Kalender'), [], 'sentences end inside it');
  assert.deepEqual(asksOf('Wer macht das, du oder Leo, oder Konrad?'), []);
  assert.deepEqual(asksOf('Hallo, ja, gut'), [], 'one-word parts are no asks');
  assert.deepEqual(asksOf('Get signing done: buy a certificate, sign the build, test the installer'), [], 'a goal with its steps is one piece of work');
  assert.deepEqual(asksOf('Für den Release:\n- Build bauen\n- Notes schreiben'), []);
});

test('a named target is the pick however low its confidence – no number decides "unsure" (replay 08.12.2026)', async () => {
  const h = company((request) => ({ choice: h.label('Leo')(request), confidence: 0.2, reason: 'Leo – finding the person\'s own words is his archive.', second: { choice: h.label('Lukas')(request), reason: 'Lukas – the person\'s contact.' } }));
  const task = await h.route({ title: 'Find the person\'s original words for the interview answers' });
  assert.deepEqual([task.assigneeKind, task.assigneeId, task.ledger.routed?.unsure], ['agent', 'ag_leo', undefined]);
  assert.match(h.lines(task.id)[0]!.text, /→ Leo · Leo – finding the person's own words is his archive\.$/);
  assert.equal('confidence' in (task.ledger.routed as object), false, 'no confidence kept: nothing reads it');
});

test('unsure work with a space goes to that space\'s lead, and the line says so; without a space the personal manager', async () => {
  const h = company((request) => ({ none: true, confidence: 0.8, reason: 'Code or words – both fit.', second: { choice: h.label('Jonas')(request), reason: 'Jonas – maybe code.' } }));
  h.org.add(agent('ag_mara', 'Mara', { role: 'Head of Shop', template: 'head', createdAt: 3, spaceId: 'sp_shop', instructions: SYSTEM_MD('Mara', 'I run the shop.') }));
  const inSpace = await h.route({ title: 'Check the shop texts', spaceId: 'sp_shop' });
  assert.equal(inSpace.assigneeId, 'ag_mara');
  assert.match(h.lines(inSpace.id)[0]!.text, /→ Mara · Unsure – Mara \(lead of this space\) decides: Code or words – both fit\. Closest: Jonas \(maybe code\)\.$/);
  assert.match(h.asked[0].context!, /### Lukas – Personal manager · head of staff\nagent · personal manager/, 'the personal manager stays the one without a space');
  const loose = await h.route({ title: 'Check the texts' });
  assert.equal(loose.assigneeId, 'ag_lukas');
  assert.match(h.lines(loose.id)[0]!.text, /Unsure – Lukas \(personal manager\) decides/);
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

test('an agent asks the router with tasks.add {for: "team"}: the answer names the owner and the router\'s why', async () => {
  const h = company((request) => ({ choice: h.label('Jonas')(request), confidence: 0.8, reason: 'Jonas – a clear code fix in his own craft.' }));
  const ctx = { agent: h.org.get('ag_konrad')!, runId: 'run_1', mode: 'manager', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
  const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run({ title: 'Fix the login crash', for: 'team', doneWhen: 'Login works again' } as never, ctx);
  const answer = JSON.parse(String((out.content[0] as { text?: string }).text));
  assert.equal(answer.owner, 'Jonas (ag_jonas)');
  assert.equal(answer.routed, 'Jonas – a clear code fix in his own craft.');
  assert.ok(!h.asked[0].options!.some((option) => option.startsWith('Konrad')), 'never the giver');
});

test('"none", an unknown answer or no answer at all goes to the personal manager too', async () => {
  for (const answer of [{ choice: 'none', confidence: 0.9 }, { choice: 'Somebody – else', confidence: 0.9 }, {}] as Array<Partial<DecisionResult>>) {
    const h = company(() => answer);
    const task = await h.route({ title: 'Something' });
    assert.equal(task.assigneeId, 'ag_lukas', JSON.stringify(answer));
  }
});

test('a routed task its pick gives on is logged as a misroute; a normal give is not', async () => {
  const h = company((request) => ({ choice: h.label('Leo')(request), confidence: 0.9, reason: 'Leo – the person\'s words.' }));
  const task = await h.route({ title: 'Review the forks' });
  assert.equal(task.assigneeId, 'ag_leo');
  await h.tasks.give(task.id, 'ag_konrad', 'ag_leo', { note: 'GitHub is Konrad\'s area.' });
  const misroutes = h.logs.filter((entry) => entry.message === 'routed task given on');
  assert.deepEqual(misroutes.map((entry) => [entry.data?.routedTo, entry.data?.to]), [['ag_leo', 'ag_konrad']]);
  await h.tasks.give(task.id, 'ag_jonas', 'ag_konrad');
  assert.equal(h.logs.filter((entry) => entry.message === 'routed task given on').length, 1, 'only leaving the router\'s pick counts');
});

test('the line names the decider, what is unclear and the closest; a sure line is the reason itself', () => {
  const s = { org: { get: (id: string) => ({ id, name: id.replace('ag_', '') }) } } as never;
  assert.equal(routeLine(s, 'ag_konrad', { why: 'konrad – GitHub.', by: 'x' }), 'konrad – GitHub.');
  assert.equal(routeLine(s, 'ag_lukas', { why: '', by: 'x', unsure: true }), 'Unsure – lukas places it.');
  assert.equal(routeLine(s, 'ag_lukas', { why: '', by: 'x', unsure: true, second: { id: 'ag_konrad', why: 'konrad – GitHub.' } }), 'Unsure – lukas places it. Closest: konrad (GitHub).');
});

test('the task\'s own row is never its own "similar open work"; other open work on the matter is', async () => {
  const h = company((request) => ({ choice: h.label('Konrad')(request), confidence: 0.9, reason: 'Konrad – GitHub is Software & Product.' }));
  h.tasks.create({ title: 'Review the GitHub forks of the app', assigneeKind: 'agent', assigneeId: 'ag_jonas', createdBy: HUMAN_ID });
  const task = await h.route({ title: 'Review all GitHub forks and the open PR' });
  const context = h.asked[0].context!;
  assert.match(context, /## Similar open work \(who holds it\)\n- "Review the GitHub forks of the app" – Jonas/);
  assert.ok(!context.includes('- "Review all GitHub forks and the open PR"'), 'not the task itself');
  assert.equal(task.assigneeId, 'ag_konrad');
});

test('routeContext stays inside its limit and puts the company picture last', () => {
  const h = harness();
  const targets = Array.from({ length: 60 }, (_, index) => ({ id: `ag_${index}`, kind: 'agent' as const, label: `Agent ${index}`, description: 'x'.repeat(900) }));
  const text = routeContext(h.services as RuntimeServices, { title: 'T', notes: '', from: 'the person' }, targets, 'PICTURE');
  assert.ok(text.length <= ROUTE_CONTEXT_CHARS);
  const small = routeContext(h.services as RuntimeServices, { title: 'T', notes: '', from: 'the person', files: [{ name: 'shot.png' }] }, targets.slice(0, 2), 'Konrad ships 0.3.36.');
  assert.match(small, /Files: shot\.png/);
  assert.match(small, /## The company now\nKonrad ships 0\.3\.36\.$/);
});

test('the company picture reads empty until the digest writes one', async () => {
  assert.equal(await readCompanyPicture(), '');
});

test('decision hub, explain: reason and second come back mapped to the caller\'s options; "none", the pick itself or an unknown second are left out', async () => {
  let raw: DecisionResult = { choice: 'konrad – software', confidence: 0.8, by: 'b', reason: '  Konrad –\n GitHub.  ', second: { choice: 'LEO – TWIN', reason: 'Leo – words.' } };
  let seen: DecisionRequest | undefined;
  const hub = new DecisionHub({ backends: [{ id: 'b', available: () => true, decide: async (request) => { seen = request; return raw; } }] });
  const options = ['Konrad – Software', 'Leo – Twin'];
  const out = await hub.decide({ purpose: 'route', type: 'choice', question: 'Who?', options, explain: true, instructions: 'Route it.', context: 'c'.repeat(30_000), contextChars: 32_000 });
  assert.deepEqual([out.choice, out.reason, out.second], ['Konrad – Software', 'Konrad – GitHub.', { choice: 'Leo – Twin', reason: 'Leo – words.' }]);
  assert.equal(seen?.context?.length, 30_000, 'the asked context limit holds');
  assert.equal(seen?.instructions, 'Route it.');
  for (const second of [{ choice: 'none' }, { choice: 'Konrad – Software' }, { choice: 'Ida' }]) {
    raw = { ...raw, second };
    assert.equal((await hub.decide({ purpose: 'route', type: 'choice', question: 'Who?', options, explain: true })).second, undefined, second.choice);
  }
  const plain = await hub.decide({ purpose: 'route', type: 'choice', question: 'Who?', options, context: 'c'.repeat(30_000) });
  assert.equal(plain.reason, undefined, 'without explain no reason');
  assert.equal(seen?.context?.length, 12_000, 'the default limit');
  const huge = await hub.decide({ purpose: 'route', type: 'choice', question: 'Who?', options, context: 'c'.repeat(50_000), contextChars: 99_000 });
  assert.equal(huge.choice, 'Konrad – Software');
  assert.equal(seen?.context?.length, 40_000, 'at most 40k');
});

test('LLM way, explain: the caller\'s instructions follow the generic lines; the schema asks for reason and second', async () => {
  const request: DecisionRequest = { purpose: 'route', type: 'choice', question: 'Who?', options: ['A', 'B'], instructions: 'I am the router.', explain: true };
  const system = systemFor(request);
  assert.match(system, /^I am a decision function[\s\S]*\n\nI am the router\.\n\n"reason" says/);
  const schema = schemaFor(request) as { required: string[]; properties: { second: { properties: { choice: { enum: string[] } } } } };
  assert.deepEqual(schema.required, ['choice', 'confidence', 'reason', 'second']);
  assert.deepEqual(schema.properties.second.properties.choice.enum, ['A', 'B', '']);
  assert.deepEqual((schemaFor({ ...request, explain: undefined }) as { required: string[] }).required, ['choice', 'confidence']);
  let given = '';
  const backend = new LlmDecisionBackend(async (input) => { given = input.system; return { text: '', structured: { choice: 'A', confidence: 0.9, reason: 'A – fits.', second: { choice: 'B', reason: 'B – close.' } }, by: 'm' }; });
  const answer = await backend.decide(request, new AbortController().signal);
  assert.equal(given, system);
  assert.deepEqual([answer.choice, answer.reason, answer.second], ['A', 'A – fits.', { choice: 'B', reason: 'B – close.' }]);
  const empty = await backend.decide(request, new AbortController().signal).then(() => new LlmDecisionBackend(async () => ({ text: '', structured: { choice: 'A', confidence: 0.9, reason: '', second: { choice: '', reason: '' } }, by: 'm' })).decide(request, new AbortController().signal));
  assert.deepEqual([empty.reason, empty.second], [undefined, undefined]);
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

test('4F2 failed: no model or an unknown answer is no "Unsure" either: the line names the causes of both tries', async () => {
  const none = company(() => ({ by: 'none' }));
  const a = await none.route({ title: 'Something' });
  assert.equal(a.assigneeId, 'ag_lukas');
  assert.match(none.lines(a.id)[0]!.text, /Placed by the rules with Lukas \(personal manager\) – the router did not answer twice \(no model answered\)\./);
  let n = 0;
  const odd = company(() => (n++ === 0 ? { by: 'b', outcome: 'unsure' } : { by: 'timeout' }));
  const b = await odd.route({ title: 'Something' });
  assert.match(odd.lines(b.id)[0]!.text, /did not answer twice \(unreadable answer, then timeout\)\./);
});

test('4F2 failed: the second try leaves out what failed the first, and its answer places the work', async () => {
  const h = company((request) => (request.avoid?.length ? { choice: h.label('Konrad')(request), confidence: 0.8, by: 'llm:other', reason: 'Konrad – GitHub is his.' } : { by: 'none', failed: ['codex-lean', 'model-a'] }));
  const task = await h.route({ title: 'Look at the GitHub issue' });
  assert.equal(h.asked.length, 2);
  assert.equal(h.asked[0]!.avoid, undefined);
  assert.deepEqual(h.asked[1]!.avoid, ['codex-lean', 'model-a']);
  assert.equal(task.assigneeId, 'ag_konrad');
  assert.match(h.lines(task.id)[0]!.text, /Konrad – GitHub is his\.$/);
});

test('6.1.40: on a slow PC, where every answer takes 40 s, eight tasks at once each get the router\'s pick', async () => {
  const ANSWER_MS = 40_000;
  const h = company((request) => (request.timeoutMs! < ANSWER_MS ? { by: 'timeout', failed: [request.avoid?.length ? 'model-b' : 'model-a'] }
    : { choice: h.label('Konrad')(request), confidence: 0.8, by: 'llm:model-b', reason: 'Konrad – GitHub is his.' }));
  const tasks = await Promise.all(Array.from({ length: 8 }, (_, i) => h.route({ title: `Look at GitHub issue ${i + 1}` })));
  assert.deepEqual(tasks.map((task) => task.assigneeId), Array(8).fill('ag_konrad'));
  for (const task of tasks) assert.equal(task.ledger.routed?.to, 'ag_konrad', 'a pick, not the rules');
  assert.equal(h.asked.length, 16, 'one short try and one patient try each');
  assert.deepEqual(h.asked.filter((request) => request.avoid).map((request) => request.avoid), Array(8).fill(['model-a']), 'the patient one asks another model');
});

test('4F2 failed: in a space with a lead the rules place it with that lead', async () => {
  const h = company(() => ({ by: 'timeout' }));
  h.org.add(agent('ag_mara', 'Mara', { role: 'Head of Shop', template: 'head', createdAt: 3, spaceId: 'sp_shop', instructions: SYSTEM_MD('Mara', 'I run the shop.') }));
  const task = await h.route({ title: 'Check the shop texts', spaceId: 'sp_shop' });
  assert.equal(h.asked.length, 2);
  assert.equal(task.assigneeId, 'ag_mara', 'never left without an owner');
  assert.match(h.lines(task.id)[0]!.text, /Placed by the rules with Mara \(lead of this space\) – the router did not answer twice \(timeout\)\.$/);
});

test('4F2 decision hub: no answer names what failed – a fixed way, the model of a routing way – and avoid skips the fixed way and passes the models on', async () => {
  const seen: Array<readonly string[] | undefined> = [];
  const lean = { id: 'codex-lean', available: () => true, decide: async (): Promise<DecisionResult> => { throw new Error('the ChatGPT plan gave no answer'); } };
  const routing = new LlmDecisionBackend(async (input) => { seen.push(input.exclude); throw Object.assign(new Error('structured runner: overloaded (model-a)'), { modelId: 'model-a' }); });
  const hub = new DecisionHub({ backends: [lean, routing] });
  const ask: DecisionRequest = { purpose: 'route', type: 'choice', question: 'Who?', options: ['a', 'b'] };
  const first = await hub.decide(ask);
  assert.equal(first.by, 'none');
  assert.deepEqual(first.failed, ['codex-lean', 'model-a']);
  let leanAsked = false;
  const hub2 = new DecisionHub({ backends: [{ ...lean, decide: async () => { leanAsked = true; return { confidence: 0, by: 'x' }; } }, routing] });
  await hub2.decide({ ...ask, avoid: first.failed });
  assert.equal(leanAsked, false, 'the fixed way that failed is skipped');
  assert.deepEqual(seen.at(-1), ['codex-lean', 'model-a'], 'the routing way leaves the failed models out');
  const odd = new DecisionHub({ backends: [new LlmDecisionBackend(async () => ({ text: '', structured: { choice: 'zzz', confidence: 0.9 }, by: 'model-b' }))] });
  assert.deepEqual((await odd.decide(ask)).failed, ['model-b'], 'an unreadable answer names its model');
});

test('decision hub: a "none" is marked as the model\'s answer; an unknown option is not; a deadline that ends the chain is logged', async () => {
  const warned: Array<[string, Record<string, unknown> | undefined]> = [];
  const log = { debug() {}, info() {}, warn: (message: string, data?: Record<string, unknown>) => { warned.push([message, data]); }, error() {} };
  let choice = NONE_OPTION;
  let hangs = false;
  const hub = new DecisionHub({ log: log as never, backends: [{ id: 'slow', available: () => true, decide: async () => (hangs ? new Promise<DecisionResult>(() => {}) : { choice, confidence: 0.3, by: 'slow' }) }] });
  const ask: DecisionRequest = { purpose: 'route', type: 'choice', question: 'Who?', options: ['a', 'b'] };
  assert.equal((await hub.decide(ask)).none, true, 'also when unsure of it');
  choice = 'somebody';
  assert.equal((await hub.decide(ask)).none, undefined);
  hangs = true;
  const alive = setTimeout(() => {}, 5_000); // the hub's deadline timer keeps no process running
  try {
    assert.equal((await hub.decide({ ...ask, timeoutMs: 20 })).by, 'timeout');
  } finally { clearTimeout(alive); }
  const [message, data] = warned.at(-1)!;
  assert.deepEqual([message, data?.purpose, data?.tried], ['decision timed out', 'route', ['slow']]);
});
