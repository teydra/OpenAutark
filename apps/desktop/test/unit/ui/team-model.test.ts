// Pure team view helpers (src/ui/team/model.ts): org tree with cycle safety, status lines and run item pairing
// (the archived list is a filter of the store's one agent list: one-source-16.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import { agentStatusLine, buildOrg, previewData, runEntries } from '../../../src/ui/team/model.ts';

function agent(id: string, patch: Partial<Agent> = {}): Agent {
  return {
    id, name: patch.name ?? id.toUpperCase(), role: 'Role', avatar: { kind: 'initials', value: id.slice(0, 2) }, mode: 'general',
    skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 0, updatedAt: 0,
    ...patch,
  };
}

test('buildOrg nests reports, orders siblings by name and survives cycles and archived managers', () => {
  const agents = [
    agent('m', { name: 'Manager' }),
    agent('x', { name: 'Xena', managerId: 'm' }),
    agent('y', { name: 'Yuri', managerId: 'm' }),
    agent('z', { name: 'Zed', managerId: 'gone' }), // manager missing → root
    agent('p', { name: 'P', managerId: 'q' }), // p ↔ q cycle
    agent('q', { name: 'Q', managerId: 'p' }),
    agent('old', { name: 'Old', archivedAt: 1 }),
    agent('r', { name: 'R', managerId: 'old' }), // archived manager → root
  ];
  const tree = buildOrg(agents);
  const roots = tree.map((entry) => entry.agent.id);
  assert.ok(roots.includes('m') && roots.includes('z') && roots.includes('r'));
  assert.ok(!roots.includes('old'));
  const manager = tree.find((entry) => entry.agent.id === 'm')!;
  assert.deepEqual(manager.reports.map((entry) => entry.agent.id), ['x', 'y']);
  // Every active agent appears exactly once.
  const seen: string[] = [];
  const walk = (entries: typeof tree) => { for (const entry of entries) { seen.push(entry.agent.id); walk(entry.reports); } };
  walk(tree);
  assert.deepEqual(seen.slice().sort(), ['m', 'p', 'q', 'r', 'x', 'y', 'z']);
});

test('status: working exactly while a run runs; the line says what its own run does (doingText), else Working, Paused or the role', () => {
  const idle = agent('a', { role: 'Video editor' });
  const live = { agentId: 'a', runId: 'run_1', note: 'rendering intro (2/5)', startedAt: 0 };
  assert.equal(agentStatusLine(idle, live, true), 'Rendering intro (2/5)');
  assert.equal(agentStatusLine(idle, { ...live, step: 'Reading a.pdf' }, true), 'Reading a.pdf', 'its step before its note – as the work view');
  assert.equal(agentStatusLine(idle, { ...live, note: '' }, true), 'Working');
  assert.equal(agentStatusLine(idle, undefined, true), 'Working', 'only parts of it run');
  assert.equal(agentStatusLine(idle, undefined, false), 'Video editor');
  assert.equal(agentStatusLine(agent('b', { status: 'paused' }), undefined, false), 'Paused');
});
