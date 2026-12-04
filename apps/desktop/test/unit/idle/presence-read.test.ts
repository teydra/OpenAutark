// Presence where it is read (round 04.12.2026, DESIGN P5): agents.list (the tool) says each colleague's state – paused, working,
// open with its tasks / next look / stuck since, idle –; the `open` list of agent.activity (rpc/handlers/org.ts openWorkOf) names
// the agents stopped with work open; the person's Resume (agents.update status 'idle') arms a check-in for work left open; the
// wf terminal's agent lines say the same words.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { openWorkOf, updateAgent } from '../../../src/runtime/rpc/handlers/org.ts';
import { armCheckIn, checkInOf, writeState } from '../../../src/runtime/idle/check-in.ts';
import { clock, formatAgents } from '../../../src/runtime/wf-cli/format.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Agent, AgentPatch } from '../../../src/shared/model/org.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';

const MIN = 60_000;

function world() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  h.services.devices = { self: () => ({ id: 'dev_self', name: 'This PC', kind: 'pc', status: 'active', n: 1 }), list: () => [] } as never;
  (h.org as unknown as { spaces(): unknown[] }).spaces = () => [];
  (h.org as unknown as { update(id: string, patch: AgentPatch): Agent }).update = (id, patch) => Object.assign(h.org.require(id), patch);
  h.org.add(agent('ag_ida', 'Ida'));
  for (const [id, name] of [['ag_mika', 'Mika'], ['ag_lea', 'Lea'], ['ag_tom', 'Tom'], ['ag_ivo', 'Ivo']]) h.org.add(agent(id, name, { managerId: 'ag_ida' }));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_ida', status: 'paused' }));
  const give = (assigneeId: string, title: string) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId, createdBy: HUMAN_ID });
  return { ...h, give };
}

/** Lea: two open tasks and a check-in at 09:30 · Tom: stuck since 08:10 · Mika: a running run · Max: paused · Ivo: nothing. */
function team() {
  const h = world();
  h.give('ag_lea', 'Send the invoices');
  h.give('ag_lea', 'Book the room');
  h.db.run('DELETE FROM wakes');
  armCheckIn(h.services.wakes, 'ag_lea', { dueAt: h.clock.now() + 30 * MIN, note: 'My last turn ended without <idle/>.' });
  writeState(h.services, 'ag_tom', { asks: 3, chain: 3, stuckAt: h.clock.now() - 50 * MIN });
  h.running.push({ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: h.clock.now() });
  return h;
}

async function listed(h: ReturnType<typeof team>) {
  const tool = agentTools.find((entry) => entry.name === 'agents.list')!;
  const ctx = { agent: h.org.require('ag_ida'), services: h.services, runId: 'run_x', agentId: 'ag_ida' };
  const out = await (tool.run as (args: unknown, ctx: unknown) => Promise<{ content: Array<{ text?: string }> }>)({}, ctx);
  return JSON.parse(out.content.map((part) => part.text ?? '').join('')) as Array<Record<string, unknown>>;
}

test('agents.list: paused, working, open (tasks, next look, stuck since) and idle', async () => {
  const rows = new Map((await listed(team())).map((row) => [row.id, row]));
  assert.equal(rows.get('ag_max')?.status, 'paused');
  assert.equal(rows.get('ag_mika')?.status, 'working');
  const lea = rows.get('ag_lea')!;
  assert.deepEqual([lea.status, lea.open, lea.nextLook, lea.stuck], ['open', 2, '09:30', undefined]);
  const tom = rows.get('ag_tom')!;
  assert.deepEqual([tom.status, tom.open, tom.stuck], ['open', 0, 'since 08:10'], 'stuck says since when');
  const ivo = rows.get('ag_ivo')!;
  assert.deepEqual([ivo.status, ivo.open], ['idle', undefined]);
});

test('the open list of agent.activity: only agents stopped with work open', () => {
  const h = team();
  assert.deepEqual(openWorkOf(h.services), [
    { agentId: 'ag_lea', open: 2, nextLookAt: h.clock.now() + 30 * MIN },
    { agentId: 'ag_tom', open: 0, stuck: h.clock.now() - 50 * MIN },
  ]);
});

test('the person\'s Resume with work open arms a check-in; a Resume with nothing open arms none', () => {
  const h = world();
  const ctx = { services: h.services } as unknown as HandlerContext;
  h.give('ag_ivo', 'Answer the comments');
  h.db.run('DELETE FROM wakes');
  h.org.require('ag_ivo').status = 'paused';
  h.org.require('ag_mika').status = 'paused';
  assert.equal(checkInOf(h.services.wakes, 'ag_ivo'), undefined);
  updateAgent({ id: 'ag_ivo', patch: { status: 'idle' } }, ctx, HUMAN_ID);
  assert.equal(h.org.require('ag_ivo').status, 'idle');
  assert.equal(checkInOf(h.services.wakes, 'ag_ivo')?.at, h.clock.now(), 'a check-in now: the person said go on');
  updateAgent({ id: 'ag_mika', patch: { status: 'idle' } }, ctx, HUMAN_ID);
  assert.equal(checkInOf(h.services.wakes, 'ag_mika'), undefined, 'nothing open: nothing armed');
  updateAgent({ id: 'ag_ivo', patch: { name: 'Ivo' } }, ctx, HUMAN_ID); // an edit that is no Resume
});

test('wf agents say the same words', () => {
  const h = team();
  const agents = h.org.list().filter((entry) => entry.managerId === 'ag_ida' || entry.id === 'ag_ida');
  const lines = formatAgents(agents, (id) => id, h.running, openWorkOf(h.services), h.clock.now());
  const word = (name: string) => lines.find((line) => line.startsWith(`${name} · `))!.split(' · ');
  assert.ok(word('Mika').includes('working'));
  assert.ok(word('Max').includes('paused'));
  assert.ok(word('Ivo').includes('idle'));
  assert.ok(word('Lea').some((part) => part === `open, not running (2 tasks, next look ${clock(h.clock.now() + 30 * MIN, h.clock.now())})`)); // the terminal's own clock
  assert.ok(word('Tom').some((part) => /^stuck since \d\d:\d\d$/.test(part)));
});
