// "## Working with a person now" (context/writing-now.ts, gap b6 G2): colleagues' running turns for a chat with a person,
// across chats – also ones I am not in; never my own run, never an agents-only room; '' when none.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { WRITING_HEADER, WRITING_MAX, writingNowSection } from '../../../src/runtime/context/writing-now.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { agent, harness } from '../chat/harness.ts';

function office() {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_konrad', 'Konrad'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_konrad', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const agentsOnly = h.chats.create({ title: 'Ops', agentIds: ['ag_lukas', 'ag_konrad'], humans: false, createdBy: 'ag_lukas' });
  return { ...h, lukas, group, agentsOnly };
}

const run = (agentId: string, chats: string[], startedAt: number, runId = `run_${agentId}_${startedAt}`): AgentActivity =>
  ({ agentId, runId, conversationId: chats[0], note: 'Reading files', startedAt, chats }) as AgentActivity;

test('colleagues working for a chat with a person, across chats – not mine, not an agents-only room', () => {
  const o = office();
  const section = writingNowSection(o.services as never, 'ag_konrad', [
    run('ag_lukas', [o.lukas.id], Date.UTC(2026, 11, 20, 9, 5)),
    run('ag_paula', [o.group.id], Date.UTC(2026, 11, 20, 9, 7)),
    run('ag_konrad', [o.group.id], Date.UTC(2026, 11, 20, 9, 1)),
    run('ag_lukas', [o.agentsOnly.id], Date.UTC(2026, 11, 20, 9, 2)),
  ]);
  const lines = section.split('\n');
  assert.equal(lines[0], WRITING_HEADER);
  assert.match(lines[1], /I leave it to them or add only what is new/);
  assert.equal(lines.length, 4, section);
  assert.equal(lines[2], '- Lukas in a 1:1 with Alex, since 09:05', 'a chat I am not in counts too');
  assert.equal(lines[3], `- Paula in ${o.group.id} "Leadership", since 09:07`);
  assert.doesNotMatch(section, /Konrad|Ops|Reading files/, 'not my own run, no agents-only room, no step');
});

test('nobody at work → no section; at most WRITING_MAX colleagues; one line per colleague and chat', () => {
  const o = office();
  assert.equal(writingNowSection(o.services as never, 'ag_konrad', []), '');
  assert.equal(writingNowSection(o.services as never, 'ag_konrad', [run('ag_lukas', [o.agentsOnly.id], 1)]), '');
  const twice = writingNowSection(o.services as never, 'ag_konrad', [run('ag_lukas', [o.lukas.id], 1, 'a'), run('ag_lukas', [o.lukas.id], 2, 'b')]);
  assert.equal(twice.split('\n').length, 3, 'the same colleague in the same chat once');
  const many = Array.from({ length: WRITING_MAX + 2 }, (_, i) => {
    const id = `ag_x${i}`;
    o.org.add(agent(id, `X${i}`));
    return run(id, [o.lukas.id], 10 + i);
  });
  assert.equal(writingNowSection(o.services as never, 'ag_konrad', many).split('\n').length, 2 + WRITING_MAX);
});
