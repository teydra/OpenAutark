// Owns: wake queue and private attribution interface shapes, not scheduling or delivery policy.
import type { Origin } from '../../shared/model/origin.ts';
import type { WakeReason } from '../../shared/model/runs.ts';

/** Private ingress evidence: the stable member ID checked by the authenticated send handler. */
export type RunInitiatorEvidence = Readonly<{ memberId: string }>;

/** Snapshot taken inside the authenticated send transaction. The connection version stays local and transient. */
export type WakeInitiatorEvidence = RunInitiatorEvidence & Readonly<{
  messageId: string; messageSeq: number; contentHash: string; dbVersion: string;
}>;

/** Private binding to the single claimed input, retained through asynchronous turn planning. */
export type ClaimedWakeInitiator = WakeInitiatorEvidence & Readonly<{ wakeId: string; claimedAt: number; wakeRevision: string }>;

/** Dispatch binds the snapshot to one planned turn. Only the journal can capture it after creating that run. */
export type RunInitiatorCandidate = ClaimedWakeInitiator & Readonly<{ runId: string; agentId: string; conversationId: string }>;

export interface WakeRequest {
  agentId: string;
  reason: WakeReason;
  conversationId?: string;
  taskId?: string;
  note?: string;
  dueAt?: number; // default now
  coalesceKey?: string; // wakes with the same key for the same agent merge
  /** B-054: what caused it (runtime-written; chat and task wakes may omit it). On a merge the older origin wins. */
  origin?: Origin;
}

/** A stored wake (row of `wakes`). Added for the dispatcher's claim/done cycle. */
export interface Wake {
  id: string;
  agentId: string;
  reason: WakeReason;
  conversationId?: string;
  taskId?: string;
  note?: string;
  dueAt: number;
  createdAt: number;
  claimedAt?: number;
  attempts: number;
  origin?: Origin; // B-054 (wakes.source/source_label)
}

export interface WakeQueue {
  wake(request: WakeRequest, evidence?: WakeInitiatorEvidence): void;
  /** Consume all selected claims, including riders. Only a single unmerged wake can supply evidence. */
  takeRunInitiator?(ids: readonly string[], verify: (source: WakeInitiatorEvidence) => boolean): ClaimedWakeInitiator | undefined;
  cancel(agentId: string, filter?: { taskId?: string; conversationId?: string }): void;
  pending(agentId?: string): number;
  // --- additions (A2): the dispatcher's side of the queue
  /** Cancels unclaimed wakes of any agent for a task (optionally only some reasons). */
  cancelTask(taskId: string, reasons?: WakeReason[]): void;
  /** Atomically claims all due, unclaimed wakes of one agent (oldest first). */
  claim(agentId: string, now?: number): Wake[];
  /** Removes finished wakes. */
  done(ids: string[]): void;
  /**
   * Un-claims wakes (e.g. admission refused); optionally postpones them. `notRun`: they were never run (B-054 P9: the claim
   * is not an attempt). `restart`: a failed turn puts them back with this restart line (agents/dispatch-runs.ts).
   * Only a local dispatcher deferral may keep evidence to be verified on dispatch.
   */
  release(ids: string[], dueAt?: number, notRun?: boolean, restart?: string, options?: { localDeferral: true }): void;
  /** Agents with due, unclaimed wakes (dispatcher start / resume). */
  dueAgents(now?: number): string[];
  /** Agents whose unclaimed wakes became due in (from, to] (scheduler timer). */
  dueBetween(from: number, to: number): string[];
  /** Earliest due time of unclaimed wakes strictly after `after` (scheduler timer). */
  nextDueAfter(after: number): number | undefined;
  /** Claimed wakes left by a crash become due again (startup). */
  reconcile(): number;
  /** Fires on every insert/merge/cancel (the scheduler re-arms its single timer). */
  onChange(listener: (change: { agentId: string; dueAt?: number }) => void): () => void;
  /** Addition (T01): all wakes of one agent, claimed or not (ownership.recover checks coverage). */
  list(agentId: string): Wake[];
  /** Addition (C3), optional so simple fakes stay valid: withdraws the unclaimed wake under a coalesce key
   *  (a provisional wake); false when none waits there (already claimed or gone). */
  cancelKey?(agentId: string, coalesceKey: string): boolean;
  /** Optional as cancelKey: what was said under a coalesce key no longer holds. A wake no turn took goes; a turn that took it, once
   *  cut and started again, reads `now` in its place (none: only that it was cut). */
  outdateKey?(agentId: string, coalesceKey: string, now?: string): void;
  /** Optional as cancelKey: what the unclaimed wake under a coalesce key has to say, without the line of a cut turn. */
  noteKey?(agentId: string, coalesceKey: string): string | undefined;
  /** Optional as cancelKey: the agent has read `note` under a coalesce key; its unclaimed wake goes, unless a newer word stands there. */
  readKey?(agentId: string, coalesceKey: string, note: string): void;
  /** Optional as cancelKey: hands the unclaimed wake under a coalesce key to another agent, its note and due time kept. */
  moveKey?(agentId: string, coalesceKey: string, to: string): void;
  /** Optional as cancelKey: whether an unclaimed wake waits under a coalesce key. */
  hasKey?(agentId: string, coalesceKey: string): boolean;
  /** Optional as cancelKey: the rows that no longer start by themselves (agents/held-turns.ts). */
  held?(): Wake[];
  /** Optional as cancelKey: makes the held rows of the same chat, task or event due now (`agentId` absent: of every agent); how many. */
  takeUp?(agentId: string | undefined, of: { conversationId?: string; taskId?: string; source?: string }): number;
}
