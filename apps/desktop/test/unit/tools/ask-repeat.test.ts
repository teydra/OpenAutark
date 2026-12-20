// Audit 20.12.2026 (one question asked up to 11 times): tasks.add refuses an ask whose words match one any agent put to the
// same person in the last 7 days – answered or dropped too – and names the earlier one (tools/builtin/tasks.ts askedBefore).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { agent, harness } from '../chat/harness.ts';

test('the same question to the same person within 7 days is refused with the earlier one; after 7 days it may be asked', async () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_jonas', 'Jonas'));
  h.services.runs = { item: () => undefined } as never;
  (h.services as RuntimeServices).settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const chat = h.chats.create({ agentIds: ['ag_ida', 'ag_jonas'], createdBy: HUMAN_ID });
  const run = async (agentId: string, args: Record<string, unknown>) => {
    const ctx: ToolContext = { agent: h.org.get(agentId)!, runId: 'run_1', conversationId: chat.id, mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} };
    const out = await taskTools.find((tool) => tool.name === name(args))!.run(args as never, ctx);
    return { error: out.isError === true, text: String((out.content[0] as { text?: string }).text) };
  };
  const name = (args: Record<string, unknown>) => ('ask' in args ? 'tasks.add' : 'tasks.update');
  const ask = (title: string) => ({ title, for: 'person', notes: 'The release needs a stop until the audit fixes are in; with yes I set it.', ask: { type: 'confirm' } });

  const first = await run('ag_ida', ask('Soll ich den Release-Lock setzen?'));
  assert.equal(first.error, false, first.text);
  const id = (JSON.parse(first.text) as { taskId: string }).taskId;
  assert.equal((await run('ag_ida', { id, status: 'dropped', result: 'Not needed today.' })).error, false);

  const again = await run('ag_jonas', ask('soll ich den release lock setzen'));
  assert.equal(again.error, true, 'another agent, other case and punctuation: still the same question');
  assert.match(again.text, new RegExp(`^Already asked: ${id} "Soll ich den Release-Lock setzen\\?" \\(dropped\\)`));
  assert.equal((await run('ag_ida', ask('Soll ich den Build-Lock setzen?'))).error, false, 'another question goes through');

  h.clock.advance(8 * 86_400_000);
  assert.equal((await run('ag_jonas', ask('Soll ich den Release-Lock setzen?'))).error, false, 'after 7 days it may be asked again');
});
