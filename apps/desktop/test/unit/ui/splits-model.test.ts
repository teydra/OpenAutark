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

test('the step line, the live line and the part labels', () => {
  const five = group('sg_1', { splits: [split(1, 'done'), split(2, 'done'), split(3, 'done'), split(4, 'running'), split(5, 'queued')] });
  assert.equal(groupDone(five), '3 of 5 done', '"Split · 3 of 5 done"');
  assert.deepEqual(groupCounts(five), { total: 5, done: 3, running: 1, waiting: 1, failed: 0, settled: 3 });
  assert.equal(groupCounts(group('sg_3', { parts: 0, splits: [split(1, 'done')] })).total, 1, 'at least the listed splits');
  assert.equal(partLabel({ idx: 3, title: 'Check the invoices' }), '#3 Check the invoices');
  assert.equal(partOf({ idx: 3, of: 5 }), 'Part 3 of 5');
});

test('status icon kinds: waiting for pending and queued, otherwise the status', () => {
  assert.equal(splitIconKind('pending'), 'waiting');
  assert.equal(splitIconKind('queued'), 'waiting');
  for (const status of ['running', 'done', 'failed', 'stopped', 'skipped'] as const) assert.equal(splitIconKind(status), status);
});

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

test('durations: once a part ended (no ticking clock while it runs); tokens', () => {
  assert.equal(elapsedText(undefined, undefined, NOW), '');
  assert.equal(elapsedText(NOW, NOW + 4_000), '4 s');
  assert.equal(elapsedText(NOW, NOW + 125_000), '2 min 5 s');
  assert.equal(elapsedText(NOW, NOW + 3_780_000), '1 h 3 min');
  assert.equal(splitDuration(split(1, 'done', { startedAt: NOW, endedAt: NOW + 9_000 })), '9 s');
  assert.equal(splitDuration(split(1, 'running', { startedAt: NOW })), '', 'a running part shows its spinner');
  assert.equal(splitDuration(split(1, 'skipped')), '', 'never started');
  assert.equal(tokensText({ inputTokens: 12_400, outputTokens: 2_100 }), '12.4k in · 2.1k out');
  assert.equal(tokensText({ inputTokens: 512 }), '512 in · 0 out');
  assert.equal(tokensText(undefined), '');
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

test('the live activity gives a key per agent, which changes only when a split starts or ends', () => {
  const active = [activityEntry('run_main'), splitEntry('run_s1', 'sg_1', 1), splitEntry('run_s2', 'sg_1', 2), splitEntry('run_a', 'sg_9', 1, { agentId: 'ag_ava' })];
  const before = splitRunKeys(active);
  const noted = splitRunKeys(active.map((entry) => ({ ...entry, note: 'Running a command' })));
  assert.deepEqual(changedAgents(before, noted), [], 'a new step changes nothing');
  assert.deepEqual(changedAgents(before, splitRunKeys(active.slice(0, 2).concat(active[3]!))), ['ag_mira'], 'a split ended');
  assert.deepEqual(changedAgents(before, splitRunKeys([activityEntry('run_main')])).sort(), ['ag_ava', 'ag_mira'], 'all ended');
});

test('the chat: the header line counts an agent\'s running parts as one number over all its groups', () => {
  const active = [activityEntry('run_main', { agentId: 'ag_ava', startedAt: NOW + 1 }), splitEntry('run_s1', 'sg_1', 1, { startedAt: NOW + 5 }), splitEntry('run_s2', 'sg_1', 2, { startedAt: NOW + 6 })];
  const names: Record<string, string> = { ag_mira: 'Mira', ag_ava: 'Ava' };
  const nameOf = (id: string) => names[id];
  assert.equal(liveStatus(undefined, active, nameOf), 'Ava, Mira: 2 parts working');
  assert.equal(liveStatus('ag_mira', [active[1]!, active[2]!], nameOf), '2 parts working', 'a 1:1: only what it does');
  assert.equal(liveStatus('ag_mira', [active[1]!], nameOf), '1 part working');
  const two = [...active, splitEntry('run_t1', 'sg_2', 1, { startedAt: NOW + 9 })];
  assert.equal(liveStatus(undefined, two, nameOf), 'Ava, Mira: 3 parts working', 'a second group of the same agent adds to its number');
  const other = [...two, splitEntry('run_u1', 'sg_3', 1, { agentId: 'ag_ava', startedAt: NOW + 10 })];
  assert.equal(liveStatus(undefined, other, nameOf), 'Ava, Mira: 3 parts working +1', 'another agent\'s parts stay its own line');
});

test('the agent\'s own run ignores its split runs, which still make it work', () => {
  const previous = activity.value;
  try {
    activity.value = [splitEntry('run_s1', 'sg_1', 1), splitEntry('run_s2', 'sg_1', 2), activityEntry('run_main', { conversationId: 'c9' })];
    assert.equal(ownRun('ag_mira')?.runId, 'run_main', 'the main turn, never a split\'s run');
    activity.value = [splitEntry('run_s1', 'sg_1', 1)];
    assert.equal(ownRun('ag_mira'), undefined, 'only splits run: no own run');
    assert.equal(isWorking('ag_mira'), true, 'but it works');
  } finally {
    activity.value = previous;
  }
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

test('the split route: #/team/<agentId>/split/<splitId>', () => {
  assert.deepEqual(parseRoute('#/team/ag_mira/split/sp_3'), { view: 'team', agentId: 'ag_mira', splitId: 'sp_3' });
  assert.equal(formatRoute({ view: 'team', agentId: 'ag_mira', splitId: 'sp_3' }), '#/team/ag_mira/split/sp_3');
  assert.deepEqual(parseRoute('#/team/ag_mira/split'), { view: 'team', agentId: 'ag_mira' }, 'no split id: the agent');
  assert.deepEqual(parseRoute('#/team/ag_mira'), { view: 'team', agentId: 'ag_mira' });
});

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

test('wiring and fixed boxes: the step; no Ultra cell (B-083)', () => {
  assert.match(read('team/run-steps.tsx'), /entry\.call\.name === SPLIT_TOOL && entry\.result\?\.data\.ok !== false\) return <SplitStep /, 'a refused split call stays an ordinary line');
  assert.match(read('lib/store-events.ts'), /wireSplits\(\);/);
  // 22.12.2026: a known group was not read as the work view opened, so a part that had ended could stay "running" there.
  assert.match(read('splits/SplitRows.tsx'), /function SplitGroupRows[^]*?useEffect\(\(\) => watchSplits\(\{ groupId: props\.groupId \}\), \[props\.groupId\]\);/);
  // B-083 (owner 08.11.2026: "Die soll es einfach selbst erkennen"): the composer has no Ultra switch – the agent splits
  // itself when it pays; an older message that carried the hint still shows its marker.
  assert.doesNotMatch(read('chat/Composer.tsx'), /UltraCell|ultraOffered/, 'no Ultra cell in the composer');
  assert.doesNotMatch(read('chat/composer/send.ts'), /ultra:|ultraOffered/, 'nothing sends an Ultra hint');
  assert.doesNotMatch(read('chat/composer/draft.ts'), /ultra\?:/, 'the draft keeps no Ultra flag');
  assert.match(read('chat/MessageItem.tsx'), /message\.meta\.ultra === true && <Icon name="lightning" size=\{12\} class="ultra-marker"/, 'an older message shows it');
  assert.doesNotMatch(read('styles/splits.css'), /visibility\s*:/);
  const css = read('styles/splits.css');
  assert.match(css, /\.split-row-head \{[^}]*height: 24px/);
  assert.match(read('styles/index.css'), /@import "\.\/splits\.css";/);
});
