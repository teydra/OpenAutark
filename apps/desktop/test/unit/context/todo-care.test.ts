// "## To-dos I keep current" (context/todo-care.ts): a person's to-do left open is told to the one agent who keeps it – its
// maker, else the person's own side –, never to another person's agent, and not again every turn.
// Owns: these assertions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { todoCareSection, TODO_CARE_HEADER } from '../../../src/runtime/context/todo-care.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { peopleRig } from '../people/rig.ts';

const DAY = 86_400_000;

async function setup() {
  const r = peopleRig();
  const mira = (await r.join('Mira')).person.id;
  r.org.add(agent('ag_mia', 'Mia', { spaceId: 'sp_company', managerId: mira }));
  const s = r.services as RuntimeServices;
  const clock = s.clock as unknown as { advance(ms: number): void };
  const later = (days: number) => clock.advance(days * DAY);
  const section = (agentId: string) => {
    const out = todoCareSection(s, agentId, 'UTC');
    return out === '' ? '' : out.text;
  };
  const ids = (agentId: string) => section(agentId).split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).split(' · ')[0]).sort();
  /** The turn holds the section: it counts as told. */
  const read = (agentId: string) => {
    const out = todoCareSection(s, agentId, 'UTC');
    return out === '' ? undefined : out.given();
  };
  const todo = (title: string, extra: Record<string, unknown> = {}) => s.tasks.create({ title, assigneeKind: 'human', createdBy: HUMAN_ID, ...extra });
  return { r, s, mira, later, section, ids, read, todo };
}

const sorted = (...tasks: Array<{ id: string }>) => tasks.map((task) => task.id).sort();

test('two people: each old to-do reaches its own keeper only; the assistant hears of a colleague\'s one a week later', async () => {
  const h = await setup();
  const mine = h.todo('Renew the domain');
  const made = h.todo('Pick a logo', { createdBy: 'ag_research' });
  const hers = h.todo('Check the menu', { assigneeId: h.mira, createdBy: h.mira });
  const forHer = h.todo('Order the flour', { assigneeId: h.mira, createdBy: 'ag_mia' });
  for (const id of ['ag_manager', 'ag_research', 'ag_secret', 'ag_mia']) assert.equal(h.section(id), '', `fresh: nothing for ${id}`);
  h.later(8);
  assert.deepEqual(h.ids('ag_manager'), sorted(mine));
  assert.deepEqual(h.ids('ag_research'), sorted(made));
  assert.deepEqual(h.ids('ag_mia'), sorted(hers, forHer));
  assert.equal(h.section('ag_secret'), '', 'an agent that keeps nothing hears nothing');
  assert.match(h.section('ag_manager'), new RegExp(`^${TODO_CARE_HEADER}\\n`));
  assert.match(h.section('ag_manager'), /Renew the domain · for .* · their own · open 8 days, unchanged 8$/m);
  assert.match(h.section('ag_research'), /Pick a logo · for .* · from me ·/);
  assert.doesNotMatch(h.section('ag_manager') + h.section('ag_research') + h.section('ag_secret'), /menu|flour|Mira/);
  assert.doesNotMatch(h.section('ag_mia'), /domain|logo/);
  h.later(7);
  assert.deepEqual(h.ids('ag_manager'), sorted(mine, made), 'the maker did nothing for a week: the assistant hears of it too');
  assert.doesNotMatch(h.section('ag_manager'), /menu|flour/);
});

test('an archived or paused maker keeps nothing: the person\'s assistant does', async () => {
  const h = await setup();
  const made = h.todo('Pick a logo', { createdBy: 'ag_research' });
  h.later(8);
  h.r.org.add(agent('ag_research', 'Research', { managerId: 'ag_manager', status: 'paused' }));
  assert.equal(h.section('ag_research'), '');
  assert.deepEqual(h.ids('ag_manager'), sorted(made));
});

test('a maker that may no longer work with a colleague hears nothing of their to-do, and nobody outside gets it', async () => {
  const h = await setup();
  const forHer = h.todo('Order the flour', { assigneeId: h.mira, createdBy: 'ag_mia' });
  h.later(8);
  assert.deepEqual(h.ids('ag_mia'), sorted(forHer));
  h.r.org.add(agent('ag_mia', 'Mia', { spaceId: 'sp_private' }));
  h.later(8);
  for (const id of ['ag_mia', 'ag_manager', 'ag_research', 'ag_secret']) assert.equal(h.section(id), '', id);
});

test('still needed: a time ahead, waiting, "Only me", a question without answer and a fresh line are left alone', async () => {
  const h = await setup();
  const now = () => h.s.clock.now();
  h.todo('Dentist', { at: now() + 40 * DAY });
  h.todo('Secret plan', { private: true });
  const waits = h.todo('Wait for the parcel');
  h.s.tasks.update(waits.id, { status: 'waiting', waitingOn: { on: 'who', who: 'ag_research', why: 'it' } }, HUMAN_ID);
  const asked = h.todo('Which colour?', { createdBy: 'ag_research', widget: { type: 'choice', question: 'Which colour?', options: ['red', 'blue'] } });
  const talked = h.todo('Book the room', { createdBy: 'ag_research' });
  h.later(8);
  h.s.chats.send({ conversationId: threadId(h.s, talked.id), authorId: 'ag_research', authorKind: 'agent', body: 'Do you still need the room?' });
  assert.equal(h.section('ag_manager'), '');
  assert.equal(h.section('ag_research'), '');
  h.later(31);
  const late = h.section('ag_research');
  assert.deepEqual(h.ids('ag_research'), sorted(asked, talked), 'a month without an answer: once more, to drop it if moot');
  assert.match(late, /asked, no answer$/m);
  assert.match(late, /I don't ask again/);
  assert.doesNotMatch(late, /Dentist|parcel|Secret/);
});

test('told once, not again every turn; a week later again; an answer that never came takes the mark back; a restart keeps it', async () => {
  const h = await setup();
  const mine = h.todo('Renew the domain');
  h.later(8);
  h.read('ag_manager')!(); // the model never answered
  assert.deepEqual(h.ids('ag_manager'), sorted(mine));
  h.read('ag_manager');
  for (let turn = 0; turn < 5; turn++) assert.equal(h.section('ag_manager'), '');
  h.later(6);
  assert.equal(h.section('ag_manager'), '');
  assert.equal(todoCareSection({ ...h.s }, 'ag_manager', 'UTC'), '', 'the mark is stored, not held in memory');
  assert.ok(h.s.db.all('SELECT 1 FROM kv WHERE ns = ?', ['todo-care']).length, 'it stands in the database');
  h.later(2);
  assert.deepEqual(h.ids('ag_manager'), sorted(mine));
});

test('checked as still needed with a fact, or closed: it leaves the list; a dropped one keeps its reason', async () => {
  const h = await setup();
  (h.s as { settings: unknown }).settings = new SettingsStore({ db: h.s.db, bus: h.s.bus, clock: h.s.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const keep = h.todo('Renew the domain');
  const moot = h.todo('Buy stamps');
  h.later(8);
  const chat = h.s.chats.create({ agentIds: ['ag_manager'], createdBy: HUMAN_ID });
  const ctx: ToolContext = {
    agent: h.s.org.get('ag_manager')!, runId: 'run_1', conversationId: chat.id, mode: 'general',
    services: h.s, signal: new AbortController().signal, status: () => {},
  };
  const save = async (args: Record<string, unknown>) => {
    const out = await taskTools.find((tool) => tool.name === 'tasks.save')!.run(args as never, ctx);
    assert.notEqual(out.isError, true, String((out.content[0] as { text?: string }).text));
  };
  await save({ id: keep.id, fact: 'Checked: still needed.' });
  await save({ id: moot.id, status: 'dropped', result: 'Already bought.' });
  assert.equal(h.section('ag_manager'), '');
  assert.match(h.s.tasks.get(moot.id)!.result?.summary ?? '', /Already bought\./);
  h.later(8);
  assert.deepEqual(h.ids('ag_manager'), sorted(keep), 'left open again for a week, it comes back; the dropped one does not');
});

test('the section is in the agent\'s turn context once', async () => {
  const h = await setup();
  (h.s as { settings: unknown }).settings = new SettingsStore({ db: h.s.db, bus: h.s.bus, clock: h.s.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  h.todo('Renew the domain');
  h.later(8);
  const section = () => volatileSections(h.s, { agent: h.s.org.get('ag_manager')! } as never).find((entry) => entry.name === 'todo-care');
  const first = section();
  assert.match(first!.text, /Renew the domain/);
  assert.equal(first!.once, true);
  first!.given!();
  assert.equal(section(), undefined);
});

test('a question asked with chat.send counts once the person can see it, also for a part of a quest', async () => {
  const h = await setup();
  (h.s as { settings: unknown }).settings = new SettingsStore({ db: h.s.db, bus: h.s.bus, clock: h.s.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const quest = h.todo('Plan the fair', { createdBy: 'ag_research' });
  const part = h.todo('Book the stand', { createdBy: 'ag_research', parentId: quest.id });
  const single = h.todo('Order the flyers', { createdBy: 'ag_research' });
  h.later(8);
  assert.match(h.section('ag_research'), /with @ and their name so they see it/);
  const chat = h.s.chats.create({ agentIds: ['ag_research'], createdBy: HUMAN_ID });
  const ctx: ToolContext = {
    agent: h.s.org.get('ag_research')!, runId: 'run_1', conversationId: chat.id, mode: 'general',
    services: h.s, signal: new AbortController().signal, status: () => {},
  };
  const send = async (to: string, text: string) => {
    const out = await chatTools.find((tool) => tool.name === 'chat.send')!.run({ to, text } as never, ctx);
    assert.notEqual(out.isError, true, String((out.content[0] as { text?: string }).text));
  };
  await send(single.id, 'Still needed?'); // mentions nobody: they never see it
  assert.doesNotMatch(h.section('ag_research'), /asked, no answer/);
  await send(single.id, '@CEO are the flyers still needed?');
  await send(part.id, '@CEO is the stand still needed?');
  h.later(8);
  assert.deepEqual(h.ids('ag_research'), [], 'both questions are out: not asked again (a quest itself is no to-do)');
  h.later(23);
  const late = h.section('ag_research');
  assert.match(late, /Book the stand .* · asked, no answer$/m);
  assert.match(late, /Order the flyers .* · asked, no answer$/m);
  // They answer in its chat: the part is touched, not waiting on them any more.
  h.s.chats.send({ conversationId: threadId(h.s, part.id), authorId: HUMAN_ID, authorKind: 'human', body: 'Yes, keep it.' });
  assert.doesNotMatch(h.section('ag_research'), /Book the stand/);
  h.later(8);
  assert.match(h.section('ag_research'), /Book the stand(?!.*asked).*$/m);
});

test('a question about a part that stands in its quest\'s chat, from before the part had its own, still counts, and so does the answer there', async () => {
  const h = await setup();
  (h.s as { settings: unknown }).settings = new SettingsStore({ db: h.s.db, bus: h.s.bus, clock: h.s.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const quest = h.todo('Plan the fair', { createdBy: 'ag_research' });
  const part = h.todo('Book the stand', { createdBy: 'ag_research', parentId: quest.id });
  const there = threadId(h.s, quest.id);
  h.later(8);
  h.s.chats.send({ conversationId: there, authorId: 'ag_research', authorKind: 'agent', body: 'Is the stand still needed?', taskId: part.id });
  h.later(8);
  assert.deepEqual(h.ids('ag_research'), [], 'asked: not again after a week');
  h.later(23);
  assert.match(h.section('ag_research'), /Book the stand .* · asked, no answer$/m);
  h.s.chats.send({ conversationId: there, authorId: HUMAN_ID, authorKind: 'human', body: 'Yes, keep it.' });
  assert.doesNotMatch(h.section('ag_research'), /Book the stand .*asked/);
});

function threadId(s: RuntimeServices, taskId: string): string {
  return threadOf(s as never, taskId, 'ag_research').id;
}
