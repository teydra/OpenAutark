// The space a task belongs to (B-054, owner 29.10.2026 "To-dos gehören ja nicht zum Chat"): its own `spaceId` – taken at
// creation from the input, else from the chat it was started from, else from its quest, else from the agent that made it
// (tasks/create.ts). Rebuild tasks P2 (30.11.2026): a task lives in no chat, so its row is the truth (migration 117 gave
// every row that took its space from its chat that chat's space); only a row without one that points to a message – a
// block to-do of an older build – falls back to that message's chat. Companions, learning, recipes and the task center ask
// here instead of "the chat's space".
// Owns: that one rule. Never: writes anything.

import type { Task } from '../../shared/model/tasks.ts';
import type { RuntimeServices } from '../contracts.ts';

export type SpaceDeps = Pick<RuntimeServices, 'chats'>;

/** The task's space: its own, else (a block to-do without one) its message's chat's; undefined = the company-wide space. */
export function taskSpace(s: SpaceDeps, task: Pick<Task, 'conversationId' | 'spaceId'>): string | undefined {
  if (task.spaceId || !task.conversationId) return task.spaceId;
  try { return s.chats.get(task.conversationId)?.spaceId; } catch { return undefined; }
}
