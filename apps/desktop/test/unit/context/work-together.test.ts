// The standard as sent to new and continuing agents, and real task waits as seen across a lead's work.
// Owns: these checks only. No engines, live companies or human messages.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { signFullAutark, endFullAutark } from '../../../src/runtime/security/full-autark.ts';
import { recordStart, standingHash, standingNews, standingOf, startOf } from '../../../src/runtime/agents/stable-delta.ts';
import { workTogether } from '../../../src/runtime/context/work-together.ts';
import type { Task, TaskView } from '../../../src/shared/model/tasks.ts';

const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];
const WHY = 'What led them to say that?';
const ACROSS = 'Across jobs (already waiting';

function setup() {
  const f = fixture();
  const read = (agent = f.manager, thread?: string) => f.context.prompt({ agent, thread, mode: VIDEO_MODE, route: route() });
  const sign = () => signFullAutark(f.services, DRAWN, f.clock.now());
  return { ...f, read, sign };
}

test('the reason and its scope reach fresh workers and leads; only the lead paces choices across jobs', () => {
  const f = setup();
  const worker = f.read(f.vid).stable;
  const lead = f.read().stable;
  for (const text of [worker, lead]) {
    assert.ok(text.includes(WHY));
    assert.match(text, /A clear request I follow\. A thought is an idea to test, not an order/);
    assert.match(text, /Only what depends on it waits/);
    assert.match(text, /reason and its scope/);
  }
  assert.match(lead, /One choice, one answer/);
  assert.match(lead, /A better model changes what I can do, not what I may do/);
  assert.doesNotMatch(worker, /One choice, one answer/);
});

test('a continuing default session hears the change once; a replacement standard stays the agent’s own', () => {
  const f = setup();
  const key = { agentId: f.vid.id, conversationId: 'main', engine: 'codex' as const };
  const now = standingOf(f.read(f.vid).stableSections!);
  recordStart(f.db, key, 'ref', { ...now, how: now.how.replace(WHY, 'An earlier introduction.') }, f.clock.now());
  const start = startOf(f.db, key, 'ref');
  assert.ok(standingNews(now, start, undefined).includes(WHY));
  assert.equal(standingNews(now, start, standingHash(now)), '');
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way.\n\n## My role\nEditor.' });
  assert.match(f.read(own).stable, /My own way/);
  assert.ok(!f.read(own).stable.includes(WHY));
});

function studio() {
  const f = setup();
  const me = f.manager.id;
  const quest = (title: string) => f.tasks.create({ kind: 'quest', title, assigneeKind: 'agent', assigneeId: me, createdBy: 'human' });
  const offer = quest('Offer');
  const launch = quest('Launch');
  const ask = f.tasks.create({ title: 'Choose a licence', parentId: offer.id, assigneeKind: 'human', createdBy: me });
  const work = (title: string, parentId: string, assigneeId: string, dependsOn?: string[]) =>
    f.tasks.create({ title, parentId, assigneeKind: 'agent', assigneeId, createdBy: me, dependsOn });
  const price = work('Price', offer.id, me, [ask.id]);
  const rights = work('Usage rights', launch.id, f.vid.id, [ask.id]);
  const form = work('Test form', launch.id, me);
  return { ...f, me, offer, launch, ask, price, rights, form };
}

test('two jobs, one decision across quests; other work can finish without a reply, then one answer serves both', () => {
  const f = studio();
  const live = () => f.read().volatile;
  assert.ok(!live().includes(ACROSS));
  f.sign();
  const line = live().split('\n').filter((s) => s.startsWith("- Person's to-do "));
  assert.equal(line.length, 1);
  assert.ok(line[0].includes(f.ask.id) && line[0].includes('2 waiting'));
  for (const id of [f.price.id, f.rights.id]) assert.ok(line[0].includes(id));
  assert.ok(live().includes('Also open for me: ' + f.form.id));
  assert.ok(!f.read(f.manager, 'split:part').volatile.includes(ACROSS));
  assert.ok(!f.read(f.vid).volatile.includes(ACROSS));
  endFullAutark(f.services, f.clock.now());
  assert.ok(!live().includes(ACROSS));
  f.sign();
  const state = () => [f.price, f.rights].map((t) => f.tasks.get(t.id)?.status);
  f.tasks.finish(f.form.id, { status: 'done', summary: 'Form checked' }, f.me);
  assert.deepEqual(state(), ['waiting', 'waiting']);
  assert.ok(!live().includes('Also open for me:'));
  assert.ok(live().includes(ACROSS));
  f.tasks.finish(f.ask.id, { status: 'done', summary: 'Standard licence' }, 'human');
  assert.deepEqual(state(), ['open', 'open']);
  assert.ok(!live().includes(ACROSS));
});

test('scoped, capped facts: distinct waits stay distinct, no private, paused, scheduled or unrelated jobs', () => {
  const f = studio();
  const now = f.clock.now();
  const q = f.tasks.get(f.offer.id)!;
  const wait = (id: string, who: string): Task => ({ ...f.price, id, waitingOn: { on: 'who', who, why: 'Need a decision', since: now } });
  const show = (steps: Task[], parent: TaskView = q) => workTogether([{ ...parent, steps }], [], f.me, now);
  const a = wait('first', 'human');
  const b = wait('second', 'human');
  assert.deepEqual(show([a], { ...q, assigneeId: f.vid.id }), []);
  assert.deepEqual(show([a], { ...q, private: true }), []);
  assert.deepEqual(show([{ ...a, private: true }, { ...b, at: now + 1 }, wait('team', f.vid.id),
    { ...a, waitingOn: { on: 'paused', why: 'Stopped', since: now } }, { ...f.ask, private: true }, f.price]), []);
  assert.deepEqual(show([{ ...f.ask, assigneeKind: 'team' }, f.price]), [], 'not yet assigned to anyone');
  assert.match(show([{ ...f.ask, assigneeId: undefined }, f.price]).join(' '), /1 waiting/);
  const lines = show([a, b, wait('third', 'per_12345678'), wait('fourth', 'human'), { ...f.form, at: now + 1 }]);
  assert.equal(lines.length, 4);
  assert.match(lines.join(' '), /first.*second.*third/);
  assert.doesNotMatch(lines.join(' '), /fourth|Also open/);
});
