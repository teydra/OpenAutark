// Pure team view helpers (src/ui/team/model.ts): org tree with cycle safety and "most used" ranking, grouping by
// space, status lines, search, the archived list and run item pairing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, Space } from '../../../src/shared/model/org.ts';
import type { Member } from '../../../src/shared/model/chat.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import type { OrgEntry } from '../../../src/ui/team/model.ts';
import {
  activeSpace, agentStatusLine, applyArchived, buildOrg, countReports, effectiveStatus, groupBySpace, interactionScores, matchesAgent, previewData,
  reportSpace, runEntries, teamHeadline,
} from '../../../src/ui/team/model.ts';

const NOW = Date.UTC(2026, 9, 18, 12);
const DAY = 86_400_000;

function agent(id: string, patch: Partial<Agent> = {}): Agent {
  return {
    id, name: patch.name ?? id.toUpperCase(), role: 'Role', avatar: { kind: 'initials', value: id.slice(0, 2) }, mode: 'general',
    skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 0, updatedAt: 0,
    ...patch,
  };
}

function member(memberId: string, kind: Member['kind']): Member {
  return { conversationId: 'c', memberId, kind, role: 'member', readSeq: 0, joinedAt: 0 };
}

function chat(members: Member[], lastMessageAt: number): Pick<ConversationSummary, 'members' | 'lastMessageAt' | 'createdAt'> {
  return { members, lastMessageAt, createdAt: 0 };
}

test('interactionScores: only chats with the human count, recent chats weigh more', () => {
  const scores = interactionScores([
    chat([member('human', 'human'), member('a', 'agent')], NOW),
    chat([member('human', 'human'), member('b', 'agent')], NOW - 60 * DAY),
    chat([member('a', 'agent'), member('c', 'agent')], NOW), // agent-only room: ignored
    chat([member('human', 'human'), { ...member('c', 'agent'), leftAt: 1 }], NOW), // left: ignored
  ], NOW);
  assert.ok((scores.get('a') ?? 0) > (scores.get('b') ?? 0));
  assert.ok((scores.get('b') ?? 0) > 0);
  assert.equal(scores.get('c'), undefined);
});

test('buildOrg nests reports, ranks siblings by score and survives cycles and archived managers', () => {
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
  const tree = buildOrg(agents, new Map([['y', 5]]));
  const roots = tree.map((entry) => entry.agent.id);
  assert.ok(roots.includes('m') && roots.includes('z') && roots.includes('r'));
  assert.ok(!roots.includes('old'));
  const manager = tree.find((entry) => entry.agent.id === 'm')!;
  assert.deepEqual(manager.reports.map((entry) => entry.agent.id), ['y', 'x']); // score first
  assert.equal(countReports(manager), 2);
  // Every active agent appears exactly once.
  const seen: string[] = [];
  const walk = (entries: typeof tree) => { for (const entry of entries) { seen.push(entry.agent.id); walk(entry.reports); } };
  walk(tree);
  assert.deepEqual(seen.slice().sort(), ['m', 'p', 'q', 'r', 'x', 'y', 'z']);
});

test('groupBySpace: space-less roots first, then one group per active space in order', () => {
  const spaces: Space[] = [
    { id: 'sp_b', name: 'Brand', kind: 'brand', sort: 2, createdAt: 0 },
    { id: 'sp_a', name: 'Company', kind: 'company', sort: 1, createdAt: 0 },
    { id: 'sp_old', name: 'Old', kind: 'custom', sort: 0, createdAt: 0, archivedAt: 1 },
  ];
  const tree = buildOrg([agent('a', { spaceId: 'sp_a' }), agent('b', { spaceId: 'sp_b' }), agent('c'), agent('d', { spaceId: 'sp_old' })]);
  const groups = groupBySpace(tree, spaces);
  assert.deepEqual(groups.map((group) => group.space?.id ?? null), [null, 'sp_a', 'sp_b']);
  assert.deepEqual(groups[0].entries.map((entry) => entry.agent.id).sort(), ['c', 'd'], 'archived space = no space');
  assert.deepEqual(groupBySpace(buildOrg([agent('m')]), []).map((group) => [group.space, group.entries.length]), [[undefined, 1]]);
  assert.deepEqual(groupBySpace([], spaces), []);
});

test('groupBySpace: only roots are grouped – reports always stay under their manager, whatever their space', () => {
  const spaces: Space[] = [
    { id: 'sp_priv', name: 'Private', kind: 'private', sort: 0, createdAt: 0 },
    { id: 'sp_brand', name: 'Personal brand', kind: 'brand', sort: 1, createdAt: 0 },
  ];
  const ids = (entries: OrgEntry[]) => entries.map((entry) => entry.agent.id);
  const tree = buildOrg([
    agent('m', { name: 'Manager' }),
    agent('sec', { name: 'Secretary', managerId: 'm', spaceId: 'sp_priv' }),
    agent('ed', { name: 'Editor', managerId: 'm', spaceId: 'sp_brand' }),
    agent('cut', { name: 'Cutter', managerId: 'ed', spaceId: 'sp_brand' }),
    agent('help', { name: 'Helper', managerId: 'ed' }),
    agent('ops', { name: 'Ops', managerId: 'm' }),
    agent('am', { name: 'Brand lead', managerId: 'm' }), // a space-less area manager stays under the Manager too
    agent('so', { name: 'Social', managerId: 'am', spaceId: 'sp_brand' }),
    agent('own', { name: 'Own', spaceId: 'sp_brand' }), // a root of the space: under its heading
  ]);
  const groups = groupBySpace(tree, spaces);
  assert.deepEqual(groups.map((group) => [group.space?.name ?? null, ids(group.entries)]), [[null, ['m']], ['Personal brand', ['own']]]);
  const manager = groups[0].entries[0];
  assert.deepEqual(ids(manager.reports), ['am', 'ed', 'ops', 'sec']);
  assert.equal(countReports(manager), 7, 'the whole branch stays under the Manager');
  assert.deepEqual(ids(manager.reports[1].reports), ['cut', 'help']);
  assert.deepEqual(ids(manager.reports[0].reports), ['so']);
  // Archiving a space only removes its heading: its roots join the space-less group, nothing else moves.
  const archived = groupBySpace(tree, [spaces[0], { ...spaces[1], archivedAt: 1 }]);
  assert.deepEqual(archived.map((group) => [group.space?.name ?? null, ids(group.entries)]), [[null, ['m', 'own']]]);
  // Every agent appears exactly once.
  const seen: string[] = [];
  const walk = (entries: OrgEntry[]) => { for (const entry of entries) { seen.push(entry.agent.id); walk(entry.reports); } };
  for (const group of groups) walk(group.entries);
  assert.deepEqual(seen.sort(), ['am', 'cut', 'ed', 'help', 'm', 'ops', 'own', 'sec', 'so']);
});

test('reportSpace: a row names its space only where it differs from the one it sits in', () => {
  const spaces: Space[] = [
    { id: 'sp_brand', name: 'Personal brand', kind: 'brand', sort: 0, createdAt: 0 },
    { id: 'sp_old', name: 'Old', kind: 'custom', sort: 1, createdAt: 0, archivedAt: 1 },
  ];
  // Manager (no space) → Editor (brand): named; Editor → Cutter (brand): not again; Editor → Helper (none): nothing.
  const editor = reportSpace({ spaceId: 'sp_brand' }, '', spaces);
  assert.deepEqual(editor, { name: 'Personal brand', context: 'sp_brand' });
  assert.deepEqual(reportSpace({ spaceId: 'sp_brand' }, editor.context, spaces), { name: '', context: 'sp_brand' });
  assert.deepEqual(reportSpace({}, editor.context, spaces), { name: '', context: 'sp_brand' }, 'a space-less report sits in its manager\'s');
  assert.deepEqual(reportSpace({ spaceId: 'sp_old' }, '', spaces), { name: '', context: '' }, 'an archived space counts as none');
  assert.equal(activeSpace({ spaceId: 'sp_gone' }, spaces), undefined);
});

test('teamHeadline: agents, then working (a running run) and paused, zero counts left out', () => {
  const list = [agent('a'), agent('b', { status: 'paused' }), agent('c', { status: 'paused' }), agent('d', { archivedAt: 1 }), agent('e')];
  const working = (id: string) => ['a', 'b', 'd'].includes(id);
  assert.equal(teamHeadline(list, working), '4 agents · 2 working · 1 paused', 'a running run wins over a pause; an archived agent counts nowhere');
  assert.equal(teamHeadline([agent('a')], () => false), '1 agent');
  assert.equal(teamHeadline([], () => false), '0 agents');
});

test('status: working exactly while a run runs; the line says what its own run does (doingText), else Working, Paused or the role', () => {
  const idle = agent('a', { role: 'Video editor' });
  const live = { agentId: 'a', runId: 'run_1', note: 'rendering intro (2/5)', startedAt: 0 };
  assert.equal(effectiveStatus(idle, true), 'working');
  assert.equal(effectiveStatus(idle, false), 'idle');
  assert.equal(effectiveStatus(agent('p', { status: 'paused' }), false), 'paused');
  assert.equal(agentStatusLine(idle, live, true), 'Rendering intro (2/5)');
  assert.equal(agentStatusLine(idle, { ...live, step: 'Reading a.pdf' }, true), 'Reading a.pdf', 'its step before its note – as the live bar');
  assert.equal(agentStatusLine(idle, { ...live, note: '' }, true), 'Working');
  assert.equal(agentStatusLine(idle, undefined, true), 'Working', 'only parts of it run');
  assert.equal(agentStatusLine(idle, undefined, false), 'Video editor');
  assert.equal(agentStatusLine(agent('b', { status: 'paused' }), undefined, false), 'Paused');
});

test('matchesAgent searches name, role and team', () => {
  const mira = agent('m', { name: 'Mira', role: 'Video editor', team: 'Marketing' });
  assert.ok(matchesAgent(mira, 'mir'));
  assert.ok(matchesAgent(mira, 'VIDEO'));
  assert.ok(matchesAgent(mira, 'market'));
  assert.ok(!matchesAgent(mira, 'finance'));
  assert.ok(matchesAgent(mira, ' '));
});

test('runEntries joins tool calls with their results and keeps other items in order', () => {
  const item = (id: string, seq: number, kind: RunItem['kind'], data: Record<string, unknown>): RunItem => ({ id, runId: 'run', seq, kind, data, createdAt: 0 });
  const entries = runEntries([
    item('r1', 3, 'tool_result', { callId: 'c1', ok: true, preview: 'done' }),
    item('c1', 2, 'tool_call', { callId: 'c1', args: { a: 1 } }),
    item('n', 1, 'reasoning', { summary: 'plan first' }),
    item('c2', 4, 'tool_call', { callId: 'c2' }),
    item('r9', 5, 'tool_result', { callId: 'c9', ok: false }), // orphan result stays visible
  ]);
  assert.deepEqual(entries.map((entry) => (entry.kind === 'tool' ? `tool:${entry.call.id}:${entry.result?.id ?? '-'}` : `item:${entry.item.id}`)), [
    'item:n', 'tool:c1:r1', 'tool:c2:-', 'item:r9',
  ]);
});

test('previewData formats and truncates', () => {
  assert.equal(previewData(undefined), '');
  assert.equal(previewData('plain'), 'plain');
  assert.equal(previewData({ a: 1 }), '{\n  "a": 1\n}');
  assert.equal(previewData('x'.repeat(10), 5), 'xxxx…');
});

test('applyArchived: an archived agent comes in newest first, a restored one goes out, active ones never join', () => {
  const one = agent('ag_1', { archivedAt: 10 });
  const two = agent('ag_2', { archivedAt: 20 });
  let list = applyArchived([], one);
  list = applyArchived(list, two);
  assert.deepEqual(list.map((entry) => entry.id), ['ag_2', 'ag_1']);
  list = applyArchived(list, { ...one, archivedAt: 30 });
  assert.deepEqual(list.map((entry) => entry.id), ['ag_1', 'ag_2'], 'archived again: moved to the top, not doubled');
  list = applyArchived(list, { ...one, archivedAt: undefined });
  assert.deepEqual(list.map((entry) => entry.id), ['ag_2'], 'restored: out');
  assert.deepEqual(applyArchived(list, agent('ag_3')).map((entry) => entry.id), ['ag_2'], 'active agents never join');
});
