// B-057 S18 – splits in the UI: the words of split rows (splits/split-text.ts: "Split · 3 of 5 done",
// "#3 title", model · effort, status icon kinds, durations), the selectors the views share (sidebar groups,
// a parent run's groups and which one belongs to which agents.split call, a chat's running groups, running splits per
// agent), the store (splits/split-model.ts: applying groups, shared reads), the chat's live texts (one number per agent,
// never one per split; no live block per split run) and the split route.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import type { SplitGroupView, SplitStatus, SplitView } from '../../../src/shared/model/splits.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import {
  changedAgents, elapsedText, groupCounts, groupDone, groupForCall, isLiveGroup,
  partLabel, partOf, runGroups, splitDuration, splitIconKind, splitModelText, splitRunKeys, tokensText,
} from '../../../src/ui/splits/split-text.ts';
import { applyGroup, applyGroups, findSplit, groupsOfRun, loadSplits, splitGroups, wireSplits } from '../../../src/ui/splits/split-model.ts';
import { liveStatus } from '../../../src/ui/chat/live-text.ts';
import { formatRoute, parseRoute } from '../../../src/ui/lib/router.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { activity } from '../../../src/ui/lib/store.ts';
import { isWorking, ownRun } from '../../../src/ui/lib/working.ts';

const NOW = 1_800_000_000_000;

function split(idx: number, status: SplitStatus, patch: Partial<SplitView> = {}): SplitView {
  return {
    id: `sp_${idx}`, groupId: 'sg_1', agentId: 'ag_mira', idx, of: 5, title: `Part ${idx}`, brief: 'Do it', context: 'fork', after: [],
    worktree: false, status, attempts: 0, createdAt: NOW, runs: 0, ...patch,
  };
}

function group(id: string, patch: Partial<SplitGroupView> = {}): SplitGroupView {
  return {
    id, agentId: 'ag_mira', parentRunId: 'run_p', conversationId: 'c1', thread: 'c1', goal: 'Review the code', ultra: false,
    status: 'running', parts: 5, createdAt: NOW, splits: [split(1, 'done'), split(2, 'running')], ...patch,
  };
}

const activityEntry = (runId: string, patch: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_mira', runId, conversationId: 'c1', note: '', startedAt: NOW, ...patch });
const splitEntry = (runId: string, groupId: string, idx: number, patch: Partial<AgentActivity> = {}): AgentActivity =>
  activityEntry(runId, { split: { id: `sp_${idx}`, groupId, idx, of: 5, parentRunId: 'run_p', title: `Part ${idx}` }, ...patch });

test('model · effort: the run\'s when it ran, else what the agent asked for; nothing for the parent\'s own model', () => {
  const names: Record<string, string> = { 'claude:claude-opus-5-5': 'Claude Opus 5.5', 'codex:gpt-6': 'GPT-6' };
  const nameOf = (id: string) => names[id];
  assert.equal(splitModelText({ run: { id: 'r', status: 'running', model: 'claude:claude-opus-5-5', effort: 'high' } }, nameOf), 'Claude Opus 5.5 · High');
  assert.equal(splitModelText({ model: 'cheap', effort: 'low' }, nameOf), 'Cheaper model · Low');
  assert.equal(splitModelText({ model: 'strong' }, nameOf), 'Stronger model');
  // Halb 21.11.2026: a fresh part's needs, before it is routed
  assert.equal(splitModelText({ model: 'check', effort: 'medium' }, nameOf), 'Small model · Medium');
  assert.equal(splitModelText({ model: 'chain' }, nameOf), 'Strong model');
  assert.equal(splitModelText({ model: 'judgment' }, nameOf), 'Strongest model');
  assert.equal(splitModelText({ model: 'codex:gpt-6', effort: 'xhigh' }, nameOf), 'GPT-6 · Very high');
  assert.equal(splitModelText({ model: 'same' }, nameOf), '');
  assert.equal(splitModelText({}, nameOf), '');
  assert.equal(splitModelText({ model: 'same', effort: 'medium' }, nameOf), 'Medium', 'the same model with another effort');
  assert.equal(splitModelText({ run: { id: 'r', status: 'done', model: 'x:unknown' } }, nameOf), 'x:unknown', 'an id without a catalog name stays the id');
  // A running part's run row has no model yet: the live activity's route names it (its display name first).
  const live = { model: 'claude:claude-opus-5-5', modelName: 'Opus 5.5', effort: 'high' as const };
  assert.equal(splitModelText({ effort: 'low', run: { id: 'r', status: 'running' } }, nameOf, live), 'Opus 5.5 · High');
  assert.equal(splitModelText({ effort: 'low', run: { id: 'r', status: 'running' } }, nameOf, { model: 'codex:gpt-6' }), 'GPT-6 · Low', 'no live effort: the asked one');
  assert.equal(splitModelText({ run: { id: 'r', status: 'done', model: 'codex:gpt-6', effort: 'xhigh' } }, nameOf, live), 'GPT-6 · Very high', 'what it ran on wins');
});

test('a parent run\'s groups in order, and which one belongs to which agents.split call', () => {
  const first = group('sg_a', { createdAt: NOW + 10 });
  const second = group('sg_b', { createdAt: NOW + 50 });
  const ofRun = runGroups([second, group('sg_x', { parentRunId: 'run_other' }), first], 'run_p');
  assert.deepEqual(ofRun.map((entry) => entry.id), ['sg_a', 'sg_b']);
  assert.equal(groupForCall(ofRun, NOW + 5)?.id, 'sg_a', 'the first group made after the call started');
  assert.equal(groupForCall(ofRun, NOW + 20)?.id, 'sg_b');
  assert.equal(groupForCall(ofRun, NOW + 5, '{"ok":true,"groupId":"sg_b","parts":5}')?.id, 'sg_b', 'the result names it');
  assert.equal(groupForCall(ofRun, NOW + 5, '{"ok":true,"groupId":"sg_new","parts":2}'), undefined, 'named but not read yet: no other call\'s group');
  assert.equal(groupForCall(ofRun, NOW + 99, ''), ofRun[1], 'a result without a group id: the run\'s last');
  assert.equal(groupForCall(ofRun, NOW + 99), undefined, 'a call still running never shows an earlier call\'s group');
  assert.equal(groupForCall([], NOW), undefined);
});

test('a group is live while started with a part not settled', () => {
  const later = group('sg_later', { startedAt: NOW + 50 });
  const settled = group('sg_done', { splits: [split(1, 'done')] });
  const pending = group('sg_pending', { status: 'pending', splits: [split(1, 'pending')] });
  assert.ok(isLiveGroup(later) && !isLiveGroup(settled) && !isLiveGroup(pending));
});

test('the store: groups by id, a split with its group, a parent run\'s groups; reads in flight are shared', async (t) => {
  const previous = session.value;
  t.after(() => { session.value = previous; });
  session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;
  splitGroups.value = new Map();
  applyGroups([group('sg_1'), group('sg_2', { parentRunId: 'run_q', createdAt: NOW + 1 })]);
  assert.equal(findSplit('sp_2')?.group.id, 'sg_1');
  assert.equal(findSplit('sp_404'), undefined);
  applyGroup(group('sg_1', { splits: [split(1, 'done'), split(2, 'done')] }));
  assert.equal(findSplit('sp_2')?.split.status, 'done', 'an update replaces the group');
  assert.deepEqual(groupsOfRun('run_q').map((entry) => entry.id), ['sg_2']);

  const calls: Array<{ method: string; params: unknown }> = [];
  (rpc as unknown as { call: unknown }).call = async (method: string, params: unknown) => {
    calls.push({ method, params });
    return [group('sg_3', { parentRunId: 'run_r' })];
  };
  const [one, two] = await Promise.all([loadSplits({ parentRunId: 'run_r' }), loadSplits({ parentRunId: 'run_r' })]);
  assert.equal(calls.length, 1, 'one read for the same query');
  assert.equal(one[0]!.id, 'sg_3');
  assert.equal(two[0]!.id, 'sg_3');
  assert.deepEqual(calls[0], { method: 'splits.list', params: { parentRunId: 'run_r' } });
  assert.deepEqual(groupsOfRun('run_r').map((entry) => entry.id), ['sg_3'], 'the read went into the store');
  (rpc as unknown as { call: unknown }).call = async () => { throw new Error('offline'); };
  assert.deepEqual(await loadSplits({ agentId: 'ag_mira' }), [], 'an error reads as nothing');
});

test('a part that ends while its agent\'s groups are being read is read once more, after that read', async (t) => {
  const [oldSession, oldActivity, oldCall] = [session.value, activity.value, (rpc as unknown as { call: unknown }).call];
  t.after(() => { session.value = oldSession; activity.value = oldActivity; (rpc as unknown as { call: unknown }).call = oldCall; });
  session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers: Array<(list: SplitGroupView[]) => void> = [];
  (rpc as unknown as { call: unknown }).call = () => new Promise<SplitGroupView[]>((resolve) => { answers.push(resolve); });
  const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  splitGroups.value = new Map();
  activity.value = [];
  wireSplits();

  activity.value = [splitEntry('run_s1', 'sg_1', 1), splitEntry('run_s2', 'sg_1', 2)];
  t.mock.timers.tick(250);
  assert.equal(answers.length, 1, 'the parts started: one read');
  activity.value = [splitEntry('run_s1', 'sg_1', 1)];
  t.mock.timers.tick(250);
  assert.equal(answers.length, 1, 'never two reads of one agent side by side');
  answers[0]!([group('sg_1', { splits: [split(1, 'running'), split(2, 'running')] })]); // answered before #2 ended
  await settle();
  assert.equal(answers.length, 2, 'the change came after that read began: read again');
  answers[1]!([group('sg_1', { splits: [split(1, 'running'), split(2, 'done')] })]);
  await settle();
  assert.equal(findSplit('sp_2')?.split.status, 'done');
  assert.equal(answers.length, 2, 'and no further read');
});

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');
