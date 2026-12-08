// Who is working, from the one source: the running runs (store.activity – agent.activity on every change, agents.activity
// at each (re)connect; each run with what it does now and the chats it works for, runtime/chat/live.ts – this PC's and
// the person's other PCs'). Every place that says an agent works – the chat header, list row and face, the live bar,
// members, Team, the Work page – asks here, so all say the same at the same moment on every device; what a run does now
// reads the same everywhere through chat/live-text.ts doingText.
// Owns: the per-chat and per-agent views of the running runs. Never: stores, keeps or guesses a working state of its own
// (an agent works exactly while a run of it runs; nothing stays "working" once the runtime's list says otherwise).
// 04.12.2026: the five words of presence (Working · Not finished · Stuck · Free · Paused – shownPresence): the running runs plus
// the runtime's `open` list (agent.activity, idle/presence.ts); the same pure map for the Team page, the tree and the agent page.
// Nobody is told of a stuck agent (DESIGN-2 §3): its tooltip says its check-ins ended.
// 08.12.2026: the same list says whose work waits for an AI model, and on which tasks (heldTask) – the task lines say it from here.

import { computed, signal } from '@preact/signals';
import { runsFor, type AgentActivity } from '../../shared/model/runs.ts';
import type { OpenWork } from '../../shared/api/events.ts';
import { time } from './format.ts';
import { activity } from './store.ts';

const NONE: readonly AgentActivity[] = [];

/** chat id → the running runs that work for it, in start order. */
const byChat = computed(() => {
  const map = new Map<string, AgentActivity[]>();
  for (const chat of new Set(activity.value.flatMap((run) => run.chats ?? []))) map.set(chat, runsFor(activity.value, chat));
  return map;
});

/** The agents with a running run – their own turn or a part of it. */
const busy = computed(() => new Set(activity.value.map((run) => run.agentId)));

/** agent id → its own running run (a split part is no agent's own line or ring; its parts still make it work – isWorking). */
export const ownRuns = computed(() => {
  const map = new Map<string, AgentActivity>();
  for (const run of activity.value) if (!run.split && !map.has(run.agentId)) map.set(run.agentId, run);
  return map;
});

/** The running runs that work for `chatId`, in start order. */
export function runsIn(chatId: string): readonly AgentActivity[] {
  return byChat.value.get(chatId) ?? NONE;
}

/** The agents at work for `chatId`. */
export function workingIn(chatId: string): string[] {
  return [...new Set(runsIn(chatId).map((run) => run.agentId))];
}

/** True while the agent has a running run. */
export function isWorking(agentId: string): boolean {
  return busy.value.has(agentId);
}

/** The agent's own running run (its turn), if it has one. */
export function ownRun(agentId: string): AgentActivity | undefined {
  return ownRuns.value.get(agentId);
}

// ---------------------------------------------------------------- 04.12.2026: presence – the five words

/** Who stopped with work open (the `open` list of agent.activity, derived by the runtime in idle/presence.ts); every event replaces it. */
export const openWork = signal<OpenWork[]>([]);

const openByAgent = computed(() => new Map(openWork.value.map((entry) => [entry.agentId, entry])));

/** Does due work on this task wait for an AI model (the runtime's account gate)? Not its owner's other tasks or chat lines. */
export function heldTask(task: { id: string; assigneeId?: string }): boolean {
  return !!task.assigneeId && !!openByAgent.value.get(task.assigneeId)?.held?.taskIds.includes(task.id);
}

export type PresenceKey = 'working' | 'open' | 'stuck' | 'idle' | 'paused';

/** What the person reads for each state. */
export const PRESENCE_LABELS: Record<PresenceKey, string> = { working: 'Working', open: 'Not finished', stuck: 'Stuck', idle: 'Free', paused: 'Paused' };

export interface ShownPresence { key: PresenceKey; label: string; tip?: string }

/**
 * The agent's state in the five words: paused (the person's switch) · working (a running run) · stuck (stopped with work open
 * and did not go on) · not finished (stopped with work open) · free. A pure map of the runtime's lists – nothing is kept here.
 * `at` writes a clock time for "Autark asks again at …".
 */
export function shownPresence(agent: { status: string }, working: boolean, open: OpenWork | undefined, at?: (ms: number) => string): ShownPresence {
  if (agent.status === 'paused') return { key: 'paused', label: PRESENCE_LABELS.paused };
  if (working) return { key: 'working', label: PRESENCE_LABELS.working };
  if (open?.held) return { key: 'open', label: PRESENCE_LABELS.open, tip: `Waiting for an AI model. ${open.held.why}` };
  if (open?.stuck !== undefined) return { key: 'stuck', label: PRESENCE_LABELS.stuck, tip: 'Stopped with work open and did not go on. Its check-ins ended.' };
  if (open) {
    const again = open.nextLookAt !== undefined && at ? ` Autark asks again at ${at(open.nextLookAt)}.` : '';
    return { key: 'open', label: PRESENCE_LABELS.open, tip: `Stopped with work open.${again}` };
  }
  return { key: 'idle', label: PRESENCE_LABELS.idle };
}

/** The agent's state now, from the signals above. */
export function presenceOfAgent(agent: { id: string; status: string }): ShownPresence {
  return shownPresence(agent, isWorking(agent.id), openByAgent.value.get(agent.id), time);
}

/** The Team headline's extra words: "2 not finished · 1 stuck" ('' with none); agents that work or are paused count as such. */
export function openHeadline(agents: ReadonlyArray<{ id: string; status: string; archivedAt?: number }>, working: (agentId: string) => boolean, open: readonly OpenWork[]): string {
  const left = new Map(open.map((entry) => [entry.agentId, entry]));
  let notFinished = 0;
  let stuck = 0;
  for (const agent of agents) {
    if (agent.archivedAt) continue;
    const key = shownPresence(agent, working(agent.id), left.get(agent.id)).key;
    if (key === 'open') notFinished++;
    else if (key === 'stuck') stuck++;
  }
  return [notFinished ? `${notFinished} not finished` : '', stuck ? `${stuck} stuck` : ''].filter(Boolean).join(' · ');
}
