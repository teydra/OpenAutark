// Splits as the person reads them (B-057 S18, shared/model/splits.ts): the words and pure rules of every split row –
// the parent's step line "Split · 3 of 5 done", a part "#3 title", its
// model · effort slot (the run's when it ran, else what the agent asked for; B-083: the part page adds "T 0.3" when it
// has a temperature), its status icon kind and duration – and
// the selectors the views share: the groups under an agent in the team sidebar (active and recently finished), the
// groups of one parent run (which one belongs to which agents.split call), the running groups of a chat (one live
// block each) and the running splits per agent from the live activity (never the agent's main ring).
// Owns: these rules (unit-tested in test/unit/ui/splits-model.test.ts). Never: imports the store, rpc or the DOM.

import type { AgentActivity } from '../../shared/model/runs.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import type { SplitGroupView, SplitStatus, SplitView } from '../../shared/model/splits.ts';
import { effortLabel } from '../chat/live-text.ts';
import { dayMonth } from '../lib/format.ts';
import { durationText } from '../../shared/text/run-notes.ts';

/** The parent's tool call that splits its work (runtime/tools/builtin/agents-split.ts). */
export const SPLIT_TOOL = 'agents.split';

export const SPLIT_STATUS_LABEL: Record<SplitStatus, string> = {
  pending: 'Waiting', queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped', skipped: 'Skipped',
};

/** The state a person reads: a part that ran and left a command running is "Waiting", not "Queued" as if it had not begun (2.1.189). */
export const shownStatus = (split: Pick<SplitView, 'status' | 'waits'>): SplitStatus => (split.waits ? 'pending' : split.status);

/** That state in words; a part between two turns in the task or chat it stays with is "Resting" (25.12.2026). */
export const statusLabel = (split: Pick<SplitView, 'status' | 'waits'>): string => (split.waits?.stays ? 'Resting' : SPLIT_STATUS_LABEL[shownStatus(split)]);

/** The 16 px icon slot of a split row: a spinner while it runs, one icon per other state. */
export type SplitIconKind = 'waiting' | 'running' | 'done' | 'failed' | 'stopped' | 'skipped';

export function splitIconKind(status: SplitStatus): SplitIconKind {
  return status === 'pending' || status === 'queued' ? 'waiting' : status;
}

export function isSettled(status: SplitStatus): boolean {
  return SPLIT_TERMINAL.includes(status);
}

export interface GroupCounts { total: number; done: number; running: number; waiting: number; failed: number; settled: number }

/** How far a group is: parts in total (the group's count, at least its listed splits), done, running, waiting, failed. */
export function groupCounts(group: Pick<SplitGroupView, 'parts' | 'splits'>): GroupCounts {
  const counts: GroupCounts = { total: Math.max(group.parts, group.splits.length), done: 0, running: 0, waiting: 0, failed: 0, settled: 0 };
  for (const split of group.splits) {
    if (split.status === 'done') counts.done++;
    else if (split.status === 'running') counts.running++;
    else if (split.status === 'pending' || split.status === 'queued') counts.waiting++;
    else if (split.status === 'failed') counts.failed++;
    if (isSettled(split.status)) counts.settled++;
  }
  return counts;
}

/** The step line's target after "Split": "3 of 5 done". */
export function groupDone(group: Pick<SplitGroupView, 'parts' | 'splits'>): string {
  const counts = groupCounts(group);
  return `${counts.done} of ${counts.total} done`;
}

/** A group still at work: started and not every part settled (pending = the parent's turn has not ended yet) or at rest where it stays, for days. */
export function isLiveGroup(group: Pick<SplitGroupView, 'status' | 'splits'>): boolean {
  return group.status === 'running' && group.splits.some((split) => !isSettled(split.status) && !split.waits?.stays);
}

/** "#3 Check the invoices" */
export function partLabel(split: Pick<SplitView, 'idx' | 'title'>): string {
  return `#${split.idx} ${split.title}`;
}

/** "Part 3 of 5" */
export function partOf(split: Pick<SplitView, 'idx' | 'of'>): string {
  return `Part ${split.idx} of ${split.of}`;
}

/** What the agent asked for before the part is routed – a kind of model, or (Halb 21.11.2026) what the piece's hardest step needs. */
const REQUESTED: Record<string, string> = {
  cheap: 'Cheaper model', strong: 'Stronger model', check: 'Small model', chain: 'Strong model', judgment: 'Strongest model',
};

/**
 * The model · effort slot: what the split's run ran on ("Claude Opus 5.5 · High"), else – while it runs (its run row
 * gets the model only when it ends) – what the live activity says it runs on, else what the agent asked for ("Cheaper
 * model · Low", an explicit model's name); '' for the parent's own model before it ran.
 */
export function splitModelText(split: Pick<SplitView, 'model' | 'effort' | 'run' | 'temperature'>, nameOf: (id: string) => string | undefined,
  live?: Pick<AgentActivity, 'model' | 'modelName' | 'effort'>): string {
  const parts = splitModelParts(split, nameOf, live);
  return [parts.name, parts.effort, split.temperature !== undefined ? `T ${split.temperature}` : ''].filter(Boolean).join(' · '); // B-083: the part's temperature
}

/** The two words of the model · effort slot ('' when unknown) – a narrow row shows the effort alone (splits.css). */
export function splitModelParts(split: Pick<SplitView, 'model' | 'effort' | 'run'>, nameOf: (id: string) => string | undefined,
  live?: Pick<AgentActivity, 'model' | 'modelName' | 'effort'>): { name: string; effort: string } {
  const run = split.run;
  const ran = run?.model ? { name: nameOf(run.model) ?? run.model, effort: run.effort ?? split.effort }
    : live?.model ? { name: live.modelName?.trim() || (nameOf(live.model) ?? live.model), effort: live.effort ?? split.effort } : undefined;
  const name = ran ? ran.name : !split.model || split.model === 'same' ? '' : REQUESTED[split.model] ?? nameOf(split.model) ?? split.model;
  const effort = ran ? ran.effort : split.effort;
  return { name, effort: effortLabel(effort) };
}

/** The live activity entry of a running split's run (its model and effort while it runs). */
export function liveOfSplit(active: readonly AgentActivity[], splitId: string): AgentActivity | undefined {
  return active.find((entry) => entry.split?.id === splitId);
}

/** How long something took: "4 s", "2 min 5 s", "1 h 3 min"; '' before it started (the agent's log says the same). */
export const elapsedText = durationText;

/** A split's duration once it ended (a running one shows its spinner instead – no ticking clock). */
export function splitDuration(split: Pick<SplitView, 'status' | 'startedAt' | 'endedAt' | 'run'>): string {
  if (!isSettled(split.status)) return '';
  const started = split.startedAt ?? split.run?.startedAt;
  const ended = split.endedAt ?? split.run?.endedAt;
  return ended ? elapsedText(started, ended) : '';
}

/** "12.4k" for token counts. */
export function tokenCount(value: number): string {
  return value < 1000 ? String(value) : value < 100_000 ? `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${Math.round(value / 1000)}k`;
}

/** "12.4k in · 2.1k out" from a run's tokens; '' without any. */
export function tokensText(run: { inputTokens?: number; outputTokens?: number } | undefined): string {
  if (!run || (!run.inputTokens && !run.outputTokens)) return '';
  return `${tokenCount(run.inputTokens ?? 0)} in · ${tokenCount(run.outputTokens ?? 0)} out`;
}

/** The groups one parent run split into, in the order it made them. */
export function runGroups(groups: Iterable<SplitGroupView>, parentRunId: string): SplitGroupView[] {
  return [...groups].filter((group) => group.parentRunId === parentRunId).sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The group one agents.split call made: the group its result names ("groupId", agents-split.ts – none while that one is
 * not read yet), else the first one made after the call started (calls of one run come one after another), else – once
 * the call has a result – the run's last one. A call still running never borrows an earlier call's group.
 */
export function groupForCall(ofRun: readonly SplitGroupView[], callAt: number, resultText?: string): SplitGroupView | undefined {
  const named = resultText ? /"groupId"\s*:\s*"([^"]+)"/.exec(resultText)?.[1] : undefined;
  if (named) return ofRun.find((group) => group.id === named);
  const after = ofRun.find((group) => group.createdAt >= callAt);
  return after ?? (resultText !== undefined ? ofRun[ofRun.length - 1] : undefined);
}

/** Per agent, which split runs are live now (a key that changes when a split starts or ends – not with each step). */
export function splitRunKeys(active: readonly AgentActivity[]): Map<string, string> {
  const ids = new Map<string, string[]>();
  for (const entry of active) {
    if (!entry.split) continue;
    const list = ids.get(entry.agentId);
    if (list) list.push(entry.runId); else ids.set(entry.agentId, [entry.runId]);
  }
  return new Map([...ids].map(([agentId, list]) => [agentId, list.sort().join(',')]));
}

/** Agents whose live split runs differ between two `splitRunKeys` maps. */
export function changedAgents(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const out = new Set<string>();
  for (const [agentId, key] of after) if (before.get(agentId) !== key) out.add(agentId);
  for (const agentId of before.keys()) if (!after.has(agentId)) out.add(agentId);
  return [...out];
}

/** b1 G3: a part at work, by the clock – "This part started 14:02 · this step since 14:20" (its step only once it is a
 *  later one than the part's start). `clock`: the page's hh:mm. */
export function partStartedText(started: number, stepSince: number | undefined, clock: (at: number) => string, waiting = false): string {
  if (waiting && stepSince !== undefined) return `This part started ${clock(started)} · waiting since ${clock(stepSince)}`;
  const step = stepSince !== undefined && stepSince - started >= 60_000 ? ` · this step since ${clock(stepSince)}` : '';
  return `This part started ${clock(started)}${step}`;
}

/** Why a part is where it is: what it waits for and since when (2.1.189: a command it left in the background), where it stays and since which day, else its error. */
export function partReason(split: Pick<SplitView, 'error' | 'waits'>, clock: (at: number) => string): string {
  if (split.waits?.stays !== undefined) return `${split.waits.line} since ${dayMonth(split.waits.since)}`;
  return split.waits ? `${split.waits.line}, since ${clock(split.waits.since)}` : split.error ?? '';
}

/** A part in the line of those without a column (SplitLanes.tsx): what it waits for when it knows, else its state. */
export function partInLine(split: SplitView, clock: (at: number) => string): string {
  return `${partLabel(split)} · ${split.waits ? partReason(split, clock) : SPLIT_STATUS_LABEL[split.status]}`;
}
