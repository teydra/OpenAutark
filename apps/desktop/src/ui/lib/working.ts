// Who is working, from the one source: the running runs (store.activity – agent.activity on every change, agents.activity
// at each (re)connect; each run with what it does now and the chats it works for, runtime/chat/live.ts – this PC's and
// the person's other PCs'). Every place that says an agent works – the chat header, list row and face, the live bar,
// members, Team, the Work page – asks here, so all say the same at the same moment on every device; what a run does now
// reads the same everywhere through chat/live-text.ts doingText.
// Owns: the per-chat and per-agent views of the running runs. Never: stores, keeps or guesses a working state of its own
// (an agent works exactly while a run of it runs; nothing stays "working" once the runtime's list says otherwise).

import { computed } from '@preact/signals';
import { runsFor, type AgentActivity } from '../../shared/model/runs.ts';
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
