// KI-Texte 02.12.2026 (runtime/texts/tasks.ts): a task from Autark – shipped or brought by the text feed – becomes one task
// of the Manager, once, marked "From Autark", with the paragraph that says where it comes from; it reaches a company that
// existed when it was published and an app inside its version window; a wrong sum or no Manager gives nothing (tried again).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Agent } from '../../../src/shared/model/org.ts';
import { securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import { FEED_FRAME, FEED_ORIGIN, FEED_REPORT, giveFeedTasks, taskParts } from '../../../src/runtime/texts/tasks.ts';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { Texts } from '../../../src/runtime/texts/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';

const DAY = 24 * 60 * 60_000;

function setup(options: { app?: string; born?: string } = {}) {
  const { dir, cleanup } = tempDir('feed-tasks-');
  const resources = path.join(dir, 'resources');
  const data = path.join(dir, 'data');
  mkdirSync(path.join(resources, 'tasks'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const db = memoryDb();
  const time = clock();
  time.set(Date.parse('2026-12-10T10:00:00Z'));
  const log = new MemoryLogger();
  const app = options.app ?? '0.3.28';
  const texts = new Texts({ resources, data, app, kv: new KvRepo(db), now: () => time.now(), log });
  const manifest: { format: 1; texts: Record<string, unknown>; tasks: Record<string, unknown> } = { format: 1, texts: {}, tasks: {} };
  const ship = (rel: string, text: string, extra: Record<string, unknown> = {}) => {
    writeFileSync(path.join(resources, ...rel.split('/')), text);
    manifest.tasks[rel] = { v: 1, sha256: sha256(text), date: rel.slice('tasks/'.length, 'tasks/'.length + 10), ...extra };
    writeFileSync(path.join(resources, 'texts.json'), JSON.stringify(manifest));
  };
  let agents: Agent[] = [{ id: 'ag_boss', name: 'Mia', template: 'manager', createdAt: Date.parse(`${options.born ?? '2026-11-01'}T09:00:00Z`) } as Agent];
  const created: Array<{ input: Record<string, unknown>; options: Record<string, unknown> }> = [];
  const s = {
    db, clock: time, log, paths: { resources, data }, host: { app: { version: app } }, texts,
    org: { list: () => agents, get: (id: string) => agents.find((agent) => agent.id === id) },
    tasks: { create: (input: Record<string, unknown>, opts: Record<string, unknown>) => { created.push({ input, options: opts }); return { id: `task_${created.length}` }; } },
  } as unknown as Parameters<typeof giveFeedTasks>[0];
  const setSecurity = (next: SecuritySettings) => { (s as { security?: unknown }).security = { current: () => next }; };
  return { s, ship, created, time, log, cleanup, setSecurity, setAgents: (next: Agent[]) => { agents = next; } };
}

test('a task\'s title is its first "# " line, the rest is its brief', () => {
  assert.deepEqual(taskParts('<!-- note -->\n# Check the new standard\n\nCompare each agent\'s own copy.'), { title: 'Check the new standard', brief: 'Compare each agent\'s own copy.' });
  assert.deepEqual(taskParts('Just a line'), { title: 'Just a line', brief: '' });
});

test('a task published after the company began reaches the Manager once, marked From Autark, with where it comes from', (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.ship('tasks/2026-12-03-check-standard.md', '# Check the new standard\nCompare each agent\'s own copy with it.');
  giveFeedTasks(f.s);
  giveFeedTasks(f.s);
  assert.equal(f.created.length, 1, 'once');
  const [{ input, options }] = f.created;
  assert.equal(input.title, 'Check the new standard');
  assert.equal(input.assigneeId, 'ag_boss');
  assert.deepEqual(input.origin, FEED_ORIGIN);
  assert.ok(String(input.notes).startsWith(FEED_FRAME) && String(input.notes).endsWith('Compare each agent\'s own copy with it.'));
  assert.equal(options.clientId, 'feed:tasks/2026-12-03-check-standard.md');
});

test('a task the Manager brought from the PC it lived on before is not given again there', (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.ship('tasks/2026-12-03-check-standard.md', '# Check the new standard\nCompare each agent\'s own copy with it.');
  f.ship('tasks/2026-12-04-next.md', '# The next one');
  // as the sync writes it: the row without its client id, and no record of the giving
  const at = f.time.now();
  new TaskRepo(f.s.db).insert({
    id: '1.2.7', kind: 'todo', title: 'Check the new standard', notes: '', status: 'done', assigneeKind: 'agent', assigneeId: 'ag_boss', createdBy: 'system',
    origin: FEED_ORIGIN, priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: at, updatedAt: at,
  } as unknown as Task);
  giveFeedTasks(f.s);
  giveFeedTasks(f.s);
  assert.deepEqual(f.created.map((item) => item.input.title), ['The next one'], 'the one that came along is enough, a new one is given as ever');
});

test('a company set up after the task was published, or an app outside its window, never gets it', (t) => {
  const young = setup({ born: '2026-12-05' });
  t.after(young.cleanup);
  young.ship('tasks/2026-12-03-check-standard.md', '# Old news');
  giveFeedTasks(young.s);
  assert.equal(young.created.length, 0, 'a new install does not get the old tasks');
  const old = setup({ app: '0.3.29' });
  t.after(old.cleanup);
  old.ship('tasks/2026-12-03-only-28.md', '# For 0.3.28 only', { minApp: '0.3.28', maxApp: '0.3.28' });
  old.ship('tasks/2026-12-04-from-29.md', '# From 0.3.29', { minApp: '0.3.29' });
  giveFeedTasks(old.s);
  assert.deepEqual(old.created.map((item) => item.input.title), ['From 0.3.29']);
});

test('a wrong sum or no Manager gives nothing now; the task comes once the Manager is there', (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.ship('tasks/2026-12-03-check.md', '# Check');
  writeFileSync(path.join(f.s.paths.resources, 'tasks', '2026-12-03-check.md'), '# Changed on disk');
  giveFeedTasks(f.s);
  assert.equal(f.created.length, 0);
  assert.ok(f.log.entries.some((entry) => entry.message === 'task from Autark not given'));
  f.ship('tasks/2026-12-03-check.md', '# Check');
  f.setAgents([]);
  giveFeedTasks(f.s);
  assert.equal(f.created.length, 0, 'no Manager');
  f.setAgents([{ id: 'ag_boss', name: 'Mia', template: 'manager', createdAt: f.time.now() - 30 * DAY } as Agent]);
  giveFeedTasks(f.s);
  assert.equal(f.created.length, 1);
});

test('a task with conditions waits until they hold here; with feedback allowed the brief asks for the outcome', (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.ship('tasks/2026-12-03-trust.md', '# Trust only', { needs: ['trust', 'feedback'] });
  f.ship('tasks/2026-12-04-odd.md', '# Unknown condition', { needs: ['moonlight'] });
  giveFeedTasks(f.s);
  f.setSecurity({ ...securityDefaults('trust'), feedback: 'no' });
  giveFeedTasks(f.s);
  assert.equal(f.created.length, 0, 'no settings, then feedback off');
  f.setSecurity(securityDefaults('trust'));
  giveFeedTasks(f.s);
  assert.deepEqual(f.created.map((item) => item.input.title), ['Trust only'], 'an unknown condition is never given');
  assert.ok(String(f.created[0]!.input.notes).endsWith(FEED_REPORT));
});

test('a task that does not need feedback asks for no report, even where feedback may go', (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.setSecurity(securityDefaults('trust'));
  f.ship('tasks/2026-12-03-plain.md', '# Plain', { needs: ['trust'] });
  giveFeedTasks(f.s);
  assert.deepEqual(f.created.map((item) => item.input.title), ['Plain']);
  assert.ok(!String(f.created[0]!.input.notes).includes(FEED_REPORT), 'no feedback.report line');
});
