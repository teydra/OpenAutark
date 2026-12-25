// How long a chat keeps its messages: `settings.keep` with `settings.keepSince`, when it was last changed. The two are one pair:
// the runtime writes the time at every change, and of two PCs' pairs the later one stays (devices/sync/tables.ts conversations).
// Owns: that pair. Never: removes a message.

import type { ConversationSettings, KeepTime } from '../../shared/model/chat.ts';

const KEEP_TIMES: readonly unknown[] = ['week', 'month', 'year', 'always'] satisfies KeepTime[];

export const isKeepTime = (value: unknown): value is KeepTime => KEEP_TIMES.includes(value);

/** The settings after a change: `keepSince` never comes from the caller, and it moves on only when `keep` does. */
export function withKeep(was: ConversationSettings, patch: Partial<ConversationSettings>, now: number): ConversationSettings {
  const keep = isKeepTime(patch.keep) ? patch.keep : was.keep;
  const keepSince = keep === was.keep ? was.keepSince : Math.max(now, (was.keepSince ?? 0) + 1); // a slow clock here still makes the later change
  return { ...was, ...patch, keep, keepSince };
}

/** The settings that came, with the pair from here when that one was set later; undefined when what came stands as it is. */
export function laterKeep(here: ConversationSettings, came: ConversationSettings): ConversationSettings | undefined {
  if ((here.keepSince ?? 0) <= (came.keepSince ?? 0)) return undefined;
  return { ...came, keep: here.keep, keepSince: here.keepSince };
}
