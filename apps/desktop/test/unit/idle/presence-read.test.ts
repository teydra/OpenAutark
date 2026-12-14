// Presence where it is read: agents.list (the tool) says each colleague's state – paused, working, open with its tasks, idle –;
// the `open` list of agent.activity (rpc/handlers/org.ts openWorkOf) names the agents stopped with work open; the wf
// terminal's agent lines say the same words.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { agentTools } from '../../../src/runtime/tools/builtin/agents.ts';
import { openWorkOf } from '../../../src/runtime/rpc/handlers/org.ts';
import { formatAgents } from '../../../src/runtime/wf-cli/format.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';

/** Lea: two open tasks · Mika: a running run · Max: paused · Ivo: nothing. */
function team() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  h.services.devices = { self: () => ({ id: 'dev_self', name: 'This PC', kind: 'pc', status: 'active', n: 1 }), list: () => [] } as never;
  (h.org as unknown as { spaces(): unknown[] }).spaces = () => [];
  h.org.add(agent('ag_ida', 'Ida'));
  for (const [id, name] of [['ag_mika', 'Mika'], ['ag_lea', 'Lea'], ['ag_ivo', 'Ivo']]) h.org.add(agent(id, name, { managerId: 'ag_ida' }));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_ida', status: 'paused' }));
  for (const title of ['Send the invoices', 'Book the room']) h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: HUMAN_ID });
  h.running.push({ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: h.clock.now() });
  return h;
}

test('agents.list: paused, working, open (with its tasks) and idle', async () => {
  const h = team();
  const tool = agentTools.find((entry) => entry.name === 'agents.list')!;
  const ctx = { agent: h.org.require('ag_ida'), services: h.services, runId: 'run_x', agentId: 'ag_ida' };
  const out = await (tool.run as (args: unknown, ctx: unknown) => Promise<{ content: Array<{ text?: string }> }>)({}, ctx);
  const listed = JSON.parse(out.content.map((part) => part.text ?? '').join('')) as Array<Record<string, unknown>>;
  const rows = new Map(listed.map((row) => [row.id, row]));
  assert.equal(rows.get('ag_max')?.status, 'paused');
  assert.equal(rows.get('ag_mika')?.status, 'working');
  assert.deepEqual([rows.get('ag_lea')?.status, rows.get('ag_lea')?.open], ['open', 2]);
  assert.deepEqual([rows.get('ag_ivo')?.status, rows.get('ag_ivo')?.open], ['idle', undefined]);
});

test('the open list of agent.activity and wf agents: only agents stopped with work open', () => {
  const h = team();
  assert.deepEqual(openWorkOf(h.services), [{ agentId: 'ag_lea', open: 2 }]);
  const lines = formatAgents(h.org.list(), (id) => id, h.running, openWorkOf(h.services), h.clock.now());
  const word = (name: string) => lines.find((line) => line.startsWith(`${name} · `))!.split(' · ');
  assert.ok(word('Mika').includes('working'));
  assert.ok(word('Max').includes('paused'));
  assert.ok(word('Ivo').includes('idle'));
  assert.ok(word('Lea').includes('open, not running (2 tasks)'));
});
